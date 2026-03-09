# Mangarite — Manga Overlay Translator

A Chrome Extension (Manifest V3) that detects manga panels on any webpage, runs OCR to extract Japanese/Korean text, translates it to English, and renders the translation directly over the original text.

<img src="icons/icon128.png" alt="Mangarite icon" width="64" />

---

## Features

- **Automatic panel detection** — finds large images likely to be manga panels via size, aspect ratio, and heuristic filters.
- **Lazy-load support** — MutationObserver catches dynamically loaded images (infinite scroll, lazy-loaded manga readers).
- **Tesseract.js OCR** — Japanese + Korean text extraction with line-level bounding boxes.
- **Batch translation** — groups text blocks into batched API calls (placeholder stub — swap in your own API).
- **Canvas overlay rendering** — semi-transparent white rectangles with translated text, dynamically font-sized to fit.
- **Show/Hide toggle** — toggle overlay visibility without re-processing.
- **Result caching** — in-memory cache skips repeat OCR/translation on the same images.
- **Scroll-aware** — repositions overlays inside scrollable containers.
- **Sequential pipeline** — processes one panel at a time to avoid memory spikes.
- **DPR-aware** — crisp rendering on Retina/HiDPI displays.

---

## Folder Structure

```
Mangarite/
├── background/
│   └── background.js          # Service worker — toggle state, script injection
├── content/
│   ├── cache.js               # In-memory OCR + translation cache
│   ├── content.js             # Panel detection, pipeline queue, orchestration
│   ├── ocr.js                 # Tesseract.js worker lifecycle + OCR
│   ├── overlay.js             # Canvas rendering, show/hide, scroll handling
│   ├── styles.css             # Overlay animations + visibility classes
│   └── translate.js           # Batch translation with placeholder API
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── lib/
│   ├── tesseract.min.js       # Tesseract.js UMD build (bundled)
│   └── worker.min.js          # Tesseract web worker (bundled)
├── popup/
│   ├── popup.css              # Dark theme popup styling
│   ├── popup.html             # Popup UI with toggles
│   └── popup.js               # Toggle logic + state management
├── manifest.json              # Extension configuration (MV3)
├── package.json               # npm dependencies
├── progress.md                # Development log
└── README.md                  # This file
```

---

## Prerequisites

- **Google Chrome** (or any Chromium-based browser) — version 102+.
- **Node.js** (optional) — only needed if you want to reinstall Tesseract.js from npm.

---

## Installation (Load Unpacked)

### 1. Clone or download the project

```bash
git clone <your-repo-url>
cd Mangarite
```

### 2. Install dependencies (first time only)

```bash
npm install
```

This installs `tesseract.js`. The bundled files in `lib/` are already committed, so this step is optional if you're loading a fresh clone.

### 3. Load into Chrome

1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **"Load unpacked"**.
4. Select the `Mangarite/` folder (the one containing `manifest.json`).
5. The extension icon should appear in your toolbar.

### 4. Use the extension

1. Navigate to any page with manga panels (e.g., a manga reader site).
2. Click the **Mangarite** icon in the toolbar.
3. Toggle **"Translate Page"** to ON.
4. The extension will:
   - Scan for manga panels.
   - Run OCR on each panel sequentially.
   - Translate detected text (placeholder — returns `[EN] original text`).
   - Render translated text over the original.
5. Use the **"Show Overlays"** toggle to hide/show translations without re-processing.
6. Toggle **"Translate Page"** to OFF to remove all overlays and clean up.

---

## Plugging In a Real Translation API

The extension ships with a placeholder `translateAPI()` stub. To use a real API:

### Option A: Runtime override (no code changes)

Open DevTools console on the translated page and run:

```js
window.__mangariteTranslate.setTranslateAPI(async (text, { from, to }) => {
  const res = await fetch('https://api.example.com/translate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer YOUR_API_KEY',
    },
    body: JSON.stringify({ text, source: from, target: to }),
  });
  const data = await res.json();
  return data.translatedText;
});
```

### Option B: Edit `content/translate.js`

Replace the `defaultTranslateAPI` function body with your actual API call.

> **Note:** If your API requires new domains, add them to `host_permissions` in `manifest.json`.

---

## Architecture

```
┌─ Popup ─────────────────────┐
│  Toggle ON → background.js  │
│  Visibility → background.js │
└─────────────────────────────┘
         │
         ▼
┌─ Background Service Worker ─┐
│  Persist state in storage    │
│  Inject 7 scripts in order   │
│  Forward visibility messages │
└─────────────────────────────┘
         │
         ▼ (content scripts)
┌─ content.js ────────────────┐
│  scanForPanels()             │
│  MutationObserver (250ms)    │
│  enqueue → drainQueue        │
│  ┌──────────────────────┐    │
│  │ processSinglePanel   │    │
│  │  1. cache check      │    │
│  │  2. OCR (ocr.js)     │    │
│  │  3. translate        │    │
│  │  4. dispatch event   │    │
│  └──────────────────────┘    │
└─────────────────────────────┘
         │
         ▼
┌─ overlay.js ────────────────┐
│  createOverlay(img)          │
│  renderTranslations(canvas)  │
│  Scroll + resize handling    │
│  Show/hide toggle            │
└─────────────────────────────┘
```

---

## Production Hardening

| Area | Protection |
|------|-----------|
| OCR timeout | 60s per image — prevents hangs on corrupted images |
| Worker crash | Auto-restarts Tesseract worker + retries once |
| Translation fallback | Returns empty `translated` field on failure (overlay still renders original) |
| Cache limits | Max 200 entries per cache — oldest evicted when full |
| Memory cleanup | All `window.__mangarite*` globals nulled on deactivation |
| Duplicate injection | Each module guards against re-injection |
| Idempotency | Two-tier Set tracking prevents re-processing |
| Scroll handling | Debounced at 80ms, listeners cleaned up on deactivation |
| MutationObserver | Debounced at 250ms, disconnected on deactivation |

---

## Configuration

Edit constants at the top of each module:

| Constant | File | Default | Purpose |
|----------|------|---------|---------|
| `MIN_PANEL_HEIGHT` | content.js | 300px | Minimum image height to qualify as a panel |
| `MIN_ASPECT_RATIO` | content.js | 0.3 | Minimum width/height ratio |
| `MAX_ASPECT_RATIO` | content.js | 3.0 | Maximum width/height ratio |
| `MUTATION_DEBOUNCE_MS` | content.js | 250ms | MutationObserver debounce |
| `OCR_TIMEOUT_MS` | ocr.js | 60000ms | Per-image OCR timeout |
| `BATCH_SIZE` | translate.js | 10 | Blocks per translation API call |
| `BATCH_DELAY_MS` | translate.js | 100ms | Delay between batch requests |
| `MAX_ENTRIES` | cache.js | 200 | Max cached results before eviction |
| `MIN_FONT_SIZE` | overlay.js | 8px | Smallest allowed overlay font |
| `MAX_FONT_SIZE` | overlay.js | 28px | Largest allowed overlay font |

---

## Debugging

- Open DevTools → Console. All logs are prefixed with `[Mangarite]`.
- Add `mangarite-debug` class to `<body>` to show canvas outlines:
  ```js
  document.body.classList.add('mangarite-debug');
  ```
- Check cache stats:
  ```js
  window.__mangariteCache?.stats();
  ```

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0.0 | 2026-03-02 | Scaffolding + panel detection |
| 1.1.0 | 2026-03-02 | OCR + translation + overlay |
| 1.2.0 | 2026-03-02 | Caching, show/hide, scroll, production hardening |

---

## License

MIT
