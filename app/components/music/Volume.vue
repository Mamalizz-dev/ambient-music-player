<script setup lang="ts">
import { clamp } from "~/utils/format";

const player = useMusicPlayer();
const rail = useTemplateRef<HTMLDivElement>("rail");
const isDragging = ref(false);

const level = computed(() => (player.isMuted.value ? 0 : player.volume.value));

const icon = computed(() => {
    if (player.isMuted.value || level.value === 0) return "i-lucide-volume-x";
    if (level.value < 0.34) return "i-lucide-volume";
    if (level.value < 0.7) return "i-lucide-volume-1";
    return "i-lucide-volume-2";
});

function paint(value: number): void {
    rail.value?.style.setProperty("--level", value.toFixed(4));
}

// Paint on every pointer move, but only commit to the store at a sane rate:
// the visual stays perfectly smooth without re-rendering the player bar.
const commit = useThrottleFn((value: number) => player.setVolume(value), 60);

function valueFromPointer(event: PointerEvent): number {
    const bounds = rail.value?.getBoundingClientRect();
    if (!bounds?.width) return level.value;
    return clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
}

function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    isDragging.value = true;
    rail.value?.setPointerCapture(event.pointerId);

    const value = valueFromPointer(event);
    paint(value);
    player.setVolume(value);
    event.preventDefault();
}

function onPointerMove(event: PointerEvent): void {
    if (!isDragging.value) return;
    const value = valueFromPointer(event);
    paint(value);
    void commit(value);
}

function endDrag(event: PointerEvent): void {
    if (!isDragging.value) return;
    isDragging.value = false;
    rail.value?.releasePointerCapture?.(event.pointerId);
    player.setVolume(valueFromPointer(event));
}

function onKeydown(event: KeyboardEvent): void {
    const step = 0.05;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        player.setVolume(player.volume.value + step);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        player.setVolume(player.volume.value - step);
    } else {
        return;
    }
    event.preventDefault();
    event.stopPropagation();
}

watch(level, paint);
onMounted(() => paint(level.value));
</script>

<template>
    <div class="group/volume flex items-center gap-2">
        <UiIconButton
            :icon="icon"
            :label="player.isMuted.value ? 'Unmute' : 'Mute'"
            :pressed="player.isMuted.value"
            size="sm"
            @click="player.toggleMute()"
        />

        <div
            ref="rail"
            role="slider"
            tabindex="0"
            aria-label="Volume"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="Math.round(level * 100)"
            :aria-valuetext="`${Math.round(level * 100)} percent`"
            class="relative h-5 w-24 cursor-pointer touch-none select-none"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="endDrag"
            @pointercancel="endDrag"
            @keydown="onKeydown"
        >
            <div
                class="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-white/12"
            >
                <div
                    class="h-full origin-left rounded-full bg-white/70 transition-colors group-hover/volume:bg-white"
                    style="transform: scaleX(var(--level, 0.8))"
                />
            </div>
            <div
                class="pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 transition-opacity duration-200 group-hover/volume:opacity-100 group-focus-within/volume:opacity-100"
                style="left: calc(var(--level, 0.8) * 100%)"
            />
        </div>
    </div>
</template>
