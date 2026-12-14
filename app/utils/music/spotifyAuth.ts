/**
 * Spotify Authorization Code + PKCE.
 *
 * PKCE is the flow Spotify documents for browser apps: it needs the public
 * client id and no secret, so nothing confidential ever reaches the client.
 * The server-side secret is used only for reading public metadata.
 *
 * Nothing in here is reactive. It has to be callable from the Web Playback
 * SDK's `getOAuthToken` callback, which runs outside any component, so the
 * reactive mirror lives in `useSpotifyAccount` instead.
 */

const AUTHORIZE_ENDPOINT = "https://accounts.spotify.com/authorize";
const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";
const SESSION_KEY = "ambient:spotify:session";
const VERIFIER_KEY = "ambient:spotify:verifier";
const STATE_KEY = "ambient:spotify:state";
const RETURN_KEY = "ambient:spotify:return";

/**
 * Marks a page load whose only job is to restart authorization on an origin
 * Spotify will redirect back to. See `beginSpotifyAuthorization`.
 */
export const SPOTIFY_RESUME_PARAM = "spotify-connect";

/**
 * Carries the playlist being opened across an origin hop. Storage is scoped
 * to an origin, so the URL is the only channel that survives the move.
 */
export const SPOTIFY_RESUME_SOURCE_PARAM = "spotify-resume-source";

/**
 * What the Web Playback SDK needs, plus read access to the listener's own
 * playlists. Without those last two a private playlist still fails after the
 * listener has connected, which reads as the connection itself having failed.
 */
const REQUIRED_SCOPES = [
    "streaming",
    "user-read-email",
    "user-read-private",
    "user-read-playback-state",
    "user-modify-playback-state",
    "playlist-read-private",
    "playlist-read-collaborative",
];

const SPOTIFY_SCOPES = REQUIRED_SCOPES.join(" ");

interface StoredSession {
    accessToken: string;
    refreshToken?: string;
    expiresAt: number;
    /** Scopes Spotify actually granted, which is not always what we asked. */
    scope?: string;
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

/* ------------------------------------------------------------------ */
/* Redirect origin                                                     */
/* ------------------------------------------------------------------ */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * The origin Spotify is willing to send the listener back to.
 *
 * Spotify refuses `localhost` outright — a loopback redirect has to be the
 * explicit IP literal — while dev servers answer on `localhost` by default.
 * So the origin the app is *running* on is routinely not one that can receive
 * the callback, and the two have to be reconciled before authorizing.
 */
function authOrigin(): string {
    const { protocol, hostname, port } = window.location;
    if (hostname !== "localhost") return window.location.origin;
    return `${protocol}//127.0.0.1${port ? `:${port}` : ""}`;
}

export function getRedirectUri(): string {
    return `${authOrigin()}/callback/spotify`;
}

/**
 * Spotify accepts HTTPS, or plain HTTP only for an explicit loopback IP.
 * Anything else — a LAN address, an http tunnel — is rejected by the
 * authorize endpoint with a Spotify-hosted error page we never get to read,
 * so we say so ourselves rather than sending the listener into a dead end.
 */
export function describeRedirectProblem(): string | null {
    if (!import.meta.client) return null;

    const { protocol, hostname } = window.location;
    if (protocol === "https:") return null;
    if (LOOPBACK_HOSTS.has(hostname.toLowerCase())) return null;

    return "Spotify only allows sign-in over HTTPS or a loopback address. Open the app on https:// or http://127.0.0.1 to connect.";
}

/* ------------------------------------------------------------------ */
/* Session storage                                                     */
/* ------------------------------------------------------------------ */

type SessionListener = (connected: boolean) => void;
const listeners = new Set<SessionListener>();

/** Lets the reactive layer follow a session that changes outside Vue. */
export function onSpotifySessionChange(listener: SessionListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function notify(): void {
    const connected = hasSpotifySession();
    for (const listener of listeners) listener(connected);
}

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

    notify();
}

/**
 * Re-reads storage, for when another tab signed in or out. The in-memory copy
 * is authoritative during a page's life, so this is the only way back.
 */
export function syncSpotifySession(): void {
    const before = hasSpotifySession();
    hydrated = false;
    session = null;
    const after = hasSpotifySession();
    if (before !== after) notify();
}

/**
 * A token carries the scopes it was issued with, for life. So a session
 * minted before a scope was added can never exercise it — the call just
 * fails, in a way that reads like the playlist being at fault.
 *
 * Sessions from before this check have no record of their scopes, so they
 * count as stale too: one reconnect is a far better outcome than an
 * unexplainable refusal.
 */
function hasRequiredScopes(session: StoredSession | null): boolean {
    if (!session) return false;
    if (!session.scope) return false;

    const granted = new Set(session.scope.split(/\s+/).filter(Boolean));
    return REQUIRED_SCOPES.every((scope) => granted.has(scope));
}

export function hasSpotifySession(): boolean {
    const current = readSession();
    if (!current) return false;
    if (!hasRequiredScopes(current)) return false;
    return Boolean(current.refreshToken || current.expiresAt > Date.now());
}

/** True when a session exists but was issued without the scopes we now need. */
export function hasStaleSpotifyScopes(): boolean {
    const current = readSession();
    return Boolean(current) && !hasRequiredScopes(current);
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

export async function beginSpotifyAuthorization(
    returnTo: string,
    /**
     * A link to resume once connected. Only needed when the flow has to
     * change origin, because storage does not cross that boundary.
     */
    resumeSource?: string | null,
): Promise<void> {
    if (!clientId) throw new Error("spotify-client-id-missing");

    const problem = describeRedirectProblem();
    if (problem) throw new Error(problem);

    /*
     * The verifier lives in sessionStorage, which is scoped to a single
     * origin. So when the redirect origin differs from the one we are on, the
     * hop has to happen *before* the verifier is written — otherwise the
     * callback arrives on 127.0.0.1 with nothing to exchange the code
     * against, and the listener is told their sign-in link expired.
     */
    if (authOrigin() !== window.location.origin) {
        const resume = new URL(returnTo || "/", authOrigin());
        resume.searchParams.set(SPOTIFY_RESUME_PARAM, "1");
        if (resumeSource) {
            resume.searchParams.set(SPOTIFY_RESUME_SOURCE_PARAM, resumeSource);
        }
        window.location.replace(resume.toString());
        return;
    }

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
        /*
         * Without this, Spotify silently approves whichever account is
         * signed in on spotify.com, so after disconnecting there is no way
         * to pick another one. The dialog names the account and offers
         * "Not you?" to switch.
         */
        show_dialog: "true",
    });

    window.location.assign(`${AUTHORIZE_ENDPOINT}?${params.toString()}`);
}

export interface AuthorizationResult {
    ok: boolean;
    returnTo: string;
    /** User-facing copy; only present when `ok` is false. */
    message?: string;
}

/** Spotify's own words, where they are specific enough to act on. */
function describeTokenFailure(error: unknown): string {
    const data = (error as {
        data?: { error?: string; error_description?: string };
    })?.data;

    if (data?.error === "invalid_grant") {
        return "That sign-in had already been used. Connect again to get a fresh one.";
    }

    if (data?.error === "invalid_client") {
        return "Spotify did not recognise this app's client id.";
    }

    const reason = data?.error_description ?? data?.error;
    return reason
        ? `Spotify rejected the sign-in: ${reason}`
        : "Spotify rejected the sign-in.";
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
            scope?: string;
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
            scope: response.scope ?? SPOTIFY_SCOPES,
        });

        return { ok: true, returnTo };
    } catch (error) {
        console.error("[spotify] token exchange failed", error);
        return { ok: false, returnTo, message: describeTokenFailure(error) };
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
            scope?: string;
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
            // A refresh cannot add scopes, so the old grant still applies.
            scope: response.scope ?? current.scope,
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
