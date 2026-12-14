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
    snippet?: {
        title?: string;
        channelId?: string;
        channelTitle?: string;
        thumbnails?: YouTubeThumbnails;
        liveBroadcastContent?: string;
    };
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
export function pickThumbnail(thumbnails: YouTubeThumbnails | undefined): string | undefined {
    return (
        thumbnails?.medium?.url ??
        thumbnails?.maxres?.url ??
        thumbnails?.high?.url ??
        thumbnails?.default?.url
    );
}

/** Auto-generated music channels are named "Artist - Topic". */
export function cleanChannel(name: string | undefined): string {
    const trimmed = name?.trim();
    if (!trimmed) return "Unknown artist";
    return trimmed.replace(/\s+-\s+Topic$/i, "");
}

/**
 * Search results arrive HTML-escaped (`Guns N&#39; Roses`); every other
 * endpoint sends plain text. Decoding plain text is harmless.
 */
export function decodeEntities(value: string): string {
    return value
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
            String.fromCodePoint(Number.parseInt(code, 16)),
        )
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
}

/**
 * Bracketed labels that describe the upload rather than the song. Kept
 * narrow on purpose: "(Remix)", "(Live)" and "(Acoustic)" are part of what
 * the track is and stay.
 */
const UPLOAD_LABEL =
    /\s*[([]\s*(?:official\s*)?(?:hd\s*|hq\s*|4k\s*)?(?:music\s+video|lyrics?\s+video|lyric|lyrics|video|audio|visuali[sz]er|mv|m\/v|video\s+oficial|clip\s+officiel|official|hd|hq|4k)(?:\s*(?:hd|hq|4k|remastered|remaster))?\s*[)\]]/gi;

/** Letters and digits only, for "is this the same name" comparisons. */
function nameKey(value: string): string {
    return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** `DaftPunkVEVO` → `DaftPunk`: VEVO channels append the label. */
function channelKey(channel: string): string {
    return nameKey(cleanChannel(channel).replace(/vevo$/i, "").replace(/official$/i, ""));
}

/**
 * Music uploads are titled "Artist - Song (Official Video)" by channels that
 * are often named something else. When the part before the dash matches the
 * channel, it is the artist; otherwise the title is left alone — guessing at
 * a split is worse than showing the full name.
 */
export function tidyYouTubeTitle(
    rawTitle: string,
    rawChannel: string | undefined,
): { title: string; artist: string } {
    const channel = cleanChannel(rawChannel);
    const title = decodeEntities(rawTitle).replace(UPLOAD_LABEL, "").replace(/\s{2,}/g, " ").trim();

    const split = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title);
    if (split) {
        const [, left, right] = split as unknown as [string, string, string];
        const leftKey = nameKey(left);
        const ownKey = channelKey(rawChannel ?? "");
        const matches =
            leftKey.length > 1 &&
            ownKey.length > 1 &&
            (leftKey.includes(ownKey) || ownKey.includes(leftKey));
        if (matches) return { title: right.trim(), artist: left.trim() };
    }

    return { title: title || decodeEntities(rawTitle).trim(), artist: channel };
}

/** Placeholders YouTube keeps in a playlist after a video goes away. */
const PLACEHOLDER_TITLES = new Set(["Private video", "Deleted video"]);

export function unavailableReason(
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
    const tidy = tidyYouTubeTitle(title, item.snippet?.videoOwnerChannelTitle);

    return {
        id: `youtube:${videoId}`,
        providerTrackId: videoId,
        provider: "youtube",
        title: tidy.title,
        artist: tidy.artist,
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

/** A video read on its own — a pasted link or a search result. */
export function normalizeYouTubeVideo(
    video: YouTubeVideoResource,
    market?: string,
): MusicTrack | null {
    const videoId = video.id;
    const rawTitle = video.snippet?.title?.trim();
    if (!videoId || !rawTitle) return null;

    const reason =
        video.snippet?.liveBroadcastContent === "upcoming"
            ? "Not live yet"
            : unavailableReason(video, market);
    const channelId = video.snippet?.channelId;
    const tidy = tidyYouTubeTitle(rawTitle, video.snippet?.channelTitle);

    return {
        id: `youtube:${videoId}`,
        providerTrackId: videoId,
        provider: "youtube",
        title: tidy.title,
        artist: tidy.artist,
        artworkUrl: pickThumbnail(video.snippet?.thumbnails),
        durationMs: parseIsoDuration(video.contentDetails?.duration),
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        artistUrl: channelId ? `https://www.youtube.com/channel/${channelId}` : undefined,
        playable: !reason,
        unavailableReason: reason,
    };
}
