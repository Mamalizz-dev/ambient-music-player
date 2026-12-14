<script setup lang="ts">
import type { MusicTrack } from "#shared/types/music";
import type { TrackContext } from "~/composables/useTrackActions";
import { formatDuration } from "~/utils/format";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

const props = withDefaults(
    defineProps<{
        track: MusicTrack;
        context?: TrackContext;
        /** A small mark per row, for lists that mix providers. */
        showProvider?: boolean;
        /** Replaces the duration — a play count, a time. */
        meta?: string;
    }>(),
    { showProvider: false },
);

defineEmits<{ play: [] }>();

const player = useMusicPlayer();

/** This exact song is what the player holds, wherever the row lives. */
const isCurrent = computed(() => player.currentTrack.value?.id === props.track.id);
const isPlayingHere = computed(() => isCurrent.value && player.isPlaying.value);

const actionLabel = computed(() => {
    if (!props.track.playable) {
        return `${props.track.title} by ${props.track.artist} — ${props.track.unavailableReason ?? "unavailable"}`;
    }
    return `Play ${props.track.title} by ${props.track.artist}`;
});
</script>

<template>
    <li
        class="group relative grid items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-200"
        :class="[
            $slots.leading
                ? 'grid-cols-[auto_2.75rem_minmax(0,1fr)_auto]'
                : 'grid-cols-[2.75rem_minmax(0,1fr)_auto]',
            isCurrent ? 'bg-white/[0.07]' : 'hover:bg-white/[0.045]',
            !track.playable && 'opacity-45',
        ]"
    >
        <!-- A stretched button: the whole row is one target. -->
        <button
            type="button"
            class="absolute inset-0 z-0 rounded-lg"
            :aria-label="actionLabel"
            :aria-current="isCurrent ? 'true' : undefined"
            :disabled="!track.playable"
            @click="$emit('play')"
        />

        <div v-if="$slots.leading" class="relative z-10 flex items-center">
            <slot name="leading" />
        </div>

        <div
            class="pointer-events-none relative z-10 aspect-square w-full overflow-hidden rounded-md bg-white/[0.06]"
        >
            <img
                v-if="track.artworkUrl"
                :src="track.artworkUrl"
                alt=""
                class="size-full object-cover"
                loading="lazy"
                decoding="async"
            />
            <div v-else class="flex size-full items-center justify-center">
                <UIcon name="i-lucide-music" class="size-3.5 text-white/25" />
            </div>

            <div
                class="absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity"
                :class="isPlayingHere ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
            >
                <MusicEqualizer v-if="isPlayingHere" />
                <UIcon v-else-if="track.playable" name="i-lucide-play" class="size-4 text-white" />
            </div>
        </div>

        <div class="pointer-events-none relative z-10 min-w-0">
            <p
                class="truncate text-[13.5px] leading-tight font-medium"
                :class="isCurrent ? 'text-[rgb(var(--ambient-accent))]' : 'text-white/90'"
            >
                {{ track.title }}
            </p>
            <p class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-white/45">
                <UIcon
                    v-if="showProvider"
                    :name="MUSIC_PROVIDERS[track.provider].icon"
                    class="size-3 shrink-0"
                    :class="MUSIC_PROVIDERS[track.provider].badgeClass"
                    :aria-label="MUSIC_PROVIDERS[track.provider].label"
                />
                <span class="truncate">
                    {{ track.artist }}
                    <template v-if="!track.playable && track.unavailableReason">
                        · {{ track.unavailableReason }}
                    </template>
                </span>
            </p>
        </div>

        <div class="relative z-10 flex items-center gap-1">
            <span class="tabular pointer-events-none text-[12px] text-white/40">
                {{ meta ?? formatDuration(track.durationMs) }}
            </span>
            <MusicTrackMenu
                :track="track"
                :context="context"
                trigger-class="md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"
            />
        </div>
    </li>
</template>
