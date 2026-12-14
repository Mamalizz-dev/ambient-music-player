import type { H3Event } from "h3";
import type { MusicTrack } from "#shared/types/music";
import {
    normalizeYouTubeTrack,
    type YouTubePlaylistItem,
    type YouTubePlaylistResource,
    type YouTubeVideoResource,
} from "#shared/music/normalizeYouTube";

/*
 * Shared plumbing for the YouTube Data API routes.
 *
 * Quota is the constraint everything here is shaped by: 10,000 units a day
 * by default. Reads cost one unit per call, a search costs a hundred. So
 * reads are batched fifty ids at a time and searches are cached.
 */

export const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
export const YOUTUBE_PAGE_SIZE = 50;

export interface Page<T> {
    items?: T[];
    nextPageToken?: string;
    pageInfo?: { totalResults?: number };
}

/** The server's key, or a coded error the client turns into setup copy. */
export function youTubeKey(event: H3Event): string {
    const key = useRuntimeConfig(event).youtubeApiKey;
    if (!key) {
        throw createError({
            statusCode: 501,
            statusMessage: "YouTube is not configured on this server",
            data: { code: "not-configured" },
        });
    }
    return key;
}

function googleReason(error: unknown): string | undefined {
    return (error as { data?: { error?: { errors?: Array<{ reason?: string }> } } })
        ?.data?.error?.errors?.[0]?.reason;
}

export function notFound(what = "Not found"): never {
    throw createError({ statusCode: 404, statusMessage: what, data: { code: "not-found" } });
}

/** Translates a Data API failure into a code the client turns into copy. */
export function toYouTubeError(error: unknown): never {
    // Errors we raised ourselves already carry a code.
    if ((error as { data?: { code?: string } })?.data?.code) throw error;

    const status =
        (error as { statusCode?: number; status?: number })?.statusCode ??
        (error as { status?: number })?.status;
    const reason = googleReason(error);

    // A private playlist reads as "not accessible", not as missing.
    if (
        status === 404 ||
        reason === "playlistItemsNotAccessible" ||
        reason === "playlistNotFound" ||
        reason === "channelNotFound"
    ) {
        notFound();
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

/**
 * Duration, embeddability, region and the snippet for any number of
 * videos, fifty to a call. Videos YouTube will not describe are absent.
 */
export async function fetchVideos(
    ids: string[],
    key: string,
): Promise<Map<string, YouTubeVideoResource>> {
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += YOUTUBE_PAGE_SIZE) {
        batches.push(ids.slice(i, i + YOUTUBE_PAGE_SIZE));
    }

    const pages = await Promise.all(
        batches.map((batch) =>
            $fetch<Page<YouTubeVideoResource>>(`${YOUTUBE_API}/videos`, {
                query: {
                    part: "snippet,contentDetails,status",
                    id: batch.join(","),
                    maxResults: YOUTUBE_PAGE_SIZE,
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
    return videos;
}

export interface PlaylistRead {
    resource: YouTubePlaylistResource | undefined;
    tracks: MusicTrack[];
    truncated: boolean;
}

/**
 * Every track of a playlist, up to `maxTracks`, with availability already
 * worked out. Works for the hidden per-channel lists (`UU…`, `UULP…`) too,
 * which `playlists.list` does not describe — `resource` is then undefined.
 */
export async function readYouTubePlaylist(
    id: string,
    key: string,
    market: string | undefined,
    maxTracks: number,
): Promise<PlaylistRead> {
    const resourceRequest = $fetch<Page<YouTubePlaylistResource>>(
        `${YOUTUBE_API}/playlists`,
        { query: { part: "snippet", id, key } },
    ).catch(() => ({ items: [] }) as Page<YouTubePlaylistResource>);

    const items: YouTubePlaylistItem[] = [];
    let pageToken: string | undefined;
    let truncated = false;

    do {
        const page = await $fetch<Page<YouTubePlaylistItem>>(
            `${YOUTUBE_API}/playlistItems`,
            {
                query: {
                    part: "snippet,contentDetails,status",
                    playlistId: id,
                    maxResults: YOUTUBE_PAGE_SIZE,
                    pageToken,
                    key,
                },
            },
        );
        items.push(...(page.items ?? []));
        pageToken = page.nextPageToken;

        if (pageToken && items.length >= maxTracks) {
            truncated = true;
            break;
        }
    } while (pageToken);

    // A video can sit in a playlist twice. Track ids must be unique, and
    // the second copy adds nothing a listener can use.
    const seen = new Set<string>();
    const unique = items
        .filter((item) => {
            const videoId = item.contentDetails?.videoId;
            if (!videoId || seen.has(videoId)) return false;
            seen.add(videoId);
            return true;
        })
        .slice(0, maxTracks);

    const videos = await fetchVideos(
        unique.map((item) => item.contentDetails!.videoId!),
        key,
    );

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

    return { resource: (await resourceRequest).items?.[0], tracks, truncated };
}

/* ------------------------------------------------------------------ */
/* A small in-memory cache                                             */
/* ------------------------------------------------------------------ */

interface Entry<T> {
    value: T;
    expiresAt: number;
}

/**
 * Least-recently-used, bounded, per process. Enough to stop the same search
 * typed twice in a day from costing two hundred units; a restart forgets it.
 */
export function createTtlCache<T>(maxEntries: number, ttlMs: number) {
    const entries = new Map<string, Entry<T>>();

    return {
        get(key: string): T | undefined {
            const entry = entries.get(key);
            if (!entry) return undefined;
            if (entry.expiresAt < Date.now()) {
                entries.delete(key);
                return undefined;
            }
            // Re-insert so iteration order tracks recency.
            entries.delete(key);
            entries.set(key, entry);
            return entry.value;
        },
        set(key: string, value: T): void {
            entries.delete(key);
            entries.set(key, { value, expiresAt: Date.now() + ttlMs });
            while (entries.size > maxEntries) {
                const oldest = entries.keys().next().value;
                if (oldest === undefined) break;
                entries.delete(oldest);
            }
        },
    };
}
