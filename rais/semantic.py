"""Semantic map: UMAP layout, k-means topics and nearest neighbours.

Topics and positions continue from the last published build (see
``published.py``). K-means restarted from scratch settles into a different
partition whenever one record is added, and ``?cluster=3`` in an embed would
then point at another topic; started from the previous topics it only moves
the few publications that have a reason to move. ``--fresh`` starts over.

Low-signal records (almost no title, keywords or abstract) are drawn on the
map but belong to no topic: grouped with the rest, they form a topic of their
own whose only common feature is that nothing is known about them.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .embeddings import (
    CARD_MAX_WORDS,
    LOW_SIGNAL_THRESHOLD,
    Card,
    Embedder,
    GemmaEmbedder,
    build_card,
    contract,
    embed_cards,
)

SIMILAR_TOP_K = 8
UMAP_NEIGHBORS = 15
UMAP_MIN_DIST = 0.1
# Epochs and learning rate of a layout that continues from the previous one:
# enough to settle the new records, not enough to rearrange the others.
UMAP_REFINE_EPOCHS = 200
UMAP_REFINE_RATE = 0.1
SEED = 42
MAX_CLUSTERS = 8
KMEANS_STARTS = 50
UNASSIGNED = -1
LABEL_TERMS = 2
HOVER_TERMS = 5

TOKEN_RE = re.compile(r"[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\-]{2,}")
STOPWORDS = frozenset(
    """a an and are as at be between by can de der die das for from how in into is its of on or our
    the their this through to towards toward using use via what when which with within without und
    zur zum von mit für über eine einer ein study studies approach approaches case analysis based
    new paper research perspective perspectives""".split()
)


@dataclass
class Previous:
    """Topic and position by ERef id in the last published map."""

    clusters: dict[int, int] = field(default_factory=dict)
    coords: dict[int, tuple[float, float]] = field(default_factory=dict)

    @classmethod
    def load(cls, payload: dict[str, Any] | None) -> Previous:
        """Empty when there is no earlier map, when it predates ``ids``, or
        when it was embedded under another model contract."""
        if not payload or "ids" not in payload:
            return cls()
        if any(payload.get(key) != value for key, value in contract().items()):
            return cls()
        rows = list(zip(payload["ids"], payload["points"], strict=True))
        return cls(
            clusters={i: p[2] for i, p in rows if p[2] != UNASSIGNED},
            coords={i: (p[0], p[1]) for i, p in rows},
        )


def cluster_count(count: int) -> int:
    # DREVisualizations' sqrt(n/2) rule, capped at the eight categorical
    # colours the pages have: a ninth group would need a cycled hue.
    return min(count, max(2, min(MAX_CLUSTERS, round(math.sqrt(count / 2)))))


def assign_topics(cards: Sequence[Card], matrix, previous: Previous | None = None) -> list[int]:
    """Topic id per card, ``UNASSIGNED`` for low-signal cards."""
    import numpy as np
    from sklearn.cluster import KMeans

    out = [UNASSIGNED] * len(cards)
    rows = [i for i, card in enumerate(cards) if not card.low_signal]
    if len(rows) < 3:
        for topic, i in enumerate(rows):
            out[i] = topic
        return out
    sub = np.asarray(matrix[rows], dtype=np.float64)

    known = previous.clusters if previous else {}
    before = np.asarray([known.get(cards[i].id, UNASSIGNED) for i in rows])
    ids = sorted(set(before.tolist()) - {UNASSIGNED})
    if len(ids) >= 2:
        # Same topics, same numbers: start from where each one was.
        centres = np.asarray([sub[before == topic].mean(axis=0) for topic in ids])
        found = KMeans(n_clusters=len(ids), init=centres, n_init=1).fit_predict(sub)
    else:
        model = KMeans(n_clusters=cluster_count(len(rows)), random_state=SEED, n_init=KMEANS_STARTS)
        raw = model.fit_predict(sub)
        # Number a first partition by size, so topic 1 is the largest.
        sizes = Counter(raw.tolist())
        order = {topic: n for n, topic in enumerate(sorted(sizes, key=lambda t: (-sizes[t], t)))}
        found = [order[topic] for topic in raw.tolist()]
        ids = sorted(order.values())
    for i, topic in zip(rows, found, strict=True):
        out[i] = ids[int(topic)]
    return out


def _align(coords, reference):
    """Scale, rotation or reflection, and shift that best map ``coords`` onto
    ``reference`` (orthogonal Procrustes); returned as a function."""
    import numpy as np

    centre, target = coords.mean(axis=0), reference.mean(axis=0)
    a, b = coords - centre, reference - target
    u, singular, vt = np.linalg.svd(a.T @ b)
    scale = singular.sum() / max(float((a**2).sum()), 1e-12)
    rotation = u @ vt
    return lambda points: (points - centre) @ rotation * scale + target


def project(cards: Sequence[Card], matrix, previous: Previous | None = None, unchanged: bool = False):
    """2-D UMAP layout. With a previous map it starts from the old positions,
    new records next to their nearest neighbours, and is aligned with it."""
    import numpy as np

    count = len(cards)
    if count < 3:
        return np.asarray([[float(i), 0.0] for i in range(count)], dtype=np.float32)
    old = previous.coords if previous else {}
    known = [i for i, card in enumerate(cards) if card.id in old]
    continues = len(known) >= max(3, count / 2)
    if unchanged and len(known) == count == len(old):
        return np.asarray([old[card.id] for card in cards], dtype=np.float32)

    import umap

    options: dict[str, Any] = {}
    if continues:
        reference = np.asarray([old[cards[i].id] for i in known], dtype=np.float32)
        start = np.zeros((count, 2), dtype=np.float32)
        start[known] = reference
        for i in sorted(set(range(count)) - set(known)):
            nearest = np.argsort(-(matrix[known] @ matrix[i]))[:5]
            start[i] = reference[nearest].mean(axis=0)
        options = {"init": start, "n_epochs": UMAP_REFINE_EPOCHS, "learning_rate": UMAP_REFINE_RATE}
    coords = umap.UMAP(
        n_components=2,
        n_neighbors=min(UMAP_NEIGHBORS, count - 1),
        min_dist=UMAP_MIN_DIST,
        metric="cosine",
        random_state=SEED,
        n_jobs=1,
        **options,
    ).fit_transform(matrix)
    return _align(coords[known], reference)(coords) if continues else coords


def similar(cards: Sequence[Card], matrix, top_k: int = SIMILAR_TOP_K) -> dict[str, list[list[float]]]:
    """Top-k cosine neighbours per recommendable card, as ``[id, score]``.
    Low-signal cards are neither sources nor neighbours; an identical card
    is never listed as its source's neighbour."""
    import numpy as np

    eligible = [i for i, card in enumerate(cards) if not card.low_signal]
    out: dict[str, list[list[float]]] = {}
    if len(eligible) < 2:
        return out
    sub = matrix[eligible]
    scores = sub @ sub.T
    np.fill_diagonal(scores, -np.inf)
    for row, source in enumerate(eligible):
        neighbours: list[list[float]] = []
        for column in np.argsort(-scores[row]):
            target = eligible[int(column)]
            score = float(scores[row, column])
            if not math.isfinite(score) or score <= 0:
                break
            if cards[target].content_hash == cards[source].content_hash:
                continue
            neighbours.append([cards[target].id, round(score, 4)])
            if len(neighbours) == top_k:
                break
        out[str(cards[source].id)] = neighbours
    return out


def _distinctive(terms_per_pub: list[list[str]], clusters: Sequence[int]) -> dict[int, list[str]]:
    """Terms of each topic by class-based TF-IDF, most distinctive first.
    A term counts once per publication and needs two of them, except in a
    topic of one."""
    per_topic: dict[int, Counter[str]] = {c: Counter() for c in clusters if c != UNASSIGNED}
    for terms, topic in zip(terms_per_pub, clusters, strict=True):
        if topic != UNASSIGNED:
            per_topic[topic].update(set(terms))
    sizes = Counter(clusters)
    spread = Counter(term for counts in per_topic.values() for term in counts)
    return {
        topic: sorted(
            (term for term, n in counts.items() if n >= min(2, sizes[topic])),
            key=lambda term: (-counts[term] * math.log(1 + len(per_topic) / spread[term]), term),
        )
        for topic, counts in per_topic.items()
    }


def topic_labels(
    publications: Sequence[dict[str, Any]], clusters: Sequence[int], keyword_labels: list[str]
) -> list[dict[str, Any]]:
    """Name each topic by its most distinctive keywords, topped up with title
    words. ``label`` is short enough for a chart axis; ``terms`` is the longer
    list shown on hover."""
    by_keyword = _distinctive([[keyword_labels[i] for i in p["keywords"]] for p in publications], clusters)
    by_title = _distinctive(
        [
            [w.lower() for w in TOKEN_RE.findall(p["title"]) if w.lower() not in STOPWORDS]
            for p in publications
        ],
        clusters,
    )
    sizes = Counter(clusters)
    labels: list[dict[str, Any]] = []
    used: set[str] = set()
    for topic in sorted(by_keyword):
        terms = by_keyword[topic][:HOVER_TERMS]
        for word in by_title[topic]:
            if len(terms) >= HOVER_TERMS:
                break
            if not any(word in term.casefold() for term in terms):
                terms.append(word.capitalize())
        # Two topics may share their top terms: add terms until they differ.
        size = LABEL_TERMS
        while size < len(terms) and " · ".join(terms[:size]) in used:
            size += 1
        label = " · ".join(terms[:size]) or f"Group {topic + 1}"
        used.add(label)
        labels.append({"id": topic, "label": label, "terms": terms, "size": sizes[topic]})
    return labels


def build_semantic(
    data: dict[str, Any],
    cache_path: Path,
    previous: Previous | None = None,
    embedder_factory: Callable[[], Embedder] = GemmaEmbedder,
) -> dict[str, Any]:
    """Map payload for the site, and the topic of each publication (the other
    pages facet on it)."""
    publications = data["publications"]
    keyword_labels = [k["label"] for k in data["keywords"]]
    cards = [build_card(p, data["types"][p["type"]], keyword_labels) for p in publications]
    matrix, cache_stats = embed_cards(cards, cache_path, embedder_factory)
    previous = previous or Previous()
    clusters = assign_topics(cards, matrix, previous)
    coords = project(cards, matrix, previous, unchanged=cache_stats["embedded"] == 0)
    labels = topic_labels(publications, clusters, keyword_labels)
    moved = sum(previous.clusters.get(card.id, c) != c for card, c in zip(cards, clusters, strict=True))
    return {
        **contract(),
        "cardMaxWords": CARD_MAX_WORDS,
        "lowSignalThreshold": LOW_SIGNAL_THRESHOLD,
        "umap": {"neighbors": UMAP_NEIGHBORS, "minDist": UMAP_MIN_DIST, "metric": "cosine", "seed": SEED},
        "clustering": {"algorithm": "k-means", "clusters": len(labels), "seed": SEED},
        "clusters": labels,
        # Row-aligned with publications.json, like "points". The next build
        # reads both back to keep topic numbers and positions.
        "ids": [card.id for card in cards],
        # [x, y, topic (-1: none), lowSignal]
        "points": [
            [round(float(x), 5), round(float(y), 5), topic, int(card.low_signal)]
            for (x, y), topic, card in zip(coords, clusters, cards, strict=True)
        ],
        "similar": similar(cards, matrix),
        "stats": {
            **cache_stats,
            "cards": len(cards),
            "lowSignal": sum(c.low_signal for c in cards),
            "truncated": sum(c.truncated for c in cards),
            "continuedFromPublished": bool(previous.clusters),
            "movedTopic": moved,
        },
    }
