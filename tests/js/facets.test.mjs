import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, plain } from './load.mjs';

const ns = load('core.js', 'facets.js');
const data = {
    types: { article: 'Journal article', preprint: 'Preprint' },
    typeCodes: ['article', 'preprint'],
    keywords: [{ label: 'Explainable AI (XAI)', variants: ['explainable artificial intelligence'] }, { label: 'AI ethics' }],
    authors: [{ label: 'Schöffer, Jakob', variants: ['Schoeffer, Jakob'] }, { label: 'Doe, Jane' }],
    // Topic numbers have a gap once a topic has disappeared.
    clusters: [{ id: 0, label: 'Trust' }, { id: 2, label: 'Glass' }],
    publications: [
        { year: 2022, type: 'article', keywords: [0], authors: [0], cluster: 0 },
        { year: 2024, type: 'preprint', keywords: [1], authors: [1], cluster: 2 },
        { year: 2026, type: 'article', keywords: [], authors: [0, 1], cluster: null }
    ]
};
const parse = (query) => plain(ns.facets.parse(new URLSearchParams(query), data));
const state = (patch) => ({ from: 2022, to: 2026, types: [], keyword: null, author: null, cluster: null, ...patch });

test('no parameters, no filter', () => {
    assert.deepEqual(parse(''), { state: state(), problems: [] });
});

for (const [query, patch] of [
    ['year=2024', { from: 2024, to: 2024 }],
    ['year=2025-2023', { from: 2023, to: 2025 }],
    ['years=2019-2023', { to: 2023 }],
    ['type=Preprint,article', { types: ['preprint', 'article'] }],
    ['keyword=xai', { keyword: 0 }],
    ['keyword=explainable ai', { keyword: 0 }],
    ['keyword=Explainable Artificial Intelligence', { keyword: 0 }],
    ['author=jakob schoffer', { author: 0 }],
    ['author=Schoeffer, Jakob', { author: 0 }],
    ['cluster=3', { cluster: 2 }],
    ['topic=glass', { cluster: 2 }]
]) {
    test(`${query} is understood`, () => assert.deepEqual(parse(query), { state: state(patch), problems: [] }));
}

for (const query of ['year=2019', 'year=soon', 'type=novel', 'keyword=AI ethicz', 'author=Nobody', 'cluster=2', 'cluster=x']) {
    test(`${query} is reported, not guessed`, () => {
        const parsed = parse(query);
        assert.deepEqual(parsed.state, state());
        assert.equal(parsed.problems.length, 1);
    });
}

test('one bad preset does not drop the others', () => {
    const parsed = parse('type=novel,article&keyword=xai');
    assert.deepEqual(parsed.state, state({ types: ['article'], keyword: 0 }));
    assert.equal(parsed.problems.length, 1);
});

test('the state survives the trip through the URL', () => {
    for (const patch of [{}, { from: 2024, to: 2024 }, { from: 2023 }, { types: ['article', 'preprint'], keyword: 0, author: 1, cluster: 2 }]) {
        const params = Object.entries(plain(ns.facets.serialise(state(patch), data))).filter(([, v]) => v != null);
        assert.deepEqual(parse(new URLSearchParams(params)).state, state(patch));
    }
});

test('matches needs every facet', () => {
    const count = (patch) => data.publications.filter((p) => ns.facets.matches(state(patch), p)).length;
    assert.equal(count({}), 3);
    assert.equal(count({ author: 0 }), 2);
    assert.equal(count({ author: 0, cluster: 0 }), 1);
    assert.equal(count({ author: 0, cluster: 2 }), 0);
});
