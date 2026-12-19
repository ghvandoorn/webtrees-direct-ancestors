(function () {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const PADDING = 32;

    function buildRoundedPath(points) {
        if (!points || points.length < 2) {
            return '';
        }
        if (points.length === 2) {
            return 'M ' + points[0].x + ' ' + points[0].y + ' L ' + points[1].x + ' ' + points[1].y;
        }

        const radius = 8;
        let d = 'M ' + points[0].x + ' ' + points[0].y;

        for (let i = 1; i < points.length - 1; i++) {
            const p0 = points[i - 1];
            const p1 = points[i];
            const p2 = points[i + 1];

            const v1x = p0.x - p1.x;
            const v1y = p0.y - p1.y;
            const len1 = Math.hypot(v1x, v1y);

            const v2x = p2.x - p1.x;
            const v2y = p2.y - p1.y;
            const len2 = Math.hypot(v2x, v2y);

            if (len1 === 0 || len2 === 0) {
                d += ' L ' + p1.x + ' ' + p1.y;
                continue;
            }

            const r = Math.min(radius, len1 / 2, len2 / 2);
            const sx = p1.x + (v1x / len1) * r;
            const sy = p1.y + (v1y / len1) * r;
            const ex = p1.x + (v2x / len2) * r;
            const ey = p1.y + (v2y / len2) * r;

            d += ' L ' + sx + ' ' + sy + ' Q ' + p1.x + ' ' + p1.y + ' ' + ex + ' ' + ey;
        }

        const last = points[points.length - 1];
        d += ' L ' + last.x + ' ' + last.y;
        return d;
    }

    function bfsReachable(adj, start) {
        const visited = new Set([start]);
        const queue = [start];
        let head = 0;

        while (head < queue.length) {
            const curr = queue[head++];
            const nexts = adj.get(curr);
            if (!nexts) {
                continue;
            }
            for (const next of nexts) {
                if (!visited.has(next)) {
                    visited.add(next);
                    queue.push(next);
                }
            }
        }
        return visited;
    }

    function waitForImages(container) {
        const imgs = Array.from(container.querySelectorAll('img'));
        if (imgs.length === 0) {
            return Promise.resolve();
        }
        return Promise.all(imgs.map(function (img) {
            if (img.complete) {
                return Promise.resolve();
            }
            return new Promise(function (resolve) {
                img.addEventListener('load', resolve, { once: true });
                img.addEventListener('error', resolve, { once: true });
                setTimeout(resolve, 1500);
            });
        }));
    }

    function initDiagram(root) {
        if (root.dataset.wtDaInitialized === '1') {
            return;
        }
        root.dataset.wtDaInitialized = '1';

        const dataEl = root.querySelector('.wt-da-graph-data');
        const viewport = root.querySelector('.wt-da-viewport');
        const stage = root.querySelector('.wt-da-stage');
        const svg = root.querySelector('.wt-da-edges-svg');
        const statusEl = root.querySelector('.wt-da-highlight-status');
        const clearBtn = root.querySelector('[data-wt-da-action="clear-highlight"]');

        if (!dataEl || !viewport || !stage || !svg || typeof window.ELK === 'undefined') {
            return;
        }

        let payload;
        try {
            payload = JSON.parse(dataEl.textContent || '{}');
        } catch (err) {
            return;
        }

        const direction = payload.direction || 'DOWN';
        const alignment = payload.alignment || 'descendant';
        const nodeElements = new Map();
        root.querySelectorAll('.wt-da-node').forEach(function (el) {
            nodeElements.set(el.dataset.xref, el);
        });

        // Build adjacency maps for instant click-to-highlight.
        const parentsOf = new Map();
        const childrenOf = new Map();
        (payload.edges || []).forEach(function (e) {
            if (!childrenOf.has(e.parent)) {
                childrenOf.set(e.parent, []);
            }
            childrenOf.get(e.parent).push(e.child);

            if (!parentsOf.has(e.child)) {
                parentsOf.set(e.child, []);
            }
            parentsOf.get(e.child).push(e.parent);
        });

        // Pan & zoom state.
        const state = {
            scale: 1,
            tx: 0,
            ty: 0,
            graphWidth: 800,
            graphHeight: 600,
            selectedXref: null,
        };

        function applyTransform() {
            stage.style.transform = 'translate(' + state.tx + 'px, ' + state.ty + 'px) scale(' + state.scale + ')';
        }

        function fitToViewport() {
            const vw = viewport.clientWidth || 800;
            const vh = viewport.clientHeight || 500;
            const gw = state.graphWidth + PADDING * 2;
            const gh = state.graphHeight + PADDING * 2;

            const scale = Math.min(1, vw / gw, vh / gh);
            state.scale = Math.max(0.15, scale);
            state.tx = (vw - gw * state.scale) / 2 + PADDING * state.scale;
            state.ty = Math.max(PADDING * state.scale, (vh - gh * state.scale) / 2 + PADDING * state.scale);
            applyTransform();
        }

        function zoomAt(factor, clientX, clientY) {
            const rect = viewport.getBoundingClientRect();
            const px = clientX - rect.left;
            const py = clientY - rect.top;

            const nextScale = Math.max(0.15, Math.min(2.5, state.scale * factor));
            const ratio = nextScale / state.scale;

            state.tx = px - (px - state.tx) * ratio;
            state.ty = py - (py - state.ty) * ratio;
            state.scale = nextScale;
            applyTransform();
        }

        // Pan via pointer drag.
        let dragging = false;
        let dragMoved = false;
        let startX = 0;
        let startY = 0;
        let origTx = 0;
        let origTy = 0;

        viewport.addEventListener('pointerdown', function (ev) {
            if (ev.button !== 0 || ev.target.closest('a, button')) {
                return;
            }
            dragging = true;
            dragMoved = false;
            startX = ev.clientX;
            startY = ev.clientY;
            origTx = state.tx;
            origTy = state.ty;
            viewport.classList.add('is-dragging');
            viewport.setPointerCapture(ev.pointerId);
        });

        viewport.addEventListener('pointermove', function (ev) {
            if (!dragging) {
                return;
            }
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (Math.hypot(dx, dy) > 4) {
                dragMoved = true;
            }
            state.tx = origTx + dx;
            state.ty = origTy + dy;
            applyTransform();
        });

        function endDrag(ev) {
            if (!dragging) {
                return;
            }
            dragging = false;
            viewport.classList.remove('is-dragging');
            if (viewport.hasPointerCapture(ev.pointerId)) {
                viewport.releasePointerCapture(ev.pointerId);
            }
        }

        viewport.addEventListener('pointerup', endDrag);
        viewport.addEventListener('pointercancel', endDrag);

        viewport.addEventListener('wheel', function (ev) {
            ev.preventDefault();
            const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
            zoomAt(factor, ev.clientX, ev.clientY);
        }, { passive: false });

        // Toolbar buttons.
        root.querySelectorAll('[data-wt-da-action]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const action = btn.dataset.wtDaAction;
                const rect = viewport.getBoundingClientRect();
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;

                if (action === 'zoom-in') {
                    zoomAt(1.2, cx, cy);
                } else if (action === 'zoom-out') {
                    zoomAt(1 / 1.2, cx, cy);
                } else if (action === 'fit') {
                    fitToViewport();
                } else if (action === 'reset') {
                    state.scale = 1;
                    state.tx = PADDING;
                    state.ty = PADDING;
                    applyTransform();
                } else if (action === 'clear-highlight') {
                    state.selectedXref = null;
                    updateHighlight();
                }
            });
        });

        // Edge elements for highlighting.
        const edgeElements = [];

        function updateHighlight() {
            const sel = state.selectedXref;
            if (!sel) {
                nodeElements.forEach(function (el) {
                    el.classList.remove('is-selected', 'is-dimmed');
                });
                edgeElements.forEach(function (item) {
                    item.el.classList.remove('is-highlighted', 'is-dimmed');
                });
                if (statusEl) {
                    statusEl.textContent = '';
                }
                if (clearBtn) {
                    clearBtn.classList.add('d-none');
                }
                return;
            }

            // Nodes on at least one path through `sel` = ancestors(sel) U descendants(sel).
            const up = bfsReachable(parentsOf, sel);
            const down = bfsReachable(childrenOf, sel);
            const activeNodes = new Set([...up, ...down]);

            nodeElements.forEach(function (el, xref) {
                el.classList.toggle('is-selected', xref === sel);
                el.classList.toggle('is-dimmed', !activeNodes.has(xref));
            });

            edgeElements.forEach(function (item) {
                // Edge (parent -> child) lies on a path through `sel` iff
                // both endpoints are in `up` OR both endpoints are in `down`.
                const onPath = (up.has(item.parent) && up.has(item.child)) ||
                               (down.has(item.parent) && down.has(item.child));
                item.el.classList.toggle('is-highlighted', onPath);
                item.el.classList.toggle('is-dimmed', !onPath);
            });

            const selEl = nodeElements.get(sel);
            if (statusEl && selEl) {
                statusEl.textContent = '· Highlighting paths through ' + (selEl.dataset.name || sel);
            }
            if (clearBtn) {
                clearBtn.classList.remove('d-none');
            }
        }

        nodeElements.forEach(function (el, xref) {
            el.addEventListener('click', function (ev) {
                if (dragMoved || ev.target.closest('a, button')) {
                    return;
                }
                state.selectedXref = state.selectedXref === xref ? null : xref;
                updateHighlight();
            });
        });

        // Measure boxes after thumbnails settle, then run ELK layered layout.
        waitForImages(root).then(function () {
            const elkChildren = [];

            (payload.nodes || []).forEach(function (xref) {
                const el = nodeElements.get(xref);
                if (!el) {
                    return;
                }
                const width = Math.max(200, Math.ceil(el.offsetWidth));
                const height = Math.max(72, Math.ceil(el.offsetHeight));

                const primaryEl = el.querySelector('.wt-da-primary');
                const primaryW = Math.ceil(primaryEl ? primaryEl.offsetWidth : width);
                const primaryH = Math.ceil(primaryEl ? primaryEl.offsetHeight : height);

                const isPaired = el.classList.contains('wt-da-node--paired');
                const nodeDef = {
                    id: xref,
                    width: width,
                    height: height,
                };

                if (isPaired) {
                    // Anchor parent/child ports to the on-path individual's half of the paired box.
                    nodeDef.layoutOptions = {
                        'elk.portConstraints': 'FIXED_POS',
                    };
                    if (direction === 'RIGHT') {
                        nodeDef.ports = [
                            { id: xref + ':in', x: 0, y: primaryH / 2 },
                            { id: xref + ':out', x: primaryW, y: primaryH / 2 },
                        ];
                    } else if (direction === 'UP') {
                        nodeDef.ports = [
                            { id: xref + ':in', x: primaryW / 2, y: primaryH },
                            { id: xref + ':out', x: primaryW / 2, y: 0 },
                        ];
                    } else {
                        nodeDef.ports = [
                            { id: xref + ':in', x: primaryW / 2, y: 0 },
                            { id: xref + ':out', x: primaryW / 2, y: primaryH },
                        ];
                    }
                }

                elkChildren.push(nodeDef);
            });

            const pairedSet = new Set(payload.pairedParents || []);
            const elkEdges = (payload.edges || []).map(function (e, idx) {
                return {
                    id: 'e' + idx,
                    sources: [pairedSet.has(e.parent) ? e.parent + ':out' : e.parent],
                    targets: [pairedSet.has(e.child) ? e.child + ':in' : e.child],
                    _parent: e.parent,
                    _child: e.child,
                };
            });

            const layeringStrategy = alignment === 'ancestor'
                ? 'LONGEST_PATH_SOURCE'
                : (alignment === 'compact' ? 'NETWORK_SIMPLEX' : 'LONGEST_PATH');

            const elk = new window.ELK();
            const elkGraph = {
                id: 'root',
                layoutOptions: {
                    'elk.algorithm': 'layered',
                    'elk.direction': direction,
                    'elk.edgeRouting': 'ORTHOGONAL',
                    'elk.layered.layering.strategy': layeringStrategy,
                    'elk.spacing.nodeNode': '32',
                    'elk.layered.spacing.nodeNodeBetweenLayers': '56',
                    'elk.layered.spacing.edgeNodeBetweenLayers': '20',
                    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
                    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
                },
                children: elkChildren,
                edges: elkEdges,
            };

            return elk.layout(elkGraph);
        }).then(function (layout) {
            if (!layout) {
                return;
            }

            const showGenLabels = alignment !== 'compact';
            const isHorizontal = direction === 'RIGHT';
            const offsetX = showGenLabels && !isHorizontal ? 68 : 0;
            const offsetY = showGenLabels && isHorizontal ? 30 : 0;

            const rawW = Math.ceil(layout.width || 800);
            const rawH = Math.ceil(layout.height || 600);
            state.graphWidth = rawW + offsetX;
            state.graphHeight = rawH + offsetY;

            svg.setAttribute('width', String(state.graphWidth));
            svg.setAttribute('height', String(state.graphHeight));
            svg.setAttribute('viewBox', '0 0 ' + state.graphWidth + ' ' + state.graphHeight);

            while (svg.firstChild) {
                svg.removeChild(svg.firstChild);
            }

            // Compute generation indices and draw subtle generation guides + labels.
            if (showGenLabels) {
                const genByNode = new Map();
                const visiting = new Set();

                function getGen(xref) {
                    if (genByNode.has(xref)) {
                        return genByNode.get(xref);
                    }
                    if (visiting.has(xref)) {
                        return 0;
                    }
                    visiting.add(xref);
                    let g = 0;
                    if (alignment === 'ancestor') {
                        if (xref === payload.ancestor) {
                            g = 0;
                        } else {
                            const ps = parentsOf.get(xref) || [];
                            for (const p of ps) {
                                g = Math.max(g, getGen(p) + 1);
                            }
                        }
                    } else {
                        if (xref === payload.descendant) {
                            g = 0;
                        } else {
                            const cs = childrenOf.get(xref) || [];
                            for (const c of cs) {
                                g = Math.max(g, getGen(c) + 1);
                            }
                        }
                    }
                    visiting.delete(xref);
                    genByNode.set(xref, g);
                    return g;
                }

                const bandByGen = new Map();
                (layout.children || []).forEach(function (child) {
                    const g = getGen(child.id);
                    const start = isHorizontal ? (child.x || 0) : (child.y || 0);
                    const end = start + (isHorizontal ? (child.width || 0) : (child.height || 0));
                    if (!bandByGen.has(g)) {
                        bandByGen.set(g, { min: start, max: end });
                    } else {
                        const b = bandByGen.get(g);
                        b.min = Math.min(b.min, start);
                        b.max = Math.max(b.max, end);
                    }
                });

                const sortedGens = Array.from(bandByGen.keys()).sort(function (a, b) { return a - b; });
                sortedGens.forEach(function (g) {
                    const band = bandByGen.get(g);
                    const center = (band.min + band.max) / 2;

                    const guide = document.createElementNS(SVG_NS, 'line');
                    guide.setAttribute('class', 'wt-da-gen-guide');

                    const label = document.createElementNS(SVG_NS, 'text');
                    label.setAttribute('class', 'wt-da-gen-label');
                    label.textContent = 'Gen ' + g;

                    if (isHorizontal) {
                        const cx = Math.round(center + offsetX);
                        guide.setAttribute('x1', String(cx));
                        guide.setAttribute('y1', String(offsetY - 6));
                        guide.setAttribute('x2', String(cx));
                        guide.setAttribute('y2', String(state.graphHeight));

                        label.setAttribute('x', String(cx));
                        label.setAttribute('y', '16');
                        label.setAttribute('text-anchor', 'middle');
                    } else {
                        const cy = Math.round(center + offsetY);
                        guide.setAttribute('x1', String(offsetX - 8));
                        guide.setAttribute('y1', String(cy));
                        guide.setAttribute('x2', String(state.graphWidth));
                        guide.setAttribute('y2', String(cy));

                        label.setAttribute('x', String(offsetX - 14));
                        label.setAttribute('y', String(cy + 4));
                        label.setAttribute('text-anchor', 'end');
                    }

                    svg.appendChild(guide);
                    svg.appendChild(label);
                });
            }

            // Position HTML chart-box nodes.
            (layout.children || []).forEach(function (child) {
                const el = nodeElements.get(child.id);
                if (el) {
                    el.style.left = Math.round((child.x || 0) + offsetX) + 'px';
                    el.style.top = Math.round((child.y || 0) + offsetY) + 'px';
                }
            });

            // Draw parent -> child edges.
            (layout.edges || []).forEach(function (edge) {
                (edge.sections || []).forEach(function (sec) {
                    const pts = [sec.startPoint].concat(sec.bendPoints || [], [sec.endPoint]).map(function (pt) {
                        return { x: pt.x + offsetX, y: pt.y + offsetY };
                    });
                    const pathEl = document.createElementNS(SVG_NS, 'path');
                    pathEl.setAttribute('class', 'wt-da-edge');
                    pathEl.setAttribute('d', buildRoundedPath(pts));
                    svg.appendChild(pathEl);
                    edgeElements.push({
                        el: pathEl,
                        parent: edge._parent,
                        child: edge._child,
                    });
                });
            });

            fitToViewport();
        });
    }

    function scanAndInit() {
        document.querySelectorAll('[data-wt-da-root="1"]').forEach(initDiagram);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scanAndInit);
    } else {
        scanAndInit();
    }

    // Webtrees loads chart content dynamically into .wt-ajax-load.
    const observer = new MutationObserver(scanAndInit);
    observer.observe(document.body, { childList: true, subtree: true });
})();
