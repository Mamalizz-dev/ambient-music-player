import type { ParsedMusicUrl } from "#shared/types/music";

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_HOSTS = new Set(["open.spotify.com", "play.spotify.com"]);
const SOUNDCLOUD_HOSTS = new Set([
    "soundcloud.com",
    "www.soundcloud.com",
    "m.soundcloud.com",
    "on.soundcloud.com",
]);

const YOUTUBE_HOSTS = new Set([
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
    "www.youtube-nocookie.com",
]);
const YOUTUBE_LIST_ID = /^[A-Za-z0-9_-]{10,64}$/;
/** Liked videos, Watch later, and YouTube Music likes — private by design. */
const YOUTUBE_PRIVATE_LISTS = new Set(["LL", "WL", "LM"]);

/**
 * Mixes (`RD…`) are generated for each listener and no app can read them.
 * `RDCLAK…` is the exception: YouTube Music's public, editorial lists.
 */
function isYouTubeMix(list: string): boolean {
    return list.startsWith("RD") && !list.startsWith("RDCLAK");
}

/** Reserved SoundCloud path segments that are never a user profile. */
const SOUNDCLOUD_RESERVED = new Set([
    "discover",
    "search",
    "stream",
    "upload",
    "you",
    "pages",
    "charts",
    "tags",
    "people",
]);

function toUrl(raw: string): URL | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // `spotify:playlist:id` style URIs are not parseable as http URLs.
    if (trimmed.startsWith("spotify:")) {
        const [, kind, id] = trimmed.split(":");
        if ((kind === "playlist" || kind === "album") && id && SPOTIFY_ID.test(id)) {
            return new URL(`https://open.spotify.com/${kind}/${id}`);
        }
        return null;
    }

    const withScheme = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`;

    try {
        return new URL(withScheme);
    } catch {
        return null;
    }
}

function parseSpotify(url: URL): ParsedMusicUrl | null {
    if (!SPOTIFY_HOSTS.has(url.hostname.toLowerCase())) return null;

    // Spotify prefixes localized links with `/intl-xx`.
    const segments = url.pathname
        .split("/")
        .filter(Boolean)
        .filter((segment) => !/^intl-[a-z]{2}$/i.test(segment));

    const [kind, id] = segments;
    if (!id || !SPOTIFY_ID.test(id)) return null;
    if (kind !== "playlist" && kind !== "album") return null;

    return {
        provider: "spotify",
        kind,
        id,
        url: `https://open.spotify.com/${kind}/${id}`,
    };
}

function parseSoundCloud(url: URL): ParsedMusicUrl | null {
    const host = url.hostname.toLowerCase();
    if (!SOUNDCLOUD_HOSTS.has(host)) return null;

    // on.soundcloud.com/xxxx short links need a server round-trip we do not
    // make; ask for the canonical link instead of guessing.
    if (host === "on.soundcloud.com") return null;

    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const [user, setsSegment, slug] = segments;

    if (!user || SOUNDCLOUD_RESERVED.has(user.toLowerCase())) return null;
    if (setsSegment !== "sets" || !slug) return null;

    const id = `${user}/sets/${slug}`;
    return {
        provider: "soundcloud",
        kind: "playlist",
        id,
        url: `https://soundcloud.com/${id}`,
    };
}

function parseYouTube(url: URL): ParsedMusicUrl | null {
    if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;

    // Every shape — /playlist, /watch with a list, youtu.be, music.* —
    // carries the playlist in `list`, so that is the only thing read.
    const list = url.searchParams.get("list");
    if (!list || !YOUTUBE_LIST_ID.test(list) || isYouTubeMix(list)) return null;

    return {
        provider: "youtube",
        kind: "playlist",
        id: list,
        url: `https://www.youtube.com/playlist?list=${list}`,
    };
}

/**
 * Detects the provider from a pasted URL. Returns null for anything we
 * cannot play — the caller turns that into inline copy.
 */
export function parseMusicUrl(raw: string): ParsedMusicUrl | null {
    const url = toUrl(raw);
    if (!url) return null;
    return parseSpotify(url) ?? parseSoundCloud(url) ?? parseYouTube(url);
}

/**
 * Why a recognisable link cannot be used, where "that doesn't look like a
 * playlist" would leave the listener guessing at what they did wrong.
 */
export function explainUnsupportedUrl(raw: string): string | null {
    const url = toUrl(raw);
    if (!url || !YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;

    const list = url.searchParams.get("list");
    if (!list) {
        return "That's a single YouTube video — paste a playlist link instead (it has list= in it).";
    }
    if (YOUTUBE_PRIVATE_LISTS.has(list)) {
        return "Liked videos and Watch later are private to your account, so no app can read them.";
    }
    if (isYouTubeMix(list)) {
        return "YouTube mixes are made for each listener and can't be read by other apps — save it as a playlist and paste that.";
    }
    return null;
}

/** Best-effort provider guess used purely to tailor the error message. */
export function guessProviderLabel(raw: string): string | null {
    const value = raw.toLowerCase();
    if (value.includes("spotify")) return "Spotify";
    if (value.includes("soundcloud")) return "SoundCloud";
    if (value.includes("music.apple")) return "Apple Music";
    if (value.includes("youtube") || value.includes("youtu.be")) return "YouTube";
    if (value.includes("deezer")) return "Deezer";
    if (value.includes("tidal")) return "Tidal";
    return null;
}
