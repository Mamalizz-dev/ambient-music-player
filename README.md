# Ambient

An immersive player for Spotify and SoundCloud playlists. Paste a playlist
link and the room reacts to it: the artwork drives a colour palette, the
palette drives a raymarched smoke field, and playback state drives how much
that smoke moves.

Nuxt 4 · Vue 3 · TypeScript · TailwindCSS v4 · Nuxt UI · GSAP · Three.js · VueUse · Bun

---

## Setup

```bash
bun install
bun run dev
```

SoundCloud works immediately — it needs no credentials. Spotify needs the
configuration below.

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

YouTube playlist links need a Google API key for the **YouTube Data API v3**.
The YouTube IFrame Player API can play a known video, but it cannot reliably
enumerate a playlist or identify videos that prohibit embedding. Playlist
metadata is therefore fetched server-side.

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
    useAmbientField.ts       Three.js renderer + spring integrator, one per page
    useAmbientEnvironment.ts track → palette → CSS variables → scene
    useSpotifyAccount.ts     reactive mirror of the Spotify connection
    useScenePreference.ts    which background, persisted
    usePlayerView.ts         normal / cinema / zen
    useMediaSession.ts       OS media controls
    usePlayerShortcuts.ts    keyboard transport
  plugins/
    spotify-resume.client.ts restarts sign-in after an origin hop
  utils/music/
    parseMusicUrl.ts         provider detection from a pasted URL
    providers.ts             the provider registry
    spotify.ts               metadata + Web Playback SDK adapter
    spotifyAuth.ts           Authorization Code + PKCE
    pendingSource.ts         the link a sign-in interrupted
    soundcloud.ts            Widget API engine + adapter
    artworkPalette.ts        cached canvas colour extraction
  utils/ambient/
    device.ts                the graphics budget and its ladder
    shaders.ts               one definition per WebGL scene
    scenes.ts                the scene registry
  components/
    ambient/                 the scenes and the layered background
    music/                   hero, playlist, transport, source form, account
server/api/music/
  spotify/playlist.get.ts    normalized metadata, secret stays here
  artwork.get.ts             CORS read-through for palette sampling
shared/
  types/music.ts             the normalized models
  music/normalizeSpotify.ts  the only place Spotify's JSON shape is known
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

### Backgrounds

Three scenes, chosen from the sparkles control in the header (and on the
empty state, where the scene *is* the experience). The choice is remembered.

| Scene | What it is |
| --- | --- |
| Smoke | The original raymarched column of haze. |
| Neural | Filaments that thicken and sweep with the music. |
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

Switching between the two shader scenes rebuilds a material and reuses the GL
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

Shortcuts are suppressed while typing in an input, textarea or
contenteditable.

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
- Short `on.soundcloud.com` links cannot be resolved — paste the full URL.
- The amplitude envelope that drives the reactive scene is SoundCloud-only.

Neither integration downloads, proxies or extracts provider audio.

## Persistence

`localStorage` holds volume, mute, shuffle and repeat, plus a pointer to the
last playlist (`{ provider, kind, id, url }`) which is refetched on load.
Playlist contents are never persisted.
