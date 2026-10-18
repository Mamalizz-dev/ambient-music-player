<script setup lang="ts">
import { completeSpotifyAuthorization, configureSpotifyAuth } from "~/utils/music/spotifyAuth";

/**
 * Spotify redirects back here after the listener approves access. The page
 * exchanges the code for tokens and then gets out of the way — the playlist
 * they were opening is picked back up by the page they return to.
 */
defineOptions({ name: "SpotifyCallback" });

const router = useRouter();
const config = useRuntimeConfig();
const player = useMusicPlayer();

const error = ref<string | null>(null);

onMounted(async () => {
    configureSpotifyAuth(config.public.spotifyClientId);

    const result = await completeSpotifyAuthorization(window.location.search);

    if (!result.ok) {
        error.value = result.message ?? "Spotify could not complete the connection.";
        return;
    }

    await router.replace(result.returnTo || "/");
});

/** Nothing was stored, so there is nothing to resume — just start over. */
async function retry(): Promise<void> {
    error.value = null;
    await player.connectProvider("spotify");
}

useHead({ title: "Connecting Spotify…" });
</script>

<template>
    <div class="relative z-10 flex min-h-[100svh] items-center justify-center px-6 text-center">
        <div class="max-w-sm">
            <template v-if="error">
                <UIcon name="i-lucide-circle-alert" class="size-6 text-amber-300/80" />
                <h1 class="mt-4 text-lg font-semibold text-white">
                    Spotify wasn't connected
                </h1>
                <p class="mt-2 text-[14px] leading-relaxed text-white/50">{{ error }}</p>

                <div class="mt-6 flex items-center justify-center gap-2.5">
                    <button
                        type="button"
                        class="inline-flex rounded-xl bg-white px-4 py-2.5 text-[14px] font-medium text-black transition-colors hover:bg-white/90"
                        @click="retry()"
                    >
                        Try again
                    </button>
                    <NuxtLink
                        to="/"
                        class="inline-flex rounded-xl bg-white/10 px-4 py-2.5 text-[14px] font-medium text-white transition-colors hover:bg-white/20"
                    >
                        Back to the player
                    </NuxtLink>
                </div>
            </template>

            <template v-else>
                <UIcon name="i-lucide-loader-circle" class="size-6 animate-spin text-white/60" />
                <p class="mt-4 text-[14px] text-white/50">Connecting Spotify…</p>
            </template>
        </div>
    </div>
</template>
