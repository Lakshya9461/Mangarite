/**
 * Popup Script — Controls translate + visibility toggles
 * and communicates with the background service worker.
 */

document.addEventListener('DOMContentLoaded', () => {
    // ── Translate toggle elements ─────────────────────────────────
    const toggle = document.getElementById('translate-toggle');
    const track = document.getElementById('toggle-track');
    const statusDot = document.getElementById('status-dot');
    const statusText = document.getElementById('status-text');

    // ── Visibility toggle elements ────────────────────────────────
    const visSection = document.getElementById('visibility-section');
    const visToggle = document.getElementById('visibility-toggle');
    const visTrack = document.getElementById('visibility-track');

    // ── Load persisted state ──────────────────────────────────────

    chrome.runtime.sendMessage({ action: 'getStatus' }, (response) => {
        if (response?.enabled) {
            setTranslateUI(true);
        }
        if (response?.overlaysVisible !== undefined) {
            setVisibilityUI(response.overlaysVisible);
        }
    });

    // ── Options button ────────────────────────────────────────────
    const btnOptions = document.getElementById('btnOptions');
    if (btnOptions) {
        btnOptions.addEventListener('click', () => {
            if (chrome.runtime.openOptionsPage) {
                chrome.runtime.openOptionsPage();
            } else {
                window.open(chrome.runtime.getURL('options/options.html'));
            }
        });
    }

    // ── Translate toggle ──────────────────────────────────────────

    toggle.addEventListener('change', () => {
        const enabled = toggle.checked;
        setTranslateUI(enabled);

        chrome.runtime.sendMessage(
            { action: 'toggleTranslation', enabled },
            (response) => {
                if (!response?.success) {
                    console.error('[Mangarite] Toggle failed:', response?.error);
                    setTranslateUI(!enabled);
                }
            }
        );
    });

    // ── Visibility toggle ─────────────────────────────────────────

    visToggle.addEventListener('change', () => {
        const visible = visToggle.checked;
        setVisibilityUI(visible);

        chrome.runtime.sendMessage(
            { action: 'toggleVisibility', visible },
            (response) => {
                if (!response?.success) {
                    setVisibilityUI(!visible);
                }
            }
        );
    });

    // ── UI Helpers ────────────────────────────────────────────────

    function setTranslateUI(enabled) {
        toggle.checked = enabled;
        track.classList.toggle('active', enabled);
        statusDot.classList.toggle('active', enabled);
        statusText.textContent = enabled ? 'Active' : 'Inactive';

        // Show/hide visibility toggle
        visSection.style.display = enabled ? '' : 'none';

        // Reset visibility to "shown" when activating
        if (enabled) {
            setVisibilityUI(true);
        }
    }

    function setVisibilityUI(visible) {
        visToggle.checked = visible;
        visTrack.classList.toggle('active', visible);
    }
});
