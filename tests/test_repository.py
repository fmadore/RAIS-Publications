"""Facts written down in more than one file must agree."""

from __future__ import annotations

import hashlib
import json
import re

from rais import REPO_ROOT, embeddings
from scripts.vendor_libs import ECHARTS_VERSION


def text(name: str) -> str:
    return (REPO_ROOT / name).read_text(encoding="utf-8")


def test_ci_caches_are_keyed_on_the_model_revision():
    revision = embeddings.MODEL_REVISION
    for name in (".github/workflows/pages.yml", ".gitlab-ci.yml"):
        keys = re.findall(r"(?:embeddinggemma-2|vectors)-([0-9a-f]{12})\b", text(name))
        assert keys and set(keys) == {revision[:12]}, name
    assert revision in text("THIRD_PARTY_NOTICES")


def test_vendored_files_match_the_notices():
    hashes = dict(re.findall(r"SHA-256 (\S+)\s+([0-9a-f]{64})", text("THIRD_PARTY_NOTICES")))
    vendored = [p for p in (REPO_ROOT / "web" / "vendor").iterdir() if p.suffix in (".js", ".css")]
    assert {p.name for p in vendored} == set(hashes)
    for path in vendored:
        assert hashlib.sha256(path.read_bytes()).hexdigest() == hashes[path.name], path.name


def test_echarts_versions_agree():
    assert json.loads(text("package.json"))["devDependencies"]["echarts"] == ECHARTS_VERSION
    assert f"Apache ECharts {ECHARTS_VERSION}" in text("THIRD_PARTY_NOTICES")
