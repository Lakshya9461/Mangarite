/**
 * Translation Module — Translates OCR text blocks to English.
 *
 * Exports (via window.__mangariteTranslate):
 *   translateTextBlocks(blocks) → Promise<{ text, translated, bbox }[]>
 *   setTranslateAPI(fn)         → Override the placeholder API
 *
 * Uses a placeholder translateAPI(text) function.
 * Implements batching to minimise API requests.
 */

(() => {
    'use strict';

    // Guard against duplicate injection
    if (window.__mangariteTranslate) {
        console.log('[Mangarite Translate] Already loaded — skipping.');
        return;
    }

    // ── Constants ───────────────────────────────────────────────────

    /**
     * Maximum number of text blocks to batch into a single API call.
     * Balances latency vs request count.
     */
    const BATCH_SIZE = 10;

    /**
     * Separator used to join blocks for batch translation.
     * Must be resilient to machine translation butchering it.
     */
    const BATCH_SEPARATOR = ' ||| ';

    /**
     * Delay (ms) between batch requests to avoid rate-limiting.
     */
    const BATCH_DELAY_MS = 100;

    // ── Translate Function Reference ────────────────────────────────

    /**
     * Mutable reference to the translation function.
     * Allows runtime replacement via setTranslateAPI().
     */
    const api = {
        translate: defaultTranslateAPI,
    };

    // ── Placeholder Translation API ─────────────────────────────────

    /**
     * Default placeholder async function for translation.
     *
     * Replace at runtime via:
     *   window.__mangariteTranslate.setTranslateAPI(yourFunction)
     *
     * @param {string} text — Source text (Japanese/Korean).
     * @param {object} options
     * @param {string} options.from — Source language code.
     * @param {string} options.to — Target language code.
     * @returns {Promise<string>} — Translated text.
     */
    async function defaultTranslateAPI(text, { from = 'auto', to = 'en' } = {}) {
        try {
            console.log(`[Mangarite Translate] 🔤 Google Translate API (${from}→${to}):`, text.slice(0, 40));

            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(text)}`;
            const res = await fetch(url);

            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }

            const data = await res.json();

            // Google Translate returns: [ [["Translated", "Original", null...], ...], ... ]
            let translatedText = '';
            if (data && data[0]) {
                for (const fragment of data[0]) {
                    if (fragment[0]) translatedText += fragment[0];
                }
            }

            return translatedText || text;
        } catch (err) {
            console.error('[Mangarite Translate] ❌ API call failed:', err);
            // Fallback to returning original text if the API completely dies
            return text;
        }
    }

    // ── Core Translation Function ───────────────────────────────────

    /**
     * Translate an array of OCR text blocks to English.
     * Preserves original order and bounding boxes.
     * Batches requests to minimise API calls.
     *
     * @param {Array<{ text: string, bbox: object }>} blocks
     * @returns {Promise<Array<{ text: string, translated: string, bbox: object }>>}
     */
    async function translateTextBlocks(blocks) {
        if (!blocks || blocks.length === 0) return [];

        const startTime = performance.now();

        // Fetch user setting
        const settings = await new Promise(resolve =>
            chrome.storage.sync.get({ mangariteTargetLang: 'en' }, resolve)
        );
        const targetLang = settings.mangariteTargetLang;

        console.log(`[Mangarite Translate] ⏳ Translating ${blocks.length} block(s) into [${targetLang}]…`);

        // Filter out empty/whitespace-only blocks, track indices
        const validEntries = [];
        blocks.forEach((block, idx) => {
            if (block.text && block.text.trim().length > 0) {
                validEntries.push({ block, idx });
            }
        });

        if (validEntries.length === 0) {
            console.log('[Mangarite Translate] No valid text blocks to translate.');
            return blocks.map((b) => ({ text: b.text, translated: '', bbox: b.bbox }));
        }

        // Split valid blocks into batches
        const batches = createBatches(validEntries, BATCH_SIZE);
        console.log(
            `[Mangarite Translate] 📦 ${batches.length} batch(es) (max ${BATCH_SIZE}/batch, ${validEntries.length} blocks total).`
        );

        // Build results array (same length & order as input)
        const results = blocks.map((b) => ({
            text: b.text,
            translated: '',
            bbox: b.bbox,
        }));

        // Process batches sequentially
        for (let i = 0; i < batches.length; i++) {
            const batch = batches[i];
            const translations = await translateBatch(batch, i + 1, batches.length, targetLang);

            // Map translations back to original indices
            batch.forEach((entry, batchIdx) => {
                results[entry.idx].translated = translations[batchIdx] || '';
            });

            // Rate-limit delay between batches
            if (i < batches.length - 1) {
                await new Promise((r) => setTimeout(r, BATCH_DELAY_MS));
            }
        }

        const elapsed = (performance.now() - startTime).toFixed(0);
        console.log(
            `[Mangarite Translate] ✅ Done (${elapsed}ms) — ${validEntries.length}/${blocks.length} block(s) translated.`,
            results
        );

        return results;
    }

    // ── Batching Helpers ────────────────────────────────────────────

    /**
     * Split an array into fixed-size batches.
     * @template T
     * @param {T[]} items
     * @param {number} size
     * @returns {T[][]}
     */
    function createBatches(items, size) {
        const batches = [];
        for (let i = 0; i < items.length; i += size) {
            batches.push(items.slice(i, i + size));
        }
        return batches;
    }

    /**
     * Translate a batch by joining texts with a separator, making one API call,
     * and splitting the result. Falls back to individual calls on mismatch.
     *
     * @param {Array<{ block: { text: string }, idx: number }>} batch
     * @param {number} batchNum
     * @param {number} totalBatches
     * @param {string} targetLang
     * @returns {Promise<string[]>}
     */
    async function translateBatch(batch, batchNum, totalBatches, targetLang) {
        const texts = batch.map((e) => e.block.text);

        // Single block — no separator logic needed
        if (texts.length === 1) {
            const translated = await api.translate(texts[0], { to: targetLang });
            return [translated];
        }

        const joinedText = texts.join(BATCH_SEPARATOR);

        console.log(
            `[Mangarite Translate] 📤 Batch ${batchNum}/${totalBatches}: ${texts.length} blocks, ${joinedText.length} chars`
        );

        try {
            const joinedTranslation = await api.translate(joinedText, { to: targetLang });
            const parts = joinedTranslation.split(BATCH_SEPARATOR);

            // If separator wasn't preserved, fall back
            if (parts.length !== texts.length) {
                console.warn(
                    `[Mangarite Translate] ⚠️ Batch ${batchNum}: expected ${texts.length} parts, got ${parts.length}. Falling back.`
                );
                return translateIndividually(texts, targetLang);
            }

            return parts.map((p) => p.trim());
        } catch (err) {
            console.error(`[Mangarite Translate] ❌ Batch ${batchNum} failed:`, err);
            return translateIndividually(texts, targetLang);
        }
    }

    /**
     * Fallback: translate each text string individually.
     * @param {string[]} texts
     * @param {string} targetLang
     * @returns {Promise<string[]>}
     */
    async function translateIndividually(texts, targetLang) {
        const results = [];
        for (const text of texts) {
            try {
                results.push(await api.translate(text, { to: targetLang }));
            } catch (err) {
                console.error('[Mangarite Translate] Individual call failed:', err);
                results.push('');
            }
        }
        return results;
    }

    // ── Deactivation Hook ──────────────────────────────────────────

    window.addEventListener('mangarite:deactivate', () => {
        console.log('[Mangarite Translate] 🧹 Module deactivated.');
    }, { once: true });

    // ── Public API ──────────────────────────────────────────────────

    window.__mangariteTranslate = {
        translateTextBlocks,

        /**
         * Replace the placeholder translate function at runtime.
         *
         * @param {(text: string, opts?: { from?: string, to?: string }) => Promise<string>} fn
         *
         * Usage:
         *   window.__mangariteTranslate.setTranslateAPI(async (text, opts) => {
         *     const res = await fetch('…', { … });
         *     return (await res.json()).translated;
         *   });
         */
        setTranslateAPI(fn) {
            if (typeof fn !== 'function') {
                console.error('[Mangarite Translate] setTranslateAPI requires a function.');
                return;
            }
            api.translate = fn;
            console.log('[Mangarite Translate] ✅ Custom translation API registered.');
        },
    };

    console.log('[Mangarite Translate] ✅ Translation module loaded (placeholder API).');
})();
