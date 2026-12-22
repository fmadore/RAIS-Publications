import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, plain } from './load.mjs';

const ns = load('core.js', 'graph-model.js');
// A star around A (publications 0-3) with a B-C link, and a separate pair D-E.
const node = (label, type, community, rank, pubs, component) => [label, type, community, rank, -rank, rank, pubs, rank, component];
const payload = {
    types: ['In', 'Out'],
    nodes: [
        node('A', 0, 0, 0, [0, 1, 2, 3], 0), node('B', 1, 0, 1, [0, 1], 0), node('C', 1, 0, 2, [1, 2], 0),
        node('D', 0, -1, 3, [4], 1), node('E', 0, -1, 4, [4], 1)
    ],
    edges: [[0, 1, [0, 1]], [0, 2, [1, 2]], [1, 2, [1]], [3, 4, [4]]],
    meta: { communityCount: 1 }
};
function model(options, on = [1, 1, 1, 1, 1]) {
    const m = ns.graphModel.create(payload, options);
    m.recount(on);
    m.refresh();
    return m;
}

test('everything shows without filters', () => {
    const m = model();
    assert.deepEqual(plain(m.visible()), [0, 1, 2, 3, 4]);
    assert.equal(m.linkCount(), 4);
    assert.deepEqual(plain(m.bounds([0, 4])), [[0, -4], [4, 0]]);
    assert.equal(m.bounds([]), null);
});

test('hubs and neighbours follow the filters', () => {
    assert.deepEqual(plain(model().hubs(2)), [0, 1]);
    const m = model({}, [0, 0, 0, 0, 1]);
    assert.deepEqual(plain(m.hubs(5)), [3, 4]);
    assert.deepEqual(plain(m.neighbours(0)), []);
    const weak = model({}, [0, 1, 1, 0, 0]);
    assert.deepEqual(plain(weak.neighbours(0).map((n) => [n.j, n.w])), [[2, 2], [1, 1]]);
});

test('small separate groups can be left out, and are counted', () => {
    const m = model({ mainOnly: true });
    assert.deepEqual(plain(m.visible()), [0, 1, 2]);
    assert.equal(m.hiddenSeparate, 2);
    assert.equal(m.filtersActive(), false);
});

test('leaving them out never leaves an empty picture', () => {
    const m = model({ mainOnly: true }, [0, 0, 0, 0, 1]);
    assert.deepEqual(plain(m.visible()), [3, 4]);
    assert.equal(m.hiddenSeparate, 0);
});

test('type and weight filters', () => {
    const m = model();
    m.filters.types[1] = false;
    m.refresh();
    assert.deepEqual(plain(m.visible()), [0, 3, 4]);
    m.resetFilters();
    m.filters.minWeight = 2;
    m.refresh();
    assert.equal(m.linkCount(), 2);
    assert.ok(m.filtersActive());
});

test('find ignores case', () => {
    assert.equal(model().find(' a '), 0);
    assert.equal(model().find('zz'), null);
});
