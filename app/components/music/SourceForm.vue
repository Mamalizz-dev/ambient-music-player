<script setup lang="ts">
import { parseMusicUrl } from "~/utils/music/parseMusicUrl";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

withDefaults(defineProps<{ autofocus?: boolean }>(), { autofocus: false });
const emit = defineEmits<{ loaded: [] }>();

const player = useMusicPlayer();
const spotify = useSpotifyAccount();

const url = ref("");
const input = useTemplateRef<HTMLInputElement>("input");

/** Live detection: the listener never has to say which service it is. */
const detected = computed(() => {
    const parsed = parseMusicUrl(url.value);
    return parsed ? MUSIC_PROVIDERS[parsed.provider] : null;
});

type Requirement = {
    tone: "info" | "ready" | "warning";
    icon: string;
    message: string;
    /** Only set when there is something the listener can actually do. */
    connect?: boolean;
};

/**
 * What the listener needs to know *before* they press the button.
 *
 * Spotify cannot play a note without a connected account, and learning that
 * from an error after the fact is the worst possible moment: they have
 * already committed to a link and been told it failed.
 */
const requirement = computed<Requirement | null>(() => {
    const provider = detected.value;
    if (!provider) return null;

    if (!provider.requiresAuth) {
        return {
            tone: "ready",
            icon: "i-lucide-check",
            message: `${provider.label} plays here without signing in.`,
        };
    }

    if (!spotify.isConfigured.value) {
        return {
            tone: "warning",
            icon: "i-lucide-circle-alert",
            message: `This app has no ${provider.label} credentials configured, so these links can't be loaded.`,
        };
    }

    if (spotify.blockedReason.value) {
        return {
            tone: "warning",
            icon: "i-lucide-circle-alert",
            message: spotify.blockedReason.value,
        };
    }

    if (spotify.isConnected.value) {
        return {
            tone: "ready",
            icon: "i-lucide-check",
            message: `${provider.label} account connected.`,
        };
    }

    return {
        tone: "info",
        icon: "i-lucide-lock",
        message: `${provider.label} requires you to sign in before it will play.`,
        connect: true,
    };
});

/** The empty-field hint, which must not promise a sign-in that cannot happen. */
const idleSuffix = computed(() => {
    if (!spotify.isConfigured.value) return "— SoundCloud only; Spotify isn't configured";
    if (spotify.isConnected.value) return "— Spotify connected";
    return "— Spotify needs a sign-in, SoundCloud doesn't";
});

const canSubmit = computed(
    () => url.value.trim().length > 0 && !player.isPlaylistLoading.value,
);

async function submit(): Promise<void> {
    if (!canSubmit.value) return;
    const ok = await player.loadPlaylistUrl(url.value);
    if (ok) {
        url.value = "";
        emit("loaded");
    }
}

/**
 * Signing in leaves the page, so the link has to be handed over first —
 * otherwise coming back means pasting it again.
 */
async function connect(): Promise<void> {
    const parsed = parseMusicUrl(url.value);
    if (parsed) player.rememberPendingSource(parsed.url);
    await player.connectProvider(parsed?.provider);
}

// Clearing the field should clear the complaint about it.
watch(url, () => {
    if (player.loadError.value) player.loadError.value = null;
});

onMounted(() => {
    const stored = player.playlist.value?.sourceUrl;
    if (stored) url.value = stored;
});
</script>

<template>
    <form class="w-full" novalidate @submit.prevent="submit">
        <div
            class="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5"
        >
            <div
                class="surface group relative flex flex-1 items-center rounded-xl border transition-colors duration-300"
                :class="
                    player.loadError.value
                        ? 'border-red-400/40'
                        : 'border-white/10 focus-within:border-white/25'
                "
            >
                <UIcon
                    name="i-lucide-link-2"
                    class="pointer-events-none ml-3.5 size-4 shrink-0 text-white/30"
                />

                <input
                    id="playlist-url"
                    ref="input"
                    v-model="url"
                    type="url"
                    inputmode="url"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    :autofocus="autofocus"
                    placeholder="Paste a Spotify or SoundCloud playlist link"
                    aria-label="Spotify or SoundCloud playlist URL"
                    :aria-invalid="Boolean(player.loadError.value)"
                    aria-describedby="playlist-url-help"
                    class="min-w-0 flex-1 bg-transparent px-3 py-3 text-[14px] text-white placeholder:text-white/30 focus:outline-none!"
                />

                <Transition
                    enter-active-class="transition duration-300"
                    enter-from-class="opacity-0 scale-90"
                    leave-active-class="transition duration-150"
                    leave-to-class="opacity-0"
                >
                    <MusicProviderBadge
                        v-if="detected"
                        :key="detected.id"
                        :provider="detected.id"
                        class="mr-3 shrink-0"
                    />
                </Transition>
            </div>

            <button
                type="submit"
                :disabled="!canSubmit"
                class="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-[14px] font-medium text-black transition-[background-color,opacity,transform] duration-200 hover:bg-white/90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
                <UIcon
                    v-if="player.isPlaylistLoading.value"
                    name="i-lucide-loader-circle"
                    class="size-4 animate-spin"
                />
                {{ player.isPlaylistLoading.value ? "Loading playlist…" : "Load playlist" }}
            </button>
        </div>

        <Transition
            mode="out-in"
            enter-active-class="transition duration-300 ease-[var(--ease-out-soft)]"
            enter-from-class="opacity-0 -translate-y-1"
            leave-active-class="transition duration-150"
            leave-to-class="opacity-0"
        >
            <p
                v-if="player.loadError.value"
                id="playlist-url-help"
                key="error"
                role="alert"
                class="mt-2.5 flex items-center gap-2 text-[13px] text-red-300/90"
            >
                <UIcon name="i-lucide-circle-alert" class="size-4 shrink-0" />
                <span>{{ player.loadError.value.message }}</span>
                <button
                    v-if="player.loadError.value.action === 'retry'"
                    type="submit"
                    class="rounded text-white underline underline-offset-4 transition-opacity hover:opacity-70"
                >
                    Try again
                </button>
                <button
                    v-else-if="player.loadError.value.action === 'connect-spotify'"
                    type="button"
                    class="rounded text-white underline underline-offset-4 transition-opacity hover:opacity-70"
                    @click="connect()"
                >
                    Connect Spotify
                </button>
            </p>

            <!--
                The requirement is stated as soon as the link is recognised,
                not after a failed attempt.
            -->
            <p
                v-else-if="requirement"
                id="playlist-url-help"
                key="requirement"
                class="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]"
                :class="{
                    'text-white/55': requirement.tone === 'info',
                    'text-emerald-200/70': requirement.tone === 'ready',
                    'text-amber-200/80': requirement.tone === 'warning',
                }"
            >
                <UIcon :name="requirement.icon" class="size-4 shrink-0" />
                <span>{{ requirement.message }}</span>

                <button
                    v-if="requirement.connect"
                    type="button"
                    :disabled="spotify.isConnecting.value"
                    class="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 text-[12px] font-medium text-white transition-colors duration-200 hover:bg-white/20 disabled:opacity-50"
                    @click="connect()"
                >
                    <UIcon
                        :name="
                            spotify.isConnecting.value
                                ? 'i-lucide-loader-circle'
                                : 'i-brand-spotify'
                        "
                        :class="[
                            'size-3.5',
                            spotify.isConnecting.value
                                ? 'animate-spin'
                                : 'text-[#1DB954]',
                        ]"
                    />
                    {{ spotify.isConnecting.value ? "Opening Spotify…" : "Connect Spotify" }}
                </button>
            </p>

            <p
                v-else
                id="playlist-url-help"
                key="hint"
                class="mt-2.5 text-[12.5px] text-white/30"
            >
                open.spotify.com/playlist/… · soundcloud.com/…/sets/…
                <span class="text-white/25">{{ idleSuffix }}</span>
            </p>
        </Transition>
    </form>
</template>
