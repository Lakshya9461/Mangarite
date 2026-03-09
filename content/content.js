/**
 * Content Script — Entry point injected into the active tab.
 *
 * Responsibilities:
 *  1. Scan for large images likely to be manga panels.
 *  2. Observe DOM mutations for lazy-loaded panels (debounced).
 *  3. Run the full pipeline sequentially: Detect → OCR → Translate → Render.
 *  4. Use cache to skip already-processed images instantly.
 *  5. Guarantee idempotency — never process the same image twice.
 *  6. Listen for deactivation messages from the background worker.
 */

(() => {
    'use strict';

    if (window.__mangariteContentLoaded) {
        console.log('[Mangarite] Content script already active — skipping re-injection.');
        return;
    }
    window.__mangariteContentLoaded = true;

    // ── Constants ───────────────────────────────────────────────────

    const MIN_PANEL_HEIGHT = 300;
    const MIN_ASPECT_RATIO = 0.05; // 0.05 supports extremely tall webtoon slices
    const MAX_ASPECT_RATIO = 3.0;
    const MUTATION_DEBOUNCE_MS = 250;

    const ICON_INDICATORS = [
        'icon', 'logo', 'avatar', 'badge', 'emoji', 'flag',
        'sprite', 'thumb', 'favicon', 'spinner', 'loading',
        'button', 'btn', 'arrow', 'nav', 'menu', 'header-img',
        'footer-img', 'ad-', 'advert', 'banner-ad', 'promo',
    ];

    // ── State ───────────────────────────────────────────────────────

    const detectedPanels = new Set();
    const processedPanels = new Set();
    const pipelineQueue = [];
    let pipelineRunning = false;
    let observer = null;
    let modulesReady = false;
    let mutationDebounceTimer = null;

    // ── Activation ──────────────────────────────────────────────────

    const activationTime = performance.now();

    console.log('[Mangarite] ✅ Content script activated on:', window.location.href);
    console.log('[Mangarite] Page title:', document.title);
    console.log('[Mangarite] Total <img> elements:', document.querySelectorAll('img').length);

    requestIdleCallback(() => {
        scanForPanels();
        drainQueue();
    });

    startObserver();

    // ══════════════════════════════════════════════════════════════════
    // PANEL DETECTION
    // ══════════════════════════════════════════════════════════════════

    function scanForPanels() {
        const images = document.querySelectorAll('img');
        let newCount = 0;

        images.forEach((img) => {
            if (detectedPanels.has(img)) return;

            if (!img.complete) {
                img.addEventListener('load', () => {
                    if (evaluateImage(img)) {
                        enqueue(img);
                        drainQueue();
                    }
                }, { once: true });
                return;
            }

            if (evaluateImage(img)) {
                enqueue(img);
                newCount++;
            }
        });

        if (newCount > 0) {
            console.log(
                `[Mangarite] 🔍 Scan: ${newCount} new panel(s). ` +
                `Total: ${detectedPanels.size}, queued: ${pipelineQueue.length}`
            );
        }
    }

    function evaluateImage(img) {
        if (detectedPanels.has(img)) return false;

        const rect = img.getBoundingClientRect();
        if (rect.height < MIN_PANEL_HEIGHT) return false;

        const nw = img.naturalWidth;
        const nh = img.naturalHeight;
        if (nw === 0 || nh === 0) return false;

        const aspect = nw / nh;
        if (aspect < MIN_ASPECT_RATIO || aspect > MAX_ASPECT_RATIO) return false;
        if (looksLikeIcon(img)) return false;
        if (!isVisible(img)) return false;

        detectedPanels.add(img);
        return true;
    }

    // ══════════════════════════════════════════════════════════════════
    // SEQUENTIAL PIPELINE QUEUE
    // ══════════════════════════════════════════════════════════════════

    function enqueue(img) {
        if (processedPanels.has(img)) return;
        if (pipelineQueue.includes(img)) return;
        pipelineQueue.push(img);
    }

    async function drainQueue() {
        if (pipelineRunning) return;
        pipelineRunning = true;

        if (!modulesReady) {
            await waitForModule('__mangariteCache', 'Cache');
            await waitForModule('__mangariteOCR', 'OCR');
            await waitForModule('__mangariteTranslate', 'Translate');
            await waitForModule('__mangariteOverlay', 'Overlay');
            modulesReady = true;
        }

        const totalAtStart = pipelineQueue.length;
        let processed = 0;

        if (totalAtStart > 0) {
            console.log(`[Mangarite] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
            console.log(`[Mangarite] 🚀 Pipeline starting: ${totalAtStart} panel(s).`);
            console.log(`[Mangarite] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        }

        while (pipelineQueue.length > 0) {
            const img = pipelineQueue.shift();
            if (processedPanels.has(img)) continue;

            processed++;
            const total = processed + pipelineQueue.length;

            console.log(`[Mangarite] ┌─ Processing panel ${processed} of ${total} ───────────`);
            console.log(`[Mangarite] │  src: ${img.src.slice(0, 90)}`);

            try {
                await processSinglePanel(img, processed, total);
                processedPanels.add(img);
                console.log(`[Mangarite] └─ ✅ Panel ${processed} complete.`);
            } catch (err) {
                console.error(`[Mangarite] └─ ❌ Panel ${processed} failed:`, err);
            }
        }

        if (processed > 0) {
            const elapsed = ((performance.now() - activationTime) / 1000).toFixed(1);
            const cacheStats = window.__mangariteCache?.stats();
            console.log(`[Mangarite] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
            console.log(
                `[Mangarite] 🏁 Done: ${processed} panel(s). Total: ${processedPanels.size}. Time: ${elapsed}s`
            );
            if (cacheStats) {
                console.log(
                    `[Mangarite] 📊 Cache: OCR ${cacheStats.ocrHits}/${cacheStats.ocrHits + cacheStats.ocrMisses} hits, ` +
                    `Trans ${cacheStats.transHits}/${cacheStats.transHits + cacheStats.transMisses} hits`
                );
            }
            console.log(`[Mangarite] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        }

        pipelineRunning = false;
    }

    async function processSinglePanel(img, panelNum, totalPanels) {
        const panelStart = performance.now();
        const cache = window.__mangariteCache;
        const src = img.src || img.currentSrc;

        // ── Check cache first ────────────────────────────────────────
        if (cache && cache.has(src)) {
            const cached = cache.getTranslation(src);
            console.log(`[Mangarite] │  ⚡ Cache hit — skipping OCR + translation.`);

            if (window.__mangariteOverlay && cached && cached.length > 0) {
                const canvas = window.__mangariteOverlay.createOverlay(img);
                window.__mangariteOverlay.renderTranslations(canvas, cached, img);
            }

            const elapsed = (performance.now() - panelStart).toFixed(0);
            console.log(`[Mangarite] │  Rendered from cache in ${elapsed}ms.`);
            return;
        }

        // ── Step 1: OCR ──────────────────────────────────────────────
        console.log(`[Mangarite] │  Step 1/3: Running OCR…`);

        if (window.__mangariteOverlay?.showLoading) {
            window.__mangariteOverlay.showLoading();
        }

        try {
            let ocrResults;
            const cachedOCR = cache?.getOCR(src);

            if (cachedOCR) {
                ocrResults = cachedOCR;
                console.log(`[Mangarite] │  ⚡ OCR cache hit (${ocrResults.length} regions).`);
            } else {
                ocrResults = await window.__mangariteOCR.runOCR(img);
                cache?.setOCR(src, ocrResults);
            }

            if (ocrResults.length === 0) {
                console.log(`[Mangarite] │  No text detected — skipping.`);
                // Cache empty result too to avoid re-processing
                cache?.setTranslation(src, []);
                return;
            }

            console.log(`[Mangarite] │  OCR found ${ocrResults.length} text region(s).`);

            // ── Step 2: Translation ──────────────────────────────────────
            console.log(`[Mangarite] │  Step 2/3: Translating…`);

            let translatedResults;
            if (window.__mangariteTranslate) {
                translatedResults = await window.__mangariteTranslate.translateTextBlocks(ocrResults);
            } else {
                translatedResults = ocrResults.map((r) => ({
                    text: r.text,
                    translated: '',
                    bbox: r.bbox,
                }));
            }

            // Cache the full result
            cache?.setTranslation(src, translatedResults);

            const translatedCount = translatedResults.filter((r) => r.translated).length;
            console.log(`[Mangarite] │  Translated ${translatedCount}/${translatedResults.length} block(s).`);

            // ── Step 3: Render ───────────────────────────────────────────
            console.log(`[Mangarite] │  Step 3/3: Rendering overlay…`);

            if (window.__mangariteOverlay && translatedResults && translatedResults.length > 0) {
                const canvas = window.__mangariteOverlay.createOverlay(img);
                window.__mangariteOverlay.renderTranslations(canvas, translatedResults, img);
            }

            const elapsed = (performance.now() - panelStart).toFixed(0);
            console.log(`[Mangarite] │  Completed in ${elapsed}ms.`);
        } finally {
            if (window.__mangariteOverlay?.hideLoading) {
                window.__mangariteOverlay.hideLoading();
            }
        }
    }

    // ══════════════════════════════════════════════════════════════════
    // HEURISTICS
    // ══════════════════════════════════════════════════════════════════

    function looksLikeIcon(img) {
        const haystack = [
            img.src, img.alt, img.className, img.id,
            img.getAttribute('role') || '',
            img.getAttribute('aria-label') || '',
        ].join(' ').toLowerCase();

        if (ICON_INDICATORS.some((kw) => haystack.includes(kw))) return true;
        if (img.naturalWidth < 80 || img.naturalHeight < 80) return true;
        if (img.closest('button, nav, header, footer, [role="navigation"], [role="banner"]')) return true;
        return false;
    }

    function isVisible(el) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    // ══════════════════════════════════════════════════════════════════
    // MUTATION OBSERVER (DEBOUNCED)
    // ══════════════════════════════════════════════════════════════════

    function startObserver() {
        if (observer) return;

        observer = new MutationObserver((mutations) => {
            let shouldRescan = false;

            for (const mutation of mutations) {
                if (mutation.type === 'childList') {
                    for (const node of mutation.addedNodes) {
                        if (node.nodeType !== Node.ELEMENT_NODE) continue;
                        if (node.tagName === 'IMG' || node.querySelectorAll?.('img').length > 0) {
                            shouldRescan = true;
                            break;
                        }
                    }
                }
                if (mutation.type === 'attributes' && mutation.target.tagName === 'IMG') {
                    shouldRescan = true;
                }
                if (shouldRescan) break;
            }

            if (shouldRescan) {
                debouncedRescan();
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['src', 'data-src', 'srcset'],
        });

        console.log('[Mangarite] 👁️ MutationObserver started (debounce: ' + MUTATION_DEBOUNCE_MS + 'ms).');
    }

    /**
     * Debounced rescan — coalesces rapid DOM changes into a single scan.
     */
    function debouncedRescan() {
        clearTimeout(mutationDebounceTimer);
        mutationDebounceTimer = setTimeout(() => {
            scanForPanels();
            drainQueue();
        }, MUTATION_DEBOUNCE_MS);
    }

    function stopObserver() {
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        clearTimeout(mutationDebounceTimer);
        console.log('[Mangarite] 👁️ MutationObserver stopped.');
    }

    // ══════════════════════════════════════════════════════════════════
    // UTILITIES
    // ══════════════════════════════════════════════════════════════════

    async function waitForModule(moduleName, label, retries = 5, delayMs = 300) {
        for (let i = 0; i < retries && !window[moduleName]; i++) {
            if (i === 0) console.log(`[Mangarite] ⏳ Waiting for ${label}…`);
            await new Promise((r) => setTimeout(r, delayMs));
        }
        if (window[moduleName]) {
            console.log(`[Mangarite] ✅ ${label} ready.`);
        } else {
            console.warn(`[Mangarite] ⚠️ ${label} unavailable.`);
        }
    }

    // ══════════════════════════════════════════════════════════════════
    // MESSAGE LISTENER & DEACTIVATION
    // ══════════════════════════════════════════════════════════════════

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message.action === 'deactivate') {
            deactivate();
            sendResponse({ success: true });
        }
        if (message.action === 'toggleVisibility') {
            window.dispatchEvent(
                new CustomEvent('mangarite:toggleVisibility', {
                    detail: { visible: message.visible },
                })
            );
            sendResponse({ success: true });
        }
    });

    function deactivate() {
        stopObserver();
        pipelineQueue.length = 0;
        pipelineRunning = false;
        detectedPanels.clear();
        processedPanels.clear();
        modulesReady = false;
        window.__mangariteContentLoaded = false;

        console.log('[Mangarite] ❌ Deactivated.');

        // Dispatch deactivation event (each module cleans itself up)
        window.dispatchEvent(new CustomEvent('mangarite:deactivate'));

        // Null out all module globals to allow GC
        window.__mangariteOCR = null;
        window.__mangariteTranslate = null;
        window.__mangariteOverlay = null;
        // __mangariteCache is nulled by its own deactivation handler
    }
})();
