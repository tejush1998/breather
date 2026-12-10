// On each watch page: asks page.js for the opening captions, asks background.js where the pitch
// ends, marks that moment on the progress bar, and when playback reaches it, pauses and asks
// whether to go on. Each video asks once; seeking back doesn't ask again. The same captions feed the
// summary under the video (summary.js).

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const log = (...args) => console.info('[Breather]', ...args);

let current = null; // { id, phase, verdict, mode, fired }
let watcher = 0;

const watchId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);
const player = () => document.getElementById('movie_player');
const videoEl = () => player()?.querySelector('video');

function reset() {
  current = null;
  clearInterval(watcher);
  document.getElementById('breather-card')?.remove();
  document.getElementById('breather-tick')?.remove();
  document.getElementById('breather-notice')?.remove();
  unlock();
  panelClose();
}

function onNavigate() {
  const id = watchId();
  if (id === current?.id) return;
  reset();
  if (id) start(id);
}

async function start(id) {
  const c = { id, phase: 'captions', verdict: null, mode: 'pause', leave: 'pause', fired: false };
  current = c;

  const s = await chrome.runtime.sendMessage({ type: 'lookup', id });
  const { enabled, summary, hasKey, mode, leave, cached, cachedSummary } = s;
  if (c !== current) return;
  if (!enabled && !summary) {
    c.phase = 'off';
    return log('turned off in the popup');
  }
  c.mode = mode;
  c.leave = leave;
  if (summary) panelOpen(id, cachedSummary);
  if (enabled && cached) arm(c, cached);
  const needPitch = enabled && !cached;
  const needSummary = summary && !cachedSummary;
  if (!needPitch && !needSummary) return;
  if (!hasKey) {
    log('no API key yet; add it in the extension settings');
    if (needSummary) panelNoKey(id);
    return needPitch && notice(c, 'Add an API key in the settings to start.');
  }

  const answer = await askPage(id);
  if (c !== current) return;
  if (needSummary) panelRun(id, answer);
  if (!needPitch) return;
  if (answer.error) {
    log(answer.error);
    return notice(c, `Couldn't read this video: ${answer.error}`);
  }
  if (answer.video?.live) return log('live stream, skipped');
  if (answer.captionsError) {
    c.phase = 'nocaptions';
    log(`couldn't read the captions (${answer.captionsError}); turning on CC makes it try again`);
    return notice(c, `Couldn't read the captions (${answer.captionsError}). Turning on CC makes it try again.`);
  }
  if (!answer.captions) return log('no captions, skipped');

  c.phase = 'detecting';
  const started = Date.now();
  const { verdict, error } = await chrome.runtime.sendMessage({ type: 'detect', id, video: answer.video, events: answer.captions.events });
  if (c !== current) return;
  if (error) {
    log(error);
    return notice(c, `Couldn't reach the model: ${error}`);
  }
  log(`answered in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  arm(c, verdict);
}

function askPage(id) {
  return new Promise((resolve) => {
    // page.js can wait up to two minutes for an ad to end before it turns captions on.
    const timer = setTimeout(() => finish({ error: "YouTube's page didn't answer" }), 150000);
    const onAnswer = (e) => {
      const data = JSON.parse(e.detail);
      if (data.id === id) finish(data);
    };
    function finish(data) {
      clearTimeout(timer);
      document.removeEventListener('breather:video', onAnswer);
      resolve(data);
    }
    document.addEventListener('breather:video', onAnswer);
    document.dispatchEvent(new CustomEvent('breather:ask', { detail: id }));
  });
}

// ---- Watching for the moment

function arm(c, verdict) {
  c.phase = 'armed';
  c.verdict = verdict;
  if (!verdict.pitch) return log(`no pitch: ${verdict.why}`);
  log(`pitch ends at ${clock(verdict.pauseAt)} (${verdict.pauseAt}s): ${verdict.promise} | ${verdict.why}`);
  clearInterval(watcher);
  watcher = setInterval(() => check(c), 200);
  check(c);
}

function check(c) {
  if (c !== current || c.fired) return clearInterval(watcher);
  const p = player();
  const video = videoEl();
  if (!p || !video || p.classList.contains('ad-showing')) return;
  showTick(c, video);
  const at = c.verdict.pauseAt;
  const t = video.currentTime;
  // Started past it (a ?t= link, a seek, or the answer came late): don't stop later on.
  if (t > at + 3) {
    c.fired = true;
    return;
  }
  if (t >= at - 0.15 && !video.paused) {
    c.fired = true;
    showCard(c, video);
  }
}

function showTick(c, video) {
  const bar = document.querySelector('#movie_player .ytp-progress-bar');
  const duration = video.duration;
  if (!bar || !Number.isFinite(duration) || !duration || document.getElementById('breather-tick')) return;
  const tick = Object.assign(document.createElement('div'), { id: 'breather-tick', title: `Breather: the pitch ends at ${clock(c.verdict.pauseAt)}` });
  tick.style.left = `${(c.verdict.pauseAt / duration) * 100}%`;
  bar.append(tick);
}

// ---- A note on the player when Breather can't do its job (no key, the model call failed)

async function notice(c, message) {
  // The player can still be building after a navigation.
  for (let i = 0; i < 20 && !player(); i++) await new Promise((r) => setTimeout(r, 250));
  if (c !== current || !player()) return;
  document.getElementById('breather-notice')?.remove();
  const el = Object.assign(document.createElement('div'), { id: 'breather-notice', role: 'status' });
  const text = message.length > 170 ? `${message.slice(0, 170)}…` : message;
  el.innerHTML = `<span class="bn-mark"><i></i><i></i></span><span class="bn-text"><b>Breather</b> ${esc(text)}</span>
    <button type="button" data-act="settings">Settings</button><button type="button" class="bn-close" data-act="close" aria-label="Dismiss">×</button>`;
  for (const type of ['click', 'mousedown', 'mouseup', 'dblclick', 'keydown']) el.addEventListener(type, (e) => e.stopPropagation());
  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'settings') chrome.runtime.sendMessage({ type: 'options' }).catch(() => {});
    if (act) el.remove();
  });
  player().append(el);
  setTimeout(() => el.remove(), 10000);
}

// ---- "Not for me" while staying on the video: a tint with no way past it. Only reloading the page
// (or leaving the video) lets it play again.

const PLAY_KEYS = new Set([' ', 'k', 'K', 'MediaPlayPause', 'MediaPlay']);
let lock = null; // { el, video, onPlay, onKey }

function lockOut(c, video) {
  unlock();
  video.pause();
  const el = Object.assign(document.createElement('div'), { id: 'breather-lock' });
  el.innerHTML = `
    <div class="bl-box">
      <p class="bl-label">Breather</p>
      <p class="bl-title">You passed on this one.</p>
      ${c.verdict?.promise ? `<p class="bl-promise">${esc(c.verdict.promise)}</p>` : ''}
      <p class="bl-hint">Changed your mind? Reload the page.</p>
    </div>`;
  // Nothing on the tint reaches the player: no click-to-play, no double-click fullscreen.
  for (const type of ['click', 'mousedown', 'mouseup', 'dblclick', 'keydown', 'pointerdown']) el.addEventListener(type, (e) => e.stopPropagation());

  // YouTube's play shortcuts are caught before YouTube sees them; anything that still starts the
  // video (media keys, another tab's controls) is paused again.
  const onKey = (e) => {
    if (!PLAY_KEYS.has(e.key) || e.target.closest?.('input, textarea, [contenteditable]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onPlay = () => video.pause();
  window.addEventListener('keydown', onKey, true);
  video.addEventListener('play', onPlay);
  lock = { el, video, onPlay, onKey };
  player()?.append(el);
}

function unlock() {
  if (!lock) return;
  window.removeEventListener('keydown', lock.onKey, true);
  lock.video.removeEventListener('play', lock.onPlay);
  lock.el.remove();
  lock = null;
}

// ---- The question

function showCard(c, video) {
  const pause = c.mode === 'pause';
  if (pause) video.pause();
  const card = Object.assign(document.createElement('div'), { id: 'breather-card' });
  card.dataset.mode = c.mode;
  card.innerHTML = `
    <div class="br-box" role="dialog" aria-label="Breather">
      <p class="br-label">Breather</p>
      <p class="br-title">That was the pitch. It dives in from here.</p>
      ${c.verdict.promise ? `<p class="br-promise">${esc(c.verdict.promise)}</p>` : ''}
      ${pause ? `<p class="br-ask">Do you want the rest?</p>` : ''}
      <div class="br-actions">
        <button type="button" class="br-keep" data-act="keep">Keep watching</button>
        <button type="button" class="br-leave" data-act="leave">Not for me</button>
      </div>
    </div>`;
  // The player toggles play on clicks and reads keys; none of that should reach it from the card.
  for (const type of ['click', 'mousedown', 'mouseup', 'dblclick', 'keydown']) card.addEventListener(type, (e) => e.stopPropagation());
  card.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'keep') {
      close();
      video.play().catch(() => {});
    }
    if (act === 'leave') {
      close();
      // What "Not for me" does is a setting: lock the video until a reload (default), go back, or close the tab.
      if (c.leave === 'close') chrome.runtime.sendMessage({ type: 'closeTab' }).catch(() => {});
      else if (c.leave === 'pause') lockOut(c, video);
      else if (c.leave === 'back') {
        if (history.length > 1) history.back();
        else location.assign('/');
      }
    }
  });
  // Pressing play (space, k, the play button) answers "keep watching" too.
  const onPlay = () => close();
  video.addEventListener('play', onPlay);
  const timer = pause ? 0 : setTimeout(() => close(), 10000);
  function close() {
    clearTimeout(timer);
    video.removeEventListener('play', onPlay);
    card.remove();
  }
  player().append(card);
  if (pause) card.querySelector('.br-keep').focus({ preventScroll: true });
}

document.addEventListener('yt-navigate-start', (e) => {
  // Leaving a video: stop watching it before the next one starts playing in the same <video>.
  // A timestamp link inside the same video isn't leaving it.
  const to = new URL(e.detail?.url ?? '/', location.origin);
  if (to.pathname !== '/watch' || to.searchParams.get('v') !== current?.id) reset();
});
document.addEventListener('yt-navigate-finish', onNavigate);
// Captions turned on after they couldn't be read: the player's own request now has them.
document.addEventListener('breather:captions', (e) => {
  if (current?.id === e.detail && (current.phase === 'nocaptions' || panelWantsCaptions(e.detail))) start(current.id);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // The popup's switches: off stops at once (removing the card, tick or summary), on starts on the
  // current video.
  if ('enabled' in changes || 'summary' in changes) {
    const id = watchId();
    reset();
    if (id) start(id);
    return;
  }
  if (changes.apiKey?.newValue && current && current.phase === 'captions') start(current.id);
});
onNavigate();
