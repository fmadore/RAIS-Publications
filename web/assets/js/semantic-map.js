/**
 * Semantic map of the RAIS publications. Ported from DREVisualizations
 * asset/js/semantic-map.js (the AMIRA "Records by similarity" block): the
 * same ECharts scatter of the precomputed UMAP layout, the same faint
 * series for low-signal records, colour-by control and title search, and
 * the record list as the text alternative. Added here: the shared facet bar
 * (non-matching publications stay on the map as grey context), a detail
 * panel with each publication's nearest neighbours in the embedding space,
 * a keyboard walk, and ?color=type|cluster and ?select=<ERef id>.
 *
 * Copyright (C) the DREVisualizations authors and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV;
    var el = ns.el;
    var ui = ns.ui;
    var NO_TOPIC = -1;
    var CONTEXT = 'Outside the current filter';

    /* -- what a colour stands for: a publication type or a topic -- */
    function groupKey(item, mode) { return mode === 'cluster' ? String(item.cluster) : item.type; }
    function groupOrder(mode) {
        return mode === 'cluster'
            ? ns.data.clusters.map(function (c) { return String(c.id); }).concat(String(NO_TOPIC))
            : ns.data.typeCodes;
    }
    function groupName(key, mode) {
        if (mode !== 'cluster') return ns.data.types[key];
        return Number(key) === NO_TOPIC ? 'No topic' : (Number(key) + 1) + '. ' + ns.clusterLabel(Number(key));
    }
    function groupTitle(key, mode) {
        if (mode !== 'cluster') return undefined;
        var topic = ns.data.clusters.filter(function (c) { return String(c.id) === key; })[0];
        return topic ? topic.terms.join(' · ') : 'Too little description to place these publications in a topic';
    }
    function groupColor(key, mode) { return mode === 'cluster' ? ns.clusterColor(Number(key)) : ns.typeColor(key); }

    /** Matching items by group, in legend order: [{ key, items }] */
    function grouped(items, mode) {
        return groupOrder(mode).map(function (key) {
            return { key: key, items: items.filter(function (item) { return item.matches && groupKey(item, mode) === key; }) };
        }).filter(function (g) { return g.items.length; });
    }

    function seriesFor(items, mode, selected, focused) {
        function data(list) { return list.map(function (item) { return { value: [item.x, item.y], index: item.index }; }); }
        function ring(item, color, size) {
            return {
                type: 'scatter', symbolSize: size, silent: true, z: 10,
                itemStyle: { color: 'transparent', borderColor: color, borderWidth: 2.5 },
                data: data([item])
            };
        }
        // Context first, so the coloured points draw on top of it.
        var series = [{
            name: CONTEXT,
            type: 'scatter',
            symbolSize: 6,
            itemStyle: { color: ns.THEME.muted, opacity: 0.22 },
            emphasis: { disabled: true },
            data: data(items.filter(function (item) { return !item.matches; }))
        }];
        grouped(items, mode).forEach(function (group) {
            // Pale low-signal points are a series of their own; both share
            // the group's name, so the legend toggles them as one.
            [false, true].forEach(function (faint) {
                series.push({
                    name: group.key,
                    type: 'scatter',
                    symbolSize: 10,
                    itemStyle: { color: groupColor(group.key, mode), opacity: faint ? 0.35 : 0.85, borderColor: ns.THEME.surface, borderWidth: 1 },
                    emphasis: { focus: 'series', scale: 1.5 },
                    data: data(group.items.filter(function (item) { return item.lowSignal === faint; }))
                });
            });
        });
        if (selected) series.push(ring(selected, ns.THEME.text, 20));
        if (focused) series.push(ring(focused, ns.THEME.accent, 24));
        return series;
    }

    function tooltip(params) {
        var pub = ns.data.publications[params.data.index];
        if (!pub) return '';
        return '<strong>' + ns.escapeHtml(ns.truncateLabel(pub.title, 120)) + '</strong><br>'
            + ns.escapeHtml(ns.authorNames(pub, 3)) + '<br>'
            + '<span style="opacity:.75">' + ns.escapeHtml([ns.data.types[pub.type], pub.year].filter(Boolean).join(' · ')) + '</span>';
    }

    function render(container, data, semantic) {
        var items = data.publications.map(function (pub, i) {
            var p = semantic.points[i];
            return {
                index: i, id: pub.id, title: pub.title, year: pub.year, type: pub.type,
                x: p[0], y: p[1], cluster: p[2], lowSignal: !!p[3], matches: true
            };
        });
        var byId = {};
        items.forEach(function (item) { byId[item.id] = item; });
        function neighbours(item) {
            return (semantic.similar[String(item.id)] || []).filter(function (pair) { return byId[pair[0]]; });
        }

        var mode = /^(cluster|topic)$/.test(ns.params.get('color') || '') ? 'cluster' : 'type';
        var selected = byId[ns.params.get('select')] || null;
        var focused = null;
        var hidden = {};          // groups switched off in the legend
        var zoomed = false;

        /* -- frame -- */
        var facetHost = el('div');
        var stage = el('div', 'stage');
        var panel = el('section', 'panel');
        var toolbar = el('div', 'rv-toolbar');
        var canvasWrap = el('div', 'canvas-wrap');
        var canvas = el('div', 'canvas');
        canvas.setAttribute('role', 'application');
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label', 'Map of the publications; publications about similar topics are close to each other. '
            + 'Use left and right to move between publications, up and down for the most similar ones, and Enter to select one.');
        var zoomButtons = el('div', 'canvas-zoom');
        canvasWrap.appendChild(canvas);
        canvasWrap.appendChild(zoomButtons);
        var legend = el('div', 'legend');
        var status = el('p', 'rv-status');
        var coarse = window.matchMedia('(pointer: coarse)').matches;
        var note = el('p', 'rv-note',
            'Only the distance between dots matters; the axes have no meaning. Pale dots have little or no '
            + 'abstract and keywords, so their position is less reliable. '
            + (coarse ? 'Pinch or use the buttons to zoom, then drag to move.' : 'Hold Ctrl and scroll, or use the buttons, to zoom; then drag to move.'));
        var sidebar = el('aside', 'panel sidebar');
        sidebar.setAttribute('aria-label', 'Details');
        [toolbar, canvasWrap, legend, status, note].forEach(function (node) { panel.appendChild(node); });
        stage.appendChild(panel);
        stage.appendChild(sidebar);
        ns.setChildren(container, [facetHost, stage]);
        var facets = ns.facets.create(facetHost, data, { embedHeight: 900 });

        /* -- chart -- */
        // ECharts takes every wheel event over the chart, even the ones it
        // then ignores for lack of Ctrl, and the page would not scroll.
        ['wheel', 'mousewheel'].forEach(function (type) {
            canvas.addEventListener(type, function (ev) {
                if (!ev.ctrlKey && !ev.metaKey) ev.stopPropagation();
            }, { capture: true, passive: true });
        });
        var chart = ns.initChart(canvas);

        function zoomAxis(axis) {
            // Dragging moves the map once it is zoomed in. Before that there
            // is nowhere to move to, and on a phone the drag is a page scroll.
            var option = { id: axis, type: 'inside', filterMode: 'none', zoomOnMouseWheel: 'ctrl', moveOnMouseMove: zoomed, preventDefaultMouseMove: zoomed };
            option[axis + 'AxisIndex'] = 0;
            return option;
        }
        function draw() {
            var shown = {};
            grouped(items, mode).forEach(function (g) { shown[g.key] = !hidden[g.key]; });
            chart.setOption({
                animation: !ns.prefersReducedMotion(),
                animationDuration: 300,
                textStyle: { fontFamily: ns.THEME.fontFamily },
                tooltip: {
                    trigger: 'item', confine: true, formatter: tooltip,
                    backgroundColor: ns.THEME.surface, borderColor: ns.THEME.border, textStyle: { color: ns.THEME.text }
                },
                // The canvas has its own description; ECharts' lists every value.
                aria: { enabled: false },
                legend: { show: false, selected: shown },
                grid: { left: 12, right: 12, top: 12, bottom: 12 },
                xAxis: { type: 'value', show: false, scale: true },
                yAxis: { type: 'value', show: false, scale: true },
                dataZoom: [zoomAxis('x'), zoomAxis('y')],
                series: seriesFor(items, mode, selected, focused)
            }, { replaceMerge: ['series', 'legend'] });
        }
        function drawLegend() {
            ui.legend(legend, grouped(items, mode).map(function (g) {
                return { key: g.key, label: groupName(g.key, mode), title: groupTitle(g.key, mode), color: groupColor(g.key, mode) };
            }), { hidden: hidden, onToggle: draw });
        }
        function windows() { return chart.getOption().dataZoom.map(function (z) { return [z.start, z.end]; }); }
        chart.on('datazoom', function () {
            var now = windows().some(function (w) { return w[1] - w[0] < 99.5; });
            if (now === zoomed) return;
            zoomed = now;
            chart.setOption({ dataZoom: [zoomAxis('x'), zoomAxis('y')] });
        });
        function setZoom(ranges) {
            chart.dispatchAction({
                type: 'dataZoom',
                batch: ranges.map(function (r, i) { return { dataZoomIndex: i, start: r[0], end: r[1] }; })
            });
        }
        function zoom(direction) {
            setZoom(windows().map(function (w) {
                var width = Math.min(100, Math.max(4, (w[1] - w[0]) * (direction > 0 ? 0.7 : 1 / 0.7)));
                var start = Math.min(100 - width, Math.max(0, (w[0] + w[1] - width) / 2));
                return [start, start + width];
            }));
        }
        function fitAll() { setZoom([[0, 100], [0, 100]]); }

        /* -- side panel -- */
        function dotColor(item) { return groupColor(groupKey(item, mode), mode); }
        function showOverview() {
            var parts = [el('div', 'side-title', mode === 'cluster' ? 'Topics' : 'Publication types')];
            grouped(items, mode).forEach(function (g) {
                if (mode === 'cluster' && Number(g.key) !== NO_TOPIC) {
                    parts.push(ui.linkRow({
                        label: groupName(g.key, mode), value: g.items.length, color: groupColor(g.key, mode),
                        title: 'Show only this topic: ' + groupTitle(g.key, mode),
                        onClick: function () { facets.toggle('cluster', Number(g.key)); }
                    }));
                } else parts.push(ui.countRow(groupName(g.key, mode), g.items.length, groupColor(g.key, mode)));
            });
            parts.push(el('p', 'side-hint', items.some(function (item) { return item.matches; })
                ? 'Click a dot to see the publication and its nearest neighbours.'
                : 'No publications match these filters.'));
            ns.setChildren(sidebar, parts);
        }
        function showDetail() {
            var pub = data.publications[selected.index];
            var heading = el('div', 'side-heading');
            heading.appendChild(ns.pubLink(pub));
            var parts = [
                ui.sideType(data.types[pub.type], ns.typeColor(pub.type)),
                heading,
                el('div', 'side-stats', [ns.authorNames(pub), pub.year, pub.venue].filter(Boolean).join(' · '))
            ];
            if (pub.cluster != null) {
                parts.push(ui.linkRow({
                    label: 'Topic ' + groupName(String(pub.cluster), 'cluster'), color: ns.clusterColor(pub.cluster),
                    title: 'Show only this topic: ' + groupTitle(String(pub.cluster), 'cluster'),
                    onClick: function () { facets.set({ cluster: pub.cluster }); }
                }));
            }
            if (pub.keywords.length) {
                var chips = el('div', 'chips');
                pub.keywords.forEach(function (k) {
                    var chip = ui.button('chip', data.keywords[k].label, function () { facets.set({ keyword: k }); });
                    chip.title = 'Show only publications with this keyword';
                    chips.appendChild(chip);
                });
                parts.push(el('div', 'side-sub', 'Keywords'), chips);
            }
            parts.push(el('div', 'side-sub', 'Most similar publications'));
            var near = el('div', 'neighbours');
            neighbours(selected).forEach(function (pair) {
                var target = byId[pair[0]];
                near.appendChild(ui.linkRow({
                    label: target.title, value: pair[1].toFixed(2), color: dotColor(target),
                    title: target.title + ' (cosine similarity ' + pair[1].toFixed(2) + ')',
                    onClick: function () { select(target, true); }
                }));
            });
            parts.push(near.firstChild ? near
                : el('p', 'side-hint', 'This publication has too little description to recommend neighbours.'));
            var actions = el('div', 'side-actions');
            var open = el('a', 'btn', 'Open in ERef');
            open.href = pub.url;
            open.target = '_blank';
            open.rel = 'noopener';
            actions.appendChild(open);
            actions.appendChild(ui.button('btn', 'Back to overview', function () { select(null, true); }));
            parts.push(actions);
            ns.setChildren(sidebar, parts);
            sidebar.scrollTop = 0;
        }
        function showSide() { if (selected) showDetail(); else showOverview(); }

        /* -- state changes -- */
        /** `reveal` for a person's click; redraws never scroll the page. */
        function select(item, reveal) {
            selected = item;
            ns.setParams({ select: item ? String(item.id) : null });
            draw();
            showSide();
            // After the panel is filled: the page must be tall enough to scroll.
            if (reveal) ns.revealStacked(item ? sidebar : panel);
        }
        function repaint() {
            draw();
            drawLegend();
            list.refresh();
            showSide();
        }
        function applyFacets() {
            items.forEach(function (item) { item.matches = facets.matches(data.publications[item.index]); });
            var shown = items.filter(function (item) { return item.matches; });
            var faint = shown.filter(function (item) { return item.lowSignal; }).length;
            status.textContent = ns.plural(shown.length, 'publication', 'publications') + ' shown'
                + (faint ? ' · ' + faint + ' with little description' : '');
            repaint();
        }
        chart.on('click', function (params) {
            if (params.data && items[params.data.index]) select(items[params.data.index], true);
        });

        /* -- toolbar -- */
        toolbar.appendChild(ui.colourSwitch([{ id: 'type', label: 'Publication type' }, { id: 'cluster', label: 'Topic' }], mode, function (next) {
            mode = next;
            hidden = {};
            ns.setParams({ color: mode === 'cluster' ? 'cluster' : null });
            repaint();
        }));
        toolbar.appendChild(ui.searchBox({
            placeholder: 'Find a publication by title…',
            label: 'Find a publication on the map',
            find: function (query) {
                return items.filter(function (item) { return ns.fold(item.title).indexOf(query) !== -1; })
                    .map(function (item) { return { id: item.id, label: ns.truncateLabel(item.title, 70), meta: item.year }; });
            },
            onPick: function (id) { select(byId[id], true); }
        }).el);
        toolbar.appendChild(el('div', 'rv-spacer'));
        function tool(host, icon, label, onClick) {
            var b = ns.iconButton(icon, label);
            b.addEventListener('click', onClick);
            host.appendChild(b);
        }
        tool(toolbar, ns.ICONS.reset, 'Reset zoom and selection', function () { fitAll(); select(null); });
        tool(toolbar, ns.ICONS.save, 'Save the map as an image', function () {
            ns.download(chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: ns.THEME.surface }), 'rais-semantic-map.png');
        });
        tool(zoomButtons, ns.ICONS.plus, 'Zoom in', function () { zoom(1); });
        tool(zoomButtons, ns.ICONS.minus, 'Zoom out', function () { zoom(-1); });

        /* -- text alternative: every matching publication, as a link -- */
        var list = ui.listPanel('List of the publications on the map', function () {
            return grouped(items, mode).map(function (g) {
                return {
                    name: groupName(g.key, mode),
                    color: groupColor(g.key, mode),
                    rows: g.items.slice().sort(function (a, b) { return a.title.localeCompare(b.title, 'en'); }).map(function (item) {
                        return { node: ns.pubLink(data.publications[item.index]), meta: item.year };
                    })
                };
            });
        });
        panel.appendChild(list.el);

        /* -- keyboard -- */
        ui.attachKeyboard(canvas, {
            order: function () { return items.filter(function (item) { return item.matches; }).map(function (item) { return item.index; }); },
            neighbours: function (i) { return neighbours(items[i]).map(function (pair) { return byId[pair[0]].index; }); },
            describe: function (i) {
                var pub = data.publications[i];
                return [pub.title, ns.authorNames(pub, 3), pub.year, data.types[pub.type]].filter(Boolean).join(', ') + '. Press Enter to select.';
            },
            onFocus: function (i) { focused = i == null ? null : items[i]; draw(); },
            onActivate: function (i) { select(selected === items[i] ? null : items[i]); },
            onEscape: function () {
                if (!selected) return false;
                select(null);
                return true;
            },
            onZoom: zoom,
            onFit: fitAll
        });

        applyFacets();
        facets.onChange(applyFacets);
        ns.trackRenderer(repaint);
        container.setAttribute('data-ready', 'true');
    }

    function init(container) {
        var state = ns.asyncState(container);
        function run() {
            state.loading();
            Promise.all([
                ns.loadPublications(),
                ns.fetchJson('data/semantic-map.json')
            ]).then(function (values) {
                var semantic = values[1];
                if (!semantic || semantic.schemaVersion !== 1 || semantic.points.length !== values[0].publications.length) {
                    var schema = new Error('Unsupported semantic map');
                    schema.unavailable = true;
                    throw schema;
                }
                render(container, values[0], semantic);
                state.ready();
            }).catch(function (error) {
                console.error('semantic-map:', error);
                if (error && (error.unavailable || error.status === 404)) {
                    state.unavailable('The semantic map has not been built yet. It is generated with the embedding model on the next scheduled build.');
                } else {
                    state.error('The map could not be loaded.', run);
                }
            });
        }
        run();
    }

    document.querySelectorAll('[data-rv="semantic-map"]').forEach(init);
})();
