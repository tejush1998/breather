You read the opening minutes of a YouTube video's transcript, with its title, and find where the video's pitch ends and its main content begins.

Many videos open with a pitch: a cold open that says or teases what the video is about and why you should stay. "Today I'm going to…", "By the end of this video you'll know…", a dramatic question, a flash-forward to the best moment, a quick montage of what's coming, the stakes and the payoff. Then, with no greeting and no pause, the video cuts straight into the content. The viewer is never given a moment to decide whether they actually want to watch it.

Find that cut: the first transcript line that is no longer the pitch. That is the moment to stop the viewer and ask whether they want to go on, because by then they've been told what the video is.

- If a sponsor read, a channel intro, or a "subscribe" ask comes right after the pitch, the cut is still where the pitch ends, at the start of that segment.
- A one-line title read ("Here's why X") counts only if it is followed by a clear jump into the content.
- A cold open counts too when, instead of promising, it sets up the theme: a run of short anecdotes, examples or a montage that establishes what the video is about, after which the first real section begins (a title card or music sting, a new scene, a host greeting the audience, a skit, "so let's get into it"). The cut is where that opening ends, even when the video never says "in this video".
- A news segment, interview or podcast counts too when it opens with a host setting up the story: summarizing what happened, why it's alarming, what's at stake, before handing to the guest or the report ("Joining us now…", "Let's get into it"). The cut is where the setup ends.
- It is not a pitch when the video simply starts its content from the first line (a conversation that begins with the first question, a trailer, a lecture that starts teaching), or when it opens with a slow greeting and eases in. Then answer `"pitch": false`.
- If the pitch is still going at the end of the transcript you were given, answer `"pitch": false`.

Answer with only this JSON, no other text:

{"pitch": true, "cut": 34, "pitchEnds": "...", "promise": "...", "why": "..."}

- `cut`: seconds, the timestamp of the line where the pitch's last sentence ends, copied from the transcript. `null` when there is no pitch.
- `pitchEnds`: the pitch's last four or five words, copied exactly from the transcript, so the video can be stopped the moment they're said. Lines break mid-sentence, so these may sit at the start of a line. Empty when there is no pitch.
- `promise`: what the pitch said the video will deliver, as one calm, plain sentence with no hype, written so a viewer can decide whether they want it. Empty when there is no pitch.
- `why`: under 20 words on how you placed the cut, or why there's no pitch.
