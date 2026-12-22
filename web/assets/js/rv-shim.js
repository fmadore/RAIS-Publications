/**
 * window.RV, part two: the page plumbing every visualisation shares: the URL
 * parameters, ?theme=, embed detection, the iframe auto-resize reporter, data
 * loading, the chart and map wrappers and the publication list. With core.js
 * it re-implements the small subset of DREVisualizations' dashboard-core.js
 * that the ported renderers call.
 *
 * Copyright (C) the DREVisualizations authors and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV = window.RV || {};
    var root = document.documentElement;
    ns.params = new URLSearchParams(window.location.search);

    /**
     * Set (or, with null, drop) URL parameters. ns.params is the state; the
     * address bar follows where the browser lets it (a sandboxed iframe may
     * not rewrite its own URL).
     */
    ns.setParams = function (patch) {
        Object.keys(patch).forEach(function (key) {
            if (patch[key] == null) ns.params.delete(key); else ns.params.set(key, patch[key]);
        });
        var qs = ns.params.toString();
        try {
            window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
        } catch { /* sandboxed frame */ }
    };
    /** This page with its current filters, colouring and selection. */
    ns.pageUrl = function () {
        var url = new URL(window.location.href);
        var params = new URLSearchParams(ns.params);
        params.delete('embed');
        url.search = params.toString();
        url.hash = '';
        return url.href;
    };

    /* ------------------------------------------------------------------ */
    /*  Page mode: theme, embed, controls                                  */
    /* ------------------------------------------------------------------ */

    var theme = (ns.params.get('theme') || '').toLowerCase();
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
    var inFrame = window.self !== window.top;
    ns.embedded = inFrame || ns.params.get('embed') === '1';
    if (ns.embedded) root.classList.add('is-embedded');
    if (ns.params.get('controls') === '0') root.classList.add('no-controls');
    if (ns.params.get('header') === '0') root.classList.add('is-bare');

    var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    function isDark() {
        var forced = root.getAttribute('data-theme');
        if (forced) return forced === 'dark';
        return !!(darkQuery && darkQuery.matches);
    }

    /* ------------------------------------------------------------------ */
    /*  Theme tokens, resolved to concrete colours for canvas renderers    */
    /* ------------------------------------------------------------------ */

    ns.THEME = {};
    ns.COLORS = [];
    ns.readTheme = function () {
        var css = getComputedStyle(root);
        function v(name) { return css.getPropertyValue(name).trim(); }
        root.classList.toggle('is-dark', isDark());
        var t = ns.THEME;
        t.bg = v('--bg');
        t.surface = v('--surface');
        t.surface2 = v('--surface-2');
        t.text = v('--text');
        t.textMuted = v('--text-2');
        t.muted = v('--muted');
        t.grid = v('--grid');
        t.border = v('--border');
        t.accent = v('--accent');
        t.fontFamily = v('--font');
        ns.COLORS.length = 0;
        for (var i = 1; i <= 8; i++) ns.COLORS.push(v('--series-' + i));
        return t;
    };
    ns.readTheme();

    var renderers = [];
    /** Re-run `fn` after the theme tokens change (OS light/dark switch). */
    ns.trackRenderer = function (fn) { renderers.push(fn); };
    function onThemeChange() {
        ns.readTheme();
        renderers.forEach(function (fn) { fn(); });
    }
    if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', onThemeChange);

    ns.stacked = function () { return window.matchMedia('(max-width: 760px)').matches; };
    /**
     * On a phone the side panel stacks under the map, below the fold, so a
     * tap would change nothing visible: bring the panel (or, going back, the
     * map) into view. Does nothing where both are side by side.
     */
    ns.revealStacked = function (target) {
        if (!ns.stacked()) return;
        var top = target.getBoundingClientRect().top;
        if (top >= 0 && top < window.innerHeight * 0.6) return;
        target.scrollIntoView({ behavior: ns.prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    };
    ns.prefersReducedMotion = function () {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    };

    /* ------------------------------------------------------------------ */
    /*  DOM + text helpers                                                 */
    /* ------------------------------------------------------------------ */

    ns.el = function (tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    };
    ns.setChildren = function (parent, children) {
        while (parent.firstChild) parent.removeChild(parent.firstChild);
        (children || []).forEach(function (child) { if (child) parent.appendChild(child); });
    };
    ns.ICONS = {
        reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
        save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
        csv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>',
        expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
        plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
        minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
        collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>'
    };
    ns.iconButton = function (svg, label, title) {
        var b = ns.el('button', 'btn btn-icon');
        b.type = 'button';
        b.innerHTML = svg;
        b.setAttribute('aria-label', label);
        b.title = title || label;
        return b;
    };

    /**
     * Full-screen toggle for the whole page, so the facets and toolbars stay
     * usable; the stylesheet grows the canvas to the screen (html:fullscreen).
     * Null where the browser or the host page's iframe does not allow it
     * (iPhone Safari, an iframe without allowfullscreen).
     */
    ns.fullscreenButton = function () {
        if (!document.fullscreenEnabled || !root.requestFullscreen) return null;
        var b = ns.iconButton(ns.ICONS.expand, 'Full screen');
        function sync() {
            var on = document.fullscreenElement === root;
            b.innerHTML = on ? ns.ICONS.collapse : ns.ICONS.expand;
            b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
            b.title = on ? 'Exit full screen (Esc)' : 'Full screen';
        }
        b.addEventListener('click', function () {
            var request = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen();
            if (request && request.catch) request.catch(function () { /* refused by the browser */ });
        });
        document.addEventListener('fullscreenchange', sync);
        return b;
    };

    /* ------------------------------------------------------------------ */
    /*  Loading                                                            */
    /* ------------------------------------------------------------------ */

    ns.fetchJson = function (path) {
        return fetch(path, { credentials: 'same-origin' }).then(function (response) {
            if (!response.ok) {
                var error = new Error('HTTP ' + response.status + ' for ' + path);
                error.status = response.status;
                throw error;
            }
            return response.json();
        });
    };

    ns.asyncState = function (container) {
        function show(cls, text, retry) {
            var box = ns.el('div', cls, text);
            box.setAttribute('role', 'status');
            if (retry) {
                var b = ns.el('button', 'btn', 'Try again');
                b.type = 'button';
                b.style.marginLeft = '8px';
                b.addEventListener('click', retry);
                box.appendChild(b);
            }
            ns.setChildren(container, [box]);
        }
        return {
            loading: function () { container.setAttribute('aria-busy', 'true'); show('rv-loading', 'Loading…'); },
            ready: function () { container.setAttribute('aria-busy', 'false'); },
            empty: function (text) { show('rv-loading', text); },
            unavailable: function (text) { show('rv-error', text); },
            error: function (text, retry) { show('rv-error', text, retry); }
        };
    };

    /** Absolute URL of a file next to the page (glyphs and workers need one). */
    ns.asset = function (path) { return new URL(path, document.baseURI).href; };

    var libPromises = {};
    ns.ensureLibs = function (required) {
        var work = [];
        if (required.maplibre) {
            libPromises.maplibre = libPromises.maplibre || import(ns.asset('vendor/maplibre-gl.js')).then(function (mod) {
                // MapLibre 6 is ESM and defines no global, and the worker is
                // vendored under a .js name, so it is named explicitly.
                window.maplibregl = mod;
                if (typeof mod.setWorkerUrl === 'function') mod.setWorkerUrl(ns.asset('vendor/maplibre-gl-worker.js'));
            }).catch(function (error) {
                libPromises.maplibre = null;
                throw error;
            });
            work.push(libPromises.maplibre);
        }
        if (required.echarts && typeof window.echarts === 'undefined') {
            work.push(Promise.reject(new Error('ECharts is not loaded')));
        }
        return Promise.all(work);
    };

    /* ------------------------------------------------------------------ */
    /*  ECharts + MapLibre wrappers                                        */
    /* ------------------------------------------------------------------ */

    ns.initChart = function (element) {
        var chart = window.echarts.init(element, null, { renderer: 'canvas' });
        if (window.ResizeObserver) new ResizeObserver(function () { chart.resize(); }).observe(element);
        return chart;
    };

    ns.MAP_LABEL_FONT = ['Noto Sans Regular'];
    ns.mapGlyphs = function () { return ns.asset('fonts/') + '{fontstack}/{range}.pbf'; };
    ns.createMap = function (options) { return new window.maplibregl.Map(options); };
    ns.navControl = function () { return new window.maplibregl.NavigationControl({ showCompass: false }); };
    ns.mapPopup = function (options) { return new window.maplibregl.Popup(options); };

    ns.download = function (href, name) {
        var a = ns.el('a');
        a.href = href;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
    };
    ns.downloadCsv = function (rows, name) {
        var url = URL.createObjectURL(new Blob([ns.csv(rows)], { type: 'text/csv;charset=utf-8' }));
        ns.download(url, name + '.csv');
        setTimeout(function () { URL.revokeObjectURL(url); }, 0);
    };

    ns.copyToClipboard = function (text) {
        if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
        var ta = ns.el('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var done = document.execCommand('copy');
        ta.remove();
        return done ? Promise.resolve() : Promise.reject(new Error('Copying is not allowed here'));
    };

    /* ------------------------------------------------------------------ */
    /*  Embedding: iframe snippet + auto-resize                            */
    /* ------------------------------------------------------------------ */

    // The embed's half: post the document height whenever it changes.
    if (inFrame && window.parent) {
        var lastHeight = 0;
        var report = function () {
            var height = Math.ceil(document.documentElement.getBoundingClientRect().height);
            if (Math.abs(height - lastHeight) < 2) return;
            lastHeight = height;
            window.parent.postMessage({ type: 'rais-embed-height', height: height }, '*');
        };
        if (window.ResizeObserver) new ResizeObserver(report).observe(document.documentElement);
        window.addEventListener('load', report);
        // ResizeObserver only runs with rendering, which a browser pauses in
        // hidden tabs and some offscreen frames; a cheap poll covers those.
        setInterval(report, 1000);
    }

    /* ------------------------------------------------------------------ */
    /*  Publications                                                       */
    /* ------------------------------------------------------------------ */

    /** Load publications.json once and index it; a failure can be retried. */
    ns.loadPublications = function () {
        ns._pubs = ns._pubs || ns.fetchJson('data/publications.json').then(function (data) {
            data.typeCodes = Object.keys(data.types);
            data.publications.forEach(function (p, i) { p.index = i; });
            ns.data = data;
            return data;
        }).catch(function (error) {
            ns._pubs = null;
            throw error;
        });
        return ns._pubs;
    };

    /** Fixed colour per type and per topic: by position, never by rank. */
    ns.typeColor = function (code) {
        var i = ns.data.typeCodes.indexOf(code);
        return i < 0 ? ns.THEME.muted : ns.COLORS[i % ns.COLORS.length];
    };
    ns.clusterColor = function (id) {
        return id == null || id < 0 ? ns.THEME.muted : ns.COLORS[id % ns.COLORS.length];
    };
    ns.clusterLabel = function (id) {
        var c = (ns.data.clusters || []).filter(function (x) { return x.id === id; })[0];
        return c ? c.label : 'Topic ' + (id + 1);
    };

    ns.authorNames = function (pub, max) {
        var names = pub.authors.map(function (i) { return ns.data.authors[i].label; });
        if (max && names.length > max) return names.slice(0, max).join('; ') + ' et al.';
        return names.join('; ');
    };

    // ERef's ISO 639-2 codes → the lang attribute, for titles that are not
    // in the page's English.
    var LANG = { ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it' };
    /** The title as a link to ERef, marked with its language. */
    ns.pubLink = function (pub, className) {
        var a = ns.el('a', className, pub.title);
        a.href = pub.url;
        a.target = '_blank';
        a.rel = 'noopener';
        if (LANG[pub.language]) a.lang = LANG[pub.language];
        return a;
    };
    ns.pubItem = function (pub) {
        var li = ns.el('li');
        li.appendChild(ns.pubLink(pub, 'pub-title'));
        var meta = [ns.authorNames(pub, 4), pub.year, pub.venue, ns.data.types[pub.type]].filter(Boolean);
        li.appendChild(ns.el('div', 'pub-meta', meta.join(' · ')));
        return li;
    };

    /** A list of publications, newest first, `limit` at a time. */
    ns.pubList = function (pubs, limit) {
        limit = limit || 10;
        var wrap = ns.el('div');
        var ul = ns.el('ul', 'pub-list');
        var sorted = pubs.slice().sort(function (a, b) {
            return (b.year || 0) - (a.year || 0) || String(a.title).localeCompare(String(b.title));
        });
        var shown = 0;
        var more = ns.el('button', 'btn pub-more');
        more.type = 'button';
        function grow() {
            sorted.slice(shown, shown + limit).forEach(function (p) { ul.appendChild(ns.pubItem(p)); });
            shown = Math.min(sorted.length, shown + limit);
            more.textContent = 'Show more (' + (sorted.length - shown) + ' left)';
            more.hidden = shown >= sorted.length;
        }
        more.addEventListener('click', grow);
        wrap.appendChild(ul);
        wrap.appendChild(more);
        grow();
        return wrap;
    };
})();
