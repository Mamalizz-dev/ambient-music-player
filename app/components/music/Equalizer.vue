<script setup lang="ts">
withDefaults(defineProps<{ playing?: boolean }>(), { playing: true });
</script>

<template>
    <!-- Four bars, decorative: this reflects playback state, not audio. -->
    <span class="flex h-3.5 items-end gap-[2px]" aria-hidden="true">
        <span
            v-for="bar in 4"
            :key="bar"
            class="w-[2px] rounded-full bg-[rgb(var(--ambient-accent))]"
            :class="playing ? 'eq-bar' : 'h-[3px] opacity-50'"
            :style="playing ? { animationDelay: `${bar * 130}ms` } : undefined"
        />
    </span>
</template>

<style scoped>
.eq-bar {
    height: 100%;
    animation: eq 1.05s ease-in-out infinite alternate;
    transform-origin: bottom;
}

@keyframes eq {
    0% {
        transform: scaleY(0.22);
    }
    100% {
        transform: scaleY(1);
    }
}

@media (prefers-reduced-motion: reduce) {
    .eq-bar {
        animation: none;
        transform: scaleY(0.5);
    }
}
</style>
