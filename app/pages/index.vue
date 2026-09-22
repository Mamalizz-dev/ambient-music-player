<script setup lang="ts">
import type { SmokeSceneControls } from "~/composables/useSmokeScene";

const player = useMusicPlayer();

/** Filled once the WebGL scene has mounted on the client. */
const smoke = shallowRef<SmokeSceneControls | null>(null);

useAmbientEnvironment(smoke);
useMediaSession();
usePlayerShortcuts();

const hasPlaylist = computed(
    () => Boolean(player.playlist.value) || player.isPlaylistLoading.value,
);

onMounted(() => {
    // Only the pointer to the playlist was stored; the metadata is refetched.
    void player.restoreLastSource();
});

useHead({
    title: () =>
        player.currentTrack.value
            ? `${player.currentTrack.value.title} — ${player.currentTrack.value.artist}`
            : "Ambient — immersive playlist player",
});
</script>

<template>
    <div class="relative isolate min-h-[100svh] w-full overflow-x-hidden">
        <AmbientScene @ready="smoke = $event" />

        <Transition
            mode="out-in"
            enter-active-class="transition-opacity duration-500 ease-[var(--ease-out-soft)]"
            enter-from-class="opacity-0"
            leave-active-class="transition-opacity duration-300"
            leave-to-class="opacity-0"
        >
            <MusicEmptyState v-if="!hasPlaylist" key="empty" />

            <main
                v-else
                key="player"
                class="relative z-10 mx-auto flex w-full max-w-[1600px] flex-col px-5 pt-6 pb-36 md:px-8 md:pt-8 lg:h-[100svh] lg:pb-28"
            >
                <header class="flex shrink-0 items-center justify-between gap-4">
                    <p class="text-[11px] font-medium tracking-[0.28em] text-white/45 uppercase">
                        Ambient
                    </p>

                    <p class="hidden items-center gap-2 text-[11px] text-white/25 lg:flex">
                        <kbd class="rounded border border-white/15 px-1.5 py-0.5 font-sans">Space</kbd>
                        play
                        <span class="text-white/15">·</span>
                        <kbd class="rounded border border-white/15 px-1.5 py-0.5 font-sans">N</kbd>
                        next
                        <span class="text-white/15">·</span>
                        <kbd class="rounded border border-white/15 px-1.5 py-0.5 font-sans">M</kbd>
                        mute
                    </p>
                </header>

                <div
                    class="mt-8 grid gap-12 md:mt-10 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] lg:gap-14 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:gap-20"
                >
                    <MusicNowPlaying class="lg:self-center" />
                    <MusicPlaylist id="playlist" class="lg:min-h-0" />
                </div>
            </main>
        </Transition>

        <MusicPlayerBar v-if="player.playlist.value" />
    </div>
</template>
