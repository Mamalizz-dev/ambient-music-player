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
            </div>
        </template>
    </UPopover>
</template>
