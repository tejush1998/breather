// Runs in YouTube's own page (the MAIN world), where the player's data and InnerTube config live.
// content.js asks for a video with a `breather:ask` event and gets back, as `breather:video`, its
// details and its captions, read the way YouTube's own page reads them: raw json3 events for the
// opening minutes, which keep their per-word timings for the pause, and the whole transcript in
// ~30-second chunks for the summary.
(() => {
  const KEEP_MS = 380_000; // the opening minutes are all the detection reads
  const CHUNK_SECONDS = 30;
  const pages = new Map(); // video id → { player, next }, YouTube's own responses for the watch page
  const heard = new Map(); // video id → { url, body }, the last captions the player itself fetched
  const pageFetch = window.fetch.bind(window); // ours, so our own caption requests aren't overheard

  const text = (t) => t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';

  function remember(player, next) {
    const id = player?.videoDetails?.videoId;
    if (!id) return;
    pages.set(id, { player, next: next ?? pages.get(id)?.next });
    if (pages.size > 10) pages.delete(pages.keys().next().value);
  }

  // Every navigation inside YouTube carries the new video's player and "next" responses.
  document.addEventListener('yt-navigate-finish', (e) => remember(e.detail?.response?.playerResponse, e.detail?.response?.response));

  // When captions are on, the player fetches them with a token only the page can make, and asking
  // again with the same URL comes back empty, so keep what the player itself got back. This runs
  // before YouTube's scripts, so the player gets the wrapped fetch and XHR.
  function overheard(url, body) {
    const u = new URL(url, location.origin);
    const id = u.searchParams.get('v');
    if (!u.pathname.endsWith('/api/timedtext') || !id) return;
    const first = !heard.get(id)?.body.trim();
    heard.set(id, { url: u.href, body });
    if (first && body.trim()) document.dispatchEvent(new CustomEvent('breather:captions', { detail: id }));
  }

  window.fetch = function (input, init) {
    const res = pageFetch(input, init);
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/api/timedtext')) res.then((r) => r.clone().text()).then((body) => overheard(url, body), () => {});
    return res;
  };

  // What an XHR got back as text, whichever responseType the player asked for.
  function xhrText(xhr) {
    if (xhr.responseType === '' || xhr.responseType === 'text') return xhr.responseText;
    if (xhr.responseType === 'json') return xhr.response ? JSON.stringify(xhr.response) : '';
    if (xhr.responseType === 'arraybuffer') return new TextDecoder().decode(xhr.response);
    return '';
  }

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (String(url).includes('/api/timedtext')) this.addEventListener('load', () => overheard(String(url), xhrText(this)));
    return open.call(this, method, url, ...rest);
  };

  function pageFor(id) {
    // A full page load puts the first video's responses in globals instead of a navigation event.
    if (window.ytInitialPlayerResponse?.videoDetails?.videoId === id && !pages.get(id)?.next) {
      const next = window.ytInitialData?.currentVideoEndpoint?.watchEndpoint?.videoId === id ? window.ytInitialData : undefined;
      remember(window.ytInitialPlayerResponse, next);
    }
    if (!pages.has(id)) {
      const player = document.getElementById('movie_player')?.getPlayerResponse?.();
      if (player?.videoDetails?.videoId === id) remember(player);
    }
    return pages.get(id);
  }

  async function waitForPage(id) {
    for (let tries = 0; tries < 40 && !pageFor(id)?.next; tries++) await new Promise((r) => setTimeout(r, 250));
    return pageFor(id);
  }

  function chaptersFrom(next) {
    const markers =
      next?.playerOverlays?.playerOverlayRenderer?.decoratedPlayerBarRenderer?.decoratedPlayerBarRenderer?.playerBar
        ?.multiMarkersPlayerBarRenderer?.markersMap ?? [];
    const marker = markers.find((m) => m.key === 'DESCRIPTION_CHAPTERS') ?? markers[0];
    return (marker?.value?.chapters ?? [])
      .map((c) => c.chapterRenderer)
      .filter(Boolean)
      .map((c) => ({ start: Math.floor(c.timeRangeStartMillis / 1000), title: text(c.title) }));
  }

  // The same Authorization header YouTube's page sends with InnerTube calls when signed in.
  async function sapisidHash() {
    const sid = document.cookie.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/)?.[1];
    if (!sid) return '';
    const ts = Math.floor(Date.now() / 1000);
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${ts} ${sid} ${location.origin}`));
    return `SAPISIDHASH ${ts}_${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  async function innertube(endpoint, body) {
    const cfg = window.ytcfg;
    const headers = {
      'content-type': 'application/json',
      'x-youtube-client-name': String(cfg.get('INNERTUBE_CONTEXT_CLIENT_NAME') ?? 1),
      'x-youtube-client-version': cfg.get('INNERTUBE_CLIENT_VERSION'),
      'x-origin': location.origin,
    };
    if (cfg.get('VISITOR_DATA')) headers['x-goog-visitor-id'] = cfg.get('VISITOR_DATA');
    const auth = await sapisidHash();
    if (auth) Object.assign(headers, { authorization: auth, 'x-goog-authuser': String(cfg.get('SESSION_INDEX') ?? 0) });
    const res = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ context: cfg.get('INNERTUBE_CONTEXT'), ...body }),
    });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    return res.json();
  }

  // The request behind "Show transcript", as json3-shaped events. Returns null when the video has
  // no transcript panel.
  async function fromTranscriptPanel(next) {
    const panel = next?.engagementPanels
      ?.map((p) => p.engagementPanelSectionListRenderer)
      .find((p) => p?.panelIdentifier === 'engagement-panel-searchable-transcript');
    const params = panel?.content?.continuationItemRenderer?.continuationEndpoint?.getTranscriptEndpoint?.params;
    if (!params) return null;
    const json = await innertube('get_transcript', { params });
    const search = json.actions?.[0]?.updateEngagementPanelAction?.content?.transcriptRenderer?.content?.transcriptSearchPanelRenderer;
    const events = (search?.body?.transcriptSegmentListRenderer?.initialSegments ?? [])
      .map((s) => s.transcriptSegmentRenderer)
      .filter(Boolean)
      .map((s) => ({ tStartMs: Number(s.startMs), dDurationMs: Number(s.endMs) - Number(s.startMs), segs: [{ utf8: text(s.snippet) }] }));
    const languages = search?.footer?.transcriptFooterRenderer?.languageMenu?.sortFilterSubMenuRenderer?.subMenuItems ?? [];
    return { language: languages.find((l) => l.selected)?.title ?? '', events: spoken(events) };
  }

  async function fromCaptionUrl(url) {
    const u = new URL(url, location.origin);
    u.searchParams.set('fmt', 'json3');
    const res = await pageFetch(u);
    if (!res.ok) throw new Error(`answered ${res.status}`);
    return captionEvents(await res.text());
  }

  function captionEvents(body) {
    if (!body.trim()) throw new Error('came back empty');
    return spoken(JSON.parse(body).events ?? []);
  }

  // The events with words in them, for the whole video. The player's caption response is the whole
  // track, not just the part being watched.
  function spoken(events) {
    const kept = events
      .filter((e) => e.segs?.some((s) => s.utf8?.trim()))
      .map(({ tStartMs, dDurationMs, segs }) => ({ tStartMs, dDurationMs, segs: segs.map(({ utf8, tOffsetMs }) => ({ utf8, tOffsetMs })) }));
    if (!kept.length) throw new Error('came back empty');
    return kept;
  }

  // The whole transcript as one chunk per ~30 seconds, { start, text }, for the summary.
  function chunk(events) {
    const chunks = [];
    for (const e of events) {
      const start = Math.floor(e.tStartMs / 1000);
      const words = e.segs.map((s) => s.utf8).join('').replace(/\s+/g, ' ').trim();
      if (!words) continue;
      if (!chunks.length || start - chunks.at(-1).start >= CHUNK_SECONDS) chunks.push({ start, text: words });
      else chunks.at(-1).text += ` ${words}`;
    }
    return chunks;
  }

  function trackName(tracks, url) {
    const params = new URL(url, location.origin).searchParams;
    const track = tracks.find((t) => t.languageCode === params.get('lang') && (t.kind === 'asr') === (params.get('kind') === 'asr'));
    return text(track?.name) || params.get('lang') || '';
  }

  // Auto-dubbed videos list a caption track per dub; the default audio track's first caption track
  // is the one in the original language. A human-made track in that language beats ASR.
  function originalTrack(player) {
    const list = player.captions.playerCaptionsTracklistRenderer;
    const tracks = list.captionTracks;
    const audio = list.audioTracks?.[list.defaultAudioTrackIndex ?? 0];
    const original = tracks[audio?.captionTrackIndices?.[0]] ?? tracks[0];
    return tracks.find((t) => t.kind !== 'asr' && t.languageCode === original.languageCode) ?? original;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // YouTube's caption URLs only answer the player itself (it adds a token), so the reliable way to
  // read captions is to have the player load them. This switches them on with the caption text
  // hidden (content.css hides it while <html> has the breather-quiet-cc class), waits for the
  // player's request, and switches them off again, so nothing shows on the video. When the viewer
  // has captions on, the player has already fetched them and this never runs.
  async function quietCaptions(id, track) {
    const p = document.getElementById('movie_player');
    if (!p?.setOption) throw new Error("(the player isn't ready)");
    // During an ad the captions module belongs to the ad; wait for the video itself, up to 2 minutes.
    for (let i = 0; i < 240 && p.classList.contains('ad-showing'); i++) await sleep(500);
    if (location.search.indexOf(id) < 0) throw new Error('(moved to another video)');
    const root = document.documentElement;
    root.classList.add('breather-quiet-cc');
    const since = performance.now();
    let listed = [];
    try {
      p.loadModule?.('captions');
      // Ask with the player's own track object when it lists one: on videos with dubbed audio tracks a
      // bare language code can be ignored.
      for (let i = 0; i < 12 && !(listed = p.getOption?.('captions', 'tracklist') ?? []).length; i++) await sleep(250);
      const same = (t) => t.languageCode === track.languageCode;
      const pick = listed.find((t) => same(t) && (t.kind ?? '') === (track.kind ?? '')) ?? listed.find(same) ?? listed[0];
      p.setOption('captions', 'track', pick ?? { languageCode: track.languageCode, ...(track.kind ? { kind: track.kind } : {}) });
      for (let i = 0; i < 40 && !heard.get(id)?.body.trim(); i++) await sleep(250);
    } finally {
      // Off again, which is also what the player remembers for the next video.
      p.setOption('captions', 'track', {});
      p.unloadModule?.('captions');
      setTimeout(() => root.classList.remove('breather-quiet-cc'), 1000);
    }
    const got = heard.get(id);
    if (!got?.body.trim()) {
      // Say what the browser saw, so the next failure explains itself.
      const seen = performance.getEntriesByType('resource').filter((e) => e.startTime >= since && /timedtext|caption/i.test(e.name)).length;
      const detail = got ? 'the player fetched them but got nothing back' : seen ? `the browser made ${seen} caption request${seen > 1 ? 's' : ''} Breather couldn't read` : "the player didn't fetch them";
      throw new Error(`(${detail}; the player listed ${listed.length} track${listed.length === 1 ? '' : 's'})`);
    }
    return got;
  }

  // Tries the player's own caption request, then the transcript panel, then the caption track the
  // page lists, then quietly turning captions on. Returns { language, events, chunks } (events only for
  // the opening minutes, chunks for the whole video), or null when the video has no captions.
  async function getCaptions(id, { player, next }) {
    const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
    const failures = [];
    const attempt = async (label, run) => {
      try {
        return await run();
      } catch (err) {
        failures.push(`${label} ${err.message}`);
        return null;
      }
    };
    // The player's own response, or the same request again when it wasn't in json3.
    const fromPlayer = ({ url, body }) =>
      attempt("the player's own captions", async () => ({
        language: trackName(tracks, url),
        events: new URL(url).searchParams.get('fmt') === 'json3' ? captionEvents(body) : await fromCaptionUrl(url),
      }));
    const caught = heard.get(id);
    const found =
      (caught && (await fromPlayer(caught))) ||
      (await attempt('the transcript panel', () => fromTranscriptPanel(next))) ||
      (tracks.length &&
        (await attempt('the caption track', async () => {
          const track = originalTrack(player);
          return { language: text(track.name) || track.languageCode, events: await fromCaptionUrl(track.baseUrl) };
        }))) ||
      // With captions already on, the player can ask for them while the two above are failing.
      (heard.get(id) !== caught && (await fromPlayer(heard.get(id)))) ||
      // Captions off: turn them on unseen so the player fetches them with its token, then off again.
      (tracks.length && (await attempt('quietly turning on captions', () => quietCaptions(id, originalTrack(player)).then(fromPlayer))));
    if (found) return { language: found.language, events: found.events.filter((e) => e.tStartMs <= KEEP_MS), chunks: chunk(found.events) };
    if (failures.length) throw new Error(failures.join('; '));
    return null;
  }

  document.addEventListener('breather:ask', async (e) => {
    const id = e.detail;
    const answer = (data) => document.dispatchEvent(new CustomEvent('breather:video', { detail: JSON.stringify({ id, ...data }) }));
    const page = await waitForPage(id);
    const details = page?.player?.videoDetails;
    if (!details) return answer({ error: "couldn't find this video's details on the page" });
    const video = {
      title: details.title,
      channel: details.author,
      duration: Number(details.lengthSeconds) || 0,
      live: Boolean(details.isLive || details.isLiveContent && !Number(details.lengthSeconds)),
      chapters: chaptersFrom(page.next),
    };
    if (video.live) return answer({ video, captions: null });
    try {
      answer({ video, captions: await getCaptions(id, page) });
    } catch (err) {
      answer({ video, captionsError: err.message });
    }
  });
})();
