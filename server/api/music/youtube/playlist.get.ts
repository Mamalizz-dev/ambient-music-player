import type { MusicPlaylist, MusicTrack } from "#shared/types/music";
import {
    normalizeYouTubePlaylist,
    normalizeYouTubeTrack,
    type YouTubePlaylistItem,
    type YouTubePlaylistResource,
    type YouTubeVideoResource,
} from "#shared/music/normalizeYouTube";
import { normalizeMarket } from "~~/server/utils/spotify";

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

const API = "https://www.googleapis.com/youtube/v3";
/** Same ceiling as Spotify, so one enormous playlist cannot stall the request. */
const MAX_TRACKS = 500;
const PAGE_SIZE = 50;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,64}$/;

interface Page<T> {
    items?: T[];
    nextPageToken?: string;
}

function googleReason(error: unknown): string | undefined {
    return (error as { data?: { error?: { errors?: Array<{ reason?: string }> } } })
        ?.data?.error?.errors?.[0]?.reason;
}

/** Translates a Data API failure into a code the client turns into copy. */
function toYouTubeError(error: unknown): never {
    const status =
        (error as { statusCode?: number; status?: number })?.statusCode ??
        (error as { status?: number })?.status;
    const reason = googleReason(error);

    // A private playlist reads as "not accessible", not as missing.
    if (status === 404 || reason === "playlistItemsNotAccessible") {
        throw createError({
            statusCode: 404,
            statusMessage: "Playlist not found",
            data: { code: "not-found" },
        });
    }

    if (
        reason === "quotaExceeded" ||
        reason === "dailyLimitExceeded" ||
        reason === "rateLimitExceeded"
    ) {
        throw createError({
            statusCode: 429,
            statusMessage: "YouTube quota exhausted",
            data: { code: "quota" },
        });
    }

    // An invalid key, or the Data API not enabled for it.
    if (status === 400 || status === 401 || status === 403) {
        throw createError({
            statusCode: 502,
            statusMessage: "YouTube rejected the API key",
            data: { code: "misconfigured", reason },
        });
    }

    console.error("[youtube] request failed", error);
    throw createError({
        statusCode: 502,
        statusMessage: "YouTube did not respond",
        data: { code: "network" },
    });
}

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

    const key = useRuntimeConfig(event).youtubeApiKey;
    if (!key) {
        throw createError({
            statusCode: 501,
            statusMessage: "YouTube is not configured on this server",
            data: { code: "not-configured" },
        });
    }

    try {
        const playlistRequest = $fetch<Page<YouTubePlaylistResource>>(
            `${API}/playlists`,
            { query: { part: "snippet", id, key } },
        );

        const items: YouTubePlaylistItem[] = [];
        let pageToken: string | undefined;
        let truncated = false;

        do {
            const page = await $fetch<Page<YouTubePlaylistItem>>(`${API}/playlistItems`, {
                query: {
                    part: "snippet,contentDetails,status",
                    playlistId: id,
                    maxResults: PAGE_SIZE,
                    pageToken,
                    key,
                },
            });
            items.push(...(page.items ?? []));
            pageToken = page.nextPageToken;

            if (pageToken && items.length >= MAX_TRACKS) {
                truncated = true;
                break;
            }
        } while (pageToken);

        const playlist = (await playlistRequest).items?.[0];
        if (!playlist) {
            throw createError({
                statusCode: 404,
                statusMessage: "Playlist not found",
                data: { code: "not-found" },
            });
        }

        // A video can sit in a playlist twice. Track ids must be unique, and
        // the second copy adds nothing a listener can use.
        const seen = new Set<string>();
        const unique = items.filter((item) => {
            const videoId = item.contentDetails?.videoId;
            if (!videoId || seen.has(videoId)) return false;
            seen.add(videoId);
            return true;
        }).slice(0, MAX_TRACKS);

        // One call per fifty ids: durations, and whether each may be embedded.
        const batches: string[][] = [];
        for (let i = 0; i < unique.length; i += PAGE_SIZE) {
            batches.push(
                unique.slice(i, i + PAGE_SIZE).map((item) => item.contentDetails!.videoId!),
            );
        }

        const pages = await Promise.all(
            batches.map((batch) =>
                $fetch<Page<YouTubeVideoResource>>(`${API}/videos`, {
                    query: {
                        part: "contentDetails,status",
                        id: batch.join(","),
                        maxResults: PAGE_SIZE,
                        key,
                    },
                }),
            ),
        );

        const videos = new Map<string, YouTubeVideoResource>();
        for (const page of pages) {
            for (const video of page.items ?? []) {
                if (video.id) videos.set(video.id, video);
            }
        }

        const tracks: MusicTrack[] = [];
        for (const item of unique) {
            const track = normalizeYouTubeTrack(
                item,
                videos.get(item.contentDetails!.videoId!),
                id,
                market,
            );
            if (track) tracks.push(track);
        }

        return normalizeYouTubePlaylist(
            playlist,
            tracks,
            `https://www.youtube.com/playlist?list=${id}`,
            truncated,
        );
    } catch (error) {
        // Errors we raised ourselves already carry a code.
        if ((error as { data?: { code?: string } })?.data?.code) throw error;
        return toYouTubeError(error);
    }
});
