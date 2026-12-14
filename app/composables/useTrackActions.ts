import type { DropdownMenuItem } from "@nuxt/ui";
import type { MusicPlaylist, MusicTrack } from "#shared/types/music";
import type { PlayerError } from "~/types/player";
import { fetchLink } from "~/utils/music/openLink";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

/**
 * Where a track row sits, which decides the extra things it can do: a
 * queue row can leave the queue, a saved playlist's row can move.
 */
export interface TrackContext {
    queueIndex?: number;
    playlistId?: string;
    playlistIndex?: number;
    playlistLength?: number;
    history?: boolean;
}

/** Artist pages that open as music here. Spotify withdrew its equivalent. */
const ARTIST_PROVIDERS = new Set(["youtube", "soundcloud"]);

/**
 * Everything a listener can do with a track or a set of tracks, with the
 * confirmation for each. Shared by every list, so a track behaves the same
 * wherever it is found.
 */
export function useTrackActions() {
    const player = useMusicPlayer();
    const library = useLibrary();
    const prompt = usePlaylistPrompt();
    const browse = useBrowse();
    const toast = useToast();

    function plural(count: number, noun = "track"): string {
        return `${count} ${noun}${count === 1 ? "" : "s"}`;
    }

    function what(tracks: MusicTrack[]): string {
        return tracks.length === 1 ? `“${tracks[0]!.title}”` : plural(tracks.length);
    }

    function addToPlaylist(tracks: MusicTrack[], playlistId: string): void {
        const playlist = library.getPlaylist(playlistId);
        if (!playlist) return;

        const { added, skipped } = library.addToPlaylist(playlistId, tracks);
        if (library.storageError.value) {
            toast.add({ title: library.storageError.value, color: "error", icon: "i-lucide-circle-alert" });
            return;
        }

        toast.add({
            title: added
                ? `Added ${tracks.length === 1 ? what(tracks) : plural(added)} to ${playlist.title}`
                : `Already in ${playlist.title}`,
            description: added && skipped ? `${plural(skipped)} already there were skipped.` : undefined,
            icon: added ? "i-lucide-list-plus" : "i-lucide-check",
            actions: [{ label: "View", onClick: () => browse.showPlaylist(playlistId) }],
        });
    }

    async function addToNewPlaylist(tracks: MusicTrack[], suggestion = ""): Promise<void> {
        const name = await prompt.ask({
            title: "New playlist",
            label: "Name",
            placeholder: "My playlist",
            initial: suggestion,
            confirm: tracks.length ? "Create and add" : "Create",
        });
        if (!name) return;

        const playlist = library.createPlaylist(name, tracks);
        toast.add({
            title: tracks.length
                ? `Created ${playlist.title} with ${plural(playlist.tracks.length)}`
                : `Created ${playlist.title}`,
            icon: "i-lucide-list-music",
            actions: [{ label: "View", onClick: () => browse.showPlaylist(playlist.id) }],
        });
    }

    async function playNext(tracks: MusicTrack[]): Promise<void> {
        const hadQueue = Boolean(player.playlist.value);
        const count = await player.playNext(tracks);
        if (count && hadQueue) {
            toast.add({ title: `Playing ${what(tracks)} next`, icon: "i-lucide-list-start" });
        }
    }

    async function addToQueue(tracks: MusicTrack[]): Promise<void> {
        const hadQueue = Boolean(player.playlist.value);
        const count = await player.addToQueue(tracks);
        if (count) {
            toast.add({
                title: hadQueue ? `Added ${what(tracks)} to the queue` : `Queued ${what(tracks)}`,
                icon: "i-lucide-list-end",
            });
        }
    }

    function toggleLike(track: MusicTrack): void {
        const liked = library.toggleLike(track);
        toast.add({
            title: liked ? "Added to Liked songs" : "Removed from Liked songs",
            icon: liked ? "i-brand-heart-filled" : "i-lucide-heart-off",
            duration: 2200,
        });
    }

    function reportError(error: unknown): void {
        const failure = error as PlayerError;
        toast.add({
            title: failure?.message ?? "Something went wrong.",
            color: "error",
            icon: "i-lucide-circle-alert",
        });
    }

    /** Opens an artist's page in the player, as their popular tracks. */
    async function playArtist(track: MusicTrack): Promise<void> {
        if (!track.artistUrl) return;
        const ok = await player.loadPlaylistUrl(track.artistUrl, { autoplay: true });
        if (!ok && player.loadError.value) reportError(player.loadError.value);
    }

    /**
     * Saves what a link points at as a playlist of the listener's own,
     * without touching what is playing.
     */
    async function saveLink(url: string, fallbackTitle?: string): Promise<MusicPlaylist | null> {
        const pending = toast.add({
            title: "Reading the link…",
            icon: "i-lucide-loader-circle",
            duration: 0,
            close: false,
            ui: { icon: "animate-spin" },
        });

        try {
            const loaded = await fetchLink(url);
            const playable = loaded.tracks.filter((track) => track.playable);
            const playlist = library.createPlaylist(loaded.title || fallbackTitle || "Imported", playable);
            toast.remove(pending.id);
            toast.add({
                title: `Saved ${playlist.title}`,
                description: `${plural(playlist.tracks.length)} in your library.`,
                icon: "i-lucide-library",
                actions: [{ label: "View", onClick: () => browse.showPlaylist(playlist.id) }],
            });
            return loaded;
        } catch (error) {
            toast.remove(pending.id);
            reportError(error);
            return null;
        }
    }

    function playlistItems(tracks: MusicTrack[], suggestion?: string): DropdownMenuItem[] {
        const single = tracks.length === 1 ? tracks[0] : null;
        return [
            {
                label: "New playlist…",
                icon: "i-lucide-plus",
                onSelect: () => void addToNewPlaylist(tracks, suggestion),
            },
            ...library.playlists.value.map((playlist): DropdownMenuItem => {
                const contains = single
                    ? playlist.tracks.some((entry) => entry.id === single.id)
                    : false;
                return {
                    label: playlist.title,
                    icon: contains ? "i-lucide-check" : "i-lucide-list-music",
                    onSelect: () => addToPlaylist(tracks, playlist.id),
                };
            }),
        ];
    }

    function menuFor(track: MusicTrack, context: TrackContext = {}): DropdownMenuItem[][] {
        library.ensureLoaded();
        const provider = MUSIC_PROVIDERS[track.provider];
        const liked = library.isLiked(track);
        const isCurrent =
            context.queueIndex !== undefined && context.queueIndex === player.currentIndex.value;

        const groups: DropdownMenuItem[][] = [];

        if (track.playable && !isCurrent) {
            groups.push([
                { label: "Play next", icon: "i-lucide-list-start", onSelect: () => void playNext([track]) },
                { label: "Add to queue", icon: "i-lucide-list-end", onSelect: () => void addToQueue([track]) },
            ]);
        }

        groups.push([
            {
                label: "Add to playlist",
                icon: "i-lucide-list-plus",
                children: playlistItems([track]),
            },
            {
                label: liked ? "Remove from Liked songs" : "Add to Liked songs",
                icon: liked ? "i-lucide-heart-off" : "i-lucide-heart",
                onSelect: () => toggleLike(track),
            },
        ]);

        const contextual: DropdownMenuItem[] = [];
        if (context.playlistId !== undefined && context.playlistIndex !== undefined) {
            const id = context.playlistId;
            const at = context.playlistIndex;
            contextual.push(
                {
                    label: "Move up",
                    icon: "i-lucide-arrow-up",
                    disabled: at === 0,
                    onSelect: () => library.moveInPlaylist(id, at, at - 1),
                },
                {
                    label: "Move down",
                    icon: "i-lucide-arrow-down",
                    disabled: at >= (context.playlistLength ?? 0) - 1,
                    onSelect: () => library.moveInPlaylist(id, at, at + 1),
                },
                {
                    label: "Remove from this playlist",
                    icon: "i-lucide-trash-2",
                    color: "error",
                    onSelect: () => removeFromPlaylist(id, at, track),
                },
            );
        }
        if (context.queueIndex !== undefined && !isCurrent) {
            const at = context.queueIndex;
            contextual.push({
                label: "Remove from queue",
                icon: "i-lucide-list-x",
                onSelect: () => player.removeFromQueue(at),
            });
        }
        if (context.history) {
            contextual.push({
                label: "Remove from history",
                icon: "i-lucide-history",
                onSelect: () => library.forgetPlay(track.id),
            });
        }
        if (contextual.length) groups.push(contextual);

        const elsewhere: DropdownMenuItem[] = [];
        if (track.artistUrl && ARTIST_PROVIDERS.has(track.provider)) {
            elsewhere.push({
                label: `Play ${track.artist}`,
                icon: "i-lucide-mic-vocal",
                onSelect: () => void playArtist(track),
            });
        }
        if (track.externalUrl) {
            elsewhere.push({
                label: `Open on ${provider.label}`,
                icon: "i-lucide-external-link",
                to: track.externalUrl,
                target: "_blank",
                rel: "noopener noreferrer",
            });
        }
        if (elsewhere.length) groups.push(elsewhere);

        return groups;
    }

    function removeFromPlaylist(id: string, index: number, track: MusicTrack): void {
        const playlist = library.getPlaylist(id);
        library.removeFromPlaylist(id, index);
        toast.add({
            title: `Removed from ${playlist?.title ?? "the playlist"}`,
            icon: "i-lucide-trash-2",
            actions: [
                {
                    label: "Undo",
                    onClick: () => {
                        // Put it back exactly where it was.
                        library.addToPlaylist(id, [track]);
                        const length = library.getPlaylist(id)?.tracks.length ?? 0;
                        library.moveInPlaylist(id, length - 1, index);
                    },
                },
            ],
        });
    }

    return {
        menuFor,
        playlistItems,
        addToPlaylist,
        addToNewPlaylist,
        playNext,
        addToQueue,
        toggleLike,
        playArtist,
        saveLink,
        reportError,
    };
}
