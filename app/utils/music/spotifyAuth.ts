/**
 * Spotify Authorization Code + PKCE.
 *
 * PKCE is the flow Spotify documents for browser apps: it needs the public
 * client id and no secret, so nothing confidential ever reaches the client.
 * The server-side secret is used only for reading public metadata.
 */

const AUTHORIZE_ENDPOINT = "https://accounts.spotify.com/authorize";
const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";
const SESSION_KEY = "ambient:spotify:session";
const VERIFIER_KEY = "ambient:spotify:verifier";
const STATE_KEY = "ambient:spotify:state";
const RETURN_KEY = "ambient:spotify:return";

/** Everything the Web Playback SDK needs, and nothing more. */
const SPOTIFY_SCOPES = [
    "streaming",
    "user-read-email",
    "user-read-private",
    "user-read-playback-state",
    "user-modify-playback-state",
].join(" ");

interface StoredSession {
    accessToken: string;
    refreshToken?: string;
    expiresAt: number;
}

let clientId = "";
let session: StoredSession | null = null;
let hydrated = false;
let refreshInFlight: Promise<string | null> | null = null;

export function configureSpotifyAuth(id: string): void {
    clientId = id;
}

export function isSpotifyConfigured(): boolean {
    return Boolean(clientId);
}

export function getRedirectUri(): string {
    return `${window.location.origin}/callback/spotify`;
}

/* ------------------------------------------------------------------ */
/* Session storage                                                     */
/* ------------------------------------------------------------------ */

function readSession(): StoredSession | null {
    if (hydrated) return session;
    hydrated = true;

    try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (raw) session = JSON.parse(raw) as StoredSession;
    } catch {
        session = null;
    }

    return session;
}

function writeSession(next: StoredSession | null): void {
    session = next;
    hydrated = true;

    try {
        if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
        else localStorage.removeItem(SESSION_KEY);
    } catch {
        // Private browsing — the session simply will not survive a reload.
    }
}

export function hasSpotifySession(): boolean {
    const current = readSession();
    return Boolean(current?.refreshToken || (current && current.expiresAt > Date.now()));
}

export function clearSpotifySession(): void {
    writeSession(null);
}

/* ------------------------------------------------------------------ */
/* PKCE helpers                                                        */
/* ------------------------------------------------------------------ */

function base64Url(bytes: ArrayBuffer | Uint8Array): string {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = "";
    for (const byte of view) binary += String.fromCharCode(byte);
    return btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
}

function randomString(length = 64): string {
    return base64Url(crypto.getRandomValues(new Uint8Array(length))).slice(
        0,
        length,
    );
}

async function deriveChallenge(verifier: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(verifier),
    );
    return base64Url(digest);
}

/* ------------------------------------------------------------------ */
/* Flow                                                                */
/* ------------------------------------------------------------------ */

export async function beginSpotifyAuthorization(returnTo: string): Promise<void> {
    if (!clientId) throw new Error("spotify-client-id-missing");

    const verifier = randomString();
    const state = randomString(24);

    sessionStorage.setItem(VERIFIER_KEY, verifier);
    sessionStorage.setItem(STATE_KEY, state);
    sessionStorage.setItem(RETURN_KEY, returnTo);

    const params = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: getRedirectUri(),
        code_challenge_method: "S256",
        code_challenge: await deriveChallenge(verifier),
        scope: SPOTIFY_SCOPES,
        state,
    });

    window.location.assign(`${AUTHORIZE_ENDPOINT}?${params.toString()}`);
}

export interface AuthorizationResult {
    ok: boolean;
    returnTo: string;
    /** User-facing copy; only present when `ok` is false. */
    message?: string;
}

export async function completeSpotifyAuthorization(
    search: string,
): Promise<AuthorizationResult> {
    const params = new URLSearchParams(search);
    const returnTo = sessionStorage.getItem(RETURN_KEY) || "/";
    const expectedState = sessionStorage.getItem(STATE_KEY);
    const verifier = sessionStorage.getItem(VERIFIER_KEY);

    sessionStorage.removeItem(STATE_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(RETURN_KEY);

    if (params.get("error")) {
        return {
            ok: false,
            returnTo,
            message:
                params.get("error") === "access_denied"
                    ? "Spotify access was declined."
                    : "Spotify could not complete the connection.",
        };
    }

    const code = params.get("code");
    if (!code || !verifier) {
        return { ok: false, returnTo, message: "That sign-in link has expired." };
    }

    if (!expectedState || params.get("state") !== expectedState) {
        return { ok: false, returnTo, message: "The sign-in request did not match." };
    }

    try {
        const response = await $fetch<{
            access_token: string;
            refresh_token?: string;
            expires_in: number;
        }>(TOKEN_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                code,
                redirect_uri: getRedirectUri(),
                client_id: clientId,
                code_verifier: verifier,
            }),
        });

        writeSession({
            accessToken: response.access_token,
            refreshToken: response.refresh_token,
            expiresAt: Date.now() + response.expires_in * 1000,
        });

        return { ok: true, returnTo };
    } catch (error) {
        console.error("[spotify] token exchange failed", error);
        return { ok: false, returnTo, message: "Spotify rejected the sign-in." };
    }
}

async function refreshAccessToken(): Promise<string | null> {
    const current = readSession();
    if (!current?.refreshToken || !clientId) return null;

    try {
        const response = await $fetch<{
            access_token: string;
            refresh_token?: string;
            expires_in: number;
        }>(TOKEN_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "refresh_token",
                refresh_token: current.refreshToken,
                client_id: clientId,
            }),
        });

        writeSession({
            accessToken: response.access_token,
            // Spotify rotates refresh tokens; keep the old one if it does not.
            refreshToken: response.refresh_token ?? current.refreshToken,
            expiresAt: Date.now() + response.expires_in * 1000,
        });

        return response.access_token;
    } catch (error) {
        console.error("[spotify] token refresh failed", error);
        clearSpotifySession();
        return null;
    }
}

/**
 * Returns a valid access token, refreshing when it is close to expiry.
 * Safe to call from the SDK's `getOAuthToken` callback.
 */
export async function getSpotifyAccessToken(): Promise<string | null> {
    const current = readSession();
    if (!current) return null;

    if (current.accessToken && current.expiresAt > Date.now() + 60_000) {
        return current.accessToken;
    }

    refreshInFlight ??= refreshAccessToken().finally(() => {
        refreshInFlight = null;
    });

    return refreshInFlight;
}
