/**
 * Co-occurrence network (keywords or co-authors) of the RAIS publications:
 * the facets, toolbar, side panel, legend and text alternative around
 * graph-model.js (the data) and graph-map.js (the drawing).
 *
 * Ported from DREVisualizations asset/js/entity-graph.js (the AMIRA Entity
 * Network). Changed: every node and edge carries the publications behind it,
 * so the shared facet bar recounts node sizes and edge weights in the browser
 * while the layout stays put; the side panel lists a node's publications with
 * links to ERef; and the small groups that no link ties to the main network
 * can be left out.
 *
 * Copyright (C) the DREVisualizations authors and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV;
    var el = ns.el;
    var ui = ns.ui;
    var COLOURED_GROUPS = 8;

    function build(container, model, pubData, spec) {
        var nodes = model.nodes;
        var types = model.types;
        var noun = spec.noun;            // { one: 'keyword', many: 'keywords' }
        var aNoun = (/^[aeiou]/i.test(noun.one) ? 'an ' : 'a ') + noun.one;
        var selected = null;
        var pubOn = [];

        /* -- colours -- */
        var modes = [];
        if (types.length > 1) modes.push({ id: 'type', label: 'Affiliation' });
        if (model.communityCount) modes.push({ id: 'group', label: 'Group' });
        var wanted = (ns.params.get('color') || spec.color).replace('community', 'group');
        var colorMode = (modes.filter(function (m) { return m.id === wanted; })[0] || modes[0] || { id: 'type' }).id;
        function typeColor(type) { return ns.COLORS[type % ns.COLORS.length]; }
        function dimColor() { return ns.withAlpha(ns.THEME.muted, 0.45); }
        function groupColor(group) { return group >= 0 && group < COLOURED_GROUPS ? ns.COLORS[group] : dimColor(); }
        function nodeColor(n) { return colorMode === 'group' ? groupColor(n.community) : typeColor(n.type); }

        /* -- words -- */
        function publications(n) { return ns.plural(n, 'publication', 'publications'); }
        function links(n) { return ns.plural(n, 'link', 'links'); }

        /* -- frame -- */
        var facetHost = el('div');
        var panel = el('section', 'panel');
        var toolbar = el('div', 'rv-toolbar');
        var stage = el('div', 'stage');
        var canvasWrap = el('div');
        var canvas = el('div', 'canvas');
        canvas.setAttribute('role', 'application');
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label', spec.canvasLabel
            + ' Use the arrow keys to move between connected ' + noun.many + ' and Enter to select one.');
        var status = el('p', 'rv-status');
        var legend = el('div', 'legend');
        var legendNote = el('p', 'rv-note');
        var sidebar = el('aside', 'panel sidebar');
        sidebar.setAttribute('aria-label', 'Details');
        canvasWrap.appendChild(canvas);
        canvasWrap.appendChild(status);
        stage.appendChild(canvasWrap);
        stage.appendChild(sidebar);
        [toolbar, stage, legend, legendNote].forEach(function (node) { panel.appendChild(node); });
        ns.setChildren(container, [facetHost, panel]);

        var facets = ns.facets.create(facetHost, pubData, { embedHeight: 960 });

        /* -- side panel -- */
        function nodeRows(list, unit) {
            var wrap = el('div', 'neighbours');
            list.forEach(function (item) {
                var n = nodes[item.j];
                wrap.appendChild(ui.linkRow({
                    label: n.label, value: item.w, color: nodeColor(n),
                    title: n.label + ': ' + item.w + ' ' + unit,
                    onClick: function () { goTo(item.j); }
                }));
            });
            return wrap;
        }
        function showOverview() {
            var counts = types.map(function () { return 0; });
            model.visible().forEach(function (i) { counts[nodes[i].type]++; });
            var parts = [el('div', 'side-title', spec.title)];
            types.forEach(function (label, i) {
                if (counts[i]) parts.push(ui.countRow(label, counts[i], colorMode === 'type' ? typeColor(i) : ns.THEME.muted));
            });
            var hubs = model.hubs(12);
            if (hubs.length) {
                parts.push(el('div', 'side-sub', 'Most connected'));
                parts.push(nodeRows(hubs.map(function (j) { return { j: j, w: model.degree[j] }; }), 'links'));
            }
            parts.push(el('p', 'side-hint', counts.some(Boolean)
                ? 'Click ' + aNoun + ' to see its connections and publications.'
                : 'No ' + noun.one + ' matches these filters.'));
            ns.setChildren(sidebar, parts);
        }
        function showDetail(index) {
            var n = nodes[index];
            var near = model.neighbours(index);
            var pubs = n.pubs.filter(function (p) { return pubOn[p]; }).map(function (p) { return pubData.publications[p]; });
            var actions = el('div', 'side-actions');
            var filter = ui.button('btn', spec.filterLabel, function () {
                var patch = {};
                patch[spec.facet] = n.entity;
                facets.set(patch);
            });
            filter.title = 'Show only the publications with this ' + noun.one;
            actions.appendChild(filter);
            actions.appendChild(ui.button('btn', 'Back to overview', function () {
                select(null);
                ns.revealStacked(panel);
            }));
            ns.setChildren(sidebar, [
                ui.sideType(types.length > 1 ? types[n.type] : noun.label, nodeColor(n)),
                el('div', 'side-heading', n.label),
                el('div', 'side-stats', publications(model.nodeCount[index]) + ' · '
                    + ns.plural(model.degree[index], 'connection', 'connections')),
                actions,
                near.length ? el('div', 'side-sub', 'Strongest connections (' + Math.min(near.length, 15) + ' of ' + near.length + ')') : null,
                near.length ? nodeRows(near.slice(0, 15), 'shared publications') : null,
                el('div', 'side-sub', 'Publications (' + pubs.length + ')'),
                ns.pubList(pubs, 6)
            ]);
        }
        function showSide() { if (selected == null) showOverview(); else showDetail(selected); }

        /* -- state changes -- */
        function select(index) {
            selected = index;
            ns.setParams({ select: index == null ? null : nodes[index].label });
            map.select(index);
            clear.disabled = !clearable();
            showSide();
        }
        /** Select a node and move to it, bringing it back if it is hidden. */
        function goTo(index) {
            if (!model.nodeVisible[index] && nodes[index].component > 0 && model.filters.mainOnly) setMainOnly(false);
            select(index);
            map.goTo(index);
        }
        function clearable() { return model.filtersActive() || selected != null; }
        function applyFilters() {
            model.refresh();
            if (selected != null && !model.nodeVisible[selected]) {
                selected = null;
                ns.setParams({ select: null });
                map.select(null);
            }
            var shown = model.visible();
            status.textContent = ns.plural(shown.length, noun.one, noun.many) + ' · ' + links(model.linkCount()) + ' shown'
                + (model.hiddenSeparate ? ' · ' + ns.formatNumber(model.hiddenSeparate) + ' more in small groups with no link to these' : '');
            clear.disabled = !clearable();
            map.update();
            drawLegend();
            list.refresh();
            showSide();
            return shown;
        }
        function recount() {
            pubOn = pubData.publications.map(facets.matches);
            model.recount(pubOn);
        }
        function setMainOnly(on) {
            model.filters.mainOnly = on;
            if (separate) separate.checked = !on;
            ns.setParams({ small: on === spec.mainOnly ? null : (on ? '0' : '1') });
            map.fit(applyFilters(), 500);
        }

        /* -- toolbar -- */
        var search = ui.searchBox({
            placeholder: 'Find ' + aNoun + '…',
            label: 'Find ' + aNoun,
            keepText: true,
            find: function (query) {
                return nodes.map(function (n, i) { return { id: i, label: n.label, meta: publications(model.nodeCount[i]) }; })
                    .filter(function (hit) {
                        var reachable = model.nodeVisible[hit.id] || (model.filters.mainOnly && nodes[hit.id].component > 0 && model.nodeCount[hit.id] > 0);
                        return reachable && ns.fold(hit.label).indexOf(query) !== -1;
                    });
            },
            onPick: function (index) { goTo(index); ns.revealStacked(canvas); }
        });
        toolbar.appendChild(search.el);

        var chips = types.length < 2 ? [] : types.map(function (label, i) {
            var chip = ui.button('chip', null, function () {
                model.filters.types[i] = !model.filters.types[i];
                chip.setAttribute('aria-pressed', String(model.filters.types[i]));
                applyFilters();
            });
            chip.setAttribute('aria-pressed', 'true');
            chip.appendChild(ui.swatch(typeColor(i)));
            chip.appendChild(el('span', null, label));
            toolbar.appendChild(chip);
            return chip;
        });

        var weightLabel = el('label', 'select-label');
        weightLabel.appendChild(el('span', null, 'Shared publications'));
        var weight = el('select');
        [1, 2, 3, 5].forEach(function (v) {
            var o = el('option', null, v === 1 ? 'Any' : v + ' or more');
            o.value = String(v);
            weight.appendChild(o);
        });
        weight.addEventListener('change', function () {
            model.filters.minWeight = Number(weight.value);
            applyFilters();
        });
        weightLabel.appendChild(weight);
        toolbar.appendChild(weightLabel);

        var groups = null;
        if (model.groups.length > 1) {
            groups = ui.groupSelect(model.groups, function (id) {
                model.filters.group = id;
                map.fit(applyFilters(), 500);
            });
            toolbar.appendChild(groups.el);
        }

        var separate = null;
        if (model.separateCount) {
            var separateLabel = el('label', 'select-label');
            separate = el('input');
            separate.type = 'checkbox';
            separate.addEventListener('change', function () { setMainOnly(!separate.checked); });
            separateLabel.appendChild(separate);
            separateLabel.appendChild(el('span', null, 'Show small separate groups'));
            toolbar.appendChild(separateLabel);
        }

        var clear = ui.button('btn', 'Clear', function () {
            model.resetFilters();
            chips.forEach(function (chip) { chip.setAttribute('aria-pressed', 'true'); });
            weight.value = '1';
            if (groups) groups.reset();
            search.clear();
            select(null);
            setMainOnly(spec.mainOnly);
        });
        clear.title = 'Undo the choices in this row and drop the selection (the filters above stay)';
        toolbar.appendChild(clear);
        toolbar.appendChild(el('div', 'rv-spacer'));

        if (modes.length > 1) {
            toolbar.appendChild(ui.colourSwitch(modes, colorMode, function (mode) {
                colorMode = mode;
                ns.setParams({ color: mode === spec.color ? null : mode });
                recolour();
            }));
        }
        function resetView() {
            select(null);
            map.fit(model.visible(), 500);
        }
        var reset = ns.iconButton(ns.ICONS.reset, 'Reset view');
        reset.addEventListener('click', resetView);
        var png = ns.iconButton(ns.ICONS.save, 'Save this network as an image');
        png.addEventListener('click', function () { ns.download(map.png(), spec.name + '.png'); });
        var csv = ns.iconButton(ns.ICONS.csv, 'Download the visible ' + noun.many + ' (CSV)');
        csv.addEventListener('click', function () {
            var typed = types.length > 1;
            ns.downloadCsv([[noun.label].concat(typed ? ['Affiliation'] : [], ['Publications', 'Links', 'Group'])].concat(
                model.visible().map(function (i) {
                    var n = nodes[i];
                    return [n.label].concat(typed ? [types[n.type]] : [],
                        [model.nodeCount[i], model.degree[i], n.community >= 0 ? n.community + 1 : '']);
                })), spec.name);
        });
        [reset, png, csv].forEach(function (b) { toolbar.appendChild(b); });

        /* -- legend -- */
        function drawLegend() {
            if (colorMode === 'type') {
                // One type needs no key; several are named on their chips.
                ui.legend(legend, types.length > 1 ? types.map(function (label, i) { return { label: label, color: typeColor(i) }; }) : []);
                legendNote.textContent = '';
                return;
            }
            var shown = {};
            model.visible().forEach(function (i) { shown[nodes[i].community] = true; });
            ui.legend(legend, model.groups.filter(function (g) { return g.id < COLOURED_GROUPS && shown[g.id]; }).map(function (g) {
                return { label: ns.truncateLabel(g.anchor, 28) + ' …', color: groupColor(g.id), title: g.anchor + ' and ' + (g.size - 1) + ' more' };
            }).concat([{ label: 'Smaller groups', color: dimColor() }]));
            legendNote.textContent = 'A group is a set of ' + noun.many
                + ' that keep appearing together (Louvain), named after its most connected member.';
        }
        function recolour() {
            map.recolour();
            chips.forEach(function (chip, i) { chip.firstChild.style.background = typeColor(i); });
            drawLegend();
            list.refresh();
            showSide();
        }

        /* -- text alternative -- */
        var list = ui.listPanel('See these ' + noun.many + ' as a list', function () {
            return types.map(function (label, t) {
                return {
                    name: label,
                    color: types.length > 1 ? typeColor(t) : ns.THEME.muted,
                    rows: model.visible().filter(function (i) { return nodes[i].type === t; }).map(function (i) {
                        return { label: nodes[i].label, meta: publications(model.nodeCount[i]) + ' · ' + links(model.degree[i]) };
                    })
                };
            });
        });
        panel.appendChild(list.el);

        /* -- go -- */
        var preset = ns.params.get('select');
        var small = ns.params.get('small');
        if (small === '1' || small === '0') model.filters.mainOnly = small === '0';
        if (separate) separate.checked = !model.filters.mainOnly;
        recount();
        model.refresh();
        var map = ns.graphMap.create(canvas, model, {
            colorOf: function () {
                return colorMode === 'group'
                    ? { by: 'comm', colors: ns.COLORS.slice(0, Math.min(COLOURED_GROUPS, model.communityCount)), other: dimColor() }
                    : { by: 'type', colors: types.map(function (_t, i) { return typeColor(i); }), other: ns.THEME.muted };
            },
            hoverHtml: function (index) {
                var n = nodes[index];
                var bits = (types.length > 1 ? [types[n.type]] : []).concat([publications(model.nodeCount[index]), links(model.degree[index])]);
                return '<strong>' + ns.escapeHtml(n.label) + '</strong><span class="popup-meta">' + ns.escapeHtml(bits.join(' · ')) + '</span>';
            },
            onPick: function (index) {
                select(index);
                if (index != null) ns.revealStacked(sidebar);
            },
            onReady: function () {
                var index = preset ? model.find(preset) : null;
                if (index != null) goTo(index);
                container.setAttribute('data-ready', 'true');
            }
        });
        applyFilters();
        facets.onChange(function () {
            recount();
            // The picture stays put unless the filter leaves nothing in view.
            var shown = applyFilters();
            if (shown.length && !map.shows(shown)) map.fit(shown, 500);
        });
        ns.trackRenderer(recolour);
        ui.attachKeyboard(canvas, {
            order: model.visible,
            neighbours: function (i) { return model.neighbours(i).map(function (nb) { return nb.j; }); },
            describe: function (i) {
                var n = nodes[i];
                return [n.label].concat(types.length > 1 ? [types[n.type]] : [],
                    [publications(model.nodeCount[i]), links(model.degree[i])]).join(', ') + '. Press Enter to select.';
            },
            onFocus: map.focus,
            onActivate: function (i) { select(i === selected ? null : i); },
            onEscape: function () {
                if (selected == null) return false;
                select(null);
                return true;
            },
            onZoom: map.zoom,
            onFit: resetView
        });
    }

    function init(container) {
        var state = ns.asyncState(container);
        var attr = function (name) { return container.getAttribute('data-' + name) || ''; };
        var spec = {
            src: attr('src'),
            facet: attr('facet'),       // facet the node maps to: 'keyword' | 'author'
            name: attr('name'),
            title: attr('title'),
            canvasLabel: attr('label'),
            filterLabel: attr('filter-label'),
            color: attr('color'),       // default colouring: 'type' | 'group'
            mainOnly: attr('components') === 'main',
            noun: { one: attr('noun'), many: attr('nouns'), label: attr('noun-label') }
        };
        function run() {
            state.loading();
            Promise.all([ns.fetchJson(spec.src), ns.loadPublications(), ns.ensureLibs({ maplibre: true })]).then(function (res) {
                var model = ns.graphModel.create(res[0], { mainOnly: spec.mainOnly });
                if (!model.nodes.length) {
                    state.empty('There is no network to show yet.');
                    return;
                }
                build(container, model, res[1], spec);
                state.ready();
            }).catch(function (err) {
                console.error('network:', err);
                state.error('The network could not be loaded.', run);
            });
        }
        run();
    }

    document.querySelectorAll('[data-rv="network"]').forEach(init);
})();
