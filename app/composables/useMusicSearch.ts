import type { MusicCollection, MusicSearchType, MusicTrack } from "#shared/types/music";
import type { PlayerError } from "~/types/player";
import { searchYouTube } from "~/utils/music/youtube";

/*
 * Search state, kept for the whole visit.
 *
 * Each search spends a hundredth of the app's daily YouTube allowance, so
 * nothing here searches as you type, and every answer is kept: switching
 * between Songs and Artists, or coming back to a search, costs nothing.
 */

interface SearchEntry {
    tracks: MusicTrack[];
    collections: MusicCollection[];
    nextPageToken?: string;
    error: PlayerError | null;
    loading: boolean;
    loadingMore: boolean;
}

function keyFor(type: MusicSearchType, query: string): string {
    return `${type}|${query.toLowerCase()}`;
}

export function useMusicSearch() {
    /** The query that was last submitted — not whatever is being typed. */
    const query = useState<string>("search:query", () => "");
    const type = useState<MusicSearchType>("search:type", () => "track");
    const entries = useState<Record<string, SearchEntry>>("search:entries", () => ({}));

    const library = useLibrary();

    const current = computed<SearchEntry | null>(() =>
        query.value ? (entries.value[keyFor(type.value, query.value)] ?? null) : null,
    );

    function patch(key: string, change: Partial<SearchEntry>): void {
        const previous = entries.value[key] ?? {
            tracks: [],
            collections: [],
            error: null,
            loading: false,
            loadingMore: false,
        };
        entries.value = { ...entries.value, [key]: { ...previous, ...change } };
    }

    async function fetchPage(nextType: MusicSearchType, text: string, more: boolean): Promise<void> {
        const key = keyFor(nextType, text);
        const existing = entries.value[key];
        if (more && !existing?.nextPageToken) return;
        if (existing?.loading || existing?.loadingMore) return;

        patch(key, more ? { loadingMore: true, error: null } : { loading: true, error: null });

        try {
            const page = await searchYouTube(text, nextType, more ? existing?.nextPageToken : undefined);
            const before = more ? entries.value[key] : undefined;

            // Pages can overlap; a result must not appear twice.
            const seenTracks = new Set(before?.tracks.map((track) => track.id));
            const seenCollections = new Set(before?.collections.map((item) => item.id));

            patch(key, {
                tracks: [
                    ...(before?.tracks ?? []),
                    ...page.tracks.filter((track) => !seenTracks.has(track.id)),
                ],
                collections: [
                    ...(before?.collections ?? []),
                    ...page.collections.filter((item) => !seenCollections.has(item.id)),
                ],
                nextPageToken: page.nextPageToken,
                loading: false,
                loadingMore: false,
            });
        } catch (error) {
            patch(key, {
                error: error as PlayerError,
                loading: false,
                loadingMore: false,
            });
        }
    }

    /** Runs a search, or shows the kept answer when there is one. */
    async function run(text: string, nextType: MusicSearchType = type.value): Promise<void> {
        const value = text.replace(/\s+/g, " ").trim();
        if (!value) return;

        query.value = value;
        type.value = nextType;
        library.rememberSearch(value);

        const entry = entries.value[keyFor(nextType, value)];
        if (entry && !entry.error) return;
        await fetchPage(nextType, value, false);
    }

    async function setType(nextType: MusicSearchType): Promise<void> {
        type.value = nextType;
        if (query.value) await run(query.value, nextType);
    }

    async function loadMore(): Promise<void> {
        if (query.value) await fetchPage(type.value, query.value, true);
    }

    async function retry(): Promise<void> {
        if (query.value) await fetchPage(type.value, query.value, false);
    }

    function reset(): void {
        query.value = "";
    }

    return { query, type, current, run, setType, loadMore, retry, reset };
}
