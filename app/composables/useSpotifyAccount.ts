import {
    beginSpotifyAuthorization,
    clearSpotifySession,
    describeRedirectProblem,
    getRedirectUri,
    hasSpotifySession,
    hasStaleSpotifyScopes,
    onSpotifySessionChange,
    syncSpotifySession,
} from "~/utils/music/spotifyAuth";

/**
 * Reactive view of the listener's Spotify connection.
 *
 * `spotifyAuth` is deliberately non-reactive — it has to answer the playback
 * SDK from outside any component — so this is the single place that mirrors it
 * into state the UI can render, and the only place allowed to start the flow.
 */
export function useSpotifyAccount() {
    const config = useRuntimeConfig();

    /** False when the app itself has no client id, which no listener can fix. */
    const isConfigured = computed(() => Boolean(config.public.spotifyClientId));

    /*
     * Starts false so the server render and the first client render agree; the
     * real value arrives on mount, which is the earliest localStorage can be
     * read without risking a hydration mismatch.
     */
    const isConnected = useState<boolean>("spotify:connected", () => false);
    const isConnecting = useState<boolean>("spotify:connecting", () => false);
    const error = useState<string | null>("spotify:error", () => null);

    /**
     * False until storage has actually been read. Anything that would flash
     * "connect" at an already-connected listener waits for this.
     */
    const isReady = useState<boolean>("spotify:ready", () => false);

    /**
     * The exact URI to register with Spotify, for wherever this is running.
     * Guessing it is the single most common way setup goes wrong.
     */
    const redirectUri = useState<string>("spotify:redirect-uri", () => "");

    /**
     * A session exists, but was granted before permissions the app now needs.
     * Reconnecting is the only fix, so the UI has to say so — otherwise it
     * shows "Connect Spotify" to someone who just did.
     */
    const needsReauthorization = useState<boolean>("spotify:stale", () => false);

    if (import.meta.client) {
        onMounted(() => {
            isConnected.value = hasSpotifySession();
            needsReauthorization.value = hasStaleSpotifyScopes();
            redirectUri.value = getRedirectUri();
            isReady.value = true;
            const stop = onSpotifySessionChange((connected) => {
                isConnected.value = connected;
                needsReauthorization.value = hasStaleSpotifyScopes();
            });
            onBeforeUnmount(stop);
        });

        // Signing in or out in another tab should not leave this one lying.
        useEventListener(window, "storage", (event: StorageEvent) => {
            if (event.key === "ambient:spotify:session") syncSpotifySession();
        });
    }

    /**
     * True when this origin cannot complete the flow at all. Returned as copy
     * rather than a boolean because the fix is specific to where they are.
     */
    const blockedReason = computed(() =>
        isConfigured.value ? describeRedirectProblem() : null,
    );

    async function connect(returnTo?: string): Promise<void> {
        if (!isConfigured.value || isConnecting.value) return;

        error.value = null;
        isConnecting.value = true;

        try {
            await beginSpotifyAuthorization(
                returnTo ?? `${window.location.pathname}${window.location.search}`,
            );
            // On success the page is already navigating away; leaving
            // `isConnecting` set keeps the button busy until it does.
        } catch (cause) {
            isConnecting.value = false;
            error.value =
                cause instanceof Error && cause.message !== "spotify-client-id-missing"
                    ? cause.message
                    : "Spotify sign-in could not be started.";
        }
    }

    function disconnect(): void {
        clearSpotifySession();
        error.value = null;
    }

    return {
        isConfigured,
        isConnected,
        isConnecting,
        isReady,
        redirectUri,
        needsReauthorization,
        blockedReason,
        error,
        connect,
        disconnect,
    };
}
