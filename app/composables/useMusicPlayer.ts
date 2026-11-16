import type {
    MusicPlaylist,
    MusicProviderId,
    MusicTrack,
    PersistedSource,
} from "#shared/types/music";
import type {
    PlaybackAdapter,
    PlayerError,
    ProviderStatus,
    RepeatMode,
} from "~/types/player";
import {
    explainUnsupportedUrl,
    guessProviderLabel,
    parseMusicUrl,
} from "~/utils/music/parseMusicUrl";
import { getProvider } from "~/utils/music/providers";
import { prefetchArtworkPalette } from "~/utils/music/artworkPalette";
import { configureSpotifyAuth, hasSpotifySession } from "~/utils/music/spotifyAuth";
import {
    peekPendingSource,
    takePendingSource,
    writePendingSource,
} from "~/utils/music/pendingSource";
import { clamp } from "~/utils/format";

const PREFS_KEY = "ambient:prefs";
const SOURCE_KEY = "ambient:source";

interface StoredPrefs {
    volume: number;
    muted: boolean;
    shuffle: boolean;
    repeat: RepeatMode;
}

/**
 * Client-only imperative layer. Adapters, timers and the playhead live here
 * so that nothing high-frequency ever enters Vue's reactivity graph.
 */
interface PlayerRuntime {
    adapters: Map<MusicProviderId, PlaybackAdapter>;
    active: PlaybackAdapter | null;
    ticker: number | null;
    /** Stops a playlist of unplayable tracks from skipping forever. */
    consecutiveFailures: number;
}

/** How many tracks in a row may fail before we stop and say so. */
const MAX_CONSECUTIVE_FAILURES = 3;

let runtime: PlayerRuntime | null = null;
let wired = false;

export function useMusicPlayer() {
    /* ---------------------------------------------------------------- */
    /* Reactive state                                                    */
    /* ---------------------------------------------------------------- */

    // `shallowRef` semantics: the playlist is replaced wholesale, never
    // mutated, so deep reactivity would only cost us.
    const playlist = useState<MusicPlaylist | null>("mp:playlist", () => null);
    const currentIndex = useState<number>("mp:index", () => -1);

    const isPlaying = useState<boolean>("mp:playing", () => false);
    const isTrackLoading = useState<boolean>("mp:track-loading", () => false);
    const isPlaylistLoading = useState<boolean>("mp:playlist-loading", () => false);

    const durationMs = useState<number>("mp:duration", () => 0);
    /** Updated once per second — the smooth bar reads `getPositionMs()`. */
    const positionMs = useState<number>("mp:position", () => 0);

    const volume = useState<number>("mp:volume", () => 0.8);
    const isMuted = useState<boolean>("mp:muted", () => false);
    const repeatMode = useState<RepeatMode>("mp:repeat", () => "off");
    const isShuffleEnabled = useState<boolean>("mp:shuffle", () => false);
    const shuffleOrder = useState<number[]>("mp:shuffle-order", () => []);

    const providerStatus = useState<ProviderStatus>("mp:provider-status", () => ({
        kind: "idle",
    }));
    const loadError = useState<PlayerError | null>("mp:load-error", () => null);
    const playbackError = useState<PlayerError | null>("mp:playback-error", () => null);

    /** Bumped on every track change so the visual layer can react once. */
    const trackChangeTick = useState<number>("mp:track-tick", () => 0);

    /**
     * The provider of the last URL the listener tried, whether or not it
     * loaded. A failed load leaves no playlist behind, and connecting an
     * account is needed precisely then, so the provider cannot be derived
     * from the playlist alone.
     */
    const attemptedProvider = useState<MusicProviderId | null>(
        "mp:attempted-provider",
        () => null,
    );

    /** Shared with `useSpotifyAccount` so every connect button agrees. */
    const isConnectingProvider = useState<boolean>(
        "spotify:connecting",
        () => false,
    );

    /**
     * Whatever is currently typed in the source field.
     *
     * Signing in navigates the page away, and the one button that does it
     * lives outside the form — so the link has to be reachable from here or
     * it is lost on the way to Spotify.
     */
    const draftSourceUrl = useState<string>("mp:draft-url", () => "");

    /* ---------------------------------------------------------------- */
    /* Derived                                                           */
    /* ---------------------------------------------------------------- */

    const tracks = computed(() => playlist.value?.tracks ?? []);

    const currentTrack = computed<MusicTrack | null>(
        () => tracks.value[currentIndex.value] ?? null,
    );

    const provider = computed<MusicProviderId | null>(
        () => playlist.value?.provider ?? null,
    );

    /** What the listener is dealing with right now — loaded or merely tried. */
    const activeProvider = computed<MusicProviderId | null>(
        () => playlist.value?.provider ?? attemptedProvider.value,
    );

    /** Playback order, honouring shuffle. */
    const order = computed<number[]>(() => {
        const total = tracks.value.length;
        if (!total) return [];
        if (isShuffleEnabled.value && shuffleOrder.value.length === total) {
            return shuffleOrder.value;
        }
        return Array.from({ length: total }, (_, index) => index);
    });

    const totalDurationMs = computed(() =>
        tracks.value.reduce((sum, track) => sum + (track.durationMs ?? 0), 0),
    );

    /* ---------------------------------------------------------------- */
    /* Persistence                                                       */
    /* ---------------------------------------------------------------- */

    function readJson<T>(key: string): T | null {
        try {
            const raw = localStorage.getItem(key);
            return raw ? (JSON.parse(raw) as T) : null;
        } catch {
            return null;
        }
    }

    function writeJson(key: string, value: unknown): void {
        try {
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, JSON.stringify(value));
        } catch {
            // Storage unavailable (private mode) — preferences just won't stick.
        }
    }

    function persistPrefs(): void {
        writeJson(PREFS_KEY, {
            volume: volume.value,
            muted: isMuted.value,
            shuffle: isShuffleEnabled.value,
            repeat: repeatMode.value,
        } satisfies StoredPrefs);
    }

    function restorePrefs(): void {
        const stored = readJson<StoredPrefs>(PREFS_KEY);
        if (!stored) return;

        if (typeof stored.volume === "number") {
            volume.value = clamp(stored.volume, 0, 1);
        }
        isMuted.value = Boolean(stored.muted);
        isShuffleEnabled.value = Boolean(stored.shuffle);
        if (stored.repeat === "all" || stored.repeat === "one" || stored.repeat === "off") {
            repeatMode.value = stored.repeat;
        }
    }

    /** Only the pointer is stored — playlist contents are always refetched. */
    function persistSource(source: PersistedSource | null): void {
        writeJson(SOURCE_KEY, source);
    }

    function readStoredSource(): PersistedSource | null {
        return readJson<PersistedSource>(SOURCE_KEY);
    }


    /* ---------------------------------------------------------------- */
    /* Runtime wiring                                                    */
    /* ---------------------------------------------------------------- */

    function effectiveVolume(): number {
        return isMuted.value ? 0 : volume.value;
    }

    function stopTicker(): void {
        if (runtime?.ticker) {
            window.clearInterval(runtime.ticker);
            runtime.ticker = null;
        }
    }

    function startTicker(): void {
        if (!runtime || runtime.ticker) return;

        runtime.ticker = window.setInterval(() => {
            const adapter = runtime?.active;
            if (!adapter) return;

            const next = adapter.getPositionMs();

            // A moving playhead is the only proof that a track really played,
            // so this — not a "playing" event — clears the failure streak.
            if (runtime && next > 1500) runtime.consecutiveFailures = 0;

            // Labels only ever show whole seconds: write to reactive state at
            // most once per second, regardless of how often we sample.
            if (Math.floor(next / 1000) !== Math.floor(positionMs.value / 1000)) {
                positionMs.value = next;
            }
        }, 250);
    }

    function adapterFor(id: MusicProviderId): PlaybackAdapter {
        const existing = runtime!.adapters.get(id);
        if (existing) return existing;

        const created = getProvider(id).createAdapter();
        runtime!.adapters.set(id, created);

        void created.init({
            onPlayingChange(value) {
                isPlaying.value = value;
                if (value) {
                    isTrackLoading.value = false;
                    playbackError.value = null;
                    startTicker();
                } else {
                    stopTicker();
                    positionMs.value = created.getPositionMs();
                }
            },
            onLoadingChange(value) {
                isTrackLoading.value = value;
            },
            onDurationChange(value) {
                durationMs.value = value;
            },
            onStatusChange(status) {
                if (runtime?.active === created) providerStatus.value = status;
            },
            onPositionSync(value) {
                positionMs.value = value;
            },
            onEnded() {
                handleTrackEnded();
            },
            onError(error) {
                isTrackLoading.value = false;
                playbackError.value = error;
                if (error.recoverable) handleRecoverableFailure(error);
            },
        });

        return created;
    }

    function ensureRuntime(): PlayerRuntime | null {
        if (!import.meta.client) return null;

        runtime ??= {
            adapters: new Map(),
            active: null,
            ticker: null,
            consecutiveFailures: 0,
        };

        if (!wired) {
            wired = true;
            configureSpotifyAuth(useRuntimeConfig().public.spotifyClientId);
            restorePrefs();
        }

        return runtime;
    }

    /* ---------------------------------------------------------------- */
    /* Queue helpers                                                     */
    /* ---------------------------------------------------------------- */

    function buildShuffleOrder(pinnedIndex: number): number[] {
        const indices = tracks.value.map((_, index) => index);

        // Fisher–Yates.
        for (let i = indices.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [indices[i], indices[j]] = [indices[j]!, indices[i]!];
        }

        // Keep whatever is playing at the head so it is not cut short.
        if (pinnedIndex >= 0) {
            const at = indices.indexOf(pinnedIndex);
            if (at > 0) {
                indices.splice(at, 1);
                indices.unshift(pinnedIndex);
            }
        }

        return indices;
    }

    /** Next/previous playable index, or null when the queue is exhausted. */
    function neighbourIndex(direction: 1 | -1): number | null {
        const sequence = order.value;
        if (!sequence.length) return null;

        const position = sequence.indexOf(currentIndex.value);
        if (position === -1) {
            return sequence.find((index) => tracks.value[index]?.playable) ?? null;
        }

        for (let step = 1; step <= sequence.length; step++) {
            const raw = position + direction * step;
            const wrapped = ((raw % sequence.length) + sequence.length) % sequence.length;
            const passedEdge = direction === 1 ? raw >= sequence.length : raw < 0;

            if (passedEdge && repeatMode.value === "off") return null;

            const candidate = sequence[wrapped]!;
            if (tracks.value[candidate]?.playable) return candidate;
        }

        return null;
    }

    /**
     * One track refusing to play must never take the playlist down with it.
     * The track is marked unavailable so it is visibly skipped from now on,
     * and we move to the next one — but only a few times in a row, so a
     * wholly unplayable playlist stops instead of racing to the end.
     */
    function handleRecoverableFailure(error: PlayerError): void {
        const track = currentTrack.value;
        if (track) {
            track.playable = false;
            track.unavailableReason = "Unavailable here";
        }

        if (!runtime) return;
        runtime.consecutiveFailures += 1;

        if (runtime.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            playbackError.value = {
                ...error,
                message:
                    "Several tracks in a row wouldn't play. They may not be available in your region.",
            };
            return;
        }

        const upcoming = neighbourIndex(1);
        if (upcoming !== null) void selectTrack(upcoming);
    }

    function prefetchNeighbourArtwork(): void {
        const next = neighbourIndex(1);
        if (next !== null) prefetchArtworkPalette(tracks.value[next]?.artworkUrl);
    }

    /* ---------------------------------------------------------------- */
    /* Playback actions                                                  */
    /* ---------------------------------------------------------------- */

    async function selectTrack(index: number, { autoplay = true } = {}): Promise<void> {
        const track = tracks.value[index];
        const active = ensureRuntime();
        if (!track || !active) return;

        if (!track.playable) {
            playbackError.value = {
                code: "playback",
                message: `${track.title} is ${track.unavailableReason?.toLowerCase() ?? "unavailable"}.`,
            };
            return;
        }

        const changed = index !== currentIndex.value;
        currentIndex.value = index;
        durationMs.value = track.durationMs ?? 0;
        positionMs.value = 0;
        playbackError.value = null;

        if (changed) trackChangeTick.value++;
        prefetchNeighbourArtwork();

        if (!autoplay) {
            // A provider with something to show before playback — YouTube's
            // poster frame — shows it now. The rest have nothing to do.
            adapterFor(track.provider).cue?.(track);
            return;
        }

        const adapter = adapterFor(track.provider);
        active.active = adapter;
        adapter.setVolume(effectiveVolume());
        await adapter.load(track);
    }

    async function play(): Promise<void> {
        const active = ensureRuntime();
        if (!active) return;

        if (currentIndex.value < 0) {
            const first = order.value.find((index) => tracks.value[index]?.playable);
            if (first === undefined) return;
            await selectTrack(first);
            return;
        }

        if (!active.active && currentTrack.value) {
            // State was restored without a loaded source — load it now.
            await selectTrack(currentIndex.value);
            return;
        }

        await active.active?.play();
    }

    async function pause(): Promise<void> {
        await runtime?.active?.pause();
    }

    async function togglePlay(): Promise<void> {
        if (isPlaying.value) await pause();
        else await play();
    }

    async function next(): Promise<void> {
        const index = neighbourIndex(1);
        if (index === null) {
            await pause();
            return;
        }
        await selectTrack(index);
    }

    async function previous(): Promise<void> {
        // Familiar behaviour: restart the track before stepping back.
        if (runtime?.active && runtime.active.getPositionMs() > 3000) {
            await seek(0);
            return;
        }

        const index = neighbourIndex(-1);
        if (index === null) {
            await seek(0);
            return;
        }
        await selectTrack(index);
    }

    function handleTrackEnded(): void {
        if (repeatMode.value === "one" && currentTrack.value) {
            void selectTrack(currentIndex.value);
            return;
        }
        void next();
    }

    async function seek(nextPositionMs: number): Promise<void> {
        const target = clamp(nextPositionMs, 0, durationMs.value || nextPositionMs);
        positionMs.value = target;
        await runtime?.active?.seek(target);
    }

    /** Relative seek used by the keyboard shortcuts. */
    async function nudge(deltaMs: number): Promise<void> {
        const current = runtime?.active?.getPositionMs() ?? positionMs.value;
        await seek(current + deltaMs);
    }

    function setVolume(next: number): void {
        volume.value = clamp(next, 0, 1);
        if (volume.value > 0) isMuted.value = false;
        runtime?.active?.setVolume(effectiveVolume());
        persistPrefs();
    }

    function toggleMute(): void {
        isMuted.value = !isMuted.value;
        runtime?.active?.setVolume(effectiveVolume());
        persistPrefs();
    }

    function toggleShuffle(): void {
        isShuffleEnabled.value = !isShuffleEnabled.value;
        shuffleOrder.value = isShuffleEnabled.value
            ? buildShuffleOrder(currentIndex.value)
            : [];
        persistPrefs();
        prefetchNeighbourArtwork();
    }

    function cycleRepeat(): void {
        const cycle: RepeatMode[] = ["off", "all", "one"];
        const at = cycle.indexOf(repeatMode.value);
        repeatMode.value = cycle[(at + 1) % cycle.length]!;
        persistPrefs();
    }

    /* ---------------------------------------------------------------- */
    /* Playlist loading                                                  */
    /* ---------------------------------------------------------------- */

    function toLoadError(error: unknown, rawUrl: string): PlayerError {
        if (error && typeof error === "object" && "code" in error && "message" in error) {
            return error as PlayerError;
        }

        console.error("[player] playlist load failed", error);
        const label = guessProviderLabel(rawUrl);

        return {
            code: "network",
            message: label
                ? `Couldn't load that ${label} playlist.`
                : "Couldn't load that playlist.",
            action: "retry",
        };
    }

    async function loadPlaylistUrl(rawUrl: string): Promise<boolean> {
        const active = ensureRuntime();
        if (!active) return false;

        active.consecutiveFailures = 0;

        const parsed = parseMusicUrl(rawUrl);
        if (!parsed) {
            const label = guessProviderLabel(rawUrl);
            // A link from a provider we do support is the wrong *kind* of
            // link, not an unsupported service — saying "isn't supported"
            // there sends the listener off to find another app.
            const supported =
                label === "Spotify" || label === "SoundCloud" || label === "YouTube";

            loadError.value = {
                code: label && !supported ? "unsupported-provider" : "invalid-url",
                message:
                    explainUnsupportedUrl(rawUrl) ??
                    (label && !supported
                        ? `${label} isn't supported yet — paste a Spotify, SoundCloud or YouTube playlist link.`
                        : label
                          ? `That doesn't look like a ${label} playlist link.`
                          : "That doesn't look like a Spotify, SoundCloud or YouTube playlist link."),
            };
            return false;
        }

        attemptedProvider.value = parsed.provider;
        loadError.value = null;
        playbackError.value = null;
        isPlaylistLoading.value = true;

        try {
            const definition = getProvider(parsed.provider);
            const loaded = await definition.fetchPlaylist(parsed);

            if (!loaded.tracks.length) {
                loadError.value = {
                    code: "empty-playlist",
                    message: "That playlist is empty.",
                };
                return false;
            }

            await teardownPlayback();

            playlist.value = loaded;
            currentIndex.value = -1;
            positionMs.value = 0;
            durationMs.value = 0;
            shuffleOrder.value = isShuffleEnabled.value ? buildShuffleOrder(-1) : [];

            persistSource({
                provider: parsed.provider,
                kind: parsed.kind,
                id: parsed.id,
                url: parsed.url,
            });
            takePendingSource();

            const adapter = adapterFor(parsed.provider);
            active.active = adapter;
            adapter.setVolume(effectiveVolume());
            await adapter.prepare(loaded);

            // Cue the first playable track without starting audio: the
            // artwork, palette and smoke settle before anyone presses play.
            const first = order.value.find((index) => loaded.tracks[index]?.playable);
            if (first !== undefined) await selectTrack(first, { autoplay: false });

            return true;
        } catch (error) {
            const failure = toLoadError(error, rawUrl);
            loadError.value = failure;

            // They are about to be sent off to Spotify. Remember what they
            // were opening so that coming back finishes the job rather than
            // dropping them at an empty field.
            if (failure.action === "connect-spotify") {
                writePendingSource(parsed.url);
            }

            return false;
        } finally {
            isPlaylistLoading.value = false;
        }
    }

    async function teardownPlayback(): Promise<void> {
        stopTicker();
        await runtime?.active?.pause().catch(() => undefined);
        isPlaying.value = false;
        isTrackLoading.value = false;
    }

    /** Re-loads the playlist saved in the previous session, if there is one. */
    async function restoreLastSource(): Promise<void> {
        if (!ensureRuntime() || playlist.value) return;

        /*
         * A load that was interrupted by "connect your account first" comes
         * first: the listener went away to do exactly that and is now back.
         * Any error from this one is kept, because finishing this is the
         * reason they returned — unlike a restore, which must stay quiet.
         */
        /*
         * Peeked, not consumed: the sign-in flow can pass through a page load
         * of its own on the way out — changing origin needs one — and
         * swallowing the errand there would lose the link for good. It stays
         * open until there is a session that can actually run it.
         */
        const pending = peekPendingSource();
        if (pending && hasSpotifySession()) {
            takePendingSource();
            await loadPlaylistUrl(pending);
            return;
        }

        const stored = readStoredSource();
        if (!stored?.url) return;

        await loadPlaylistUrl(stored.url);
        // A failed restore should not greet the listener with an error.
        loadError.value = null;
    }

    async function clearPlaylist(): Promise<void> {
        await teardownPlayback();
        playlist.value = null;
        currentIndex.value = -1;
        positionMs.value = 0;
        durationMs.value = 0;
        shuffleOrder.value = [];
        loadError.value = null;
        playbackError.value = null;
        providerStatus.value = { kind: "idle" };
        persistSource(null);
    }

    /* ---------------------------------------------------------------- */
    /* Provider connection                                               */
    /* ---------------------------------------------------------------- */

    /**
     * Starts the provider's sign-in flow.
     *
     * `provider` is derived from the *loaded* playlist, which is empty in the
     * one case that matters most: a load that failed because the listener is
     * not connected. Resolving the target from the attempted URL as well is
     * what stops this being a button that does nothing.
     */
    async function connectProvider(target?: MusicProviderId): Promise<void> {
        const id = target ?? activeProvider.value ?? "spotify";
        const adapter = adapterFor(id);
        if (!adapter.connect) return;

        // Hand over the half-finished errand before the page leaves.
        const draft = parseMusicUrl(draftSourceUrl.value);
        if (draft) writePendingSource(draft.url);

        isConnectingProvider.value = true;

        try {
            await adapter.connect();
            // On success the page is already leaving for the provider, so the
            // button is left busy until it does.
        } catch (error) {
            isConnectingProvider.value = false;

            // Starting a sign-in can fail outright — an origin the provider
            // refuses to redirect to, most often. Saying nothing here is how
            // a connect button comes to look broken.
            playbackError.value = {
                code: "auth",
                message:
                    error instanceof Error &&
                    error.message !== "spotify-client-id-missing"
                        ? error.message
                        : "Sign-in could not be started.",
            };
        }
    }

    function disconnectProvider(target?: MusicProviderId): void {
        const id = target ?? activeProvider.value;
        if (!id) return;
        adapterFor(id).disconnect?.();
    }

    /* ---------------------------------------------------------------- */
    /* Non-reactive playhead access for the render layer                 */
    /* ---------------------------------------------------------------- */

    function getPositionMs(): number {
        return runtime?.active?.getPositionMs() ?? positionMs.value;
    }

    return {
        // state
        playlist,
        tracks,
        currentTrack,
        currentIndex,
        provider,
        activeProvider,
        isPlaying,
        isTrackLoading,
        isPlaylistLoading,
        durationMs,
        positionMs,
        totalDurationMs,
        volume,
        isMuted,
        repeatMode,
        isShuffleEnabled,
        providerStatus,
        loadError,
        playbackError,
        trackChangeTick,

        // actions
        loadPlaylistUrl,
        restoreLastSource,
        clearPlaylist,
        selectTrack,
        play,
        pause,
        togglePlay,
        next,
        previous,
        seek,
        nudge,
        setVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeat,
        connectProvider,
        disconnectProvider,
        draftSourceUrl,

        // escape hatch for rAF consumers — never reactive
        getPositionMs,
    };
}
