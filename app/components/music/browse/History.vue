<script setup lang="ts">
import type { PlayedEntry } from "~/composables/useLibrary";

/** What was played, newest first, grouped the way people remember it. */
const library = useLibrary();
const player = useMusicPlayer();
const toast = useToast();

onMounted(() => library.ensureLoaded());

const DAY = 24 * 60 * 60 * 1000;

const groups = computed(() => {
    const startOfToday = new Date().setHours(0, 0, 0, 0);
    const buckets: Array<{ label: string; entries: Array<PlayedEntry & { index: number }> }> = [];

    library.played.value.forEach((entry, index) => {
        const label =
            entry.playedAt >= startOfToday
                ? "Today"
                : entry.playedAt >= startOfToday - DAY
                  ? "Yesterday"
                  : entry.playedAt >= startOfToday - 6 * DAY
                    ? "This week"
                    : "Earlier";
        const last = buckets.at(-1);
        if (last?.label === label) last.entries.push({ ...entry, index });
        else buckets.push({ label, entries: [{ ...entry, index }] });
    });

    return buckets;
});

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function when(entry: PlayedEntry, group: string): string {
    const date = new Date(entry.playedAt);
    if (group === "Today" || group === "Yesterday") return timeFormat.format(date);
    if (group === "This week") return dayFormat.format(date);
    return dateFormat.format(date);
}

function play(index: number): void {
    void player.playTracks(
        library.played.value.map((entry) => entry.track),
        { title: "Recently played", origin: { type: "history" } },
        { startIndex: index },
    );
}

function clear(): void {
    const previous = library.played.value;
    library.clearPlayed();
    toast.add({
        title: "Cleared listening history",
        icon: "i-lucide-history",
        actions: [
            {
                label: "Undo",
                onClick: () => library.restorePlayed(previous),
            },
        ],
    });
}
</script>

<template>
    <div class="scroll-quiet min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <div v-if="!library.played.value.length" class="px-4 pt-10 text-center">
            <UIcon name="i-lucide-history" class="mx-auto size-6 text-white/25" />
            <p class="mt-3 text-[13.5px] text-white/70">Nothing played yet.</p>
            <p class="mx-auto mt-1.5 max-w-[18rem] text-[12.5px] leading-relaxed text-balance text-white/40">
                Every song you play shows up here, so you can find it again.
            </p>
        </div>

        <template v-else>
            <div class="flex items-center justify-between px-2 pt-1 pb-2">
                <UButton
                    size="sm"
                    color="neutral"
                    variant="solid"
                    icon="i-lucide-play"
                    class="rounded-full bg-white px-3.5 text-black hover:bg-white/90"
                    @click="play(0)"
                >
                    Play all
                </UButton>
                <button
                    type="button"
                    class="text-[12px] text-white/40 transition-colors hover:text-white"
                    @click="clear"
                >
                    Clear history
                </button>
            </div>

            <section v-for="group in groups" :key="group.label" :aria-label="group.label" class="mt-2">
                <p class="px-3 pb-1 text-[11px] font-medium tracking-[0.16em] text-white/35 uppercase">
                    {{ group.label }}
                </p>
                <ul class="space-y-px">
                    <MusicBrowseTrackItem
                        v-for="entry in group.entries"
                        :key="entry.track.id"
                        :track="entry.track"
                        show-provider
                        :meta="when(entry, group.label)"
                        :context="{ history: true }"
                        @play="play(entry.index)"
                    />
                </ul>
            </section>
        </template>
    </div>
</template>
