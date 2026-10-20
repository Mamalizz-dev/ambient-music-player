import type { H3Event } from "h3";

const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";
export const SPOTIFY_API = "https://api.spotify.com/v1";

interface CachedToken {
    value: string;
    expiresAt: number;
}

/**
 * Process-wide app token cache. The Client Credentials flow is not tied to a
 * listener, so one token serves every request until it expires.
 */
let cachedToken: CachedToken | null = null;

export class SpotifyNotConfiguredError extends Error {
    constructor() {
        super("Spotify credentials are not configured");
        this.name = "SpotifyNotConfiguredError";
    }
}

export async function getAppAccessToken(event: H3Event): Promise<string> {
    const config = useRuntimeConfig(event);
    const clientId = config.public.spotifyClientId;
    const clientSecret = config.spotifyClientSecret;

    if (!clientId || !clientSecret) throw new SpotifyNotConfiguredError();

    if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) {
        return cachedToken.value;
    }

    // Spotify accepts the credentials as form parameters for this grant,
    // which keeps this file free of runtime-specific base64 helpers.
    const response = await $fetch<{ access_token: string; expires_in: number }>(
        TOKEN_ENDPOINT,
        {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "client_credentials",
                client_id: clientId,
                client_secret: clientSecret,
            }),
        },
    );

    cachedToken = {
        value: response.access_token,
        expiresAt: Date.now() + response.expires_in * 1000,
    };

    return cachedToken.value;
}

/**
 * Spotify's own explanation of a refusal. It is the difference between
 * "that playlist is private" and "User not registered in the Developer
 * Dashboard" — only one of which the listener can act on.
 */
export function spotifyReason(error: unknown): string | undefined {
    const message = (error as { data?: { error?: { message?: string } } })?.data
        ?.error?.message;
    return typeof message === "string" && message.trim() ? message.trim() : undefined;
}

/** Translates a Spotify HTTP failure into copy a listener can act on. */
export function toSpotifyError(error: unknown): never {
    const status =
        (error as { status?: number; statusCode?: number })?.statusCode ??
        (error as { status?: number })?.status;
    const reason = spotifyReason(error);

    if (status === 404) {
        throw createError({
            statusCode: 404,
            statusMessage: "Playlist not found",
            data: { code: "not-found", reason },
        });
    }

    // A rejected token and a refused playlist are different problems with
    // different fixes, so they must not arrive as the same error.
    if (status === 401) {
        throw createError({
            statusCode: 401,
            statusMessage: "Spotify rejected the credentials",
            data: { code: "auth", reason },
        });
    }

    if (status === 403) {
        throw createError({
            statusCode: 403,
            statusMessage: "Spotify refused the request",
            data: { code: "forbidden", reason },
        });
    }

    if (status === 429) {
        throw createError({
            statusCode: 429,
            statusMessage: "Spotify is rate limiting this app",
            data: { code: "network" },
        });
    }

    console.error("[spotify] request failed", error);
    throw createError({
        statusCode: 502,
        statusMessage: "Spotify did not respond",
        data: { code: "network" },
    });
}

/** Validates an optional ISO 3166-1 alpha-2 market code from the client. */
export function normalizeMarket(value: unknown): string | undefined {
    return typeof value === "string" && /^[A-Za-z]{2}$/.test(value)
        ? value.toUpperCase()
        : undefined;
}
