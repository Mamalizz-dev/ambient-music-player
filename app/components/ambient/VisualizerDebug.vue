<script setup lang="ts">
import { AUDIO_BANDS } from "~/utils/music/audioAnalysis";

const capture = useYouTubeCapture();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const route = useRoute();
const visible = computed(
    () => import.meta.dev && route.query.visualizerDebug === "1" && capture.active.value,
);

function draw(): void {
    const element = canvas.value;
    const spectrum = capture.getSpectrum();
    if (!element || !spectrum || !visible.value) return;

    const context = element.getContext("2d");
    if (!context) return;
    const width = element.width;
    const height = element.height;
    context.clearRect(0, 0, width, height);
    context.fillStyle = "rgba(255,255,255,.7)";
    const step = width / spectrum.length;
    for (let index = 0; index < spectrum.length; index++) {
        context.fillRect(index * step, height, Math.max(1, step), -spectrum[index]! * height);
    }
}

watch(
    () => capture.revision.value,
    () => nextTick(draw),
);

const bandRows = computed(() => {
    void capture.revision.value;
    return AUDIO_BANDS.map((band) => ({
        ...band,
        value: capture.analysis.value.bands[band.id].rms,
        peak: capture.analysis.value.bands[band.id].peak,
    }));
});

onMounted(() => {
    const timer = window.setInterval(draw, 50);
    onBeforeUnmount(() => window.clearInterval(timer));
});
</script>

<template>
    <aside v-if="visible" class="visualizer-debug" aria-label="Visualizer debug">
        <p class="mb-1 font-semibold">FFT debug</p>
        <canvas ref="canvas" width="260" height="48" />
        <div class="grid grid-cols-2 gap-x-3 gap-y-0.5">
            <span v-for="row in bandRows" :key="row.id">
                {{ row.label }} {{ row.value.toFixed(2) }} / {{ row.peak.toFixed(2) }}
            </span>
        </div>
        <p class="mt-1">
            energy {{ capture.analysis.value.energy.toFixed(2) }}
            · flux {{ capture.analysis.value.flux.toFixed(2) }}
            · kick {{ capture.analysis.value.kick.toFixed(2) }}
            · snare {{ capture.analysis.value.snare.toFixed(2) }}
            · hats {{ capture.analysis.value.hiHat.toFixed(2) }}
            · onset {{ capture.analysis.value.onset.toFixed(2) }}
            · drop {{ capture.analysis.value.drop.toFixed(2) }}
        </p>
    </aside>
</template>

<style scoped>
.visualizer-debug {
    position: fixed;
    right: 1rem;
    bottom: 1rem;
    z-index: 50;
    width: 18rem;
    padding: 0.65rem;
    border: 1px solid rgb(255 255 255 / 0.15);
    border-radius: 0.6rem;
    background: rgb(5 5 8 / 0.88);
    color: rgb(255 255 255 / 0.7);
    font: 10px/1.35 "Geist Mono", monospace;
    pointer-events: none;
}

canvas {
    display: block;
    width: 100%;
    height: 3rem;
    margin-bottom: 0.35rem;
    background: rgb(255 255 255 / 0.05);
}
</style>
