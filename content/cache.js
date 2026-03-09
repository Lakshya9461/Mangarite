/**
 * Cache Module — In-memory cache for OCR and translation results.
 *
 * Avoids re-processing panels when toggling visibility or re-scanning.
 * Keyed by image src for cross-element deduplication.
 *
 * Exports (via window.__mangariteCache):
 *   getOCR(src)                   → cached OCR results or null
 *   setOCR(src, results)          → store OCR results
 *   getTranslation(src)           → cached translated results or null
 *   setTranslation(src, results)  → store translated results
 *   has(src)                      → true if full pipeline results are cached
 *   clear()                       → flush all caches
 *   stats()                       → { ocrHits, ocrMisses, transHits, transMisses }
 */

(() => {
    'use strict';

    if (window.__mangariteCache) {
        console.log('[Mangarite Cache] Already loaded — skipping.');
        return;
    }

    // ── Constants ───────────────────────────────────────────────────

    /** Max entries per cache map. Prevents unbounded memory growth. */
    const MAX_ENTRIES = 200;

    // ── Storage ─────────────────────────────────────────────────────

    /** Map<string (src), Array<{ text, bbox }>> */
    const ocrCache = new Map();

    /** Map<string (src), Array<{ text, translated, bbox }>> */
    const translationCache = new Map();

    // ── Metrics ─────────────────────────────────────────────────────

    let ocrHits = 0;
    let ocrMisses = 0;
    let transHits = 0;
    let transMisses = 0;

    // ── API ─────────────────────────────────────────────────────────

    function getOCR(src) {
        if (ocrCache.has(src)) {
            ocrHits++;
            console.log(`[Mangarite Cache] OCR HIT: ${src.slice(0, 70)}`);
            return ocrCache.get(src);
        }
        ocrMisses++;
        return null;
    }

    function setOCR(src, results) {
        evictIfFull(ocrCache);
        ocrCache.set(src, results);
    }

    function getTranslation(src) {
        if (translationCache.has(src)) {
            transHits++;
            return translationCache.get(src);
        }
        transMisses++;
        return null;
    }

    function setTranslation(src, results) {
        evictIfFull(translationCache);
        translationCache.set(src, results);
    }

    function has(src) {
        return translationCache.has(src);
    }

    function clear() {
        const ocrSize = ocrCache.size;
        const transSize = translationCache.size;
        ocrCache.clear();
        translationCache.clear();
        ocrHits = ocrMisses = transHits = transMisses = 0;
        console.log(`[Mangarite Cache] 🧹 Cleared ${ocrSize} OCR + ${transSize} translation entries.`);
    }

    function stats() {
        return {
            ocrEntries: ocrCache.size,
            translationEntries: translationCache.size,
            ocrHits,
            ocrMisses,
            transHits,
            transMisses,
        };
    }

    // ── Deactivation ────────────────────────────────────────────────

    window.addEventListener('mangarite:deactivate', () => {
        clear();
        window.__mangariteCache = null;
    }, { once: true });

    // ── Helpers ─────────────────────────────────────────────────────

    /** Evict oldest entry if map exceeds MAX_ENTRIES. */
    function evictIfFull(map) {
        if (map.size >= MAX_ENTRIES) {
            const oldestKey = map.keys().next().value;
            map.delete(oldestKey);
        }
    }

    // ── Public API ──────────────────────────────────────────────────

    window.__mangariteCache = {
        getOCR,
        setOCR,
        getTranslation,
        setTranslation,
        has,
        clear,
        stats,
    };

    console.log('[Mangarite Cache] ✅ Cache module loaded.');
})();
