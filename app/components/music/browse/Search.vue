<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { MusicCollection, MusicSearchType } from "#shared/types/music";
import { looksLikeLink } from "~/utils/music/parseMusicUrl";

const player = useMusicPlayer();
const search = useMusicSearch();
const library = useLibrary();
const browse = useBrowse();
const actions = useTrackActions();
const toast = useToast();

const text = ref(search.query.value);
const input = useTemplateRef<HTMLInputElement>("input");

const TYPES: Array<{ id: MusicSearchType; label: string }> = [
    { id: "track", label: "Songs" },
    { id: "playlist", label: "Playlists" },
    { id: "artist", label: "Artists" },
];

const trimmed = computed(() => text.value.replace(/\s+/g, " ").trim());
const isLink = computed(() => looksLikeLink(trimmed.value));
/** What is typed is what the results are for. */
const isSubmitted = computed(
    () => Boolean(search.query.value) && trimmed.value.toLowerCase() === search.query.value.toLowerCase(),
);

/** Past searches, narrowed by what is being typed. Costs nothing to show. */
const suggestions = computed(() => {
    const needle = trimmed.value.toLowerCase();
    const list = library.searches.value;
    if (!needle) return list;
    return list.filter((entry) => entry.toLowerCase().includes(needle) && entry.toLowerCase() !== needle).slice(0, 6);
});

const entry = computed(() => search.current.value);
const tracks = computed(() => entry.value?.tracks ?? []);
const collections = computed(() => entry.value?.collections ?? []);
const isEmptyResult = computed(
    () =>
        entry.value &&
        !entry.value.loading &&
        !entry.value.error &&
        !tracks.value.length &&
        !collections.value.length,
);

const isOpeningLink = ref(false);
const linkError = ref<string | null>(null);
const openingId = ref<string | null>(null);

function focus(): void {
    // After the panel's own enter transition has placed it.
    requestAnimationFrame(() => input.value?.focus({ preventScroll: true }));
}

async function submit(value = trimmed.value): Promise<void> {
    linkError.value = null;
    if (!value) return;

    if (looksLikeLink(value)) {
        isOpeningLink.value = true;
        const ok = await player.loadPlaylistUrl(value, { autoplay: true });
        isOpeningLink.value = false;

        if (ok) {
            toast.add({
                title: `Playing ${player.playlist.value?.title ?? "your link"}`,
                icon: "i-lucide-play",
            });
            text.value = "";
        } else {
            linkError.value = player.loadError.value?.message ?? "That link couldn't be opened.";
            player.loadError.value = null;
        }
        return;
    }

    text.value = value;
    input.value?.blur();
    await search.run(value);
}

function pick(value: string): void {
    text.value = value;
    void submit(value);
}

function clear(): void {
    text.value = "";
    linkError.value = null;
    input.value?.focus();
}

function playFrom(index: number): void {
    void player.playTracks(
        tracks.value,
        { title: `“${search.query.value}”`, origin: { type: "search", query: search.query.value } },
        { startIndex: index },
    );
}

async function openCollection(item: MusicCollection): Promise<void> {
    openingId.value = item.id;
    const ok = await player.loadPlaylistUrl(item.url, { autoplay: true });
    openingId.value = null;
    if (!ok && player.loadError.value) {
        actions.reportError(player.loadError.value);
        player.loadError.value = null;
    }
}

const allMenu = computed<DropdownMenuItem[][]>(() => [
    [
        { label: "Add all to queue", icon: "i-lucide-list-end", onSelect: () => void actions.addToQueue(tracks.value) },
        {
            label: "Add all to playlist",
            icon: "i-lucide-list-plus",
            children: actions.playlistItems(tracks.value, search.query.value),
        },
    ],
]);

watch(
    () => browse.focusTick.value,
    () => focus(),
);

// A search asked for from elsewhere — the source field on the first screen.
// Taken once, so coming back to this tab does not search again.
let handledRequest = false;
watch(
    () => browse.requestedQuery.value?.tick,
    () => {
        const requested = browse.requestedQuery.value;
        if (!requested) return;
        browse.requestedQuery.value = null;
        handledRequest = true;
        text.value = requested.query;
        void submit(requested.query);
    },
    { immediate: true },
);

watch(text, () => {
    linkError.value = null;
});

onMounted(() => {
    library.ensureLoaded();
    // Results were asked for; a keyboard springing up over them is not.
    if (!handledRequest) focus();
});
</script>

<template>
    <div class="flex min-h-0 flex-1 flex-col">
        <!-- Field -->
        <form class="shrink-0 px-4 pt-1 pb-3" role="search" @submit.prevent="submit()">
            <div
                class="flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 transition-colors focus-within:border-[rgb(var(--ambient-accent)/0.6)] focus-within:bg-white/[0.07]"
            >
                <UIcon
                    :name="isOpeningLink ? 'i-lucide-loader-circle' : isLink ? 'i-lucide-link-2' : 'i-lucide-search'"
                    class="size-4 shrink-0 text-white/45"
                    :class="isOpeningLink && 'animate-spin'"
                />
                <!-- 16px on phones: anything smaller makes iOS zoom on focus. -->
                <input
                    ref="input"
                    v-model="text"
                    type="search"
                    enterkeyhint="search"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    placeholder="Songs, artists — or paste a link"
                    aria-label="Search for music, or paste a link to open it"
                    class="h-full min-w-0 flex-1 bg-transparent text-base text-white placeholder:text-white/35 focus:outline-none! sm:text-[14px] [&::-webkit-search-cancel-button]:hidden"
                    :readonly="isOpeningLink"
                />
                <button
                    v-if="text"
                    type="button"
                    class="inline-flex size-7 items-center justify-center rounded-md text-white/40 hover:bg-white/8 hover:text-white"
                    aria-label="Clear"
                    @click="clear"
                >
                    <UIcon name="i-lucide-x" class="size-4" />
                </button>
                <kbd
                    v-else
                    class="hidden rounded border border-white/15 px-1.5 py-0.5 font-sans text-[10.5px] text-white/35 md:inline"
                    >/</kbd
                >
            </div>

            <p v-if="linkError" role="alert" class="mt-2 px-1 text-[12.5px] leading-relaxed text-red-300/90">
                <UIcon name="i-lucide-circle-alert" class="mr-1 inline-block size-3.5 align-[-2px]" />{{ linkError }}
            </p>
            <p v-else-if="isLink && !isOpeningLink" class="mt-2 px-1 text-[12.5px] text-white/45">
                Press Enter to open this link — a playlist, album, track or artist.
            </p>

            <div
                v-if="isSubmitted && !isLink"
                role="tablist"
                aria-label="What to search for"
                class="mt-3 flex gap-1.5"
            >
                <button
                    v-for="option in TYPES"
                    :key="option.id"
                    type="button"
                    role="tab"
                    :aria-selected="search.type.value === option.id"
                    class="rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors"
                    :class="
                        search.type.value === option.id
                            ? 'bg-white text-black'
                            : 'bg-white/[0.06] text-white/65 hover:bg-white/[0.1] hover:text-white'
                    "
                    @click="search.setType(option.id)"
                >
                    {{ option.label }}
                </button>
            </div>
        </form>

        <div class="scroll-quiet min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            <!-- Suggestions and history: what is typed has not been searched yet. -->
            <section v-if="!isSubmitted && !isLink" aria-label="Recent searches">
                <template v-if="trimmed">
                    <button
                        type="button"
                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13.5px] text-white hover:bg-white/[0.05]"
                        @click="submit()"
                    >
                        <UIcon name="i-lucide-search" class="size-4 text-white/45" />
                        <span class="truncate">Search for “{{ trimmed }}”</span>
                    </button>
                </template>

                <div
                    v-if="!trimmed && suggestions.length"
                    class="flex items-center justify-between px-3 pt-1 pb-1.5"
                >
                    <p class="text-[11px] font-medium tracking-[0.16em] text-white/35 uppercase">Recent searches</p>
                    <button
                        type="button"
                        class="text-[12px] text-white/40 transition-colors hover:text-white"
                        @click="library.clearSearches()"
                    >
                        Clear
                    </button>
                </div>

                <ul>
                    <li v-for="entry in suggestions" :key="entry" class="group flex items-center rounded-lg hover:bg-white/[0.05]">
                        <button
                            type="button"
                            class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left text-[13.5px] text-white/80"
                            @click="pick(entry)"
                        >
                            <UIcon name="i-lucide-history" class="size-4 shrink-0 text-white/35" />
                            <span class="truncate">{{ entry }}</span>
                        </button>
                        <button
                            type="button"
                            class="mr-1 inline-flex size-8 items-center justify-center rounded-lg text-white/35 hover:bg-white/8 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                            :aria-label="`Remove “${entry}” from recent searches`"
                            @click="library.forgetSearch(entry)"
                        >
                            <UIcon name="i-lucide-x" class="size-3.5" />
                        </button>
                    </li>
                </ul>

                <div v-if="!trimmed && !suggestions.length" class="px-4 pt-6 text-center">
                    <UIcon name="i-lucide-audio-lines" class="mx-auto size-6 text-white/25" />
                    <p class="mt-3 text-[13.5px] text-white/70">Find any song, artist or playlist.</p>
                    <p class="mx-auto mt-1.5 max-w-[20rem] text-[12.5px] leading-relaxed text-balance text-white/40">
                        Results come from YouTube's music catalogue. You can paste a SoundCloud,
                        YouTube or Spotify link here too.
                    </p>
                </div>
            </section>

            <!-- Results -->
            <section v-else-if="isSubmitted" :aria-label="`Results for ${search.query.value}`" aria-live="polite">
                <ul v-if="entry?.loading" class="space-y-1" aria-label="Searching">
                    <li v-for="row in 7" :key="row" class="flex items-center gap-3 px-2 py-1.5" :style="{ opacity: 1 - row * 0.1 }">
                        <span
                            class="size-11 shrink-0 animate-pulse bg-white/[0.06]"
                            :class="search.type.value === 'artist' ? 'rounded-full' : 'rounded-md'"
                        />
                        <span class="flex-1 space-y-1.5">
                            <span class="block h-3 w-2/3 animate-pulse rounded bg-white/[0.07]" />
                            <span class="block h-2.5 w-1/3 animate-pulse rounded bg-white/[0.05]" />
                        </span>
                    </li>
                </ul>

                <div v-else-if="entry?.error" class="px-4 pt-6 text-center" role="alert">
                    <UIcon name="i-lucide-cloud-off" class="mx-auto size-6 text-white/30" />
                    <p class="mx-auto mt-3 max-w-[20rem] text-[13px] leading-relaxed text-balance text-white/65">
                        {{ entry.error.message }}
                    </p>
                    <UButton
                        v-if="entry.error.action === 'retry'"
                        class="mt-4"
                        size="sm"
                        color="neutral"
                        variant="subtle"
                        icon="i-lucide-rotate-cw"
                        @click="search.retry()"
                    >
                        Try again
                    </UButton>
                </div>

                <p v-else-if="isEmptyResult" class="px-4 pt-8 text-center text-[13px] text-white/55">
                    Nothing found for “{{ search.query.value }}”.
                </p>

                <template v-else-if="search.type.value === 'track' && tracks.length">
                    <div class="flex items-center justify-between gap-2 px-2 pb-2">
                        <UButton
                            size="sm"
                            color="neutral"
                            variant="solid"
                            icon="i-lucide-play"
                            class="rounded-full bg-white px-3.5 text-black hover:bg-white/90"
                            @click="playFrom(0)"
                        >
                            Play all
                        </UButton>
                        <UDropdownMenu
                            :items="allMenu"
                            :content="{ align: 'end', sideOffset: 6, collisionPadding: 12 }"
                            :ui="{ content: 'min-w-56 max-w-72' }"
                        >
                            <UButton
                                size="sm"
                                color="neutral"
                                variant="ghost"
                                icon="i-lucide-ellipsis"
                                aria-label="More options for all results"
                            />
                        </UDropdownMenu>
                    </div>
                    <ul class="space-y-px">
                        <MusicBrowseTrackItem
                            v-for="(track, index) in tracks"
                            :key="track.id"
                            :track="track"
                            @play="playFrom(index)"
                        />
                    </ul>
                </template>

                <ul v-else-if="collections.length" class="space-y-px">
                    <MusicBrowseCollectionItem
                        v-for="item in collections"
                        :key="item.id"
                        :item="item"
                        :busy="openingId === item.id"
                        @open="openCollection(item)"
                    />
                </ul>

                <div v-if="entry?.nextPageToken && !entry.loading && !entry.error" class="flex justify-center pt-3">
                    <UButton
                        size="sm"
                        color="neutral"
                        variant="subtle"
                        :loading="entry.loadingMore"
                        @click="search.loadMore()"
                    >
                        More results
                    </UButton>
                </div>
            </section>
        </div>
    </div>
</template>
