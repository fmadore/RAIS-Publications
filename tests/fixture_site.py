"""A small made-up corpus, run through the real pipeline.

Used by the Python tests and, as ``python -m tests.fixture_site OUT``, as the
site the browser tests open. It has what the pages need to be tested on:
three themes that form topics, records with no description, two scripts'
worth of name variants, and a keyword group that nothing links to the rest.
"""

from __future__ import annotations

import sys
import tempfile
import zlib
from html import escape
from pathlib import Path

import numpy as np

from rais.__main__ import build, parse_args
from rais.embeddings import OUTPUT_DIMS

THEMES = {
    "XAI": ("Explainable AI", "Trust", "Human-AI collaboration", "Fairness"),
    "Materials": ("Machine learning", "Batteries", "Neural networks", "Simulation"),
    "Archives": ("Digital humanities", "Metadata", "Knowledge graphs", "Artificial intelligence"),
}
PEOPLE = [
    ("Kühl", "Niklas", "111", True),
    ("Schöffer", "Jakob", "", False),
    ("Madore", "Frédérick", "222", True),
    ("Doe", "Jane", "", False),
    ("Roe", "Richard", "333", True),
    ("Poe", "Edgar", "", False),
]
TYPES = ("article", "book_section", "conference_item")


def _record(number: int, title: str, **fields: str) -> str:
    body = "".join(f"<{name}>{value}</{name}>" for name, value in fields.items() if value)
    return (
        f"<eprint><eprintid>{number}</eprintid><eprint_status>archive</eprint_status>"
        f"<title>{escape(title)}</title>{body}</eprint>"
    )


def _creators(people: list[tuple[str, str, str, bool]]) -> str:
    return "".join(
        f"<item><name><family>{family}</family><given>{given}</given></name>"
        + (f"<gndid>{gnd}</gndid>" if gnd else "")
        + ("<ubt>yes</ubt>" if ubt else "")
        + "</item>"
        for family, given, gnd, ubt in people
    )


def feed(per_theme: int = 14) -> str:
    records = []
    for t, (theme, keywords) in enumerate(THEMES.items()):
        for i in range(per_theme):
            words = [keywords[0], keywords[1 + i % 3]]
            if i == 0:
                words.append("Artificial intelligence")  # links the themes into one network
            records.append(
                _record(
                    100 * (t + 1) + i,
                    f"{theme} publication {i + 1}: {words[1].lower()} in practice",
                    type=TYPES[i % 3],
                    language="ger" if theme == "Archives" and i == 1 else "eng",
                    date=str(2022 + i % 4),
                    creators=_creators([PEOPLE[2 * t], PEOPLE[2 * t + 1], PEOPLE[(2 * t + i) % 6]]),
                    keywords="; ".join(["AI" if w == "Artificial intelligence" else w for w in words]),
                    abstract_original=f"<text>{(theme + ' ' + ' '.join(keywords) + ' ') * 6}</text><lang>eng</lang>",
                    publication=f"Journal of {theme}",
                )
            )
    # No keywords and no abstract: too little to place in a topic.
    records += [_record(900 + i, f"Untold {i}", type="article", date="2023") for i in range(3)]
    # Keywords that no other record shares, and an only publication of 2026.
    records.append(
        _record(
            950,
            "Photonic crystals of the tundra and their long and detailed study <in glass> & ice",
            type="preprint",
            date="2026-01-01",
            creators=_creators([("Schoeffer", "Jakob", "", False), ("Solo", "Han", "", False)]),
            keywords="Photonic crystals; Tundra; Glass",
            abstract_original="<text>Crystals in glass and ice.</text><lang>eng</lang>",
        )
    )
    return "<eprints xmlns='http://eprints.org/ep2/data/2.0'>" + "".join(records) + "</eprints>"


class BagOfWords:
    """Stands in for the model: texts that share words get close vectors."""

    def __call__(self, texts):
        rows = np.full((len(texts), OUTPUT_DIMS), 1e-3, dtype=np.float32)
        for row, text in zip(rows, texts, strict=True):
            for word in text.lower().split():
                row[zlib.crc32(word.strip(".,:;").encode()) % OUTPUT_DIMS] += 1
        return rows / np.linalg.norm(rows, axis=1, keepdims=True)


def build_site(out: Path, xml: str | None = None, *options: str) -> int:
    """Run the whole build, offline, into ``out``."""
    with tempfile.TemporaryDirectory() as tmp:
        source, cache = Path(tmp) / "feed.xml", Path(tmp) / "vectors.json"
        source.write_text(xml or feed(), encoding="utf-8")
        args = parse_args(
            ["build", "--input", str(source), "--out", str(out), "--cache", str(cache), *options]
        )
        return build(args, BagOfWords)


if __name__ == "__main__":
    raise SystemExit(build_site(Path(sys.argv[1])))
