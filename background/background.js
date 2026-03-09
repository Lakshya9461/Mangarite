/**
 * Background Service Worker
 * Handles toggle state, visibility state, and on-demand content script injection.
 */

// ── State Management ────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({
    translationEnabled: false,
    overlaysVisible: true,
  });
  console.log('[Mangarite] Extension installed.');
});

// ── Message Router ──────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'toggleTranslation') {
    handleToggle(message.enabled, sendResponse);
    return true;
  }

  if (message.action === 'toggleVisibility') {
    handleVisibility(message.visible, sendResponse);
    return true;
  }

  if (message.action === 'getStatus') {
    chrome.storage.local.get(['translationEnabled', 'overlaysVisible'], (data) => {
      sendResponse({
        enabled: !!data.translationEnabled,
        overlaysVisible: data.overlaysVisible !== false,
      });
    });
    return true;
  }
});

// ── Translation Toggle ─────────────────────────────────────────────

async function handleToggle(enabled, sendResponse) {
  await chrome.storage.local.set({
    translationEnabled: enabled,
    overlaysVisible: true,
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id) {
    sendResponse({ success: false, error: 'No active tab' });
    return;
  }

  if (enabled) {
    try {
      // Inject in dependency order:
      // 1. styles.css       — overlay visuals + animations
      // 2. tesseract.min.js — Tesseract global
      // 3. cache.js         — in-memory result cache
      // 4. content.js       — panel detection + pipeline queue
      // 5. ocr.js           — OCR engine
      // 6. translate.js     — translation pipeline
      // 7. overlay.js       — canvas renderer + scroll handling
      await chrome.scripting.insertCSS({
        target: { tabId: tab.id },
        files: ['content/styles.css']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['lib/tesseract.min.js']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/cache.js']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/content.js']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/ocr.js']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/translate.js']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/overlay.js']
      });

      console.log(`[Mangarite] 7 scripts injected into tab ${tab.id}`);
      sendResponse({ success: true });
    } catch (err) {
      console.error('[Mangarite] Injection failed:', err);
      sendResponse({ success: false, error: err.message });
    }
  } else {
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'deactivate' });
    } catch { /* Content script may not be present */ }
    sendResponse({ success: true });
  }
}

// ── Visibility Toggle ───────────────────────────────────────────────

async function handleVisibility(visible, sendResponse) {
  await chrome.storage.local.set({ overlaysVisible: visible });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id) {
    sendResponse({ success: false, error: 'No active tab' });
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, {
      action: 'toggleVisibility',
      visible,
    });
    sendResponse({ success: true });
  } catch {
    sendResponse({ success: false, error: 'Content script not available' });
  }
}
