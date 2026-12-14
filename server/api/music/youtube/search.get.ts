import type {
    MusicCollection,
    MusicSearchPage,
    MusicSearchType,
    MusicTrack,
} from "#shared/types/music";
import {
    cleanChannel,
    decodeEntities,
    normalizeYouTubeVideo,
    pickThumbnail,
    type YouTubeThumbnails,
} from "#shared/music/normalizeYouTube";
import { normalizeMarket } from "~~/server/utils/spotify";
import {
    createTtlCache,
    fetchVideos,
    toYouTubeError,
    YOUTUBE_API,
    youTubeKey,
    type Page,
} from "~~/server/utils/youtube";

/*
 * Music search, from the YouTube Data API.
 *
 * YouTube is the search source because it is the one catalogue that is
 * large, plays without an account, and still offers a search API to new
 * apps: SoundCloud closed API registration years ago, and Spotify only
 * plays for Premium accounts.
 *
 * Every search costs 100 units of the default 10,000 a day — about a
 * hundred searches — so results are cached for six hours and the client
 * only ever searches on submit, never per keystroke. Fetching the details
 * of twenty results — durations, track counts, whether a channel has
 * anything in it — costs one unit more.
 */

const PAGE_SIZE = 20;
const MAX_QUERY = 200;
const PAGE_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
const cache = createTtlCache<MusicSearchPage>(400, 6 * 60 * 60 * 1000);

interface SearchItem {
    id?: { kind?: string; videoId?: string; playlistId?: string; channelId?: string };
    snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: YouTubeThumbnails;
        liveBroadcastContent?: string;
    };
}

interface PlaylistDetails {
    id?: string;
    contentDetails?: { itemCount?: number };
}

function parseType(value: unknown): MusicSearchType {
    return value === "playlist" || value === "artist" ? value : "track";
}

async function searchTracks(
    items: SearchItem[],
    key: string,
    market: string | undefined,
): Promise<MusicTrack[]> {
    const ids = items
        .map((item) => item.id?.videoId)
        .filter((id): id is string => Boolean(id));
    if (!ids.length) return [];

    const videos = await fetchVideos(ids, key);
    const tracks: MusicTrack[] = [];
    for (const id of ids) {
        const video = videos.get(id);
        const track = video ? normalizeYouTubeVideo(video, market) : null;
        // Search is for finding something to play now; a result that would
        // only fail is noise.
        if (track?.playable) tracks.push(track);
    }
    return tracks;
}

async function searchPlaylists(items: SearchItem[], key: string): Promise<MusicCollection[]> {
    const ids = items
        .map((item) => item.id?.playlistId)
        .filter((id): id is string => Boolean(id));
    if (!ids.length) return [];

    // One unit for every count at once; an empty list is not worth a row.
    const details = await $fetch<Page<PlaylistDetails>>(`${YOUTUBE_API}/playlists`, {
        query: { part: "contentDetails", id: ids.join(","), maxResults: ids.length, key },
    });
    const counts = new Map(
        (details.items ?? []).map((item) => [item.id, item.contentDetails?.itemCount]),
    );

    return items.flatMap((item): MusicCollection[] => {
        const id = item.id?.playlistId;
        const count = id ? counts.get(id) : undefined;
        if (!id || !count) return [];
        return [
            {
                id: `youtube:playlist:${id}`,
                provider: "youtube",
                kind: "playlist",
                title: decodeEntities(item.snippet?.title ?? "").trim() || "Playlist",
                subtitle: item.snippet?.channelTitle
                    ? cleanChannel(decodeEntities(item.snippet.channelTitle))
                    : undefined,
                artworkUrl: pickThumbnail(item.snippet?.thumbnails),
                url: `https://www.youtube.com/playlist?list=${id}`,
                trackCount: count,
            },
        ];
    });
}

interface ChannelStatistics {
    id?: string;
    statistics?: {
        videoCount?: string;
        subscriberCount?: string;
        hiddenSubscriberCount?: boolean;
    };
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Channels, minus the ones with nothing to play. Some auto-generated
 * "Artist - Topic" channels hold no uploads and no readable albums — they
 * would only ever open to an error. One unit tells them apart, and buys a
 * subscriber count to tell two channels of the same name apart.
 */
async function searchArtists(items: SearchItem[], key: string): Promise<MusicCollection[]> {
    const ids = items
        .map((item) => item.id?.channelId)
        .filter((id): id is string => Boolean(id));
    if (!ids.length) return [];

    const details = await $fetch<Page<ChannelStatistics>>(`${YOUTUBE_API}/channels`, {
        query: { part: "statistics", id: ids.join(","), maxResults: ids.length, key },
    });
    const stats = new Map((details.items ?? []).map((item) => [item.id, item.statistics]));

    return items.flatMap((item): MusicCollection[] => {
        const id = item.id?.channelId;
        const statistics = id ? stats.get(id) : undefined;
        if (!id || !statistics || Number(statistics.videoCount ?? 0) === 0) return [];

        const raw = decodeEntities(item.snippet?.title ?? "");
        const subscribers = Number(statistics.subscriberCount ?? 0);

        return [
            {
                id: `youtube:artist:${id}`,
                provider: "youtube",
                kind: "artist",
                title: cleanChannel(raw),
                // Two "Daft Punk"s in a row need telling apart.
                subtitle: /\s-\sTopic$/i.test(raw)
                    ? "Albums and singles"
                    : !statistics.hiddenSubscriberCount && subscribers > 0
                      ? `${compact.format(subscribers)} subscribers`
                      : undefined,
                artworkUrl: pickThumbnail(item.snippet?.thumbnails),
                url: `https://www.youtube.com/channel/${id}`,
            },
        ];
    });
}

export default defineEventHandler(async (event): Promise<MusicSearchPage> => {
    const query = getQuery(event);
    const q = typeof query.q === "string" ? query.q.trim().replace(/\s+/g, " ") : "";
    const type = parseType(query.type);
    const market = normalizeMarket(query.market);
    const pageToken =
        typeof query.pageToken === "string" && PAGE_TOKEN.test(query.pageToken)
            ? query.pageToken
            : undefined;

    if (!q || q.length > MAX_QUERY) {
        throw createError({
            statusCode: 400,
            statusMessage: "Search needs between 1 and 200 characters",
            data: { code: "invalid-query" },
        });
    }

    const key = youTubeKey(event);
    const cacheKey = [type, market ?? "", pageToken ?? "", q.toLowerCase()].join("|");
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const filters =
        type === "track"
            ? {
                  type: "video",
                  // Music only, and only what may play outside YouTube.
                  videoCategoryId: "10",
                  videoEmbeddable: "true",
                  videoSyndicated: "true",
              }
            : { type: type === "playlist" ? "playlist" : "channel" };

    try {
        const page = await $fetch<Page<SearchItem>>(`${YOUTUBE_API}/search`, {
            query: {
                part: "snippet",
                q,
                maxResults: PAGE_SIZE,
                pageToken,
                regionCode: market,
                key,
                ...filters,
            },
        });
        const items = page.items ?? [];

        const result: MusicSearchPage = {
            query: q,
            type,
            tracks: type === "track" ? await searchTracks(items, key, market) : [],
            collections:
                type === "playlist"
                    ? await searchPlaylists(items, key)
                    : type === "artist"
                      ? await searchArtists(items, key)
                      : [],
            nextPageToken: page.nextPageToken,
        };

        cache.set(cacheKey, result);
        return result;
    } catch (error) {
        return toYouTubeError(error);
    }
});
