<script setup lang="ts">
import { useSmokeScene, type SmokeSceneControls } from "~/composables/useSmokeScene";

const props = withDefaults(
    defineProps<{ pillarRotation?: number; baseSpeed?: number }>(),
    { pillarRotation: 35, baseSpeed: 0.5 },
);

const emit = defineEmits<{ ready: [controls: SmokeSceneControls] }>();

const container = useTemplateRef<HTMLDivElement>("container");

const controls = useSmokeScene(container, {
    pillarRotation: props.pillarRotation,
    baseSpeed: props.baseSpeed,
});

onMounted(() => emit("ready", controls));
</script>

<template>
    <div
        ref="container"
        class="absolute inset-0 transition-opacity duration-1000"
        :class="controls.isSupported.value ? 'opacity-100' : 'opacity-0'"
        aria-hidden="true"
    />
</template>
