<script setup lang="ts">
withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });

const player = useMusicPlayer();

const repeatIcon = computed(() =>
    player.repeatMode.value === "one" ? "i-lucide-repeat-1" : "i-lucide-repeat",
);

const repeatLabel = computed(
    () =>
        ({
            off: "Repeat off",
            all: "Repeat playlist",
            one: "Repeat track",
        })[player.repeatMode.value],
);

const playIcon = computed(() => (player.isPlaying.value ? "i-lucide-pause" : "i-lucide-play"));
</script>

<template>
    <div class="flex items-center" :class="compact ? 'gap-1' : 'gap-2 sm:gap-3'">
        <UiIconButton
            v-if="!compact"
            icon="i-lucide-shuffle"
            :label="player.isShuffleEnabled.value ? 'Shuffle on' : 'Shuffle off'"
            :active="player.isShuffleEnabled.value"
            :pressed="player.isShuffleEnabled.value"
            size="sm"
            @click="player.toggleShuffle()"
        />

        <UiIconButton
            icon="i-lucide-skip-back"
            label="Previous track"
            size="sm"
            @click="player.previous()"
        />

        <UiIconButton
            :icon="playIcon"
            :label="player.isPlaying.value ? 'Pause' : 'Play'"
            :loading="player.isTrackLoading.value"
            :disabled="!player.currentTrack.value"
            variant="solid"
            :size="compact ? 'md' : 'lg'"
            @click="player.togglePlay()"
        />

        <UiIconButton
            icon="i-lucide-skip-forward"
            label="Next track"
            size="sm"
            @click="player.next()"
        />

        <UiIconButton
            v-if="!compact"
            :icon="repeatIcon"
            :label="repeatLabel"
            :active="player.repeatMode.value !== 'off'"
            size="sm"
            @click="player.cycleRepeat()"
        />
    </div>
</template>
