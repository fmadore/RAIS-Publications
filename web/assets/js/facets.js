/**
 * The facet bar every page shares: year range, publication type, keyword,
 * author and topic (the semantic-map cluster). The state round-trips through
 * the URL, so a link or an iframe src can preset any facet:
 *
 *   ?year=2023-2025        one year (year=2024) or an inclusive range
 *   ?type=article,preprint ERef type codes (comma-separated) or labels
 *   ?keyword=Explainable AI (XAI)   a keyword label, any case or accents
 *   ?author=Kühl, Niklas   "Family, Given" or "Given Family"
 *   ?cluster=3             topic number as shown in the Topic list (1-based)
 *
 * A preset that matches nothing is ignored, and the bar says so: showing
 * every publication without a word would pass for the filtered view.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV = window.RV || {};
    var URL_KEYS = ['year', 'years', 'type', 'keyword', 'author', 'cluster', 'topic'];

    /* -- state, without the page (tests/js) -- */

    function resolveLabel(list, value, formsOf) {
        var q = ns.fold(value).trim();
        if (!q) return null;
        for (var i = 0; i < list.length; i++) {
            if (formsOf(list[i]).some(function (form) { return ns.fold(form) === q; })) return i;
        }
        return null;
    }
    function labelOnly(item) { return [item.label]; }
    function keywordForms(keyword) {
        // The label, the label without its "(ACRONYM)", the acronym, and
        // every spelling the build merged into it.
        var forms = [keyword.label].concat(keyword.variants || []);
        var m = /^(.*?)\s*\(([^()]+)\)$/.exec(keyword.label);
        if (m) forms.push(m[1], m[2]);
        return forms;
    }
    function authorForms(author) {
        var forms = [];
        [author.label].concat(author.variants || []).forEach(function (name) {
            var parts = name.split(', ');
            forms.push(name);
            if (parts.length === 2) forms.push(parts[1] + ' ' + parts[0]);
        });
        return forms;
    }

    function yearSpan(data) {
        var years = data.publications.map(function (p) { return p.year; }).filter(Boolean);
        return { min: Math.min.apply(null, years), max: Math.max.apply(null, years) };
    }
    function emptyState(data) {
        var span = yearSpan(data);
        return { from: span.min, to: span.max, types: [], keyword: null, author: null, cluster: null };
    }

    /** URL parameters → { state, problems: [sentence] } */
    function parse(params, data) {
        var span = yearSpan(data);
        var state = emptyState(data);
        var problems = [];

        var year = params.get('year') || params.get('years');
        if (year) {
            var m = /^(\d{4})(?:\s*[-–:]\s*(\d{4}))?$/.exec(year.trim());
            var from = m && Math.min(Number(m[1]), Number(m[2] || m[1]));
            var to = m && Math.max(Number(m[1]), Number(m[2] || m[1]));
            if (!m || to < span.min || from > span.max) problems.push('No publications for the year “' + year + '”.');
            else {
                state.from = Math.max(span.min, from);
                state.to = Math.min(span.max, to);
            }
        }
        (params.get('type') || '').split(',').forEach(function (value) {
            value = value.trim();
            if (!value) return;
            var code = Object.keys(data.types).filter(function (c) {
                return c === value.toLowerCase() || ns.fold(data.types[c]) === ns.fold(value);
            })[0];
            if (!code) problems.push('No publication type “' + value + '”.');
            else if (state.types.indexOf(code) === -1) state.types.push(code);
        });
        [['keyword', data.keywords, keywordForms], ['author', data.authors, authorForms]].forEach(function (facet) {
            var value = params.get(facet[0]);
            if (!value) return;
            state[facet[0]] = resolveLabel(facet[1], value, facet[2]);
            if (state[facet[0]] == null) problems.push('No ' + facet[0] + ' “' + value + '”.');
        });
        var topic = params.get('cluster') || params.get('topic');
        if (topic) {
            var clusters = data.clusters || [];
            var hit = clusters.filter(function (c) { return String(c.id + 1) === topic.trim(); })[0]
                || clusters[resolveLabel(clusters, topic, labelOnly)];
            if (hit) state.cluster = hit.id; else problems.push('No topic “' + topic + '”.');
        }
        return { state: state, problems: problems };
    }

    /** State → URL parameters; null drops one. */
    function serialise(state, data) {
        var span = yearSpan(data);
        var out = {};
        URL_KEYS.forEach(function (k) { out[k] = null; });
        if (state.from !== span.min || state.to !== span.max) {
            out.year = state.from === state.to ? String(state.from) : state.from + '-' + state.to;
        }
        if (state.types.length) out.type = state.types.join(',');
        if (state.keyword != null) out.keyword = data.keywords[state.keyword].label;
        if (state.author != null) out.author = data.authors[state.author].label;
        if (state.cluster != null) out.cluster = String(state.cluster + 1);
        return out;
    }

    function matches(state, p) {
        return !(p.year && (p.year < state.from || p.year > state.to))
            && (!state.types.length || state.types.indexOf(p.type) !== -1)
            && (state.keyword == null || p.keywords.indexOf(state.keyword) !== -1)
            && (state.author == null || p.authors.indexOf(state.author) !== -1)
            && (state.cluster == null || p.cluster === state.cluster);
    }

    /* -- the bar -- */

    function option(value, text) {
        var o = ns.el('option', null, text);
        o.value = String(value);
        return o;
    }

    /**
     * @param {HTMLElement} host   where the bar is drawn
     * @param {Object} data        publications.json
     * @param {Object} options     { embedHeight }
     */
    function create(host, data, options) {
        var el = ns.el;
        var pubs = data.publications;
        var span = yearSpan(data);
        var hasClusters = !!(data.clusters && data.clusters.length);
        var listeners = [];
        var preset = parse(ns.params, data);
        var state = preset.state;

        function test(p) { return matches(state, p); }
        function activeCount() {
            return (state.from !== span.min || state.to !== span.max ? 1 : 0) + (state.types.length ? 1 : 0)
                + ['keyword', 'author', 'cluster'].filter(function (k) { return state[k] != null; }).length;
        }

        var bar = el('form', 'facets');
        bar.setAttribute('role', 'search');
        bar.setAttribute('aria-label', 'Filter the publications');
        bar.addEventListener('submit', function (ev) { ev.preventDefault(); });
        var fields = el('div', 'facet-fields');
        fields.id = 'facet-fields';
        bar.appendChild(fields);

        function field(label, control) {
            var wrap = el('label', 'facet');
            wrap.appendChild(el('span', null, label));
            wrap.appendChild(control);
            fields.appendChild(wrap);
            return wrap;
        }

        function yearSelect(label) {
            var s = el('select');
            s.setAttribute('aria-label', label);
            for (var y = span.min; y <= span.max; y++) s.appendChild(option(y, String(y)));
            return s;
        }
        var years = el('div', 'facet');
        var yearRow = el('div', 'facet-years');
        var fromSel = yearSelect('From year');
        var toSel = yearSelect('To year');
        [fromSel, el('span', null, '–'), toSel].forEach(function (node) { yearRow.appendChild(node); });
        years.appendChild(el('span', null, 'Years'));
        years.appendChild(yearRow);
        fields.appendChild(years);

        var typeSel = el('select');
        typeSel.appendChild(option('', 'All types'));
        data.typeCodes.forEach(function (code) {
            var n = pubs.filter(function (p) { return p.type === code; }).length;
            typeSel.appendChild(option(code, data.types[code] + ' (' + n + ')'));
        });
        // Several types can only come from the URL; the list then says so.
        var severalTypes = option('*', '');
        field('Type', typeSel);

        function lookup(key, label, list, formsOf) {
            var input = el('input');
            input.type = 'search';
            input.placeholder = 'Any ' + key;
            input.autocomplete = 'off';
            input.setAttribute('list', 'facet-' + key);
            var choices = el('datalist');
            choices.id = 'facet-' + key;
            list.forEach(function (item) {
                var o = option(item.label);
                o.label = ns.plural(item.count, 'publication', 'publications');
                choices.appendChild(o);
            });
            fields.appendChild(choices);
            field(label, input);
            function commit(index) {
                if (state[key] === index) return;
                state[key] = index;
                changed();
            }
            // Picking a datalist entry fires `input` with the whole label.
            // Nothing shorter counts yet: "AI" may be on its way to "AI ethics".
            input.addEventListener('input', function () {
                if (!input.value.trim()) {
                    commit(null);
                    sync();
                } else {
                    var index = resolveLabel(list, input.value, labelOnly);
                    if (index != null) commit(index);
                }
            });
            input.addEventListener('change', function () {
                var text = input.value.trim();
                var index = resolveLabel(list, text, formsOf);
                commit(index);
                sync();
                if (text && index == null) {
                    // Keep the text to correct, and say why nothing is filtered.
                    input.value = text;
                    input.setAttribute('aria-invalid', 'true');
                    complain(['No ' + key + ' “' + text + '”.']);
                }
            });
            return input;
        }
        var keywordInput = lookup('keyword', 'Keyword', data.keywords, keywordForms);
        var authorInput = lookup('author', 'Author', data.authors, authorForms);

        var clusterSel = null;
        if (hasClusters) {
            clusterSel = el('select');
            clusterSel.appendChild(option('', 'All topics'));
            data.clusters.forEach(function (c) {
                clusterSel.appendChild(option(c.id, (c.id + 1) + '. ' + ns.truncateLabel(c.label, 48) + ' (' + c.size + ')'));
            });
            field('Topic', clusterSel).title = 'Groups of similar publications on the semantic map, named after their most distinctive keywords';
        }

        var actions = el('div', 'facet-actions');
        // Only shown on a narrow page, where the fields fold away.
        var toggle = el('button', 'btn facet-toggle');
        toggle.type = 'button';
        toggle.setAttribute('aria-controls', fields.id);
        toggle.setAttribute('aria-expanded', 'false');
        toggle.addEventListener('click', function () {
            toggle.setAttribute('aria-expanded', String(bar.classList.toggle('is-open')));
        });
        var count = el('span', 'facet-count');
        count.setAttribute('aria-live', 'polite');
        var reset = el('button', 'btn', 'Reset');
        reset.type = 'button';
        var embed = el('button', 'btn', 'Copy embed code');
        embed.type = 'button';
        embed.title = 'Copy an iframe snippet for this view, with its filters, colours and selection';
        [toggle, count, reset, embed, ns.fullscreenButton()].forEach(function (node) { if (node) actions.appendChild(node); });
        bar.appendChild(actions);
        var problem = el('p', 'facet-problem');
        problem.setAttribute('role', 'status');
        bar.appendChild(problem);
        host.appendChild(bar);

        function complain(sentences) {
            problem.hidden = !sentences.length;
            problem.textContent = sentences.length ? sentences.join(' ') + ' That filter is not applied.' : '';
        }
        /** Bring every control in line with the state. */
        function sync() {
            fromSel.value = String(state.from);
            toSel.value = String(state.to);
            if (state.types.length > 1) {
                severalTypes.textContent = state.types.length + ' types';
                typeSel.insertBefore(severalTypes, typeSel.options[1]);
                typeSel.value = '*';
            } else {
                if (severalTypes.parentNode) typeSel.removeChild(severalTypes);
                typeSel.value = state.types[0] || '';
            }
            [[keywordInput, data.keywords, state.keyword], [authorInput, data.authors, state.author]].forEach(function (x) {
                x[0].value = x[2] == null ? '' : x[1][x[2]].label;
                x[0].removeAttribute('aria-invalid');
            });
            if (clusterSel) clusterSel.value = state.cluster == null ? '' : String(state.cluster);
            var active = activeCount();
            var n = pubs.filter(test).length;
            count.textContent = (active ? n + ' of ' : '') + ns.plural(pubs.length, 'publication', 'publications');
            toggle.textContent = 'Filters' + (active ? ' (' + active + ')' : '');
            reset.disabled = !active;
            complain([]);
        }
        function changed() {
            ns.setParams(serialise(state, data));
            sync();
            listeners.forEach(function (fn) { fn(); });
        }
        function set(patch) {
            Object.keys(patch).forEach(function (k) { state[k] = patch[k]; });
            changed();
        }
        function resetAll() { set(emptyState(data)); }

        fromSel.addEventListener('change', function () {
            var from = Number(fromSel.value);
            set({ from: from, to: Math.max(from, state.to) });
        });
        toSel.addEventListener('change', function () {
            var to = Number(toSel.value);
            set({ from: Math.min(to, state.from), to: to });
        });
        typeSel.addEventListener('change', function () {
            if (typeSel.value !== '*') set({ types: typeSel.value ? [typeSel.value] : [] });
        });
        if (clusterSel) {
            clusterSel.addEventListener('change', function () {
                set({ cluster: clusterSel.value === '' ? null : Number(clusterSel.value) });
            });
        }
        reset.addEventListener('click', resetAll);
        embed.addEventListener('click', function () {
            var snippet = ns.embedSnippet(ns.pageUrl(), document.title, options.embedHeight);
            ns.copyToClipboard(snippet).then(function () { embed.textContent = 'Copied'; }, function () { embed.textContent = 'Copy failed'; })
                .then(function () { setTimeout(function () { embed.textContent = 'Copy embed code'; }, 2000); });
        });

        sync();
        complain(preset.problems);
        if (preset.problems.length) console.warn('RAIS publications: ' + preset.problems.join(' '));

        return {
            state: state,
            matches: test,
            /** Publications matching every facet. */
            filtered: function () { return pubs.filter(test); },
            /** Set facets, e.g. from a chart click. */
            set: set,
            /** Set one facet, or clear it when it already has that value. */
            toggle: function (key, value) {
                var patch = {};
                patch[key] = state[key] === value ? null : value;
                set(patch);
            },
            reset: resetAll,
            onChange: function (fn) { listeners.push(fn); }
        };
    }

    ns.facets = { create: create, parse: parse, serialise: serialise, matches: matches };
})();
