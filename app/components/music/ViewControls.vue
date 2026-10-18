<script setup lang="ts">
const view = usePlayerView();
</script>

<template>
    <div class="flex items-center gap-1">
        <MusicSceneControls />

        <UiIconButton
            :icon="view.isZen.value ? 'i-lucide-eye' : 'i-lucide-eye-off'"
            :label="view.isZen.value ? 'Show the player' : 'Hide everything but the scene'"
            :pressed="view.isZen.value"
            :active="view.isZen.value"
            size="sm"
            @click="view.toggleZen()"
        />

        <UiIconButton
            v-if="view.isFullscreenSupported.value"
            :icon="view.isFullscreen.value ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
            :label="view.isFullscreen.value ? 'Leave fullscreen' : 'Enter fullscreen'"
            :pressed="view.isFullscreen.value"
            size="sm"
            @click="view.toggleFullscreen()"
        />
    </div>
</template>
