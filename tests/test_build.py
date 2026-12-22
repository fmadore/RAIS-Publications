"""The feed download, the checks against the published site, and the site."""

from __future__ import annotations

import json
import re

import pytest
import requests

from rais import http, site
from rais.ep3 import fetch_feed
from rais.published import Published, feed_shrank, load_published
from tests.fixture_site import build_site, feed


class FakeResponse:
    def __init__(self, status: int, content: bytes = b""):
        self.status_code, self.content = status, content

    def json(self):
        return json.loads(self.content)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code), response=self)


@pytest.fixture
def web(monkeypatch):
    """Scripted answers instead of the network; returns the requested URLs."""
    asked: list[str] = []

    def script(*answers):
        queue = list(answers)

        def fake_get(url, **_):
            asked.append(url)
            answer = queue.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        monkeypatch.setattr(http.requests, "get", fake_get)
        monkeypatch.setattr(http.time, "sleep", lambda _: None)
        return asked

    return script


def test_get_retries_what_may_pass(web):
    asked = web(requests.ConnectionError(), FakeResponse(503), FakeResponse(200, b"ok"))
    assert http.get("https://x").content == b"ok" and len(asked) == 3


def test_get_gives_up_on_a_refusal(web):
    asked = web(FakeResponse(404))
    with pytest.raises(requests.HTTPError):
        http.get("https://x")
    assert len(asked) == 1


def test_fetch_keeps_the_last_good_feed(web, tmp_path, feed_xml):
    path = tmp_path / "raw" / "feed.xml"
    web(FakeResponse(200, feed_xml.encode()))
    fetch_feed(path)
    before = path.read_bytes()
    web(FakeResponse(200, b"<eprints xmlns='http://eprints.org/ep2/data/2.0'/>"))
    with pytest.raises(ValueError, match="no eprints"):
        fetch_feed(path)
    assert path.read_bytes() == before


def test_published_site_over_http(web):
    # No map yet is a first build; a site that does not answer is an error.
    web(FakeResponse(200, b'{"records": 5}'), FakeResponse(404))
    assert load_published("https://site/") == Published(5, None)
    web(FakeResponse(200, b"{}"), *[FakeResponse(500)] * 4)
    with pytest.raises(requests.HTTPError):
        load_published("https://site/")


def test_feed_shrank():
    assert feed_shrank(79, Published(100)) and not feed_shrank(80, Published(100))
    assert not feed_shrank(1, Published())


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    pytest.importorskip("umap")
    out = tmp_path_factory.mktemp("site")
    assert build_site(out) == 0
    return out


def read(out, name):
    return json.loads((out / "data" / f"{name}.json").read_text(encoding="utf-8"))


def test_built_data_is_aligned(built):
    data, semantic = read(built, "publications"), read(built, "semantic-map")
    assert semantic["ids"] == [p["id"] for p in data["publications"]]
    for publication, point in zip(data["publications"], semantic["points"], strict=True):
        assert publication["cluster"] == (None if point[2] == -1 else point[2])
        assert "abstract" not in publication
    assert {p["title"] for p in data["publications"] if p["cluster"] is None} == {
        f"Untold {i}" for i in range(3)
    }
    assert {c["id"] for c in data["clusters"]} == {p["cluster"] for p in data["publications"]} - {None}
    author = next(a for a in data["authors"] if a["label"] == "Schöffer, Jakob")
    assert author["variants"] == ["Schoeffer, Jakob", "Schöffer, Jakob"]


def test_next_build_continues_the_topics(built, tmp_path):
    extra = feed().replace("<eprintid>950</eprintid>", "<eprintid>951</eprintid>")
    assert build_site(tmp_path, extra, "--previous", str(built)) == 0
    before = dict(zip(read(built, "semantic-map")["ids"], read(built, "semantic-map")["points"], strict=True))
    after = dict(
        zip(read(tmp_path, "semantic-map")["ids"], read(tmp_path, "semantic-map")["points"], strict=True)
    )
    assert all(after[i][2] == before[i][2] for i in before if i in after)
    assert read(tmp_path, "report")["semantic"]["continuedFromPublished"]


def test_truncated_feed_is_refused(built, tmp_path, capsys):
    out = tmp_path / "out"
    options = ("--previous", str(built), "--skip-embeddings")
    assert build_site(out, feed(per_theme=2), *options) == 1
    assert not out.exists() and "--allow-shrink" in capsys.readouterr().err
    assert build_site(out, feed(per_theme=2), *options, "--allow-shrink") == 0


def test_pages_are_complete(built):
    for page in site.PAGES:
        html = (built / page).read_text(encoding="utf-8")
        assert "{{" not in html
        assert html.count('aria-current="page"') == 1
        assert f'<a href="{page}" aria-current="page">' in html
        for asset in re.findall(r'(?:src|href)="((?:assets|vendor|data)/[^"]+)"', html):
            assert (built / asset).is_file(), f"{page} refers to {asset}"
    assert (built / "assets/img/preview.png").is_file()
    index = (built / "index.html").read_text(encoding="utf-8")
    assert "46 RAIS publications (2022–2026)" in index and index.count('<svg class="thumb"') == 4


def test_unknown_placeholder_is_an_error():
    page = '<title>T</title><meta name="description" content="D">{{oops}}'
    with pytest.raises(ValueError, match="unknown placeholder"):
        site.render_page("index.html", page, {})


def test_thumbnails_of_an_empty_corpus():
    assert site.map_thumbnail(None) == ""
    assert site.network_thumbnail({"nodes": [], "edges": []}, main_only=True, by_type=False) == ""
    assert site.dashboard_thumbnail({"publications": [], "types": {}}) == ""
