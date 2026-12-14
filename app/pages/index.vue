<script setup lang="ts">
import gsap from "gsap";
import { Flip } from "gsap/Flip";
import type { AmbientSceneControls } from "~/composables/useAmbientField";

if (import.meta.client) gsap.registerPlugin(Flip);

const player = useMusicPlayer();
const view = usePlayerView();
const library = useLibrary();
const browse = useBrowse();
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
const route = useRoute();

/** Development only: `?visualizerDebug=1`. Never loaded in a production build. */
const showAudioDebug = computed(
    () => import.meta.dev && route.query.visualizerDebug === "1",
);

/** Filled once the WebGL scene has mounted on the client. */
const smoke = shallowRef<AmbientSceneControls | null>(null);

useAmbientEnvironment(smoke);
useMediaSession();
usePlayerShortcuts();

const hasPlaylist = computed(
    () => Boolean(player.playlist.value) || player.isPlaylistLoading.value,
);

/*
 * A YouTube video plays inside the hero's cover slot, and YouTube forbids a
 * player that is not on screen. So with a YouTube playlist, zen keeps the
 * hero — as the video alone, centred like cinema — instead of removing it,
 * which would either stop the music or break those terms. The hero is the
 * same element throughout, so the iframe is never reparented or reloaded.
 */
const heroHostsVideo = computed(() => player.provider.value === "youtube");
const showHero = computed(() => !view.isZen.value || heroHostsVideo.value);
const isHeroCentered = computed(
    () => view.isCinema.value || (view.isZen.value && heroHostsVideo.value),
);

/* ------------------------------------------------------------------ */
/* Cinema transition                                                   */
/* ------------------------------------------------------------------ */

let flipState: Flip.FlipState | null = null;
/** Where the playlist was standing before the grid collapsed under it. */
let playlistRect: DOMRect | null = null;

// Captured synchronously, before Vue touches the DOM, so both the hero and
// the departing playlist are measured in the layout the listener can still
// see. Reading these from a leave hook would be too late: the grid has
// already become a single centred column by then.
watch(
    () => isHeroCentered.value,
    (entering) => {
        if (prefersReducedMotion.value) return;
        flipState = Flip.getState("[data-flip]");
        playlistRect = entering
            ? (document.getElementById("playlist")?.getBoundingClientRect() ?? null)
            : null;
    },
    { flush: "sync" },
);

watch(
    () => isHeroCentered.value,
    async () => {
        const state = flipState;
        flipState = null;
        if (!state) return;

        await nextTick();

        Flip.from(state, {
            duration: 0.85,
            ease: "power3.inOut",
            // `scale` keeps the move on the compositor rather than animating
            // width and height. Deliberately not `absolute`: lifting the hero
            // out of flow leaves it stranded if anything else is mid-tween.
            scale: true,
        });
    },
);

/*
 * With the UI hidden there is no track list to stay readable over, so the
 * scene is allowed to open up. Cinema sits between the two.
 */
watch(
    [() => view.mode.value, smoke],
    ([mode, controls]) => {
        controls?.setExposure(
            mode === "zen" ? 1.5 : mode === "cinema" ? 1.18 : 1,
        );
    },
    { immediate: true },
);

/* ------------------------------------------------------------------ */
/* Enter / leave                                                       */
/* ------------------------------------------------------------------ */

function fadeIn(element: Element, done: () => void): void {
    if (prefersReducedMotion.value) return done();
    gsap.fromTo(
        element,
        { opacity: 0, y: 14 },
        {
            opacity: 1,
            y: 0,
            duration: 0.55,
            ease: "power3.out",
            delay: 0.12,
            clearProps: "all",
            onComplete: done,
        },
    );
}

function fadeOut(element: Element, done: () => void): void {
    if (prefersReducedMotion.value) return done();
    gsap.to(element, {
        opacity: 0,
        y: 10,
        duration: 0.3,
        ease: "power2.in",
        onComplete: done,
    });
}

function slideOutPlaylist(element: Element, done: () => void): void {
    if (prefersReducedMotion.value) return done();

    const rect = playlistRect;
    playlistRect = null;

    // Pin the list to the spot it already occupies before letting go of it.
    // Otherwise it stays a flex child while the grid becomes a single centred
    // column, and the browser visibly squeezes it narrower on the way out —
    // a reflow, not an animation.
    if (rect) {
        gsap.set(element, {
            position: "fixed",
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            margin: 0,
            zIndex: 5,
            pointerEvents: "none",
        });
    }

    // Transform and opacity only, so it leaves as one rigid object.
    gsap.to(element, {
        opacity: 0,
        x: 64,
        duration: 0.42,
        ease: "power2.in",
        onComplete: done,
    });
}

function slideInPlaylist(element: Element, done: () => void): void {
    if (prefersReducedMotion.value) return done();

    // Waits for the hero to have started back towards its column, so the two
    // read as one move rather than two things happening at once.
    gsap.fromTo(
        element,
        { opacity: 0, x: 56 },
        {
            opacity: 1,
            x: 0,
            duration: 0.65,
            ease: "power3.out",
            delay: 0.3,
            clearProps: "all",
            onComplete: done,
        },
    );
}

// Zen hides the way out, so Escape has to be one.
useEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape" && view.isZen.value) {
        event.preventDefault();
        view.toggleZen();
    }
});

onMounted(() => {
    // Read after hydration: the server cannot see this browser's storage.
    library.ensureLoaded();
    // A link's queue is fetched again; a queue made here is kept whole.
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
                class="relative z-10 mx-auto flex w-full max-w-[1600px] flex-col px-5 pt-6 pb-36 transition-[padding] duration-300 ease-[var(--ease-out-soft)] md:px-8 md:pt-8 lg:h-[100svh] lg:pb-28"
                :class="[
                    view.isFocused.value && 'h-[100svh] overflow-hidden pb-28',
                    // Wide screens make room for the browse panel instead of
                    // hiding the queue's right edge and the header under it.
                    browse.isOpen.value && !view.isZen.value && 'xl:pr-[29rem]',
                ]"
            >
                <Transition :css="false" @enter="fadeIn" @leave="fadeOut">
                    <header
                        v-if="!view.isZen.value"
                        class="flex shrink-0 items-center justify-between gap-4"
                    >
                        <p
                            class="text-[11px] font-medium tracking-[0.28em] text-white/45 uppercase"
                        >
                            Ambient
                        </p>

                        <div class="flex items-center gap-4">
                            <p
                                v-if="!view.isCinema.value"
                                class="hidden items-center gap-2 text-[11px] text-white/25 xl:flex"
                            >
                                <kbd
                                    class="rounded border border-white/15 px-1.5 py-0.5 font-sans"
                                    >Space</kbd
                                >
                                play
                                <span class="text-white/15">·</span>
                                <kbd
                                    class="rounded border border-white/15 px-1.5 py-0.5 font-sans"
                                    >N</kbd
                                >
                                next
                            </p>

                            <MusicBrowseButtons />
                            <span class="h-5 w-px bg-white/10" aria-hidden="true" />
                            <MusicViewControls />
                        </div>
                    </header>
                </Transition>

                <div
                    class="mt-8 gap-12 md:mt-10 lg:min-h-0 lg:flex-1 lg:gap-14 xl:gap-20"
                    :class="
                        view.isFocused.value
                            ? 'flex items-center justify-center'
                            : 'grid lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]'
                    "
                >
                    <Transition :css="false" @enter="fadeIn" @leave="fadeOut">
                        <MusicNowPlaying
                            v-if="showHero"
                            :centered="isHeroCentered"
                            :video-only="view.isZen.value"
                            :class="
                                isHeroCentered
                                    ? 'w-full max-w-2xl'
                                    : 'lg:self-center'
                            "
                        />
                    </Transition>

                    <Transition
                        :css="false"
                        @enter="slideInPlaylist"
                        @leave="slideOutPlaylist"
                    >
                        <MusicPlaylist
                            v-if="!view.isFocused.value"
                            id="playlist"
                            class="lg:min-h-0"
                        />
                    </Transition>
                </div>
            </main>
        </Transition>

        <MusicPlayerBar v-if="player.playlist.value && !view.isZen.value" />
        <MusicZenPlayer v-if="player.playlist.value && view.isZen.value" />

        <MusicBrowsePanel />
        <MusicPlaylistPrompt />

        <ClientOnly>
            <LazyAmbientLiveAudioDebug v-if="showAudioDebug" />
        </ClientOnly>
    </div>
</template>
