// Runs the detection prompt on a saved json3 caption file, the way the extension would.
//   LLM_API_KEY=… node test/try.mjs <captions.json3> "<title>" <duration seconds>
// LLM_BASE_URL (default OpenRouter), LLM_MODEL, LLM_HEADERS and LLM_BODY (JSON objects) work as in the settings.
import { readFileSync } from 'node:fs';
import { describe, linesFrom, parseVerdict, wordsFrom } from '../detect.js';

const [file, title, duration] = process.argv.slice(2);
const words = wordsFrom(JSON.parse(readFileSync(file, 'utf8')).events ?? [], Number(duration));
const lines = linesFrom(words, Number(duration));
const prompt = readFileSync(new URL('../detect-prompt.md', import.meta.url), 'utf8');
const video = { title, channel: '', duration: Number(duration), chapters: [] };

const started = Date.now();
const { LLM_BASE_URL = 'https://openrouter.ai/api/v1', LLM_MODEL = 'z-ai/glm-5.3-flash', LLM_API_KEY, LLM_HEADERS = '{}', LLM_BODY = '{}' } = process.env;
const res = await fetch(`${LLM_BASE_URL.replace(/\/+$/, '')}/chat/completions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${LLM_API_KEY}`, ...JSON.parse(LLM_HEADERS) },
  body: JSON.stringify({
    model: LLM_MODEL,
    temperature: 0.2,
    reasoning_effort: 'low',
    ...JSON.parse(LLM_BODY),
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: describe(video, lines) },
    ],
  }),
});
if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
const raw = (await res.json()).choices[0].message.content;
const v = parseVerdict(raw, words, lines);
console.log(`${title}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
if (!v.pitch) console.log(`  no pitch\n  why: ${v.why}`);
else {
  const said = (a, b) => words.filter((w) => w.t >= a && w.t < b).map((w) => w.w).join(' ');
  console.log(`  pause at ${v.pauseAt}s${v.quoteFound ? '' : ' (quote not found, line start)'}: ${v.promise}\n  why: ${v.why}`);
  console.log(`  … ${said(v.pauseAt - 6, v.pauseAt)}  ‖PAUSE‖  ${said(v.pauseAt, v.pauseAt + 6)} …`);
}
