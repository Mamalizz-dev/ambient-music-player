# Senior Frontend Rebuild — Immersive Music Player

You are working on an existing **Nuxt 4 + Vue 3 + TypeScript + TailwindCSS** music-player project.

The current player has a visually interesting Three.js smoke background, but the actual music/player experience is currently a placeholder with hardcoded tracks.

I want you to **rebuild the music-player experience properly**, not just patch the existing UI.

Your job is to inspect the existing project first, understand its architecture, then implement the new system in a production-quality way.

---

# 1. Core stack

Use the project's existing stack:

* Nuxt 4
* Vue 3
* `<script setup lang="ts">`
* TypeScript
* TailwindCSS
* Nuxt UI if already installed
* GSAP
* Three.js
* VueUse where useful
* Bun

Do NOT introduce unnecessary libraries.

You may use VueUse composables when they genuinely improve the implementation, especially for:

* keyboard shortcuts
* media/session state
* event listeners
* resize handling
* debouncing/throttling
* visibility detection
* browser APIs

Keep the architecture understandable.

---

# 2. IMPORTANT: inspect the existing project first

Before modifying anything:

1. Inspect the repository structure.
2. Find the current music player page/component.
3. Find the Three.js smoke implementation.
4. Find all existing GSAP logic.
5. Find existing composables/stores.
6. Find existing UI components.
7. Check whether Nuxt UI is already configured.
8. Check package.json/bun configuration.
9. Check how assets are currently handled.
10. Identify what should be preserved versus replaced.

Do NOT blindly rewrite the entire project.

The existing **Three.js smoke background is the main visual foundation that should remain**, but its interface should be refactored so it can react to the currently playing track.

---

# 3. Product concept

The final experience should feel like a **premium immersive music player**, not a generic HTML audio player.

Think:

* Spotify-quality playlist usability
* cinematic visual atmosphere
* album-art-driven environment
* subtle glass UI
* smooth GSAP transitions
* reactive Three.js smoke
* strong typography
* excellent spacing
* keyboard support
* responsive layout
* desktop-first immersive experience
* mobile still usable

The result should feel like a real music application.

Avoid:

* excessive glassmorphism
* giant empty areas
* unnecessary gradients
* excessive borders
* cheap-looking animations
* huge buttons
* random floating UI
* AI-generated dashboard aesthetics
* excessive shadows
* animations on every element

The visual system should feel intentional.

---

# 4. Main user flow

When there are no tracks:

Show an elegant empty state.

The user should be able to enter either:

* Spotify playlist URL
* SoundCloud playlist/set URL

Example:

"Paste a playlist"

[ Spotify / SoundCloud URL input ]

[ Load playlist ]

The input should automatically detect the provider.

Do not make the user select Spotify/SoundCloud manually unless that is useful for error handling.

Validate the URL.

Examples:

Spotify:

https://open.spotify.com/playlist/...

SoundCloud:

https://soundcloud.com/.../sets/...

Invalid URLs should produce a clean inline error.

Do not use alert().

---

# 5. Provider architecture

DO NOT tightly couple the UI to Spotify or SoundCloud.

Create a provider abstraction.

Conceptually:

```ts
interface MusicProvider {
  parseUrl(url: string): ParsedMusicUrl | null

  getPlaylist(url: string): Promise<MusicPlaylist>

  getTrack(id: string): Promise<MusicTrack>

  createPlayer(): MusicPlayerAdapter
}
```

You may improve this interface based on the actual project.

Create normalized internal models.

For example:

```ts
interface MusicTrack {
  id: string
  title: string
  artist: string
  album?: string
  artworkUrl?: string
  durationMs?: number
  provider: 'spotify' | 'soundcloud'
  externalUrl: string
  playable: boolean
}

interface MusicPlaylist {
  id: string
  title: string
  description?: string
  artworkUrl?: string
  provider: 'spotify' | 'soundcloud'
  tracks: MusicTrack[]
}
```

The UI should NEVER need to know Spotify's raw response structure.

---

# 6. Spotify

Implement Spotify according to Spotify's official supported APIs.

IMPORTANT:

Do not attempt to:

* scrape Spotify
* download Spotify audio
* extract hidden stream URLs
* bypass authentication
* bypass Premium requirements
* rip audio
* proxy protected audio
* circumvent Spotify restrictions

Spotify playlist metadata and playback need to use the supported Spotify APIs/SDK.

If Spotify playback requires authentication/Premium, build a clean authentication/onboarding state rather than pretending playback is available.

The UI should be able to represent:

```text
Spotify connected
Spotify requires login
Spotify requires Premium
Track unavailable
Playback unavailable
```

Do not fake successful playback.

Use a dedicated Spotify adapter.

Keep Spotify-specific implementation isolated.

Spotify playlist metadata should be normalized into `MusicTrack` objects.

---

# 7. SoundCloud

Implement SoundCloud using supported APIs/embeds/streaming mechanisms.

Do not scrape arbitrary SoundCloud pages.

Do not bypass access restrictions.

If a track cannot be played through the supported mechanism, mark it unavailable and keep the rest of the playlist usable.

Preserve required SoundCloud attribution.

Keep SoundCloud-specific implementation isolated from the rest of the player.

---

# 8. Critical playback architecture

The UI must NOT directly control provider-specific playback.

Create a central player state/composable/store.

Something conceptually like:

```ts
useMusicPlayer()
```

Responsibilities:

* current playlist
* current track
* current index
* playing state
* loading state
* current time
* duration
* volume
* muted
* repeat mode
* shuffle mode
* provider state
* errors
* next/previous
* play/pause
* seek
* volume
* queue

Example API:

```ts
const {
  playlist,
  currentTrack,
  currentIndex,
  isPlaying,
  isLoading,
  currentTime,
  duration,
  volume,
  isMuted,
  repeatMode,
  isShuffleEnabled,

  play,
  pause,
  togglePlay,
  next,
  previous,
  seek,
  setVolume,
  toggleMute,
  toggleShuffle,
  cycleRepeat,
  selectTrack,
} = useMusicPlayer()
```

Adapt this to the existing architecture.

Do not create unnecessary global state if local composables are sufficient.

---

# 9. Playlist UI

The current horizontal card carousel is NOT what I want.

Replace it with a proper vertical playlist.

Think Spotify's track-list UX.

Example:

```text
PLAYLIST

──────────────────────────────────────────────

#   COVER   TITLE                ARTIST       TIME
1   [img]   After Dark          Mr.Kitty     4:15
2   [img]   Midnight City       M83          4:03
3   [img]   Intro               The xx       2:07
4   [img]   Apocalypse          Cigarettes   4:51
5   [img]   Space Song          Beach House  5:20

──────────────────────────────────────────────
```

Each row should contain:

* track number
* artwork
* title
* artist
* optional album
* duration
* active indicator
* play button on hover
* currently playing animation

On desktop:

* comfortable row height
* subtle hover background
* active track visually distinct
* no giant cards
* no excessive rounded corners

On mobile:

* simplify columns
* hide secondary information
* preserve title/artist/artwork/duration
* make rows touch-friendly

The playlist should scroll independently if necessary.

---

# 10. Current track hero

Keep a beautiful current-track area.

It should show:

* large album artwork
* title
* artist
* album if available
* provider indicator where appropriate

The artwork should be the primary visual anchor.

When the track changes:

Use GSAP to create a subtle transition.

Avoid excessive movement.

Possible transition:

1. current artwork slightly scales down
2. opacity decreases
3. new artwork enters
4. title/artist transition
5. ambient environment changes smoothly

The transition must feel cinematic.

---

# 11. Player controls

The player needs a proper control system.

At minimum:

* previous
* play/pause
* next
* shuffle
* repeat
* progress
* volume
* mute
* queue/playlist access

Optional if appropriate:

* playback speed
* favorite
* fullscreen
* external provider link

Do not add controls just because they exist elsewhere.

Every control should have a purpose.

---

# 12. Bottom player bar

Create a persistent bottom player bar on desktop.

Structure approximately:

```text
[ artwork ] [ title / artist ]

              [ prev ] [ PLAY ] [ next ]
              [ shuffle ] [ repeat ]

      ─────────────── progress ───────────────

                                      [volume]
```

It should feel similar to a professional music player.

The progress bar should be thin and elegant.

DO NOT make the progress bar the dominant UI element.

The user specifically dislikes the current slider-heavy design.

---

# 13. Progress interaction

The current music slider is visually poor.

Replace it with:

* thin progress line
* subtle thumb
* hover expansion
* current time
* duration
* smooth interaction

Use pointer interaction properly.

Do not update expensive visual effects on every mouse movement.

Throttle or use requestAnimationFrame where appropriate.

Do not cause Vue reactive state to update hundreds of times per second unnecessarily.

Separate:

```text
audio playback state
```

from:

```text
visual animation state
```

This is very important.

---

# 14. Keyboard controls

Add keyboard support.

At minimum:

Space:
play/pause

ArrowRight:
seek forward

ArrowLeft:
seek backward

ArrowUp:
volume up

ArrowDown:
volume down

N:
next

P:
previous

M:
mute

Do not trigger these shortcuts while the user is typing inside an input, textarea, contenteditable, etc.

VueUse may be used for this.

---

# 15. Media Session API

If supported, integrate Media Session API.

Support:

* play
* pause
* nexttrack
* previoustrack

Update metadata:

```ts
navigator.mediaSession.metadata
```

with:

* title
* artist
* album
* artwork

Do this only where supported.

Use feature detection.

---

# 16. Album-art-driven ambient environment

This is one of the most important parts.

The current track's artwork should influence the entire environment.

When the track changes:

Extract a color palette from the artwork.

At minimum determine:

* primary color
* secondary color
* dark/background color
* accent color

Do NOT calculate this continuously.

Calculate only when the track changes.

Cache the result by track ID/artwork URL.

Then smoothly interpolate the visual environment.

Example:

Track A:

```text
purple / blue
```

Track B:

```text
orange / red
```

The environment should smoothly transition:

purple → blue → orange → red

instead of instantly switching.

---

# 17. Three.js smoke integration

The existing Three.js smoke background is the visual foundation.

Preserve its actual rendering technique where possible.

Do NOT rewrite it just for the sake of rewriting it.

However, refactor it so it exposes a small reactive control API.

Something conceptually like:

```ts
useSmokeScene()
```

with methods such as:

```ts
setColor(...)
setSecondaryColor(...)
setSpeed(...)
setIntensity(...)
```

The actual API should depend on the existing implementation.

---

# 18. Smoke reaction to music

The smoke must react to the current track.

The important parameters:

### Color

Driven by artwork palette.

### Speed

Driven by playback state.

When playing:

```text
normal/high movement
```

When paused:

```text
slow down smoothly
```

When switching tracks:

```text
temporarily increase movement
then settle
```

Do NOT directly bind:

```ts
smokeSpeed = audio.currentTime
```

or anything that creates unnecessary reactive updates.

Instead maintain animation state inside the Three.js render loop.

Use smooth interpolation / damping.

---

# 19. Spring-like smoke response

The user wants the smoke movement to feel like it is connected to a spring.

Implement a damped/spring-like transition.

For example:

```text
targetSpeed
currentSpeed
velocity
spring
damping
```

or an equivalent interpolation technique.

Conceptually:

```ts
velocity += (target - current) * spring
velocity *= damping
current += velocity
```

Do this inside the animation loop.

Do NOT use Vue refs to drive every animation-frame update unless absolutely necessary.

Three.js animation values should primarily live in the rendering layer.

---

# 20. Music energy → smoke intensity

If actual audio analysis is legitimately available through the playback source, you may expose a normalized energy value.

For example:

```ts
0 → 1
```

Then use it subtly:

```text
low energy → calm smoke
high energy → more movement
```

But:

IMPORTANT:

Do not attempt to extract protected Spotify audio into Web Audio just to analyze it.

If audio analysis is unavailable, use playback state and track metadata rather than hacking around provider restrictions.

The effect must still look good without audio analysis.

---

# 21. Ambient background

Create multiple atmospheric layers:

1. Three.js smoke
2. blurred color glow
3. subtle dark gradient
4. optional grain/noise
5. artwork-derived ambient colors

The background must remain readable behind the UI.

Never let the background overpower the playlist.

---

# 22. Color transition architecture

Do not immediately mutate Tailwind classes based on the track.

Tailwind classes are not appropriate for continuously animated colors.

Use CSS variables.

Example:

```css
--ambient-primary
--ambient-secondary
--ambient-accent
```

Then:

```css
background:
  radial-gradient(
    circle at center,
    color-mix(...),
    transparent
  );
```

or use rgba/RGB values as appropriate.

GSAP can animate CSS custom properties.

For example conceptually:

```ts
gsap.to(rootElement, {
  '--ambient-primary': nextColor,
  duration: 1.5,
  ease: 'power2.out'
})
```

Use a robust implementation compatible with the actual browser support of the project.

---

# 23. Artwork color extraction

Choose a lightweight client-side approach.

Do not add a huge image-processing dependency unless necessary.

Possible implementation:

* canvas sampling
* lightweight color extraction library if truly useful
* cached palette extraction

Important:

Handle:

* CORS
* failed images
* transparent images
* dark artwork
* grayscale artwork

Always have a fallback palette.

For example:

```text
primary: #6366f1
secondary: #22d3ee
accent: #a855f7
```

But use the project's aesthetic rather than blindly using these exact colors.

---

# 24. Track transition

When selecting another track:

The transition should be:

```text
USER SELECTS TRACK
        ↓
current track transition
        ↓
artwork transition
        ↓
metadata transition
        ↓
ambient palette transition
        ↓
smoke target changes
        ↓
provider playback starts
```

These systems should not all be tightly coupled.

The player store/composable should emit state changes.

The visual system reacts to state changes.

---

# 25. GSAP architecture

Use GSAP only for UI/DOM animation.

Use Three.js's render loop for Three.js animation.

Do not mix them unnecessarily.

For example:

GSAP:

* artwork transitions
* title transitions
* playlist row transitions
* ambient CSS variable transitions
* page entrance
* hover interactions

Three.js:

* smoke movement
* particles
* camera
* shader uniforms
* spring physics

This separation is important for performance.

Use `gsap.context()` / proper cleanup.

Kill/revert animations when components unmount.

Avoid animation leaks.

---

# 26. Nuxt SSR considerations

Remember this is Nuxt.

Three.js must not execute during SSR.

Browser-only APIs such as:

* Audio
* Media Session
* window
* document
* localStorage
* Spotify SDK
* SoundCloud Widget API

must be initialized client-side.

Use:

```ts
onMounted()
```

or:

```ts
import.meta.client
```

where appropriate.

Do not cause hydration mismatches.

---

# 27. Loading states

Every asynchronous operation needs a proper state.

Playlist loading:

```text
Loading playlist...
```

Playback loading:

```text
Loading...
```

Authentication:

```text
Connect Spotify
```

Track unavailable:

```text
Unavailable
```

Network error:

```text
Couldn't load playlist
Try again
```

Do not use generic spinners everywhere.

Use elegant skeletons where appropriate.

---

# 28. Error handling

Handle:

* invalid URL
* unsupported provider
* private playlist
* authentication failure
* empty playlist
* unavailable tracks
* network failure
* expired authentication
* playback failure
* unsupported browser
* missing artwork

Errors should be understandable to a normal user.

Do not expose raw API errors.

Log useful technical information to the console only when appropriate.

---

# 29. Persistence

Use localStorage where useful.

Persist:

* last playlist URL
* selected provider
* volume
* shuffle
* repeat mode
* last selected track if sensible

Do not persist huge playlist objects unnecessarily.

Consider storing only:

```ts
{
  provider,
  playlistId,
  playlistUrl
}
```

and refetching metadata when appropriate.

Use VueUse if useful.

---

# 30. Responsive design

Desktop:

* immersive layout
* large artwork
* playlist beside/below depending on current layout
* persistent bottom controls

Tablet:

* reduce artwork
* preserve playlist

Mobile:

* stack layout
* compact artwork
* playlist below
* fixed bottom controls
* large enough touch targets
* no horizontal overflow

Test:

320px
375px
768px
1024px
1440px
1920px+

---

# 31. Accessibility

All controls need:

* aria-label
* keyboard support
* visible focus states
* appropriate button semantics

Artwork should have meaningful alt text.

Do not make clickable divs when a button is appropriate.

Respect reduced motion:

```css
prefers-reduced-motion
```

If reduced motion is enabled:

* reduce GSAP transitions
* reduce smoke movement
* disable excessive visual effects

---

# 32. Performance requirements

This is extremely important.

The page contains Three.js + GSAP + audio + potentially many playlist rows.

Avoid:

```ts
watch(audioCurrentTime, ...)
```

triggering expensive UI work every frame.

Avoid:

```ts
currentTime.value = ...
```

60 times per second if the whole component depends on it.

Separate high-frequency state from UI state.

Use:

* requestAnimationFrame
* throttling
* computed values
* shallowRef where appropriate
* markRaw for Three.js objects
* lazy initialization
* cleanup
* cached color extraction

The Three.js scene should maintain stable FPS.

Do not recreate:

* renderer
* scene
* materials
* geometries

when the track changes.

Only update the necessary uniforms/parameters.

---

# 33. Three.js lifecycle

The smoke scene must:

* initialize once
* reuse renderer
* reuse scene
* reuse geometry/materials
* respond to resize
* pause/reduce work when tab is hidden if appropriate
* dispose correctly on unmount

Use VueUse utilities if useful:

```ts
useEventListener
useResizeObserver
useDocumentVisibility
```

Do not leak:

* animation frames
* event listeners
* WebGL resources
* GSAP timelines

---

# 34. Playlist virtualization

If playlists can become large:

Do not render thousands of DOM nodes blindly.

If necessary, implement a lightweight virtualized playlist or use an existing lightweight virtualization solution.

But don't prematurely add virtualization if the expected playlist size is small.

First optimize the normal list.

---

# 35. UI structure

Aim for a structure similar to:

```text
MusicPlayerPage
│
├── AmbientScene
│   ├── ThreeSmoke
│   └── AmbientOverlay
│
├── MusicHeader
│   ├── Playlist title
│   └── Load playlist button
│
├── NowPlaying
│   ├── Artwork
│   ├── Track metadata
│   └── provider info
│
├── Playlist
│   └── PlaylistTrack
│
└── PlayerBar
    ├── TrackInfo
    ├── PlaybackControls
    ├── Progress
    └── VolumeControls
```

Exact structure can differ depending on the existing project.

Do not create 30 tiny components for no reason.

---

# 36. Empty state design

Before a playlist is loaded, the page should feel intentional.

Example concept:

```text
YOUR SOUNDTRACK

Bring your playlist into the atmosphere.

Paste a Spotify or SoundCloud playlist
and let the environment evolve with your music.

[ Paste playlist URL                     ]

[ Load playlist ]

Spotify · SoundCloud
```

Keep it minimal and cinematic.

---

# 37. Playlist loading UX

When loading:

1. URL field remains visible
2. button enters loading state
3. playlist header skeleton appears
4. track skeleton rows appear
5. playlist fades into actual content

Do not cause layout jumps.

---

# 38. Playlist row interaction

Each row:

Default:

```text
# artwork title artist duration
```

Hover:

* subtle background
* play icon appears
* row slightly changes opacity/contrast

Active:

* accent color
* animated equalizer indicator
* title brighter
* artwork may have subtle glow

Playing:

```text
▮▮▮
```

or an elegant equalizer animation.

Do not use huge bouncing animations.

---

# 39. Current artwork

The artwork should have:

* subtle shadow
* ambient glow derived from artwork
* very subtle scale/breathing while playing
* pause when paused
* smooth transition when track changes

Avoid infinite aggressive animations.

---

# 40. Animation principles

Every animation must answer:

"What does this communicate?"

Use animation to communicate:

* state
* hierarchy
* transition
* interaction

Not decoration.

The overall motion should feel:

```text
slow
fluid
cinematic
confident
```

not:

```text
bouncy
random
over-animated
```

---

# 41. Existing smoke code

The current project contains a hardcoded track carousel and GSAP transition.

The old code conceptually looks like:

```ts
const tracks = ref([
  {
    id: 1,
    title: "Echoes of Time",
    artist: "Lumina",
    color: "from-rose-500/30 to-transparent",
  },
  ...
])
```

and uses:

```ts
currentIndex
setTrack()
nextTrack()
prevTrack()
GSAP transitions
```

This hardcoded track system should be removed.

The smoke background itself should remain.

Do not preserve the fake tracks.

The real playlist should become the source of truth.

---

# 42. Do not recreate the old horizontal carousel

The old UI has:

* giant square cards
* horizontal track scrolling
* pagination dots
* previous/next carousel buttons

Remove this entire interaction model.

Replace it with the vertical playlist + persistent player controls.

Previous/next still exist as playback controls, but they should control the actual playlist.

---

# 43. Architecture target

Try to end up with something conceptually similar to:

```text
composables/
  useMusicPlayer.ts
  useMusicProvider.ts
  useSpotifyProvider.ts
  useSoundCloudProvider.ts
  useArtworkPalette.ts
  useAmbientMusic.ts
  useMediaSession.ts

types/
  music.ts
  player.ts
  providers.ts

components/music/
  MusicPlayer.vue
  MusicPlaylist.vue
  MusicPlaylistTrack.vue
  MusicArtwork.vue
  MusicControls.vue
  MusicProgress.vue
  MusicVolume.vue
  MusicEmptyState.vue
  MusicSourceInput.vue

components/ambient/
  AmbientScene.vue
  SmokeScene.vue

utils/
  music/
    parseMusicUrl.ts
    normalizeSpotify.ts
    normalizeSoundCloud.ts
```

Do not blindly create all of these.

Only create files that improve separation of responsibilities.

---

# 44. Server-side API architecture

If the project needs server-side endpoints for provider metadata/authentication, use Nuxt server routes.

For example:

```text
server/api/music/...
```

Do not expose secrets in the client.

Spotify client secrets must NEVER be placed in:

```text
NUXT_PUBLIC_*
```

or client-side code.

Use runtime config correctly.

---

# 45. Environment variables

If required, create/update:

```env
SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=
```

or the appropriate secure configuration.

Public client IDs may be exposed only when the OAuth architecture requires it.

Secrets must remain server-side.

Update `.env.example`.

Do not commit secrets.

---

# 46. Provider failure strategy

If Spotify cannot be played because of authentication/Premium/provider restrictions:

The application should still function visually.

For example:

```text
Spotify playlist loaded

24 tracks

Connect Spotify to start playback
```

The playlist can still be rendered.

Likewise, if individual tracks are unavailable:

```text
Track unavailable
```

and Next should skip unavailable tracks.

Never let one broken track destroy the entire playlist.

---

# 47. Important Spotify/SoundCloud policy constraint

Do NOT implement:

* Spotify audio downloading
* stream ripping
* undocumented Spotify stream extraction
* scraping private APIs
* DRM circumvention
* bypassing Premium
* SoundCloud scraping to obtain unauthorized streams
* proxying protected streams
* downloading provider artwork merely to bypass provider requirements

Use official supported mechanisms.

If a desired feature is not supported by the provider, design a graceful fallback.

---

# 48. Testing

After implementation test:

### Playlist

* valid Spotify URL
* valid SoundCloud URL
* invalid URL
* empty playlist
* large playlist
* unavailable track

### Playback

* play
* pause
* next
* previous
* seek
* volume
* mute
* shuffle
* repeat

### Visuals

* track change
* artwork change
* palette change
* smoke color change
* smoke speed change
* pause
* resume

### Responsive

* desktop
* tablet
* mobile

### Browser

* Chrome
* Safari if available

---

# 49. Cleanup

After implementation:

* remove unused fake track data
* remove unused carousel logic
* remove pagination dots
* remove dead GSAP code
* remove unused imports
* remove unused dependencies
* remove console.logs
* run typecheck
* run lint
* run build

Fix all TypeScript errors.

Do not silence errors with:

```ts
any
```

unless absolutely unavoidable for an external SDK and isolated in one place.

---

# 50. Final quality bar

I don't want:

"it technically works."

I want:

**a polished music product.**

The final result should feel like someone intentionally designed an immersive music experience.

The hierarchy should be obvious:

1. current song
2. playlist
3. playback controls
4. atmosphere

The Three.js background should support the music instead of fighting with the UI.

The playlist should be immediately usable.

The controls should feel familiar.

The animations should be smooth.

The app should remain performant even with Three.js running.

---

# 51. Implementation process

Work in this order:

### Phase 1

Inspect the existing project and explain the current architecture briefly.

### Phase 2

Design the normalized music types/provider abstraction.

### Phase 3

Implement playlist URL parsing.

### Phase 4

Implement provider integrations using supported APIs.

### Phase 5

Implement centralized music-player state.

### Phase 6

Replace the current fake carousel with the real vertical playlist.

### Phase 7

Implement professional playback controls.

### Phase 8

Refactor the existing Three.js smoke into a controllable visual system.

### Phase 9

Implement artwork palette extraction.

### Phase 10

Connect:

```text
track → palette → ambient colors
track → playback → smoke speed
play/pause → smoke intensity
track change → visual transition
```

### Phase 11

Implement keyboard/media-session behavior.

### Phase 12

Optimize performance.

### Phase 13

Responsive pass.

### Phase 14

Accessibility pass.

### Phase 15

Run typecheck/lint/build and fix everything.

---

# 52. Very important coding rule

Before writing code, inspect what already exists.

Reuse existing:

* components
* composables
* styles
* Three.js scene
* GSAP utilities
* Nuxt UI components
* project conventions

Do not introduce an entirely new architecture if the current project already has a good one.

But if the current architecture is fundamentally causing the problems above, refactor it cleanly.

---

# 53. Deliverables

When finished, give me:

1. Summary of what you changed.
2. Files created.
3. Files modified.
4. Important architectural decisions.
5. Environment variables required.
6. Provider limitations.
7. Any setup steps I need to perform manually.
8. Any known limitations.
9. Performance considerations.

Most importantly:

**Do not stop after explaining what should be done. Actually implement it in the repository.**

Start by inspecting the project.
