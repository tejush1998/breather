// On each watch page: asks page.js for the opening captions, asks background.js where the pitch
// ends, marks that moment on the progress bar, and when playback reaches it, pauses and asks
// whether to go on. Each video asks once; seeking back doesn't ask again.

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
}

function onNavigate() {
  const id = watchId();
  if (id === current?.id) return;
  reset();
  if (id) start(id);
}

async function start(id) {
  const c = { id, phase: 'captions', verdict: null, mode: 'pause', fired: false };
  current = c;

  const { hasKey, mode, cached } = await chrome.runtime.sendMessage({ type: 'lookup', id });
  if (c !== current) return;
  c.mode = mode;
  if (cached) return arm(c, cached);
  if (!hasKey) return log('no API key yet; add it in the extension settings');

  const answer = await askPage(id);
  if (c !== current) return;
  if (answer.error) return log(answer.error);
  if (answer.video?.live) return log('live stream, skipped');
  if (answer.captionsError) {
    c.phase = 'nocaptions';
    return log(`couldn't read the captions (${answer.captionsError}); turning on CC makes it try again`);
  }
  if (!answer.captions) return log('no captions, skipped');

  c.phase = 'detecting';
  const started = Date.now();
  const { verdict, error } = await chrome.runtime.sendMessage({ type: 'detect', id, video: answer.video, events: answer.captions.events });
  if (c !== current) return;
  if (error) return log(error);
  log(`answered in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  arm(c, verdict);
}

function askPage(id) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({ error: "YouTube's page didn't answer" }), 20000);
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
      if (history.length > 1) history.back();
      else location.assign('/');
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
  if (current?.id === e.detail && current.phase === 'nocaptions') start(current.id);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.apiKey?.newValue && current && current.phase === 'captions') start(current.id);
});
onNavigate();
