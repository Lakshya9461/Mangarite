# Mangarite — Progress Log

> Manga Overlay Translator · Chrome Extension (Manifest V3)

---

## Phase 1 — Scaffolding & Core Structure
**Date:** 2026-03-02

### What was done
- Created the full extension skeleton with a clean modular folder structure.
- **Manifest V3** config with permissions: `activeTab`, `scripting`, `storage`.
- No `content_scripts` declared in manifest — scripts are injected **on-demand** via the background service worker.

### Files created

| File | Purpose |
|------|---------|
| `manifest.json` | Extension config — MV3, permissions, icons, popup, service worker |
| `background/background.js` | Service worker — toggle state persistence, on-demand script injection via `chrome.scripting` |
| `content/content.js` | Content script — activation logging, deactivation listener |
| `content/overlay.js` | Overlay layer — creates/removes `#mangarite-overlay-root` in DOM |
| `content/styles.css` | Injected styles — full-viewport overlay container, pre-styled translation bubble class |
| `popup/popup.html` | Popup UI — header with kanji logo, toggle switch, status indicator |
| `popup/popup.css` | Dark theme, pink-to-purple gradient accents, custom toggle, glassmorphism |
| `popup/popup.js` | Toggle logic — optimistic UI, state persistence via background messages |
| `icons/icon16.png` | Placeholder icon (16×16) |
| `icons/icon48.png` | Placeholder icon (48×48) |
| `icons/icon128.png` | Placeholder icon (128×128) |
| `icons/generate_icons.ps1` | Helper script used to generate placeholder PNGs |

### Architecture decisions
- **On-demand injection** instead of `content_scripts` in manifest — scripts only run when the user enables translation, keeping the extension lightweight.
- **Custom event bridge** (`mangarite:deactivate`) between `content.js` and `overlay.js` for clean teardown without tight coupling.
- **Optimistic UI** in popup — toggle updates instantly, reverts on failure.

---

## Phase 2 — Panel Detection
**Date:** 2026-03-02

### What was done
- Rewrote `content/content.js` with a full manga panel detection system.
- Created `scanForPanels()` function that runs on activation and on DOM changes.
- Added `MutationObserver` to catch lazy-loaded images.

### Detection pipeline (filter chain)

| Gate | Check | Rationale |
|------|-------|-----------|
| Size | Rendered height > 300px | Skip thumbnails, avatars |
| Natural dims | naturalWidth & naturalHeight > 80px | Catch tiny icons stretched by CSS |
| Aspect ratio | 0.3 – 3.0 | Filter sidebar strips & ultra-wide banners |
| Icon heuristic | src/alt/class/id screened for 16 keywords | Exclude UI chrome (icons, logos, spinners, ads) |
| Parent element | Not inside `<button>`, `<nav>`, `<header>`, `<footer>` | Structural exclusion |
| Visibility | display, visibility, opacity, bounding rect | Ignore hidden elements |

### Lazy-load handling
- `MutationObserver` on `document.body` watching:
  - `childList` + `subtree` — new `<img>` nodes added
  - `attributes` — `src`, `data-src`, `srcset` changes
- Debounced via `requestAnimationFrame` to batch rapid DOM updates.

### Per-panel output
- Console log with: `src`, `naturalWidth`, `naturalHeight`, rendered size, aspect ratio.
- Custom event `mangarite:panelDetected` dispatched per panel for `overlay.js` consumption.

### Deactivation cleanup
- Observer disconnected, detected panels set cleared, state flag reset.

### Files modified

| File | Change |
|------|--------|
| `content/content.js` | Full rewrite — added `scanForPanels()`, `evaluateImage()`, `looksLikeIcon()`, `isVisible()`, `MutationObserver` lifecycle |

---

## Phase 3 — Tesseract.js OCR Integration
**Date:** 2026-03-02

### What was done
- Installed **Tesseract.js v7.0.0** via npm.
- Bundled `tesseract.min.js` and `worker.min.js` into `lib/` (WASM core + language data load from CDN to keep the extension small).
- Created `content/ocr.js` — dedicated OCR module exposing `runOCR(imageElement)`.
- Wired panel detection → OCR → overlay event pipeline.

### OCR module architecture (`content/ocr.js`)

| Feature | Detail |
|---------|--------|
| Languages | `jpn+kor` (Japanese + Korean) |
| Worker | Singleton, lazy-initialised on first `runOCR` call |
| Processing | Serial queue — one image at a time to avoid worker contention |
| Output format | `[{ text: string, bbox: { x, y, width, height } }]` |
| Bounding boxes | Line-level aggregation from Tesseract `blocks` output, normalised from `{ x0, y0, x1, y1 }` |
| Scheduling | `requestIdleCallback` in content.js to avoid main-thread blocking |
| Teardown | Worker auto-terminates on `mangarite:deactivate` event |
| Progress logging | 25% interval progress updates during recognition |

### Injection order (background.js)

```
1. styles.css        → overlay visuals
2. tesseract.min.js  → Tesseract global
3. content.js        → panel detection (uses DOM)
4. ocr.js            → OCR engine (uses Tesseract global)
5. overlay.js        → visual overlay (uses OCR results)
```

### Event flow

```
Panel detected → mangarite:panelDetected → scheduleOCR()
    → __mangariteOCR.runOCR(img) → Tesseract worker
    → mangarite:ocrComplete { img, results }
    → overlay.js (future: render bubbles)
```

### Manifest changes
- Added `host_permissions` for `cdn.jsdelivr.net` and `tessdata.projectnaptha.com` (CDN access for WASM core + language data).
- Added `web_accessible_resources` for `lib/worker.min.js` and `lib/tesseract.min.js`.
- Version bumped to `1.1.0`.

### Files created

| File | Purpose |
|------|---------|
| `content/ocr.js` | OCR module — `runOCR()`, worker lifecycle, result parsing, bbox normalisation |
| `lib/tesseract.min.js` | Bundled Tesseract.js v7 UMD build |
| `lib/worker.min.js` | Bundled Tesseract web worker script |
| `package.json` | npm project config |

### Files modified

| File | Change |
|------|--------|
| `manifest.json` | Added `host_permissions`, `web_accessible_resources`, version bump |
| `background/background.js` | Updated injection order: styles → tesseract → content → ocr → overlay |
| `content/content.js` | Added `scheduleOCR()`, `ocrQueued` set, `mangarite:ocrComplete` event dispatch |

---

## Phase 4 — Translation Pipeline
**Date:** 2026-03-02

### What was done
- Created `content/translate.js` — translation module with batching.
- Wired OCR → Translation → Overlay event pipeline in `content.js`.
- Added `translate.js` to the injection order in `background.js`.

### Translation module architecture (`content/translate.js`)

| Feature | Detail |
|---------|--------|
| Entry point | `translateTextBlocks(blocks)` |
| Input | `[{ text, bbox }]` (from OCR) |
| Output | `[{ text, translated, bbox }]` |
| API function | `translateAPI(text, { from, to })` — placeholder stub |
| Runtime swap | `setTranslateAPI(fn)` — replace stub without reloading |
| Batch size | 10 blocks per API call |
| Batch strategy | Join texts with `⟦⟧` separator → single API call → split result |
| Fallback | If separator not preserved, falls back to individual calls |
| Rate limiting | 100ms delay between batch requests |
| Order preservation | Index tracking through batch pipeline |

### Batching strategy

```
Blocks: [A, B, C, …, K]  (11 blocks)
  → Batch 1: [A–J]  (10 blocks joined with ⟦⟧)
  → Batch 2: [K]     (1 block, no join needed)
  → 100ms delay between batches
  → Results mapped back to original indices
```

### Updated pipeline flow

```
Panel detected (content.js)
  → scheduleOCR(img) via requestIdleCallback
    → waitForModule('__mangariteOCR')
    → Step 1: __mangariteOCR.runOCR(img)
      → [{ text, bbox }]
    → waitForModule('__mangariteTranslate')
    → Step 2: __mangariteTranslate.translateTextBlocks(ocrResults)
      → [{ text, translated, bbox }]
    → Step 3: dispatch mangarite:ocrComplete
      → overlay.js (ready to render)
```

### Updated injection order (background.js)

```
1. styles.css       → overlay visuals
2. tesseract.min.js → Tesseract global
3. content.js       → panel detection
4. ocr.js           → OCR engine
5. translate.js     → translation pipeline  ← NEW
6. overlay.js       → visual overlay
```

### Module wait pattern
- Added generic `waitForModule(name, label, retries, delay)` in content.js.
- Retries 3 times with 300ms delay before giving up.
- Graceful fallback if translation module unavailable (passes OCR results through with empty `translated` field).

### Files created

| File | Purpose |
|------|---------|
| `content/translate.js` | Translation module — batching, `translateAPI` stub, `setTranslateAPI()`, fallback logic |

### Files modified

| File | Change |
|------|--------|
| `background/background.js` | Added `translate.js` to injection chain (position 5 of 6) |
| `content/content.js` | Replaced `scheduleOCR` with 3-step pipeline (OCR → Translate → Dispatch), added `waitForModule()` |

---

## Phase 5 — Overlay Rendering
**Date:** 2026-03-02

### What was done
- Rewrote `content/overlay.js` with full canvas-based translation rendering.
- Rewrote `content/styles.css` with canvas-specific styles, animations, and debug mode.
- Overlay auto-renders when `mangarite:ocrComplete` events fire (no extra wiring needed).

### Overlay architecture (`content/overlay.js`)

| Feature | Detail |
|---------|--------|
| Overlay type | Per-image `<canvas>` element, absolutely positioned |
| DPR awareness | Canvas pixel size = display size × `devicePixelRatio` for crisp rendering |
| BBox scaling | Natural image coords → display coords via `scaleX = displayW / naturalW` |
| Background | Semi-transparent white (`rgba(255,255,255,0.88)`) rounded rectangle |
| Text color | `#1a1a1a` on white background |
| Font sizing | Binary search between 8px–28px to find largest size that fits the box |
| Text wrapping | CJK: character-by-character split. Latin: word-by-word split |
| Text alignment | Centered horizontally and vertically within each bbox |
| Padding | 8% of box minimum dimension as inner padding |
| Resize handling | Debounced at 150ms, repositions all canvases and re-renders |
| Auto-render | Listens for `mangarite:ocrComplete` events directly |

### Functions

| Function | Purpose |
|----------|---------|
| `createOverlay(imageElement)` | Creates/reuses a canvas overlay positioned over the image |
| `renderTranslations(canvas, translatedBlocks, imageElement)` | Draws all translations onto the canvas |
| `syncCanvasPosition(canvas, img)` | Syncs canvas size/position to match image display rect |
| `fitFontSize(ctx, text, maxW, maxH)` | Binary search for optimal font size |
| `wrapText(ctx, text, maxW)` | Wraps text into lines (CJK or Latin mode) |
| `drawWrappedText(ctx, text, x, y, maxW, maxH, fontSize)` | Renders centered, wrapped text |
| `roundRect(ctx, x, y, w, h, r)` | Draws a rounded rectangle path |

### Rendering pipeline

```
mangarite:ocrComplete event { img, results }
  → createOverlay(img)
    → create <canvas>, syncCanvasPosition, insert after <img>
  → renderTranslations(canvas, results, img)
    → for each block:
      → scale bbox (natural → display coords)
      → draw rounded white rect (semi-transparent)
      → fitFontSize (binary search 8–28px)
      → wrapText (CJK character / Latin word split)
      → drawWrappedText (centered H+V)
```

### Resize behaviour

```
window resize event
  → debounce 150ms
  → for each overlayMap entry:
    → syncCanvasPosition (update size/position)
    → renderTranslations (re-draw at new scale)
```

### Files modified

| File | Change |
|------|--------|
| `content/overlay.js` | Full rewrite — canvas rendering, bbox scaling, font fitting, text wrapping, resize handler |
| `content/styles.css` | Full rewrite — canvas fade-in animation, loading spinner class, debug outline mode |

---

## Phase 6 — Full Pipeline Integration
**Date:** 2026-03-02

### What was done
- Complete rewrite of `content/content.js` — replaced ad-hoc `requestIdleCallback` scheduling with a proper sequential queue processor.
- Two-tier idempotency system.
- Structured progress logging ("Processing panel X of Y").
- Lazy-loaded panels auto-enqueue and process.

### Sequential queue architecture

```
User clicks "Translate Page"
  → background.js injects 6 scripts
  → content.js activates:
      1. scanForPanels() → evaluateImage() filter chain
      2. Qualifying panels → enqueue(img)
      3. drainQueue() starts (runs once at a time)
         ├── waitForModule('OCR')
         ├── waitForModule('Translate')
         ├── waitForModule('Overlay')
         └── while (queue not empty):
              ├── processSinglePanel(img)
              │   ├── Step 1/3: OCR    → runOCR(img)
              │   ├── Step 2/3: Translate → translateTextBlocks(ocrResults)
              │   └── Step 3/3: Render  → dispatch mangarite:ocrComplete
              └── processedPanels.add(img)
      4. MutationObserver triggers rescan + drainQueue for new images
```

### Idempotency (two-tier)

| Set | Purpose | Prevents |
|-----|---------|----------|
| `detectedPanels` | Tracks images that passed the filter chain | Re-detection |
| `processedPanels` | Tracks images that completed the full pipeline | Re-processing |

An image must be absent from **both** sets to enter the queue. Even if `drainQueue()` is called multiple times (e.g. by MutationObserver), a processed panel is never touched again.

### Progress logging format

```
[Mangarite] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[Mangarite] 🚀 Starting pipeline: 5 panel(s) to process.
[Mangarite] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[Mangarite] ┌─ Processing panel 1 of 5 ─────────────────
[Mangarite] │  src: https://cdn.example.com/page-01.jpg
[Mangarite] │  Step 1/3: Running OCR…
[Mangarite] │  OCR found 4 text region(s).
[Mangarite] │  Step 2/3: Translating…
[Mangarite] │  Translated 4/4 block(s).
[Mangarite] │  Step 3/3: Rendering overlay…
[Mangarite] │  Rendered in 1240ms.
[Mangarite] └─ ✅ Panel 1 complete.
…
[Mangarite] 🏁 Pipeline finished: 5 panel(s) processed.
```

### Memory management
- One panel at a time — `while` loop with `await` ensures no parallel OCR workers.
- MutationObserver batches rescans via `requestAnimationFrame`.
- Module readiness is checked once and cached in `modulesReady` flag (5 retries, 300ms each).

### Files modified

| File | Change |
|------|--------|
| `content/content.js` | Full rewrite — sequential queue, `enqueue()`, `drainQueue()`, `processSinglePanel()`, two-tier idempotency, structured logging |

---

## Phase 7 — Optimizations
**Date:** 2026-03-02

### What was done
Five optimizations implemented across 8 files.

### 1. In-Memory Result Cache (`content/cache.js`)

| Feature | Detail |
|---------|--------|
| Module | `window.__mangariteCache` |
| OCR cache | `Map<src, [{ text, bbox }]>` |
| Translation cache | `Map<src, [{ text, translated, bbox }]>` |
| Hit metrics | `stats()` → `{ ocrHits, ocrMisses, transHits, transMisses }` |
| Integration | `processSinglePanel()` checks cache before OCR and before translation |
| Benefit | Re-toggling or re-scanning skips expensive OCR+translation entirely |
| Cleanup | Auto-clears on `mangarite:deactivate` |

Pipeline with cache:
```
processSinglePanel(img)
  → cache.has(src)?
    YES → cache.getTranslation(src) → dispatch → render (instant!)
    NO  → cache.getOCR(src)?
      YES → skip OCR, use cached OCR results
      NO  → run OCR → cache.setOCR(src, results)
    → translate → cache.setTranslation(src, results)
    → dispatch → render
```

### 2. Fade-In Animation

| Element | Animation |
|---------|-----------|
| Canvas overlay | `mangariteFadeIn` 0.35s ease-out with subtle `scale(0.98 → 1)` |
| Visibility toggle | Smooth `opacity` transition 0.25s on show/hide |
| Popup secondary toggle | `popupSlideIn` 0.2s slide-down when revealed |

### 3. Show/Hide Toggle

| Component | Change |
|-----------|--------|
| `popup.html` | Added "Show Overlays" toggle (hidden when inactive) |
| `popup.js` | Sends `toggleVisibility` message to background |
| `popup.css` | Secondary toggle styling with slide-in animation |
| `background.js` | `handleVisibility()` persists state + forwards to content |
| `content.js` | Listens for `toggleVisibility` message, dispatches `mangarite:toggleVisibility` event |
| `overlay.js` | Adds/removes `.mangarite-hidden` class (CSS opacity 0, no canvas destruction) |
| `styles.css` | `.mangarite-hidden` class with `opacity: 0 !important` |

Data flow:
```
Popup toggle → background.js (persist) → content.js (message)
  → mangarite:toggleVisibility event → overlay.js
  → add/remove .mangarite-hidden class on all canvases
```

### 4. Debounced MutationObserver

| Before | After |
|--------|-------|
| `requestAnimationFrame` (~16ms) | `setTimeout` with 250ms debounce |
| Could fire dozens of rescans on rapid DOM changes | Coalesces into a single rescan per burst |

### 5. Scroll Container Handling

| Feature | Detail |
|---------|--------|
| Detection | `getScrollableAncestors(el)` — walks up DOM tree checking `overflow-y`/`overflow-x` |
| Scroll listeners | Attached once per unique scrollable ancestor (`watchedScrollParents` Set) |
| Debounce | 80ms on scroll events |
| Action | `repositionAll()` — syncs canvas position + re-renders all overlays |
| Cleanup | All scroll listeners removed on deactivation |

### Injection order (updated — 7 scripts)

```
1. styles.css       → overlay visuals + animations
2. tesseract.min.js → Tesseract global
3. cache.js         → in-memory result cache     ← NEW
4. content.js       → panel detection + pipeline
5. ocr.js           → OCR engine
6. translate.js     → translation pipeline
7. overlay.js       → canvas renderer + scroll
```

### Version
Bumped to **1.2.0**.

### Files created

| File | Purpose |
|------|---------|
| `content/cache.js` | In-memory OCR + translation cache with hit/miss metrics |

### Files modified

| File | Change |
|------|--------|
| `content/content.js` | Cache integration, 250ms debounced MutationObserver, `toggleVisibility` handler |
| `content/overlay.js` | Show/hide toggle, scroll ancestor detection, scroll event listeners, `repositionAll()` |
| `content/styles.css` | `.mangarite-hidden` class, improved fade-in with scale, transition on visibility |
| `background/background.js` | Added `cache.js` injection, `handleVisibility()`, `overlaysVisible` state |
| `popup/popup.html` | Added "Show Overlays" secondary toggle section |
| `popup/popup.js` | Visibility toggle handler, state loading |
| `popup/popup.css` | Secondary toggle styling, slide-in animation |
| `manifest.json` | Version bump to 1.2.0 |

---

## Phase 8 — Production Hardening
**Date:** 2026-03-02

### What was done
Production-readied all modules with error handling, resource limits, and documentation.

### Error handling & resilience

| Module | Protection |
|--------|-----------|
| `ocr.js` | 60s timeout per image via `Promise.race`, auto-restarts crashed worker + retries once |
| `ocr.js` | `destroyWorker()` wrapped in try/catch/finally (handles already-dead workers) |
| `translate.js` | Batch fallback to individual calls on separator mismatch |
| `content.js` | Graceful fallback if translation module unavailable (passes OCR results through) |
| `overlay.js` | Missing canvases silently skipped during resize/scroll |

### Memory management

| Issue | Fix |
|-------|-----|
| Unbounded cache growth | `MAX_ENTRIES = 200` per cache map, oldest evicted |
| Stale globals after deactivate | All `window.__mangarite*` nulled on deactivation |
| Cache module itself | `window.__mangariteCache = null` in its own deactivation handler |
| Dangling scroll listeners | Tracked in `watchedScrollParents` Set, all removed on deactivate |
| Tesseract worker | `.terminate()` called with `.catch(() => {})` for already-dead workers |

### UI state management

| Concern | Solution |
|---------|----------|
| Popup opens while active | `getStatus` returns both `enabled` and `overlaysVisible` |
| Visibility persisted | Stored in `chrome.storage.local`, restored on popup re-open |
| Secondary toggle visibility | Only shown when translate toggle is ON |
| Re-activation | Visibility resets to "shown" when toggling translate back ON |

### Documentation
- Created `README.md` with full installation guide, folder structure, architecture diagram, API integration guide, configuration reference, and debugging tips.

### Files created

| File | Purpose |
|------|---------|
| `README.md` | Installation, architecture, configuration, debugging, API guide |

### Files modified

| File | Change |
|------|--------|
| `content/ocr.js` | 60s timeout, worker crash recovery with retry, safe `destroyWorker` |
| `content/cache.js` | `MAX_ENTRIES` (200) with eviction, null globals on deactivate |
| `content/content.js` | Null all module globals on deactivation |

---

## What's next (not yet implemented)
- [x] ~~OCR integration~~
- [x] ~~Translation API (placeholder)~~
- [x] ~~Overlay rendering~~
- [x] ~~Full pipeline integration~~
- [x] ~~Caching, animations, show/hide, debounce, scroll~~
- [x] ~~Production hardening~~
- [x] Settings page (target language, font size, etc.)
- [x] ~~Replace placeholder icons with proper artwork~~
- [x] Plug in a real translation API (DeepL / Google / OpenAI)
- [x] Loading spinner during OCR/translation
- [ ] Keyboard shortcut to toggle overlays
