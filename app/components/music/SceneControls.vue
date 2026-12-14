<script setup lang="ts">
const { sceneId, setScene, scenes } = useScenePreference();
const open = ref(false);

const current = computed(
    () => scenes.find((scene) => scene.id === sceneId.value) ?? scenes[0]!,
);

function choose(id: (typeof scenes)[number]["id"]): void {
    setScene(id);
    open.value = false;
}

/* ------------------------------------------------------------------ */
/* Live listening                                                      */
/* ------------------------------------------------------------------ */

const player = useMusicPlayer();
const live = useLiveAudio();

/** Pointless before there is anything to play, unless it is already on. */
const showLive = computed(
    () => Boolean(player.playlist.value) || live.status.value !== "off",
);

const liveDescription = computed(() => {
    if (!live.isSupported.value) {
        return "Hear the music itself and move on every beat. Needs Chrome or Edge on a computer.";
    }
    switch (live.status.value) {
        case "requesting":
            return "Choose this tab and keep “Also share tab audio” on.";
        case "listening":
            return "Listening to this tab. Nothing leaves your device.";
        default:
            return player.provider.value === "youtube"
                ? "YouTube shares no loudness data. Share this tab's sound and the scene moves on every beat."
                : "Share this tab's sound so the scene follows every beat, not a summary of the track.";
    }
});

/**
 * Listening to silence while something plays: the share carried no sound,
 * or something downstream is muted. Not raised for our own mute — that
 * silence is expected.
 */
const liveHint = computed(() => {
    if (live.error.value) return live.error.value;
    if (
        live.isListening.value &&
        !live.isHearing.value &&
        player.isPlaying.value &&
        !player.isMuted.value &&
        player.volume.value > 0
    ) {
        return "Nothing is coming through. If the share had no sound, switch this off and share again with tab audio on.";
    }
    return null;
});
</script>

<template>
    <!--
        Nuxt UI draws its own panel (bg, ring, shadow) behind the content.
        Ours is a glass panel, so without this there are two stacked
        surfaces and the default one shows around the edge of the glass.
    -->
    <UPopover
        v-model:open="open"
        :content="{ align: 'end', sideOffset: 10 }"
        :ui="{ content: 'bg-transparent shadow-none ring-0 rounded-xl' }"
    >
        <UiIconButton
            icon="i-lucide-sparkles"
            :label="`Background: ${current.label}`"
            :pressed="open"
            :active="open"
            size="sm"
        />

        <template #content>
            <div class="glass w-64 rounded-xl p-1.5">
                <p
                    class="px-2.5 pt-1.5 pb-2 text-[10.5px] font-medium tracking-[0.16em] text-white/35 uppercase"
                >
                    Background
                </p>

                <div role="radiogroup" aria-label="Background scene">
                    <button
                        v-for="scene in scenes"
                        :key="scene.id"
                        type="button"
                        role="radio"
                        :aria-checked="scene.id === sceneId"
                        class="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-200"
                        :class="
                            scene.id === sceneId
                                ? 'bg-white/[0.08]'
                                : 'hover:bg-white/[0.045]'
                        "
                        @click="choose(scene.id)"
                    >
                        <UIcon
                            :name="scene.icon"
                            class="mt-0.5 size-4 shrink-0"
                            :class="
                                scene.id === sceneId
                                    ? 'text-[rgb(var(--ambient-accent))]'
                                    : 'text-white/45'
                            "
                        />

                        <span class="min-w-0 flex-1">
                            <span class="block text-[13px] font-medium text-white">
                                {{ scene.label }}
                            </span>
                            <span class="mt-0.5 block text-[11.5px] leading-snug text-white/40">
                                {{ scene.description }}
                            </span>
                        </span>

                        <UIcon
                            v-if="scene.id === sceneId"
                            name="i-lucide-check"
                            class="mt-0.5 size-3.5 shrink-0 text-[rgb(var(--ambient-accent))]"
                        />
                    </button>
                </div>

                <div
                    v-if="showLive"
                    class="mt-1.5 border-t border-white/[0.08] px-2.5 pt-2.5 pb-1.5"
                >
                    <div class="flex items-start gap-3">
                        <UIcon
                            name="i-lucide-audio-lines"
                            class="mt-0.5 size-4 shrink-0"
                            :class="
                                live.isListening.value
                                    ? 'text-[rgb(var(--ambient-accent))]'
                                    : 'text-white/45'
                            "
                        />

                        <span class="min-w-0 flex-1">
                            <span class="block text-[13px] font-medium text-white">
                                Live listening
                            </span>
                            <span class="mt-0.5 block text-[11.5px] leading-snug text-white/40">
                                {{ liveDescription }}
                            </span>
                        </span>

                        <USwitch
                            v-if="live.isSupported.value"
                            :model-value="live.isListening.value"
                            :loading="live.status.value === 'requesting'"
                            :disabled="live.status.value === 'requesting'"
                            size="sm"
                            class="mt-0.5"
                            aria-label="Live listening"
                            @update:model-value="live.toggle()"
                        />
                    </div>

                    <p
                        v-if="liveHint"
                        role="status"
                        class="mt-2 pl-7 text-[11px] leading-snug text-amber-200/75"
                    >
                        {{ liveHint }}
                    </p>
                </div>
            </div>
        </template>
    </UPopover>
</template>
