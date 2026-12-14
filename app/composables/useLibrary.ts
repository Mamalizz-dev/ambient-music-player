import type {
    MusicProviderId,
    MusicResourceKind,
    MusicTrack,
} from "#shared/types/music";

/*
 * The listener's own music: playlists they made, songs they liked, what
 * they played, searched for and opened.
 *
 * Everything lives in this browser's localStorage — there are no accounts —
 * so it is read once on the client after hydration (never during SSR, which
 * would render a different page than the client) and written back on every
 * change. A change in another tab arrives through the `storage` event, so
 * two open tabs never overwrite each other with stale copies.
 *
 * Tracks are stored as copies. The player marks a track unplayable in place
 * when it fails, and that must not leak into a saved playlist.
 */

const LIBRARY_KEY = "ambient:library";
const ACTIVITY_KEY = "ambient:activity";

const MAX_PLAYLISTS = 200;
const MAX_PLAYLIST_TRACKS = 1000;
const MAX_LIKED = 2000;
const MAX_PLAYED = 200;
const MAX_SEARCHES = 20;
const MAX_SOURCES = 20;
const MAX_TITLE = 100;

const PROVIDERS = new Set<MusicProviderId>(["spotify", "soundcloud", "youtube"]);

/** What the player writes on a track that refused to play in this session. */
export const SESSION_FAILURE = "Unavailable here";

export interface LibraryPlaylist {
    id: string;
    title: string;
    tracks: MusicTrack[];
    createdAt: number;
    updatedAt: number;
}

export interface PlayedEntry {
    track: MusicTrack;
    playedAt: number;
    plays: number;
}

/** A link that was opened, so it can be opened again without pasting it. */
export interface RecentSource {
    url: string;
    provider: MusicProviderId;
    kind: MusicResourceKind;
    title: string;
    owner?: string;
    artworkUrl?: string;
    trackCount: number;
    openedAt: number;
}

interface LibraryData {
    version: 1;
    playlists: LibraryPlaylist[];
    liked: MusicTrack[];
}

interface ActivityData {
    version: 1;
    played: PlayedEntry[];
    searches: string[];
    sources: RecentSource[];
}

/* ------------------------------------------------------------------ */
/* Validation — storage is user-editable and may predate this code     */
/* ------------------------------------------------------------------ */

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);

/** A clean copy, or null for anything that could not be played back. */
export function snapshotTrack(value: unknown): MusicTrack | null {
    const track = value as Partial<MusicTrack> | null;
    if (!track || typeof track !== "object") return null;
    if (!isString(track.id) || !isString(track.providerTrackId)) return null;
    if (!track.provider || !PROVIDERS.has(track.provider)) return null;
    if (!isString(track.title) || !isString(track.externalUrl)) return null;

    // The provider's own verdict — embedding disabled, not streamable —
    // holds. A refusal the player ran into mid-session (a stalled stream)
    // may not happen next time, so that one is not kept.
    const sessionFailure = track.unavailableReason === SESSION_FAILURE;
    const blocked = track.playable === false && !sessionFailure;

    return {
        id: track.id,
        providerTrackId: track.providerTrackId,
        provider: track.provider,
        title: track.title,
        artist: isString(track.artist) ? track.artist : "Unknown artist",
        album: isString(track.album) ? track.album : undefined,
        artworkUrl: isString(track.artworkUrl) ? track.artworkUrl : undefined,
        durationMs: isNumber(track.durationMs) ? track.durationMs : undefined,
        waveformUrl: isString(track.waveformUrl) ? track.waveformUrl : undefined,
        externalUrl: track.externalUrl,
        artistUrl: isString(track.artistUrl) ? track.artistUrl : undefined,
        playable: !blocked,
        unavailableReason:
            blocked && isString(track.unavailableReason) ? track.unavailableReason : undefined,
    };
}

function snapshotTracks(values: unknown, limit: number): MusicTrack[] {
    if (!Array.isArray(values)) return [];
    const tracks: MusicTrack[] = [];
    for (const value of values) {
        const track = snapshotTrack(value);
        if (track) tracks.push(track);
        if (tracks.length >= limit) break;
    }
    return tracks;
}

function cleanTitle(value: unknown, fallback: string): string {
    const title = isString(value) ? value.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE) : "";
    return title || fallback;
}

function readLibrary(raw: string | null): LibraryData {
    const empty: LibraryData = { version: 1, playlists: [], liked: [] };
    if (!raw) return empty;

    try {
        const data = JSON.parse(raw) as Partial<LibraryData>;
        const playlists = Array.isArray(data.playlists)
            ? data.playlists.flatMap((entry): LibraryPlaylist[] => {
                  const value = entry as Partial<LibraryPlaylist>;
                  if (!value || !isString(value.id)) return [];
                  return [
                      {
                          id: value.id,
                          title: cleanTitle(value.title, "Untitled playlist"),
                          tracks: snapshotTracks(value.tracks, MAX_PLAYLIST_TRACKS),
                          createdAt: isNumber(value.createdAt) ? value.createdAt : Date.now(),
                          updatedAt: isNumber(value.updatedAt) ? value.updatedAt : Date.now(),
                      },
                  ];
              })
            : [];

        return {
            version: 1,
            playlists: playlists.slice(0, MAX_PLAYLISTS),
            liked: snapshotTracks(data.liked, MAX_LIKED),
        };
    } catch {
        return empty;
    }
}

function readActivity(raw: string | null): ActivityData {
    const empty: ActivityData = { version: 1, played: [], searches: [], sources: [] };
    if (!raw) return empty;

    try {
        const data = JSON.parse(raw) as Partial<ActivityData>;

        const played = Array.isArray(data.played)
            ? data.played.flatMap((entry): PlayedEntry[] => {
                  const track = snapshotTrack(entry?.track);
                  if (!track) return [];
                  return [
                      {
                          track,
                          playedAt: isNumber(entry.playedAt) ? entry.playedAt : Date.now(),
                          plays: isNumber(entry.plays) ? Math.max(1, entry.plays) : 1,
                      },
                  ];
              })
            : [];

        const searches = Array.isArray(data.searches)
            ? data.searches.filter(isString).map((query) => query.trim()).filter(Boolean)
            : [];

        const sources = Array.isArray(data.sources)
            ? data.sources.flatMap((entry): RecentSource[] => {
                  const value = entry as Partial<RecentSource>;
                  if (!value || !isString(value.url) || !value.provider) return [];
                  if (!PROVIDERS.has(value.provider)) return [];
                  return [
                      {
                          url: value.url,
                          provider: value.provider,
                          kind: value.kind ?? "playlist",
                          title: cleanTitle(value.title, "Untitled"),
                          owner: isString(value.owner) ? value.owner : undefined,
                          artworkUrl: isString(value.artworkUrl) ? value.artworkUrl : undefined,
                          trackCount: isNumber(value.trackCount) ? value.trackCount : 0,
                          openedAt: isNumber(value.openedAt) ? value.openedAt : Date.now(),
                      },
                  ];
              })
            : [];

        return {
            version: 1,
            played: played.slice(0, MAX_PLAYED),
            searches: searches.slice(0, MAX_SEARCHES),
            sources: sources.slice(0, MAX_SOURCES),
        };
    } catch {
        return empty;
    }
}

function newId(): string {
    try {
        return `pl_${crypto.randomUUID()}`;
    } catch {
        return `pl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    }
}

/* ------------------------------------------------------------------ */
/* Composable                                                          */
/* ------------------------------------------------------------------ */

let listening = false;

export function useLibrary() {
    const isLoaded = useState<boolean>("library:loaded", () => false);
    const playlists = useState<LibraryPlaylist[]>("library:playlists", () => []);
    const liked = useState<MusicTrack[]>("library:liked", () => []);
    const played = useState<PlayedEntry[]>("library:played", () => []);
    const searches = useState<string[]>("library:searches", () => []);
    const sources = useState<RecentSource[]>("library:sources", () => []);
    /** Set when the browser refused a write — storage full or disabled. */
    const storageError = useState<string | null>("library:storage-error", () => null);

    const likedIds = computed(() => new Set(liked.value.map((track) => track.id)));

    /* ---------------------------------------------------------------- */
    /* Storage                                                           */
    /* ---------------------------------------------------------------- */

    function applyLibrary(data: LibraryData): void {
        playlists.value = data.playlists;
        liked.value = data.liked;
    }

    function applyActivity(data: ActivityData): void {
        played.value = data.played;
        searches.value = data.searches;
        sources.value = data.sources;
    }

    function read(key: string): string | null {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    }

    function write(key: string, value: unknown): boolean {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            storageError.value = null;
            return true;
        } catch {
            storageError.value =
                "This browser refused to save your library — its storage may be full or disabled.";
            return false;
        }
    }

    function saveLibrary(): boolean {
        return write(LIBRARY_KEY, {
            version: 1,
            playlists: playlists.value,
            liked: liked.value,
        } satisfies LibraryData);
    }

    function saveActivity(): boolean {
        return write(ACTIVITY_KEY, {
            version: 1,
            played: played.value,
            searches: searches.value,
            sources: sources.value,
        } satisfies ActivityData);
    }

    /** Reads storage once, on the client, after hydration. */
    function ensureLoaded(): void {
        if (!import.meta.client || isLoaded.value) return;

        applyLibrary(readLibrary(read(LIBRARY_KEY)));
        applyActivity(readActivity(read(ACTIVITY_KEY)));
        isLoaded.value = true;

        if (!listening) {
            listening = true;
            window.addEventListener("storage", (event) => {
                if (event.key === LIBRARY_KEY) applyLibrary(readLibrary(event.newValue));
                if (event.key === ACTIVITY_KEY) applyActivity(readActivity(event.newValue));
            });
        }
    }

    /* ---------------------------------------------------------------- */
    /* Playlists                                                         */
    /* ---------------------------------------------------------------- */

    function getPlaylist(id: string): LibraryPlaylist | undefined {
        return playlists.value.find((playlist) => playlist.id === id);
    }

    function updatePlaylist(id: string, change: (playlist: LibraryPlaylist) => LibraryPlaylist): void {
        playlists.value = playlists.value.map((playlist) =>
            playlist.id === id ? { ...change(playlist), updatedAt: Date.now() } : playlist,
        );
        saveLibrary();
    }

    function createPlaylist(title: string, tracks: MusicTrack[] = []): LibraryPlaylist {
        ensureLoaded();
        const now = Date.now();
        const playlist: LibraryPlaylist = {
            id: newId(),
            title: cleanTitle(title, "New playlist"),
            tracks: snapshotTracks(dedupe(tracks), MAX_PLAYLIST_TRACKS),
            createdAt: now,
            updatedAt: now,
        };
        playlists.value = [playlist, ...playlists.value].slice(0, MAX_PLAYLISTS);
        saveLibrary();
        return playlist;
    }

    function renamePlaylist(id: string, title: string): void {
        updatePlaylist(id, (playlist) => ({
            ...playlist,
            title: cleanTitle(title, playlist.title),
        }));
    }

    /** Returns what was removed, so the caller can offer to undo it. */
    function deletePlaylist(id: string): { playlist: LibraryPlaylist; index: number } | null {
        const index = playlists.value.findIndex((playlist) => playlist.id === id);
        if (index === -1) return null;
        const playlist = playlists.value[index]!;
        playlists.value = playlists.value.filter((entry) => entry.id !== id);
        saveLibrary();
        return { playlist, index };
    }

    function restorePlaylist(playlist: LibraryPlaylist, index: number): void {
        if (getPlaylist(playlist.id)) return;
        const next = [...playlists.value];
        next.splice(Math.min(index, next.length), 0, playlist);
        playlists.value = next;
        saveLibrary();
    }

    function dedupe(tracks: MusicTrack[]): MusicTrack[] {
        const seen = new Set<string>();
        return tracks.filter((track) => {
            if (seen.has(track.id)) return false;
            seen.add(track.id);
            return true;
        });
    }

    /**
     * Adds what is not there yet. A playlist holding the same song twice is
     * almost always a mistake, so duplicates are skipped and counted.
     */
    function addToPlaylist(id: string, tracks: MusicTrack[]): { added: number; skipped: number } {
        const playlist = getPlaylist(id);
        if (!playlist) return { added: 0, skipped: tracks.length };

        const existing = new Set(playlist.tracks.map((track) => track.id));
        const fresh = snapshotTracks(
            dedupe(tracks).filter((track) => !existing.has(track.id)),
            Math.max(0, MAX_PLAYLIST_TRACKS - playlist.tracks.length),
        );

        if (fresh.length) {
            updatePlaylist(id, (current) => ({
                ...current,
                tracks: [...current.tracks, ...fresh],
            }));
        }
        return { added: fresh.length, skipped: tracks.length - fresh.length };
    }

    function removeFromPlaylist(id: string, index: number): void {
        updatePlaylist(id, (playlist) => ({
            ...playlist,
            tracks: playlist.tracks.filter((_, at) => at !== index),
        }));
    }

    function moveInPlaylist(id: string, from: number, to: number): void {
        updatePlaylist(id, (playlist) => {
            if (from === to || from < 0 || from >= playlist.tracks.length) return playlist;
            const tracks = [...playlist.tracks];
            const [moved] = tracks.splice(from, 1);
            tracks.splice(Math.max(0, Math.min(to, tracks.length)), 0, moved!);
            return { ...playlist, tracks };
        });
    }

    /* ---------------------------------------------------------------- */
    /* Liked songs                                                       */
    /* ---------------------------------------------------------------- */

    function isLiked(track: MusicTrack | null | undefined): boolean {
        return Boolean(track && likedIds.value.has(track.id));
    }

    /** Returns whether the track is liked afterwards. */
    function toggleLike(track: MusicTrack): boolean {
        ensureLoaded();
        if (likedIds.value.has(track.id)) {
            liked.value = liked.value.filter((entry) => entry.id !== track.id);
            saveLibrary();
            return false;
        }
        const copy = snapshotTrack(track);
        if (!copy) return false;
        liked.value = [copy, ...liked.value].slice(0, MAX_LIKED);
        saveLibrary();
        return true;
    }

    /* ---------------------------------------------------------------- */
    /* Activity                                                          */
    /* ---------------------------------------------------------------- */

    /** Most recent first, one entry per track, counting repeats. */
    function recordPlay(track: MusicTrack): void {
        ensureLoaded();
        const copy = snapshotTrack(track);
        if (!copy) return;

        const previous = played.value.find((entry) => entry.track.id === track.id);
        played.value = [
            { track: copy, playedAt: Date.now(), plays: (previous?.plays ?? 0) + 1 },
            ...played.value.filter((entry) => entry.track.id !== track.id),
        ].slice(0, MAX_PLAYED);
        saveActivity();
    }

    function forgetPlay(trackId: string): void {
        played.value = played.value.filter((entry) => entry.track.id !== trackId);
        saveActivity();
    }

    function clearPlayed(): void {
        played.value = [];
        saveActivity();
    }

    /** Puts back a history that was just cleared. */
    function restorePlayed(entries: PlayedEntry[]): void {
        played.value = entries.slice(0, MAX_PLAYED);
        saveActivity();
    }

    function rememberSearch(query: string): void {
        ensureLoaded();
        const value = query.replace(/\s+/g, " ").trim();
        if (!value) return;
        const key = value.toLowerCase();
        searches.value = [
            value,
            ...searches.value.filter((entry) => entry.toLowerCase() !== key),
        ].slice(0, MAX_SEARCHES);
        saveActivity();
    }

    function forgetSearch(query: string): void {
        const key = query.toLowerCase();
        searches.value = searches.value.filter((entry) => entry.toLowerCase() !== key);
        saveActivity();
    }

    function clearSearches(): void {
        searches.value = [];
        saveActivity();
    }

    function rememberSource(source: Omit<RecentSource, "openedAt">): void {
        ensureLoaded();
        sources.value = [
            { ...source, title: cleanTitle(source.title, "Untitled"), openedAt: Date.now() },
            ...sources.value.filter((entry) => entry.url !== source.url),
        ].slice(0, MAX_SOURCES);
        saveActivity();
    }

    function forgetSource(url: string): void {
        sources.value = sources.value.filter((entry) => entry.url !== url);
        saveActivity();
    }

    /* ---------------------------------------------------------------- */
    /* Backup                                                            */
    /* ---------------------------------------------------------------- */

    /** Everything worth keeping, as a file the listener can save. */
    function exportLibrary(): string {
        return JSON.stringify(
            {
                app: "ambient",
                exportedAt: new Date().toISOString(),
                version: 1,
                playlists: playlists.value,
                liked: liked.value,
            },
            null,
            2,
        );
    }

    /**
     * Merges a backup in. Playlists are added alongside what is here — a
     * restore must never silently replace work done since the backup.
     */
    function importLibrary(json: string): { playlists: number; liked: number } {
        ensureLoaded();
        const data = readLibrary(json);
        const known = new Set(playlists.value.map((playlist) => playlist.id));

        const incoming = data.playlists.map((playlist) =>
            known.has(playlist.id) ? { ...playlist, id: newId() } : playlist,
        );
        const likedBefore = liked.value.length;

        playlists.value = [...incoming, ...playlists.value].slice(0, MAX_PLAYLISTS);
        liked.value = dedupe([...liked.value, ...data.liked]).slice(0, MAX_LIKED);
        saveLibrary();

        return { playlists: incoming.length, liked: liked.value.length - likedBefore };
    }

    return {
        isLoaded,
        playlists,
        liked,
        played,
        searches,
        sources,
        storageError,
        ensureLoaded,

        getPlaylist,
        createPlaylist,
        renamePlaylist,
        deletePlaylist,
        restorePlaylist,
        addToPlaylist,
        removeFromPlaylist,
        moveInPlaylist,

        isLiked,
        toggleLike,

        recordPlay,
        forgetPlay,
        clearPlayed,
        restorePlayed,
        rememberSearch,
        forgetSearch,
        clearSearches,
        rememberSource,
        forgetSource,

        exportLibrary,
        importLibrary,
    };
}
