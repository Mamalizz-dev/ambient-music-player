import { writePendingSource } from "~/utils/music/pendingSource";
import {
    beginSpotifyAuthorization,
    configureSpotifyAuth,
    SPOTIFY_RESUME_PARAM,
    SPOTIFY_RESUME_SOURCE_PARAM,
} from "~/utils/music/spotifyAuth";

/**
 * Second half of the origin hop in `beginSpotifyAuthorization`.
 *
 * Spotify will not redirect back to `localhost`, so authorization moves the
 * page to the loopback IP and restarts itself there. This is the page load
 * that does the restarting — it has to run before anything renders, because
 * all it does is leave again.
 */
export default defineNuxtPlugin(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has(SPOTIFY_RESUME_PARAM)) return;

    const clientId = useRuntimeConfig().public.spotifyClientId;

    // The link they were opening could not come with us: storage belongs to
    // the origin we just left. Put it back before anything asks for it.
    const carried = params.get(SPOTIFY_RESUME_SOURCE_PARAM);
    if (carried) writePendingSource(carried);

    // Take the markers out of the URL first, so a reload — or a failure to
    // start — cannot leave the listener in a redirect loop.
    params.delete(SPOTIFY_RESUME_PARAM);
    params.delete(SPOTIFY_RESUME_SOURCE_PARAM);
    const query = params.toString();
    const clean = `${window.location.pathname}${query ? `?${query}` : ""}`;
    window.history.replaceState(null, "", clean);

    if (!clientId) return;

    configureSpotifyAuth(clientId);
    void beginSpotifyAuthorization(window.location.pathname).catch((error) => {
        console.error("[spotify] could not resume authorization", error);
    });
});
