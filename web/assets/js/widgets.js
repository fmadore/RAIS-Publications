/**
 * Controls the semantic map and the networks share: the search combobox, the
 * keyboard walk and its live region, the "colour by" switch, legends, the
 * group select, export buttons and the text alternative. Adapted from
 * DREVisualizations asset/js/entity-graph-ui.js; they only talk back through
 * the hooks they are handed and know nothing about ECharts or MapLibre.
 *
 * Copyright (C) the DREVisualizations authors and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV;
    var el = ns.el;
    var sequence = 0;

    function button(className, text, onClick) {
        var b = el('button', className, text);
        b.type = 'button';
        if (onClick) b.addEventListener('click', onClick);
        return b;
    }

    function swatch(color) {
        var sw = el('span', 'swatch');
        sw.style.background = color;
        return sw;
    }

    /**
     * Arrow keys run the walk every DRE graph shares (ns.graphStep):
     * left/right step through the items and set the "hub", up/down walk that
     * hub's neighbours. Enter selects, +/- zoom, 0 fits, Escape clears.
     */
    function attachKeyboard(host, spec) {
        var status = el('p', 'visually-hidden');
        status.setAttribute('aria-live', 'polite');
        // Beside the host, not in it: a chart library may own its children.
        host.parentNode.insertBefore(status, host.nextSibling);

        var focusIdx = null;
        var walk = { hub: null, cursor: -1 };

        function clear() {
            focusIdx = null;
            walk.hub = null;
            walk.cursor = -1;
            status.textContent = '';
            spec.onFocus(null);
        }

        host.addEventListener('keydown', function (ev) {
            if (ev.target !== host && ev.target.closest && ev.target.closest('button')) return;
            var order = spec.order();
            if (!order.length || ev.altKey || ev.ctrlKey || ev.metaKey) return;
            var next = ns.graphStep(ev.key, order, focusIdx, walk, spec.neighbours);
            if (next != null) {
                focusIdx = next;
                spec.onFocus(next);
                status.textContent = spec.describe(next);
            } else if (ev.key === 'Enter' || ev.key === ' ') {
                if (focusIdx == null) return;
                spec.onActivate(focusIdx);
            } else if (ev.key === '+' || ev.key === '=') {
                spec.onZoom(1);
            } else if (ev.key === '-' || ev.key === '_') {
                spec.onZoom(-1);
            } else if (ev.key === '0') {
                spec.onFit();
            } else if (ev.key === 'Escape') {
                if (!spec.onEscape()) {
                    if (focusIdx == null) return;
                    clear();
                }
                ev.stopPropagation();
            } else {
                return;
            }
            ev.preventDefault();
        });
        host.addEventListener('blur', function () { if (focusIdx != null) clear(); });
    }

    /**
     * A real combobox: arrow through the hits, Enter takes one.
     * spec: { placeholder, label, find(foldedQuery) → [{ id, label, meta }],
     *         onPick(id), keepText }
     */
    function searchBox(spec) {
        var wrap = el('div', 'search');
        var input = el('input');
        var results = el('div', 'search-results');
        var listId = 'rv-search-' + (++sequence);
        input.type = 'search';
        input.placeholder = spec.placeholder;
        input.autocomplete = 'off';
        input.setAttribute('aria-label', spec.label);
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-controls', listId);
        input.setAttribute('aria-autocomplete', 'list');
        results.id = listId;
        results.setAttribute('role', 'listbox');
        results.setAttribute('aria-label', spec.label);
        wrap.appendChild(input);
        wrap.appendChild(results);
        var hits = [];
        var active = -1;

        function paint() {
            Array.prototype.forEach.call(results.children, function (row, i) {
                row.classList.toggle('is-active', i === active);
                row.setAttribute('aria-selected', String(i === active));
                if (i === active) row.scrollIntoView({ block: 'nearest' });
            });
            if (active < 0) input.removeAttribute('aria-activedescendant');
            else input.setAttribute('aria-activedescendant', results.children[active].id);
        }
        function show(list) {
            hits = list;
            active = -1;
            ns.setChildren(results, list.map(function (hit, i) {
                var row = el('div', 'search-hit');
                row.id = listId + '-' + i;
                row.setAttribute('role', 'option');
                row.appendChild(el('span', null, hit.label));
                row.appendChild(el('span', 'meta', hit.meta));
                // mousedown, so the pick lands before the input loses focus.
                row.addEventListener('mousedown', function (ev) { ev.preventDefault(); take(hit); });
                return row;
            }));
            results.hidden = !list.length;
            input.setAttribute('aria-expanded', String(list.length > 0));
            paint();
        }
        function take(hit) {
            input.value = spec.keepText ? hit.label : '';
            show([]);
            spec.onPick(hit.id);
        }
        input.addEventListener('input', function () {
            var query = ns.fold(input.value.trim());
            show(query.length < 2 ? [] : spec.find(query).slice(0, 8));
        });
        input.addEventListener('keydown', function (ev) {
            if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && hits.length) {
                active = ev.key === 'ArrowDown' ? (active + 1) % hits.length : (active <= 0 ? hits.length : active) - 1;
                paint();
            } else if (ev.key === 'Enter' && hits.length) {
                take(hits[Math.max(active, 0)]);
            } else if (ev.key === 'Escape' && hits.length) {
                show([]);
                ev.stopPropagation();
            } else {
                return;
            }
            ev.preventDefault();
        });
        input.addEventListener('blur', function () { show([]); });
        show([]);
        return { el: wrap, clear: function () { input.value = ''; show([]); } };
    }

    /** "Colour by" buttons. modes: [{ id, label }] */
    function colourSwitch(modes, current, onChange) {
        var group = el('div', 'rv-group');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Colour by');
        group.appendChild(el('span', null, 'Colour by'));
        var buttons = modes.map(function (mode) {
            var b = button('btn', mode.label, function () {
                if (b.getAttribute('aria-pressed') === 'true') return;
                buttons.forEach(function (other) { other.setAttribute('aria-pressed', String(other === b)); });
                onChange(mode.id);
            });
            b.setAttribute('aria-pressed', String(mode.id === current));
            group.appendChild(b);
            return b;
        });
        return group;
    }

    /**
     * Fill `host` with legend entries. items: [{ label, color, title, key }].
     * With `toggle` ({ hidden, onToggle }) each entry is a button that shows
     * or hides its series; `hidden` keeps the choice between redraws.
     */
    function legend(host, items, toggle) {
        ns.setChildren(host, items.map(function (item) {
            var node = toggle ? button('legend-item') : el('span', 'legend-item');
            node.appendChild(swatch(item.color));
            node.appendChild(el('span', null, item.label));
            if (item.title) node.title = item.title;
            if (toggle) {
                node.setAttribute('aria-pressed', String(!toggle.hidden[item.key]));
                if (!item.title) node.title = 'Show or hide ' + item.label;
                node.addEventListener('click', function () {
                    toggle.hidden[item.key] = !toggle.hidden[item.key];
                    node.setAttribute('aria-pressed', String(!toggle.hidden[item.key]));
                    toggle.onToggle(item.key);
                });
            }
            return node;
        }));
    }

    /** Isolate one group. onChange(id | null) */
    function groupSelect(groups, onChange) {
        var wrap = el('label', 'select-label');
        wrap.appendChild(el('span', null, 'Group'));
        var select = el('select');
        var all = el('option', null, 'All groups');
        all.value = '';
        select.appendChild(all);
        groups.forEach(function (g) {
            var o = el('option', null, ns.truncateLabel(g.anchor + ' (' + g.size + ')', 34));
            o.value = String(g.id);
            select.appendChild(o);
        });
        select.addEventListener('change', function () { onChange(select.value === '' ? null : Number(select.value)); });
        wrap.appendChild(select);
        return { el: wrap, reset: function () { select.value = ''; } };
    }

    /**
     * The picture as text, grouped like the colours; rebuilt on opening and
     * on every refresh while open.
     * groups() → [{ name, color, rows: [Node | { label, meta }] }]
     */
    function listPanel(summary, groups) {
        var details = el('details', 'rv-list');
        var body = el('div', 'rv-list-scroll');
        body.tabIndex = 0;
        details.appendChild(el('summary', null, summary));
        details.appendChild(body);
        function rebuild() {
            var nodes = [];
            groups().forEach(function (group) {
                if (!group.rows.length) return;
                var head = el('h3');
                head.appendChild(swatch(group.color));
                head.appendChild(el('span', null, group.name + ' (' + group.rows.length + ')'));
                var ul = el('ul');
                group.rows.forEach(function (row) {
                    var li = el('li');
                    li.appendChild(row.node || el('span', null, row.label));
                    if (row.meta) li.appendChild(el('span', 'rv-list-meta', ' — ' + row.meta));
                    ul.appendChild(li);
                });
                nodes.push(head, ul);
            });
            ns.setChildren(body, nodes.length ? nodes : [el('p', 'rv-list-meta', 'Nothing to show')]);
        }
        function refresh() { if (details.open) rebuild(); }
        details.addEventListener('toggle', refresh);
        return { el: details, refresh: refresh };
    }

    /** One line of a side panel that leads somewhere. */
    function linkRow(spec) {
        var b = button('neighbour', null, spec.onClick);
        b.title = spec.title;
        b.appendChild(swatch(spec.color));
        var name = el('span', 'name', spec.label);
        if (spec.lang) name.lang = spec.lang;
        b.appendChild(name);
        if (spec.value != null) b.appendChild(el('span', 'w', String(spec.value)));
        return b;
    }
    function countRow(label, value, color) {
        var row = el('div', 'type-row');
        row.appendChild(swatch(color));
        row.appendChild(el('span', null, label));
        row.appendChild(el('span', 'type-val', String(value)));
        return row;
    }
    /** What kind of thing the panel shows. The colour is a swatch, not the
        text: half the palette is too light to read on white. */
    function sideType(label, color) {
        var tag = el('div', 'side-type');
        tag.appendChild(swatch(color));
        tag.appendChild(el('span', null, label));
        return tag;
    }

    ns.ui = {
        button: button,
        swatch: swatch,
        attachKeyboard: attachKeyboard,
        searchBox: searchBox,
        colourSwitch: colourSwitch,
        legend: legend,
        groupSelect: groupSelect,
        listPanel: listPanel,
        linkRow: linkRow,
        countRow: countRow,
        sideType: sideType
    };
})();
