// Asks the model where each video's pitch ends, streams each video's summary and sections, and keeps
// both per video. The API key only ever goes into the Authorization header from here: YouTube's page
// never sees it.
import { describe, linesFrom, MIN_DURATION, parseVerdict, wordsFrom } from './detect.js';

const DEFAULTS = { apiKey: '', baseUrl: 'https://openrouter.ai/api/v1', model: 'z-ai/glm-5.3-flash', headers: '', body: '', mode: 'pause', leave: 'pause' };
const CACHE_LIMIT = 500;
const SUMMARY_LIMIT = 300;
// Bump when detect-prompt.md or detect.js changes what an answer means; older saved answers are then asked again.
const VERSION = 4;

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
// The toolbar button opens popup.html (the on/off switch). While Breather is off, its icon says OFF.
async function showBadge() {
  const { enabled } = await chrome.storage.local.get({ enabled: true });
  await chrome.action.setBadgeText({ text: enabled ? '' : 'OFF' });
  await chrome.action.setBadgeBackgroundColor({ color: '#5f5f5f' });
}
chrome.runtime.onStartup.addListener(showBadge);
chrome.runtime.onInstalled.addListener(showBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'enabled' in changes) showBadge();
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'options') chrome.runtime.openOptionsPage();
  // "Not for me" set to close the tab: a page can't close its own tab, the extension can.
  if (msg.type === 'closeTab' && sender.tab?.id != null) chrome.tabs.remove(sender.tab.id);
  if (msg.type === 'lookup') {
    const key = `verdict:${msg.id}`;
    const summaryKey = `summary:${msg.id}`;
    chrome.storage.local
      .get({ apiKey: '', mode: DEFAULTS.mode, leave: DEFAULTS.leave, enabled: true, summary: true, [key]: null, [summaryKey]: null })
      .then((s) =>
        reply({
          enabled: s.enabled,
          summary: s.summary,
          hasKey: Boolean(s.apiKey),
          mode: s.mode,
          leave: s.leave,
          cached: s[key]?.version === VERSION ? s[key] : null,
          cachedSummary: s[summaryKey],
        }),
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
  const words = wordsFrom(events, video.duration);
  const lines = linesFrom(words, video.duration);
  if (lines.length < 3) return save(id, { pitch: false, pauseAt: null, promise: '', why: 'too few captions in the opening' });
  const system = await (await fetch(chrome.runtime.getURL('detect-prompt.md'))).text();
  const raw = await complete(system, describe(video, lines));
  return save(id, parseVerdict(raw, words, lines));
}

// A chat completion request to the endpoint in the settings; `more` adds to the request body.
async function request(system, user, more, signal) {
  const { apiKey, baseUrl, model, headers, body } = await chrome.storage.local.get(DEFAULTS);
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    // Extra headers are for proxies that route or log by header; the settings page checks the JSON.
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, ...(headers.trim() ? JSON.parse(headers) : {}) },
    body: JSON.stringify({
      model,
      reasoning_effort: 'low',
      // Extra body fields, like OpenRouter's provider routing; they can't replace the messages.
      ...(body.trim() ? JSON.parse(body) : {}),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      ...more,
    }),
    signal,
  });
  if (!res.ok) throw new Error(`${model} request failed with ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return { res, model };
}

async function complete(system, user) {
  const { res, model } = await request(system, user, { temperature: 0.2 });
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

// ---- The summary under the video: a short paragraph and timestamped sections

// One port per summary: closing the tab or moving to another video disconnects it, which cancels
// the request.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'summary') return;
  const abort = new AbortController();
  port.onDisconnect.addListener(() => abort.abort());
  port.onMessage.addListener(async ({ type, id, video, transcript }) => {
    if (type !== 'summarize') return; // 'ping' only keeps this worker running
    const send = (event) => abort.signal.aborted || port.postMessage(event);
    try {
      const { text, meta } = await streamSummary({ video, transcript }, send, abort.signal);
      await keepSummary(id, { text, meta });
      send({ type: 'done', ...meta });
    } catch (err) {
      send({ type: 'error', message: err.message });
    }
  });
});

// long writes the hour even when it's 0 (0:08:55), so in a long video no time reads as M:SS.
const clock = (s, long = s >= 3600) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return long ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

function describeTranscript({ video, transcript }) {
  // Mixing 8:55 and 1:00:12 in one transcript leads the model to write sections as H:MM ("4:22" for
  // 4h22m), which reads as minutes and seconds. An hour or longer, every time is H:MM:SS.
  const long = Math.max(video.duration || 0, transcript.chunks.at(-1)?.start ?? 0) >= 3600;
  const at = (s) => clock(s, long);
  return [
    `Video: "${video.title}" by ${video.channel}${video.duration ? `, ${at(video.duration)} long` : ''}`,
    '',
    video.chapters?.length ? `Creator's chapters:\n${video.chapters.map((c) => `${at(c.start)} ${c.title}`).join('\n')}` : "Creator's chapters: (none)",
    '',
    `Transcript (${transcript.language || 'unknown language'}), one line per ~30 seconds:`,
    ...transcript.chunks.map((c) => `[${at(c.start)}] ${c.text}`),
  ].join('\n');
}

// send gets {type: 'status', phase: 'thinking'} once the model starts thinking and {type: 'text',
// text} for each piece of the answer.
async function streamSummary(input, send, signal) {
  const system = await (await fetch(chrome.runtime.getURL('summary-prompt.md'))).text();
  const start = Date.now();
  const { res, model } = await request(system, describeTranscript(input), { stream: true }, signal);
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let thinking = false;
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const data = line.trim().replace(/^data:\s*/, '');
      if (!data || data === '[DONE]' || !line.trim().startsWith('data:')) continue;
      const delta = JSON.parse(data).choices?.[0]?.delta ?? {};
      if ((delta.reasoning_content || delta.reasoning) && !thinking) {
        thinking = true;
        send({ type: 'status', phase: 'thinking' });
      }
      if (delta.content) {
        text += delta.content;
        send({ type: 'text', text: delta.content });
      }
    }
  }
  if (!text.trim()) throw new Error(`${model} answered with nothing`);
  return { text, meta: { model, ms: Date.now() - start, captions: input.transcript.language, duration: input.video.duration } };
}

async function keepSummary(id, entry) {
  await chrome.storage.local.set({ [`summary:${id}`]: { ...entry, at: Date.now() } });
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all)
    .filter((k) => k.startsWith('summary:'))
    .sort((a, b) => all[a].at - all[b].at);
  if (keys.length > SUMMARY_LIMIT) await chrome.storage.local.remove(keys.slice(0, keys.length - SUMMARY_LIMIT));
}
