<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { LibraryPlaylist, RecentSource } from "~/composables/useLibrary";
import { formatTotalDuration, formatTrackCount } from "~/utils/format";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

const library = useLibrary();
const browse = useBrowse();
const player = useMusicPlayer();
const actions = useTrackActions();
const prompt = usePlaylistPrompt();
const toast = useToast();

const fileInput = useTemplateRef<HTMLInputElement>("fileInput");
const openingUrl = ref<string | null>(null);

onMounted(() => library.ensureLoaded());

/** Most recently changed first: what is being built is what is wanted. */
const playlists = computed(() =>
    [...library.playlists.value].sort((a, b) => b.updatedAt - a.updatedAt),
);

function totalMs(playlist: LibraryPlaylist): number {
    return playlist.tracks.reduce((sum, track) => sum + (track.durationMs ?? 0), 0);
}

function describe(playlist: LibraryPlaylist): string {
    return [formatTrackCount(playlist.tracks.length), formatTotalDuration(totalMs(playlist))]
        .filter(Boolean)
        .join(" · ");
}

const KIND_LABEL: Record<RecentSource["kind"], string> = {
    playlist: "Playlist",
    album: "Album",
    track: "Track",
    artist: "Artist",
};

function describeSource(source: RecentSource): string {
    return [KIND_LABEL[source.kind], MUSIC_PROVIDERS[source.provider].label, source.owner]
        .filter(Boolean)
        .join(" · ");
}

function play(playlist: LibraryPlaylist, shuffle?: boolean): void {
    if (!playlist.tracks.length) {
        browse.showPlaylist(playlist.id);
        return;
    }
    void player.playTracks(
        playlist.tracks,
        { title: playlist.title, origin: { type: "library", playlistId: playlist.id } },
        { shuffle },
    );
}

function playLiked(shuffle?: boolean): void {
    void player.playTracks(
        library.liked.value,
        { title: "Liked songs", origin: { type: "liked" } },
        { shuffle },
    );
}

async function rename(playlist: LibraryPlaylist): Promise<void> {
    const name = await prompt.ask({
        title: "Rename playlist",
        label: "Name",
        initial: playlist.title,
        confirm: "Rename",
    });
    if (name) library.renamePlaylist(playlist.id, name);
}

function remove(playlist: LibraryPlaylist): void {
    const removed = library.deletePlaylist(playlist.id);
    if (!removed) return;
    toast.add({
        title: `Deleted ${playlist.title}`,
        icon: "i-lucide-trash-2",
        actions: [
            {
                label: "Undo",
                onClick: () => library.restorePlaylist(removed.playlist, removed.index),
            },
        ],
    });
}

function playlistMenu(playlist: LibraryPlaylist): DropdownMenuItem[][] {
    return [
        [
            { label: "Play", icon: "i-lucide-play", disabled: !playlist.tracks.length, onSelect: () => play(playlist, false) },
            { label: "Shuffle", icon: "i-lucide-shuffle", disabled: !playlist.tracks.length, onSelect: () => play(playlist, true) },
        ],
        [
            { label: "Rename", icon: "i-lucide-pencil", onSelect: () => void rename(playlist) },
            { label: "Delete", icon: "i-lucide-trash-2", color: "error", onSelect: () => remove(playlist) },
        ],
    ];
}

async function reopen(source: RecentSource): Promise<void> {
    openingUrl.value = source.url;
    const ok = await player.loadPlaylistUrl(source.url, { autoplay: true });
    openingUrl.value = null;
    if (!ok && player.loadError.value) {
        actions.reportError(player.loadError.value);
        player.loadError.value = null;
    }
}

function sourceMenu(source: RecentSource): DropdownMenuItem[][] {
    return [
        [
            { label: "Play", icon: "i-lucide-play", onSelect: () => void reopen(source) },
            {
                label: "Save to library",
                icon: "i-lucide-library",
                onSelect: () => void actions.saveLink(source.url, source.title),
            },
        ],
        [
            {
                label: `Open on ${MUSIC_PROVIDERS[source.provider].label}`,
                icon: "i-lucide-external-link",
                to: source.url,
                target: "_blank",
                rel: "noopener noreferrer",
            },
            { label: "Remove from this list", icon: "i-lucide-x", onSelect: () => library.forgetSource(source.url) },
        ],
    ];
}

async function importLink(): Promise<void> {
    const url = await prompt.ask({
        title: "Save a link to your library",
        description: "A playlist, album, track or artist from YouTube, SoundCloud or Spotify. It's saved as a playlist you can edit.",
        label: "Link",
        placeholder: "https://…",
        confirm: "Save",
        kind: "url",
    });
    if (url) await actions.saveLink(url);
}

/* ------------------------------------------------------------------ */
/* Backup                                                              */
/* ------------------------------------------------------------------ */

function exportBackup(): void {
    const blob = new Blob([library.exportLibrary()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ambient-library-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
}

async function importBackup(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (fileInput.value) fileInput.value.value = "";
    if (!file) return;

    try {
        const result = library.importLibrary(await file.text());
        toast.add({
            title:
                result.playlists || result.liked
                    ? `Restored ${result.playlists} playlist${result.playlists === 1 ? "" : "s"} and ${result.liked} liked song${result.liked === 1 ? "" : "s"}`
                    : "Nothing new in that backup",
            icon: "i-lucide-archive-restore",
        });
    } catch {
        toast.add({ title: "That file couldn't be read.", color: "error", icon: "i-lucide-circle-alert" });
    }
}
</script>

<template>
    <MusicBrowsePlaylistDetail v-if="browse.libraryView.value.type !== 'list'" />

    <div v-else class="scroll-quiet min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <div class="flex gap-2 px-2 pt-1 pb-3">
            <UButton
                size="sm"
                color="neutral"
                variant="subtle"
                icon="i-lucide-plus"
                class="rounded-full"
                @click="actions.addToNewPlaylist([])"
            >
                New playlist
            </UButton>
            <UButton
                size="sm"
                color="neutral"
                variant="subtle"
                icon="i-lucide-link-2"
                class="rounded-full"
                @click="importLink"
            >
                Save a link
            </UButton>
        </div>

        <p
            v-if="library.storageError.value"
            role="alert"
            class="mx-2 mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-[12.5px] text-red-200/90"
        >
            {{ library.storageError.value }}
        </p>

        <ul class="space-y-px">
            <!-- Liked songs always leads; it fills itself. -->
            <li class="group relative grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/[0.045]">
                <button
                    type="button"
                    class="absolute inset-0 z-0 rounded-lg"
                    aria-label="Open Liked songs"
                    @click="browse.showPlaylist('liked')"
                />
                <MusicBrowseCover class="pointer-events-none relative z-10" :tracks="[]" liked />
                <div class="pointer-events-none relative z-10 min-w-0">
                    <p class="truncate text-[13.5px] font-medium text-white/90">Liked songs</p>
                    <p class="mt-0.5 truncate text-[12px] text-white/45">
                        {{ library.liked.value.length ? formatTrackCount(library.liked.value.length) : "Tap the heart on any song" }}
                    </p>
                </div>
                <UiIconButton
                    v-if="library.liked.value.length"
                    class="relative z-10"
                    icon="i-lucide-play"
                    label="Play Liked songs"
                    size="sm"
                    @click="playLiked()"
                />
            </li>

            <li
                v-for="playlist in playlists"
                :key="playlist.id"
                class="group relative grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/[0.045]"
            >
                <button
                    type="button"
                    class="absolute inset-0 z-0 rounded-lg"
                    :aria-label="`Open ${playlist.title}`"
                    @click="browse.showPlaylist(playlist.id)"
                />
                <MusicBrowseCover class="pointer-events-none relative z-10" :tracks="playlist.tracks" />
                <div class="pointer-events-none relative z-10 min-w-0">
                    <p class="truncate text-[13.5px] font-medium text-white/90">{{ playlist.title }}</p>
                    <p class="mt-0.5 truncate text-[12px] text-white/45">
                        {{ playlist.tracks.length ? describe(playlist) : "Empty" }}
                    </p>
                </div>
                <UDropdownMenu
                    :items="playlistMenu(playlist)"
                    :content="{ align: 'end', sideOffset: 6, collisionPadding: 12 }"
                    :ui="{ content: 'min-w-44' }"
                >
                    <button
                        type="button"
                        class="relative z-10 inline-flex size-8 items-center justify-center rounded-lg text-white/50 hover:bg-white/8 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"
                        :aria-label="`More options for ${playlist.title}`"
                    >
                        <UIcon name="i-lucide-ellipsis" class="size-4" />
                    </button>
                </UDropdownMenu>
            </li>
        </ul>

        <p
            v-if="!playlists.length"
            class="px-4 pt-4 text-center text-[12.5px] leading-relaxed text-balance text-white/40"
        >
            Your playlists live here. Make one, or use “Add to playlist” on any song.
        </p>

        <section v-if="library.sources.value.length" class="mt-6" aria-label="Recently opened">
            <p class="px-4 pb-1.5 text-[11px] font-medium tracking-[0.16em] text-white/35 uppercase">
                Recently opened
            </p>
            <ul class="space-y-px">
                <li
                    v-for="source in library.sources.value"
                    :key="source.url"
                    class="group relative grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/[0.045]"
                >
                    <button
                        type="button"
                        class="absolute inset-0 z-0 rounded-lg"
                        :aria-label="`Play ${source.title}`"
                        :disabled="openingUrl === source.url"
                        @click="reopen(source)"
                    />
                    <div
                        class="pointer-events-none relative z-10 aspect-square w-full overflow-hidden bg-white/[0.06]"
                        :class="source.kind === 'artist' ? 'rounded-full' : 'rounded-md'"
                    >
                        <img
                            v-if="source.artworkUrl"
                            :src="source.artworkUrl"
                            alt=""
                            class="size-full object-cover"
                            loading="lazy"
                            decoding="async"
                        />
                        <div
                            v-if="openingUrl === source.url"
                            class="absolute inset-0 flex items-center justify-center bg-black/50"
                        >
                            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin text-white" />
                        </div>
                    </div>
                    <div class="pointer-events-none relative z-10 min-w-0">
                        <p class="truncate text-[13.5px] font-medium text-white/90">{{ source.title }}</p>
                        <p class="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-white/45">
                            <UIcon
                                :name="MUSIC_PROVIDERS[source.provider].icon"
                                class="size-3 shrink-0"
                                :class="MUSIC_PROVIDERS[source.provider].badgeClass"
                            />
                            <span class="truncate">{{ describeSource(source) }}</span>
                        </p>
                    </div>
                    <UDropdownMenu
                        :items="sourceMenu(source)"
                        :content="{ align: 'end', sideOffset: 6, collisionPadding: 12 }"
                        :ui="{ content: 'min-w-52' }"
                    >
                        <button
                            type="button"
                            class="relative z-10 inline-flex size-8 items-center justify-center rounded-lg text-white/50 hover:bg-white/8 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"
                            :aria-label="`More options for ${source.title}`"
                        >
                            <UIcon name="i-lucide-ellipsis" class="size-4" />
                        </button>
                    </UDropdownMenu>
                </li>
            </ul>
        </section>

        <footer class="mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 text-[12px] text-white/35">
            <span>Saved in this browser only.</span>
            <button type="button" class="underline-offset-2 hover:text-white hover:underline" @click="exportBackup">
                Back up
            </button>
            <button type="button" class="underline-offset-2 hover:text-white hover:underline" @click="fileInput?.click()">
                Restore
            </button>
            <input
                ref="fileInput"
                type="file"
                accept="application/json,.json"
                class="hidden"
                @change="importBackup"
            />
        </footer>
    </div>
</template>
