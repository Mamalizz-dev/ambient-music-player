<script setup lang="ts">
import gsap from "gsap";
import { formatTotalDuration, formatTrackCount } from "~/utils/format";

const player = useMusicPlayer();
const library = useLibrary();
const browse = useBrowse();
const toast = useToast();
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const list = useTemplateRef<HTMLElement>("list");
let context: gsap.Context | null = null;

const playlist = computed(() => player.playlist.value);

/** SoundCloud sets have no album field — do not leave a dead column. */
const showAlbum = computed(() =>
    Boolean(playlist.value?.tracks.some((track) => track.album)),
);

const gridClass = computed(() =>
    showAlbum.value
        ? "grid-cols-[2rem_2.5rem_minmax(0,1fr)_auto] md:grid-cols-[2rem_2.75rem_minmax(0,1fr)_minmax(0,0.65fr)_3.25rem]"
        : "grid-cols-[2rem_2.5rem_minmax(0,1fr)_auto] md:grid-cols-[2rem_2.75rem_minmax(0,1fr)_3.25rem]",
);

const meta = computed(() => {
    const value = playlist.value;
    if (!value) return "";

    return [
        value.owner,
        formatTrackCount(value.trackCount),
        formatTotalDuration(player.totalDurationMs.value),
    ]
        .filter(Boolean)
        .join(" · ");
});

/** What the queue is, in a word: it is not always a playlist any more. */
const eyebrow = computed(() => {
    const value = playlist.value;
    if (!value) return "Playlist";
    switch (value.origin?.type) {
        case "library":
            return "Your playlist";
        case "liked":
            return "Liked songs";
        case "history":
            return "History";
        case "search":
            return "Search";
        case "queue":
            return "Queue";
    }
    switch (value.kind) {
        case "album":
            return "Album";
        case "track":
            return "Track";
        case "artist":
            return "Artist";
        default:
            return player.isQueueEdited.value ? "Queue" : "Playlist";
    }
});

/** A saved playlist is edited where it lives; anything else can be saved. */
const savedPlaylistId = computed(() => {
    const origin = playlist.value?.origin;
    return origin?.type === "library" ? origin.playlistId : null;
});

function saveQueue(): void {
    const value = playlist.value;
    if (!value) return;
    const title =
        value.origin?.type === "search"
            ? value.origin.query
            : value.origin?.type === "history"
              ? "Recently played"
              : value.title;
    const saved = library.createPlaylist(title, value.tracks);
    toast.add({
        title: `Saved ${saved.title}`,
        description: `${formatTrackCount(saved.tracks.length)} in your library.`,
        icon: "i-lucide-library",
        actions: [{ label: "View", onClick: () => browse.showPlaylist(saved.id) }],
    });
}

function onRowActivate(index: number): void {
    if (index === player.currentIndex.value) {
        void player.togglePlay();
        return;
    }
    void player.selectTrack(index);
}

// A short stagger on load reads as "the list arrived", not as decoration.
watch(
    () => playlist.value?.id,
    async (id) => {
        if (!id || prefersReducedMotion.value) return;

        // The list only exists once the playlist has replaced the skeleton.
        await nextTick();
        if (!list.value) return;

        context?.revert();
        context = gsap.context(() => {
            const rows = gsap.utils.toArray<HTMLElement>("[data-row]").slice(0, 24);
            if (!rows.length) return;

            gsap.from(rows, {
                opacity: 0,
                y: 10,
                duration: 0.5,
                ease: "power2.out",
                stagger: 0.022,
                clearProps: "all",
            });
        }, list.value);
    },
);

onBeforeUnmount(() => {
    context?.revert();
    context = null;
});
</script>

<template>
    <section class="flex min-h-0 flex-col" aria-label="Playlist">
        <!-- Header -->
        <header class="flex items-start justify-between gap-4 pb-5">
            <div class="min-w-0">
                <p class="text-[11px] font-medium tracking-[0.18em] text-white/35 uppercase">
                    {{ eyebrow }}
                </p>

                <template v-if="player.isPlaylistLoading.value && !playlist">
                    <div class="mt-2 h-6 w-56 animate-pulse rounded bg-white/[0.07]" />
                    <div class="mt-2 h-3.5 w-36 animate-pulse rounded bg-white/[0.05]" />
                </template>

                <template v-else-if="playlist">
                    <h2 class="mt-1.5 truncate text-xl font-semibold tracking-tight text-white">
                        {{ playlist.title }}
                    </h2>
                    <p class="mt-1 truncate text-[12.5px] text-white/45">{{ meta }}</p>
                </template>
            </div>

            <div v-if="playlist" class="flex shrink-0 items-center gap-1">
                <!-- Only a link's own queue belongs to one provider. -->
                <MusicProviderBadge
                    v-if="!playlist.origin && playlist.externalUrl"
                    class="mr-2"
                    :provider="playlist.provider"
                    :href="playlist.externalUrl"
                />
                <UiIconButton
                    v-if="savedPlaylistId"
                    icon="i-lucide-pencil-line"
                    label="Edit this playlist"
                    size="sm"
                    @click="browse.showPlaylist(savedPlaylistId)"
                />
                <UiIconButton
                    v-else-if="playlist.origin?.type !== 'liked'"
                    icon="i-lucide-bookmark-plus"
                    label="Save to your library"
                    size="sm"
                    @click="saveQueue"
                />
                <UiIconButton
                    icon="i-lucide-x"
                    label="Close this and start over"
                    size="sm"
                    @click="player.clearPlaylist()"
                />
            </div>
        </header>

        <p
            v-if="playlist?.truncated"
            class="mb-3 rounded-lg bg-white/[0.04] px-3 py-2 text-[12px] text-white/50"
        >
            Showing the first {{ playlist.tracks.length }} of
            {{ playlist.trackCount }} tracks.
        </p>

        <!-- Column headings -->
        <div
            v-if="playlist || player.isPlaylistLoading.value"
            class="grid items-center gap-3 border-b border-white/8 px-2 pb-2 text-[10.5px] font-medium tracking-[0.14em] text-white/30 uppercase md:gap-4 md:px-3"
            :class="gridClass"
        >
            <span class="text-center">#</span>
            <span aria-hidden="true" />
            <span>Title</span>
            <span v-if="showAlbum" class="hidden md:block">Album</span>
            <span class="text-right">
                <UIcon name="i-lucide-clock-3" class="size-3.5" aria-label="Duration" />
            </span>
        </div>

        <!-- Rows -->
        <div class="scroll-quiet edge-fade-b -mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-2">
            <ul v-if="player.isPlaylistLoading.value && !playlist" class="space-y-1">
                <li
                    v-for="row in 8"
                    :key="row"
                    class="grid grid-cols-[2rem_2.5rem_minmax(0,1fr)_auto] items-center gap-3 px-2 py-2 md:grid-cols-[2rem_2.75rem_minmax(0,1fr)_minmax(0,0.65fr)_3.25rem] md:gap-4 md:px-3"
                    :style="{ opacity: 1 - row * 0.09 }"
                >
                    <span class="mx-auto h-3 w-3 animate-pulse rounded bg-white/[0.06]" />
                    <span class="aspect-square w-full animate-pulse rounded-[5px] bg-white/[0.06]" />
                    <span class="h-3.5 w-2/3 animate-pulse rounded bg-white/[0.06]" />
                    <span class="hidden h-3 w-1/2 animate-pulse rounded bg-white/[0.05] md:block" />
                    <span class="ml-auto h-3 w-8 animate-pulse rounded bg-white/[0.05]" />
                </li>
            </ul>

            <ul v-else-if="playlist" ref="list" class="space-y-px pb-10">
                <MusicPlaylistRow
                    v-for="(track, index) in playlist.tracks"
                    :key="track.id + index"
                    data-row
                    class="row-contained"
                    :track="track"
                    :index="index"
                    :grid-class="gridClass"
                    :show-album="showAlbum"
                    :is-active="index === player.currentIndex.value"
                    :is-playing="player.isPlaying.value"
                    @play="onRowActivate(index)"
                />
            </ul>
        </div>
    </section>
</template>

<style scoped>
/*
    Long playlists stay cheap without a virtualization library: the browser
    skips layout and paint for rows that are nowhere near the viewport, and
    the reserved height keeps the scrollbar honest.
*/
.row-contained {
    content-visibility: auto;
    contain-intrinsic-size: auto 56px;
}
</style>
