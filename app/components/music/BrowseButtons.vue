<script setup lang="ts">
/** The way into search and the library, wherever the header is. */
const browse = useBrowse();

const isOn = (tab: "search" | "library") => browse.isOpen.value && browse.tab.value === tab;
</script>

<template>
    <div class="flex items-center gap-1">
        <UiIconButton
            icon="i-lucide-search"
            label="Search music (/)"
            :pressed="isOn('search')"
            :active="isOn('search')"
            size="sm"
            @click="browse.toggle('search')"
        />
        <UiIconButton
            icon="i-lucide-library"
            label="Your library"
            :pressed="isOn('library')"
            :active="isOn('library')"
            size="sm"
            @click="browse.toggle('library')"
        />
    </div>
</template>
