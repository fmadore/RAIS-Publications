/**
 * Overview page: the embed-snippet builder.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV;
    var HEIGHTS = { 'semantic-map.html': 900, 'keyword-network.html': 960, 'coauthor-network.html': 960, 'dashboard.html': 1500 };
    function $(id) { return document.getElementById(id); }

    function update() {
        var page = $('embed-page').value;
        var params = new URLSearchParams($('embed-query').value.trim().replace(/^\?/, ''));
        if ($('embed-theme').value) params.set('theme', $('embed-theme').value);
        if ($('embed-header').value) params.set('header', '0');
        if ($('embed-controls').value) params.set('controls', '0');
        var qs = params.toString();
        var url = new URL(page, document.baseURI).href + (qs ? '?' + qs : '');
        var title = $('embed-page').selectedOptions[0].textContent + ' · RAIS publications';
        $('embed-snippet').value = ns.embedSnippet(url, title, HEIGHTS[page]);
        $('embed-open').href = url;
    }

    ['embed-page', 'embed-theme', 'embed-header', 'embed-controls'].forEach(function (id) { $(id).addEventListener('change', update); });
    $('embed-query').addEventListener('input', update);
    $('embed-copy').addEventListener('click', function () {
        ns.copyToClipboard($('embed-snippet').value).then(function () {
            $('embed-copy').textContent = 'Copied';
            setTimeout(function () { $('embed-copy').textContent = 'Copy'; }, 2000);
        });
    });
    update();
})();
