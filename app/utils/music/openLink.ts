import type { MusicPlaylist, ParsedMusicUrl } from "#shared/types/music";
import type { PlayerError } from "~/types/player";
import {
    describeKind,
    explainUnsupportedUrl,
    guessProviderLabel,
    isShortMusicLink,
    parseMusicUrl,
} from "~/utils/music/parseMusicUrl";
import { getProvider } from "~/utils/music/providers";

/*
 * From pasted text to a provider's answer, shared by everything that opens
 * a link: the source field, the search box, "save a link to my library".
 */

/** Why the text could not be opened, worded for the listener. */
export function invalidLinkError(rawUrl: string): PlayerError {
    const label = guessProviderLabel(rawUrl);
    // A link from a provider we do support is the wrong *kind* of link, not
    // an unsupported service — saying "isn't supported" there sends the
    // listener off to find another app.
    const supported = label === "Spotify" || label === "SoundCloud" || label === "YouTube";

    return {
        code: label && !supported ? "unsupported-provider" : "invalid-url",
        message:
            explainUnsupportedUrl(rawUrl) ??
            (label && !supported
                ? `${label} isn't supported — paste a Spotify, SoundCloud or YouTube link, or search for the song.`
                : label
                  ? `That doesn't look like a ${label} link this app can open.`
                  : "That doesn't look like a Spotify, SoundCloud or YouTube link."),
    };
}

/** Follows a phone's share link (`on.soundcloud.com/…`) to the real one. */
async function followShortLink(rawUrl: string): Promise<string | null> {
    try {
        const { url } = await $fetch<{ url: string }>("/api/music/resolve", {
            query: { url: rawUrl.trim() },
        });
        return url;
    } catch {
        return null;
    }
}

/** What the text points at, or why it points at nothing usable. */
export async function resolveLink(
    rawUrl: string,
): Promise<{ parsed: ParsedMusicUrl; error?: never } | { parsed?: never; error: PlayerError }> {
    let target = rawUrl;
    if (isShortMusicLink(rawUrl)) {
        const followed = await followShortLink(rawUrl);
        if (!followed) return { error: invalidLinkError(rawUrl) };
        target = followed;
    }

    const parsed = parseMusicUrl(target);
    return parsed ? { parsed } : { error: invalidLinkError(target) };
}

export function toLoadError(error: unknown, rawUrl: string, noun = "link"): PlayerError {
    if (error && typeof error === "object" && "code" in error && "message" in error) {
        return error as PlayerError;
    }

    console.error("[music] load failed", error);
    const label = guessProviderLabel(rawUrl);

    return {
        code: "network",
        message: label ? `Couldn't load that ${label} ${noun}.` : `Couldn't load that ${noun}.`,
        action: "retry",
    };
}

/**
 * Reads a link's tracks without touching what is playing. Throws a
 * `PlayerError`.
 */
export async function fetchLink(rawUrl: string): Promise<MusicPlaylist> {
    const resolved = await resolveLink(rawUrl);
    if (resolved.error) throw resolved.error;

    const { parsed } = resolved;
    try {
        const loaded = await getProvider(parsed.provider).fetchPlaylist(parsed);
        loaded.kind ??= parsed.kind;
        loaded.sourceUrl = parsed.url;
        return loaded;
    } catch (error) {
        throw toLoadError(error, parsed.url, describeKind(parsed.kind));
    }
}
