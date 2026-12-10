// The summary under each video, between the channel row and the description: a short paragraph,
// then sections whose timestamps seek the player. content.js decides when it runs and hands it the
// captions page.js read; background.js streams the model's answer. Loaded before content.js, in the
// same content-script scope.

const TS_LINE = /^\s*(?:[-*]|\d+\.)?\s*\[?((?:\d+:)?\d{1,2}:\d{2})\]?\s*[-—–:]?\s*(.+)$/;
const toSeconds = (time) => time.split(':').reduce((total, part) => total * 60 + Number(part), 0);
const longClock = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const escHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// "- 1:47 The lock that broke — one sentence" → { time, seconds, title, gist }
function parseSection(line) {
  const m = line.match(TS_LINE);
  if (!m) return null;
  const rest = m[2].replace(/\*\*/g, '').trim();
  const dash = rest.search(/\s[—–]\s/);
  const cut = dash >= 0 ? dash : rest.indexOf(': ');
  return {
    time: m[1],
    seconds: toSeconds(m[1]),
    title: (cut >= 0 ? rest.slice(0, cut) : rest).trim(),
    gist: cut >= 0 ? rest.slice(cut).replace(/^\s*[—–:]\s*/, '').trim() : '',
  };
}

function sectionsHtml(items) {
  if (!items.length) return '';
  return `<ol class="bs-sections">${items
    .map(
      (i) => `<li><button class="bs-ts" type="button" data-t="${i.seconds}">${escHtml(i.time)}</button>
        <span><strong>${escHtml(i.title)}</strong>${i.gist ? `<span class="bs-gist">${escHtml(i.gist)}</span>` : ''}</span></li>`,
    )
    .join('')}</ol>`;
}

// In a video an hour or longer, sections that are all two-part and only fit the video read as
// H:MM ("4:22" in a 7-hour stream) are hours and minutes, not minutes and seconds.
function fixHourMinutes(items, duration) {
  if (duration < 3600 || items.length < 2 || items.some((i) => i.time.split(':').length > 2)) return items;
  if (items.at(-1).seconds * 60 > duration) return items;
  return items.map((i) => ({ ...i, seconds: i.seconds * 60, time: longClock(i.seconds * 60) }));
}

// The prompt asks for a "Sections:" line before the sections, but the model sometimes leaves it out,
// so sections start at the first line that opens with a timestamp, marker or not.
function parseSummary(raw, duration = 0) {
  const lines = raw.split('\n');
  const first = lines.findIndex((l) => parseSection(l));
  const intro = (first < 0 ? lines : lines.slice(0, first)).filter((l) => !/^[\s*_#]*sections:?[\s*_]*$/i.test(l)).join('\n');
  const rest = first < 0 ? '' : lines.slice(first).join('\n');
  const paragraphs = intro
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escHtml(p).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</p>`)
    .join('');
  return paragraphs + sectionsHtml(fixHourMinutes(rest.split('\n').map(parseSection).filter(Boolean), duration));
}

// ---- One panel per watch page

let panel = null; // { id, phase, text, video, duration, meta, port, ping, answer, noCaptions }
let mountTimer = 0;

// Shows the panel for a video: the saved summary when there is one, otherwise a "fetching" note
// until panelRun or panelNoKey says more.
function panelOpen(id, cached) {
  if (panel?.id !== id) panelClose();
  hangUp(panel);
  panel = { id, phase: 'captions', text: '', video: null, duration: 0, meta: null, port: null, noCaptions: false };
  if (cached) Object.assign(panel, { phase: 'done', text: cached.text, meta: cached.meta, duration: cached.meta.duration });
  renderPanel();
}

function panelClose() {
  hangUp(panel);
  panel = null;
  clearTimeout(mountTimer);
  document.getElementById('breather-summary')?.remove();
}

const panelUpdate = (p, changes) => {
  if (p !== panel) return;
  Object.assign(p, changes);
  renderPanel();
};

const panelNoKey = (id) => panel?.id === id && panelUpdate(panel, { phase: 'nokey' });

// Waiting for captions to be turned on, after they couldn't be read.
const panelWantsCaptions = (id) => panel?.id === id && panel.noCaptions;

function hangUp(p) {
  clearInterval(p?.ping);
  p?.port?.disconnect();
}

// answer is page.js's: { video, captions: { language, chunks }, captionsError, error }.
function panelRun(id, answer) {
  const p = panel;
  if (p?.id !== id) return;
  hangUp(p);
  Object.assign(p, { answer, text: '', error: '', video: answer.video ?? null, duration: answer.video?.duration ?? 0 });
  if (answer.video?.live) return panelClose();
  if (answer.error) return panelUpdate(p, { phase: 'error' });
  if (answer.captionsError) return panelUpdate(p, { phase: 'error', noCaptions: true });
  if (!answer.captions?.chunks?.length) return panelUpdate(p, { phase: 'none' });

  panelUpdate(p, { phase: 'thinking', noCaptions: false });
  const port = chrome.runtime.connect({ name: 'summary' });
  p.port = port;
  // Chrome stops an extension's background worker after 30 seconds without an event, even in the
  // middle of a request, and the model can think that long before writing anything. A message on the
  // port every 15 seconds counts as an event.
  p.ping = setInterval(() => port.postMessage({ type: 'ping' }), 15000);
  port.onMessage.addListener((e) => {
    if (['done', 'error'].includes(e.type)) clearInterval(p.ping);
    if (e.type === 'status') panelUpdate(p, { phase: e.phase });
    else if (e.type === 'text') panelUpdate(p, { phase: 'writing', text: p.text + e.text });
    else if (e.type === 'done') panelUpdate(p, { phase: 'done', meta: e });
    else if (e.type === 'error') {
      console.info('[Breather] summary:', e.message);
      panelUpdate(p, { phase: 'error', error: e.message });
    }
  });
  port.onDisconnect.addListener(() => {
    clearInterval(p.ping);
    if (!['done', 'error'].includes(p.phase)) panelUpdate(p, { phase: 'error', error: 'the stream ended early' });
  });
  port.postMessage({ type: 'summarize', id, video: answer.video, transcript: { language: answer.captions.language, chunks: answer.captions.chunks } });
}

// ---- Rendering

const ANCHORS = [
  ['#below ytd-watch-metadata #bottom-row', 'before'],
  ['#below ytd-watch-metadata', 'after'],
  ['#below', 'prepend'],
];

function mountPanel() {
  let el = document.getElementById('breather-summary');
  if (!el) {
    el = Object.assign(document.createElement('section'), { id: 'breather-summary' });
    el.addEventListener('click', onPanelClick);
  }
  for (const [selector, where] of ANCHORS) {
    const anchor = document.querySelector(selector);
    if (!anchor) continue;
    const placed =
      where === 'before' ? el.nextElementSibling === anchor : where === 'after' ? el.previousElementSibling === anchor : anchor.firstElementChild === el;
    if (!placed) anchor[where](el);
    return el;
  }
  return null;
}

// YouTube marks dark mode with a `dark` attribute on <html>; failing that, the page's own
// background says which theme is showing.
function isDark() {
  if (document.documentElement.hasAttribute('dark')) return true;
  for (const node of [document.querySelector('ytd-app'), document.body, document.documentElement]) {
    const [r, g, b, a = 1] = getComputedStyle(node ?? document.body).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    if (r !== undefined && a > 0) return r * 0.299 + g * 0.587 + b * 0.114 < 128;
  }
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

// YouTube builds the page after navigating, so the panel waits for its spot to exist.
function renderPanel() {
  clearTimeout(mountTimer);
  if (!panel) return;
  const el = mountPanel();
  if (!el) return (mountTimer = setTimeout(renderPanel, 300));
  el.dataset.theme = isDark() ? 'dark' : 'light';
  el.innerHTML = panelHtml(panel);
}

function panelHtml(p) {
  const chapters = () =>
    sectionsHtml((p.video?.chapters ?? []).map((ch) => ({ time: longClock(ch.start), seconds: ch.start, title: ch.title, gist: '' })));
  let html = '<p class="bs-label">Summary</p>';
  const waiting = { captions: 'Fetching the transcript…', thinking: 'Reading the transcript…' }[p.phase];
  if (waiting) html += `<p class="bs-note"><span class="bs-spinner"></span>${waiting}</p>`;
  html += parseSummary(p.text, p.duration);
  if (p.phase === 'writing') html += '<span class="bs-cursor"></span>';
  if (p.phase === 'none') html += `<p class="bs-muted">This video has no captions, so there's no transcript to summarize.</p>${chapters()}`;
  if (p.phase === 'nokey') {
    html += `<p class="bs-note">Add an API key in Breather's settings and this summary starts right away.
      <button class="bs-link" data-act="options" type="button">Open settings</button></p>`;
  }
  if (p.phase === 'error') {
    html += p.noCaptions
      ? `<p class="bs-muted">Couldn't read the captions. Turning on captions (CC) lets it read them from the player; it tries again by itself.</p>${chapters()}`
      : `<p class="bs-muted">Couldn't write the summary${p.error ? `: ${escHtml(p.error.slice(0, 200))}` : ''}.
          ${p.answer ? '<button class="bs-link" data-act="retry" type="button">Try again</button>' : ''}</p>`;
  }
  if (p.phase === 'done') {
    const from = p.meta.captions ? `From ${escHtml(p.meta.captions)} captions · ` : '';
    html += `<p class="bs-meta">${from}${escHtml(p.meta.model)} · ${(p.meta.ms / 1000).toFixed(1)}s</p>`;
  }
  return html;
}

function onPanelClick(e) {
  const ts = e.target.closest('.bs-ts');
  if (ts) return seekTo(Number(ts.dataset.t));
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'options') chrome.runtime.sendMessage({ type: 'options' }).catch(() => {});
  if (act === 'retry' && panel?.answer) panelRun(panel.id, panel.answer);
}

function seekTo(seconds) {
  const video = document.querySelector('#movie_player video');
  if (!video) return;
  video.currentTime = seconds;
  video.play().catch(() => {});
  document.getElementById('movie_player')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
