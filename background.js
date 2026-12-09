// Asks the model where each video's pitch ends, and keeps the answer per video. The API key only
// ever goes into the Authorization header from here: YouTube's page never sees it.
import { describe, linesFrom, MIN_DURATION, parseVerdict, wordsFrom } from './detect.js';

const DEFAULTS = { apiKey: '', baseUrl: 'https://openrouter.ai/api/v1', model: 'z-ai/glm-5.3-flash', headers: '', mode: 'pause' };
const CACHE_LIMIT = 500;
// Bump when detect-prompt.md or detect.js changes what an answer means; older saved answers are then asked again.
const VERSION = 2;

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === 'options') chrome.runtime.openOptionsPage();
  if (msg.type === 'lookup') {
    const key = `verdict:${msg.id}`;
    chrome.storage.local.get({ apiKey: '', mode: DEFAULTS.mode, [key]: null }).then((s) =>
      reply({ hasKey: Boolean(s.apiKey), mode: s.mode, cached: s[key]?.version === VERSION ? s[key] : null }),
    );
    return true;
  }
  if (msg.type === 'detect') {
    detect(msg).then(
      (verdict) => reply({ verdict }),
      (err) => reply({ error: err.message }),
    );
    return true;
  }
});

async function detect({ id, video, events }) {
  if (video.duration < MIN_DURATION) return save(id, { pitch: false, pauseAt: null, promise: '', why: 'too short to have a pitch' });
  const words = wordsFrom(events);
  const lines = linesFrom(words);
  if (lines.length < 3) return save(id, { pitch: false, pauseAt: null, promise: '', why: 'too few captions in the opening' });
  const system = await (await fetch(chrome.runtime.getURL('detect-prompt.md'))).text();
  const raw = await complete(system, describe(video, lines));
  return save(id, parseVerdict(raw, words, lines));
}

async function complete(system, user) {
  const { apiKey, baseUrl, model, headers } = await chrome.storage.local.get(DEFAULTS);
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    // Extra headers are for proxies that route or log by header; the settings page checks the JSON.
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, ...(headers.trim() ? JSON.parse(headers) : {}) },
    body: JSON.stringify({
      model,
      reasoning_effort: 'low',
      temperature: 0.2,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`${model} request failed with ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const text = (await res.json()).choices?.[0]?.message?.content ?? '';
  if (!text.trim()) throw new Error(`${model} answered with nothing`);
  return text;
}

async function save(id, verdict) {
  await chrome.storage.local.set({ [`verdict:${id}`]: { ...verdict, version: VERSION, at: Date.now() } });
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all)
    .filter((k) => k.startsWith('verdict:'))
    .sort((a, b) => all[a].at - all[b].at);
  if (keys.length > CACHE_LIMIT) await chrome.storage.local.remove(keys.slice(0, keys.length - CACHE_LIMIT));
  return verdict;
}
