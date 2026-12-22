/**
 * window.RV, part one: text, colour, CSV and graph helpers that need neither
 * the page nor a browser, so tests/js runs them in Node. rv-shim.js adds the
 * page plumbing.
 *
 * Copyright (C) the DREVisualizations authors and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV = window.RV || {};

    ns.formatNumber = function (n) { return Number(n).toLocaleString('en'); };
    /** "1 keyword", "1,200 keywords". */
    ns.plural = function (n, one, many) { return ns.formatNumber(n) + ' ' + (n === 1 ? one : many); };
    ns.fold = function (text) {
        return String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
    };
    ns.escapeHtml = function (text) {
        return String(text == null ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    };
    ns.truncateLabel = function (text, max) {
        text = String(text || '');
        return text.length > max ? text.slice(0, max - 1) + '…' : text;
    };

    ns.withAlpha = function (color, alpha) {
        var m = /^#?([0-9a-f]{6})$/i.exec(String(color).trim());
        if (!m) return color;
        var n = parseInt(m[1], 16);
        return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
    };

    /** Rows of cells as CSV text (RFC 4180, with the BOM Excel wants). */
    ns.csv = function (rows) {
        return '\uFEFF' + rows.map(function (row) {
            return row.map(function (cell) {
                var s = cell == null ? '' : String(cell);
                return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
            }).join(',');
        }).join('\r\n');
    };

    /** Shared arrow-key walk (DREVisualizations core/graph-walk.js). */
    ns.graphStep = function (key, order, focus, walk, neighbours) {
        var at = focus == null ? -1 : order.indexOf(focus);
        var dir;
        if (key === 'ArrowRight' || key === 'ArrowLeft') {
            dir = key === 'ArrowRight' ? 1 : -1;
            walk.hub = order[(at + dir + order.length) % order.length];
            walk.cursor = -1;
            return walk.hub;
        }
        if (key === 'ArrowDown' || key === 'ArrowUp') {
            dir = key === 'ArrowDown' ? 1 : -1;
            if (walk.hub == null) walk.hub = focus == null ? order[0] : focus;
            var nb = neighbours(walk.hub);
            if (!nb.length) {
                walk.hub = order[(at + dir + order.length) % order.length];
                return walk.hub;
            }
            walk.cursor = (walk.cursor + dir + nb.length) % nb.length;
            return nb[walk.cursor];
        }
        return null;
    };

    // The host-side half of the auto-resize: paste once per page. Guarded, so
    // several snippets on one page install one listener. The escaped <\/script>
    // keeps a copied snippet from closing an inline <script> on the host page.
    /* eslint-disable no-useless-escape */
    ns.embedListener = "<script>(function(){if(window.__raisEmbedResize)return;window.__raisEmbedResize=1;"
        + "window.addEventListener('message',function(e){if(!e.data||e.data.type!=='rais-embed-height')return;"
        + "var f=document.getElementsByTagName('iframe');for(var i=0;i<f.length;i++){"
        + "if(f[i].contentWindow===e.source){f[i].style.height=e.data.height+'px';}}});})();<\/script>";
    /* eslint-enable no-useless-escape */

    ns.embedSnippet = function (src, title, height) {
        var px = Math.max(1, Math.round(Number(height) || 700));
        return '<iframe src="' + ns.escapeHtml(src) + '" title="' + ns.escapeHtml(title || '') + '"'
            + ' loading="lazy" allowfullscreen style="width:100%;border:0;height:' + px + 'px"></iframe>\n' + ns.embedListener;
    };
})();
