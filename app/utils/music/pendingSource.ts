/**
 * The playlist a listener was opening when they were sent off to connect an
 * account.
 *
 * Session-scoped: it is one errand, not a preference. Kept out of the player
 * composable so the sign-in flow — which has to re-persist it after changing
 * origin — can reach it without importing the player.
 */
const PENDING_SOURCE_KEY = "ambient:pending-source";

export function writePendingSource(url: string): void {
    try {
        sessionStorage.setItem(PENDING_SOURCE_KEY, url);
    } catch {
        // Without storage the listener just has to paste the link again.
    }
}

/** Reads without consuming — for handing the errand to the next origin. */
export function peekPendingSource(): string | null {
    try {
        return sessionStorage.getItem(PENDING_SOURCE_KEY);
    } catch {
        return null;
    }
}

export function takePendingSource(): string | null {
    const url = peekPendingSource();
    try {
        sessionStorage.removeItem(PENDING_SOURCE_KEY);
    } catch {
        // Nothing to clean up.
    }
    return url;
}
