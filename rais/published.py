"""What the last published build says, so the next one can continue from it.

Two things carry over from one build to the next:

* the topic and the map position of every publication, so that adding one
  record neither renumbers the topics (``?cluster=3`` is baked into embeds)
  nor redraws the map;
* the number of records, so that a truncated ERef export stops the build
  instead of replacing the site with a few publications.

Both are read from the site itself rather than from a CI cache, which can be
evicted at any time.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import requests

from .http import get

# A feed smaller than this share of the last published one is an error.
MIN_KEPT_SHARE = 0.8


@dataclass
class Published:
    records: int | None = None
    semantic: dict[str, Any] | None = field(default=None, repr=False)


def _read_json(base: str, name: str) -> Any | None:
    """``data/<name>`` under a site URL or directory; None when the site has
    no such file. Any other failure is raised: starting over silently would
    renumber every topic."""
    if base.startswith(("http://", "https://")):
        try:
            return get(f"{base.rstrip('/')}/data/{name}").json()
        except requests.HTTPError as error:
            if error.response is not None and error.response.status_code == 404:
                return None
            raise
    path = Path(base) / "data" / name
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def load_published(base: str | None) -> Published:
    if not base:
        return Published()
    report = _read_json(base, "report.json") or {}
    return Published(records=report.get("records"), semantic=_read_json(base, "semantic-map.json"))


def feed_shrank(records: int, published: Published) -> bool:
    return bool(published.records) and records < MIN_KEPT_SHARE * published.records
