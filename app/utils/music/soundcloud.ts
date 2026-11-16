/**
 * SoundCloud integration built on the public Widget API.
 *
 * The widget is SoundCloud's supported embedded player: it streams through
 * their own iframe, counts plays for the artist, and needs no credentials.
 * We never touch the audio stream ourselves — we drive the widget and render
 * our own chrome around it, keeping the required permalink attribution on
 * every track.
 */
import type {
    MusicPlaylist,
    MusicTrack,
    ParsedMusicUrl,
} from "#shared/types/music";
import type { PlaybackAdapter, PlaybackAdapterEvents, PlayerError } from "~/types/player";

const WIDGET_API_SRC = "https://w.soundcloud.com/player/api.js";
const READY_TIMEOUT_MS = 12_000;
/**
 * How long a track may sit at position zero after we asked it to play.
 *
 * SoundCloud accepts the request and reports PLAY even for tracks it will
 * not stream to this listener — monetized tracks outside a supported region,
 * for example. The playhead simply never moves. Waiting on it is the only
 * signal the Widget API gives us.
 */
const STALL_TIMEOUT_MS = 15_000;

/*
 * The widget returns a set's sounds immediately, but only the first five
 * carry any detail; the rest arrive as bare ids and fill in over the next
 * few seconds, unprompted. Measured on a 110-track set: 5 hydrated at 0ms,
 * 20 by 0.8s, 40 by 1.6s, 80 by 2.0s, all 110 by 2.8s.
 *
 * So reading once — or once more after a fixed pause — returns whatever
 * happened to have landed, which is why a set would come back five tracks
 * long and a different length on every reload.
 */
const HYDRATION_POLL_MS = 150;
const HYDRATION_TIMEOUT_MS = 15_000;
/**
 * Give up once nothing new has arrived for this long.
 *
 * Generous on purpose: the total is known from the first read, so this is
 * only reached when some entries will never hydrate — a deleted track, or
 * SoundCloud throttling a burst of loads. Being impatient here is what
 * produces a half-length set.
 */
const HYDRATION_STALL_MS = 5_000;

/* ------------------------------------------------------------------ */
/* Widget API surface                                                  */
/* ------------------------------------------------------------------ */

interface SoundCloudUser {
    username?: string;
    permalink_url?: string;
    avatar_url?: string;
}

interface SoundCloudSound {
    id?: number;
    kind?: string;
    title?: string;
    duration?: number;
    permalink_url?: string;
    artwork_url?: string | null;
    waveform_url?: string;
    streamable?: boolean;
    policy?: string;
    user?: SoundCloudUser;
}

interface SoundCloudWidget {
    bind(eventName: string, listener: (payload?: unknown) => void): void;
    unbind(eventName: string): void;
    load(url: string, options?: Record<string, unknown>): void;
    play(): void;
    pause(): void;
    seekTo(milliseconds: number): void;
    setVolume(volume: number): void;
    getSounds(callback: (sounds: SoundCloudSound[]) => void): void;
    getCurrentSound(callback: (sound: SoundCloudSound | null) => void): void;
    getDuration(callback: (duration: number) => void): void;
    getPosition(callback: (position: number) => void): void;
}

interface SoundCloudWidgetFactory {
    (element: HTMLIFrameElement | string): SoundCloudWidget;
    Events: Record<string, string>;
}

declare global {
    interface Window {
        SC?: { Widget: SoundCloudWidgetFactory };
    }
}

let scriptPromise: Promise<SoundCloudWidgetFactory> | null = null;

function loadWidgetApi(): Promise<SoundCloudWidgetFactory> {
    if (window.SC?.Widget) return Promise.resolve(window.SC.Widget);

    scriptPromise ??= new Promise<SoundCloudWidgetFactory>((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(
            `script[src="${WIDGET_API_SRC}"]`,
        );
        const script = existing ?? document.createElement("script");

        const settle = () => {
            if (window.SC?.Widget) resolve(window.SC.Widget);
            else reject(new Error("soundcloud-api-unavailable"));
        };

        script.addEventListener("load", settle, { once: true });
        script.addEventListener(
            "error",
            () => reject(new Error("soundcloud-api-blocked")),
            { once: true },
        );

        if (!existing) {
            script.src = WIDGET_API_SRC;
            script.async = true;
            document.head.appendChild(script);
        }
    }).catch((error) => {
        scriptPromise = null;
        throw error;
    });

    return scriptPromise;
}

/* ------------------------------------------------------------------ */
/* Normalization                                                       */
/* ------------------------------------------------------------------ */

/** SoundCloud serves `-large` (100px) by default; ask for the big one. */
function upgradeArtwork(url: string | null | undefined): string | undefined {
    if (!url) return undefined;
    return url.replace(/-large(\.[a-z]+)$/i, "-t500x500$1");
}

function normalizeSound(sound: SoundCloudSound): MusicTrack | null {
    if (!sound.id) return null;

    const permalink = sound.permalink_url ?? "";
    // Partially-hydrated entries come back with an id and little else.
    const isHydrated = Boolean(sound.title);
    // `policy: 'SNIP'` means the widget will only play a 30s preview.
    const blocked = sound.streamable === false || sound.policy === "BLOCK";

    return {
        id: `soundcloud:${sound.id}`,
        providerTrackId: permalink || String(sound.id),
        provider: "soundcloud",
        title: isHydrated ? sound.title!.trim() : "Unavailable track",
        artist: sound.user?.username?.trim() || "Unknown artist",
        artworkUrl:
            upgradeArtwork(sound.artwork_url) ??
            upgradeArtwork(sound.user?.avatar_url),
        durationMs: sound.duration,
        waveformUrl: sound.waveform_url,
        externalUrl: permalink,
        artistUrl: sound.user?.permalink_url,
        playable: isHydrated && !blocked && Boolean(permalink),
        unavailableReason: !isHydrated
            ? "Could not be loaded"
            : blocked
              ? "Not available for streaming"
              : undefined,
    };
}

/* ------------------------------------------------------------------ */
/* Engine — one hidden widget shared by metadata and playback          */
/* ------------------------------------------------------------------ */

interface EngineState {
    iframe: HTMLIFrameElement;
    widget: SoundCloudWidget;
    events: Record<string, string>;
}

let engine: EngineState | null = null;
/** Guards against two callers racing to build the one widget. */
let enginePromise: Promise<EngineState> | null = null;
/** What the widget currently holds — loading it again wastes seconds. */
let engineUrl: string | null = null;
/** Guards against overlapping `load()` calls resolving out of order. */
let loadToken = 0;

function createHost(initialUrl: string): HTMLIFrameElement {
    const iframe = document.createElement("iframe");

    iframe.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(
        initialUrl,
    )}&auto_play=false&show_artwork=false&visual=false&hide_related=true&show_comments=false&buying=false&sharing=false&download=false`;
    // Permissions delegated to the cross-origin frame. Without `autoplay` a
    // track change after the first gesture is blocked; without
    // `encrypted-media` the widget cannot decrypt protected streams.
    iframe.allow = "autoplay; encrypted-media";
    iframe.title = "SoundCloud player";
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    // A real box, parked off-screen. At 1x1 the widget's own waveform canvas
    // has zero size and its renderer throws; `display:none` would suspend it.
    iframe.width = "400";
    iframe.height = "180";
    iframe.style.cssText =
        "position:fixed;width:400px;height:180px;left:-10000px;top:0;opacity:0;pointer-events:none;border:0;";

    document.body.appendChild(iframe);
    return iframe;
}

function once(
    widget: SoundCloudWidget,
    eventName: string,
    timeoutMs: number,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
            widget.unbind(eventName);
            reject(new Error("soundcloud-timeout"));
        }, timeoutMs);

        widget.bind(eventName, () => {
            window.clearTimeout(timer);
            widget.unbind(eventName);
            resolve();
        });
    });
}

function ensureEngine(initialUrl: string): Promise<EngineState> {
    if (engine) return Promise.resolve(engine);

    enginePromise ??= (async () => {
        const factory = await loadWidgetApi();
        const iframe = createHost(initialUrl);
        const widget = factory(iframe);
        const events = factory.Events;

        await once(widget, events.READY!, READY_TIMEOUT_MS);

        engine = { iframe, widget, events };
        // The iframe was created with this URL, so it is already loaded.
        engineUrl = initialUrl;
        return engine;
    })().catch((error) => {
        enginePromise = null;
        throw error;
    });

    return enginePromise;
}

/**
 * Starts building the widget before anyone asks for a playlist.
 *
 * Booting the iframe is the slowest part of a SoundCloud load — measured at
 * 5.4s of an 8.3s total, against 2.5s for reading the set. Beginning it the
 * moment a SoundCloud link is recognised hides that behind the time it takes
 * someone to reach for the button.
 */
export function prewarmSoundCloud(url: string): void {
    if (engine || enginePromise) return;
    void ensureEngine(url).catch(() => {
        // A failed prewarm is not an error anyone asked about; the real
        // load will surface it.
    });
}

function loadIntoWidget(
    state: EngineState,
    url: string,
    autoPlay: boolean,
): Promise<void> {
    const token = ++loadToken;
    engineUrl = url;

    return new Promise((resolve, reject) => {
        const timer = window.setTimeout(
            () => reject(new Error("soundcloud-timeout")),
            READY_TIMEOUT_MS,
        );

        state.widget.load(url, {
            auto_play: autoPlay,
            show_artwork: false,
            visual: false,
            hide_related: true,
            show_comments: false,
            sharing: false,
            buying: false,
            download: false,
            callback: () => {
                window.clearTimeout(timer);
                if (token !== loadToken) {
                    // A newer load superseded this one.
                    reject(new Error("soundcloud-superseded"));
                    return;
                }
                resolve();
            },
        });
    });
}

function readSounds(state: EngineState): Promise<SoundCloudSound[]> {
    return new Promise((resolve) => {
        const timer = window.setTimeout(() => resolve([]), READY_TIMEOUT_MS);
        state.widget.getSounds((sounds) => {
            window.clearTimeout(timer);
            resolve(sounds ?? []);
        });
    });
}

const delay = (ms: number) =>
    new Promise((resolve) => window.setTimeout(resolve, ms));

function hydratedCount(sounds: SoundCloudSound[]): number {
    return sounds.reduce((total, sound) => total + (sound.title ? 1 : 0), 0);
}

/**
 * Polls until every sound has its detail, rather than guessing at a delay.
 *
 * Returns early the moment the set is complete, so a small set costs one
 * read. A set where some entries never hydrate — deleted or region-locked
 * tracks — ends on the stall timer instead of burning the full timeout.
 */
async function readHydratedSounds(
    state: EngineState,
): Promise<SoundCloudSound[]> {
    let best = await readSounds(state);
    let bestHydrated = hydratedCount(best);

    if (best.length && bestHydrated === best.length) return best;

    const startedAt = performance.now();
    let lastProgressAt = startedAt;

    while (performance.now() - startedAt < HYDRATION_TIMEOUT_MS) {
        await delay(HYDRATION_POLL_MS);

        const sounds = await readSounds(state);
        const hydrated = hydratedCount(sounds);

        // Keep whichever read is furthest along; the widget never goes back,
        // but a read can race a reload and come back short.
        if (sounds.length > best.length || hydrated > bestHydrated) {
            best = sounds;
            bestHydrated = hydrated;
            lastProgressAt = performance.now();
        }

        // `best.length` is the real size of the set from the first read, so
        // this is a true completion check, not a guess at one.
        if (best.length && bestHydrated === best.length) break;
        if (performance.now() - lastProgressAt > HYDRATION_STALL_MS) break;
    }

    return best;
}

/* ------------------------------------------------------------------ */
/* Metadata provider                                                   */
/* ------------------------------------------------------------------ */

function playlistTitleFromUrl(parsed: ParsedMusicUrl): string {
    const slug = parsed.id.split("/").at(-1) ?? "";
    return (
        slug
            .split("-")
            .filter(Boolean)
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join(" ") || "SoundCloud set"
    );
}

export async function fetchSoundCloudPlaylist(
    parsed: ParsedMusicUrl,
): Promise<MusicPlaylist> {
    let state: EngineState;

    try {
        state = await ensureEngine(parsed.url);
        if (engineUrl !== parsed.url) {
            await loadIntoWidget(state, parsed.url, false);
        }
    } catch (error) {
        console.error("[soundcloud] widget failed to load the set", error);
        throw <PlayerError>{
            code: "network",
            message:
                "SoundCloud's player could not be reached. Check the link, or try again.",
            action: "retry",
        };
    }

    const sounds = await readHydratedSounds(state);

    const tracks = sounds
        .map(normalizeSound)
        .filter((track): track is MusicTrack => track !== null);

    if (!tracks.length) {
        throw <PlayerError>{
            code: "empty-playlist",
            message:
                "That SoundCloud set is empty, private, or has no streamable tracks.",
        };
    }

    const owner = sounds.find((sound) => sound.user?.username)?.user;

    return {
        id: `soundcloud:${parsed.id}`,
        provider: "soundcloud",
        title: playlistTitleFromUrl(parsed),
        artworkUrl: tracks.find((track) => track.artworkUrl)?.artworkUrl,
        owner: owner?.username,
        externalUrl: parsed.url,
        sourceUrl: parsed.url,
        trackCount: tracks.length,
        tracks,
    };
}

/* ------------------------------------------------------------------ */
/* Playback adapter                                                    */
/* ------------------------------------------------------------------ */

export function createSoundCloudAdapter(): PlaybackAdapter {
    let events: PlaybackAdapterEvents | null = null;
    let state: EngineState | null = null;
    let bound = false;

    let playing = false;
    let durationMs = 0;
    let reportedPositionMs = 0;
    let reportedAt = 0;
    let volume = 1;
    let fallbackUrl = "https://soundcloud.com/discover";

    let stallTimer: number | null = null;
    let pauseRequested = false;
    /** The widget said it started; only then can a dead playhead mean refusal. */
    let sawPlay = false;
    let stallRearmed = false;
    /**
     * Whether the widget has ever reported a non-zero position for this
     * track. Until it has, there is nothing to interpolate from — guessing
     * would make the clock run while the stream is actually dead.
     */
    let hasRealPosition = false;

    const clearStallWatch = () => {
        if (stallTimer !== null) {
            window.clearTimeout(stallTimer);
            stallTimer = null;
        }
    };

    const reportStall = () => {
        clearStallWatch();
        playing = false;
        events?.onLoadingChange(false);
        events?.onPlayingChange(false);
        events?.onError({
            code: "playback",
            message: "SoundCloud won't stream this track here.",
            recoverable: true,
        });
    };

    const watchForStall = () => {
        clearStallWatch();
        stallTimer = window.setTimeout(() => {
            stallTimer = null;
            if (reportedPositionMs > 0) return;

            // No PLAY yet means the widget is still fetching, not refusing.
            // A slow connection deserves one more window before we give up.
            if (!sawPlay && !stallRearmed) {
                stallRearmed = true;
                watchForStall();
                return;
            }

            reportStall();
        }, STALL_TIMEOUT_MS);
    };

    const emitPosition = (positionMs: number) => {
        reportedPositionMs = positionMs;
        reportedAt = performance.now();

        if (positionMs > 0) {
            // The stream is genuinely running, so stop watching for a stall.
            hasRealPosition = true;
            clearStallWatch();
        }
    };

    /**
     * (Re)attaches our listeners.
     *
     * `widget.load()` tears down the widget's internal state along with any
     * handlers bound before it, so this has to run again after every load.
     * It unbinds first so repeated calls cannot stack duplicates.
     */
    const bindEvents = (target: EngineState) => {
        bound = true;

        const { widget, events: names } = target;

        for (const name of Object.values(names)) widget.unbind(name);

        widget.bind(names.PLAY!, () => {
            playing = true;
            sawPlay = true;
            events?.onLoadingChange(false);
            events?.onPlayingChange(true);
            widget.getDuration((value) => {
                if (value > 0) {
                    durationMs = value;
                    events?.onDurationChange(value);
                }
            });
        });

        widget.bind(names.PAUSE!, () => {
            // The widget also emits PAUSE at the end of a sound, just before
            // FINISH — treating that as a user pause would stall the queue.
            if (durationMs && reportedPositionMs >= durationMs - 800) return;

            // A position-zero PAUSE is not a signal on its own: the widget
            // emits one while tearing down the previous sound on every load.
            // Only the watchdog decides that a stream was refused.
            pauseRequested = false;
            playing = false;
            events?.onPlayingChange(false);
        });

        widget.bind(names.PLAY_PROGRESS!, (payload) => {
            const position = (payload as { currentPosition?: number })
                ?.currentPosition;
            if (typeof position === "number") emitPosition(position);
        });

        widget.bind(names.SEEK!, (payload) => {
            const position = (payload as { currentPosition?: number })
                ?.currentPosition;
            if (typeof position === "number") {
                emitPosition(position);
                events?.onPositionSync?.(position);
            }
        });

        widget.bind(names.FINISH!, () => {
            playing = false;
            events?.onPlayingChange(false);
            events?.onEnded();
        });

        widget.bind(names.ERROR!, () => {
            playing = false;
            events?.onLoadingChange(false);
            events?.onPlayingChange(false);
            events?.onError({
                code: "playback",
                message: "SoundCloud could not play this track.",
            });
        });
    };

    const ensure = async (): Promise<EngineState> => {
        if (state) return state;
        state = await ensureEngine(fallbackUrl);
        bindEvents(state);
        state.widget.setVolume(Math.round(volume * 100));
        return state;
    };

    return {
        provider: "soundcloud",

        async init(nextEvents) {
            events = nextEvents;
            // The widget is created lazily on first playback so an idle page
            // never pays for a third-party iframe.
            events.onStatusChange({ kind: "idle" });
        },

        async prepare(playlist) {
            fallbackUrl = playlist.sourceUrl;
            if (engine) bindEvents(engine);
            events?.onStatusChange({ kind: "ready" });
        },

        async load(track) {
            events?.onLoadingChange(true);
            clearStallWatch();
            pauseRequested = false;
            sawPlay = false;
            stallRearmed = false;
            hasRealPosition = false;
            durationMs = track.durationMs ?? 0;
            reportedPositionMs = 0;
            reportedAt = performance.now();

            try {
                const target = await ensure();
                await loadIntoWidget(target, track.externalUrl, true);

                bindEvents(target);
                target.widget.setVolume(Math.round(volume * 100));
                watchForStall();
                // `auto_play` is honoured inconsistently across browsers;
                // asking explicitly is harmless when it already started.
                target.widget.play();
                target.widget.getDuration((value) => {
                    if (value > 0) {
                        durationMs = value;
                        events?.onDurationChange(value);
                    }
                });

                events?.onStatusChange({ kind: "ready" });
            } catch (error) {
                if ((error as Error).message === "soundcloud-superseded") return;

                console.error("[soundcloud] could not load track", error);
                events?.onLoadingChange(false);
                events?.onError({
                    code: "playback",
                    message: "SoundCloud could not load this track.",
                });
            }
        },

        async play() {
            const target = await ensure();
            pauseRequested = false;
            if (reportedPositionMs <= 0) watchForStall();
            target.widget.play();
        },

        async pause() {
            if (!state) return;
            pauseRequested = true;
            clearStallWatch();
            state.widget.pause();
        },

        async seek(positionMs) {
            if (!state) return;
            emitPosition(positionMs);
            state.widget.seekTo(Math.max(0, Math.round(positionMs)));
        },

        setVolume(next) {
            volume = next;
            state?.widget.setVolume(Math.round(next * 100));
        },

        getPositionMs() {
            // Interpolating before the provider has confirmed any progress
            // would show a running clock over silence.
            if (!playing || !hasRealPosition) return reportedPositionMs;
            // PLAY_PROGRESS is coarse; interpolate so the bar moves smoothly.
            const elapsed = performance.now() - reportedAt;
            const estimated = reportedPositionMs + elapsed;
            return durationMs ? Math.min(estimated, durationMs) : estimated;
        },

        destroy() {
            clearStallWatch();
            if (state) {
                for (const name of Object.values(state.events)) {
                    state.widget.unbind(name);
                }
                state.iframe.remove();
            }
            if (engine && state && engine.iframe === state.iframe) {
                engine = null;
                engineUrl = null;
            }
            state = null;
            bound = false;
            events = null;
        },
    };
}
