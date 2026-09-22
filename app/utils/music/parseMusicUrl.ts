import type { ParsedMusicUrl } from "#shared/types/music";

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_HOSTS = new Set(["open.spotify.com", "play.spotify.com"]);
const SOUNDCLOUD_HOSTS = new Set([
    "soundcloud.com",
    "www.soundcloud.com",
    "m.soundcloud.com",
    "on.soundcloud.com",
]);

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

/**
 * Detects the provider from a pasted URL. Returns null for anything we
 * cannot play — the caller turns that into inline copy.
 */
export function parseMusicUrl(raw: string): ParsedMusicUrl | null {
    const url = toUrl(raw);
    if (!url) return null;
    return parseSpotify(url) ?? parseSoundCloud(url);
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
