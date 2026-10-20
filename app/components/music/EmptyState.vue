<script setup lang="ts">
import gsap from "gsap";

const root = useTemplateRef<HTMLDivElement>("root");
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const player = useMusicPlayer();
const spotify = useSpotifyAccount();

/**
 * Saying "Spotify needs a sign-in" and offering nothing to press leaves the
 * listener stuck with a requirement and no way to meet it. This is the first
 * screen, so the way to meet it belongs here — not only behind an icon.
 */
const connection = computed(() => {
    if (spotify.isConnected.value) {
        return {
            tone: "connected" as const,
            note: "Spotify connected. SoundCloud needs no sign-in.",
        };
    }
    if (spotify.blockedReason.value) {
        return { tone: "blocked" as const, note: spotify.blockedReason.value };
    }
    // Missing client id included: the button stays, and leads to the fix.
    return {
        tone: "action" as const,
        note: spotify.isConfigured.value
            ? "Spotify won't play anything until you do. SoundCloud works right away."
            : "SoundCloud works right away, with no sign-in at all.",
    };
});

/** Shown in place of signing in when there is no client id to sign in with. */
const showSetup = ref(false);

async function onConnect(): Promise<void> {
    if (!spotify.isConfigured.value) {
        showSetup.value = !showSetup.value;
        return;
    }
    await player.connectProvider("spotify");
}

let context: gsap.Context | null = null;

onMounted(() => {
    if (prefersReducedMotion.value) return;

    context = gsap.context(() => {
        gsap.from("[data-enter]", {
            opacity: 0,
            y: 16,
            duration: 0.9,
            ease: "power3.out",
            stagger: 0.09,
            clearProps: "all",
        });
    }, root.value ?? undefined);
});

onBeforeUnmount(() => {
    context?.revert();
    context = null;
});
</script>

<template>
    <div
        ref="root"
        class="relative z-10 flex min-h-[100svh] w-full items-center justify-center px-5 py-20"
    >
        <!--
            The scene is the whole experience before a playlist exists, so
            the background picker has to be reachable from here too.
        -->
        <div class="absolute top-6 right-5 flex items-center gap-1 md:top-8 md:right-8">
            <MusicAccountControls />
            <MusicSceneControls />
        </div>

        <div class="w-full max-w-[38rem] text-center">
            <p
                data-enter
                class="text-[11px] font-medium tracking-[0.22em] text-white/35 uppercase"
            >
                Your soundtrack
            </p>

            <h1
                data-enter
                class="mt-5 text-[clamp(2rem,6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-white"
            >
                Bring your playlist into the atmosphere.
            </h1>

            <p
                data-enter
                class="mx-auto mt-5 max-w-[30rem] text-[15px] leading-relaxed text-balance text-white/50"
            >
                Paste a Spotify or SoundCloud playlist and let the environment
                evolve with your music.
            </p>

            <div data-enter class="mt-10">
                <MusicSourceForm autofocus />
            </div>

            <!--
                Held back until storage has been read, so an already-connected
                listener never sees "Connect Spotify" flash past.
            -->
            <Transition
                enter-active-class="transition duration-500 ease-[var(--ease-out-soft)]"
                enter-from-class="opacity-0 translate-y-1"
            >
                <div
                    v-if="spotify.isReady.value"
                    class="mt-9 flex flex-col items-center gap-2.5"
                >
                    <button
                        v-if="connection.tone === 'action'"
                        type="button"
                        :disabled="spotify.isConnecting.value"
                        :aria-expanded="
                            spotify.isConfigured.value ? undefined : showSetup
                        "
                        class="surface inline-flex items-center gap-2.5 rounded-xl border border-white/10 px-4 py-2.5 text-[13.5px] font-medium text-white transition-[border-color,background-color,transform] duration-200 hover:border-white/25 hover:bg-white/[0.06] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                        @click="onConnect()"
                    >
                        <UIcon
                            :name="
                                spotify.isConnecting.value
                                    ? 'i-lucide-loader-circle'
                                    : 'i-brand-spotify'
                            "
                            :class="[
                                'size-4',
                                spotify.isConnecting.value
                                    ? 'animate-spin'
                                    : 'text-[#1DB954]',
                            ]"
                        />
                        {{
                            spotify.isConnecting.value
                                ? "Opening Spotify…"
                                : "Connect Spotify"
                        }}
                    </button>

                    <p
                        class="max-w-[22rem] text-[12.5px] leading-relaxed text-balance"
                        :class="
                            connection.tone === 'blocked'
                                ? 'text-amber-200/70'
                                : 'text-white/30'
                        "
                    >
                        {{ connection.note }}
                    </p>

                    <Transition
                        enter-active-class="transition duration-300 ease-[var(--ease-out-soft)]"
                        enter-from-class="opacity-0 -translate-y-1"
                        leave-active-class="transition duration-150"
                        leave-to-class="opacity-0"
                    >
                        <div
                            v-if="showSetup && !spotify.isConfigured.value"
                            class="surface mt-1 w-full max-w-[26rem] rounded-xl border border-white/10 p-3.5"
                        >
                            <MusicSpotifySetup />
                        </div>
                    </Transition>
                </div>
            </Transition>

            <p
                data-enter
                class="mt-9 flex items-center justify-center gap-2.5 text-[11px] font-medium tracking-[0.14em] text-white/25 uppercase"
            >
                <span>Spotify</span>
                <span class="size-0.5 rounded-full bg-white/25" />
                <span>SoundCloud</span>
            </p>
        </div>
    </div>
</template>
