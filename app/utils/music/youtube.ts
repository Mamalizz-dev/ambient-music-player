/**
 * YouTube integration on the official IFrame Player API.
 *
 * Two things set it apart from the other providers, and both come from
 * YouTube's developer policies rather than from preference:
 *
 *  - the video must be on screen while it plays. Background and audio-only
 *    players are prohibited (Developer Policies III.I.7, III.I.9), so unlike
 *    SoundCloud's offscreen widget this player lives where the cover art
 *    goes — the cover slot lends it a host element;
 *  - nothing may be drawn over it, and its viewport must stay at least
 *    200×200 (Required Minimum Functionality).
 *
 * Playlist contents come from the Data API on the server; see
 * `server/api/music/youtube/playlist.get.ts` for why the player cannot.
 */
import type {
    MusicPlaylist,
    MusicSearchPage,
    MusicSearchType,
    MusicTrack,
    ParsedMusicUrl,
} from "#shared/types/music";
import type { PlaybackAdapter, PlaybackAdapterEvents, PlayerError } from "~/types/player";
import { currentMarket } from "~/utils/music/market";

const IFRAME_API_SRC = "https://www.youtube.com/iframe_api";
/*
 * Generous on purpose. On a slow route to YouTube the bootstrap script was
 * measured taking ~20s and still arriving; giving up at 15s turned "slow"
 * into "broken". The `error` event still catches a script that is blocked.
 */
const READY_TIMEOUT_MS = 30_000;

/** `YT.PlayerState`, inlined so nothing depends on the global being typed. */
const PlayerState = {
    ENDED: 0,
    PLAYING: 1,
    PAUSED: 2,
    BUFFERING: 3,
    CUED: 5,
} as const;

/** The engine could not start at all — no track is at fault. */
const ENGINE_FAILURE = -1;

/* ------------------------------------------------------------------ */
/* IFrame API surface                                                  */
/* ------------------------------------------------------------------ */

interface YouTubePlayer {
    loadVideoById(videoId: string): void;
    cueVideoById(videoId: string): void;
    playVideo(): void;
    pauseVideo(): void;
    seekTo(seconds: number, allowSeekAhead: boolean): void;
    setVolume(volume: number): void;
    getCurrentTime(): number;
    getDuration(): number;
    destroy(): void;
}

interface YouTubePlayerOptions {
    width: string;
    height: string;
    playerVars: Record<string, string | number>;
    events: {
        onReady: () => void;
        onStateChange: (event: { data: number }) => void;
        onError: (event: { data: number }) => void;
    };
}

interface YouTubeNamespace {
    Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer;
}

declare global {
    interface Window {
        // Present, without `Player`, while the API is still booting.
        YT?: Partial<YouTubeNamespace>;
        onYouTubeIframeAPIReady?: () => void;
    }
}

let apiPromise: Promise<YouTubeNamespace> | null = null;

function loadIframeApi(): Promise<YouTubeNamespace> {
    if (window.YT?.Player) return Promise.resolve(window.YT as YouTubeNamespace);

    apiPromise ??= new Promise<YouTubeNamespace>((resolve, reject) => {
        const timer = window.setTimeout(
            () => reject(new Error("youtube-api-timeout")),
            READY_TIMEOUT_MS,
        );

        // A single global callback: chain onto it rather than replace it.
        const previous = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
            previous?.();
            window.clearTimeout(timer);
            if (window.YT?.Player) resolve(window.YT as YouTubeNamespace);
            else reject(new Error("youtube-api-unavailable"));

            // The API can land after we stopped waiting for it. Whatever was
            // queued for the player then gets built, instead of the cover
            // slot staying empty until the listener reloads.
            if (!player && host && request) build();
        };

        if (!document.querySelector(`script[src="${IFRAME_API_SRC}"]`)) {
            const script = document.createElement("script");
            script.src = IFRAME_API_SRC;
            script.async = true;
            script.addEventListener(
                "error",
                () => {
                    window.clearTimeout(timer);
                    reject(new Error("youtube-api-blocked"));
                },
                { once: true },
            );
            document.head.appendChild(script);
        }
    }).catch((error) => {
        apiPromise = null;
        throw error;
    });

    return apiPromise;
}

/** Fetches the API script early, so the player is quick to appear. */
export function prewarmYouTube(): void {
    void loadIframeApi().catch(() => {
        // The real load surfaces any failure; a prewarm has no one to tell.
    });
}

/* ------------------------------------------------------------------ */
/* Engine: one player, hosted by the cover slot                        */
/* ------------------------------------------------------------------ */

interface EngineSink {
    onState(state: number): void;
    onError(code: number): void;
    /** The host went away, taking the player with it. */
    onLost(): void;
}

/** Element the UI lends us. Vue owns it; we only ever append to it. */
let host: HTMLElement | null = null;
/** Our own child of `host`. YouTube swaps it for the iframe. */
let mount: HTMLElement | null = null;
let player: YouTubePlayer | null = null;
let building = false;
/** Bumped whenever a host leaves, so a late `onReady` knows it is stale. */
let generation = 0;
/** What the player should hold, applied whenever it becomes ready. */
let request: { videoId: string; play: boolean } | null = null;
let sink: EngineSink | null = null;
let volume = 100;

function applyRequest(): void {
    if (!player || !request) return;
    if (request.play) player.loadVideoById(request.videoId);
    else player.cueVideoById(request.videoId);
}

function build(): void {
    if (!host || player || building) return;

    building = true;
    const token = generation;
    const target = host;

    void loadIframeApi()
        .then(
            (YT) =>
                new Promise<void>((resolve, reject) => {
                    if (token !== generation || host !== target) return resolve();

                    // Never hand YouTube a node Vue rendered: it replaces the
                    // node it is given, and Vue would later try to remove one
                    // that no longer exists.
                    const element = document.createElement("div");
                    target.appendChild(element);
                    mount = element;

                    const timer = window.setTimeout(
                        () => reject(new Error("youtube-player-timeout")),
                        READY_TIMEOUT_MS,
                    );

                    const instance = new YT.Player(element, {
                        width: "100%",
                        height: "100%",
                        playerVars: {
                            autoplay: 0,
                            // Our transport drives it. The documented way to
                            // say so; YouTube's branding stays as it ships.
                            controls: 0,
                            disablekb: 1,
                            iv_load_policy: 3,
                            playsinline: 1,
                            rel: 0,
                            origin: window.location.origin,
                        },
                        events: {
                            onReady: () => {
                                window.clearTimeout(timer);
                                if (token !== generation) {
                                    instance.destroy();
                                    return resolve();
                                }
                                player = instance;
                                player.setVolume(volume);
                                applyRequest();
                                resolve();
                            },
                            onStateChange: (event) => {
                                if (token === generation) sink?.onState(event.data);
                            },
                            onError: (event) => {
                                if (token === generation) sink?.onError(event.data);
                            },
                        },
                    });
                }),
        )
        .catch((error) => {
            console.error("[youtube] player failed to start", error);
            if (token === generation) sink?.onError(ENGINE_FAILURE);
        })
        .finally(() => {
            building = false;
        });
}

function requestVideo(videoId: string, play: boolean): void {
    request = { videoId, play };
    if (player) applyRequest();
    else build();
}

/** Called by the cover slot once it has a box for the player. */
export function attachYouTubeHost(element: HTMLElement): void {
    if (host === element) return;
    if (host) detachYouTubeHost(host);
    host = element;
    if (request) build();
}

/** Called when that box is leaving the page. The player leaves with it. */
export function detachYouTubeHost(element: HTMLElement): void {
    if (host !== element) return;

    generation++;
    host = null;
    try {
        player?.destroy();
    } catch {
        // Already gone with its iframe.
    }
    player = null;
    mount?.remove();
    mount = null;
    sink?.onLost();
}

/* ------------------------------------------------------------------ */
/* Metadata                                                            */
/* ------------------------------------------------------------------ */

function errorCode(error: unknown): string | undefined {
    return (error as { data?: { data?: { code?: string } } })?.data?.data?.code;
}

const KIND_NOUN: Record<ParsedMusicUrl["kind"], string> = {
    playlist: "playlist",
    album: "album",
    track: "video",
    artist: "channel",
};

function toPlayerError(error: unknown, kind: ParsedMusicUrl["kind"] = "playlist"): PlayerError {
    const noun = KIND_NOUN[kind];

    switch (errorCode(error)) {
        case "invalid-url":
            return {
                code: "invalid-url",
                message: `That doesn't look like a YouTube ${noun} link.`,
            };
        case "not-found":
            return {
                code: "not-found",
                message:
                    kind === "artist"
                        ? "Couldn't find that YouTube channel."
                        : `That YouTube ${noun} doesn't exist, or it's private.`,
            };
        case "empty":
            return {
                code: "empty-playlist",
                message: "That channel has no uploads that can play here.",
            };
        case "not-configured":
            return {
                code: "not-configured",
                message:
                    "YouTube needs a YouTube Data API key. Add NUXT_YOUTUBE_API_KEY to .env and restart the app.",
            };
        case "misconfigured":
            return {
                code: "not-configured",
                message:
                    "YouTube rejected the API key. Check that YouTube Data API v3 is enabled for the key in Google Cloud.",
            };
        case "quota":
            return {
                code: "network",
                message:
                    "YouTube's daily limit for this app is used up. It resets at midnight Pacific time — SoundCloud links still work meanwhile.",
            };
        case "invalid-query":
            return { code: "invalid-url", message: "Type something to search for." };
        default:
            return {
                code: "network",
                message: "Couldn't reach YouTube. Check your connection and try again.",
                action: "retry",
            };
    }
}

const ENDPOINT: Record<ParsedMusicUrl["kind"], string> = {
    playlist: "/api/music/youtube/playlist",
    album: "/api/music/youtube/playlist",
    track: "/api/music/youtube/video",
    artist: "/api/music/youtube/channel",
};

export async function fetchYouTubePlaylist(
    parsed: ParsedMusicUrl,
): Promise<MusicPlaylist> {
    let playlist: MusicPlaylist;

    try {
        playlist = await $fetch<MusicPlaylist>(ENDPOINT[parsed.kind], {
            query: { id: parsed.id, market: currentMarket() },
        });
    } catch (error) {
        throw toPlayerError(error, parsed.kind);
    }

    // A list of nothing but refusals is worse than an error: it looks like
    // it should work, and nothing happens when play is pressed.
    if (playlist.tracks.length && !playlist.tracks.some((track) => track.playable)) {
        const only = playlist.tracks.length === 1 ? playlist.tracks[0] : null;
        throw <PlayerError>{
            code: "empty-playlist",
            message: only
                ? `That video can't play here: ${only.unavailableReason?.toLowerCase() ?? "it's unavailable"}.`
                : "None of these videos can be played here — their uploaders block embedding, or they're not available in your region.",
        };
    }

    return playlist;
}

/**
 * One page of search results. Searching costs a hundredth of the app's
 * daily YouTube allowance, so callers search on submit, never as-you-type.
 */
export async function searchYouTube(
    query: string,
    type: MusicSearchType,
    pageToken?: string,
): Promise<MusicSearchPage> {
    try {
        return await $fetch<MusicSearchPage>("/api/music/youtube/search", {
            query: { q: query, type, pageToken, market: currentMarket() },
        });
    } catch (error) {
        throw toPlayerError(error);
    }
}

/* ------------------------------------------------------------------ */
/* Playback adapter                                                    */
/* ------------------------------------------------------------------ */

const ERROR_COPY: Record<number, string> = {
    2: "YouTube rejected that video.",
    5: "YouTube couldn't play that video in this browser.",
    100: "That video was removed or made private.",
    101: "The uploader doesn't allow this video to play outside YouTube.",
    150: "The uploader doesn't allow this video to play outside YouTube.",
    [ENGINE_FAILURE]: "YouTube's player couldn't be loaded.",
};

export function createYouTubeAdapter(): PlaybackAdapter {
    let events: PlaybackAdapterEvents | null = null;
    let videoId: string | null = null;

    let playing = false;
    let durationMs = 0;
    let positionBase = 0;
    let positionBaseAt = 0;
    let lastReported = -1;

    const rebase = (positionMs: number) => {
        positionBase = positionMs;
        positionBaseAt = performance.now();
    };

    const readDuration = () => {
        const ms = Math.round((player?.getDuration() ?? 0) * 1000);
        if (ms > 0 && ms !== durationMs) {
            durationMs = ms;
            events?.onDurationChange(ms);
        }
    };

    const setPlaying = (value: boolean) => {
        if (value === playing) return;
        playing = value;
        events?.onPlayingChange(value);
    };

    const engineSink: EngineSink = {
        onState(state) {
            switch (state) {
                case PlayerState.PLAYING:
                    readDuration();
                    rebase((player?.getCurrentTime() ?? 0) * 1000);
                    events?.onLoadingChange(false);
                    setPlaying(true);
                    break;
                case PlayerState.PAUSED:
                    rebase((player?.getCurrentTime() ?? 0) * 1000);
                    setPlaying(false);
                    break;
                case PlayerState.BUFFERING:
                    events?.onLoadingChange(true);
                    break;
                case PlayerState.ENDED:
                    setPlaying(false);
                    events?.onEnded();
                    break;
                case PlayerState.CUED:
                    events?.onLoadingChange(false);
                    break;
            }
        },

        onError(code) {
            setPlaying(false);
            events?.onLoadingChange(false);
            events?.onError({
                code: "playback",
                message: ERROR_COPY[code] ?? "YouTube couldn't play that video.",
                // A video refusing to play is one track's problem and the
                // queue moves on. The player failing to start is everyone's.
                recoverable: code !== ENGINE_FAILURE,
            });
        },

        onLost() {
            setPlaying(false);
            events?.onLoadingChange(false);
        },
    };

    const reset = (track: MusicTrack) => {
        videoId = track.providerTrackId;
        durationMs = track.durationMs ?? 0;
        lastReported = -1;
        rebase(0);
    };

    return {
        provider: "youtube",

        async init(nextEvents) {
            events = nextEvents;
            sink = engineSink;
            events.onStatusChange({ kind: "idle" });
        },

        async prepare() {
            prewarmYouTube();
        },

        cue(track) {
            reset(track);
            requestVideo(track.providerTrackId, false);
        },

        async load(track) {
            events?.onLoadingChange(true);
            reset(track);
            requestVideo(track.providerTrackId, true);
        },

        async play() {
            if (!videoId) return;
            // A cued or paused video resumes in place; `loadVideoById` would
            // restart it from the top.
            if (player) player.playVideo();
            else requestVideo(videoId, true);
        },

        async pause() {
            player?.pauseVideo();
        },

        async seek(positionMs) {
            rebase(positionMs);
            lastReported = -1;
            player?.seekTo(positionMs / 1000, true);
        },

        setVolume(next) {
            volume = Math.round(Math.min(1, Math.max(0, next)) * 100);
            player?.setVolume(volume);
        },

        getPositionMs() {
            // `getCurrentTime()` reads a value YouTube pushes over
            // postMessage a few times a second — cheap, but coarse. It is
            // the anchor; the gaps between updates are interpolated.
            if (player) {
                const reported = player.getCurrentTime() * 1000;
                if (reported !== lastReported) {
                    lastReported = reported;
                    rebase(reported);
                }
            }

            if (!playing) return positionBase;
            const estimated = positionBase + (performance.now() - positionBaseAt);
            return durationMs ? Math.min(estimated, durationMs) : estimated;
        },

        destroy() {
            if (sink === engineSink) sink = null;
            events = null;
        },
    };
}
