import type { MusicPlaylist } from "#shared/types/music";
import { normalizeYouTubeVideo } from "#shared/music/normalizeYouTube";
import { normalizeMarket } from "~~/server/utils/spotify";
import { fetchVideos, notFound, toYouTubeError, youTubeKey } from "~~/server/utils/youtube";

/*
 * One video, opened as a queue of one. A single unit of quota.
 */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export default defineEventHandler(async (event): Promise<MusicPlaylist> => {
    const query = getQuery(event);
    const id = typeof query.id === "string" ? query.id : "";
    const market = normalizeMarket(query.market);

    if (!VIDEO_ID.test(id)) {
        throw createError({
            statusCode: 400,
            statusMessage: "That does not look like a YouTube video",
            data: { code: "invalid-url" },
        });
    }

    const key = youTubeKey(event);

    try {
        const video = (await fetchVideos([id], key)).get(id);
        const track = video ? normalizeYouTubeVideo(video, market) : null;
        if (!track) notFound("Video not found");

        const url = `https://www.youtube.com/watch?v=${id}`;
        return {
            id: `youtube:video:${id}`,
            provider: "youtube",
            kind: "track",
            title: track.title,
            owner: track.artist,
            artworkUrl: track.artworkUrl,
            externalUrl: url,
            sourceUrl: url,
            trackCount: 1,
            tracks: [track],
        };
    } catch (error) {
        return toYouTubeError(error);
    }
});
