<script setup lang="ts">
/** The one text prompt — names and links — answered through `usePlaylistPrompt`. */
const prompt = usePlaylistPrompt();
const value = ref("");

const request = computed(() => prompt.request.value);

watch(
    () => request.value?.id,
    () => {
        value.value = request.value?.initial ?? "";
    },
    { immediate: true },
);

const open = computed({
    get: () => Boolean(request.value),
    set: (next) => {
        if (!next) prompt.answer(null);
    },
});

function submit(): void {
    if (!value.value.trim()) return;
    prompt.answer(value.value);
}
</script>

<template>
    <UModal
        v-model:open="open"
        :title="request?.title ?? ''"
        :description="request?.description"
        :ui="{ content: 'max-w-md', footer: 'justify-end' }"
    >
        <template #body>
            <form id="prompt-form" @submit.prevent="submit">
                <label class="mb-2 block text-[13px] text-white/60" for="prompt-input">
                    {{ request?.label }}
                </label>
                <UInput
                    id="prompt-input"
                    v-model="value"
                    :type="request?.kind === 'url' ? 'url' : 'text'"
                    :inputmode="request?.kind === 'url' ? 'url' : 'text'"
                    :placeholder="request?.placeholder"
                    :maxlength="request?.kind === 'url' ? 2000 : 100"
                    autocomplete="off"
                    :autocapitalize="request?.kind === 'url' ? 'off' : 'sentences'"
                    autofocus
                    size="lg"
                    class="w-full"
                />
            </form>
        </template>

        <template #footer>
            <UButton color="neutral" variant="ghost" @click="prompt.answer(null)">Cancel</UButton>
            <UButton type="submit" form="prompt-form" color="neutral" variant="solid" :disabled="!value.trim()">
                {{ request?.confirm }}
            </UButton>
        </template>
    </UModal>
</template>
