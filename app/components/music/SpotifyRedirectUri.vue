<script setup lang="ts">
/**
 * The redirect URI this app will actually send, copyable.
 *
 * Spotify matches it character for character and says only "not matching
 * configuration" when it differs, so showing the real value — port and all —
 * is the difference between a one-click fix and guesswork.
 */
const spotify = useSpotifyAccount();

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

async function copy(): Promise<void> {
    try {
        await navigator.clipboard.writeText(spotify.redirectUri.value);
        copied.value = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => (copied.value = false), 1800);
    } catch {
        // Clipboard blocked — the URI is on screen to copy by hand.
    }
}

onBeforeUnmount(() => {
    if (timer) clearTimeout(timer);
});
</script>

<template>
    <button
        type="button"
        :title="copied ? 'Copied' : 'Copy redirect URI'"
        class="flex w-full items-center gap-2 rounded-lg bg-black/40 px-2 py-1.5 text-left font-mono text-[11px] break-all text-white/80 transition-colors hover:bg-black/60"
        @click="copy()"
    >
        <UIcon
            :name="copied ? 'i-lucide-check' : 'i-lucide-copy'"
            class="size-3 shrink-0"
            :class="copied && 'text-emerald-400'"
        />
        {{ spotify.redirectUri.value || "…" }}
    </button>
</template>
