# Ambient

An immersive music player for SoundCloud, YouTube and Spotify. Search for a
song, or paste a link — a playlist, an album, a single track or an artist —
and the room reacts to it: the artwork drives a colour palette, the palette
drives a raymarched smoke field, and playback state drives how much that
smoke moves. Your own playlists, liked songs and listening history live in
the app, so nothing needs pasting twice.

Nuxt 4 · Vue 3 · TypeScript · TailwindCSS v4 · Nuxt UI · GSAP · Three.js · VueUse · Bun

---

## Setup

```bash
bun install
bun run dev
```

SoundCloud links work immediately — they need no credentials. Search and
YouTube links need a YouTube API key, and Spotify needs its own
configuration; both are below.

## Spotify configuration

Copy `.env.example` to `.env` and fill it in.

1. Create an app at <https://developer.spotify.com/dashboard>.
2. Enable **Web API** and **Web Playback SDK** for it.
3. Add the redirect URI. Spotify no longer accepts `localhost`, so use the
   loopback address:

   ```
   http://127.0.0.1:3000/callback/spotify
   ```

   Add your production URL the same way, e.g.
   `https://your-domain.com/callback/spotify`. Match the port to the one you
   actually run on — the URI has to match exactly.
4. While the app is in development mode, Spotify only allows accounts you have
   listed under **Settings → User Management** to sign in. Add your own, or
   the sign-in fails at Spotify's end with no explanation on our side.
5. Set the variables:

   ```env
   NUXT_PUBLIC_SPOTIFY_CLIENT_ID=...   # public by design (PKCE)
   NUXT_SPOTIFY_CLIENT_SECRET=...      # server only, never exposed
   ```

The client **secret** is only ever read inside `server/`. It powers the
Client Credentials flow so a listener can browse a public playlist without
signing in. The client **id** reaches the browser because the Authorization
Code + PKCE flow requires it — that flow uses no secret.

If the secret is absent, playlist metadata falls back to the listener's own
token once they connect Spotify.

## YouTube configuration

In-app search and YouTube links need a Google API key for the **YouTube
Data API v3**. The YouTube IFrame Player API can play a known video, but it
cannot search, enumerate a playlist or identify videos that prohibit
embedding. All of that is therefore fetched server-side.

1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project and enable **YouTube Data API v3**.
3. Go to **APIs & Services → Credentials**, create an API key, and restrict it
   to YouTube Data API v3 if desired.
4. Add it to the local `.env` file:

   ```env
   NUXT_YOUTUBE_API_KEY=your-google-api-key
   ```

Restart Nuxt after changing `.env`. This key is server-only and is never sent
to the browser. YouTube playback itself does not require a listener account.

**Quota.** A key gets 10,000 units a day. A search costs 100 of them; opening
a video, playlist or channel costs one or a few. That is roughly a hundred
searches a day, which is why search runs when you press Enter rather than as
you type, and why the server keeps every answer for six hours — repeating a
search, or paging back through one, costs nothing. When the quota runs out
the app says so; it resets at midnight Pacific time, and SoundCloud links keep
working meanwhile.

### Why the loopback IP matters

Spotify rejects `localhost` outright and requires HTTPS everywhere else, so
the only origin that can complete a sign-in locally is the literal
`http://127.0.0.1:PORT`. `localhost` and `127.0.0.1` are *different origins*,
and the PKCE verifier lives in `sessionStorage`, which belongs to one origin —
so the flow has to start and finish on the same one.

Two things follow:

- `devServer.host` is pinned to `127.0.0.1`, so the registered redirect URI is
  actually reachable. Open the URL Nuxt prints; `localhost` will not serve.
- If you do reach the app on `localhost` anyway (a proxy, a tunnel, a changed
  host), connecting moves the page to `127.0.0.1` first and resumes there,
  carrying the playlist you were opening with it.

Anything that is neither HTTPS nor a loopback address — a LAN address, a plain
HTTP tunnel — cannot complete a sign-in at all. The app says so up front
rather than sending you to a Spotify error page.

## Scripts

```bash
bun run dev        # dev server
bun run typecheck  # vue-tsc across app, server and shared
bun run build      # production build
bun run preview    # serve the production build
```

## How it fits together

```
app/
  composables/
    useMusicPlayer.ts        central player state — the single source of truth
    useLibrary.ts            playlists, liked songs, history — local, validated
    useBrowse.ts             the search / library / history panel
    useMusicSearch.ts        search results, cached per query and type
    useTrackActions.ts       every song's menu: queue, playlists, like, artist
    usePlaylistPrompt.ts     the name-a-playlist dialog
    useAmbientField.ts       Three.js renderer + spring integrator, one per page
    useAmbientEnvironment.ts track → palette → CSS variables → scene
    useLiveAudio.ts          live listening: tab capture → analyser → scene
    useSpotifyAccount.ts     reactive mirror of the Spotify connection
    useScenePreference.ts    which background, persisted
    usePlayerView.ts         normal / cinema / zen
    useMediaSession.ts       OS media controls
    usePlayerShortcuts.ts    keyboard transport
  plugins/
    spotify-resume.client.ts restarts sign-in after an origin hop
  utils/music/
    parseMusicUrl.ts         what a pasted link is: provider, kind, id
    openLink.ts              short links, error wording, reading a link
    providers.ts             the provider registry
    spotify.ts               metadata + Web Playback SDK adapter
    spotifyAuth.ts           Authorization Code + PKCE
    pendingSource.ts         the link a sign-in interrupted
    soundcloud.ts            Widget API engine + adapter
    waveform.ts              SoundCloud's published amplitude envelope
    liveAudio.ts             beat, tone and loudness detection (pure)
    artworkPalette.ts        cached canvas colour extraction
  utils/ambient/
    device.ts                the graphics budget and its ladder
    shaders.ts               one definition per WebGL scene
    scenes.ts                the scene registry
  components/
    ambient/                 the scenes and the layered background
    music/                   hero, playlist, transport, source form, account
    music/browse/            search, library, playlist detail, history
server/api/music/
  spotify/playlist.get.ts    normalized metadata, secret stays here
  youtube/search.get.ts      songs, playlists and artists
  youtube/{video,playlist,channel}.get.ts
  resolve.get.ts             follows short links, allowlisted hosts only
  artwork.get.ts             CORS read-through for palette sampling
shared/
  types/music.ts             the normalized models
  music/normalizeSpotify.ts  the only place Spotify's JSON shape is known
  music/normalizeYouTube.ts  the same for YouTube, plus title clean-up
```

The UI never sees a provider's raw response, and never calls a provider
directly. Components read `useMusicPlayer()`; the store talks to a
`PlaybackAdapter`; each adapter owns one provider's quirks.

### Two clocks

Audio position is deliberately kept out of Vue's reactivity graph. The
progress bar pulls `getPositionMs()` from a `requestAnimationFrame` loop and
writes a CSS custom property, so a playing track causes no re-renders. The
store separately publishes `positionMs` at most once per second, which is all
the time labels and the Media Session need.

The same split applies to the scene: colour, speed, intensity, turbulence and
width are *targets* the music layer writes, and spring integrators inside the
Three.js render loop chase them.

### How the scene reacts to the music

SoundCloud publishes the amplitude envelope of every track as JSON — the same
data its own player draws a waveform from. `useAmbientEnvironment` samples it
at the playhead 20 times a second, normalises it against that track's own
dynamic range, and feeds two signals to the scene:

- **loudness**, from a heavily smoothed follower. It drives march speed,
  turbulence and the column's width, so the smoke swells through a chorus and
  thins out in a breakdown.
- **onsets**, from the gap between a fast-attack follower and the slow one.
  They kick the springs so they overshoot and settle.

Two rules keep this from reading as a strobe:

1. **An onset moves the smoke; it barely lights it.** Nearly all of a hit goes
   into speed, turbulence and width, and only a token amount into brightness.
   The transient term is also hard-clamped, so a run of close onsets cannot
   stack into a flash.
2. **Brightness is on a short leash.** It has to stay legible behind a track
   list, so the whole range is narrow and the loud end is capped.

The detector's threshold and its 150 ms refractory period were picked by
running the real follower maths over real SoundCloud envelopes rather than by
eye. They land at roughly one accent per second on music and fewer on speech;
the earlier settings fired six times a second, which the scene read as
continuous agitation.

A heavily compressed master has a narrow envelope, so the per-track
normalisation has a floor on how far it may stretch — otherwise an
already-loud track reads as loud *everywhere*.

This is metadata, not audio — nothing reads a stream. Spotify publishes no
equivalent, so there the scene follows playback state instead.

### Live listening

No provider hands its audio to an embedding page — YouTube's player and
SoundCloud's widget are both cross-origin iframes — so the envelope above is
the most any provider offers, and YouTube offers nothing at all. Live
listening closes that gap the only honest way the browser allows: the
listener shares this tab, and the app analyses what the tab is already
playing.

Turn it on from the background menu (Chrome or Edge on a computer). Once on
it belongs to the tab rather than to a provider, so it drives the scene for
whatever plays, and it outranks the envelope: live analysis lands on the
beat, while the envelope is a coarse summary of the track.

What is and is not captured:

- **audio only.** A screen share has to ask for video, so the picture track is
  stopped the moment it arrives and never read;
- **this tab only.** `preferCurrentTab` offers just this one; system audio and
  other tabs are excluded;
- **never a microphone, and nothing leaves the device.** The stream goes into
  an `AnalyserNode` and nowhere else — nothing is recorded, stored or sent.
  Stop it from the switch or from the browser's own sharing bar.

The analysis (`utils/music/liveAudio.ts`) is pure, so it was tuned offline
against rendered music with known beat times rather than by eye. It produces
three signals at three time scales:

- **Beats.** Third-octave filterbank → log spectral flux, compared against
  the spectrum ~24ms earlier and its neighbouring bands (so vibrato and
  glides are not mistaken for notes) → an adaptive threshold (mean + 2.4 ×
  deviation over ~1s) → peak picking with a 115ms refractory period. Bass
  bands weigh most and the top octaves least, so a busy hi-hat pattern does
  not become continuous agitation. Onsets driven by a low end that matters
  in the mix are tagged as kicks and get the full pulse.
- **Tone.** Bass, mids and treble each against their own recent average,
  −1 → 1. Zero-mean by construction, so it changes how the scene *moves*
  without changing how it looks on average: bass swells the column, treble
  churns it, mids lift it a shade. This is what keeps the scene alive between
  beats.
- **Loudness.** RMS against the 10th and 95th percentiles of a loudness
  histogram that forgets over ~25s — the live counterpart of the envelope's
  per-track floor and ceiling. Percentiles, not peak followers: a fade-in
  once defined "quiet" as near-silence and made the rest of the song read as
  loud. A weak prior means a quiet intro reads as quiet before anything
  louder has been heard.

Everything is normalised against the music, because the player's volume
scales the captured signal. On the test material:

| Material | Beat recall | Stray beats | Detection latency |
| --- | --- | --- | --- |
| House, 124 bpm | 99% of kicks | 3 in 64s | 31 ± 6 ms |
| Same, at 8% volume | 99% | 0 | 31 ± 5 ms |
| Hip-hop, syncopated | 100% of kicks and snares | 1 | 25 ± 5 ms |
| Acoustic plucks | 100% | 0 | 27 ± 5 ms |

A sustained pad produces no beats, and the plucks produce no false kicks.

FFT size is the latency trade: 1024 is ~10ms quicker but starts triggering
on sustained pads; 4096 is ~20ms slower for nothing. It is 2048.

Beats and tone go from the analyser straight to the scene at display rate.
Only loudness passes through the 20Hz loop, into the same followers the
envelope uses.

### Timing

The scene used to take ~100ms to respond to a pulse at 60fps, and because
its springs advanced once per rendered frame, 200ms at 30fps and 250ms at
24fps — the rungs the quality ladder gives weaker devices. At 120bpm that is
halfway to the next beat, which is what "not in time with the music" was.

Two changes fixed it:

- **The springs integrate at a fixed 60Hz**, advanced by real elapsed time,
  so they behave identically on every rung.
- **A beat is a hit with a near-instant attack** and a ~140ms release, rather
  than a velocity kick a spring needed six steps to turn into motion. It peaks
  within a frame — 17–42ms across all rungs — and its pinch is applied to the
  column's width directly, so the part of a hit that must land on the beat
  does.

Because the envelope path's 120ms look-ahead was partly covering the old
response lag, it is now 40ms; anything more would put SoundCloud's hits
ahead of the sound.

### Backgrounds

Five scenes, chosen from the sparkles control in the header (and on the
empty state, where the scene *is* the experience). The choice is remembered.

| Scene | What it is |
| --- | --- |
| Smoke | The original raymarched column of haze. |
| Neural | Filaments that thicken and sweep with the music. |
| Orb | A ring of light that breathes, turns and ripples with the beat. |
| Galaxy | A slow drift through a star field, deliberately untouched by the music. |
| Typography | The artist's name cut out of the current cover. |

Neural and Typography are ports of Inspira UI's `bg-neural` and `video-text`.
They were ported rather than installed, because installing them would have
meant: a second WebGL library (`ogl`) next to three.js, a second renderer and
render loop, a `devicePixelRatio`-sized buffer, window-wide `pointermove` /
`touchmove` / `click` listeners, and a scroll-position read — none of which
belongs behind a music player, and most of which is the exact cost this
project spent a long time removing.

Ported into the existing engine, both inherit the quality ladder, the pixel
budget, the visibility pausing and the beat springs for free. Changes worth
knowing:

- **Neural** drops the pointer and scroll inputs. Its focus drifts on its own
  and the music decides how hard it bites. Its layer count is a uniform, its
  colour comes from the artwork palette, and it samples a wider window than
  the original — across a whole viewport the original's slice reads as a few
  large smudges rather than as filaments.
- **Typography** keeps the SVG text-mask technique and swaps the remote video
  for artwork that is already loaded, so the type is filled by the record it
  belongs to and nothing extra is streamed or decoded. Pass `videoSrc` to the
  component to use a video instead.

Orb is a port of Vue Bits' `Orb` by David Haz, used under its MIT + Commons
Clause licence (the full notice is in `app/utils/ambient/shaders.ts`, next to
the shader). The original is a standalone component with its own WebGL 2
context, render loop, ResizeObserver and window-wide pointer listeners; here
it is one more fragment shader in the shared renderer. The pointer did four
things to it — woke it, leaned it, turned it and, on a click, pulsed it with
an echo ring — and the music now does all four:

- **Breath.** Loudness sets how large it sits; each beat swells it out and
  lets it ease back, and with live listening the bass line moves it between
  beats.
- **Turn.** The colours chase round the rim and the highlight orbits the other
  way, on the same clock that surges the smoke on every beat; each beat also
  throws the colours forward through `surge`, the integral of the glide, so
  the push is a curve rather than a jump.
- **Lean and tilt.** The rim leans towards a direction that wanders on its
  own, deeper on the beat, and the plane it is drawn on sways slowly.
- **Echoes.** Each strong beat (a kick or a hard accent, at most one every
  380 ms) leaves the rim as a ring of light. Up to three are in flight, so a
  ripple is still travelling when the next one leaves.

The beat reaches the ring through the **glide**, and getting there took two
misses. On the swell alone, as Neural takes it, nothing visibly moved until
~50 ms after a kick was confirmed and the zoom was largest at ~220 ms: it read
as running behind the song. On the hit, barely softened, it landed on time but
zoomed at up to 2% of its size a frame and snapped straight back. The glide is
two stages — a 25 ms lowpass to take the one-frame edge off the hit, then a
follower that rises over ~100 ms and lets go over ~400 ms. A first-order rise
is already moving in its first frame, so on a test groove through the real
detector, field and shaders the zoom starts 33 ms after the kick, as early as
the sharp version, at a third of its speed and a fifth of its jolt. Light stays
on the swell. Live tone reaches the scenes smoothed over ~120 ms, or every kick
would also jolt the ring through the bass.

The original's echo — full strength, on the rim, the moment it fires —
stepped the whole frame's brightness by 5% in one frame, eight times what a
beat does to the smoke. Here it is born just outside the rim, clear of its
glow, fades in on an S-curve that leaves zero with zero slope, and is softer.

Measured the same way: the orb's motion starts 33 ms after each kick and is
near its peak by 50 ms; the beat stands out of its own motion 3.4× (the
smoke's: 2.4×); its zoom moves at most 0.6% of its size a frame; and its
frame-to-frame roughness on a beat is under two-thirds of the smoke's.

Galaxy is a port of Vue Bits' `Galaxy`, by the same author and under the same
licence (notice in the same file). It is the one scene the music does not
move: no beat, loudness or tone reaches it. It runs on the field's plain clock
(`clock`, a quarter speed for reduced motion), slower than the original — the
flight towards the viewer, the turn and the twinkle at 0.4×, 0.2× and 0.5× its
rates — and only the view's exposure (zen opens it up) changes its brightness.

It is also the one scene that draws *things* rather than a full-screen pass.
The original evaluates 36 stars at every pixel, so it first ran here inside
the pixel budget like the other passes and was upscaled ~2.3× on a retina
screen, which blurred every star; and it samples its stars rather than
drawing them, so a moving star brightened and dimmed as it crossed pixel
centres and its flare rays broke into dots. Now each star is an instanced quad
at the device's own resolution (up to 2×), computed with the original's maths
per star, sized to where its light is still visible, with its peak softened to
half a pixel and its rays widened to a pixel and dimmed to match. A scene can
do this through `vertex`, `createGeometry` and `pixelRatio` on its definition;
it is then drawn additively over the cleared base colour.

Measured against the old pass: 0.41 sprite fragments per screen pixel on
average, of ~25 operations each, where the pass ran ~4,000 per pixel — about
25× less pixel work even at the 6× resolution. Frame-to-frame flicker is down
by 40%, the share of light in crisp cores nearly doubled, and the music still
changes none of its pixels. The ladder lowers its pixel ratio (2 → 1) and
drops the faintest stars on weaker rungs.

Switching between the shader scenes rebuilds a material and reuses the GL
context, so it costs no context creation and never has two contexts alive at
once. Switching to or from Typography crossfades the components. Either way
the swap happens while the canvas is invisible.

### Black-and-white artwork

A monochrome cover gets a monochrome room. The two ends of the gradient are
given a barely-there temperature split — one cool, one warm — so the scene
keeps depth instead of reading as a flat grey wash, but no hue the artwork
does not have is invented.

Detection is the score-weighted chroma of the dominant colours, not a test
that every one of them is grey: JPEG chroma noise or a single coloured logo
is enough to disqualify a genuinely monochrome cover otherwise.

`normalizeForAmbient` also refuses to raise saturation on a near-neutral
colour. Every shade of grey reports a hue of 0°, so forcing saturation onto
one turns grey into red.

### Views

| View | What it is |
| --- | --- |
| default | Hero, playlist and transport bar. |
| cinema | Browser fullscreen. The playlist steps aside and the current track takes the middle of the screen, with a travelling outline around the cover. |
| zen | Everything hides so the scene can be watched on its own. A small floating transport fades out when idle and comes back on hover. |

`usePlayerView` owns the state. Fullscreen is read from the document rather
than stored, so leaving with Escape keeps the UI honest, and Escape also
leaves zen — which otherwise hides its own way out.

The move into cinema is a GSAP **Flip**: the hero's position is captured
synchronously before Vue touches the DOM, then animated to its new place with
`scale`, so the whole transition stays on the compositor.

The departing playlist is measured in that same synchronous pass and pinned
to the spot it already occupies before it animates away. Without that it stays
a flex child while the grid becomes a single centred column, and the browser
visibly squeezes it narrower on its way out — a reflow, not an animation. A
leave hook is too late to measure it: by then the new layout already applies.

The cover's outline is a conic gradient on a square that simply rotates,
masked down to a hairline band. The gradient rasterises once and only
`rotate` animates — no repaint, no filter, no SVG stroke animation.

Because the vignette and the brightness ceiling exist to protect the UI, both
lift when the UI does: zen opens the scene up, cinema sits between the two.

### Performance

The scene runs on a quality ladder. Each rung fixes a **pixel budget**, a
raymarch step count, a wave-octave count and a frame cap:

| Rung | Buffer | Steps | Waves | FPS |
| --- | --- | --- | --- | --- |
| 0 | 900k px | 44 | 3 | 60 |
| 1 | 620k px | 36 | 2 | 60 |
| 2 | 420k px | 28 | 2 | 30 |
| 3 | 260k px | 20 | 1 | 30 |
| 4 | 150k px | 14 | 1 | 24 |

Two things pick a rung. Hardware hints (mobile, core count, `deviceMemory`)
set a hard ceiling up front, because a phone's GPU can be far slower than its
CPU suggests. Then a controller watches realised frame periods and moves
*down* when the device cannot hold the target, pinning the ceiling so it never
returns to a rung that failed.

Resolution comes from that pixel budget rather than `devicePixelRatio`. A soft
volumetric effect gains nothing from a retina buffer: on a Retina laptop the
scene renders about 12% of the native pixel count, and at 4K about 7%.

Step counts are **uniforms**, not `#define`s, so changing quality never
recompiles a shader.

The budget is published to `<html data-gfx="high|mid|low">`, and the
stylesheet uses it to shed the expensive DOM effects — backdrop blur, the
artwork bloom — on weak devices. It is owned by the device, not by the
renderer: the typographic scene has no WebGL at all, but the page's CSS still
needs to know what the hardware can afford. The background deliberately contains no
`filter: blur()`, no `mix-blend-mode` and no grain overlay: each costs a
full-viewport compositor pass per frame, and the shader already produces its
own grain.

## Keyboard

| Key | Action |
| --- | --- |
| `Space` | play / pause |
| `←` `→` | seek ∓5s (`Shift` for 30s on the focused bar) |
| `↑` `↓` | volume |
| `N` / `P` | next / previous |
| `M` | mute |
| `/` or `⌘K` / `Ctrl K` | open search |
| `Esc` | close the search panel |

Shortcuts are suppressed while typing in an input, textarea or
contenteditable.

## Finding music

**Search** (the magnifier, `/` or `⌘K`) looks for songs, playlists and
artists on YouTube. Music videos are preferred, and titles are tidied —
"Artist - Song (Official Video) [HD]" reads as *Song* by *Artist* — while
labels that matter, such as "(Live)" or "(Remastered 2011)", are kept. Any
search box also accepts a link, which opens it instead.

**Links** — paste one anywhere a search goes:

| | Accepted |
| --- | --- |
| SoundCloud | a track, a set or album, an artist profile (their latest tracks); `on.soundcloud.com` short links |
| YouTube | a video, a playlist, a channel (`/@handle`, `/channel/…`, `/c/…`, `/user/…`) — its popular uploads, or its albums when it has no uploads; `youtu.be`, Shorts, mobile and YouTube Music links |
| Spotify | a playlist, an album, a track, an artist; `spotify:` URIs and `spotify.link` short links |

Apple Music, Deezer, Tidal and other services cannot be played here; the app
names the service and suggests searching for the song instead.

**Every song** has a menu: play next, add to the queue, add to a playlist
(or a new one), like, play more by the artist (SoundCloud and YouTube), open
it on its own site. Queues may mix
providers — a SoundCloud set with a YouTube video added after it plays
through as one.

**Library** — playlists you make (rename, reorder by dragging, delete with
undo), **Liked songs**, and links you opened recently. **History** lists
what you played, grouped by day, and can be played back as a queue.

## Provider limitations

**Spotify**

- **The Web API itself now requires the app owner to have Spotify Premium.**
  Not just playback — reading a playlist too. A free account gets `403` on
  every call, including the server-side Client Credentials flow, because the
  check is on the account that owns the app rather than on the token. There is
  no code-side workaround; SoundCloud is the path that works without it.
- In-browser playback additionally requires **Spotify Premium** on the
  listening account and an OAuth session — the Web Playback SDK's own
  restriction. Without either, the playlist still loads and renders; the UI
  says what is missing instead of pretending.
- Development mode allows five allowlisted listeners and one client id per
  developer. Every listener must be added under Settings → User Management.
- Because a Spotify link can never play without a connected account, the URL
  field says so as soon as it recognises one, and the connection is reachable
  from the header at any time — not only from an error. Connecting mid-paste
  keeps the link and finishes loading it on the way back.
- Playlists owned by Spotify itself (editorial and algorithmic ones such as
  Discover Weekly) are not readable by third-party apps created after
  November 2024. User-created public playlists work.
- Podcast episodes and local files in a playlist are skipped — the SDK cannot
  play them.
- Playlists are read up to 500 tracks; the UI says so when it truncates.
- **Artist links may be refused.** An artist has no playlist of its own, so
  the app asks Spotify for their top tracks — an endpoint Spotify's
  [February 2026 Development Mode changes](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
  restrict. When Spotify says no, the app says why and suggests one of their
  albums, or searching for them here.

**SoundCloud**

- Playback runs through the official SoundCloud Widget, which streams from
  SoundCloud and counts the play for the artist. Every track links back to its
  permalink, and every artist to theirs.
- SoundCloud's public API registration has been closed for years, so the
  widget is also the metadata source. Very large sets hydrate in batches and
  may briefly show fewer tracks.
- Monetized tracks are not streamable in every region. When a track is
  accepted but the playhead never moves, it is marked unavailable and skipped;
  after three in a row the player stops and says so.
- Lists on a profile — likes, reposts, the albums or sets page — are not one
  playlist, so they are refused with a hint: open one set, or paste the
  profile itself for the artist's latest tracks.
- The amplitude envelope that drives the reactive scene is SoundCloud-only.

**YouTube**

- Search, video, playlist and channel reads all spend the key's daily quota —
  see [YouTube configuration](#youtube-configuration).
- Videos whose owners disallow embedding, and live streams that have not
  started, are marked unavailable rather than failing on play.
- A channel link plays its popular uploads. Auto-generated "- Topic" channels
  have no uploads, so their albums are played instead; search leaves out
  channels with nothing to play.
- The video plays in the cover slot and must stay on screen and unobscured,
  per YouTube's terms; nothing is drawn over it.
- YouTube publishes no loudness data, so without live listening the scene
  follows playback state. Its thumbnail still lights the room: drawn into a
  32 × 18 canvas and stretched by the GPU, which is a blur without a
  `filter: blur()` pass. It is skipped on the Typography scene, which is
  already made of the artwork.

**Live listening**

- Chromium on desktop only. Firefox and Safari accept a tab share but return
  no audio, so the control says so instead of offering a switch that cannot
  work. Mobile browsers cannot share a tab at all.
- If "Also share tab audio" is left off in the browser's prompt, the share
  carries no sound; the app says so and stops. If a share goes silent while
  music plays, it says that too.
- Capture adds a little latency of its own — typically tens of milliseconds —
  on top of the detector's. The scene is tuned to land just after the sound,
  never ahead of it.

For calibration, append `?visualizerDebug=1` to the URL under `bun run dev`.
The panel shows the filterbank, the novelty curve against its threshold, each
confirmed beat (tall = kick), loudness against its floor and ceiling, the
three tone signals, and beats per minute over the last ten seconds — which on
music should sit near the tempo or a simple multiple of it.

No integration downloads, proxies or extracts provider audio. Live
listening analyses only what this tab is already playing, locally, and only
once the listener has shared it.

## Persistence

Everything stays in this browser's `localStorage`; there is no account and no
server-side copy.

- **Preferences** — volume, mute, shuffle, repeat.
- **The queue** — an untouched link is kept as a pointer and fetched again on
  load, so it is never stale. A queue you edited, or built in the app, is
  kept as it is (up to 500 tracks), along with the song that was cued.
- **Library** (`ambient:library`) — up to 200 playlists of 1,000 songs each,
  and 2,000 liked songs.
- **Activity** (`ambient:activity`) — the last 200 songs played, 20
  searches and 20 opened links.

Songs are stored as metadata only — title, artist, artwork URL, link — never
audio. Everything read back is validated, so a damaged entry is dropped
rather than breaking the app, and other open tabs stay in sync. Clearing site
data erases the library: **Back up** in the Library saves it as a JSON file,
and **Restore** merges one back in.
