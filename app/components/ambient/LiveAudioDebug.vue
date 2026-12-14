<script setup lang="ts">
import type { LiveAudioFrame, LiveBeat } from "~/utils/music/liveAudio";

/**
 * Development aid for tuning live listening. Append `?visualizerDebug=1`
 * while running `bun run dev`.
 *
 * Shows what the detector decides, not just what it hears: the filterbank,
 * the novelty curve against its adaptive threshold, every confirmed beat
 * (tall = kick), loudness against its floor and ceiling, and the three tone
 * signals. Beats per minute is counted over the last ten seconds — on music
 * it should sit near the tempo or a simple multiple of it.
 *
 * Canvas only, fed by the analyser's own frames, so it adds nothing to Vue's
 * reactivity graph and does not distort what it measures.
 */
const live = useLiveAudio();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");

const WIDTH = 300;
const HEIGHT = 220;
/** Four seconds at 60 frames a second. */
const HISTORY = 240;

const novelty = new Float32Array(HISTORY);
const threshold = new Float32Array(HISTORY);
/** 0 none, otherwise strength; negative marks a kick. */
const beats = new Float32Array(HISTORY);
let head = 0;
let pendingBeat = 0;
const beatTimes: number[] = [];

function push(frame: Readonly<LiveAudioFrame>): void {
    novelty[head] = frame.novelty;
    threshold[head] = frame.threshold;
    beats[head] = pendingBeat;
    pendingBeat = 0;
    head = (head + 1) % HISTORY;
}

function draw(frame: Readonly<LiveAudioFrame>): void {
    const element = canvas.value;
    const context = element?.getContext("2d");
    if (!element || !context) return;

    const ratio = window.devicePixelRatio || 1;
    if (element.width !== WIDTH * ratio) {
        element.width = WIDTH * ratio;
        element.height = HEIGHT * ratio;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.font = "10px 'Geist Mono', ui-monospace, monospace";

    // 1. Filterbank, scaled to the loudest recent band.
    const bands = frame.bands;
    const top = Math.max(...bands);
    const barWidth = WIDTH / bands.length;
    context.fillStyle = "rgba(255,255,255,.55)";
    for (let i = 0; i < bands.length; i++) {
        const height = Math.max(0, (bands[i]! - (top - 60)) / 60) * 56;
        context.fillRect(i * barWidth + 1, 60 - height, barWidth - 2, height);
    }

    // 2. Novelty against threshold, oldest on the left.
    const scale = Math.max(4, ...threshold) * 1.6;
    const y = (value: number) => 140 - Math.min(1, value / scale) * 70;
    context.strokeStyle = "rgba(255,255,255,.8)";
    context.beginPath();
    for (let i = 0; i < HISTORY; i++) {
        const index = (head + i) % HISTORY;
        const x = (i / HISTORY) * WIDTH;
        if (i === 0) context.moveTo(x, y(novelty[index]!));
        else context.lineTo(x, y(novelty[index]!));
    }
    context.stroke();

    context.strokeStyle = "rgba(251,191,36,.8)";
    context.beginPath();
    for (let i = 0; i < HISTORY; i++) {
        const index = (head + i) % HISTORY;
        const x = (i / HISTORY) * WIDTH;
        if (i === 0) context.moveTo(x, y(threshold[index]!));
        else context.lineTo(x, y(threshold[index]!));
    }
    context.stroke();

    for (let i = 0; i < HISTORY; i++) {
        const mark = beats[(head + i) % HISTORY]!;
        if (!mark) continue;
        const x = (i / HISTORY) * WIDTH;
        const kick = mark < 0;
        // Canvas cannot read CSS variables, so the accent is spelled out.
        context.fillStyle = kick ? "#a78bfa" : "rgba(255,255,255,.6)";
        const height = (kick ? 18 : 9) * (0.5 + Math.abs(mark) * 0.5);
        context.fillRect(x - 1, 70, 2, height);
    }

    // 3. Meters: level 0 → 1, tone −1 → 1 around the centre.
    const meter = (label: string, value: number, row: number, signed: boolean) => {
        const yRow = 152 + row * 14;
        context.fillStyle = "rgba(255,255,255,.45)";
        context.fillText(label, 0, yRow + 8);
        context.fillStyle = "rgba(255,255,255,.08)";
        context.fillRect(48, yRow, WIDTH - 96, 9);
        context.fillStyle = "rgba(255,255,255,.75)";
        const span = WIDTH - 96;
        if (signed) {
            const mid = 48 + span / 2;
            context.fillRect(Math.min(mid, mid + (value * span) / 2), yRow, Math.abs((value * span) / 2), 9);
        } else {
            context.fillRect(48, yRow, value * span, 9);
        }
        context.fillStyle = "rgba(255,255,255,.55)";
        context.fillText(value.toFixed(2), WIDTH - 40, yRow + 8);
    };
    meter("level", frame.level, 0, false);
    meter("bass", frame.bass, 1, true);
    meter("mid", frame.mid, 2, true);
    meter("treble", frame.treble, 3, true);

    // 4. Numbers.
    const now = performance.now();
    while (beatTimes.length && now - beatTimes[0]! > 10_000) beatTimes.shift();
    context.fillStyle = "rgba(255,255,255,.6)";
    context.fillText(
        `${frame.loudnessDb.toFixed(1)} dBFS  floor ${frame.floorDb.toFixed(1)}  ceil ${frame.ceilingDb.toFixed(1)}`,
        0,
        212,
    );
    context.fillText(
        `${beatTimes.length * 6}/min  ${frame.audible ? "audible" : "silent"}`,
        WIDTH - 110,
        212,
    );
}

let stopFrames: (() => void) | null = null;
let stopBeats: (() => void) | null = null;

onMounted(() => {
    stopFrames = live.onFrame((frame) => {
        push(frame);
        draw(frame);
    });
    stopBeats = live.onBeat((beat: LiveBeat) => {
        pendingBeat = beat.kick ? -beat.strength : beat.strength;
        beatTimes.push(beat.at);
    });
});

onBeforeUnmount(() => {
    stopFrames?.();
    stopBeats?.();
});
</script>

<template>
    <aside class="live-audio-debug" aria-label="Live listening debug">
        <p class="mb-1.5 flex items-center justify-between font-semibold text-white/80">
            <span>Live listening</span>
            <span class="font-normal text-white/45">{{ live.status.value }}</span>
        </p>
        <canvas
            v-show="live.isListening.value"
            ref="canvas"
            :style="{ width: `${WIDTH}px`, height: `${HEIGHT}px` }"
        />
        <p v-if="!live.isListening.value" class="text-white/45">
            Turn on Live listening from the background menu.
        </p>
    </aside>
</template>

<style scoped>
.live-audio-debug {
    position: fixed;
    top: 5rem;
    right: 1rem;
    z-index: 60;
    padding: 0.7rem;
    border: 1px solid rgb(255 255 255 / 0.12);
    border-radius: 0.75rem;
    background: rgb(5 5 8 / 0.9);
    font: 10px/1.35 "Geist Mono", ui-monospace, monospace;
    pointer-events: none;
}
</style>
