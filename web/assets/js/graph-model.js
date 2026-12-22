/**
 * The network behind the picture: which nodes and links the current filters
 * leave, how often each one counts, and who is connected to whom. No DOM and
 * no MapLibre, so tests/js runs it in Node.
 *
 * Payload (rais/networks.py):
 *   { types: [...],
 *     nodes: [[label, type, community, lng, lat, rank, [pub], entity, component]],
 *     edges: [[source, target, [pub]]],
 *     meta: { communityCount } }
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV = window.RV || {};

    function decode(payload) {
        return {
            types: payload.types || [],
            communityCount: (payload.meta || {}).communityCount || 0,
            nodes: (payload.nodes || []).map(function (r) {
                return {
                    label: r[0], type: r[1], community: r[2], lng: r[3], lat: r[4], rank: r[5],
                    pubs: r[6], entity: r[7], component: r[8] || 0
                };
            }),
            edges: (payload.edges || []).map(function (r) { return { s: r[0], t: r[1], pubs: r[2] }; })
        };
    }

    /** Louvain groups, largest first, each named by its best-ranked member. */
    function groupsOf(nodes) {
        var byId = {};
        nodes.forEach(function (n) {
            if (n.community < 0) return;
            var g = byId[n.community] || (byId[n.community] = { id: n.community, size: 0, anchor: null, rank: Infinity });
            g.size++;
            if (n.rank < g.rank) { g.rank = n.rank; g.anchor = n.label; }
        });
        return Object.keys(byId).map(function (k) { return byId[k]; })
            .sort(function (a, b) { return b.size - a.size || a.id - b.id; });
    }

    /**
     * @param {Object} payload   network JSON
     * @param {Object} options   { mainOnly }: start without the small groups
     *                           that no link ties to the main network
     */
    function create(payload, options) {
        var data = decode(payload);
        var nodes = data.nodes;
        var edges = data.edges;
        var defaultMainOnly = !!(options && options.mainOnly);
        var adjacency = nodes.map(function () { return []; });
        edges.forEach(function (e, k) {
            adjacency[e.s].push({ j: e.t, k: k });
            adjacency[e.t].push({ j: e.s, k: k });
        });
        function zeros(list) { return list.map(function () { return 0; }); }

        var model = {
            nodes: nodes,
            edges: edges,
            types: data.types,
            communityCount: data.communityCount,
            groups: groupsOf(nodes),
            /** Nodes outside the main network, whatever the filters. */
            separateCount: nodes.filter(function (n) { return n.component > 0; }).length,
            filters: null,
            nodeCount: zeros(nodes),      // publications per node
            edgeWeight: zeros(edges),     // shared publications per link
            nodeVisible: zeros(nodes),
            edgeVisible: zeros(edges),
            degree: zeros(nodes),         // visible links per node
            maxWeight: 1,
            hiddenSeparate: 0             // nodes only `mainOnly` hides now
        };

        model.resetFilters = function () {
            model.filters = { types: data.types.map(function () { return true; }), minWeight: 1, group: null, mainOnly: defaultMainOnly };
        };
        model.resetFilters();
        model.filtersActive = function () {
            var f = model.filters;
            return f.types.indexOf(false) !== -1 || f.minWeight > 1 || f.group != null || f.mainOnly !== defaultMainOnly;
        };

        /** Count again for the publications `on[index]` says are in. */
        model.recount = function (on) {
            function count(pubs) { return pubs.filter(function (p) { return on[p]; }).length; }
            model.nodeCount = nodes.map(function (n) { return count(n.pubs); });
            model.edgeWeight = edges.map(function (e) { return count(e.pubs); });
        };

        /** Apply model.filters to the counts. */
        model.refresh = function () {
            var f = model.filters;
            var on = nodes.map(function (n, i) {
                return model.nodeCount[i] > 0 && f.types[n.type] && (f.group == null || n.community === f.group);
            });
            // Hiding the small groups must never hide everything: a filter on
            // a keyword that only lives in one of them still shows it.
            var mainHasSome = nodes.some(function (n, i) { return on[i] && n.component === 0; });
            model.hiddenSeparate = 0;
            if (f.mainOnly && mainHasSome) {
                nodes.forEach(function (n, i) {
                    if (on[i] && n.component > 0) { on[i] = false; model.hiddenSeparate++; }
                });
            }
            model.nodeVisible = on;
            model.maxWeight = 1;
            model.degree = zeros(nodes);
            model.edgeVisible = edges.map(function (e, k) {
                var w = model.edgeWeight[k];
                var visible = w > 0 && w >= f.minWeight && on[e.s] && on[e.t];
                if (visible) {
                    model.maxWeight = Math.max(model.maxWeight, w);
                    model.degree[e.s]++;
                    model.degree[e.t]++;
                }
                return visible;
            });
        };

        model.visible = function () {
            return nodes.map(function (_n, i) { return i; }).filter(function (i) { return model.nodeVisible[i]; });
        };
        model.linkCount = function () { return model.edgeVisible.filter(Boolean).length; };

        /** Visible neighbours of a node, strongest link first. */
        model.neighbours = function (index) {
            return adjacency[index]
                .filter(function (nb) { return model.edgeVisible[nb.k]; })
                .map(function (nb) { return { j: nb.j, k: nb.k, w: model.edgeWeight[nb.k] }; })
                .sort(function (a, b) { return b.w - a.w || nodes[a.j].rank - nodes[b.j].rank; });
        };

        /** The `limit` nodes with the most visible links; a tie goes to the
            one with more publications. */
        model.hubs = function (limit) {
            return model.visible().filter(function (i) { return model.degree[i] > 0; })
                .sort(function (a, b) {
                    return model.degree[b] - model.degree[a] || model.nodeCount[b] - model.nodeCount[a] || nodes[a].rank - nodes[b].rank;
                }).slice(0, limit);
        };

        /** [[west, south], [east, north]] of some nodes, or null for none. */
        model.bounds = function (indices) {
            if (!indices.length) return null;
            var lngs = indices.map(function (i) { return nodes[i].lng; });
            var lats = indices.map(function (i) { return nodes[i].lat; });
            return [[Math.min.apply(null, lngs), Math.min.apply(null, lats)], [Math.max.apply(null, lngs), Math.max.apply(null, lats)]];
        };

        model.find = function (label) {
            var q = ns.fold(label).trim();
            for (var i = 0; i < nodes.length; i++) if (ns.fold(nodes[i].label) === q) return i;
            return null;
        };
        return model;
    }

    ns.graphModel = { create: create };
})();
