# Breather

**Pauses a YouTube video right where its opening pitch ends, and asks whether you want the rest.**

A lot of YouTube videos open the same way: thirty seconds or so telling you what the video is about and why you should stay ("In this video I'm going to show you…", a flash-forward, the stakes). Then, with no greeting and no pause, they cut straight into the content. You never get a moment to decide whether you actually wanted this video.

Breather gives you that moment. It finds where the pitch ends and pauses there, showing what the video promised along with two buttons: **Keep watching** or **Not for me**.

<p align="center"><img src="media/demo.gif" alt="A video plays, reaches a blue tick on the progress bar, pauses, and Breather's card asks: That was the pitch. It dives in from here. Do you want the rest?" width="820"></p>

▶ [Watch the 25-second launch video, with sound](media/breather.mp4)

### A timeline under every video

Breather also writes a short summary under each video, between the channel row and the description: two to four sentences on what the video actually argues or shows, then its sections, each with a timestamp you can click to jump there. If the creator added chapters, the sections follow them. A sponsor read gets a section of its own, so you can skip it.

<p align="center"><img src="media/timeline.jpg" alt="A video next to Breather's summary panel: a two-line summary, then four sections with timestamps. The 6:40 timestamp is highlighted, and the player has jumped to 6:40." width="820"></p>

Both features read the same captions, so turning one off doesn't stop the other. The toolbar popup has a switch for each: **Breather** for the pause, **Timeline** for the summary.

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
| Extra body fields | (none) | Optional JSON object added to every request body, such as OpenRouter's [provider routing](https://openrouter.ai/docs/features/provider-routing): `{"provider": {"order": ["fireworks"]}}`. |
| When the pitch ends | Pause and ask | Or **Show a note, keep playing**, a banner that doesn't pause. |
| "Not for me" does | Lock the video | The video stays paused under a tint until you reload the page. Or **go back** to the previous page, or **close the tab**. |

## Privacy

There's no server. Everything runs in your browser except the requests to the model endpoint you chose, two per new video: its title, channel name, the creator's chapters and the first six minutes of captions for the pause, and the whole transcript for the summary (turn the timeline off in the popup and only the first request is made). Your API key stays in the extension's local storage and is only sent to that endpoint, never to YouTube's page. Answers and summaries are cached locally (up to 500 and 300 videos) and can be cleared in the settings page.

## Notes and limits

- **Captions are needed.** Videos without captions are skipped. If captions are off, Breather briefly turns them on with the text hidden, so the player fetches them, then turns them off again. You may see the CC button flicker.
- A pitch that runs past the first six minutes isn't found. The summary reads the whole transcript: the player's caption response holds the full track, not just the opening.
- It's a model's judgment, so borderline openings (a news anchor setting up a story, a long cold open) can go either way.
- It reads YouTube's own page data, which YouTube can change at any time. If it stops working, the YouTube tab's console shows what happened under `[Breather]`.
- Live streams, ads and videos under two minutes are skipped.

## License

[MIT](LICENSE)
