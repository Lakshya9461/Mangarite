/**
 * OCR Module — Tesseract.js integration for manga panel text extraction.
 *
 * Exports (via window.__mangariteOCR):
 *   runOCR(imageElement)  → Promise<{ text, bbox }[]>
 *   destroyWorker()       → Promise<void>
 *
 * Uses Japanese + Korean language packs.
 * Reuses a single Tesseract worker across calls for performance.
 */

(() => {
    'use strict';

    // Guard against duplicate injection
    if (window.__mangariteOCR) {
        console.log('[Mangarite OCR] Already loaded — skipping.');
        return;
    }

    // ── Constants ───────────────────────────────────────────────────

    const LANGUAGES = ['jpn', 'kor'];
    const LANG_STRING = LANGUAGES.join('+');
    const OCR_TIMEOUT_MS = 300000;  // 5m timeout (massive webtoon slices take time)
    const MAX_RETRIES = 1;          // Retry once on worker crash

    /** Queue to serialise OCR calls (one image at a time per worker). */
    const queue = [];
    let processing = false;

    /** Singleton worker reference (created lazily). */
    let workerInstance = null;
    let workerReady = false;
    let workerInitPromise = null;

    // ── Worker Lifecycle ────────────────────────────────────────────

    /**
     * Lazily create and initialise the Tesseract worker.
     * Returns the same promise if initialisation is already in progress.
     * @returns {Promise<object>} The Tesseract worker.
     */
    function getWorker() {
        if (workerReady && workerInstance) return Promise.resolve(workerInstance);
        if (workerInitPromise) return workerInitPromise;

        workerInitPromise = _initWorker();
        return workerInitPromise;
    }

    async function _initWorker() {
        const startTime = performance.now();
        console.log('[Mangarite OCR] ⏳ Initialising Tesseract worker…');

        try {
            // Tesseract is injected globally via tesseract.min.js before this script
            const { createWorker } = Tesseract;

            workerInstance = await createWorker(LANG_STRING, 1, {
                workerPath: chrome.runtime.getURL('lib/worker.min.js'),
                workerBlobURL: true,
                logger: (m) => {
                    if (m.status === 'recognizing text') {
                        // Only log progress at 25% intervals to reduce noise
                        const pct = Math.round(m.progress * 100);
                        if (pct % 25 === 0) {
                            console.log(`[Mangarite OCR] Recognition progress: ${pct}%`);
                        }
                    } else if (m.status.includes('download') || m.status.includes('load')) {
                        // Show download/load progress so user knows it's working
                        const pct = Math.round((m.progress || 0) * 100);
                        console.log(`[Mangarite OCR] ⚙️ ${m.status}: ${pct}%`);
                    }
                },
            });

            // Optimise for manga: sparse blocks scattered around
            await workerInstance.setParameters({
                tessedit_pageseg_mode: '12',      // Sparse text with OSD (better for scattered speech bubbles)
                preserve_interword_spaces: '1',
            });

            workerReady = true;
            const elapsed = (performance.now() - startTime).toFixed(0);
            console.log(`[Mangarite OCR] ✅ Worker ready (${elapsed}ms). Languages: ${LANG_STRING}`);

            return workerInstance;
        } catch (err) {
            workerInitPromise = null;
            console.error('[Mangarite OCR] ❌ Worker init failed:', err);
            throw err;
        }
    }

    /**
     * Terminate the worker and reset state.
     */
    async function destroyWorker() {
        try {
            if (workerInstance) {
                await workerInstance.terminate().catch(() => { });
                console.log('[Mangarite OCR] 🧹 Worker terminated.');
            }
        } catch {
            // Worker may already be dead — that's fine
        } finally {
            workerInstance = null;
            workerReady = false;
            workerInitPromise = null;
            queue.length = 0;
            processing = false;
        }
    }

    // ── Core OCR Function ──────────────────────────────────────────

    /**
     * Run OCR on an image element and return detected text with bounding boxes.
     *
     * @param {HTMLImageElement} imageElement — Must be loaded and same-origin or CORS-enabled.
     * @returns {Promise<Array<{ text: string, bbox: { x: number, y: number, width: number, height: number } }>>}
     */
    function runOCR(imageElement) {
        return new Promise((resolve, reject) => {
            queue.push({ imageElement, resolve, reject });
            processQueue();
        });
    }

    /**
     * Process queued OCR jobs one at a time.
     */
    async function processQueue() {
        if (processing || queue.length === 0) return;
        processing = true;

        while (queue.length > 0) {
            const { imageElement, resolve, reject } = queue.shift();
            try {
                const result = await _recognise(imageElement);
                resolve(result);
            } catch (err) {
                reject(err);
            }
        }

        processing = false;
    }

    /**
     * Internal: run recognition on a single image.
     * @param {HTMLImageElement} img
     * @returns {Promise<Array<{ text: string, bbox: { x: number, y: number, width: number, height: number } }>>}
     */
    async function _recognise(img, retryCount = 0) {
        const src = img.src || img.currentSrc || '[inline]';
        const startTime = performance.now();

        console.log(`[Mangarite OCR] 🔍 Running OCR on: ${src.slice(0, 120)}`);

        let worker;
        try {
            worker = await getWorker();
        } catch (err) {
            console.error('[Mangarite OCR] ❌ Worker unavailable:', err);
            return [];
        }

        try {
            // Race recognition against a timeout
            const recognitionPromise = worker.recognize(img, {}, { text: true, blocks: true });
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('OCR timeout')), OCR_TIMEOUT_MS)
            );

            const { data } = await Promise.race([recognitionPromise, timeoutPromise]);

            const elapsed = (performance.now() - startTime).toFixed(0);
            const results = extractTextRegions(data);

            console.log(
                `[Mangarite OCR] 📝 Done (${elapsed}ms) — ${results.length} region(s).`,
                { src: src.slice(0, 80) }
            );

            return results;
        } catch (err) {
            const elapsed = (performance.now() - startTime).toFixed(0);
            console.error(`[Mangarite OCR] ❌ Failed (${elapsed}ms): ${src.slice(0, 80)}`, err?.message);

            // Retry once after recreating the worker (handles worker crash)
            if (retryCount < MAX_RETRIES) {
                console.log('[Mangarite OCR] 🔄 Restarting worker and retrying…');
                await destroyWorker();
                return _recognise(img, retryCount + 1);
            }

            return [];
        }
    }

    // ── Result Parsing ──────────────────────────────────────────────

    /**
     * Extract text + bounding boxes from Tesseract's blocks output.
     * Operates at the word level for granular bounding boxes.
     *
     * @param {object} data — Tesseract recognition data.
     * @returns {Array<{ text: string, bbox: { x: number, y: number, width: number, height: number } }>}
     */
    function extractTextRegions(data) {
        const rawLines = [];

        // 1. Gather all confident lines
        if (data.blocks && Array.isArray(data.blocks)) {
            for (const block of data.blocks) {
                if (!block.paragraphs) continue;
                for (const paragraph of block.paragraphs) {
                    if (!paragraph.lines) continue;
                    for (const line of paragraph.lines) {
                        // Skip highly uncertain text (hallucinatory artifacts in artwork/speedlines)
                        if (line.confidence < 40) continue;

                        const words = line.words || [];
                        const lineText = words
                            .filter(w => w.confidence >= 30) // Filter out noise words
                            .map((w) => w.text)
                            .join('')
                            .trim();

                        if (!lineText) continue;

                        // Filter out empty/whitespace or tiny non-CJK artifacts
                        if (lineText.length < 2 && !/[\u3000-\u9FFF\uAC00-\uD7AF]/.test(lineText)) {
                            continue;
                        }

                        const bbox = line.bbox || line.bounding_box;
                        if (!bbox) continue;

                        rawLines.push({
                            text: lineText,
                            bbox: normaliseBBox(bbox),
                        });
                    }
                }
            }
        }

        // 2. Spatial Clustering: Group nearby lines into "bubbles" (paragraphs)
        // Sort lines from top to bottom
        rawLines.sort((a, b) => a.bbox.y - b.bbox.y);

        const clusters = [];

        for (const line of rawLines) {
            let addedToCluster = false;
            const lBbox = line.bbox;

            for (const cluster of clusters) {
                const cBbox = cluster.bbox;

                // Horizontal Text Stacked Vertically (Korean standard):
                // - Lines overlap on the X-axis
                // - Small vertical gap between cluster bottom and new line top
                const overlapX = Math.max(0, Math.min(cBbox.x + cBbox.width, lBbox.x + lBbox.width) - Math.max(cBbox.x, lBbox.x));
                const minWidth = Math.min(cBbox.width, lBbox.width);
                const isHorizontallyAligned = overlapX > (minWidth * 0.15) ||
                    (lBbox.x >= cBbox.x && lBbox.x + lBbox.width <= cBbox.x + cBbox.width);

                const verticalDist = lBbox.y - (cBbox.y + cBbox.height);
                const maxVerticalDist = lBbox.height * 1.5; // Tighter vertical grouping to avoid merging separate bubbles

                // Vertical Text Stacked Horizontally (Japanese standard, RTL):
                // - Lines overlap on the Y-axis
                // - Small horizontal gap
                const overlapY = Math.max(0, Math.min(cBbox.y + cBbox.height, lBbox.y + lBbox.height) - Math.max(cBbox.y, lBbox.y));
                const minHeight = Math.min(cBbox.height, lBbox.height);
                const isVerticallyAligned = overlapY > (minHeight * 0.25);

                const horizontalDist = Math.max(0, Math.max(cBbox.x, lBbox.x) - Math.min(cBbox.x + cBbox.width, lBbox.x + lBbox.width));
                const maxHorizontalDist = lBbox.width * 2.0;

                // If within proximity constraints, merge it into the cluster
                if ((isHorizontallyAligned && verticalDist >= -(lBbox.height * 0.5) && verticalDist <= maxVerticalDist) ||
                    (isVerticallyAligned && horizontalDist <= maxHorizontalDist)) {

                    cluster.lines.push(line);

                    // Expand cluster bounding box
                    const newX = Math.min(cBbox.x, lBbox.x);
                    const newY = Math.min(cBbox.y, lBbox.y);
                    const newMaxX = Math.max(cBbox.x + cBbox.width, lBbox.x + lBbox.width);
                    const newMaxY = Math.max(cBbox.y + cBbox.height, lBbox.y + lBbox.height);

                    cluster.bbox = {
                        x: newX,
                        y: newY,
                        width: newMaxX - newX,
                        height: newMaxY - newY
                    };

                    addedToCluster = true;
                    break;
                }
            }

            // If it doesn't fit any existing cluster, create a new one
            if (!addedToCluster) {
                clusters.push({
                    lines: [line],
                    bbox: { ...lBbox }
                });
            }
        }

        // 3. Format output
        const results = clusters.map(c => ({
            text: c.lines.map(l => l.text).join(' '),
            bbox: c.bbox
        }));

        // Fallback: if absolutely nothing is found but there's raw text
        if (results.length === 0 && data.text && data.text.trim()) {
            results.push({
                text: data.text.trim(),
                bbox: { x: 0, y: 0, width: 0, height: 0 },
            });
        }

        return results;
    }

    /**
     * Normalise Tesseract's bounding box format to { x, y, width, height }.
     * Tesseract may use { x0, y0, x1, y1 } internally.
     *
     * @param {object} raw — Raw bbox from Tesseract.
     * @returns {{ x: number, y: number, width: number, height: number }}
     */
    function normaliseBBox(raw) {
        // Handle { x0, y0, x1, y1 } format
        if ('x0' in raw && 'x1' in raw) {
            return {
                x: raw.x0,
                y: raw.y0,
                width: raw.x1 - raw.x0,
                height: raw.y1 - raw.y0,
            };
        }

        // Handle { left, top, width, height } format
        if ('left' in raw) {
            return {
                x: raw.left,
                y: raw.top,
                width: raw.width,
                height: raw.height,
            };
        }

        // Already in { x, y, width, height } format
        return {
            x: raw.x || 0,
            y: raw.y || 0,
            width: raw.width || 0,
            height: raw.height || 0,
        };
    }

    // ── Deactivation Hook ──────────────────────────────────────────

    window.addEventListener('mangarite:deactivate', () => {
        destroyWorker();
    }, { once: true });

    // ── Public API ──────────────────────────────────────────────────

    window.__mangariteOCR = {
        runOCR,
        destroyWorker,
    };

    console.log('[Mangarite OCR] ✅ OCR module loaded.');
})();
