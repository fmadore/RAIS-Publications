import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, plain } from './load.mjs';

const ns = load('core.js');

test('plural always carries the number', () => {
    assert.equal(ns.plural(1, 'link', 'links'), '1 link');
    assert.equal(ns.plural(1068, 'link', 'links'), '1,068 links');
});

test('fold ignores case and accents', () => {
    assert.equal(ns.fold('Kühl'), ns.fold('KUHL'));
});

test('markup from the feed is escaped', () => {
    assert.equal(ns.escapeHtml('<b a="1">&'), '&lt;b a=&quot;1&quot;&gt;&amp;');
    assert.match(ns.embedSnippet('https://x/?a=1&b="', 'A "title"', 900), /src="https:\/\/x\/\?a=1&amp;b=&quot;" title="A &quot;title&quot;"/);
});

test('csv quotes what needs it', () => {
    const text = ns.csv([['a', 'b'], ['say "hi"', 'x,y'], [null, 3]]);
    assert.match(text, /"say ""hi"""/);
    assert.match(text, /"x,y"/);
});

test('the keyboard walk steps through items and their neighbours', () => {
    const near = { 1: [5, 6], 2: [] };
    const walk = { hub: null, cursor: -1 };
    const step = (key, focus) => ns.graphStep(key, [1, 2, 3], focus, walk, (i) => near[i] || []);
    assert.equal(step('ArrowRight', null), 1);
    assert.equal(step('ArrowDown', 1), 5);
    assert.equal(step('ArrowDown', 5), 6);
    assert.equal(step('ArrowRight', 1), 2);
});

test('truncateLabel keeps short text', () => {
    assert.equal(plain(ns.truncateLabel('short', 10)), 'short');
    assert.ok(ns.truncateLabel('a much longer label', 10).length <= 11);
});
