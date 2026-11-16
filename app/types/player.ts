import type {
    MusicPlaylist,
    MusicProviderId,
    MusicTrack,
} from "#shared/types/music";

export type RepeatMode = "off" | "all" | "one";

/**
 * Whether a provider can actually produce sound right now.
 *
 * The UI renders this verbatim — we never claim playback works when it does
 * not, and we never surface a raw API error to the listener.
 */
export type ProviderStatusKind =
    | "idle"
    | "connecting"
    | "ready"
    | "auth-required"
    | "premium-required"
    | "unsupported"
    | "error";

export interface ProviderStatus {
    kind: ProviderStatusKind;
    /** One short sentence, safe to render. */
    message?: string;
}

export type PlayerErrorCode =
    | "invalid-url"
    | "unsupported-provider"
    | "not-configured"
    | "not-found"
    | "forbidden"
    | "empty-playlist"
    | "network"
    | "auth"
    | "premium"
    | "playback"
    | "unknown";

export interface PlayerError {
    code: PlayerErrorCode;
    /** User-facing copy. Never a raw provider message. */
    message: string;
    /** Optional recovery affordance rendered next to the message. */
    action?: "retry" | "connect-spotify";
    /**
     * True when the failure is specific to one track, so the player may mark
     * it unavailable and move on instead of stalling the whole queue.
     */
    recoverable?: boolean;
}

/* -------------------------------------------------------------------------
   Playback side of a provider
   ---------------------------------------------------------------------- */

/**
 * Callbacks an adapter pushes *state changes* through.
 *
 * Note what is missing: there is no per-frame time callback. Playback
 * position is pulled by the render layer via `getPositionMs()` so that a
 * moving progress bar never touches Vue's reactivity graph.
 */
export interface PlaybackAdapterEvents {
    onPlayingChange(isPlaying: boolean): void;
    onLoadingChange(isLoading: boolean): void;
    onDurationChange(durationMs: number): void;
    onStatusChange(status: ProviderStatus): void;
    onEnded(): void;
    onError(error: PlayerError): void;
    /**
     * Fired when the provider reports a position jump we did not initiate
     * (seek acknowledged, track restarted). Low frequency by contract.
     */
    onPositionSync?(positionMs: number): void;
}

export interface PlaybackAdapter {
    readonly provider: MusicProviderId;

    /** Idempotent. Safe to call before the listener has authenticated. */
    init(events: PlaybackAdapterEvents): Promise<void>;

    /** Called once per playlist load so the adapter can prepare its source. */
    prepare(playlist: MusicPlaylist): Promise<void>;

    /** Load a track and begin playback. */
    load(track: MusicTrack): Promise<void>;

    /**
     * Shows a track without starting it. Optional: only a provider with
     * something to show before playback — YouTube's poster frame — has a
     * reason to implement it.
     */
    cue?(track: MusicTrack): void;

    play(): Promise<void>;
    pause(): Promise<void>;
    seek(positionMs: number): Promise<void>;
    /** `volume` is 0 → 1. Muting is handled by the store, not the adapter. */
    setVolume(volume: number): void;

    /**
     * Non-reactive, cheap, safe to call every animation frame.
     * Returns the best local estimate of the playhead in milliseconds.
     */
    getPositionMs(): number;

    /** Present only on providers that require the listener to authenticate. */
    connect?(): Promise<void>;
    disconnect?(): void;

    destroy(): void;
}
