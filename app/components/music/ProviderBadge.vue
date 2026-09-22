<script setup lang="ts">
import type { MusicProviderId } from "#shared/types/music";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

const props = withDefaults(
    defineProps<{ provider: MusicProviderId; href?: string; compact?: boolean }>(),
    { compact: false },
);

const definition = computed(() => MUSIC_PROVIDERS[props.provider]);
</script>

<template>
    <component
        :is="href ? 'a' : 'span'"
        :href="href"
        :target="href ? '_blank' : undefined"
        :rel="href ? 'noopener noreferrer' : undefined"
        class="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-[0.08em] uppercase transition-colors"
        :class="[
            definition.badgeClass,
            href && 'hover:text-white',
        ]"
    >
        <UIcon :name="definition.icon" class="size-3.5" />
        <span v-if="!compact">{{ definition.label }}</span>
        <UIcon v-if="href" name="i-lucide-arrow-up-right" class="size-3 opacity-60" />
    </component>
</template>
