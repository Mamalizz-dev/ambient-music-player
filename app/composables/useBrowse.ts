/**
 * The browse panel: search, the library and history, beside the player.
 *
 * It is a panel rather than a page so the music, the scene and the
 * transport all stay where they are while the listener looks for the next
 * thing to play.
 */
export type BrowseTab = "search" | "library" | "history";

/** The playlist shown in the library tab; `liked` is the liked songs. */
export type LibraryView = { type: "list" } | { type: "playlist"; id: string } | { type: "liked" };

export function useBrowse() {
    const isOpen = useState<boolean>("browse:open", () => false);
    const tab = useState<BrowseTab>("browse:tab", () => "search");
    const libraryView = useState<LibraryView>("browse:library-view", () => ({ type: "list" }));
    /** Bumped to ask the search box to take focus. */
    const focusTick = useState<number>("browse:focus", () => 0);
    /** A search asked for from outside the panel — the source field. */
    const requestedQuery = useState<{ query: string; tick: number } | null>(
        "browse:requested-query",
        () => null,
    );

    const view = usePlayerView();

    function open(next?: BrowseTab): void {
        // Zen hides everything; asking for the panel is asking to come back.
        if (view.isZen.value) view.toggleZen();
        if (next) tab.value = next;
        isOpen.value = true;
        if (tab.value === "search") focusTick.value++;
    }

    function close(): void {
        isOpen.value = false;
    }

    function toggle(next: BrowseTab): void {
        if (isOpen.value && tab.value === next) close();
        else open(next);
    }

    function search(query: string): void {
        requestedQuery.value = { query, tick: (requestedQuery.value?.tick ?? 0) + 1 };
        open("search");
    }

    function showPlaylist(id: string): void {
        libraryView.value = id === "liked" ? { type: "liked" } : { type: "playlist", id };
        open("library");
    }

    return {
        isOpen,
        tab,
        libraryView,
        focusTick,
        requestedQuery,
        open,
        close,
        toggle,
        search,
        showPlaylist,
    };
}
