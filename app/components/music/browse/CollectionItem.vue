<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { MusicCollection } from "#shared/types/music";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

/** A playlist or an artist in search results: opened, not played in place. */
const props = defineProps<{ item: MusicCollection; busy?: boolean }>();
const emit = defineEmits<{ open: [] }>();

const actions = useTrackActions();
const menuOpen = ref(false);

const subtitle = computed(() => {
    if (props.item.kind === "artist") {
        return `Artist · ${props.item.subtitle ?? "their popular songs"}`;
    }
    return [
        "Playlist",
        props.item.trackCount ? `${props.item.trackCount} tracks` : null,
        props.item.subtitle,
    ]
        .filter(Boolean)
        .join(" · ");
});

const items = computed<DropdownMenuItem[][]>(() => [
    [
        { label: "Play", icon: "i-lucide-play", onSelect: () => emit("open") },
        {
            label: "Save to library",
            icon: "i-lucide-library",
            onSelect: () => void actions.saveLink(props.item.url, props.item.title),
        },
    ],
    [
        {
            label: `Open on ${MUSIC_PROVIDERS[props.item.provider].label}`,
            icon: "i-lucide-external-link",
            to: props.item.url,
            target: "_blank",
            rel: "noopener noreferrer",
        },
    ],
]);
</script>

<template>
    <li
        class="group relative grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/[0.045]"
    >
        <button
            type="button"
            class="absolute inset-0 z-0 rounded-lg"
            :aria-label="`Play ${item.kind === 'artist' ? 'the artist' : 'the playlist'} ${item.title}`"
            :disabled="busy"
            @click="emit('open')"
        />

        <div
            class="pointer-events-none relative z-10 aspect-square w-full overflow-hidden bg-white/[0.06]"
            :class="item.kind === 'artist' ? 'rounded-full' : 'rounded-md'"
        >
            <img
                v-if="item.artworkUrl"
                :src="item.artworkUrl"
                alt=""
                class="size-full object-cover"
                loading="lazy"
                decoding="async"
            />
            <div class="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100" :class="busy && 'opacity-100'">
                <UIcon
                    :name="busy ? 'i-lucide-loader-circle' : 'i-lucide-play'"
                    class="size-4 text-white"
                    :class="busy && 'animate-spin'"
                />
            </div>
        </div>

        <div class="pointer-events-none relative z-10 min-w-0">
            <p class="truncate text-[13.5px] leading-tight font-medium text-white/90">
                {{ item.title }}
            </p>
            <p class="mt-0.5 truncate text-[12px] text-white/45">{{ subtitle }}</p>
        </div>

        <UDropdownMenu
            v-model:open="menuOpen"
            :items="items"
            :content="{ align: 'end', sideOffset: 6, collisionPadding: 12 }"
            :ui="{ content: 'min-w-52' }"
        >
            <button
                type="button"
                class="relative z-10 inline-flex size-8 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-white/8 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"
                :aria-label="`More options for ${item.title}`"
            >
                <UIcon name="i-lucide-ellipsis" class="size-4" />
            </button>
        </UDropdownMenu>
    </li>
</template>
