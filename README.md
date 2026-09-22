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
   `https://your-domain.com/callback/spotify`.
4. Set the variables:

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

Then visit the app on `http://127.0.0.1:3000` (not `localhost`) so the
redirect URI matches.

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
    useSmokeScene.ts         Three.js scene + spring integrator
    useAmbientEnvironment.ts track → palette → CSS variables → smoke
    useMediaSession.ts       OS media controls
    usePlayerShortcuts.ts    keyboard transport
  utils/music/
    parseMusicUrl.ts         provider detection from a pasted URL
    providers.ts             the provider registry
    spotify.ts               metadata + Web Playback SDK adapter
    spotifyAuth.ts           Authorization Code + PKCE
    soundcloud.ts            Widget API engine + adapter
    artworkPalette.ts        cached canvas colour extraction
  components/
    ambient/                 smoke field and the layered background
    music/                   hero, playlist, transport, source form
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

- **loudness**, which drives march speed, brightness, turbulence and the
  column's width, so the smoke swells through a chorus and thins out in a
  breakdown;
- **onsets**, detected as the gap between a fast and a slow follower, which
  kick the springs so they overshoot and settle.

This is metadata, not audio — nothing reads a stream. Spotify publishes no
equivalent, so there the scene follows playback state instead.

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

The scene also publishes its verdict to `<html data-gfx="high|mid|low">`, and
the stylesheet uses it to shed the expensive DOM effects — backdrop blur, the
artwork bloom — on weak devices. The background deliberately contains no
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

- In-browser playback requires **Spotify Premium** and an OAuth session. This
  is the Web Playback SDK's own restriction. Without either, the playlist
  still loads and renders; the UI says what is missing instead of pretending.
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
