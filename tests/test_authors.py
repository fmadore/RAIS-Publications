from __future__ import annotations

import json

import pytest

from rais.normalise import load_author_aliases, reconcile_authors


def people(*records, aliases=None):
    """Reconcile records given as lists of ``(family, given[, gnd])``."""
    rows = [
        {
            "id": i,
            "creators": [
                {"family": n[0], "given": n[1], "gnd": n[2] if len(n) > 2 else None, "ubt": False}
                for n in names
            ],
        }
        for i, names in enumerate(records)
    ]
    found, per_record = reconcile_authors(rows, aliases or {})
    return [p.label for p in found], per_record


def test_transliterated_umlauts_are_one_person():
    labels, per_record = people([("Schoeffer", "Jakob")], [("Schöffer", "Jakob")], [("Eskofier", "Bjoern")])
    assert labels == ["Schöffer, Jakob", "Eskofier, Bjoern"]
    assert per_record == {0: [0], 1: [0], 2: [1]}
    # Without an umlaut in sight, "ae" is just two letters.
    assert people([("Nowak", "Michael")], [("Nowak", "Michal")])[0] == ["Nowak, Michael", "Nowak, Michal"]


def test_same_name_under_two_gnd_ids_is_two_people():
    assert len(people([("Doe", "Jane", "1")], [("Doe", "Jane", "2")])[0]) == 2
    assert people([("Doe", "Jane")], [("Doe", "Jane", "1")])[0] == ["Doe, Jane"]


@pytest.mark.parametrize(
    ("short", "full", "joins"),
    [
        ("J.", "John", True),
        ("J. A.", "John Albert", True),
        ("J. A.", "John", True),
        ("J. A.", "John B.", False),
    ],
)
def test_initials_join_only_a_name_they_can_abbreviate(short, full, joins):
    labels, _ = people([("Doe", short)], [("Doe", full)])
    assert labels == ([f"Doe, {full}"] if joins else [f"Doe, {short}", f"Doe, {full}"])


def test_ambiguous_initials_stay_apart():
    assert len(people([("Doe", "J.")], [("Doe", "John")], [("Doe", "Jane")])[0]) == 3


def test_alias_file(tmp_path):
    aliases = load_author_aliases()
    labels, per_record = people([("Spritzer", "Philipp")], [("Spitzer", "Philipp")], aliases=aliases)
    assert len(labels) == 1 and per_record == {0: [0], 1: [0]}
    bad = tmp_path / "aliases.json"
    bad.write_text(json.dumps({"aliases": {"A, B": ["C, D"], "E, F": ["C, D"]}}), encoding="utf-8")
    with pytest.raises(ValueError, match="two people"):
        load_author_aliases(bad)


def test_a_person_is_listed_once_per_record():
    _, per_record = people([("Doe", "Jane"), ("Doe", "J.")])
    assert per_record == {0: [0]}
