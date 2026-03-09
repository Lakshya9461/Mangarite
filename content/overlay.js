/**
 * Overlay Script — Canvas-based translation overlay renderer.
 *
 * Features:
 *  1. Per-image canvas overlays positioned over each panel.
 *  2. BBox scaling from natural to display coordinates.
 *  3. Semi-transparent rectangles + centered translated text.
 *  4. Dynamic font sizing + CJK/Latin text wrapping.
 *  5. Window resize handling.
 *  6. Show/hide toggle without losing state.
 *  7. Scroll container awareness (repositions on scroll).
 *  8. Fade-in animation via CSS.
 *
 * Exports (via window.__mangariteOverlay):
 *   createOverlay, renderTranslations, show, hide, toggle, isVisible
 */

(() => {
    'use strict';

    if (window.__mangariteOverlayLoaded) {
        console.log('[Mangarite Overlay] Already active — skipping.');
        return;
    }
    window.__mangariteOverlayLoaded = true;

    // ── State ───────────────────────────────────────────────────────

    /** Map<HTMLImageElement, { canvas, blocks, scrollParents }> */
    const overlayMap = new Map();

    let resizeTimer = null;
    let overlaysVisible = true;

    /** Set of scroll parents we've already attached listeners to. */
    const watchedScrollParents = new Set();

    // ── Constants ───────────────────────────────────────────────────

    const CANVAS_CLASS = 'mangarite-canvas-overlay';
    const MIN_FONT_SIZE = 8;
    const MAX_FONT_SIZE = 28;
    const FONT_FAMILY = "'Segoe UI', system-ui, -apple-system, sans-serif";
    const BOX_FILL = 'rgba(255, 255, 255, 0.88)';
    const BOX_STROKE = 'rgba(200, 200, 200, 0.5)';
    const TEXT_COLOR = '#1a1a1a';
    const PADDING_RATIO = 0.08;
    const SCROLL_DEBOUNCE_MS = 80;

    // ══════════════════════════════════════════════════════════════════
    // CREATE OVERLAY
    // ══════════════════════════════════════════════════════════════════

    function createOverlay(imageElement) {
        const existing = overlayMap.get(imageElement);
        if (existing?.canvas?.parentNode) {
            syncCanvasPosition(existing.canvas, imageElement);
            return existing.canvas;
        }

        const canvas = document.createElement('canvas');
        canvas.className = CANVAS_CLASS;
        canvas.setAttribute('aria-hidden', 'true');

        // Match visibility state
        if (!overlaysVisible) {
            canvas.classList.add('mangarite-hidden');
        }

        syncCanvasPosition(canvas, imageElement);

        // Ensure parent is positioned
        const parent = imageElement.parentElement;
        if (parent) {
            const parentPos = getComputedStyle(parent).position;
            if (parentPos === 'static') {
                parent.style.position = 'relative';
            }
            imageElement.insertAdjacentElement('afterend', canvas);
        } else {
            document.body.appendChild(canvas);
        }

        // Track scrollable ancestors
        const scrollParents = getScrollableAncestors(imageElement);
        overlayMap.set(imageElement, { canvas, blocks: [], scrollParents });

        // Attach scroll listeners to ancestors we haven't watched yet
        for (const sp of scrollParents) {
            if (!watchedScrollParents.has(sp)) {
                watchedScrollParents.add(sp);
                sp.addEventListener('scroll', debouncedScrollHandler, { passive: true });
            }
        }

        console.log('[Mangarite Overlay] 🎨 Canvas created:', imageElement.src.slice(0, 80));
        return canvas;
    }

    // ══════════════════════════════════════════════════════════════════
    // RENDER TRANSLATIONS
    // ══════════════════════════════════════════════════════════════════

    async function renderTranslations(canvas, translatedBlocks, imageElement) {
        if (!canvas || !translatedBlocks || translatedBlocks.length === 0) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const entry = overlayMap.get(imageElement);
        if (entry) entry.blocks = translatedBlocks;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const nw = imageElement.naturalWidth;
        const nh = imageElement.naturalHeight;

        // Use logical CSS size instead of canvas.width (which is scaled by devicePixelRatio)
        // to avoid double-scaling when drawing via the scaled context.
        const dw = canvas.clientWidth || parseInt(canvas.style.width, 10);
        const dh = canvas.clientHeight || parseInt(canvas.style.height, 10);

        if (nw === 0 || nh === 0) return;

        const scaleX = dw / nw;
        const scaleY = dh / nh;
        let rendered = 0;

        // Fetch Custom Settings
        const settings = await new Promise(resolve =>
            chrome.storage.sync.get({
                mangariteBoxOpacity: 0.88,
                mangariteFontFamily: FONT_FAMILY
            }, resolve)
        );
        const customBoxFill = `rgba(255, 255, 255, ${settings.mangariteBoxOpacity})`;
        const customFontFamily = settings.mangariteFontFamily;

        for (const block of translatedBlocks) {
            const text = block.translated || block.text;
            if (!text?.trim()) continue;

            const { x, y, width, height } = block.bbox;
            if (width === 0 || height === 0) continue;

            const dx = x * scaleX;
            const dy = y * scaleY;
            const dWidth = width * scaleX;
            const dHeight = height * scaleY;

            // Background
            ctx.fillStyle = customBoxFill;
            ctx.strokeStyle = BOX_STROKE;
            ctx.lineWidth = 1;
            roundRect(ctx, dx, dy, dWidth, dHeight, 3);
            ctx.fill();
            ctx.stroke();

            // Text
            const pad = Math.max(2, Math.min(dWidth, dHeight) * PADDING_RATIO);
            const textAreaW = dWidth - pad * 2;
            const textAreaH = dHeight - pad * 2;
            if (textAreaW < 10 || textAreaH < 10) continue;

            const fontSize = fitFontSize(ctx, text, textAreaW, textAreaH, customFontFamily);
            ctx.fillStyle = TEXT_COLOR;
            ctx.font = `${fontSize}px ${customFontFamily}`;
            ctx.textBaseline = 'top';
            ctx.textAlign = 'left';

            drawWrappedText(ctx, text, dx + pad, dy + pad, textAreaW, textAreaH, fontSize);
            rendered++;
        }

        console.log(`[Mangarite Overlay] ✅ Rendered ${rendered}/${translatedBlocks.length} block(s).`);
    }

    // ══════════════════════════════════════════════════════════════════
    // SHOW / HIDE TOGGLE
    // ══════════════════════════════════════════════════════════════════

    function showOverlays() {
        overlaysVisible = true;
        for (const [, { canvas }] of overlayMap) {
            canvas.classList.remove('mangarite-hidden');
        }
        console.log('[Mangarite Overlay] 👁️ Overlays shown.');
    }

    function hideOverlays() {
        overlaysVisible = false;
        for (const [, { canvas }] of overlayMap) {
            canvas.classList.add('mangarite-hidden');
        }
        console.log('[Mangarite Overlay] 🙈 Overlays hidden.');
    }

    function toggleOverlays() {
        if (overlaysVisible) {
            hideOverlays();
        } else {
            showOverlays();
        }
        return overlaysVisible;
    }

    // ══════════════════════════════════════════════════════════════════
    // CANVAS POSITIONING
    // ══════════════════════════════════════════════════════════════════

    function syncCanvasPosition(canvas, img) {
        const rect = img.getBoundingClientRect();
        const parent = img.parentElement;

        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);

        canvas.style.width = `${rect.width}px`;
        canvas.style.height = `${rect.height}px`;

        if (parent) {
            const parentRect = parent.getBoundingClientRect();
            canvas.style.position = 'absolute';
            canvas.style.left = `${rect.left - parentRect.left + parent.scrollLeft}px`;
            canvas.style.top = `${rect.top - parentRect.top + parent.scrollTop}px`;
        }

        canvas.style.pointerEvents = 'none';
        canvas.style.zIndex = '2147483645';

        const ctx = canvas.getContext('2d');
        if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // ══════════════════════════════════════════════════════════════════
    // SCROLL CONTAINER HANDLING
    // ══════════════════════════════════════════════════════════════════

    /**
     * Walk up from an element and collect all scrollable ancestors.
     * @param {HTMLElement} el
     * @returns {HTMLElement[]}
     */
    function getScrollableAncestors(el) {
        const scrollables = [];
        let current = el.parentElement;

        while (current && current !== document.body && current !== document.documentElement) {
            const style = getComputedStyle(current);
            const overflowY = style.overflowY;
            const overflowX = style.overflowX;

            if (
                overflowY === 'scroll' || overflowY === 'auto' ||
                overflowX === 'scroll' || overflowX === 'auto'
            ) {
                // Confirm it actually scrolls
                if (current.scrollHeight > current.clientHeight || current.scrollWidth > current.clientWidth) {
                    scrollables.push(current);
                }
            }
            current = current.parentElement;
        }

        return scrollables;
    }

    /** Debounced handler shared across all scroll parents. */
    let scrollDebounceTimer = null;

    function debouncedScrollHandler() {
        clearTimeout(scrollDebounceTimer);
        scrollDebounceTimer = setTimeout(repositionAll, SCROLL_DEBOUNCE_MS);
    }

    /**
     * Reposition all canvases and re-render.
     * Called on scroll and resize.
     */
    function repositionAll() {
        for (const [img, { canvas, blocks }] of overlayMap) {
            if (!img.isConnected || !canvas.isConnected) {
                overlayMap.delete(img);
                continue;
            }
            syncCanvasPosition(canvas, img);
            if (blocks.length > 0) {
                renderTranslations(canvas, blocks, img);
            }
        }
    }

    // ══════════════════════════════════════════════════════════════════
    // TEXT RENDERING HELPERS
    // ══════════════════════════════════════════════════════════════════

    function fitFontSize(ctx, text, maxWidth, maxHeight, fontFamily = FONT_FAMILY) {
        let lo = MIN_FONT_SIZE;
        let hi = Math.min(MAX_FONT_SIZE, maxHeight);
        let best = lo;

        while (lo <= hi) {
            const mid = Math.floor((lo + hi) / 2);
            ctx.font = `${mid}px ${fontFamily}`;
            const lines = wrapText(ctx, text, maxWidth);
            const totalHeight = lines.length * mid * 1.3;

            if (totalHeight <= maxHeight) {
                best = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return best;
    }

    function wrapText(ctx, text, maxWidth) {
        const isCJK = /[\u3000-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/.test(text);
        const tokens = isCJK ? text.split('') : text.split(/\s+/);
        const lines = [];
        let currentLine = '';

        for (const token of tokens) {
            const sep = isCJK ? '' : ' ';
            const testLine = currentLine ? currentLine + sep + token : token;
            if (ctx.measureText(testLine).width > maxWidth && currentLine) {
                lines.push(currentLine);
                currentLine = token;
            } else {
                currentLine = testLine;
            }
        }
        if (currentLine) lines.push(currentLine);
        return lines.length > 0 ? lines : [''];
    }

    function drawWrappedText(ctx, text, x, y, maxWidth, maxHeight, fontSize) {
        ctx.font = `${fontSize}px ${FONT_FAMILY}`;
        const lineHeight = fontSize * 1.3;
        const lines = wrapText(ctx, text, maxWidth);
        const totalTextHeight = lines.length * lineHeight;
        const offsetY = Math.max(0, (maxHeight - totalTextHeight) / 2);

        for (let i = 0; i < lines.length; i++) {
            const lineY = y + offsetY + i * lineHeight;
            if (lineY + lineHeight > y + maxHeight + 2) break;

            const lineWidth = ctx.measureText(lines[i]).width;
            const offsetX = Math.max(0, (maxWidth - lineWidth) / 2);
            ctx.fillText(lines[i], x + offsetX, lineY);
        }
    }

    function roundRect(ctx, x, y, w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    // ══════════════════════════════════════════════════════════════════
    // EVENT LISTENERS
    // ══════════════════════════════════════════════════════════════════

    // Resize
    function onResize() {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            repositionAll();
            console.log(`[Mangarite Overlay] 📐 Resized ${overlayMap.size} overlay(s).`);
        }, 150);
    }
    window.addEventListener('resize', onResize);

    // Methods are now called directly from content.js to avoid CustomEvent serialization bugs

    // Visibility toggle from popup
    window.addEventListener('mangarite:toggleVisibility', (e) => {
        if (e.detail?.visible === false) {
            hideOverlays();
        } else if (e.detail?.visible === true) {
            showOverlays();
        } else {
            toggleOverlays();
        }
    });

    // ══════════════════════════════════════════════════════════════════
    // GLOBAL LOADING SPINNER
    // ══════════════════════════════════════════════════════════════════

    let activeRequests = 0;
    let globalSpinner = null;

    function showLoading() {
        activeRequests++;
        if (!globalSpinner) {
            globalSpinner = document.createElement('div');
            globalSpinner.className = 'mangarite-global-spinner';
            document.body.appendChild(globalSpinner);
        }
        globalSpinner.style.display = 'block';
    }

    function hideLoading() {
        activeRequests = Math.max(0, activeRequests - 1);
        if (activeRequests === 0 && globalSpinner) {
            globalSpinner.style.display = 'none';
        }
    }

    // Deactivation
    window.addEventListener('mangarite:deactivate', () => {
        for (const [, { canvas }] of overlayMap) {
            if (canvas.parentNode) canvas.remove();
        }
        overlayMap.clear();

        // Remove scroll listeners
        for (const sp of watchedScrollParents) {
            sp.removeEventListener('scroll', debouncedScrollHandler);
        }
        watchedScrollParents.clear();

        window.removeEventListener('resize', onResize);
        clearTimeout(resizeTimer);
        clearTimeout(scrollDebounceTimer);

        window.__mangariteOverlayLoaded = false;
        console.log('[Mangarite Overlay] 🧹 All overlays removed.');
    }, { once: true });

    // ── Public API ──────────────────────────────────────────────────

    window.__mangariteOverlay = {
        createOverlay,
        renderTranslations,
        show: showOverlays,
        hide: hideOverlays,
        toggle: toggleOverlays,
        showLoading,
        hideLoading,
        get isVisible() { return overlaysVisible; },
    };

    console.log('[Mangarite Overlay] ✅ Renderer loaded.');
})();
