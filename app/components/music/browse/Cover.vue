<script setup lang="ts">
import type { MusicTrack } from "#shared/types/music";

/**
 * A playlist's cover, made from its tracks: four covers in a grid once
 * there are four different ones, otherwise the first.
 */
const props = withDefaults(
    defineProps<{ tracks: MusicTrack[]; icon?: string; liked?: boolean }>(),
    { icon: "i-lucide-list-music", liked: false },
);

const covers = computed(() => {
    const unique: string[] = [];
    for (const track of props.tracks) {
        if (track.artworkUrl && !unique.includes(track.artworkUrl)) unique.push(track.artworkUrl);
        if (unique.length === 4) break;
    }
    return unique;
});
</script>

<template>
    <div
        class="relative aspect-square w-full overflow-hidden rounded-md"
        :class="
            liked
                ? 'bg-gradient-to-br from-[rgb(var(--ambient-accent)/0.85)] to-[rgb(var(--ambient-accent)/0.25)]'
                : 'bg-white/[0.06]'
        "
    >
        <div v-if="liked" class="flex size-full items-center justify-center">
            <UIcon name="i-brand-heart-filled" class="size-[45%] text-white" />
        </div>
        <div v-else-if="covers.length === 4" class="grid size-full grid-cols-2 grid-rows-2">
            <img
                v-for="url in covers"
                :key="url"
                :src="url"
                alt=""
                class="size-full object-cover"
                loading="lazy"
                decoding="async"
            />
        </div>
        <img
            v-else-if="covers.length"
            :src="covers[0]"
            alt=""
            class="size-full object-cover"
            loading="lazy"
            decoding="async"
        />
        <div v-else class="flex size-full items-center justify-center">
            <UIcon :name="icon" class="size-[40%] text-white/30" />
        </div>
    </div>
</template>
