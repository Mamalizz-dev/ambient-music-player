import type {
    MusicPlaylist,
    MusicProviderId,
    MusicTrack,
    PersistedSource,
    QueueOrigin,
} from "#shared/types/music";
import type {
    PlaybackAdapter,
    PlayerError,
    ProviderStatus,
    RepeatMode,
} from "~/types/player";
import { describeKind, parseMusicUrl } from "~/utils/music/parseMusicUrl";
import { resolveLink, toLoadError } from "~/utils/music/openLink";
import { SESSION_FAILURE, snapshotTrack } from "~/composables/useLibrary";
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

/** The longest queue kept between visits; past this only the link is kept. */
const MAX_STORED_QUEUE = 500;

/**
 * What is kept of the queue between visits.
 *
 * A queue that is exactly what a link pointed at stores only the link, and
 * is fetched again — availability changes, playlists grow. A queue made in
 * the app, or a link's queue that was edited, stores its tracks.
 */
interface StoredQueue {
    v: 2;
    link?: PersistedSource;
    queue?: Omit<MusicPlaylist, "tracks" | "trackCount"> & { tracks: MusicTrack[] };
    /** Which track was cued, so a return visit picks up where it stopped. */
    trackId?: string;
    index?: number;
    /** The listener changed this queue; a reload must not reset it to the link. */
    edited?: boolean;
}

export interface QueueOptions {
    /** Index to start from; the first playable track when omitted. */
    startIndex?: number;
    /** Start the music now, or only cue it. */
    autoplay?: boolean;
    /** Turn shuffle on or off for this queue. */
    shuffle?: boolean;
}

export interface CollectionMeta {
    title: string;
    origin: QueueOrigin;
    owner?: string;
    artworkUrl?: string;
    description?: string;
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
    /** Each adapter's last word on whether it can play, kept per provider. */
    statuses: Map<MusicProviderId, ProviderStatus>;
    /**
     * Which queue entry the active adapter actually holds. A cued track is
     * only shown, not loaded — pressing play on it has to load it first.
     */
    loaded: { index: number; trackId: string } | null;
    /** Bumped per track started, so a play is written to history once. */
    playToken: number;
    recordedToken: number;
    /** Bumped per queue started, so a slow load cannot replace a newer one. */
    queueToken: number;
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

    /**
     * Whether the queue still matches the link it came from. Once a track
     * is added or removed it is the listener's own, and is kept as such.
     */
    const isQueueEdited = useState<boolean>("mp:queue-edited", () => false);

    const library = useLibrary();

    /* ---------------------------------------------------------------- */
    /* Derived                                                           */
    /* ---------------------------------------------------------------- */

    const tracks = computed(() => playlist.value?.tracks ?? []);

    const currentTrack = computed<MusicTrack | null>(
        () => tracks.value[currentIndex.value] ?? null,
    );

    /**
     * The provider of what is on screen. A queue built in the app can mix
     * providers, so this follows the track rather than the queue.
     */
    const provider = computed<MusicProviderId | null>(
        () => currentTrack.value?.provider ?? playlist.value?.provider ?? null,
    );

    /** What the listener is dealing with right now — loaded or merely tried. */
    const activeProvider = computed<MusicProviderId | null>(
        () => provider.value ?? attemptedProvider.value,
    );

    /** A queue made here — search, a saved playlist — rather than a link. */
    const isLocalQueue = computed(() => Boolean(playlist.value?.origin));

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

    /** Writes the queue in whichever form `StoredQueue` describes. */
    function persistQueue(): void {
        const value = playlist.value;
        if (!value) {
            writeJson(SOURCE_KEY, null);
            return;
        }

        const cued = currentTrack.value;
        const position = cued
            ? { trackId: cued.id, index: currentIndex.value }
            : {};

        const link = !value.origin && !isQueueEdited.value ? parseMusicUrl(value.sourceUrl) : null;
        if (link) {
            writeJson(SOURCE_KEY, {
                v: 2,
                link: { provider: link.provider, kind: link.kind, id: link.id, url: link.url },
                ...position,
            } satisfies StoredQueue);
            return;
        }

        if (value.tracks.length > MAX_STORED_QUEUE) {
            // Too long to keep whole. A link can still be fetched again.
            const fallback = parseMusicUrl(value.sourceUrl);
            writeJson(
                SOURCE_KEY,
                fallback
                    ? ({ v: 2, link: { ...fallback }, ...position } satisfies StoredQueue)
                    : null,
            );
            return;
        }

        const { tracks, trackCount: _count, ...meta } = value;
        writeJson(SOURCE_KEY, {
            v: 2,
            queue: {
                ...meta,
                tracks: tracks.flatMap((track) => snapshotTrack(track) ?? []),
            },
            ...position,
            ...(isQueueEdited.value ? { edited: true } : {}),
        } satisfies StoredQueue);
    }

    /** Reads either the current format or the bare pointer stored before it. */
    function readStoredQueue(): StoredQueue | null {
        const stored = readJson<StoredQueue | PersistedSource>(SOURCE_KEY);
        if (!stored || typeof stored !== "object") return null;
        if ("v" in stored && stored.v === 2) return stored;
        if ("url" in stored && typeof stored.url === "string") {
            return { v: 2, link: stored };
        }
        return null;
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

        /*
         * A queue can hand over between providers mid-play. The adapter that
         * was just paused keeps talking for a moment — a late PAUSE, a
         * player torn down — and none of that may land on the track that
         * replaced it.
         */
        const isActive = () => runtime?.active === created;

        void created.init({
            onPlayingChange(value) {
                if (!isActive()) return;
                isPlaying.value = value;
                if (value && runtime && runtime.recordedToken !== runtime.playToken) {
                    runtime.recordedToken = runtime.playToken;
                    const track = currentTrack.value;
                    if (track) library.recordPlay(track);
                }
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
                if (isActive()) isTrackLoading.value = value;
            },
            onDurationChange(value) {
                if (isActive()) durationMs.value = value;
            },
            onStatusChange(status) {
                runtime?.statuses.set(id, status);
                if (isActive()) providerStatus.value = status;
            },
            onPositionSync(value) {
                if (isActive()) positionMs.value = value;
            },
            onEnded() {
                if (isActive()) handleTrackEnded();
            },
            onError(error) {
                if (!isActive()) return;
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
            statuses: new Map(),
            loaded: null,
            playToken: 0,
            recordedToken: 0,
            queueToken: 0,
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
            track.unavailableReason = SESSION_FAILURE;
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
        persistQueue();

        const adapter = adapterFor(track.provider);

        if (!autoplay) {
            // A provider with something to show before playback — YouTube's
            // poster frame — shows it now. The rest have nothing to do.
            adapter.cue?.(track);
            return;
        }

        // Handing over to another provider: silence the one that was playing
        // first. It is made inactive before it is paused, so its PAUSE is
        // not mistaken for the new track stopping.
        const outgoing = active.active;
        if (outgoing && outgoing !== adapter) {
            active.active = adapter;
            stopTicker();
            isPlaying.value = false;
            providerStatus.value = active.statuses.get(track.provider) ?? { kind: "idle" };
            void outgoing.pause().catch(() => undefined);
        }

        active.active = adapter;
        active.loaded = { index, trackId: track.id };
        active.playToken++;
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

        const track = currentTrack.value;
        const holdsTrack =
            active.active?.provider === track?.provider &&
            active.loaded?.index === currentIndex.value &&
            active.loaded?.trackId === track?.id;

        if (track && !holdsTrack) {
            // Only cued — restored from a previous visit, or shown before the
            // listener pressed play. Nothing is loaded yet, so load it.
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

    /** First playable index in playback order, from `preferred` if it plays. */
    function firstPlayable(preferred?: number): number | undefined {
        if (preferred !== undefined && tracks.value[preferred]?.playable) return preferred;
        return order.value.find((index) => tracks.value[index]?.playable);
    }

    /**
     * Makes `queue` the queue. Every way of starting music — a pasted link,
     * a search result, a saved playlist — ends here.
     */
    async function startQueue(queue: MusicPlaylist, options: QueueOptions = {}): Promise<boolean> {
        const active = ensureRuntime();
        if (!active) return false;

        if (!queue.tracks.length) {
            loadError.value = { code: "empty-playlist", message: "There's nothing in there to play." };
            return false;
        }

        const token = ++active.queueToken;
        active.consecutiveFailures = 0;
        loadError.value = null;
        playbackError.value = null;

        await teardownPlayback();
        if (token !== active.queueToken) return false;

        playlist.value = queue;
        isQueueEdited.value = false;
        currentIndex.value = -1;
        positionMs.value = 0;
        durationMs.value = 0;
        active.loaded = null;

        if (options.shuffle !== undefined && options.shuffle !== isShuffleEnabled.value) {
            isShuffleEnabled.value = options.shuffle;
            persistPrefs();
        }

        const preferred =
            options.startIndex !== undefined && queue.tracks[options.startIndex]?.playable
                ? options.startIndex
                : -1;
        shuffleOrder.value = isShuffleEnabled.value ? buildShuffleOrder(preferred) : [];

        // Each provider in the queue gets ready ahead of its first track.
        const providers = [...new Set(queue.tracks.map((track) => track.provider))];
        await Promise.all(
            providers.map((id) => adapterFor(id).prepare(queue).catch(() => undefined)),
        );
        if (token !== active.queueToken) return false;

        const first = firstPlayable(preferred === -1 ? undefined : preferred);
        if (first === undefined) {
            persistQueue();
            playbackError.value = {
                code: "playback",
                message: "None of these tracks can be played here.",
            };
            return true;
        }

        const adapter = adapterFor(queue.tracks[first]!.provider);
        active.active = adapter;
        providerStatus.value = active.statuses.get(adapter.provider) ?? { kind: "idle" };
        adapter.setVolume(effectiveVolume());

        // Without autoplay the first track is only cued: the artwork, palette
        // and smoke settle before anyone presses play.
        await selectTrack(first, { autoplay: options.autoplay ?? false });
        return true;
    }

    /**
     * Opens a pasted link: a playlist, an album, a single track or an
     * artist, from any supported provider.
     */
    async function loadPlaylistUrl(
        rawUrl: string,
        options: QueueOptions & { startTrackId?: string } = {},
    ): Promise<boolean> {
        if (!ensureRuntime()) return false;

        loadError.value = null;
        isPlaylistLoading.value = true;

        try {
            const resolved = await resolveLink(rawUrl);
            if (resolved.error) {
                loadError.value = resolved.error;
                return false;
            }
            const { parsed } = resolved;
            const target = parsed.url;

            attemptedProvider.value = parsed.provider;
            playbackError.value = null;

            let loaded: MusicPlaylist;
            try {
                loaded = await getProvider(parsed.provider).fetchPlaylist(parsed);
            } catch (error) {
                const failure = toLoadError(error, target, describeKind(parsed.kind));
                loadError.value = failure;

                // They are about to be sent off to Spotify. Remember what they
                // were opening so that coming back finishes the job rather
                // than dropping them at an empty field.
                if (failure.action === "connect-spotify") writePendingSource(parsed.url);
                return false;
            }

            if (!loaded.tracks.length) {
                loadError.value = {
                    code: "empty-playlist",
                    message: `That ${describeKind(parsed.kind)} is empty.`,
                };
                return false;
            }

            loaded.kind ??= parsed.kind;
            loaded.sourceUrl = parsed.url;
            takePendingSource();

            const startIndex =
                options.startTrackId !== undefined
                    ? loaded.tracks.findIndex((track) => track.id === options.startTrackId)
                    : options.startIndex;

            const started = await startQueue(loaded, {
                ...options,
                startIndex: startIndex !== undefined && startIndex >= 0 ? startIndex : undefined,
            });

            if (started) {
                library.rememberSource({
                    url: parsed.url,
                    provider: parsed.provider,
                    kind: parsed.kind,
                    title: loaded.title,
                    owner: loaded.owner,
                    artworkUrl: loaded.artworkUrl ?? loaded.tracks[0]?.artworkUrl,
                    trackCount: loaded.tracks.length,
                });
            }
            return started;
        } finally {
            isPlaylistLoading.value = false;
        }
    }

    /**
     * Plays tracks gathered in the app — a search, a saved playlist, the
     * history — as one queue. Providers may be mixed freely.
     */
    async function playTracks(
        list: MusicTrack[],
        meta: CollectionMeta,
        options: QueueOptions = {},
    ): Promise<boolean> {
        const copies = list.flatMap((track) => {
            const copy = snapshotTrack(track);
            return copy ? [copy] : [];
        });
        if (!copies.length) return false;

        const queue: MusicPlaylist = {
            id: `local:${meta.origin.type}:${Date.now().toString(36)}`,
            provider: copies[0]!.provider,
            title: meta.title,
            description: meta.description,
            owner: meta.owner,
            artworkUrl: meta.artworkUrl ?? copies.find((track) => track.artworkUrl)?.artworkUrl,
            externalUrl: "",
            sourceUrl: "",
            trackCount: copies.length,
            tracks: copies,
            origin: meta.origin,
        };

        return startQueue(queue, { autoplay: true, ...options });
    }

    /* ---------------------------------------------------------------- */
    /* Queue editing                                                     */
    /* ---------------------------------------------------------------- */

    function replaceTracks(next: MusicTrack[]): void {
        const value = playlist.value;
        if (!value) return;
        playlist.value = { ...value, tracks: next, trackCount: next.length };
        isQueueEdited.value = true;
    }

    /**
     * Inserts copies of `list` at `at`. In shuffle, "play next" means next
     * in the shuffled order too, so they are placed right after the current
     * track there as well; anything else goes to the end of it.
     */
    function insertIntoQueue(at: number, list: MusicTrack[], nextInShuffle: boolean): number {
        const copies = list.flatMap((track) => {
            const copy = snapshotTrack(track);
            return copy ? [copy] : [];
        });
        if (!copies.length || !playlist.value) return 0;

        const before = tracks.value;
        const position = Math.max(0, Math.min(at, before.length));
        replaceTracks([...before.slice(0, position), ...copies, ...before.slice(position)]);

        const shift = (index: number) => (index >= position ? index + copies.length : index);
        if (currentIndex.value >= 0) currentIndex.value = shift(currentIndex.value);
        if (runtime?.loaded) runtime.loaded.index = shift(runtime.loaded.index);

        if (isShuffleEnabled.value && shuffleOrder.value.length === before.length) {
            const shifted = shuffleOrder.value.map(shift);
            const added = copies.map((_, offset) => position + offset);
            const after = shifted.indexOf(currentIndex.value);
            shuffleOrder.value =
                nextInShuffle && after !== -1
                    ? [...shifted.slice(0, after + 1), ...added, ...shifted.slice(after + 1)]
                    : [...shifted, ...added];
        }

        persistQueue();
        prefetchNeighbourArtwork();
        return copies.length;
    }

    /** Plays `list` straight after the current track. */
    async function playNext(list: MusicTrack[]): Promise<number> {
        if (!playlist.value) {
            const started = await playTracks(list, { title: "Queue", origin: { type: "queue" } });
            return started ? list.length : 0;
        }
        return insertIntoQueue(currentIndex.value + 1, list, true);
    }

    /** Adds `list` to the end of the queue. */
    async function addToQueue(list: MusicTrack[]): Promise<number> {
        if (!playlist.value) {
            const started = await playTracks(
                list,
                { title: "Queue", origin: { type: "queue" } },
                { autoplay: false },
            );
            return started ? list.length : 0;
        }
        return insertIntoQueue(tracks.value.length, list, false);
    }

    /** Takes a track out of the queue. The playing one stays where it is. */
    function removeFromQueue(index: number): void {
        if (index === currentIndex.value || !tracks.value[index]) return;

        replaceTracks(tracks.value.filter((_, at) => at !== index));

        const shift = (value: number) => (value > index ? value - 1 : value);
        currentIndex.value = shift(currentIndex.value);
        if (runtime?.loaded) runtime.loaded.index = shift(runtime.loaded.index);
        if (shuffleOrder.value.length) {
            shuffleOrder.value = shuffleOrder.value
                .filter((value) => value !== index)
                .map(shift);
        }

        persistQueue();
        prefetchNeighbourArtwork();
    }

    async function teardownPlayback(): Promise<void> {
        stopTicker();
        await runtime?.active?.pause().catch(() => undefined);
        isPlaying.value = false;
        isTrackLoading.value = false;
        if (runtime) runtime.loaded = null;
    }

    /** Re-opens the queue from the previous visit, if there is one. */
    async function restoreLastSource(): Promise<void> {
        if (!ensureRuntime() || playlist.value) return;
        library.ensureLoaded();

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

        const stored = readStoredQueue();
        if (!stored) return;

        if (stored.queue?.tracks?.length) {
            const queue = stored.queue;
            const origin = queue.origin;

            // A saved playlist may have changed since; play it as it is now.
            const saved =
                origin?.type === "library" ? library.getPlaylist(origin.playlistId) : undefined;
            const list = saved ? saved.tracks : queue.tracks;

            const restored = list.flatMap((track) => {
                const copy = snapshotTrack(track);
                return copy ? [copy] : [];
            });
            const at = restored.findIndex((track) => track.id === stored.trackId);

            await startQueue(
                {
                    ...queue,
                    title: saved?.title ?? queue.title,
                    tracks: restored,
                    trackCount: restored.length,
                },
                { autoplay: false, startIndex: at >= 0 ? at : undefined },
            );
            // startQueue starts clean; an edited link queue must stay edited,
            // or the next save would shrink it back to the bare link.
            if (stored.edited && playlist.value) {
                isQueueEdited.value = true;
                persistQueue();
            }
            loadError.value = null;
            return;
        }

        if (!stored.link?.url) return;

        await loadPlaylistUrl(stored.link.url, { startTrackId: stored.trackId });
        // A failed restore should not greet the listener with an error.
        loadError.value = null;
    }

    async function clearPlaylist(): Promise<void> {
        if (runtime) runtime.queueToken++;
        await teardownPlayback();
        playlist.value = null;
        isQueueEdited.value = false;
        currentIndex.value = -1;
        positionMs.value = 0;
        durationMs.value = 0;
        shuffleOrder.value = [];
        loadError.value = null;
        playbackError.value = null;
        providerStatus.value = { kind: "idle" };
        writeJson(SOURCE_KEY, null);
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
        isLocalQueue,
        isQueueEdited,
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
        playTracks,
        playNext,
        addToQueue,
        removeFromQueue,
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
