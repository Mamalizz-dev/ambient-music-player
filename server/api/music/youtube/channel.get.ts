import type { MusicPlaylist } from "#shared/types/music";
import {
    cleanChannel,
    decodeEntities,
    pickThumbnail,
    type YouTubeThumbnails,
} from "#shared/music/normalizeYouTube";
import { normalizeMarket } from "~~/server/utils/spotify";
import {
    notFound,
    readYouTubePlaylist,
    toYouTubeError,
    YOUTUBE_API,
    youTubeKey,
    type Page,
    type PlaylistRead,
} from "~~/server/utils/youtube";

/*
 * An artist's page — a YouTube channel — opened as their most-played tracks.
 *
 * Every channel carries hidden playlists beside its public ones: `UU…` is
 * every upload, `UULF…` the same without Shorts, and `UULP…` the popular
 * uploads, most-viewed first. The popular list is what "play this artist"
 * means to most people, and it exists for the auto-generated "Artist -
 * Topic" channels too, which have nothing else. The other two are fallbacks
 * for channels too new to have one.
 *
 * Some auto-generated "Artist - Topic" channels have no uploads at all:
 * their music sits in one playlist per album. Those are read instead, newest
 * first, until the queue is full.
 *
 * Quota: 1 unit to find the channel, then 1 per 50 tracks twice over.
 */

const MAX_TRACKS = 100;
/** Albums read for a channel that has nothing but albums. */
const MAX_ALBUMS = 6;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = /^@[^/?#\s]{1,100}$/;
const LEGACY = /^(c|user):([^/?#\s]{1,100})$/;

interface ChannelResource {
    id?: string;
    snippet?: { title?: string; description?: string; thumbnails?: YouTubeThumbnails };
}

interface SearchResource {
    id?: { channelId?: string };
}

interface ChannelPlaylist {
    id?: string;
    contentDetails?: { itemCount?: number };
}

async function lookupChannel(
    query: Record<string, string>,
    key: string,
): Promise<ChannelResource | undefined> {
    const page = await $fetch<Page<ChannelResource>>(`${YOUTUBE_API}/channels`, {
        query: { part: "snippet", maxResults: 1, key, ...query },
    });
    return page.items?.[0];
}

/** Resolves any of the accepted spellings to the channel itself. */
async function findChannel(id: string, key: string): Promise<ChannelResource | undefined> {
    if (CHANNEL_ID.test(id)) return lookupChannel({ id }, key);
    if (HANDLE.test(id)) return lookupChannel({ forHandle: id }, key);

    const legacy = LEGACY.exec(id);
    if (!legacy) return undefined;
    const [, type, name] = legacy as unknown as [string, string, string];

    if (type === "user") {
        const byUsername = await lookupChannel({ forUsername: name }, key);
        if (byUsername) return byUsername;
    }

    // Most old custom URLs became the channel's handle.
    const byHandle = await lookupChannel({ forHandle: `@${name}` }, key);
    if (byHandle) return byHandle;

    // Last resort, and the expensive one: 100 units.
    const search = await $fetch<Page<SearchResource>>(`${YOUTUBE_API}/search`, {
        query: { part: "id", type: "channel", q: name, maxResults: 1, key },
    });
    const found = search.items?.[0]?.id?.channelId;
    return found ? lookupChannel({ id: found }, key) : undefined;
}

async function readFirstNonEmpty(
    ids: string[],
    key: string,
    market: string | undefined,
): Promise<PlaylistRead | null> {
    for (const id of ids) {
        try {
            const read = await readYouTubePlaylist(id, key, market, MAX_TRACKS);
            if (read.tracks.some((track) => track.playable)) return read;
        } catch (error) {
            // A channel without that list answers 404; try the next one.
            const status = (error as { statusCode?: number; status?: number })?.statusCode ??
                (error as { status?: number })?.status;
            if (status !== 404) throw error;
        }
    }
    return null;
}

/** A channel's albums, read one after another into a single queue. */
async function readAlbums(
    channelId: string,
    key: string,
    market: string | undefined,
): Promise<PlaylistRead | null> {
    const page = await $fetch<Page<ChannelPlaylist>>(`${YOUTUBE_API}/playlists`, {
        query: { part: "contentDetails", channelId, maxResults: 25, key },
    });
    const albums = (page.items ?? [])
        .filter((item) => item.id && (item.contentDetails?.itemCount ?? 0) > 0)
        .slice(0, MAX_ALBUMS);

    const tracks: PlaylistRead["tracks"] = [];
    const seen = new Set<string>();

    for (const album of albums) {
        const read = await readYouTubePlaylist(album.id!, key, market, MAX_TRACKS).catch(() => null);
        for (const track of read?.tracks ?? []) {
            if (seen.has(track.id)) continue;
            seen.add(track.id);
            tracks.push(track);
        }
        if (tracks.length >= MAX_TRACKS) break;
    }

    return tracks.some((track) => track.playable)
        ? { resource: undefined, tracks: tracks.slice(0, MAX_TRACKS), truncated: false }
        : null;
}

export default defineEventHandler(async (event): Promise<MusicPlaylist> => {
    const query = getQuery(event);
    const id = typeof query.id === "string" ? query.id.trim() : "";
    const market = normalizeMarket(query.market);

    if (!CHANNEL_ID.test(id) && !HANDLE.test(id) && !LEGACY.test(id)) {
        throw createError({
            statusCode: 400,
            statusMessage: "That does not look like a YouTube channel",
            data: { code: "invalid-url" },
        });
    }

    const key = youTubeKey(event);

    try {
        const channel = await findChannel(id, key);
        const channelId = channel?.id;
        if (!channelId || !CHANNEL_ID.test(channelId)) notFound("Channel not found");

        const suffix = channelId.slice(2);
        let description = "Popular uploads";
        let read = await readFirstNonEmpty(
            [`UULP${suffix}`, `UULF${suffix}`, `UU${suffix}`],
            key,
            market,
        );
        if (!read) {
            read = await readAlbums(channelId, key, market);
            description = "Albums";
        }

        const name = cleanChannel(decodeEntities(channel?.snippet?.title ?? ""));
        const url = `https://www.youtube.com/channel/${channelId}`;

        if (!read) {
            throw createError({
                statusCode: 404,
                statusMessage: "Channel has no playable uploads",
                data: { code: "empty" },
            });
        }

        return {
            id: `youtube:artist:${channelId}`,
            provider: "youtube",
            kind: "artist",
            title: name,
            description,
            artworkUrl:
                pickThumbnail(channel?.snippet?.thumbnails) ??
                read.tracks.find((track) => track.artworkUrl)?.artworkUrl,
            owner: description,
            externalUrl: url,
            sourceUrl: url,
            trackCount: read.tracks.length,
            tracks: read.tracks,
            truncated: read.truncated,
        };
    } catch (error) {
        return toYouTubeError(error);
    }
});
