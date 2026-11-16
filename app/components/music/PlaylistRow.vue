<script setup lang="ts">
import type { MusicTrack } from "#shared/types/music";
import { formatDuration } from "~/utils/format";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

const props = defineProps<{
    track: MusicTrack;
    index: number;
    isActive: boolean;
    isPlaying: boolean;
    /** Column template, owned by the list so header and rows cannot drift. */
    gridClass: string;
    showAlbum: boolean;
}>();

defineEmits<{ play: [] }>();

const actionLabel = computed(() => {
    if (!props.track.playable) {
        return `${props.track.title} by ${props.track.artist} — ${props.track.unavailableReason ?? "unavailable"}`;
    }
    if (props.isActive && props.isPlaying) return `Pause ${props.track.title}`;
    return `Play ${props.track.title} by ${props.track.artist}`;
});
</script>

<template>
    <li
        class="group relative grid items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-200 md:gap-4 md:px-3"
        :class="[
            gridClass,
            isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]',
            !track.playable && 'opacity-45',
        ]"
        :aria-current="isActive ? 'true' : undefined"
    >
        <!--
            A stretched button covers the row so the whole thing is one
            target, while the provider link above it stays independently
            reachable — nesting them would be invalid.
        -->
        <button
            type="button"
            class="absolute inset-0 z-0 rounded-lg"
            :aria-label="actionLabel"
            :disabled="!track.playable"
            @click="$emit('play')"
        />

        <!-- Index / state -->
        <div
            class="pointer-events-none relative z-10 flex h-5 items-center justify-center"
        >
            <MusicEqualizer v-if="isActive && isPlaying" />
            <UIcon
                v-else-if="!track.playable"
                name="i-lucide-ban"
                class="size-3.5 text-white/35"
            />
            <template v-else>
                <span
                    class="tabular text-[13px] transition-opacity group-hover:opacity-0"
                    :class="isActive ? 'text-[rgb(var(--ambient-accent))]' : 'text-white/35'"
                >
                    {{ index + 1 }}
                </span>
                <UIcon
                    name="i-lucide-play"
                    class="absolute size-3.5 text-white opacity-0 transition-opacity group-hover:opacity-100"
                />
            </template>
        </div>

        <!-- Artwork -->
        <div
            class="pointer-events-none relative z-10 aspect-square w-full overflow-hidden rounded-[5px] bg-white/[0.06]"
        >
            <img
                v-if="track.artworkUrl"
                :src="track.artworkUrl"
                :alt="`Cover art for ${track.title}`"
                class="size-full object-cover"
                loading="lazy"
                decoding="async"
            />
            <div v-else class="flex size-full items-center justify-center">
                <UIcon name="i-lucide-music" class="size-3.5 text-white/25" />
            </div>
        </div>

        <!-- Title / artist -->
        <div class="pointer-events-none relative z-10 min-w-0">
            <p
                class="truncate text-[14px] leading-tight font-medium transition-colors"
                :class="isActive ? 'text-[rgb(var(--ambient-accent))]' : 'text-white/90'"
            >
                {{ track.title }}
            </p>
            <p class="mt-0.5 truncate text-[12.5px] text-white/45">
                {{ track.artist }}
                <span v-if="!track.playable && track.unavailableReason">
                    · {{ track.unavailableReason }}
                </span>
            </p>
        </div>

        <!-- Album: desktop only, and only when the playlist has any -->
        <p
            v-if="showAlbum"
            class="pointer-events-none relative z-10 hidden truncate text-[13px] text-white/40 md:block"
        >
            {{ track.album ?? "" }}
        </p>

        <!-- Duration, replaced by the provider link on hover -->
        <div class="relative z-10 flex items-center justify-end">
            <span
                class="tabular text-[12.5px] text-white/40 transition-opacity group-hover:opacity-0"
            >
                {{ formatDuration(track.durationMs) }}
            </span>
            <a
                v-if="track.externalUrl"
                :href="track.externalUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="absolute right-0 rounded p-1 text-white/45 opacity-0 transition-opacity group-hover:opacity-100 hover:text-white focus-visible:opacity-100"
                :aria-label="`Open ${track.title} on ${MUSIC_PROVIDERS[track.provider].label}`"
            >
                <UIcon name="i-lucide-arrow-up-right" class="size-4" />
            </a>
        </div>
    </li>
</template>
