// Two switches: the pause where the pitch ends (`enabled`), and the timeline under the video, a short
// summary with clickable sections (`summary`).
const SWITCHES = {
  enabled: { row: 'row', state: 'state', on: 'Pauses where the pitch ends', off: 'Off: videos play normally' },
  summary: { row: 'summaryRow', state: 'summaryState', on: 'Summary and sections under each video', off: 'Off: no timeline' },
};
const $ = (id) => document.getElementById(id);

function show(key, on) {
  const s = SWITCHES[key];
  $(key).checked = on;
  $(s.row).classList.toggle('off', !on);
  $(s.state).textContent = on ? s.on : s.off;
}

chrome.storage.local.get({ enabled: true, summary: true }).then((s) => {
  for (const key of Object.keys(SWITCHES)) show(key, s[key]);
});
for (const key of Object.keys(SWITCHES)) {
  $(key).addEventListener('change', () => {
    show(key, $(key).checked);
    chrome.storage.local.set({ [key]: $(key).checked });
  });
}
$('settings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
