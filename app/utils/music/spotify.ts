/**
 * Spotify integration.
 *
 * Metadata comes from the Web API — server-side via Client Credentials so a
 * listener can browse a public playlist without signing in, falling back to
 * their own token when the server has no secret configured.
 *
 * Playback is the official Web Playback SDK, which requires a Premium account
 * and an OAuth session. When either is missing we say so; we never pretend to
 * play, and we never go near the audio stream itself.
 */
import type { MusicPlaylist, MusicTrack, ParsedMusicUrl } from "#shared/types/music";
import {
    normalizeSpotifyAlbum,
    normalizeSpotifyArtist,
    normalizeSpotifyPlaylist,
    normalizeSpotifySingle,
    normalizeSpotifyTrack,
    type SpotifyAlbumObject,
    type SpotifyArtistObject,
    type SpotifyPlaylistObject,
    type SpotifyTrackObject,
} from "#shared/music/normalizeSpotify";
import type {
    PlaybackAdapter,
    PlaybackAdapterEvents,
    PlayerError,
} from "~/types/player";
import { currentMarket } from "~/utils/music/market";
import { peekPendingSource } from "~/utils/music/pendingSource";
import {
    beginSpotifyAuthorization,
    clearSpotifySession,
    getSpotifyAccessToken,
    hasSpotifySession,
    isSpotifyConfigured,
} from "~/utils/music/spotifyAuth";

const SDK_SRC = "https://sdk.scdn.co/spotify-player.js";
const API = "https://api.spotify.com/v1";
const PLAYER_NAME = "Ambient";
const MAX_TRACKS = 500;
const PAGE_SIZE = 50;

/* ------------------------------------------------------------------ */
/* Metadata                                                            */
/* ------------------------------------------------------------------ */

function authorizedFetch<T>(path: string, token: string, query?: Record<string, unknown>) {
    return $fetch<T>(`${API}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        query,
    });
}

/** Client-side paging, used only when the server has no Spotify secret. */
async function fetchWithUserToken(
    parsed: ParsedMusicUrl,
    token: string,
): Promise<MusicPlaylist> {
    const market = currentMarket();
    const query = market ? { market } : {};

    if (parsed.kind === "track") {
        const track = await authorizedFetch<SpotifyTrackObject>(
            `/tracks/${parsed.id}`,
            token,
            query,
        );
        return normalizeSpotifySingle(track);
    }

    if (parsed.kind === "artist") {
        const [artist, top] = await Promise.all([
            authorizedFetch<SpotifyArtistObject>(`/artists/${parsed.id}`, token),
            authorizedFetch<{ tracks?: SpotifyTrackObject[] }>(
                `/artists/${parsed.id}/top-tracks`,
                token,
                { market: market ?? "US" },
            ),
        ]);
        return normalizeSpotifyArtist(artist, top.tracks ?? []);
    }

    if (parsed.kind === "album") {
        const album = await authorizedFetch<SpotifyAlbumObject>(
            `/albums/${parsed.id}`,
            token,
            query,
        );
        const raw: SpotifyTrackObject[] = [];
        let offset = 0;

        for (;;) {
            const page = await authorizedFetch<{
                next?: string | null;
                items?: SpotifyTrackObject[];
            }>(`/albums/${parsed.id}/tracks`, token, {
                limit: PAGE_SIZE,
                offset,
                ...query,
            });
            raw.push(...(page.items ?? []));
            if (!page.next || raw.length >= MAX_TRACKS) break;
            offset += PAGE_SIZE;
        }

        return normalizeSpotifyAlbum(album, raw, parsed.url);
    }

    const playlist = await authorizedFetch<SpotifyPlaylistObject>(
        `/playlists/${parsed.id}`,
        token,
        query,
    );

    const tracks: MusicTrack[] = [];
    let offset = 0;

    for (;;) {
        const page = await authorizedFetch<{
            next?: string | null;
            items?: Array<{ is_local?: boolean; track?: SpotifyTrackObject | null }>;
        }>(`/playlists/${parsed.id}/tracks`, token, {
            limit: PAGE_SIZE,
            offset,
            ...query,
        });

        for (const item of page.items ?? []) {
            if (!item.track) continue;
            const normalized = normalizeSpotifyTrack({
                ...item.track,
                is_local: item.is_local ?? item.track.is_local,
            });
            if (normalized) tracks.push(normalized);
        }

        if (!page.next || tracks.length >= MAX_TRACKS) break;
        offset += PAGE_SIZE;
    }

    return normalizeSpotifyPlaylist(playlist, tracks, parsed.url);
}

/**
 * Spotify's own words about a refusal, from either shape it can arrive in:
 * proxied through our server, or straight from the Web API.
 */
function reasonFrom(error: unknown): string | undefined {
    const candidate =
        (error as { data?: { data?: { reason?: string } } })?.data?.data?.reason ??
        (error as { data?: { error?: { message?: string } } })?.data?.error?.message;
    return typeof candidate === "string" && candidate.trim()
        ? candidate.trim()
        : undefined;
}

/** Appends Spotify's explanation when there is one worth reading. */
function withReason(message: string, reason: string | undefined): string {
    return reason ? `${message} Spotify said: "${reason}".` : message;
}

function toPlayerError(error: unknown): PlayerError {
    const data = (error as { data?: { data?: { code?: string } } })?.data?.data;
    const status = (error as { statusCode?: number })?.statusCode;
    const reason = reasonFrom(error);

    switch (data?.code ?? status) {
        case "not-found":
        case 404:
            return {
                code: "not-found",
                message: withReason(
                    "Spotify wouldn't share that. It may be private — and editorial or algorithmic playlists are closed to third-party apps.",
                    reason,
                ),
            };

        // A rejected token is not a private playlist. Reconnecting fixes one
        // and does nothing for the other, so they cannot share a message.
        case "auth":
        case 401:
            return {
                code: "auth",
                message: withReason(
                    "Spotify rejected the session. Connect again.",
                    reason,
                ),
                action: "connect-spotify",
            };

        case "forbidden":
        case 403:
            /*
             * Spotify now gates the Web API on the *app owner's* account
             * holding Premium — not just playback, reading too — and a
             * development-mode app additionally has to list each listener.
             * Both arrive as a bare 403, so the copy has to name both.
             */
            return {
                code: "forbidden",
                message: withReason(
                    "Spotify refused this request. Their Web API requires the account that owns this app to have Spotify Premium, and in development mode every listener must be added to the app as well.",
                    reason,
                ),
            };
        case "not-configured":
            // No client id means no sign-in exists to offer — pointing at a
            // Connect button here is how a dead end gets dressed up as a fix.
            return isSpotifyConfigured()
                ? {
                      code: "not-configured",
                      message:
                          "Connect your Spotify account to load this playlist.",
                      action: "connect-spotify",
                  }
                : {
                      code: "not-configured",
                      message:
                          "This app has no Spotify credentials configured, so Spotify links can't be loaded.",
                  };
        default:
            return {
                code: "network",
                message: "Couldn't reach Spotify. Check your connection and try again.",
                action: "retry",
            };
    }
}

/**
 * Spotify withdrew "an artist's top tracks" from apps in development mode in
 * 2026. A refusal there is that policy, not a broken link, so it gets its
 * own words and a way forward.
 */
export async function fetchSpotifyPlaylist(
    parsed: ParsedMusicUrl,
): Promise<MusicPlaylist> {
    try {
        return await fetchSpotifySource(parsed);
    } catch (error) {
        const failure = error as PlayerError;
        if (
            parsed.kind === "artist" &&
            (failure.code === "forbidden" || failure.code === "not-found")
        ) {
            throw <PlayerError>{
                code: "forbidden",
                message:
                    "Spotify doesn't let this app list an artist's songs. Paste one of their albums or playlists instead — or search for them here.",
            };
        }
        throw error;
    }
}

async function fetchSpotifySource(parsed: ParsedMusicUrl): Promise<MusicPlaylist> {
    try {
        return await $fetch<MusicPlaylist>("/api/music/spotify/playlist", {
            query: { id: parsed.id, kind: parsed.kind, market: currentMarket() },
        });
    } catch (error) {
        const status = (error as { statusCode?: number })?.statusCode;
        const code = (error as { data?: { data?: { code?: string } } })?.data?.data
            ?.code;

        // The server has no client secret, or its own token was refused —
        // either way the listener's session may still be able to read this.
        const canRetryAsUser =
            (code === "not-configured" ||
                code === "auth" ||
                status === 401 ||
                status === 403 ||
                status === 404) &&
            hasSpotifySession();

        if (canRetryAsUser) {
            const token = await getSpotifyAccessToken();
            if (token) {
                try {
                    return await fetchWithUserToken(parsed, token);
                } catch (userError) {
                    throw toPlayerError(userError);
                }
            }
        }

        throw toPlayerError(error);
    }
}

/* ------------------------------------------------------------------ */
/* Web Playback SDK                                                    */
/* ------------------------------------------------------------------ */

interface WebPlaybackState {
    paused: boolean;
    position: number;
    duration: number;
    loading?: boolean;
    track_window?: { current_track?: { id?: string | null; uri?: string } };
}

interface SpotifyPlayerInstance {
    connect(): Promise<boolean>;
    disconnect(): void;
    addListener(event: string, callback: (payload?: unknown) => void): boolean;
    removeListener(event: string): boolean;
    getCurrentState(): Promise<WebPlaybackState | null>;
    setVolume(volume: number): Promise<void>;
    activateElement?(): Promise<void>;
}

interface SpotifyPlayerOptions {
    name: string;
    getOAuthToken: (callback: (token: string) => void) => void;
    volume?: number;
}

declare global {
    interface Window {
        Spotify?: {
            Player: new (options: SpotifyPlayerOptions) => SpotifyPlayerInstance;
        };
        onSpotifyWebPlaybackSDKReady?: () => void;
    }
}

let sdkPromise: Promise<void> | null = null;

function loadPlaybackSdk(): Promise<void> {
    if (window.Spotify?.Player) return Promise.resolve();

    sdkPromise ??= new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(
            () => reject(new Error("spotify-sdk-timeout")),
            15_000,
        );

        window.onSpotifyWebPlaybackSDKReady = () => {
            window.clearTimeout(timer);
            resolve();
        };

        const script = document.createElement("script");
        script.src = SDK_SRC;
        script.async = true;
        script.addEventListener("error", () => {
            window.clearTimeout(timer);
            reject(new Error("spotify-sdk-blocked"));
        });
        document.head.appendChild(script);
    }).catch((error) => {
        sdkPromise = null;
        throw error;
    });

    return sdkPromise;
}

export function createSpotifyAdapter(): PlaybackAdapter {
    let events: PlaybackAdapterEvents | null = null;
    let player: SpotifyPlayerInstance | null = null;
    let deviceId: string | null = null;
    let connecting: Promise<boolean> | null = null;
    let elementActivated = false;

    let playing = false;
    let durationMs = 0;
    let positionBase = 0;
    let positionBaseAt = 0;
    let volume = 1;
    let pendingTrackUri: string | null = null;

    const syncPosition = (positionMs: number) => {
        positionBase = positionMs;
        positionBaseAt = performance.now();
    };

    const authRequired = (message: string) => {
        deviceId = null;
        events?.onLoadingChange(false);
        events?.onPlayingChange(false);
        events?.onStatusChange({ kind: "auth-required", message });
    };

    const attachListeners = (instance: SpotifyPlayerInstance) => {
        instance.addListener("ready", (payload) => {
            deviceId = (payload as { device_id?: string })?.device_id ?? null;
            events?.onStatusChange({ kind: "ready" });
        });

        instance.addListener("not_ready", () => {
            deviceId = null;
            events?.onStatusChange({
                kind: "connecting",
                message: "Reconnecting to Spotify…",
            });
        });

        instance.addListener("player_state_changed", (payload) => {
            const state = payload as WebPlaybackState | null;
            if (!state) return;

            syncPosition(state.position);

            if (state.duration && state.duration !== durationMs) {
                durationMs = state.duration;
                events?.onDurationChange(state.duration);
            }

            const isPlaying = !state.paused;
            if (isPlaying !== playing) {
                playing = isPlaying;
                events?.onPlayingChange(isPlaying);
            }

            if (!state.loading) events?.onLoadingChange(false);

            // The SDK signals end-of-track as: paused, position 0, and the
            // track it was playing is now the previous one in the window.
            const currentUri = state.track_window?.current_track?.uri;
            const reachedEnd =
                state.paused &&
                state.position === 0 &&
                pendingTrackUri !== null &&
                currentUri === pendingTrackUri;

            if (reachedEnd) {
                pendingTrackUri = null;
                events?.onEnded();
            }
        });

        instance.addListener("initialization_error", (payload) => {
            console.error("[spotify] initialization error", payload);
            events?.onStatusChange({
                kind: "unsupported",
                message:
                    "This browser can't run Spotify playback. Safari and Chrome on desktop work best.",
            });
        });

        instance.addListener("authentication_error", (payload) => {
            console.error("[spotify] authentication error", payload);
            clearSpotifySession();
            authRequired("Your Spotify session expired. Connect again to keep playing.");
        });

        instance.addListener("account_error", (payload) => {
            console.error("[spotify] account error", payload);
            deviceId = null;
            events?.onLoadingChange(false);
            events?.onStatusChange({
                kind: "premium-required",
                message:
                    "Spotify only allows playback in the browser for Premium accounts.",
            });
        });

        instance.addListener("playback_error", (payload) => {
            console.error("[spotify] playback error", payload);
            events?.onLoadingChange(false);
            events?.onError({
                code: "playback",
                message: "Spotify couldn't play that track.",
            });
        });

        instance.addListener("autoplay_failed", () => {
            events?.onLoadingChange(false);
            events?.onError({
                code: "playback",
                message: "Press play to start — your browser blocked autoplay.",
            });
        });
    };

    /** Brings the SDK up. Resolves false when playback is not available. */
    const ensurePlayer = async (): Promise<boolean> => {
        if (deviceId) return true;
        if (connecting) return connecting;

        connecting = (async () => {
            if (!isSpotifyConfigured()) {
                events?.onStatusChange({
                    kind: "unsupported",
                    message:
                        "Spotify playback isn't configured for this app. Playlists still load.",
                });
                return false;
            }

            if (!hasSpotifySession()) {
                authRequired("Connect Spotify to play these tracks here.");
                return false;
            }

            events?.onStatusChange({ kind: "connecting" });

            try {
                await loadPlaybackSdk();
            } catch (error) {
                console.error("[spotify] SDK failed to load", error);
                events?.onStatusChange({
                    kind: "unsupported",
                    message: "Spotify's player script could not be loaded.",
                });
                return false;
            }

            if (!player) {
                player = new window.Spotify!.Player({
                    name: PLAYER_NAME,
                    volume,
                    getOAuthToken: (callback) => {
                        void getSpotifyAccessToken().then((token) => {
                            if (token) callback(token);
                            else authRequired("Connect Spotify to play these tracks here.");
                        });
                    },
                });
                attachListeners(player);
            }

            const connected = await player.connect();
            if (!connected) {
                events?.onStatusChange({
                    kind: "error",
                    message: "Spotify refused the connection. Try connecting again.",
                });
                return false;
            }

            // `connect()` resolves before the `ready` event supplies a device.
            const readyDeviceId = await waitForDevice();
            return Boolean(readyDeviceId);
        })().finally(() => {
            connecting = null;
        });

        return connecting;
    };

    const waitForDevice = (timeoutMs = 10_000): Promise<string | null> =>
        new Promise((resolve) => {
            if (deviceId) return resolve(deviceId);

            const startedAt = performance.now();
            const poll = () => {
                if (deviceId) return resolve(deviceId);
                if (performance.now() - startedAt > timeoutMs) return resolve(null);
                window.setTimeout(poll, 120);
            };
            poll();
        });

    const transport = async (
        path: string,
        method: "PUT" | "POST",
        body?: Record<string, unknown>,
    ) => {
        const token = await getSpotifyAccessToken();
        if (!token) {
            authRequired("Connect Spotify to play these tracks here.");
            return false;
        }

        try {
            await $fetch(`${API}${path}`, {
                method,
                headers: { Authorization: `Bearer ${token}` },
                query: deviceId ? { device_id: deviceId } : undefined,
                body,
            });
            return true;
        } catch (error) {
            const status = (error as { statusCode?: number })?.statusCode;

            if (status === 401) {
                authRequired("Your Spotify session expired. Connect again to keep playing.");
                return false;
            }

            if (status === 403) {
                events?.onStatusChange({
                    kind: "premium-required",
                    message:
                        "Spotify only allows playback in the browser for Premium accounts.",
                });
                return false;
            }

            if (status === 404) {
                // Device went away — force a reconnect on the next attempt.
                deviceId = null;
                events?.onStatusChange({
                    kind: "connecting",
                    message: "Reconnecting to Spotify…",
                });
                return false;
            }

            console.error("[spotify] transport call failed", error);
            events?.onError({
                code: "playback",
                message: "Spotify couldn't start playback.",
            });
            return false;
        }
    };

    return {
        provider: "spotify",

        async init(nextEvents) {
            events = nextEvents;

            if (!isSpotifyConfigured()) {
                events.onStatusChange({
                    kind: "unsupported",
                    message:
                        "Spotify playback isn't configured for this app. Playlists still load.",
                });
                return;
            }

            events.onStatusChange(
                hasSpotifySession()
                    ? { kind: "idle" }
                    : {
                          kind: "auth-required",
                          message: "Connect Spotify to play these tracks here.",
                      },
            );
        },

        async prepare() {
            // Connect eagerly when a session already exists so the first play
            // is instant, but never block the playlist on it.
            if (hasSpotifySession() && isSpotifyConfigured()) void ensurePlayer();
        },

        async load(track) {
            events?.onLoadingChange(true);
            syncPosition(0);
            durationMs = track.durationMs ?? 0;

            const ready = await ensurePlayer();
            if (!ready) {
                events?.onLoadingChange(false);
                return;
            }

            // Safari requires the media element to be unlocked by a gesture.
            if (!elementActivated && player?.activateElement) {
                elementActivated = true;
                try {
                    await player.activateElement();
                } catch {
                    // Not fatal — playback may still start.
                }
            }

            pendingTrackUri = track.providerTrackId;
            const started = await transport("/me/player/play", "PUT", {
                uris: [track.providerTrackId],
            });

            if (!started) {
                pendingTrackUri = null;
                events?.onLoadingChange(false);
            }
        },

        async play() {
            const ready = await ensurePlayer();
            if (!ready) return;
            await transport("/me/player/play", "PUT");
        },

        async pause() {
            if (!deviceId) return;
            await transport("/me/player/pause", "PUT");
        },

        async seek(positionMs) {
            if (!deviceId) return;
            syncPosition(positionMs);
            const token = await getSpotifyAccessToken();
            if (!token) return;

            try {
                await $fetch(`${API}/me/player/seek`, {
                    method: "PUT",
                    headers: { Authorization: `Bearer ${token}` },
                    query: {
                        position_ms: Math.max(0, Math.round(positionMs)),
                        device_id: deviceId,
                    },
                });
            } catch (error) {
                console.error("[spotify] seek failed", error);
            }
        },

        setVolume(next) {
            volume = next;
            void player?.setVolume(next).catch(() => {
                // Volume is device-local; ignore transient failures.
            });
        },

        getPositionMs() {
            if (!playing) return positionBase;
            const estimated = positionBase + (performance.now() - positionBaseAt);
            return durationMs ? Math.min(estimated, durationMs) : estimated;
        },

        async connect() {
            await beginSpotifyAuthorization(
                `${window.location.pathname}${window.location.search}`,
                peekPendingSource(),
            );
        },

        disconnect() {
            clearSpotifySession();
            player?.disconnect();
            player = null;
            deviceId = null;
            events?.onStatusChange({
                kind: "auth-required",
                message: "Connect Spotify to play these tracks here.",
            });
        },

        destroy() {
            player?.disconnect();
            player = null;
            deviceId = null;
            events = null;
        },
    };
}
