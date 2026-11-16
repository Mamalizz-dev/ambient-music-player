<script setup lang="ts">
import gsap from "gsap";
import type { MusicTrack } from "#shared/types/music";
import { attachYouTubeHost, detachYouTubeHost } from "~/utils/music/youtube";

const props = withDefaults(
    defineProps<{
        track: MusicTrack | null;
        playing?: boolean;
        /** Adds the blurred ambient bloom behind the cover. */
        glow?: boolean;
        /** The travelling neon outline, used in cinema view. */
        ring?: boolean;
    }>(),
    { playing: false, glow: true, ring: false },
);

const root = useTemplateRef<HTMLDivElement>("root");
const breath = useTemplateRef<HTMLDivElement>("breath");
const frame = useTemplateRef<HTMLDivElement>("frame");

const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

/*
 * A YouTube track plays as video, in this slot. YouTube requires the player
 * to stay visible and forbids drawing over it, so on this path the shading
 * overlay, the breathing scale and the blurred swap are all switched off,
 * and the slot never shrinks below the 200px minimum.
 */
const isVideo = computed(() => props.track?.provider === "youtube");
const videoHost = useTemplateRef<HTMLDivElement>("videoHost");

watch(
    videoHost,
    (element, previous) => {
        if (previous) detachYouTubeHost(previous);
        if (element) attachYouTubeHost(element);
    },
    { flush: "post" },
);

/** What is on screen right now — it lags `props.track` during the swap. */
const shownTrack = shallowRef<MusicTrack | null>(props.track);
const isImageLoaded = ref(false);

let context: gsap.Context | null = null;
let breathing: gsap.core.Tween | null = null;

const altText = computed(() =>
    shownTrack.value
        ? `Cover art for ${shownTrack.value.title} by ${shownTrack.value.artist}`
        : "",
);

function swapTo(track: MusicTrack | null): void {
    const element = frame.value;
    // Changing video is the player's own job, and the player may not be
    // faded or blurred while it is on screen.
    const involvesVideo =
        track?.provider === "youtube" || shownTrack.value?.provider === "youtube";

    if (!element || prefersReducedMotion.value || involvesVideo) {
        shownTrack.value = track;
        isImageLoaded.value = false;
        return;
    }

    context?.add(() => {
        gsap.timeline()
            // 1. the outgoing cover recedes
            .to(element, {
                scale: 0.955,
                opacity: 0,
                filter: "blur(6px)",
                duration: 0.42,
                ease: "power2.inOut",
            })
            .add(() => {
                shownTrack.value = track;
                isImageLoaded.value = false;
            })
            // 2. the incoming cover settles in from slightly further away
            .fromTo(
                element,
                { scale: 1.045, opacity: 0, filter: "blur(10px)" },
                {
                    scale: 1,
                    opacity: 1,
                    filter: "blur(0px)",
                    duration: 0.75,
                    ease: "power3.out",
                    clearProps: "filter",
                },
            );
    });
}

function syncBreathing(): void {
    if (!breathing) return;
    if (props.playing && !prefersReducedMotion.value && !isVideo.value) breathing.play();
    else breathing.pause(0);
}

onMounted(() => {
    context = gsap.context(() => {
        // Barely perceptible: it exists so a playing cover is never fully
        // static, and it stops the moment playback does.
        //
        // It runs on its own element: the component root is claimed by the
        // page's view transition, and two tweens writing `scale` to one node
        // strand each other's cleanup.
        breathing = gsap.to(breath.value, {
            scale: 1.014,
            duration: 4.2,
            ease: "sine.inOut",
            yoyo: true,
            repeat: -1,
            paused: true,
        });
        syncBreathing();
    }, root.value ?? undefined);
});

watch(
    () => props.track?.id,
    () => swapTo(props.track),
);
watch(() => props.playing, syncBreathing);
watch(prefersReducedMotion, syncBreathing);
watch(isVideo, syncBreathing);

onBeforeUnmount(() => {
    if (videoHost.value) detachYouTubeHost(videoHost.value);
    breathing?.kill();
    context?.revert();
    context = null;
});
</script>

<template>
    <div
        ref="root"
        class="relative aspect-square w-full"
        :class="isVideo && 'min-w-[200px]'"
    >
        <div ref="breath" class="relative size-full will-change-transform">
            <!-- Bloom: a blurred copy of the cover, tinted by the live palette. -->
            <div
                v-if="glow"
                class="artwork-bloom pointer-events-none absolute inset-0 -z-10 translate-y-5 scale-[0.92] rounded-full opacity-70 blur-[44px] transition-opacity duration-700"
                :style="{
                    background: shownTrack?.artworkUrl
                        ? undefined
                        : 'radial-gradient(circle, rgb(var(--ambient-primary) / 0.5), transparent 70%)',
                }"
                aria-hidden="true"
            >
                <img
                    v-if="shownTrack?.artworkUrl"
                    :src="shownTrack.artworkUrl"
                    alt=""
                    class="size-full rounded-full object-cover opacity-80"
                    loading="lazy"
                    decoding="async"
                />
            </div>

            <div
                ref="frame"
                class="relative size-full overflow-hidden rounded-2xl ring-1 ring-white/10 shadow-[0_40px_90px_-30px_rgb(0_0_0/0.9)] will-change-transform"
            >
                <!--
                    The player. Vue owns this box; the engine owns what is
                    inside it, because YouTube replaces the node it is given.
                -->
                <div
                    v-if="isVideo"
                    ref="videoHost"
                    class="size-full bg-black [&>iframe]:block [&>iframe]:size-full"
                />

                <template v-else-if="shownTrack?.artworkUrl">
                    <!-- Skeleton underneath: the cover fades in on top of it. -->
                    <div
                        v-show="!isImageLoaded"
                        class="absolute inset-0 animate-pulse bg-white/[0.06]"
                    />
                    <img
                        :key="shownTrack.artworkUrl"
                        :src="shownTrack.artworkUrl"
                        :alt="altText"
                        class="size-full object-cover transition-opacity duration-500"
                        :class="isImageLoaded ? 'opacity-100' : 'opacity-0'"
                        decoding="async"
                        @load="isImageLoaded = true"
                        @error="isImageLoaded = true"
                    />
                </template>

                <div
                    v-else
                    class="flex size-full items-center justify-center bg-gradient-to-br from-[rgb(var(--ambient-primary)/0.35)] to-[rgb(var(--ambient-secondary)/0.18)]"
                >
                    <UIcon
                        name="i-lucide-disc-3"
                        class="size-1/5 text-white/25"
                    />
                </div>

                <!-- Never over a video: nothing may be drawn in front of it. -->
                <div
                    v-if="!isVideo"
                    class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 to-transparent"
                />
            </div>
        </div>

        <!--
            The travelling outline.

            A conic gradient on a square that simply rotates, masked down to a
            hairline band. The gradient rasterises once and only `rotate`
            animates, so this costs the compositor a transform and nothing
            else — no repaint, no filter, no SVG stroke animation.
        -->
        <template v-if="ring">
            <div class="cover-ring cover-ring--halo" aria-hidden="true">
                <div class="cover-ring__sweep" />
            </div>
            <div class="cover-ring" aria-hidden="true">
                <div class="cover-ring__sweep" />
            </div>
        </template>
    </div>
</template>

<style scoped>
.cover-ring {
    position: absolute;
    /* Sits just clear of the cover so it never competes with the artwork. */
    inset: -2.5px;
    border-radius: 18.5px;
    padding: 1.25px; /* the visible thickness of the line */
    overflow: hidden;
    pointer-events: none;

    /* Keep only the padding band: a border, not a filled square. */
    -webkit-mask:
        linear-gradient(#000 0 0) content-box,
        linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask:
        linear-gradient(#000 0 0) content-box,
        linear-gradient(#000 0 0);
    mask-composite: exclude;
}

.cover-ring--halo {
    inset: -6px;
    border-radius: 22px;
    padding: 4.5px;
    opacity: 0.5;
}

.cover-ring__sweep {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 165%;
    aspect-ratio: 1;
    translate: -50% -50%;
    /*
       A white-hot core with the palette accent falling away on both sides,
       so the trail stays legible over pale artwork as well as dark.
    */
    background: conic-gradient(
        from 0deg,
        transparent 0deg,
        transparent 38deg,
        rgb(var(--ambient-accent) / 0.65) 62deg,
        rgb(255 255 255 / 0.98) 84deg,
        rgb(var(--ambient-accent) / 0.65) 106deg,
        transparent 142deg,
        transparent 360deg
    );
    animation: cover-ring-sweep 5.5s linear infinite;
    will-change: transform;
}

@keyframes cover-ring-sweep {
    to {
        rotate: 360deg;
    }
}

/* The halo is the first thing to go when the device is struggling. */
:root[data-gfx="low"] .cover-ring--halo {
    display: none;
}

@media (prefers-reduced-motion: reduce) {
    .cover-ring__sweep {
        animation: none;
    }
}
</style>
