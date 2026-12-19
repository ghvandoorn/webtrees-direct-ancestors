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
        const fullscreenBtn = root.querySelector('[data-wt-da-action="fullscreen"]');
        const exportPanel = root.querySelector('.wt-da-export-panel');
        const exportAnonInput = root.querySelector('[data-wt-da-export-anon="1"]');
        const exportYearsInput = root.querySelector('[data-wt-da-export-years="1"]');
        const exportCountEl = root.querySelector('[data-wt-da-export-count="1"]');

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
            layout: null,
            offsetX: 0,
            offsetY: 0,
            genGuides: [],
            primaryWidths: new Map(),
        };

        function escapeXml(str) {
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function wrapText(text, maxChars, maxLines) {
            const words = String(text || '').trim().split(/\s+/).filter(Boolean);
            if (words.length === 0) {
                return [''];
            }
            const lines = [];
            let current = '';
            for (const word of words) {
                if (current === '') {
                    current = word;
                } else if ((current.length + 1 + word.length) <= maxChars) {
                    current += ' ' + word;
                } else {
                    lines.push(current);
                    current = word;
                    if (lines.length === maxLines - 1) {
                        break;
                    }
                }
            }
            if (current !== '' && lines.length < maxLines) {
                const usedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
                const remaining = words.slice(usedWords).join(' ');
                if (remaining.length > maxChars) {
                    lines.push(remaining.slice(0, Math.max(1, maxChars - 1)) + '…');
                } else {
                    lines.push(remaining);
                }
            }
            return lines;
        }

        function shouldAnonymize(meta, thresholdYears) {
            if (!meta) {
                return false;
            }
            const currentYear = payload.currentYear || new Date().getFullYear();
            const year = meta.birthYear > 0 ? meta.birthYear : meta.estBirthYear;
            if (year > 0) {
                return (currentYear - year) < thresholdYears;
            }
            return !meta.isDead;
        }

        function getThresholdYears() {
            const raw = exportYearsInput ? parseInt(exportYearsInput.value, 10) : 100;
            return Number.isFinite(raw) ? Math.max(1, Math.min(200, raw)) : 100;
        }

        function updateAnonymizeCount() {
            if (!exportCountEl) {
                return;
            }
            const anon = exportAnonInput && exportAnonInput.checked;
            if (!anon) {
                exportCountEl.textContent = '';
                return;
            }
            const threshold = getThresholdYears();
            const metaMap = payload.nodeMeta || {};
            let count = 0;
            Object.keys(metaMap).forEach(function (xref) {
                if (shouldAnonymize(metaMap[xref], threshold)) {
                    count++;
                }
            });
            exportCountEl.textContent = '(' + count + (count === 1 ? ' individual' : ' individuals') + ' will be anonymized)';
        }

        if (exportAnonInput) {
            exportAnonInput.addEventListener('change', updateAnonymizeCount);
        }
        if (exportYearsInput) {
            exportYearsInput.addEventListener('input', updateAnonymizeCount);
        }

        function collectThumbnails(anonymize, thresholdYears) {
            const thumbs = new Map();
            const metaMap = payload.nodeMeta || {};

            function captureFromContainer(container, xref) {
                if (!container || !xref || thumbs.has(xref)) {
                    return;
                }
                if (anonymize && shouldAnonymize(metaMap[xref], thresholdYears)) {
                    return;
                }
                const img = container.querySelector('img');
                if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) {
                    return;
                }
                if (img.classList.contains('wt-silhouette') || (img.src && img.src.toLowerCase().indexOf('silhouette') !== -1)) {
                    return;
                }
                try {
                    const targetW = 84;
                    const targetH = 108;
                    const c = document.createElement('canvas');
                    c.width = targetW;
                    c.height = targetH;
                    const ctx = c.getContext('2d');
                    if (!ctx) {
                        return;
                    }
                    // Center-crop ("cover") into portrait thumbnail box.
                    const srcRatio = img.naturalWidth / img.naturalHeight;
                    const dstRatio = targetW / targetH;
                    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
                    if (srcRatio > dstRatio) {
                        sw = img.naturalHeight * dstRatio;
                        sx = (img.naturalWidth - sw) / 2;
                    } else {
                        sh = img.naturalWidth / dstRatio;
                        sy = (img.naturalHeight - sh) / 2;
                    }
                    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
                    thumbs.set(xref, c.toDataURL('image/jpeg', 0.85));
                } catch (err) {
                    // Ignore tainted/cross-origin images.
                }
            }

            nodeElements.forEach(function (el, xref) {
                captureFromContainer(el.querySelector('.wt-da-primary'), xref);
                el.querySelectorAll('.wt-da-spouse-box[data-xref]').forEach(function (sEl) {
                    captureFromContainer(sEl, sEl.dataset.xref);
                });
            });

            return thumbs;
        }

        function buildExportSvg(anonymize, thresholdYears) {
            if (!state.layout) {
                return null;
            }
            const metaMap = payload.nodeMeta || {};
            const spousesByParent = payload.spousesByParent || {};
            const privateLabel = payload.privateLabel || 'Private';
            const thumbs = collectThumbnails(anonymize, thresholdYears);

            const margin = 24;
            const headerH = 56;
            const totalW = state.graphWidth + margin * 2;
            const totalH = state.graphHeight + headerH + margin * 2;

            const descXrefs = Array.isArray(payload.descendantXrefs) && payload.descendantXrefs.length > 0
                ? payload.descendantXrefs
                : [payload.descendant];
            const descXrefSet = new Set(descXrefs);
            const ancMeta = metaMap[payload.ancestor];
            const ancName = (anonymize && shouldAnonymize(ancMeta, thresholdYears)) ? privateLabel : (ancMeta ? ancMeta.name : payload.ancestor);
            const descNames = descXrefs.map(function (dx) {
                const dm = metaMap[dx];
                return (anonymize && shouldAnonymize(dm, thresholdYears)) ? privateLabel : (dm ? dm.name : dx);
            });
            const titleText = 'Direct ancestor paths: ' + descNames.join(', ') + ' → ' + ancName;
            const subtitleText = (payload.summaryText || '') + (anonymize ? (' · Anonymized (< ' + thresholdYears + ' yrs)') : '');

            const parts = [];
            parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + totalW + '" height="' + totalH + '" viewBox="0 0 ' + totalW + ' ' + totalH + '">');
            parts.push('<rect width="100%" height="100%" fill="#ffffff"/>');

            // Title header.
            parts.push('<g font-family="system-ui, -apple-system, BlinkMacSystemFont, \'Segoe UI\', sans-serif">');
            parts.push('<text x="' + margin + '" y="' + (margin + 20) + '" font-size="16" font-weight="600" fill="#1f2328">' + escapeXml(titleText) + '</text>');
            parts.push('<text x="' + margin + '" y="' + (margin + 40) + '" font-size="12" fill="#59636e">' + escapeXml(subtitleText) + '</text>');
            parts.push('</g>');

            const gx = margin;
            const gy = margin + headerH;
            parts.push('<g transform="translate(' + gx + ',' + gy + ')" font-family="system-ui, -apple-system, BlinkMacSystemFont, \'Segoe UI\', sans-serif">');

            // Generation guides & labels.
            state.genGuides.forEach(function (g) {
                parts.push('<line x1="' + g.x1 + '" y1="' + g.y1 + '" x2="' + g.x2 + '" y2="' + g.y2 + '" stroke="#d0d7de" stroke-width="1" stroke-dasharray="3 4"/>');
                parts.push('<text x="' + g.lx + '" y="' + g.ly + '" text-anchor="' + g.anchor + '" font-size="11" font-weight="500" fill="#6c757d">' + escapeXml(g.label) + '</text>');
            });

            // Edges.
            (state.layout.edges || []).forEach(function (edge) {
                (edge.sections || []).forEach(function (sec) {
                    const pts = [sec.startPoint].concat(sec.bendPoints || [], [sec.endPoint]).map(function (pt) {
                        return { x: pt.x + state.offsetX, y: pt.y + state.offsetY };
                    });
                    parts.push('<path d="' + buildRoundedPath(pts) + '" fill="none" stroke="#6c757d" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>');
                });
            });

            let clipCounter = 0;

            function renderCard(xref, x, y, w, h, meta, isEndpoint, isSpouse) {
                const isAnon = anonymize && shouldAnonymize(meta, thresholdYears);
                let fill = '#f8f9fa';
                let stroke = '#adb5bd';
                if (!isAnon && meta) {
                    if (meta.sex === 'M') {
                        fill = '#edf5ff';
                        stroke = '#79b8ff';
                    } else if (meta.sex === 'F') {
                        fill = '#fff0f5';
                        stroke = '#f692b7';
                    }
                }
                if (isEndpoint && !isSpouse) {
                    stroke = '#198754';
                }
                const strokeW = isEndpoint && !isSpouse ? '2' : '1.4';
                const dash = isSpouse ? ' stroke-dasharray="4 3"' : '';
                const opacity = isSpouse ? ' opacity="0.82"' : '';

                parts.push('<g' + opacity + '>');
                parts.push('<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="5" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + strokeW + '"' + dash + '/>');

                if (isAnon) {
                    parts.push('<text x="' + (x + 10) + '" y="' + Math.round(y + h / 2 + 4) + '" font-size="13" font-style="italic" fill="#59636e">' + escapeXml(privateLabel) + '</text>');
                } else if (meta) {
                    const thumbUrl = thumbs.get(xref);
                    let textX = x + 10;
                    if (thumbUrl) {
                        const imgW = 42;
                        const imgH = Math.min(54, Math.max(36, h - 16));
                        const imgX = x + 8;
                        const imgY = Math.round(y + (h - imgH) / 2);
                        const clipId = 'wt-da-clip-' + (++clipCounter);
                        parts.push('<clipPath id="' + clipId + '"><rect x="' + imgX + '" y="' + imgY + '" width="' + imgW + '" height="' + imgH + '" rx="3"/></clipPath>');
                        parts.push('<image href="' + thumbUrl + '" x="' + imgX + '" y="' + imgY + '" width="' + imgW + '" height="' + imgH + '" preserveAspectRatio="xMidYMid slice" clip-path="url(#' + clipId + ')"/>');
                        textX = imgX + imgW + 8;
                    }

                    const availW = Math.max(80, (x + w - 10) - textX);
                    const maxChars = Math.max(14, Math.floor(availW / 7));
                    const nameLines = wrapText(meta.name, maxChars, 2);
                    const startY = y + 22;
                    nameLines.forEach(function (line, i) {
                        parts.push('<text x="' + textX + '" y="' + (startY + i * 16) + '" font-size="13" font-weight="600" fill="#1f2328">' + escapeXml(line) + '</text>');
                    });
                    if (meta.lifespan) {
                        parts.push('<text x="' + textX + '" y="' + (startY + nameLines.length * 16 + 4) + '" font-size="11.5" fill="#59636e">' + escapeXml(meta.lifespan) + '</text>');
                    }
                }

                const convCounts = payload.convergenceCounts || {};
                const sharedMap = payload.sharedAncestors || {};
                const convCount = !isSpouse ? (convCounts[xref] || 0) : 0;
                const sharedCount = !isSpouse ? (sharedMap[xref] || 0) : 0;
                let badgeText = '';
                let badgeFill = '#0d6efd';
                if (sharedCount >= 2 && convCount > 1) {
                    badgeText = 'Shared · ' + convCount + ' paths';
                    badgeFill = '#6f42c1';
                } else if (sharedCount >= 2) {
                    badgeText = 'Shared (' + sharedCount + ')';
                    badgeFill = '#6f42c1';
                } else if (convCount > 1) {
                    badgeText = convCount + ' paths';
                }
                if (badgeText !== '') {
                    const badgeW = Math.max(48, badgeText.length * 6.4 + 14);
                    const badgeX = x + w - badgeW - 6;
                    const badgeY = y - 10;
                    parts.push('<rect x="' + badgeX + '" y="' + badgeY + '" width="' + badgeW + '" height="18" rx="9" fill="' + badgeFill + '" stroke="#ffffff" stroke-width="1.5"/>');
                    parts.push('<text x="' + (badgeX + badgeW / 2) + '" y="' + (badgeY + 12.5) + '" text-anchor="middle" font-size="10.5" font-weight="600" fill="#ffffff">' + escapeXml(badgeText) + '</text>');
                }

                parts.push('</g>');
            }

            // Nodes (and attached off-path spouses).
            (state.layout.children || []).forEach(function (child) {
                const x = Math.round((child.x || 0) + state.offsetX);
                const y = Math.round((child.y || 0) + state.offsetY);
                const h = Math.round(child.height || 88);
                const spouses = spousesByParent[child.id] || [];
                const primaryW = state.primaryWidths.get(child.id) || Math.round(child.width || 272);
                const isEndpoint = child.id === payload.ancestor || descXrefSet.has(child.id);

                renderCard(child.id, x, y, primaryW, h, metaMap[child.id], isEndpoint, false);

                if (spouses.length > 0) {
                    const connectorW = 14;
                    const spouseW = Math.max(160, Math.round((child.width - primaryW - connectorW * spouses.length) / spouses.length));
                    let sx = x + primaryW;
                    spouses.forEach(function (spouseXref) {
                        const midY = Math.round(y + h / 2);
                        parts.push('<line x1="' + sx + '" y1="' + midY + '" x2="' + (sx + connectorW) + '" y2="' + midY + '" stroke="#6c757d" stroke-width="1.5" stroke-dasharray="3 2"/>');
                        sx += connectorW;
                        renderCard(spouseXref, sx, y, spouseW, h, metaMap[spouseXref], false, true);
                        sx += spouseW;
                    });
                }
            });

            parts.push('</g></svg>');
            return { svg: parts.join(''), width: totalW, height: totalH };
        }

        function triggerDownload(blob, filename) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        }

        function exportDiagram(format) {
            const anonymize = !!(exportAnonInput && exportAnonInput.checked);
            const thresholdYears = getThresholdYears();
            const result = buildExportSvg(anonymize, thresholdYears);
            if (!result) {
                return;
            }
            const baseName = anonymize ? 'direct-ancestor-paths-anonymized' : 'direct-ancestor-paths';
            const svgBlob = new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' });

            if (format === 'svg') {
                triggerDownload(svgBlob, baseName + '.svg');
                return;
            }

            // Render vector SVG to crisp 2x PNG via offscreen canvas (capped safely for large trees).
            const url = URL.createObjectURL(svgBlob);
            const img = new Image();
            img.onload = function () {
                const maxDim = 12000;
                const maxPixels = 64000000;
                let scale = 2;
                if (result.width * scale > maxDim) {
                    scale = maxDim / result.width;
                }
                if (result.height * scale > maxDim) {
                    scale = Math.min(scale, maxDim / result.height);
                }
                if (result.width * result.height * scale * scale > maxPixels) {
                    scale = Math.min(scale, Math.sqrt(maxPixels / (result.width * result.height)));
                }
                scale = Math.max(0.5, scale);

                const canvas = document.createElement('canvas');
                canvas.width = Math.ceil(result.width * scale);
                canvas.height = Math.ceil(result.height * scale);
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.scale(scale, scale);
                    ctx.drawImage(img, 0, 0, result.width, result.height);
                    canvas.toBlob(function (pngBlob) {
                        URL.revokeObjectURL(url);
                        if (pngBlob) {
                            triggerDownload(pngBlob, baseName + '.png');
                        }
                    }, 'image/png');
                } else {
                    URL.revokeObjectURL(url);
                }
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
            };
            img.src = url;
        }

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

        function setFullscreen(enabled) {
            root.classList.toggle('is-fullscreen', enabled);
            document.body.style.overflow = enabled ? 'hidden' : '';
            if (fullscreenBtn) {
                fullscreenBtn.textContent = enabled
                    ? (fullscreenBtn.dataset.labelExit || 'Exit fullscreen')
                    : (fullscreenBtn.dataset.labelEnter || 'Fullscreen');
                fullscreenBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
            }
            requestAnimationFrame(fitToViewport);
        }

        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && root.classList.contains('is-fullscreen')) {
                setFullscreen(false);
            }
        });

        window.addEventListener('resize', function () {
            if (root.classList.contains('is-fullscreen')) {
                fitToViewport();
            }
        });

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
                } else if (action === 'fullscreen') {
                    setFullscreen(!root.classList.contains('is-fullscreen'));
                } else if (action === 'clear-highlight') {
                    state.selectedXref = null;
                    updateHighlight();
                } else if (action === 'toggle-export') {
                    if (exportPanel) {
                        exportPanel.classList.toggle('d-none');
                        updateAnonymizeCount();
                    }
                } else if (action === 'export-svg') {
                    exportDiagram('svg');
                } else if (action === 'export-png') {
                    exportDiagram('png');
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
                state.primaryWidths.set(xref, primaryW);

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
                    } else if (direction === 'LEFT') {
                        nodeDef.ports = [
                            { id: xref + ':in', x: primaryW, y: primaryH / 2 },
                            { id: xref + ':out', x: 0, y: primaryH / 2 },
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
            const isHorizontal = direction === 'RIGHT' || direction === 'LEFT';
            const offsetX = showGenLabels && !isHorizontal ? 68 : 0;
            const offsetY = showGenLabels && isHorizontal ? 30 : 0;

            const rawW = Math.ceil(layout.width || 800);
            const rawH = Math.ceil(layout.height || 600);
            state.layout = layout;
            state.offsetX = offsetX;
            state.offsetY = offsetY;
            state.genGuides = [];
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
                const descGenSet = new Set(
                    Array.isArray(payload.descendantXrefs) && payload.descendantXrefs.length > 0
                        ? payload.descendantXrefs
                        : [payload.descendant]
                );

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
                        if (descGenSet.has(xref)) {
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

                        state.genGuides.push({
                            x1: cx, y1: offsetY - 6, x2: cx, y2: state.graphHeight,
                            lx: cx, ly: 16, anchor: 'middle', label: 'Gen ' + g,
                        });
                    } else {
                        const cy = Math.round(center + offsetY);
                        guide.setAttribute('x1', String(offsetX - 8));
                        guide.setAttribute('y1', String(cy));
                        guide.setAttribute('x2', String(state.graphWidth));
                        guide.setAttribute('y2', String(cy));

                        label.setAttribute('x', String(offsetX - 14));
                        label.setAttribute('y', String(cy + 4));
                        label.setAttribute('text-anchor', 'end');

                        state.genGuides.push({
                            x1: offsetX - 8, y1: cy, x2: state.graphWidth, y2: cy,
                            lx: offsetX - 14, ly: cy + 4, anchor: 'end', label: 'Gen ' + g,
                        });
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
