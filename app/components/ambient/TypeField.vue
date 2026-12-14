<script setup lang="ts">
import gsap from "gsap";
import type { AmbientSceneControls } from "~/composables/useAmbientField";

/**
 * The typographic field: the artist's name cut out of the current cover.
 *
 * Built on the same mask technique as Inspira UI's `VideoText`, with the
 * media swapped for artwork that is already loaded and cached. That keeps
 * the scene on-concept — the type is filled by the record it belongs to —
 * and avoids streaming and decoding a third-party video behind the player.
 * Pass `videoSrc` to use a video instead.
 *
 * Everything that moves here is a transform or an opacity, so the mask is
 * rasterised once per track and never again per frame.
 */
const props = withDefaults(defineProps<{ videoSrc?: string }>(), {
    videoSrc: undefined,
});

const emit = defineEmits<{ ready: [controls: AmbientSceneControls] }>();

const player = useMusicPlayer();
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const root = useTemplateRef<HTMLDivElement>("root");
const fill = useTemplateRef<HTMLDivElement>("fill");
const video = useTemplateRef<HTMLVideoElement>("video");

const isSupported = ref(true);
const tierName = ref<"high" | "mid" | "low">("high");

const track = computed(() => player.currentTrack.value);

const maskText = computed(() =>
    (track.value?.artist || "Ambient").toUpperCase().slice(0, 28),
);

/**
 * Size the type so any name fills the same optical width.
 * 0.58em is a fair average glyph width for a bold grotesk.
 */
const maskUrl = computed(() => {
    const text = maskText.value.replace(/[<>&]/g, "");
    const fitted = 1120 / Math.max(text.length, 3) / 0.58;
    const fontSize = Math.round(Math.min(300, Math.max(70, fitted)));

    const svg =
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400' preserveAspectRatio='xMidYMid meet'>` +
        `<text x='600' y='205' font-size='${fontSize}' font-weight='700' letter-spacing='-6' ` +
        `text-anchor='middle' dominant-baseline='middle' ` +
        `font-family='Geist, ui-sans-serif, system-ui, sans-serif'>${text}</text></svg>`;

    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
});

/* ------------------------------------------------------------------ */
/* Control surface — the same one the WebGL field exposes              */
/* ------------------------------------------------------------------ */

let drift: gsap.core.Tween | null = null;
/** Bass breathing on the whole word. A transform, so nothing repaints. */
let breathe: ((value: number) => void) | null = null;
let energy = 0.3;
let exposure = 1;

function writeVars(): void {
    const element = root.value;
    if (!element) return;
    element.style.setProperty("--type-energy", energy.toFixed(3));
    element.style.setProperty("--type-exposure", exposure.toFixed(3));
}

const controls: AmbientSceneControls = {
    isSupported: readonly(isSupported),
    tierName: readonly(tierName),

    // Colour already reaches this scene through the global ambient
    // variables, so there is nothing per-scene to set here.
    setColors() {},

    setPlaying(playing) {
        if (!drift) return;
        if (playing && !prefersReducedMotion.value) drift.play();
        else drift.pause();
    },

    setEnergy(value) {
        energy = value < 0 ? 0 : value > 1 ? 1 : value;
        writeVars();
    },

    setExposure(multiplier) {
        exposure = multiplier;
        writeVars();
    },

    pulse(strength = 1) {
        const element = fill.value;
        if (!element || prefersReducedMotion.value) return;

        // A transform-only kick: no layout, no paint.
        gsap.fromTo(
            element,
            { scale: 1 + 0.018 * strength },
            { scale: 1, duration: 0.65, ease: "power2.out", overwrite: "auto" },
        );
    },

    setVariant() {},

    // The word swells a little with the low end. Kept tiny: the pulse is
    // the hit, this is only the breathing between hits.
    setTone(bass) {
        breathe?.(1 + bass * 0.012);
    },
};

/* ------------------------------------------------------------------ */

onMounted(() => {
    if (!prefersReducedMotion.value && fill.value) {
        // A slow wander so the fill is never completely still.
        drift = gsap.to(fill.value, {
            xPercent: -3,
            yPercent: 2,
            duration: 19,
            ease: "sine.inOut",
            yoyo: true,
            repeat: -1,
            paused: true,
        });
    }

    if (!prefersReducedMotion.value && root.value) {
        breathe = gsap.quickTo(root.value, "scale", { duration: 0.22, ease: "power2.out" });
    }

    writeVars();
    controls.setPlaying(player.isPlaying.value);

    if (props.videoSrc && video.value) {
        // Must be a property, not an attribute, or autoplay is refused.
        video.value.muted = true;
        void video.value.play().catch(() => undefined);
    }

    emit("ready", controls);
});

onBeforeUnmount(() => {
    drift?.kill();
    drift = null;
    breathe = null;
    if (fill.value) gsap.killTweensOf(fill.value);
    if (root.value) gsap.killTweensOf(root.value);
});
</script>

<template>
    <div ref="root" class="type-field absolute inset-0" aria-hidden="true">
        <div class="type-field__mask absolute inset-0" :style="{ maskImage: maskUrl, WebkitMaskImage: maskUrl }">
            <div ref="fill" class="type-field__fill absolute inset-0 will-change-transform">
                <video
                    v-if="videoSrc"
                    ref="video"
                    class="size-full scale-110 object-cover"
                    :src="videoSrc"
                    autoplay
                    loop
                    playsinline
                    preload="auto"
                />
                <img
                    v-else-if="track?.artworkUrl"
                    :src="track.artworkUrl"
                    alt=""
                    class="size-full scale-110 object-cover"
                    decoding="async"
                />
                <div
                    v-else
                    class="size-full bg-[linear-gradient(135deg,rgb(var(--ambient-primary)),rgb(var(--ambient-secondary)))]"
                />
            </div>
        </div>
    </div>
</template>

<style scoped>
.type-field {
    /*
       Brightness follows the music through a variable the compositor can
       animate, rather than through anything that repaints.
    */
    opacity: calc(
        (0.24 + 0.3 * var(--type-energy, 0.3)) * var(--type-exposure, 1)
    );
    transition: opacity 500ms var(--ease-out-soft);
}

.type-field__mask {
    mask-size: min(92vw, 1400px) auto;
}

/* On a phone the word lands straight on the body copy, so it steps back. */
@media (max-width: 640px) {
    .type-field__mask {
        mask-size: 78vw auto;
        -webkit-mask-size: 78vw auto;
    }
}

.type-field__mask {
    mask-repeat: no-repeat;
    mask-position: center;
    -webkit-mask-size: min(92vw, 1400px) auto;
    -webkit-mask-repeat: no-repeat;
    -webkit-mask-position: center;
}

/* The halo is the first thing to go when the device is struggling. */
:root[data-gfx="low"] .type-field__fill {
    filter: none;
}

.type-field__fill {
    filter: saturate(118%) contrast(108%);
}
</style>
