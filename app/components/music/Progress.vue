<script setup lang="ts">
import { clamp, describeDuration, formatDuration } from "~/utils/format";

/**
 * The playhead.
 *
 * The moving parts are written straight to a CSS custom property from a
 * requestAnimationFrame loop — Vue never re-renders while a track plays.
 * Only the two time labels are reactive, and the store updates those at most
 * once per second.
 */
const player = useMusicPlayer();

const rail = useTemplateRef<HTMLDivElement>("rail");

const isScrubbing = ref(false);
/** Reactive only so the left-hand label can follow the drag. */
const scrubMs = ref(0);
let scrubRatio = 0;

const durationMs = computed(() => player.durationMs.value);
const hasDuration = computed(() => durationMs.value > 0);

const displayedMs = computed(() =>
    isScrubbing.value ? scrubMs.value : player.positionMs.value,
);

function paint(ratio: number): void {
    rail.value?.style.setProperty("--progress", ratio.toFixed(5));
}

const ticker = useRafFn(
    () => {
        if (isScrubbing.value) return;
        paint(
            hasDuration.value
                ? clamp(player.getPositionMs() / durationMs.value, 0, 1)
                : 0,
        );
    },
    { immediate: false },
);

watch(
    () => player.isPlaying.value,
    (playing) => (playing ? ticker.resume() : ticker.pause()),
    { immediate: true },
);

// Covers pause, seek and track changes, when the loop is not running.
watch([() => player.positionMs.value, durationMs], () => {
    if (player.isPlaying.value || isScrubbing.value) return;
    paint(hasDuration.value ? clamp(player.positionMs.value / durationMs.value, 0, 1) : 0);
});

/* ------------------------------------------------------------------ */
/* Pointer scrubbing                                                   */
/* ------------------------------------------------------------------ */

function ratioFromPointer(event: PointerEvent): number {
    const bounds = rail.value?.getBoundingClientRect();
    if (!bounds?.width) return 0;
    return clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
}

function updateScrub(event: PointerEvent): void {
    scrubRatio = ratioFromPointer(event);
    paint(scrubRatio);

    const next = scrubRatio * durationMs.value;
    // Same trick as the store: the label only needs whole seconds.
    if (Math.floor(next / 1000) !== Math.floor(scrubMs.value / 1000)) {
        scrubMs.value = next;
    }
}

function onPointerDown(event: PointerEvent): void {
    if (!hasDuration.value || event.button !== 0) return;

    isScrubbing.value = true;
    scrubMs.value = player.positionMs.value;
    rail.value?.setPointerCapture(event.pointerId);
    updateScrub(event);
    event.preventDefault();
}

function onPointerMove(event: PointerEvent): void {
    if (!isScrubbing.value) return;
    updateScrub(event);
}

function endScrub(event: PointerEvent): void {
    if (!isScrubbing.value) return;

    isScrubbing.value = false;
    rail.value?.releasePointerCapture?.(event.pointerId);
    void player.seek(scrubRatio * durationMs.value);
}

/* ------------------------------------------------------------------ */
/* Keyboard                                                            */
/* ------------------------------------------------------------------ */

function onKeydown(event: KeyboardEvent): void {
    if (!hasDuration.value) return;

    const step = event.shiftKey ? 30_000 : 5000;

    switch (event.key) {
        case "ArrowRight":
            void player.nudge(step);
            break;
        case "ArrowLeft":
            void player.nudge(-step);
            break;
        case "Home":
            void player.seek(0);
            break;
        case "End":
            void player.seek(durationMs.value);
            break;
        default:
            return;
    }

    // The global shortcuts would otherwise seek a second time.
    event.preventDefault();
    event.stopPropagation();
}

onBeforeUnmount(() => ticker.pause());
</script>

<template>
    <div class="group/progress flex w-full items-center gap-3">
        <span class="tabular w-10 shrink-0 text-right text-[11px] text-white/45">
            {{ formatDuration(displayedMs) }}
        </span>

        <div
            ref="rail"
            role="slider"
            tabindex="0"
            :aria-label="'Seek'"
            :aria-valuemin="0"
            :aria-valuemax="Math.round(durationMs / 1000)"
            :aria-valuenow="Math.round(displayedMs / 1000)"
            :aria-valuetext="`${describeDuration(displayedMs)} of ${describeDuration(durationMs)}`"
            :aria-disabled="!hasDuration"
            class="relative isolate h-5 flex-1 cursor-pointer touch-none select-none"
            :class="!hasDuration && 'pointer-events-none opacity-50'"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="endScrub"
            @pointercancel="endScrub"
            @keydown="onKeydown"
        >
            <!-- Track -->
            <div
                class="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-white/12 transition-[height] duration-200 ease-[var(--ease-out-soft)] group-hover/progress:h-[5px]"
                :class="isScrubbing && 'h-[5px]'"
            >
                <!--
                    scaleX rather than width: the browser can composite this
                    without a layout pass on every frame.
                -->
                <div
                    class="h-full origin-left rounded-full bg-white/90"
                    style="transform: scaleX(var(--progress, 0))"
                />
            </div>

            <!-- Thumb -->
            <div
                class="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_2px_10px_rgb(0_0_0/0.6)] transition-opacity duration-200"
                :class="
                    isScrubbing
                        ? 'opacity-100'
                        : 'opacity-0 group-hover/progress:opacity-100 group-focus-within/progress:opacity-100'
                "
                style="left: calc(var(--progress, 0) * 100%)"
            />
        </div>

        <span class="tabular w-10 shrink-0 text-[11px] text-white/45">
            {{ formatDuration(durationMs) }}
        </span>
    </div>
</template>
