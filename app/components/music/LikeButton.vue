<script setup lang="ts">
import type { MusicTrack } from "#shared/types/music";

const props = withDefaults(
    defineProps<{ track: MusicTrack | null; size?: "sm" | "md" }>(),
    { size: "sm" },
);

const library = useLibrary();
const actions = useTrackActions();

// Storage is only read after hydration; until then nothing is liked, which
// is also exactly what the server rendered.
onMounted(() => library.ensureLoaded());

const liked = computed(() => library.isLiked(props.track));
</script>

<template>
    <UiIconButton
        :icon="liked ? 'i-brand-heart-filled' : 'i-lucide-heart'"
        :label="liked ? 'Remove from Liked songs' : 'Add to Liked songs'"
        :pressed="liked"
        :disabled="!track"
        :icon-class="liked ? 'text-[rgb(var(--ambient-accent))]' : undefined"
        :size="size"
        @click="track && actions.toggleLike(track)"
    />
</template>
