import type { MusicPlaylist, MusicTrack } from "#shared/types/music";

/* -------------------------------------------------------------------------
   Minimal shapes of the Spotify Web API responses we actually read.
   Nothing outside this file is allowed to reference them.
   ---------------------------------------------------------------------- */

interface SpotifyImage {
    url: string;
    width?: number | null;
    height?: number | null;
}

interface SpotifyArtist {
    name?: string;
    external_urls?: { spotify?: string };
}

interface SpotifyAlbumRef {
    name?: string;
    images?: SpotifyImage[];
}

export interface SpotifyTrackObject {
    id?: string | null;
    uri?: string;
    type?: string;
    name?: string;
    duration_ms?: number;
    is_playable?: boolean;
    is_local?: boolean;
    restrictions?: { reason?: string };
    external_urls?: { spotify?: string };
    artists?: SpotifyArtist[];
    album?: SpotifyAlbumRef;
}

export interface SpotifyPlaylistObject {
    id?: string;
    name?: string;
    description?: string;
    images?: SpotifyImage[];
    owner?: { display_name?: string };
    external_urls?: { spotify?: string };
    tracks?: { total?: number };
}

export interface SpotifyArtistObject {
    id?: string;
    name?: string;
    images?: SpotifyImage[];
    external_urls?: { spotify?: string };
}

export interface SpotifyAlbumObject {
    id?: string;
    name?: string;
    images?: SpotifyImage[];
    artists?: SpotifyArtist[];
    external_urls?: { spotify?: string };
    total_tracks?: number;
    release_date?: string;
}

/* ---------------------------------------------------------------------- */

/** Spotify orders images largest first, but does not promise to. */
export function pickImage(
    images: SpotifyImage[] | undefined,
    minWidth = 300,
): string | undefined {
    if (!images?.length) return undefined;

    const sorted = [...images].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
    const suitable = sorted.filter((image) => (image.width ?? 0) >= minWidth);
    return (suitable.at(-1) ?? sorted[0])?.url;
}

function joinArtists(artists: SpotifyArtist[] | undefined): string {
    const names = (artists ?? [])
        .map((artist) => artist.name?.trim())
        .filter((name): name is string => Boolean(name));
    return names.length ? names.join(", ") : "Unknown artist";
}

function unavailableReason(track: SpotifyTrackObject): string | undefined {
    if (track.is_local) return "Local file";
    if (track.is_playable === false) {
        return track.restrictions?.reason === "market"
            ? "Not available in your region"
            : "Unavailable";
    }
    return undefined;
}

export function normalizeSpotifyTrack(
    track: SpotifyTrackObject,
    fallbackAlbum?: { name?: string; artworkUrl?: string },
): MusicTrack | null {
    // Playlists can contain podcast episodes and local files — neither can be
    // played through the Web Playback SDK, and local files have no id at all.
    if (!track.id || (track.type && track.type !== "track")) return null;

    const reason = unavailableReason(track);

    return {
        id: `spotify:${track.id}`,
        providerTrackId: track.uri ?? `spotify:track:${track.id}`,
        provider: "spotify",
        title: track.name?.trim() || "Untitled",
        artist: joinArtists(track.artists),
        album: track.album?.name ?? fallbackAlbum?.name,
        artworkUrl: pickImage(track.album?.images) ?? fallbackAlbum?.artworkUrl,
        durationMs: track.duration_ms,
        externalUrl:
            track.external_urls?.spotify ??
            `https://open.spotify.com/track/${track.id}`,
        artistUrl: track.artists?.[0]?.external_urls?.spotify,
        playable: !reason,
        unavailableReason: reason,
    };
}

export function normalizeSpotifyPlaylist(
    playlist: SpotifyPlaylistObject,
    tracks: MusicTrack[],
    sourceUrl: string,
): MusicPlaylist {
    const total = playlist.tracks?.total ?? tracks.length;

    return {
        id: `spotify:playlist:${playlist.id ?? ""}`,
        provider: "spotify",
        kind: "playlist",
        title: playlist.name?.trim() || "Spotify playlist",
        // Spotify allows a small HTML subset in descriptions.
        description: playlist.description
            ? stripHtml(playlist.description)
            : undefined,
        artworkUrl: pickImage(playlist.images),
        owner: playlist.owner?.display_name,
        externalUrl:
            playlist.external_urls?.spotify ??
            `https://open.spotify.com/playlist/${playlist.id ?? ""}`,
        sourceUrl,
        trackCount: total,
        tracks,
        truncated: tracks.length < total,
    };
}

export function normalizeSpotifyAlbum(
    album: SpotifyAlbumObject,
    rawTracks: SpotifyTrackObject[],
    sourceUrl: string,
): MusicPlaylist {
    const artworkUrl = pickImage(album.images);
    const tracks = rawTracks
        .map((track) =>
            normalizeSpotifyTrack(track, { name: album.name, artworkUrl }),
        )
        .filter((track): track is MusicTrack => track !== null);

    return {
        id: `spotify:album:${album.id ?? ""}`,
        provider: "spotify",
        kind: "album",
        title: album.name?.trim() || "Spotify album",
        description: undefined,
        artworkUrl,
        owner: joinArtists(album.artists),
        externalUrl:
            album.external_urls?.spotify ??
            `https://open.spotify.com/album/${album.id ?? ""}`,
        sourceUrl,
        trackCount: album.total_tracks ?? tracks.length,
        tracks,
        truncated: tracks.length < (album.total_tracks ?? tracks.length),
    };
}

/** One track, opened as a queue of one. */
export function normalizeSpotifySingle(raw: SpotifyTrackObject): MusicPlaylist {
    const track = normalizeSpotifyTrack(raw);
    const url = `https://open.spotify.com/track/${raw.id ?? ""}`;

    return {
        id: `spotify:single:${raw.id ?? ""}`,
        provider: "spotify",
        kind: "track",
        title: track?.title ?? "Spotify track",
        artworkUrl: track?.artworkUrl,
        owner: track?.artist,
        externalUrl: track?.externalUrl ?? url,
        sourceUrl: url,
        trackCount: track ? 1 : 0,
        tracks: track ? [track] : [],
    };
}

/** An artist, opened as their top tracks. */
export function normalizeSpotifyArtist(
    artist: SpotifyArtistObject,
    rawTracks: SpotifyTrackObject[],
): MusicPlaylist {
    const tracks = rawTracks
        .map((track) => normalizeSpotifyTrack(track))
        .filter((track): track is MusicTrack => track !== null);
    const url = `https://open.spotify.com/artist/${artist.id ?? ""}`;

    return {
        id: `spotify:artist:${artist.id ?? ""}`,
        provider: "spotify",
        kind: "artist",
        title: artist.name?.trim() || "Spotify artist",
        artworkUrl: pickImage(artist.images),
        owner: "Top tracks",
        externalUrl: artist.external_urls?.spotify ?? url,
        sourceUrl: url,
        trackCount: tracks.length,
        tracks,
    };
}

function stripHtml(value: string): string {
    return value
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;|&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .trim();
}
