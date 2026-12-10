# Breather privacy policy

_Last updated: 11 December 2026_

Breather has no server and no account. Its developer collects nothing: no analytics, no tracking, no telemetry.

## What leaves your browser

For each new YouTube video, Breather sends a request to the AI model endpoint **you** chose in its settings (OpenRouter by default, or a local server such as Ollama or LM Studio, or any other OpenAI-compatible provider):

- To find where the opening pitch ends: the video's title, channel name, the creator's chapters, and the first six minutes of captions.
- For the summary under the video: the video's title, channel name, chapters, and its full transcript. If you turn the Timeline switch off, this request isn't made.

These requests go straight from your browser to that endpoint, with the API key you entered. That provider's own privacy policy covers what it does with them. Nothing is sent to the developer of Breather.

## What's stored on your device

In the extension's local storage (`chrome.storage.local`), and never synced or uploaded:

- Your settings, including your API key. The key is only ever sent to the endpoint you configured.
- The answers and summaries for videos you've watched (up to 500 answers and 300 summaries), so a video you come back to doesn't ask the model again. You can clear them on the settings page.

## Other permissions

- **YouTube pages**: Breather reads the page and its captions to do its job, and with **No clickbait** on, it hides Shorts and end screens and changes how titles and thumbnails look. It doesn't read any other site.
- **Thumbnail images (i.ytimg.com)**: with **No clickbait** on, thumbnail requests are redirected to a frame YouTube generated from the video itself.
- **Other sites**: Breather only asks for access to another host when you set your own endpoint there, and only for that host.

Breather doesn't sell or share your data, use it for advertising, or use it for anything else beyond the features above.

## Contact

Questions: open an issue at <https://github.com/tejush1998/breather/issues>.
