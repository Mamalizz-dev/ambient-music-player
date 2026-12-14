<script setup lang="ts">
import gsap from "gsap";
import type { AmbientSceneControls } from "~/composables/useAmbientField";
import { deviceGfxBaseline, publishGfxClass } from "~/utils/ambient/device";
import { isWebglScene } from "~/utils/ambient/scenes";
import type { WebglSceneId } from "~/utils/ambient/shaders";

defineEmits<{ ready: [controls: AmbientSceneControls] }>();

const view = usePlayerView();
const player = useMusicPlayer();
const { sceneId } = useScenePreference();
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

/** The shader scenes share one component, and one GL context. */
const usesWebgl = computed(() => isWebglScene(sceneId.value));
const webglVariant = computed<WebglSceneId>(() =>
    isWebglScene(sceneId.value) ? sceneId.value : "smoke",
);

/*
 * A video lights the room it plays in. With YouTube the cover slot is the
 * video itself, so its thumbnail washes the scene too. Not over Typography:
 * that scene is already made of the artwork, and a wash over it only
 * flattens the type.
 */
const washSource = computed(() => {
    const track = player.currentTrack.value;
    return track?.provider === "youtube" && sceneId.value !== "type"
        ? track.artworkUrl
        : undefined;
});

// The budget has to exist before any scene does: a listener whose saved
// scene is the DOM one would otherwise never get the weak-device CSS.
onMounted(() => publishGfxClass(deviceGfxBaseline()));

function fadeSceneIn(element: Element, done: () => void): void {
    if (prefersReducedMotion.value) return done();
    gsap.fromTo(
        element,
        { opacity: 0 },
        {
            opacity: 1,
            duration: 0.5,
            ease: "power2.out",
            // Hand opacity back to the stylesheet. The typographic scene
            // derives its own from the music, and a leftover inline value
            // would pin it at full brightness forever.
            clearProps: "opacity",
            onComplete: done,
        },
    );
}

function fadeSceneOut(element: Element, done: () => void): void {
    if (prefersReducedMotion.value) return done();
    gsap.to(element, {
        opacity: 0,
        duration: 0.3,
        ease: "power2.in",
        onComplete: done,
    });
}
</script>

<template>
    <!--
        Layers, back to front:
          1. the artwork-tinted base (also the fallback when WebGL is absent)
          2. the raymarched smoke, rendered opaque
          3. for a video, its thumbnail as a soft wash of light
          4. one colour-glow layer whose opacity follows the music
          5. a vignette that keeps the UI readable

        There is no blur filter, no blend mode and no grain overlay here. Each
        of those costs a full-viewport compositor pass every frame, and the
        shader already produces its own grain. The wash gets its softness
        from upscaling a tiny canvas, not from a filter.
    -->
    <div class="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div class="absolute inset-0 bg-[rgb(var(--ambient-surface))]" />

        <!--
            Lazy: three.js is fetched after the page is interactive.

            The key is the *kind* of scene, not its id, so switching between
            shader scenes never remounts the renderer — that swap is
            a material rebuild inside the field, with its own dissolve.
        -->
        <ClientOnly>
            <Transition
                mode="out-in"
                :css="false"
                @enter="fadeSceneIn"
                @leave="fadeSceneOut"
            >
                <LazyAmbientWebglField
                    v-if="usesWebgl"
                    key="webgl"
                    :variant="webglVariant"
                    :pillar-rotation="35"
                    :base-speed="0.5"
                    @ready="$emit('ready', $event)"
                />
                <LazyAmbientTypeField
                    v-else
                    key="type"
                    @ready="$emit('ready', $event)"
                />
            </Transition>
        </ClientOnly>

        <ClientOnly>
            <Transition
                enter-active-class="transition-opacity duration-700 ease-[var(--ease-out-soft)]"
                enter-from-class="opacity-0"
                leave-active-class="transition-opacity duration-500"
                leave-to-class="opacity-0"
            >
                <AmbientArtworkWash
                    v-if="washSource"
                    :src="washSource"
                    :playing="player.isPlaying.value"
                />
            </Transition>
        </ClientOnly>

        <div class="ambient-glow" />

        <!-- The vignette exists to protect the UI, so it lifts when the UI does. -->
        <div
            class="scene-veil absolute inset-0 bg-[radial-gradient(125%_95%_at_50%_-5%,rgb(5_5_8/0.3)_0%,rgb(5_5_8/0.82)_100%)]"
            :class="view.isZen.value && 'scene-veil--lifted'"
        />
        <div
            class="scene-veil absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-[rgb(4_4_6/0.94)] to-transparent"
            :class="view.isZen.value && 'scene-veil--lifted'"
        />
    </div>
</template>

<style scoped>
/*
    Both glows live in one element as two background layers: one compositor
    layer instead of two, and no `filter: blur()` anywhere. Only `opacity`
    animates, which the compositor handles without repainting the gradients.
*/
.ambient-glow {
    position: absolute;
    inset: 0;
    opacity: calc(0.22 + 0.3 * var(--ambient-energy));
    will-change: opacity;
    background-image:
        radial-gradient(
            60% 55% at 12% 6%,
            rgb(var(--ambient-primary) / 0.5),
            transparent 70%
        ),
        radial-gradient(
            55% 50% at 92% 96%,
            rgb(var(--ambient-secondary) / 0.42),
            transparent 72%
        );
}

.scene-veil {
    transition: opacity 900ms var(--ease-out-soft);
    will-change: opacity;
}

.scene-veil--lifted {
    opacity: 0.3;
}

@media (prefers-reduced-motion: reduce) {
    .ambient-glow {
        opacity: 0.32;
    }
}
</style>
