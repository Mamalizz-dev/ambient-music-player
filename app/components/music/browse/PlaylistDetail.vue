<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { MusicTrack } from "#shared/types/music";
import { formatTotalDuration, formatTrackCount } from "~/utils/format";

/** One saved playlist, or the liked songs: play, reorder, rename, prune. */
const library = useLibrary();
const browse = useBrowse();
const player = useMusicPlayer();
const actions = useTrackActions();
const prompt = usePlaylistPrompt();
const toast = useToast();

const view = computed(() => browse.libraryView.value);
const isLiked = computed(() => view.value.type === "liked");

const playlist = computed(() =>
    view.value.type === "playlist" ? library.getPlaylist(view.value.id) : undefined,
);

const title = computed(() => (isLiked.value ? "Liked songs" : (playlist.value?.title ?? "")));
const tracks = computed<MusicTrack[]>(() =>
    isLiked.value ? library.liked.value : (playlist.value?.tracks ?? []),
);

const meta = computed(() =>
    [
        formatTrackCount(tracks.value.length),
        formatTotalDuration(tracks.value.reduce((sum, track) => sum + (track.durationMs ?? 0), 0)),
    ]
        .filter(Boolean)
        .join(" · "),
);

// Deleted in another tab, or from the menu: there is nothing left to show.
watch(
    () => view.value.type === "playlist" && !playlist.value && library.isLoaded.value,
    (gone) => {
        if (gone) back();
    },
    { immediate: true },
);

function back(): void {
    browse.libraryView.value = { type: "list" };
}

function play(startIndex?: number, shuffle?: boolean): void {
    const list = tracks.value;
    if (!list.length) return;
    void player.playTracks(
        list,
        isLiked.value
            ? { title: "Liked songs", origin: { type: "liked" } }
            : {
                  title: title.value,
                  origin: { type: "library", playlistId: playlist.value!.id },
              },
        { startIndex, shuffle },
    );
}

async function rename(): Promise<void> {
    const current = playlist.value;
    if (!current) return;
    const name = await prompt.ask({
        title: "Rename playlist",
        label: "Name",
        initial: current.title,
        confirm: "Rename",
    });
    if (name) library.renamePlaylist(current.id, name);
}

function remove(): void {
    const current = playlist.value;
    if (!current) return;
    const removed = library.deletePlaylist(current.id);
    back();
    if (!removed) return;
    toast.add({
        title: `Deleted ${current.title}`,
        icon: "i-lucide-trash-2",
        actions: [
            {
                label: "Undo",
                onClick: () => library.restorePlaylist(removed.playlist, removed.index),
            },
        ],
    });
}

const menu = computed<DropdownMenuItem[][]>(() => {
    const queue = player.tracks.value;
    const current = playlist.value;
    const groups: DropdownMenuItem[][] = [];

    if (current && queue.length) {
        groups.push([
            {
                label: "Add everything in the queue",
                icon: "i-lucide-list-plus",
                onSelect: () => actions.addToPlaylist(queue, current.id),
            },
        ]);
    }
    if (tracks.value.length) {
        groups.push([
            {
                label: "Add all to queue",
                icon: "i-lucide-list-end",
                onSelect: () => void actions.addToQueue(tracks.value),
            },
        ]);
    }
    if (current) {
        groups.push([
            { label: "Rename", icon: "i-lucide-pencil", onSelect: () => void rename() },
            { label: "Delete playlist", icon: "i-lucide-trash-2", color: "error", onSelect: remove },
        ]);
    }
    return groups;
});

/* ------------------------------------------------------------------ */
/* Drag to reorder                                                     */
/* ------------------------------------------------------------------ */

const dragFrom = ref<number | null>(null);
/** Insert before this index; `tracks.length` means at the end. */
const dropAt = ref<number | null>(null);

function onDragStart(event: DragEvent, index: number): void {
    dragFrom.value = index;
    event.dataTransfer?.setData("text/plain", String(index));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    // The whole row as the drag image, not just the grip.
    const row = (event.target as HTMLElement).closest("li");
    if (row && event.dataTransfer) event.dataTransfer.setDragImage(row, 24, 24);
}

function onDragOver(event: DragEvent, index: number): void {
    if (dragFrom.value === null) return;
    event.preventDefault();
    const row = event.currentTarget as HTMLElement;
    const rect = row.getBoundingClientRect();
    dropAt.value = event.clientY > rect.top + rect.height / 2 ? index + 1 : index;
}

function onDrop(event: DragEvent): void {
    event.preventDefault();
    const from = dragFrom.value;
    const at = dropAt.value;
    endDrag();
    const current = playlist.value;
    if (from === null || at === null || !current) return;

    const to = from < at ? at - 1 : at;
    if (to !== from) library.moveInPlaylist(current.id, from, to);
}

function endDrag(): void {
    dragFrom.value = null;
    dropAt.value = null;
}
</script>

<template>
    <div class="scroll-quiet min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <header class="px-2 pt-1 pb-4">
            <button
                type="button"
                class="-ml-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[12.5px] text-white/50 transition-colors hover:text-white"
                @click="back"
            >
                <UIcon name="i-lucide-chevron-left" class="size-4" />
                Library
            </button>

            <div class="mt-3 flex items-center gap-4">
                <div class="w-20 shrink-0">
                    <MusicBrowseCover :tracks="tracks" :liked="isLiked" />
                </div>
                <div class="min-w-0">
                    <h3 class="truncate text-lg font-semibold tracking-tight text-white">{{ title }}</h3>
                    <p class="mt-0.5 truncate text-[12.5px] text-white/45">{{ meta }}</p>
                </div>
            </div>

            <div class="mt-4 flex items-center gap-2">
                <UButton
                    size="sm"
                    color="neutral"
                    variant="solid"
                    icon="i-lucide-play"
                    class="rounded-full bg-white px-3.5 text-black hover:bg-white/90"
                    :disabled="!tracks.length"
                    @click="play(undefined, false)"
                >
                    Play
                </UButton>
                <UButton
                    size="sm"
                    color="neutral"
                    variant="subtle"
                    icon="i-lucide-shuffle"
                    class="rounded-full"
                    :disabled="!tracks.length"
                    @click="play(undefined, true)"
                >
                    Shuffle
                </UButton>
                <UDropdownMenu
                    v-if="menu.length"
                    :items="menu"
                    :content="{ align: 'start', sideOffset: 6, collisionPadding: 12 }"
                    :ui="{ content: 'min-w-56' }"
                >
                    <UButton
                        size="sm"
                        color="neutral"
                        variant="ghost"
                        icon="i-lucide-ellipsis"
                        :aria-label="`More options for ${title}`"
                    />
                </UDropdownMenu>
            </div>
        </header>

        <p
            v-if="!tracks.length"
            class="px-6 pt-4 text-center text-[12.5px] leading-relaxed text-balance text-white/45"
        >
            {{
                isLiked
                    ? "Songs you like appear here. Tap the heart on anything that's playing."
                    : "Nothing here yet. Search for a song and choose “Add to playlist”, or add tracks from the queue."
            }}
        </p>

        <ul v-else class="space-y-px" @dragend="endDrag">
            <MusicBrowseTrackItem
                v-for="(track, index) in tracks"
                :key="track.id"
                :track="track"
                show-provider
                :context="
                    playlist
                        ? { playlistId: playlist.id, playlistIndex: index, playlistLength: tracks.length }
                        : {}
                "
                :class="[
                    dragFrom === index && 'opacity-40',
                    dropAt === index && 'shadow-[inset_0_2px_0_0_rgb(var(--ambient-accent))]',
                    dropAt === index + 1 && index === tracks.length - 1 && 'shadow-[inset_0_-2px_0_0_rgb(var(--ambient-accent))]',
                ]"
                @play="play(index)"
                @dragover="onDragOver($event, index)"
                @drop="onDrop"
            >
                <template v-if="playlist" #leading>
                    <span
                        draggable="true"
                        class="hidden cursor-grab touch-none items-center text-white/25 hover:text-white/60 active:cursor-grabbing md:flex"
                        :aria-hidden="true"
                        title="Drag to reorder"
                        @dragstart="onDragStart($event, index)"
                    >
                        <UIcon name="i-lucide-grip-vertical" class="size-4" />
                    </span>
                </template>
            </MusicBrowseTrackItem>
        </ul>
    </div>
</template>
