import type { MusicPlaylist } from "#shared/types/music";
import { normalizeYouTubePlaylist } from "#shared/music/normalizeYouTube";
import { normalizeMarket } from "~~/server/utils/spotify";
import {
    notFound,
    readYouTubePlaylist,
    toYouTubeError,
    youTubeKey,
} from "~~/server/utils/youtube";

/*
 * Playlist contents for YouTube, from the Data API.
 *
 * The IFrame player cannot do this on its own for music: cued with a playlist
 * whose first video blocks embedding — most label uploads — `getPlaylist()`
 * stays empty indefinitely and no error is raised. The Data API also reports
 * `embeddable` per video, so blocked tracks are marked before anyone presses
 * play instead of failing one at a time.
 *
 * Quota: one unit per call. A 110-track playlist is 1 + 3 + 3 = 7 units of
 * the default 10,000 a day.
 */

/** Same ceiling as Spotify, so one enormous playlist cannot stall the request. */
const MAX_TRACKS = 500;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,64}$/;

export default defineEventHandler(async (event): Promise<MusicPlaylist> => {
    const query = getQuery(event);
    const id = typeof query.id === "string" ? query.id : "";
    const market = normalizeMarket(query.market);

    if (!PLAYLIST_ID.test(id)) {
        throw createError({
            statusCode: 400,
            statusMessage: "That does not look like a YouTube playlist",
            data: { code: "invalid-url" },
        });
    }

    const key = youTubeKey(event);

    try {
        const read = await readYouTubePlaylist(id, key, market, MAX_TRACKS);
        // Some lists — YouTube Music albums among them — have readable items
        // but no description. The music is what was asked for.
        if (!read.resource && !read.tracks.length) notFound("Playlist not found");

        return {
            ...normalizeYouTubePlaylist(
                read.resource ?? { id },
                read.tracks,
                `https://www.youtube.com/playlist?list=${id}`,
                read.truncated,
            ),
            kind: "playlist",
        };
    } catch (error) {
        return toYouTubeError(error);
    }
});
