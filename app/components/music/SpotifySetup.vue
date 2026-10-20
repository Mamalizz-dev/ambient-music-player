<script setup lang="ts">
/**
 * What to do when the app has no Spotify client id.
 *
 * The sign-in control stays visible without one — hiding it only reads as the
 * login being missing — so pressing it has to lead somewhere, and this is
 * where it leads.
 */
const spotify = useSpotifyAccount();

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

async function copyRedirect(): Promise<void> {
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
    <div class="text-left">
        <p class="text-[12.5px] leading-relaxed text-white/55">
            Spotify sign-in needs a client id. It takes about a minute:
        </p>

        <ol class="mt-2.5 space-y-2 text-[12px] leading-relaxed text-white/45">
            <li class="flex gap-2">
                <span class="text-white/25">1.</span>
                <span>
                    Create an app at
                    <a
                        href="https://developer.spotify.com/dashboard"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-white underline underline-offset-2 hover:opacity-75"
                        >developer.spotify.com/dashboard</a
                    >
                </span>
            </li>

            <li class="flex gap-2">
                <span class="text-white/25">2.</span>
                <span class="min-w-0 flex-1">
                    Add this exact redirect URI:
                    <button
                        type="button"
                        class="mt-1 flex w-full items-center gap-2 rounded-lg bg-black/40 px-2 py-1.5 text-left font-mono text-[11px] break-all text-white/80 transition-colors hover:bg-black/60"
                        @click="copyRedirect()"
                    >
                        <UIcon
                            :name="copied ? 'i-lucide-check' : 'i-lucide-copy'"
                            class="size-3 shrink-0"
                            :class="copied && 'text-emerald-400'"
                        />
                        {{ spotify.redirectUri.value || "…" }}
                    </button>
                </span>
            </li>

            <li class="flex gap-2">
                <span class="text-white/25">3.</span>
                <span>Tick <strong class="font-medium text-white/70">Web API</strong> and
                    <strong class="font-medium text-white/70">Web Playback SDK</strong>, and add
                    your own account under Settings → User Management.</span>
            </li>

            <li class="flex gap-2">
                <span class="text-white/25">4.</span>
                <span>
                    Put the client id in
                    <code class="rounded bg-black/40 px-1 font-mono text-[11px] text-white/70"
                        >.env</code
                    >
                    as
                    <code class="rounded bg-black/40 px-1 font-mono text-[11px] text-white/70"
                        >NUXT_PUBLIC_SPOTIFY_CLIENT_ID</code
                    >, then restart the dev server.
                </span>
            </li>
        </ol>
    </div>
</template>
