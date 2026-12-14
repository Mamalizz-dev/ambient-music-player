/*
 * Follows a share link to the page it stands for.
 *
 * Phones share SoundCloud and Spotify as short links (`on.soundcloud.com/…`,
 * `spotify.link/…`) that only redirect. A browser cannot follow a
 * cross-origin redirect and read where it went, so the server does it.
 *
 * Only the listed short-link hosts are ever requested, every hop is checked
 * against the same list, and the answer must land on a music host — this is
 * not a general-purpose fetcher.
 */

const SHORT_HOSTS = new Set([
    "on.soundcloud.com",
    "soundcloud.app.goo.gl",
    "spotify.link",
    "spotify.app.link",
]);

const MUSIC_HOSTS = new Set([
    "soundcloud.com",
    "www.soundcloud.com",
    "m.soundcloud.com",
    "open.spotify.com",
]);

const MAX_HOPS = 5;
const MAX_BODY = 256 * 1024;

/** Branch (spotify.link) answers browsers with a page that redirects in JS. */
const SPOTIFY_IN_PAGE =
    /https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:track|album|playlist|artist)\/[A-Za-z0-9]{22}/;

function parse(value: string): URL | null {
    try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:" ? url : null;
    } catch {
        return null;
    }
}

export default defineEventHandler(async (event): Promise<{ url: string }> => {
    const raw = getQuery(event).url;
    let current = typeof raw === "string" ? parse(raw.trim()) : null;

    if (!current || !SHORT_HOSTS.has(current.hostname.toLowerCase())) {
        throw createError({
            statusCode: 400,
            statusMessage: "Not a share link this app can follow",
            data: { code: "invalid-url" },
        });
    }

    for (let hop = 0; hop < MAX_HOPS; hop++) {
        const host = current.hostname.toLowerCase();
        if (MUSIC_HOSTS.has(host)) return { url: current.toString() };
        if (!SHORT_HOSTS.has(host)) break;

        let response: Response;
        try {
            response = await fetch(current.toString(), {
                redirect: "manual",
                headers: { "user-agent": "Mozilla/5.0 (compatible; AmbientPlayer/1.0)" },
                signal: AbortSignal.timeout(8000),
            });
        } catch {
            throw createError({
                statusCode: 502,
                statusMessage: "The share link did not respond",
                data: { code: "network" },
            });
        }

        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
            const next = parse(new URL(location, current).toString());
            if (!next) break;
            current = next;
            continue;
        }

        if (response.ok) {
            const body = (await response.text()).slice(0, MAX_BODY);
            const found = SPOTIFY_IN_PAGE.exec(body)?.[0];
            if (found) return { url: found };
        }
        break;
    }

    throw createError({
        statusCode: 404,
        statusMessage: "The share link did not lead to music",
        data: { code: "not-found" },
    });
});
