<script setup lang="ts">
import type { MusicTrack } from "#shared/types/music";
import type { TrackContext } from "~/composables/useTrackActions";

const props = defineProps<{
    track: MusicTrack;
    context?: TrackContext;
    /** Classes for the trigger — rows hide it until they are hovered. */
    triggerClass?: string;
}>();

const actions = useTrackActions();
const open = ref(false);

// Built only while open: a long list would otherwise rebuild every row's
// menu — playlists and all — on each change to the library.
const items = computed(() => (open.value ? actions.menuFor(props.track, props.context) : []));
</script>

<template>
    <UDropdownMenu
        v-model:open="open"
        :items="items"
        :content="{ align: 'end', side: 'bottom', sideOffset: 6, collisionPadding: 12 }"
        :ui="{ content: 'min-w-56 max-w-72' }"
    >
        <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-lg text-white/50 transition-[color,background-color,opacity] hover:bg-white/8 hover:text-white data-[state=open]:bg-white/10 data-[state=open]:text-white"
            :class="triggerClass"
            :aria-label="`More options for ${track.title}`"
            :title="`More options`"
        >
            <UIcon name="i-lucide-ellipsis" class="size-4" />
        </button>
    </UDropdownMenu>
</template>
