/**
 * Publications dashboard: headline counts, publications per year by type,
 * types, topics, top keywords and top authors, and the matching publication
 * list. Every chart follows the shared facet bar, and clicking a bar sets
 * that facet (or clears it, the second time), so the dashboard doubles as a
 * drill-down.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV;
    var el = ns.el;
    var ui = ns.ui;
    var TOP = 15;
    var AFFILIATIONS = ['University of Bayreuth', 'External'];

    function baseOption(trigger, description) {
        var t = ns.THEME;
        return {
            animation: !ns.prefersReducedMotion(),
            animationDuration: 300,
            textStyle: { fontFamily: t.fontFamily, color: t.textMuted },
            // ECharts' own sentence reads out axis positions as if they were data.
            aria: { enabled: true, label: { description: description } },
            tooltip: {
                trigger: trigger,
                confine: true,
                backgroundColor: t.surface,
                borderColor: t.border,
                textStyle: { color: t.text }
            }
        };
    }
    function valueAxis() {
        var t = ns.THEME;
        return {
            type: 'value',
            minInterval: 1,
            axisLabel: { color: t.textMuted },
            splitLine: { lineStyle: { color: t.grid, opacity: 0.5 } }
        };
    }
    function categoryAxis(data) {
        var t = ns.THEME;
        return {
            type: 'category',
            data: data,
            axisTick: { show: false },
            axisLine: { lineStyle: { color: t.grid } },
            axisLabel: { color: t.text }
        };
    }

    /** { key: count } → keys by falling count. */
    function ranked(counts, tieBreak) {
        return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || tieBreak(a, b); });
    }
    function count(lists) {
        var counts = {};
        lists.forEach(function (list) { list.forEach(function (key) { counts[key] = (counts[key] || 0) + 1; }); });
        return counts;
    }

    function chartPanel(title, options) {
        options = options || {};
        var panel = el('section', 'panel ' + (options.cls || ''));
        var legend = el('div', 'legend chart-legend');
        var box = el('div', 'dash-chart' + (options.tall ? ' tall' : ''));
        panel.appendChild(el('h2', null, title));
        panel.appendChild(legend);
        panel.appendChild(box);
        if (options.note) panel.appendChild(el('p', 'rv-note', options.note));
        return { panel: panel, legend: legend, box: box, chart: null, title: title };
    }

    function render(container, data) {
        var facetHost = el('div');
        var stats = el('div', 'stat-row');
        var empty = el('section', 'panel dash-empty');
        var grid = el('div', 'dash-grid');
        ns.setChildren(container, [facetHost, stats, empty, grid]);
        var facets = ns.facets.create(facetHost, data, { embedHeight: 1500 });

        empty.appendChild(el('p', null, 'No publications match these filters.'));
        empty.appendChild(ui.button('btn', 'Reset the filters', facets.reset));

        var byYear = chartPanel('Publications per year', { cls: 'wide', note: 'Click a bar in any chart to filter by it; click it again to clear that filter.' });
        var byType = chartPanel('Publication types');
        var byTopic = data.clusters ? chartPanel('Topics', { note: 'Groups of similar publications on the semantic map.' }) : null;
        var byKeyword = chartPanel('Top keywords', { tall: true });
        var byAuthor = chartPanel('Top authors', { tall: true });
        [byYear, byType, byTopic, byKeyword, byAuthor].forEach(function (c) { if (c) grid.appendChild(c.panel); });

        var listPanel = el('section', 'panel wide');
        var listHead = el('h2');
        var listBody = el('div');
        listPanel.appendChild(listHead);
        listPanel.appendChild(listBody);
        listPanel.appendChild(ui.button('btn dash-csv', 'Download list (CSV)', function () {
            ns.downloadCsv([['ERef id', 'Year', 'Type', 'Title', 'Authors', 'Venue', 'DOI', 'Keywords', 'URL']].concat(
                facets.filtered().map(function (p) {
                    return [p.id, p.year, data.types[p.type], p.title, ns.authorNames(p), p.venue, p.doi,
                        p.keywords.map(function (k) { return data.keywords[k].label; }).join('; '), p.url];
                })), 'rais-publications');
        }));
        grid.appendChild(listPanel);

        function setOption(c, option, onClick) {
            if (!c.chart) {
                c.chart = ns.initChart(c.box);
                c.chart.on('click', onClick);
            }
            c.chart.setOption(option, true);
        }

        /**
         * Horizontal bars. rows: [{ label, full, value, color, id }];
         * `full` is the untruncated name for the tooltip.
         */
        function bars(c, rows, onClick) {
            var option = baseOption('item', c.title + '. ' + rows.map(function (r) { return (r.full || r.label) + ': ' + r.value; }).join('; '));
            option.tooltip.formatter = function (p) {
                var row = rows[p.dataIndex];
                return ns.escapeHtml(row.full || row.label) + ': <strong>' + row.value + '</strong>';
            };
            option.grid = { left: 8, right: 32, top: 8, bottom: 8, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' };
            option.xAxis = valueAxis();
            option.yAxis = categoryAxis(rows.map(function (r) { return r.label; }));
            option.yAxis.inverse = true;
            option.yAxis.axisLabel.width = Math.min(230, Math.max(120, c.box.clientWidth * 0.46));
            option.yAxis.axisLabel.overflow = 'truncate';
            option.series = [{
                type: 'bar',
                barMaxWidth: 18,
                itemStyle: { borderRadius: [0, 4, 4, 0] },
                label: { show: true, position: 'right', color: ns.THEME.textMuted },
                data: rows.map(function (r) { return { value: r.value, itemStyle: { color: r.color }, id: r.id }; })
            }];
            setOption(c, option, function (p) { onClick(p.data.id); });
        }

        function drawStats(pubs) {
            var authors = Object.keys(count(pubs.map(function (p) { return p.authors; })));
            ns.setChildren(stats, [
                [pubs.length, 'Publications'],
                [authors.length, 'Authors'],
                [authors.filter(function (a) { return data.authors[a].ubt; }).length, 'University of Bayreuth authors'],
                [Object.keys(count(pubs.map(function (p) { return p.keywords; }))).length, 'Distinct keywords']
            ].map(function (s) {
                var tile = el('div', 'stat');
                tile.appendChild(el('div', 'v', ns.formatNumber(s[0])));
                tile.appendChild(el('div', 'l', s[1]));
                return tile;
            }));
        }

        // Types switched off in the legend stay off between redraws.
        var hiddenTypes = {};
        function drawYears(pubs, typeCounts) {
            var codes = data.typeCodes.filter(function (code) { return typeCounts[code]; });
            var years = [];
            for (var next = facets.state.from; next <= facets.state.to; next++) years.push(next);
            var option = baseOption('axis', byYear.title + '. ' + years.map(function (y) {
                return y + ': ' + pubs.filter(function (p) { return p.year === y; }).length;
            }).join('; '));
            option.tooltip.axisPointer = { type: 'shadow' };
            // The visible legend is HTML: it wraps to as many lines as a
            // narrow screen needs instead of drawing over the plot.
            option.legend = { show: false, selected: {} };
            codes.forEach(function (code) { option.legend.selected[data.types[code]] = !hiddenTypes[code]; });
            option.grid = { left: 40, right: 12, top: 12, bottom: 28 };
            option.xAxis = categoryAxis(years.map(String));
            option.yAxis = valueAxis();
            option.series = codes.map(function (code) {
                return {
                    name: data.types[code],
                    type: 'bar',
                    stack: 'year',
                    barMaxWidth: 64,
                    itemStyle: { color: ns.typeColor(code), borderColor: ns.THEME.surface, borderWidth: 1 },
                    emphasis: { focus: 'series' },
                    data: years.map(function (year) {
                        return pubs.filter(function (p) { return p.year === year && p.type === code; }).length;
                    })
                };
            });
            setOption(byYear, option, function (p) {
                var year = Number(p.name);
                var only = facets.state.from === year && facets.state.to === year;
                facets.set(only ? { from: span.from, to: span.to } : { from: year, to: year });
            });
            ui.legend(byYear.legend, codes.map(function (code) {
                return { key: code, label: data.types[code], color: ns.typeColor(code) };
            }), {
                hidden: hiddenTypes,
                onToggle: function (code) { byYear.chart.dispatchAction({ type: 'legendToggleSelect', name: data.types[code] }); }
            });
        }
        var allYears = data.publications.map(function (p) { return p.year; }).filter(Boolean);
        var span = { from: Math.min.apply(null, allYears), to: Math.max.apply(null, allYears) };

        function draw() {
            var pubs = facets.filtered();
            drawStats(pubs);
            empty.hidden = pubs.length > 0;
            grid.hidden = !pubs.length;
            if (!pubs.length) return;

            var typeCounts = count(pubs.map(function (p) { return [p.type]; }));
            drawYears(pubs, typeCounts);

            bars(byType, ranked(typeCounts, function (a, b) { return data.typeCodes.indexOf(a) - data.typeCodes.indexOf(b); })
                .map(function (code) { return { label: data.types[code], value: typeCounts[code], color: ns.typeColor(code), id: code }; }),
            function (code) {
                var only = facets.state.types.length === 1 && facets.state.types[0] === code;
                facets.set({ types: only ? [] : [code] });
            });

            if (byTopic) {
                var topicCounts = count(pubs.map(function (p) { return p.cluster == null ? [] : [p.cluster]; }));
                bars(byTopic, data.clusters.filter(function (c) { return topicCounts[c.id]; }).map(function (c) {
                    return { label: (c.id + 1) + '. ' + c.label, full: c.terms.join(' · '), value: topicCounts[c.id], color: ns.clusterColor(c.id), id: c.id };
                }), function (id) { facets.toggle('cluster', id); });
            }

            var keywordCounts = count(pubs.map(function (p) { return p.keywords; }));
            bars(byKeyword, ranked(keywordCounts, function (a, b) { return a - b; }).slice(0, TOP).map(function (k) {
                return { label: data.keywords[k].label, value: keywordCounts[k], color: ns.THEME.accent, id: Number(k) };
            }), function (k) { facets.toggle('keyword', k); });

            var authorCounts = count(pubs.map(function (p) { return p.authors; }));
            bars(byAuthor, ranked(authorCounts, function (a, b) { return data.authors[a].label.localeCompare(data.authors[b].label); })
                .slice(0, TOP).map(function (a) {
                    return { label: data.authors[a].label, value: authorCounts[a], color: ns.COLORS[data.authors[a].ubt ? 0 : 1], id: Number(a) };
                }), function (a) { facets.toggle('author', a); });
            ui.legend(byAuthor.legend, AFFILIATIONS.map(function (label, i) { return { label: label, color: ns.COLORS[i] }; }));

            listHead.textContent = 'Publications (' + pubs.length + ')';
            ns.setChildren(listBody, [ns.pubList(pubs, 15)]);
        }

        draw();
        facets.onChange(draw);
        ns.trackRenderer(draw);
        container.setAttribute('data-ready', 'true');
    }

    function init(container) {
        var state = ns.asyncState(container);
        function run() {
            state.loading();
            ns.loadPublications().then(function (data) {
                render(container, data);
                state.ready();
            }).catch(function (error) {
                console.error('dashboard:', error);
                state.error('The dashboard could not be loaded.', run);
            });
        }
        run();
    }

    document.querySelectorAll('[data-rv="dashboard"]').forEach(init);
})();
