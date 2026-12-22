"""One GET with retries, shared by the feed and the published-site reads."""

from __future__ import annotations

import time

import requests

USER_AGENT = "rais-publications/0.1 (+https://github.com/fmadore/RAIS-Publications)"


def get(url: str, attempts: int = 4) -> requests.Response:
    """GET ``url``. Connection errors, 429 and 5xx answers are retried; any
    other 4xx is final, because asking again cannot change it."""
    for attempt in range(1, attempts + 1):
        try:
            response = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=120)
            response.raise_for_status()
            return response
        except requests.RequestException as error:
            status = error.response.status_code if error.response is not None else None
            final = status is not None and status < 500 and status != 429
            if final or attempt == attempts:
                raise
            time.sleep(3 * attempt)
    raise AssertionError("unreachable")
