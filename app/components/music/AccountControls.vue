<script setup lang="ts">
/**
 * The Spotify connection, reachable at any time.
 *
 * Connecting used to be offered only by an error message, which meant the one
 * way to sign in was to first do something that failed. This is the standing
 * affordance; the inline notices are now shortcuts to it, not the only route.
 */
const player = useMusicPlayer();
const spotify = useSpotifyAccount();

const open = ref(false);

async function connect(): Promise<void> {
    if (!spotify.isConfigured.value) return;
    open.value = false;
    await player.connectProvider("spotify");
}

function disconnect(): void {
    open.value = false;
    spotify.disconnect();
}
</script>

<template>
    <!-- Without a client id there is no account to connect, so no control. -->
    <UPopover
        v-if="spotify.isConfigured.value"
        v-model:open="open"
        :content="{ align: 'end', sideOffset: 10 }"
        :ui="{ content: 'bg-transparent shadow-none ring-0 rounded-xl' }"
    >
        <UiIconButton
            icon="i-brand-spotify"
            icon-class="text-[#1DB954]"
            :label="
                spotify.isConnected.value
                    ? 'Spotify account connected'
                    : 'Connect your Spotify account'
            "
            :loading="spotify.isConnecting.value"
            :pressed="open"
            :active="open || spotify.isConnected.value"
            size="sm"
        />

        <template #content>
            <div class="glass w-72 rounded-xl p-3">
                <p
                    class="text-[10.5px] font-medium tracking-[0.16em] text-white/35 uppercase"
                >
                    Spotify
                </p>

                <template v-if="spotify.isConnected.value">
                    <p class="mt-2 flex items-center gap-2 text-[13px] text-white">
                        <span class="size-1.5 rounded-full bg-emerald-400" />
                        Connected
                    </p>
                    <p class="mt-1.5 text-[11.5px] leading-snug text-white/40">
                        In-browser playback also needs Spotify Premium — their
                        player allows nothing else.
                    </p>

                    <button
                        type="button"
                        class="mt-3 w-full rounded-lg bg-white/[0.08] px-3 py-2 text-[12.5px] font-medium text-white transition-colors duration-200 hover:bg-white/15"
                        @click="disconnect()"
                    >
                        Disconnect
                    </button>
                </template>

                <template v-else>
                    <p class="mt-2 text-[12.5px] leading-relaxed text-white/55">
                        {{
                            spotify.blockedReason.value ??
                            (spotify.needsReauthorization.value
                                ? "This app now needs permissions your sign-in predates. Connect again to grant them — a token can never gain them later."
                                : "Spotify requires you to sign in before it will play anything here. SoundCloud and YouTube links work without it.")
                        }}
                    </p>

                    <button
                        v-if="!spotify.blockedReason.value"
                        type="button"
                        :disabled="spotify.isConnecting.value"
                        class="mt-3 w-full rounded-lg bg-white px-3 py-2 text-[12.5px] font-medium text-black transition-colors duration-200 hover:bg-white/90 disabled:opacity-50"
                        @click="connect()"
                    >
                        {{
                            spotify.isConnecting.value
                                ? "Opening Spotify…"
                                : spotify.needsReauthorization.value
                                  ? "Reconnect Spotify"
                                  : "Connect Spotify"
                        }}
                    </button>

                </template>

                <p
                    v-if="spotify.error.value"
                    role="alert"
                    class="mt-2.5 text-[11.5px] leading-snug text-amber-200/80"
                >
                    {{ spotify.error.value }}
                </p>
            </div>
        </template>
    </UPopover>
</template>
