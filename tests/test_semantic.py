from __future__ import annotations

import numpy as np
import pytest

from rais import semantic
from rais.embeddings import Card, contract

pytest.importorskip("umap")

GROUPS, PER_GROUP = 4, 12


@pytest.fixture(scope="module")
def corpus():
    """Four well-separated groups of cards, and their vectors."""
    rng = np.random.default_rng(0)
    centres = np.eye(GROUPS, 32) * 4
    matrix = np.concatenate([c + rng.normal(size=(PER_GROUP, 32)) for c in centres]).astype(np.float32)
    matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
    cards = [
        Card(id=i, text="", content_hash=str(i), low_signal=False, truncated=False)
        for i in range(len(matrix))
    ]
    return cards, matrix


def previous_from(cards, topics, coords):
    return semantic.Previous(
        {c.id: t for c, t in zip(cards, topics, strict=True) if t >= 0},
        {c.id: (float(x), float(y)) for c, (x, y) in zip(cards, coords, strict=True)},
    )


def test_topics_keep_their_numbers_when_a_record_is_added(corpus):
    cards, matrix = corpus
    # Any numbering will do, as long as the next build keeps it: 7 included.
    topics = [[7, 0, 3, 1][i // PER_GROUP] for i in range(len(cards) - 1)]
    previous = previous_from(cards[:-1], topics, np.zeros((len(cards) - 1, 2)))
    assert semantic.assign_topics(cards, matrix, previous) == [*topics, 1]


def test_low_signal_cards_get_no_topic(corpus):
    cards, matrix = corpus
    cards = [Card(c.id, "", c.content_hash, i < 5, False) for i, c in enumerate(cards)]
    topics = semantic.assign_topics(cards, matrix)
    assert topics[:5] == [semantic.UNASSIGNED] * 5
    assert min(topics[5:]) == 0
    sizes = np.bincount(topics[5:])
    assert list(sizes) == sorted(sizes, reverse=True), "a first partition is numbered by size"


def test_map_stays_put_when_a_record_is_added(corpus):
    cards, matrix = corpus
    first = semantic.project(cards[:-1], matrix[:-1])
    previous = previous_from(cards[:-1], [0] * (len(cards) - 1), first)
    second = semantic.project(cards, matrix, previous)
    moved = np.linalg.norm(second[:-1] - first, axis=1)
    assert np.median(moved) < 0.15 * np.ptp(first, axis=0).max()
    # The new record lands in its own group.
    centres = [second[g * PER_GROUP : (g + 1) * PER_GROUP - 1].mean(axis=0) for g in range(GROUPS)]
    assert np.argmin([np.linalg.norm(second[-1] - c) for c in centres]) == GROUPS - 1


def test_unchanged_corpus_keeps_its_map_exactly(corpus):
    cards, matrix = corpus
    coords = np.arange(2 * len(cards), dtype=np.float32).reshape(-1, 2)
    previous = previous_from(cards, [0] * len(cards), coords)
    assert np.array_equal(semantic.project(cards, matrix, previous, unchanged=True), coords)


def test_previous_map_is_ignored_when_it_cannot_be_continued():
    payload = contract() | {"ids": [1, 2], "points": [[0, 1, 0, 0], [2, 3, -1, 1]]}
    previous = semantic.Previous.load(payload)
    assert previous.clusters == {1: 0} and previous.coords == {1: (0, 1), 2: (2, 3)}
    for broken in (
        None,
        payload | {"modelRevision": "other"},
        {k: v for k, v in payload.items() if k != "ids"},
    ):
        assert semantic.Previous.load(broken) == semantic.Previous()


def test_topic_labels_are_short_and_distinct():
    keywords = ["AI", "Trust", "Glass", "Ice"]
    publications = [
        {"title": "Of things", "keywords": k} for k in ([0, 1], [0, 1, 2], [0, 1, 3], [0, 1, 3], [])
    ]
    labels = semantic.topic_labels(publications, [0, 0, 1, 1, semantic.UNASSIGNED], keywords)
    assert [c["id"] for c in labels] == [0, 1] and [c["size"] for c in labels] == [2, 2]
    assert labels[0]["label"] != labels[1]["label"]
    assert "Ice" in labels[1]["terms"]


@pytest.mark.parametrize(("count", "expected"), [(1, 1), (3, 2), (50, 5), (500, 8)])
def test_cluster_count(count, expected):
    assert semantic.cluster_count(count) == expected
