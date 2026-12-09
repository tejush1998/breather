# Breather

**Pauses a YouTube video right where its opening pitch ends, and asks whether you want the rest.**

A lot of YouTube videos open the same way: thirty seconds or so telling you what the video is about and why you should stay ("In this video I'm going to show you…", a flash-forward, the stakes). Then, with no greeting and no pause, they cut straight into the content. You never get a moment to decide whether you actually wanted this video.

Breather gives you that moment. It finds where the pitch ends and pauses there, showing what the video promised along with two buttons: **Keep watching** or **Not for me**.

<p align="center"><img src="media/demo.gif" alt="A video plays, reaches a blue tick on the progress bar, pauses, and Breather's card asks: That was the pitch. It dives in from here. Do you want the rest?" width="820"></p>

▶ [Watch the 25-second launch video, with sound](media/breather.mp4)

## How it works

1. When you open a video, Breather reads its title and the captions of its first four minutes, from inside the YouTube page.
2. A language model reads them and decides whether the video opens with a pitch. If it does, the model marks where the pitch ends and copies its last few words.
3. Breather finds those words in the captions' per-word timings, so the pause falls between sentences, not mid-word. A blue tick on the progress bar marks the spot.
4. When playback reaches the tick, the video pauses and the card appears. **Not for me** takes you back to where you came from. **Keep watching** (or just pressing play) carries on.

Videos without a pitch play normally: interviews that start with the first question, trailers, lectures. Each video's answer is saved, so a video you come back to is instant, and you're asked once per video. If you start past the spot (a `?t=` link), you're not stopped later.

It costs fractions of a cent per video: about 1,500 tokens in, a few dozen out.

## Install

Breather isn't on the Chrome Web Store yet. Load it unpacked:

1. Download this repository (**Code → Download ZIP**, then unzip) or `git clone` it.
2. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder.
4. The settings page opens. Paste an API key and save.

### Choosing a model

Breather works with any OpenAI-compatible chat completions endpoint. Set these in the settings page:

| Setting | Default | Notes |
|---|---|---|
| Base URL | `https://openrouter.ai/api/v1` | OpenRouter, a local server (Ollama, LM Studio) on `localhost`, or any other provider. Other hosts ask for permission when you save. |
| Model | `z-ai/glm-5.3-flash` | Small, fast models do well. The prompt asks for a short JSON answer. |
| API key | (none) | For OpenRouter, create one at [openrouter.ai/keys](https://openrouter.ai/keys). |
| Extra headers | (none) | Optional JSON object sent with every request, for proxies that route or tag calls by header. |
| When the pitch ends | Pause and ask | Or **Show a note, keep playing**, a banner that doesn't pause. |

## Privacy

There's no server. Everything runs in your browser except one request per new video: its title, channel name, the creator's chapters, and the first four minutes of captions go to the model endpoint you chose. Your API key stays in the extension's local storage and is only sent to that endpoint, never to YouTube's page. Answers are cached locally (up to 500 videos) and can be cleared in the settings page.

## Notes and limits

- **Captions are needed.** Videos without captions are skipped. If captions are off, Breather briefly turns them on with the text hidden, so the player fetches them, then turns them off again. You may see the CC button flicker.
- A pitch that runs past the first four minutes isn't found.
- It's a model's judgment, so borderline openings (a news anchor setting up a story, a long cold open) can go either way.
- It reads YouTube's own page data, which YouTube can change at any time. If it stops working, the YouTube tab's console shows what happened under `[Breather]`.
- Live streams, ads and videos under two minutes are skipped.

## Development

There's no build step. After editing a file, click the reload arrow on the extension's card and refresh the YouTube tab.

| File | Role |
|---|---|
| `page.js` | Runs in YouTube's page: reads the video's details and its opening captions (the player's own caption response, the transcript panel, or the caption track). |
| `content.js` | Watches playback, draws the tick, and pauses and shows the card at the right moment. |
| `content.css` | The card and the tick. |
| `background.js` | Calls the model and caches answers per video. |
| `detect.js` | Builds what the model reads and turns its answer into a pause time. Shared with the test script. |
| `detect-prompt.md` | The prompt. |
| `options.html`, `options.js` | Settings. |

To try a prompt change on real captions without the browser:

```sh
yt-dlp --skip-download --write-auto-subs --sub-langs en-orig --sub-format json3 -o '%(id)s' <video url>
LLM_API_KEY=… node test/try.mjs <id>.en-orig.json3 "<title>" <duration in seconds>
```

It prints the model's answer and the words on either side of the pause. `LLM_BASE_URL`, `LLM_MODEL` and `LLM_HEADERS` work like the settings. When a change to the prompt or `detect.js` changes what an answer means, bump `VERSION` in `background.js` so saved answers are asked again.

## License

[MIT](LICENSE)
