document.addEventListener('DOMContentLoaded', restoreOptions);
document.getElementById('saveBtn').addEventListener('click', saveOptions);

const opacityInput = document.getElementById('boxOpacity');
const opacityValue = document.getElementById('opacityValue');

opacityInput.addEventListener('input', (e) => {
    opacityValue.textContent = Math.round(e.target.value * 100) + '%';
});

function saveOptions() {
    const targetLang = document.getElementById('targetLang').value;
    const boxOpacity = parseFloat(document.getElementById('boxOpacity').value);
    const fontFamily = document.getElementById('fontFamily').value;

    chrome.storage.sync.set({
        mangariteTargetLang: targetLang,
        mangariteBoxOpacity: boxOpacity,
        mangariteFontFamily: fontFamily
    }, () => {
        showToast('Settings saved successfully!');
    });
}

function restoreOptions() {
    chrome.storage.sync.get({
        mangariteTargetLang: 'en',
        mangariteBoxOpacity: 0.88,
        mangariteFontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
        // Using sync storage because it syncs across users' chrome browsers
    }, (items) => {
        document.getElementById('targetLang').value = items.mangariteTargetLang;
        document.getElementById('boxOpacity').value = items.mangariteBoxOpacity;
        document.getElementById('fontFamily').value = items.mangariteFontFamily;

        opacityValue.textContent = Math.round(items.mangariteBoxOpacity * 100) + '%';
    });
}

function showToast(message) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.add('show');

    setTimeout(() => {
        toast.classList.remove('show');
    }, 2500);
}
