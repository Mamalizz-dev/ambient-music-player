import type { MusicPlaylist, MusicTrack } from "#shared/types/music";

/* -------------------------------------------------------------------------
   Minimal shapes of the YouTube Data API v3 responses we actually read.
   Nothing outside this file is allowed to reference them.
   ---------------------------------------------------------------------- */

interface YouTubeThumbnail {
    url?: string;
    width?: number;
    height?: number;
}

export interface YouTubeThumbnails {
    default?: YouTubeThumbnail;
    medium?: YouTubeThumbnail;
    high?: YouTubeThumbnail;
    standard?: YouTubeThumbnail;
    maxres?: YouTubeThumbnail;
}

export interface YouTubePlaylistResource {
    id?: string;
    snippet?: {
        title?: string;
        description?: string;
        channelTitle?: string;
        thumbnails?: YouTubeThumbnails;
    };
}

export interface YouTubePlaylistItem {
    snippet?: {
        title?: string;
        videoOwnerChannelTitle?: string;
        videoOwnerChannelId?: string;
        thumbnails?: YouTubeThumbnails;
        resourceId?: { videoId?: string };
    };
    contentDetails?: { videoId?: string };
    status?: { privacyStatus?: string };
}

export interface YouTubeVideoResource {
    id?: string;
    contentDetails?: {
        duration?: string;
        regionRestriction?: { allowed?: string[]; blocked?: string[] };
    };
    status?: {
        embeddable?: boolean;
        privacyStatus?: string;
        uploadStatus?: string;
    };
}

/* ---------------------------------------------------------------------- */

const ISO_DURATION =
    /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

/** `PT1H2M3S` → 3723000. Undefined for live (`P0D`) and anything malformed. */
export function parseIsoDuration(value: string | undefined): number | undefined {
    const match = value ? ISO_DURATION.exec(value) : null;
    if (!match) return undefined;

    const [, days, hours, minutes, seconds] = match;
    const totalMinutes =
        (Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes ?? 0);
    const ms = totalMinutes * 60_000 + Number(seconds ?? 0) * 1000;

    return ms > 0 ? Math.round(ms) : undefined;
}

/**
 * `medium` first: it is 16:9 at 320×180. `high` and `standard` are 4:3 with
 * black bands baked in, which drag the extracted palette towards black, and
 * `maxres` is ten times the bytes for a 48px playlist row.
 */
function pickThumbnail(thumbnails: YouTubeThumbnails | undefined): string | undefined {
    return (
        thumbnails?.medium?.url ??
        thumbnails?.maxres?.url ??
        thumbnails?.high?.url ??
        thumbnails?.default?.url
    );
}

/** Auto-generated music channels are named "Artist - Topic". */
function cleanChannel(name: string | undefined): string {
    const trimmed = name?.trim();
    if (!trimmed) return "Unknown artist";
    return trimmed.replace(/\s+-\s+Topic$/i, "");
}

/** Placeholders YouTube keeps in a playlist after a video goes away. */
const PLACEHOLDER_TITLES = new Set(["Private video", "Deleted video"]);

function unavailableReason(
    video: YouTubeVideoResource | undefined,
    market: string | undefined,
): string | undefined {
    // `videos.list` omits anything it will not describe to us.
    if (!video) return "Unavailable";

    const status = video.status;
    // The reason the Data API is needed at all: the player only reports
    // this after it has refused to play, one track at a time.
    if (status?.embeddable === false) return "Embedding disabled";
    if (status?.privacyStatus === "private") return "Private video";
    if (status?.uploadStatus && status.uploadStatus !== "processed") {
        return "Still processing";
    }

    const region = video.contentDetails?.regionRestriction;
    if (market && region) {
        if (region.blocked?.includes(market)) return "Not available in your region";
        if (region.allowed && !region.allowed.includes(market)) {
            return "Not available in your region";
        }
    }

    return undefined;
}

export function normalizeYouTubeTrack(
    item: YouTubePlaylistItem,
    video: YouTubeVideoResource | undefined,
    playlistId: string,
    market?: string,
): MusicTrack | null {
    const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
    const title = item.snippet?.title?.trim();
    if (!videoId || !title) return null;

    // A removed video keeps its slot with no owner, artwork or audio —
    // there is nothing in it worth a row.
    if (PLACEHOLDER_TITLES.has(title) && !item.snippet?.videoOwnerChannelTitle) {
        return null;
    }

    const reason = unavailableReason(video, market);
    const channelId = item.snippet?.videoOwnerChannelId;

    return {
        id: `youtube:${videoId}`,
        providerTrackId: videoId,
        provider: "youtube",
        title,
        artist: cleanChannel(item.snippet?.videoOwnerChannelTitle),
        artworkUrl: pickThumbnail(item.snippet?.thumbnails),
        durationMs: parseIsoDuration(video?.contentDetails?.duration),
        externalUrl: `https://www.youtube.com/watch?v=${videoId}&list=${playlistId}`,
        artistUrl: channelId ? `https://www.youtube.com/channel/${channelId}` : undefined,
        playable: !reason,
        unavailableReason: reason,
    };
}

export function normalizeYouTubePlaylist(
    playlist: YouTubePlaylistResource,
    tracks: MusicTrack[],
    sourceUrl: string,
    truncated: boolean,
): MusicPlaylist {
    const id = playlist.id ?? "";
    const snippet = playlist.snippet;

    return {
        id: `youtube:playlist:${id}`,
        provider: "youtube",
        title: snippet?.title?.trim() || "YouTube playlist",
        description: snippet?.description?.trim() || undefined,
        artworkUrl:
            pickThumbnail(snippet?.thumbnails) ??
            tracks.find((track) => track.artworkUrl)?.artworkUrl,
        owner: snippet?.channelTitle ? cleanChannel(snippet.channelTitle) : undefined,
        externalUrl: `https://www.youtube.com/playlist?list=${id}`,
        sourceUrl,
        trackCount: tracks.length,
        tracks,
        truncated,
    };
}
