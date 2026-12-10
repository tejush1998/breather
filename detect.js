// What the model reads and how its answer is turned into the moment to pause. Shared by
// background.js and test/try.mjs, so a prompt change can be tried on saved captions first.

export const WINDOW_SECONDS = 360; // only the opening matters
// A pitch has to end in the first 40% of the video; on short videos the window shrinks to match, so a
// preview that runs most of a 5-minute video reads as "still going" instead of a pitch.
export const windowFor = (duration) => Math.min(WINDOW_SECONDS, Math.max(60, (Number(duration) || Infinity) * 0.4));
export const MIN_DURATION = 120; // shorter videos have no room for a pitch worth stopping at
const LINE_SECONDS = 4;

// json3 caption events → one { t, w } per word, t in seconds. Auto-captions time every word
// (tOffsetMs); human captions only time the event, so its words are spread evenly across it.
export function wordsFrom(events, duration) {
  const timed = events.filter((e) => e.segs?.some((s) => s.utf8.trim())).sort((a, b) => a.tStartMs - b.tStartMs);
  const words = [];
  timed.forEach((e, i) => {
    const next = timed[i + 1]?.tStartMs ?? Infinity;
    const end = Math.min(e.tStartMs + (e.dDurationMs ?? 0), next);
    e.segs.forEach((s, j) => {
      const from = e.tStartMs + (s.tOffsetMs ?? 0);
      const to = Math.max(from, e.segs[j + 1]?.tOffsetMs != null ? e.tStartMs + e.segs[j + 1].tOffsetMs : end);
      const parts = s.utf8.split(/\s+/).filter(Boolean);
      parts.forEach((w, k) => words.push({ t: (from + ((to - from) * k) / parts.length) / 1000, w }));
    });
  });
  return words.filter((w) => w.t <= windowFor(duration) + 20);
}

// Words → lines of about four seconds, each stamped with the second it starts, for the model.
export function linesFrom(words, duration) {
  const lines = [];
  const end = windowFor(duration);
  for (const { t, w } of words) {
    if (t > end) break;
    const last = lines.at(-1);
    if (!last || t - last.start >= LINE_SECONDS) lines.push({ start: Math.floor(t), text: w });
    else last.text += ` ${w}`;
  }
  return lines;
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function describe(video, lines) {
  return [
    `Title: "${video.title}"${video.channel ? ` by ${video.channel}` : ''}`,
    `Length: ${clock(video.duration)}`,
    ...(video.chapters?.length ? [`Creator's chapters: ${video.chapters.map((c) => `${clock(c.start)} ${c.title}`).join(' | ')}`] : []),
    '',
    `Transcript of the first ${+(windowFor(video.duration) / 60).toFixed(1)} minutes, each line stamped with the second it starts:`,
    ...lines.map((l) => `[${l.start}s] ${l.text}`),
  ].join('\n');
}

const norm = (w) => w.toLowerCase().replace(/\[[^\]]*\]|[^\p{L}\p{N}]/gu, '');

// Where the quoted last words of the pitch finish: the start of the word after them, or half a
// second past the last one when a pause or music follows. Of several matches, the one nearest the
// model's cut wins. null when the words can't be found.
function endOfQuote(quote, words, cut) {
  const want = String(quote ?? '').split(/\s+/).map(norm).filter(Boolean).slice(-5);
  if (!want.length) return null;
  const spoken = words.map((w, i) => ({ ...w, i, n: norm(w.w) })).filter((w) => w.n);
  let best = null;
  for (let i = 0; i + want.length <= spoken.length; i++) {
    if (!want.every((n, k) => spoken[i + k].n === n)) continue;
    const last = spoken[i + want.length - 1];
    if (!best || Math.abs(last.t - cut) < Math.abs(best.t - cut)) best = last;
  }
  if (!best) return null;
  const after = words[best.i + 1];
  return after && after.t - best.t < 1.2 ? after.t : best.t + 0.5;
}

// The model's answer as { pitch, pauseAt, promise, why }. pauseAt is in seconds, where the pitch's
// last word ends; if the quote can't be found, just before the line the model named.
export function parseVerdict(raw, words, lines) {
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error(`the model's answer had no JSON: ${raw.slice(0, 120)}`);
  const v = JSON.parse(json);
  const why = String(v.why ?? '');
  const cut = Number(v.cut);
  if (!v.pitch || !Number.isFinite(cut) || cut < 3 || cut > (lines.at(-1)?.start ?? 0)) return { pitch: false, pauseAt: null, promise: '', why };
  const ends = endOfQuote(v.pitchEnds, words, cut);
  const pauseAt = ends != null && Math.abs(ends - cut) < 15 ? ends : Math.max(0, cut - 0.3);
  return { pitch: true, pauseAt: Math.round(pauseAt * 10) / 10, quoteFound: ends != null, promise: String(v.promise ?? '').trim(), why };
}
