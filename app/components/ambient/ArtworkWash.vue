<script setup lang="ts">
import gsap from "gsap";

/**
 * A video's thumbnail as a wash of light across the room: the picture
 * spilling past the player, the way a screen lights the wall behind it.
 *
 * Drawn once per video into a canvas a few dozen pixels wide, then left to
 * the GPU to stretch. Bilinear upscaling of an image that small *is* a blur,
 * so the whole effect is one tiny texture — no `filter: blur()`, which on a
 * full-viewport layer costs a compositor pass every frame and re-rasterises
 * whenever the layer is transformed.
 *
 * The canvas is never read back, so a cross-origin thumbnail needs no proxy:
 * a tainted canvas can still be shown.
 */
const props = defineProps<{ src: string; playing: boolean }>();

const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

/** 16:9, the shape of every video. */
const WIDTH = 32;
const HEIGHT = 18;
const CROSSFADE_S = 1.2;

/** What the canvas currently shows, fully. */
let shown: HTMLImageElement | null = null;
let crossfade: gsap.core.Tween | null = null;
let drift: gsap.core.Tween | null = null;
let token = 0;

function load(src: string): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
        const image = new Image();
        image.decoding = "async";
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = src;
    });
}

/**
 * Cover-crops to 16:9. YouTube's 4:3 thumbnails letterbox a 16:9 frame, and
 * this crop removes exactly those bars instead of washing the room in black.
 */
function drawCover(context: CanvasRenderingContext2D, image: HTMLImageElement): void {
    const sourceRatio = image.naturalWidth / image.naturalHeight;
    const targetRatio = WIDTH / HEIGHT;
    let sx = 0;
    let sy = 0;
    let sw = image.naturalWidth;
    let sh = image.naturalHeight;

    if (sourceRatio > targetRatio) {
        sw = sh * targetRatio;
        sx = (image.naturalWidth - sw) / 2;
    } else {
        sh = sw / targetRatio;
        sy = (image.naturalHeight - sh) / 2;
    }

    // Drawn a little past the edges so the soften below never pulls in
    // transparent pixels at the border.
    context.drawImage(image, sx, sy, sw, sh, -2, -2, WIDTH + 4, HEIGHT + 4);
}

function paint(from: HTMLImageElement | null, to: HTMLImageElement, progress: number): void {
    const context = canvas.value?.getContext("2d");
    if (!context) return;

    context.clearRect(0, 0, WIDTH, HEIGHT);
    // Smooths the stretch's linear seams. Ignored where unsupported, which
    // only costs a slightly crisper wash.
    context.filter = "blur(1.2px)";
    if (from) {
        context.globalAlpha = 1;
        drawCover(context, from);
    }
    context.globalAlpha = progress;
    drawCover(context, to);
    context.globalAlpha = 1;
}

async function show(src: string): Promise<void> {
    const current = ++token;
    const image = await load(src);
    if (current !== token || !image) return;

    crossfade?.kill();
    const from = shown;

    if (prefersReducedMotion.value) {
        paint(null, image, 1);
        shown = image;
        return;
    }

    // Pixel-level crossfade inside the canvas: the outgoing picture stays
    // put and the incoming one fades in over it, so there is never a dip to
    // black between videos.
    const state = { progress: 0 };
    crossfade = gsap.to(state, {
        progress: 1,
        duration: CROSSFADE_S,
        ease: "power2.out",
        onUpdate: () => paint(from, image, state.progress),
        onComplete: () => {
            shown = image;
        },
    });
}

function syncDrift(): void {
    if (!drift) return;
    if (props.playing && !prefersReducedMotion.value) drift.play();
    else drift.pause();
}

onMounted(() => {
    if (canvas.value && !prefersReducedMotion.value) {
        // A slow wander, like the typographic scene's, that stops with the
        // music. Transform only: the stretched texture is never re-drawn.
        drift = gsap.to(canvas.value, {
            scale: 1.07,
            xPercent: 1.5,
            yPercent: -1.2,
            rotation: 0.8,
            duration: 17,
            ease: "sine.inOut",
            yoyo: true,
            repeat: -1,
            paused: true,
        });
    }
    syncDrift();
    void show(props.src);
});

watch(() => props.src, (src) => void show(src));
watch(() => props.playing, syncDrift);

onBeforeUnmount(() => {
    token++;
    crossfade?.kill();
    drift?.kill();
    crossfade = null;
    drift = null;
});
</script>

<template>
    <div class="absolute inset-0 overflow-hidden" aria-hidden="true">
        <canvas
            ref="canvas"
            :width="WIDTH"
            :height="HEIGHT"
            class="artwork-wash absolute inset-[-6%] h-[112%] w-[112%]"
        />
    </div>
</template>

<style scoped>
/*
    Over the scene, under the glow and the vignette. It follows the music's
    sustained energy — the same variable the glow uses — and never the beat:
    a hit moves the smoke, it does not flash the room.
*/
.artwork-wash {
    opacity: calc(0.14 + 0.2 * var(--ambient-energy));
    transition: opacity 600ms var(--ease-out-soft);
    will-change: transform, opacity;
}

@media (prefers-reduced-motion: reduce) {
    .artwork-wash {
        opacity: 0.22;
    }
}
</style>
