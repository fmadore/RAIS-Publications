/**
 * Draws a graph model with MapLibre GL over the layout baked at build time
 * (ForceAtlas2, projected to pseudo lng/lat). Hover, selection and keyboard
 * focus are feature-state, so they repaint without rebuilding the sources.
 * Ported from DREVisualizations asset/js/entity-graph.js.
 *
 * Copyright (C) the DREVisualizations authors and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
(function () {
    'use strict';

    var ns = window.RV;

    var SRC_NODES = 'eg-nodes';
    var SRC_EDGES = 'eg-edges';
    var L_EDGES = 'eg-edge-lines';
    var L_NODES = 'eg-node-circles';
    var L_LABELS = 'eg-node-labels';
    var MIN_RADIUS = 3;
    var MAX_RADIUS = 18;
    var VISIBLE = ['==', ['get', 'vis'], 1];

    function flag(name) { return ['boolean', ['feature-state', name], false]; }

    /**
     * @param {HTMLElement} host
     * @param {Object} model   ns.graphModel
     * @param {Object} hooks   { colorOf(), hoverHtml(index), onPick(index|null), onReady() }
     *                         colorOf() → { by: 'type' | 'comm', colors, other }
     */
    function create(host, model, hooks) {
        var nodes = model.nodes;
        var selected = null;
        var focused = null;
        var hovered = null;
        var popup = null;
        var painted = { nodes: [], edges: [], mode: null, focus: null };

        /* -- sources -- */
        function collection(features) { return { type: 'FeatureCollection', features: features }; }
        function nodeFeatures() {
            var most = Math.max.apply(null, [1].concat(model.nodeCount));
            return collection(nodes.map(function (n, i) {
                return {
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [n.lng, n.lat] },
                    properties: {
                        i: i, type: n.type, comm: n.community, vis: model.nodeVisible[i] ? 1 : 0,
                        r: MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(model.nodeCount[i] / most),
                        label: n.label, rank: n.rank
                    }
                };
            }));
        }
        function edgeFeatures() {
            return collection(model.edges.map(function (e, k) {
                var s = nodes[e.s];
                var t = nodes[e.t];
                return {
                    type: 'Feature',
                    geometry: { type: 'LineString', coordinates: [[s.lng, s.lat], [t.lng, t.lat]] },
                    properties: { k: k, vis: model.edgeVisible[k] ? 1 : 0, wn: Math.sqrt(model.edgeWeight[k] / model.maxWeight) }
                };
            }));
        }

        /* -- paint -- */
        function nodeColor() {
            var scheme = hooks.colorOf();
            if (!scheme.colors.length) return scheme.other;
            var expr = ['match', ['get', scheme.by]];
            scheme.colors.forEach(function (color, i) { expr.push(i, color); });
            expr.push(scheme.other);
            return expr;
        }
        function edgeOpacity(min, max) { return ['+', min, ['*', max - min, ['get', 'wn']]]; }
        function strokeColor() { return ['case', flag('focus'), ns.THEME.accent, ns.THEME.surface]; }
        function edgeColor() { return ['case', flag('hl'), ns.THEME.accent, ns.THEME.grid]; }
        function labelFilter() {
            if (selected == null) return VISIBLE;
            var ids = [selected].concat(model.neighbours(selected).map(function (nb) { return nb.j; }));
            if (focused != null) ids.push(focused);
            return ['all', VISIBLE, ['in', ['get', 'i'], ['literal', ids]]];
        }

        var map = ns.createMap({
            container: host,
            style: {
                version: 8,
                glyphs: ns.mapGlyphs(),
                sources: {},
                layers: [{ id: 'bg', type: 'background', paint: { 'background-color': ns.THEME.surface } }]
            },
            center: [0, 0],
            zoom: 1,
            attributionControl: false,
            renderWorldCopies: false,
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
            maxZoom: 9,
            maxBounds: [[-179, -85], [179, 85]],
            // Keep the drawing buffer so the PNG export can read it back.
            canvasContextAttributes: { preserveDrawingBuffer: true },
            // The arrow keys walk the graph instead of panning it.
            keyboard: false,
            // Zoom with Ctrl + scroll and pan with two fingers: a plain
            // scroll belongs to the page, most of all to one that embeds this.
            cooperativeGestures: true
        });
        map.addControl(ns.navControl(), 'top-right');
        // Nothing to scroll past in full screen, so the map takes every gesture.
        document.addEventListener('fullscreenchange', function () {
            if (!map.cooperativeGestures) return;
            if (document.fullscreenElement) map.cooperativeGestures.disable(); else map.cooperativeGestures.enable();
        });

        function ready() { return !!map.getLayer(L_LABELS); }

        function addLayers() {
            map.addSource(SRC_EDGES, { type: 'geojson', data: edgeFeatures(), promoteId: 'k' });
            map.addSource(SRC_NODES, { type: 'geojson', data: nodeFeatures(), promoteId: 'i' });
            map.addLayer({
                id: L_EDGES, type: 'line', source: SRC_EDGES, filter: VISIBLE,
                layout: { 'line-cap': 'round' },
                paint: {
                    'line-color': edgeColor(),
                    'line-width': ['+', ['case', flag('hl'), 1, 0.5], ['*', 2.5, ['get', 'wn']]],
                    'line-opacity': edgeOpacity(0.12, 0.6)
                }
            });
            map.addLayer({
                id: L_NODES, type: 'circle', source: SRC_NODES, filter: VISIBLE,
                paint: {
                    'circle-radius': ['get', 'r'],
                    'circle-color': nodeColor(),
                    'circle-stroke-width': ['case', flag('focus'), 3.5, flag('hover'), 2.5, 1],
                    'circle-stroke-color': strokeColor()
                }
            });
            map.addLayer({
                id: L_LABELS, type: 'symbol', source: SRC_NODES, filter: VISIBLE,
                layout: {
                    'text-field': ['get', 'label'],
                    'text-font': ns.MAP_LABEL_FONT,
                    'text-size': 12,
                    'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
                    'text-radial-offset': ['+', 0.4, ['/', ['get', 'r'], 14]],
                    'text-justify': 'auto',
                    'symbol-sort-key': ['get', 'rank']
                },
                paint: { 'text-color': ns.THEME.text, 'text-halo-color': ns.THEME.surface, 'text-halo-width': 1.3 }
            });
            paintState();
        }

        /* -- selection and focus as feature-state (a feature id IS the index) -- */
        function setStates(source, ids, state) {
            ids.forEach(function (id) { map.setFeatureState({ source: source, id: id }, state); });
        }
        function paintState() {
            if (!ready()) return;
            setStates(SRC_NODES, painted.nodes, { sel: false });
            setStates(SRC_EDGES, painted.edges, { hl: false });
            if (painted.focus != null) setStates(SRC_NODES, [painted.focus], { focus: false });
            var near = selected == null ? [] : model.neighbours(selected);
            painted.nodes = selected == null ? [] : [selected].concat(near.map(function (nb) { return nb.j; }));
            painted.edges = near.map(function (nb) { return nb.k; });
            painted.focus = focused;
            setStates(SRC_NODES, painted.nodes, { sel: true });
            setStates(SRC_EDGES, painted.edges, { hl: true });
            if (focused != null) setStates(SRC_NODES, [focused], { focus: true });
            map.setFilter(L_LABELS, labelFilter());
            var mode = selected == null ? 'all' : 'selection';
            if (mode === painted.mode) return;
            painted.mode = mode;
            map.setPaintProperty(L_EDGES, 'line-opacity', mode === 'all'
                ? edgeOpacity(0.12, 0.6)
                : ['case', flag('hl'), 0.9, edgeOpacity(0.03, 0.12)]);
            map.setPaintProperty(L_NODES, 'circle-opacity', mode === 'all'
                ? ['case', flag('hover'), 1, 0.9]
                : ['case', flag('sel'), 1, 0.18]);
        }

        /* -- hover -- */
        function setHover(index) {
            if (hovered != null) setStates(SRC_NODES, [hovered], { hover: false });
            hovered = index;
            map.getCanvas().style.cursor = index == null ? '' : 'pointer';
            if (index == null) {
                if (popup) popup.remove();
                return;
            }
            setStates(SRC_NODES, [index], { hover: true });
            popup = popup || ns.mapPopup({ closeButton: false, closeOnClick: false, offset: 12 });
            popup.setLngLat([nodes[index].lng, nodes[index].lat]).setHTML(hooks.hoverHtml(index)).addTo(map);
        }

        function move(options) {
            if (ns.prefersReducedMotion()) options.duration = 0;
            map.easeTo(options);
        }
        function fit(indices, duration, maxZoom) {
            var bounds = model.bounds(indices);
            if (!bounds) return;
            map.fitBounds(bounds, {
                padding: 36, maxZoom: maxZoom || 7,
                duration: ns.prefersReducedMotion() ? 0 : duration
            });
        }

        map.on('load', function () {
            addLayers();
            fit(model.visible(), 0);
            hooks.onReady();
        });
        map.on('click', function (e) {
            if (!ready()) return;
            var hit = map.queryRenderedFeatures(e.point, { layers: [L_NODES] })[0];
            hooks.onPick(hit ? Number(hit.properties.i) : null);
        });
        map.on('mousemove', L_NODES, function (e) {
            var index = Number(e.features[0].properties.i);
            if (index !== hovered) setHover(index);
        });
        map.on('mouseleave', L_NODES, function () { setHover(null); });
        var inner = host.querySelector('.maplibregl-canvas');
        if (inner) inner.setAttribute('tabindex', '-1');

        return {
            /** Push the model's current state to the map. */
            update: function () {
                if (!ready()) return;
                setHover(null);
                map.getSource(SRC_NODES).setData(nodeFeatures());
                map.getSource(SRC_EDGES).setData(edgeFeatures());
                paintState();
            },
            select: function (index) { selected = index; paintState(); },
            focus: function (index) {
                focused = index;
                paintState();
                if (index != null) move({ center: [nodes[index].lng, nodes[index].lat], zoom: Math.max(map.getZoom(), 3.5), duration: 260 });
            },
            goTo: function (index) {
                setHover(null);
                move({ center: [nodes[index].lng, nodes[index].lat], zoom: Math.max(map.getZoom(), 4), duration: 500 });
            },
            fit: fit,
            /** Is any of these nodes on screen? */
            shows: function (indices) {
                var bounds = map.getBounds();
                return indices.some(function (i) { return bounds.contains([nodes[i].lng, nodes[i].lat]); });
            },
            zoom: function (direction) { map.zoomTo(map.getZoom() + 0.6 * direction, { duration: 200 }); },
            recolour: function () {
                if (!ready()) return;
                map.setPaintProperty('bg', 'background-color', ns.THEME.surface);
                map.setPaintProperty(L_NODES, 'circle-color', nodeColor());
                map.setPaintProperty(L_NODES, 'circle-stroke-color', strokeColor());
                map.setPaintProperty(L_EDGES, 'line-color', edgeColor());
                map.setPaintProperty(L_LABELS, 'text-color', ns.THEME.text);
                map.setPaintProperty(L_LABELS, 'text-halo-color', ns.THEME.surface);
            },
            png: function () { return map.getCanvas().toDataURL('image/png'); }
        };
    }

    ns.graphMap = { create: create };
})();
