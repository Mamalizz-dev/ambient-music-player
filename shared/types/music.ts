/**
 * Normalized music domain models.
 *
 * Nothing outside `composables/providers/*` and `utils/music/normalize*` is
 * allowed to know what a Spotify or SoundCloud payload looks like. The UI
 * only ever sees the shapes in this file.
 */

export type MusicProviderId = "spotify" | "soundcloud" | "youtube";

/**
 * What a pasted URL turned out to point at.
 *
 * Every kind opens as a queue: a single track is a queue of one, an artist
 * is their most-played tracks.
 */
export type MusicResourceKind = "playlist" | "album" | "track" | "artist";

export interface ParsedMusicUrl {
    provider: MusicProviderId;
    kind: MusicResourceKind;
    /** Provider-native id — a Spotify base-62 id, or a SoundCloud set path. */
    id: string;
    /** Canonical, cleaned URL (tracking params stripped). */
    url: string;
}

export interface MusicTrack {
    /** Globally unique inside this app: `${provider}:${providerTrackId}`. */
    id: string;
    /** Provider-native id or URI, consumed only by that provider's adapter. */
    providerTrackId: string;
    provider: MusicProviderId;

    title: string;
    artist: string;
    album?: string;
    artworkUrl?: string;
    durationMs?: number;

    /**
     * Amplitude envelope published by the provider for visualisation, if it
     * offers one. SoundCloud serves this for its own waveform UI; Spotify has
     * no equivalent, so this is undefined there.
     */
    waveformUrl?: string;

    /** Permalink back to the provider — required attribution for SoundCloud. */
    externalUrl: string;
    /** Artist permalink where the provider exposes one. */
    artistUrl?: string;

    /** False when the provider says this track cannot be streamed here. */
    playable: boolean;
    /** Short, user-facing reason shown on the row when `playable` is false. */
    unavailableReason?: string;
}

export interface MusicPlaylist {
    id: string;
    provider: MusicProviderId;
    title: string;
    description?: string;
    artworkUrl?: string;
    owner?: string;
    externalUrl: string;
    /** The URL the listener pasted, normalized. */
    sourceUrl: string;
    trackCount: number;
    tracks: MusicTrack[];
    /** True when the provider returned fewer tracks than it claims to have. */
    truncated?: boolean;
    /** What a pasted link pointed at. Absent on queues built in the app. */
    kind?: MusicResourceKind;
    /**
     * Where a queue came from when it is not one provider's own playlist.
     * Absent means a pasted link; anything else may mix providers freely.
     */
    origin?: QueueOrigin;
}

/** The app-made queues. A queue from a pasted link has no origin. */
export type QueueOrigin =
    | { type: "library"; playlistId: string }
    | { type: "liked" }
    | { type: "history" }
    | { type: "search"; query: string }
    /** Started from "Play next" or "Add to queue" with nothing loaded. */
    | { type: "queue" };

/** Minimal shape persisted to localStorage — never the whole playlist. */
export interface PersistedSource {
    provider: MusicProviderId;
    kind: MusicResourceKind;
    id: string;
    url: string;
}

/* -------------------------------------------------------------------------
   Search
   ---------------------------------------------------------------------- */

export type MusicSearchType = "track" | "playlist" | "artist";

/** A playlist or artist in search results: opened, not played in place. */
export interface MusicCollection {
    /** `${provider}:${kind}:${providerId}` */
    id: string;
    provider: MusicProviderId;
    kind: "playlist" | "artist";
    title: string;
    /** Channel name for a playlist, nothing for an artist. */
    subtitle?: string;
    artworkUrl?: string;
    /** The link it opens through, exactly as if it had been pasted. */
    url: string;
    trackCount?: number;
}

export interface MusicSearchPage {
    query: string;
    type: MusicSearchType;
    tracks: MusicTrack[];
    collections: MusicCollection[];
    /** Opaque; passed back for the next page. */
    nextPageToken?: string;
}
