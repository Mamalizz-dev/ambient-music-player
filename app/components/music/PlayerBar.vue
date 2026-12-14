<script setup lang="ts">
const player = useMusicPlayer();

/**
 * Rendered, not just hidden with a class.
 *
 * Both layouts contain a progress slider; leaving the inactive one in the DOM
 * would run a second requestAnimationFrame loop and expose a duplicate
 * "Seek" slider to assistive technology. The bar only ever mounts on the
 * client, so this cannot mismatch during hydration.
 */
const isDesktop = useMediaQuery("(min-width: 1024px)");

const track = computed(() => player.currentTrack.value);

function scrollToPlaylist(): void {
    document
        .getElementById("playlist")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/*
 * Anything floating above the bar — the browse panel — needs to know where
 * the bar's top edge is, and that changes with the layout. Published as a
 * custom property rather than guessed at in each consumer.
 */
const bar = useTemplateRef<HTMLDivElement>("bar");
useResizeObserver(bar, ([entry]) => {
    const height = entry?.borderBoxSize?.[0]?.blockSize ?? entry?.contentRect.height ?? 0;
    document.documentElement.style.setProperty("--player-bar-h", `${Math.round(height)}px`);
});
onBeforeUnmount(() => {
    document.documentElement.style.removeProperty("--player-bar-h");
});
</script>

<template>
    <footer
        class="fixed inset-x-0 bottom-0 z-30"
        aria-label="Playback controls"
    >
        <!--
            Content scrolls underneath the glass on small screens, so it is
            faded out first. This is what lets the bar stay genuinely
            translucent instead of being an opaque panel.
        -->
        <div
            class="pointer-events-none h-14 bg-gradient-to-t from-[rgb(6_6_9/0.9)] to-transparent"
            aria-hidden="true"
        />

        <div ref="bar" class="glass glass-bar">
            <div
                class="mx-auto w-full max-w-[1600px] px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 md:px-6 lg:py-3"
            >
                <!-- Compact: progress sits above a single row. -->
                <div v-if="!isDesktop">
                    <MusicProgress />
                    <div class="mt-1 flex items-center gap-3">
                        <div class="flex min-w-0 flex-1 items-center gap-3">
                            <div
                                class="size-10 shrink-0 overflow-hidden rounded-md bg-white/[0.06]"
                            >
                                <img
                                    v-if="track?.artworkUrl"
                                    :src="track.artworkUrl"
                                    alt=""
                                    class="size-full object-cover"
                                    decoding="async"
                                />
                            </div>
                            <div class="min-w-0">
                                <p
                                    class="truncate text-[13px] font-medium text-white"
                                >
                                    {{ track?.title ?? "—" }}
                                </p>
                                <p class="truncate text-[12px] text-white/45">
                                    {{ track?.artist ?? "" }}
                                </p>
                            </div>
                        </div>

                        <MusicControls compact />

                        <MusicLikeButton :track="track" />

                        <UiIconButton
                            icon="i-lucide-list-music"
                            label="Jump to the playlist"
                            size="sm"
                            @click="scrollToPlaylist"
                        />
                    </div>
                </div>

                <!-- Desktop: info · transport · output -->
                <div
                    v-else
                    class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6"
                >
                    <div class="flex min-w-0 items-center gap-3">
                        <div
                            class="size-12 shrink-0 overflow-hidden rounded-lg bg-white/[0.06] ring-1 ring-white/10"
                        >
                            <img
                                v-if="track?.artworkUrl"
                                :src="track.artworkUrl"
                                alt=""
                                class="size-full object-cover"
                                decoding="async"
                            />
                            <div
                                v-else
                                class="flex size-full items-center justify-center"
                            >
                                <UIcon
                                    name="i-lucide-music"
                                    class="size-4 text-white/25"
                                />
                            </div>
                        </div>

                        <div class="min-w-0">
                            <p
                                class="truncate text-[13.5px] font-medium text-white"
                            >
                                {{ track?.title ?? "Nothing cued" }}
                            </p>
                            <p class="truncate text-[12.5px] text-white/45">
                                {{
                                    track?.artist ?? "Load a playlist to begin"
                                }}
                            </p>
                        </div>

                        <span class="ml-1"><MusicLikeButton :track="track" /></span>
                    </div>

                    <div
                        class="flex w-[min(38rem,42vw)] flex-col items-center gap-1.5"
                    >
                        <MusicControls />
                        <MusicProgress />
                    </div>

                    <div class="flex items-center justify-end gap-2">
                        <MusicTrackMenu
                            v-if="track"
                            :track="track"
                            :context="{ queueIndex: player.currentIndex.value }"
                        />
                        <MusicVolume />
                    </div>
                </div>
            </div>
        </div>
    </footer>
</template>
