const DEFAULTS = { apiKey: '', baseUrl: 'https://openrouter.ai/api/v1', model: 'z-ai/glm-5.3-flash', headers: '', body: '', mode: 'pause', leave: 'pause' };
const ALLOWED = ['openrouter.ai', 'localhost', '127.0.0.1']; // in the manifest's host_permissions
const FIELDS = Object.keys(DEFAULTS);
const $ = (id) => document.getElementById(id);
const say = (text) => ($('status').textContent = text);

async function showCount() {
  const all = await chrome.storage.local.get(null);
  const n = Object.keys(all).filter((k) => k.startsWith('verdict:')).length;
  const s = Object.keys(all).filter((k) => k.startsWith('summary:')).length;
  $('count').textContent = ` ${n === 1 ? '1 answer' : `${n} answers`}, ${s === 1 ? '1 summary' : `${s} summaries`}`;
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const values = Object.fromEntries(FIELDS.map((f) => [f, $(f).value.trim() || DEFAULTS[f]]));
  let url;
  try {
    url = new URL(values.baseUrl);
  } catch {
    return say("That base URL isn't a URL.");
  }
  try {
    const h = values.headers ? JSON.parse(values.headers) : {};
    if (typeof h !== 'object' || Array.isArray(h) || Object.values(h).some((v) => typeof v !== 'string')) throw 0;
  } catch {
    return say('Extra headers must be a JSON object of strings, like {"X-Title": "Breather"}.');
  }
  try {
    const b = values.body ? JSON.parse(values.body) : {};
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw 0;
  } catch {
    return say('Extra body fields must be a JSON object, like {"provider": {"order": ["fireworks"]}}.');
  }
  // The background can only call hosts the browser has allowed. This runs before any await so the
  // browser still counts the click as the reason for asking.
  if (!ALLOWED.includes(url.hostname)) {
    const allowed = await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
    if (!allowed) return say(`Not saved: the extension needs permission to reach ${url.hostname}.`);
  }
  await chrome.storage.local.set(values);
  say('Saved.');
});

$('clear').addEventListener('click', async () => {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('verdict:') || k.startsWith('summary:')));
  showCount();
});

chrome.storage.local.get(DEFAULTS).then((s) => {
  for (const f of FIELDS) $(f).value = s[f];
});
showCount();
