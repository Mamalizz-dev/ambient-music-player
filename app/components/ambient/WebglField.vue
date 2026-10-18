<script setup lang="ts">
import gsap from "gsap";
import {
    useAmbientField,
    type AmbientSceneControls,
} from "~/composables/useAmbientField";
import type { WebglSceneId } from "~/utils/ambient/shaders";

const props = withDefaults(
    defineProps<{
        variant?: WebglSceneId;
        pillarRotation?: number;
        baseSpeed?: number;
    }>(),
    { variant: "smoke", pillarRotation: 35, baseSpeed: 0.5 },
);

const emit = defineEmits<{ ready: [controls: AmbientSceneControls] }>();

const container = useTemplateRef<HTMLDivElement>("container");
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const controls = useAmbientField(container, {
    pillarRotation: props.pillarRotation,
    baseSpeed: props.baseSpeed,
    variant: props.variant,
});

/*
   Swapping shaders dissolves rather than cuts, and the swap happens while
   the canvas is invisible. Only this element's opacity animates, and the GL
   context is reused, so changing scene costs no context creation and no
   second renderer running alongside the first.
*/
let swap: gsap.core.Timeline | null = null;

watch(
    () => props.variant,
    (next) => {
        const element = container.value;
        if (!element || prefersReducedMotion.value) {
            controls.setVariant(next);
            return;
        }

        // Kill the timeline itself, not just its tweens. `killTweensOf`
        // leaves a superseded timeline's callbacks queued, and that callback
        // would apply an older variant after a newer one had already landed.
        swap?.kill();

        swap = gsap
            .timeline({ onComplete: () => (swap = null) })
            .to(element, { opacity: 0, duration: 0.22, ease: "power2.in" })
            // Read the live prop rather than the captured value, so the swap
            // always resolves to whatever was chosen most recently.
            .add(() => controls.setVariant(props.variant))
            .to(element, {
                opacity: 1,
                duration: 0.45,
                ease: "power2.out",
                clearProps: "opacity",
            });
    },
);

onMounted(() => emit("ready", controls));

onBeforeUnmount(() => {
    swap?.kill();
    swap = null;
});
</script>

<template>
    <div
        ref="container"
        class="absolute inset-0 transition-opacity duration-1000"
        :class="controls.isSupported.value ? 'opacity-100' : 'opacity-0'"
        aria-hidden="true"
    />
</template>
