<script setup lang="ts">
import type { BrowseTab } from "~/composables/useBrowse";
import { isTyping } from "~/composables/usePlayerShortcuts";

/*
 * Search, library and history, in a panel beside the player rather than a
 * page: the music, the scene and the transport stay put while the listener
 * looks for the next thing. Not a modal for the same reason — the player
 * bar under it has to keep working.
 *
 * On a phone it is a sheet that stops short of the top, so a YouTube video
 * playing in the cover slot is never fully hidden behind it.
 */
const browse = useBrowse();
const view = usePlayerView();
const library = useLibrary();

const TABS: Array<{ id: BrowseTab; label: string; icon: string }> = [
    { id: "search", label: "Search", icon: "i-lucide-search" },
    { id: "library", label: "Library", icon: "i-lucide-library" },
    { id: "history", label: "History", icon: "i-lucide-history" },
];

const isVisible = computed(() => browse.isOpen.value && !view.isZen.value);

function select(tab: BrowseTab): void {
    // The library tab, pressed again from inside a playlist, goes back up.
    if (tab === "library" && browse.tab.value === "library") {
        browse.libraryView.value = { type: "list" };
    }
    browse.open(tab);
}

/* Focus goes in when it opens, and back where it was when it closes. */
let returnFocus: HTMLElement | null = null;
watch(isVisible, (visible) => {
    if (visible) {
        library.ensureLoaded();
        returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    } else if (returnFocus?.isConnected) {
        returnFocus.focus({ preventScroll: true });
        returnFocus = null;
    }
});

function onKeydown(event: KeyboardEvent): void {
    // Menus and dialogs are portalled out of the panel, so an Escape that
    // reaches here was meant for the panel itself.
    if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        browse.close();
    }
}

// `/` and ⌘K / Ctrl+K open search from anywhere.
useEventListener("keydown", (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;

    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        browse.open("search");
        return;
    }

    if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTyping(event.target)
    ) {
        event.preventDefault();
        browse.open("search");
    }
});
</script>

<template>
    <Transition
        enter-active-class="transition duration-300 ease-[var(--ease-out-soft)]"
        enter-from-class="browse-enter-from opacity-0"
        leave-active-class="transition duration-200 ease-in"
        leave-to-class="browse-enter-from opacity-0"
    >
        <aside
            v-if="isVisible"
            class="browse-panel fixed z-40 flex flex-col overflow-hidden rounded-2xl border border-white/10 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.9)]"
            aria-label="Search and library"
            @keydown="onKeydown"
        >
            <header class="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-2">
                <div role="tablist" aria-label="Browse" class="flex gap-1">
                    <button
                        v-for="tab in TABS"
                        :key="tab.id"
                        type="button"
                        role="tab"
                        :aria-selected="browse.tab.value === tab.id"
                        class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors"
                        :class="
                            browse.tab.value === tab.id
                                ? 'bg-white/[0.1] text-white'
                                : 'text-white/50 hover:bg-white/[0.05] hover:text-white'
                        "
                        @click="select(tab.id)"
                    >
                        <UIcon :name="tab.icon" class="size-4" />
                        {{ tab.label }}
                    </button>
                </div>

                <UiIconButton icon="i-lucide-x" label="Close" size="sm" @click="browse.close()" />
            </header>

            <MusicBrowseSearch v-if="browse.tab.value === 'search'" />
            <MusicBrowseLibrary v-else-if="browse.tab.value === 'library'" />
            <MusicBrowseHistory v-else />
        </aside>
    </Transition>
</template>

<style scoped>
/*
 * Legibility first: the panel holds long lists of small text, so it sits on
 * the near-opaque surface rather than the thin glass of the transport bar.
 */
.browse-panel {
    background:
        linear-gradient(180deg, rgb(255 255 255 / 0.05), rgb(255 255 255 / 0.015)),
        rgb(10 10 14 / 0.9);
    backdrop-filter: blur(22px) saturate(160%);
    -webkit-backdrop-filter: blur(22px) saturate(160%);

    /* Phones: a sheet above the transport bar. */
    inset-inline: 0.5rem;
    top: 22svh;
    bottom: calc(var(--player-bar-h, 0px) + 0.5rem);
}

@media (min-width: 768px) {
    .browse-panel {
        inset-inline: auto 0.75rem;
        top: 0.75rem;
        bottom: calc(var(--player-bar-h, 0px) + 0.75rem);
        width: min(27rem, calc(100vw - 1.5rem));
    }
}

.browse-enter-from {
    transform: translateY(16px);
}

@media (min-width: 768px) {
    .browse-enter-from {
        transform: translateX(20px);
    }
}

:root[data-gfx="low"] .browse-panel {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    background: rgb(10 10 14 / 0.97);
}

@media (prefers-reduced-transparency: reduce) {
    .browse-panel {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        background: rgb(10 10 14 / 0.98);
    }
}
</style>
