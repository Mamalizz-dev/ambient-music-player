import type { MusicResourceKind, ParsedMusicUrl } from "#shared/types/music";

/*
 * Turns whatever a listener pasted into something a provider can open.
 *
 * Every provider accepts more than playlists: a single track opens as a
 * queue of one and an artist as their most-played tracks. What cannot be
 * opened — a mix made for one listener, someone's likes — is caught here
 * with a reason, so the error says what to paste instead.
 */

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_HOSTS = new Set(["open.spotify.com", "play.spotify.com"]);
const SPOTIFY_KINDS = new Set<MusicResourceKind>(["playlist", "album", "track", "artist"]);

const SOUNDCLOUD_HOSTS = new Set([
    "soundcloud.com",
    "www.soundcloud.com",
    "m.soundcloud.com",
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
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
/** Liked videos, Watch later, and YouTube Music likes — private by design. */
const YOUTUBE_PRIVATE_LISTS = new Set(["LL", "WL", "LM"]);

/**
 * Share links that only redirect somewhere real. The server follows them
 * (see `server/api/music/resolve.get.ts`); nothing here can.
 */
const SHORT_LINK_HOSTS = new Set([
    "on.soundcloud.com",
    "soundcloud.app.goo.gl",
    "spotify.link",
    "spotify.app.link",
]);

/**
 * Mixes (`RD…`) are generated for each listener and no app can read them.
 * `RDCLAK…` is the exception: YouTube Music's public, editorial lists.
 */
function isYouTubeMix(list: string): boolean {
    return list.startsWith("RD") && !list.startsWith("RDCLAK");
}

function isReadableYouTubeList(list: string | null): list is string {
    return (
        Boolean(list) &&
        YOUTUBE_LIST_ID.test(list!) &&
        !isYouTubeMix(list!) &&
        !YOUTUBE_PRIVATE_LISTS.has(list!)
    );
}

/** Top-level SoundCloud paths that are pages of the site, never a profile. */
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
    "messages",
    "notifications",
    "settings",
    "signin",
    "logout",
    "terms-of-use",
    "jobs",
    "imprint",
    "mobile",
    "creators",
    "artists",
    "pro",
    "go",
    "feed",
    "player",
    "oembed",
    "connect",
]);

/**
 * Second path segments on a profile that are lists of things rather than a
 * track. The widget answers most of these with the profile's own uploads —
 * which is the wrong music, silently — so they are refused instead.
 */
const SOUNDCLOUD_PROFILE_LISTS = new Set([
    "likes",
    "reposts",
    "sets",
    "albums",
    "popular-tracks",
    "followers",
    "following",
    "comments",
    "spotlight",
    "playlists",
    "toptracks",
]);

/** `s-AbC123` — the token on a private share link. */
const SOUNDCLOUD_SECRET = /^s-[A-Za-z0-9]+$/;

function toUrl(raw: string): URL | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // `spotify:track:id` style URIs are not parseable as http URLs.
    if (trimmed.startsWith("spotify:")) {
        const parts = trimmed.split(":");
        // Legacy `spotify:user:name:playlist:id`.
        const [kind, id] = parts[1] === "user" ? parts.slice(3) : parts.slice(1);
        if (kind && id && SPOTIFY_ID.test(id)) {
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

function safeDecode(segment: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

function spotifySegments(url: URL): string[] {
    let segments = url.pathname
        .split("/")
        .filter(Boolean)
        // Spotify prefixes localized links with `/intl-xx`.
        .filter((segment) => !/^intl-[a-z]{2}(?:-[a-z]{2})?$/i.test(segment));

    // `/embed/track/…` from an embed code.
    if (segments[0] === "embed") segments = segments.slice(1);
    // Legacy `/user/name/playlist/id`.
    if (segments[0] === "user" && segments[2] === "playlist") {
        segments = segments.slice(2);
    }
    return segments;
}

function parseSpotify(url: URL): ParsedMusicUrl | null {
    if (!SPOTIFY_HOSTS.has(url.hostname.toLowerCase())) return null;

    const [kind, id] = spotifySegments(url);
    if (!id || !SPOTIFY_ID.test(id)) return null;
    if (!SPOTIFY_KINDS.has(kind as MusicResourceKind)) return null;

    return {
        provider: "spotify",
        kind: kind as MusicResourceKind,
        id,
        url: `https://open.spotify.com/${kind}/${id}`,
    };
}

function parseSoundCloud(url: URL): ParsedMusicUrl | null {
    const host = url.hostname.toLowerCase();
    if (!SOUNDCLOUD_HOSTS.has(host)) return null;

    const segments = url.pathname.split("/").filter(Boolean).map(safeDecode);
    const [user, second, third, fourth] = segments;

    if (!user || SOUNDCLOUD_RESERVED.has(user.toLowerCase())) return null;

    // A profile, or its uploads tab: the artist's own tracks.
    if (!second || second === "tracks") {
        if (second === "tracks" && third) return null;
        return {
            provider: "soundcloud",
            kind: "artist",
            id: user,
            url: `https://soundcloud.com/${user}`,
        };
    }

    // A set — SoundCloud's word for both playlists and albums.
    if (second === "sets") {
        if (!third) return null;
        const secret = fourth && SOUNDCLOUD_SECRET.test(fourth) ? `/${fourth}` : "";
        const id = `${user}/sets/${third}${secret}`;
        return {
            provider: "soundcloud",
            kind: "playlist",
            id,
            url: `https://soundcloud.com/${id}`,
        };
    }

    if (SOUNDCLOUD_PROFILE_LISTS.has(second.toLowerCase())) return null;

    // Anything else under a profile is a track, possibly a private one.
    if (fourth) return null;
    const secret = third && SOUNDCLOUD_SECRET.test(third) ? `/${third}` : "";
    if (third && !secret) return null;

    const id = `${user}/${second}${secret}`;
    return {
        provider: "soundcloud",
        kind: "track",
        id,
        url: `https://soundcloud.com/${id}`,
    };
}

function youTubeVideoId(url: URL, host: string): string | null {
    if (host === "youtu.be") {
        const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
        return YOUTUBE_VIDEO_ID.test(id) ? id : null;
    }

    const v = url.searchParams.get("v");
    if (v && YOUTUBE_VIDEO_ID.test(v)) return v;

    // /shorts/ID, /live/ID, /embed/ID, /v/ID
    const [prefix, id] = url.pathname.split("/").filter(Boolean);
    if (
        prefix &&
        id &&
        ["shorts", "live", "embed", "v", "e"].includes(prefix) &&
        YOUTUBE_VIDEO_ID.test(id)
    ) {
        return id;
    }
    return null;
}

function youTubeChannel(url: URL): { id: string; url: string } | null {
    const [first, second] = url.pathname.split("/").filter(Boolean).map(safeDecode);
    if (!first) return null;

    if (first === "channel" && second && YOUTUBE_CHANNEL_ID.test(second)) {
        return { id: second, url: `https://www.youtube.com/channel/${second}` };
    }

    if (first.startsWith("@") && first.length > 1 && first.length <= 101) {
        return {
            id: first,
            url: `https://www.youtube.com/${encodeURIComponent(first).replace("%40", "@")}`,
        };
    }

    // Legacy custom and username URLs. Both are looked up on the server.
    if ((first === "c" || first === "user") && second) {
        return {
            id: `${first}:${second}`,
            url: `https://www.youtube.com/${first}/${encodeURIComponent(second)}`,
        };
    }

    return null;
}

function parseYouTube(url: URL): ParsedMusicUrl | null {
    const host = url.hostname.toLowerCase();
    if (!YOUTUBE_HOSTS.has(host)) return null;

    // A playlist wins over the video it was opened on: whoever shares a
    // link from inside a playlist almost always means the playlist.
    const list = url.searchParams.get("list");
    if (isReadableYouTubeList(list)) {
        return {
            provider: "youtube",
            kind: "playlist",
            id: list,
            url: `https://www.youtube.com/playlist?list=${list}`,
        };
    }

    // A mix or a private list still carries a perfectly good video.
    const videoId = youTubeVideoId(url, host);
    if (videoId) {
        return {
            provider: "youtube",
            kind: "track",
            id: videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
        };
    }

    if (host === "youtu.be") return null;

    const channel = youTubeChannel(url);
    if (channel) {
        return { provider: "youtube", kind: "artist", id: channel.id, url: channel.url };
    }

    return null;
}

/** True for a link that has to be followed before it can be read. */
export function isShortMusicLink(raw: string): boolean {
    const url = toUrl(raw);
    return Boolean(url && SHORT_LINK_HOSTS.has(url.hostname.toLowerCase()));
}

/**
 * Whether the text is a link at all — the shared field searches for
 * anything that is not.
 */
export function looksLikeLink(raw: string): boolean {
    const value = raw.trim();
    if (!value || /\s/.test(value)) return false;
    if (value.startsWith("spotify:")) return true;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return true;
    // `soundcloud.com/artist`, `youtu.be/abc`, `www.example.com`
    return /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/?#:]|$)/i.test(value);
}

/**
 * Detects the provider and what the link points at. Returns null for
 * anything we cannot open — `explainUnsupportedUrl` says why.
 */
export function parseMusicUrl(raw: string): ParsedMusicUrl | null {
    const url = toUrl(raw);
    if (!url) return null;
    return parseSpotify(url) ?? parseSoundCloud(url) ?? parseYouTube(url);
}

const ELSEWHERE: Array<[RegExp, string]> = [
    [/(^|\.)music\.apple\.com$|(^|\.)itunes\.apple\.com$/, "Apple Music"],
    [/(^|\.)deezer\.(com|page\.link)$/, "Deezer"],
    [/(^|\.)tidal\.com$/, "Tidal"],
    [/(^|\.)music\.amazon\.[a-z.]+$/, "Amazon Music"],
    [/(^|\.)bandcamp\.com$/, "Bandcamp"],
    [/(^|\.)audiomack\.com$/, "Audiomack"],
    [/(^|\.)mixcloud\.com$/, "Mixcloud"],
    [/(^|\.)anghami\.com$/, "Anghami"],
    [/(^|\.)napster\.com$/, "Napster"],
    [/(^|\.)pandora\.com$/, "Pandora"],
];

/**
 * Why a recognisable link cannot be used, where "that doesn't look like a
 * link we know" would leave the listener guessing at what they did wrong.
 */
export function explainUnsupportedUrl(raw: string): string | null {
    const url = toUrl(raw);
    if (!url) return null;
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean).map(safeDecode);

    if (YOUTUBE_HOSTS.has(host)) {
        const list = url.searchParams.get("list");
        if (list && YOUTUBE_PRIVATE_LISTS.has(list)) {
            return "Liked videos and Watch later are private to your account, so no app can read them.";
        }
        if (list && isYouTubeMix(list)) {
            return "YouTube mixes are made for each listener and can't be read by other apps — save it as a playlist and paste that.";
        }
        if (segments[0] === "results") {
            return "That's a YouTube search page — type the words into search here instead.";
        }
        if (segments[0] === "browse") {
            return "YouTube Music album pages can't be read directly. Use Share on the album and paste that link instead.";
        }
        return "That YouTube page isn't a video, playlist or channel.";
    }

    if (SOUNDCLOUD_HOSTS.has(host)) {
        const list = segments[1]?.toLowerCase();
        if (list === "likes" || list === "reposts") {
            return "SoundCloud's player can't open someone's likes or reposts. Paste a track, a set or their profile link instead.";
        }
        if (list === "sets" || list === "albums" || list === "playlists") {
            return "That's a list of their sets. Open one and paste its link — or paste their profile to play their tracks.";
        }
        if (list === "popular-tracks" || list === "toptracks") {
            return "SoundCloud's player can't open popular tracks. Paste their profile link to play their uploads.";
        }
        if (segments[0] === "discover") {
            return "SoundCloud stations and mixes are made for each listener and can't be opened here.";
        }
        return "That SoundCloud page isn't a track, a set or a profile.";
    }

    if (SPOTIFY_HOSTS.has(host)) {
        const [kind] = spotifySegments(url);
        if (kind === "show" || kind === "episode") {
            return "Podcasts can't play here — only music.";
        }
        if (kind === "user" || kind === "collection") {
            return "That's a Spotify profile. Open one of its playlists and paste that link.";
        }
        return "That Spotify link isn't a track, album, playlist or artist.";
    }

    if (SHORT_LINK_HOSTS.has(host)) {
        return "That share link couldn't be followed. Open it in your browser and paste the address it lands on.";
    }

    for (const [pattern, label] of ELSEWHERE) {
        if (pattern.test(host)) {
            return `${label} doesn't let other apps play its music. Search for the song here instead — it'll play from YouTube.`;
        }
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

/** "track" → "track", used to say what failed to load. */
export function describeKind(kind: MusicResourceKind | undefined): string {
    switch (kind) {
        case "track":
            return "track";
        case "artist":
            return "artist";
        case "album":
            return "album";
        default:
            return "playlist";
    }
}
