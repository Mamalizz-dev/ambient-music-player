<script setup lang="ts">
import type { MusicProviderId } from "#shared/types/music";
import { looksLikeLink, parseMusicUrl } from "~/utils/music/parseMusicUrl";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";
import { prewarmSoundCloud } from "~/utils/music/soundcloud";
import { prewarmYouTube } from "~/utils/music/youtube";

withDefaults(defineProps<{ autofocus?: boolean }>(), { autofocus: false });
const emit = defineEmits<{ loaded: [] }>();

const player = useMusicPlayer();
const spotify = useSpotifyAccount();
const browse = useBrowse();

const url = ref("");

// Radius matches the field's rounded-2xl; the bend stays inside the rim so
// the text and button sit on flat, undistorted glass.
const field = useTemplateRef<HTMLDivElement>("field");
useLiquidLens(field, { radius: 16, bezel: 18, depth: 12 });

/**
 * One field for both jobs: a link opens, anything else is a search. The
 * listener never has to say which they meant.
 */
const isQuery = computed(() => {
    const value = url.value.trim();
    return Boolean(value) && !looksLikeLink(value);
});

/** Live detection: the listener never has to say which service it is. */
const detected = computed(() => {
    const parsed = parseMusicUrl(url.value);
    return parsed ? MUSIC_PROVIDERS[parsed.provider] : null;
});

/**
 * The marks shown in this form. Spotify has its real logo; the other two use
 * the closest Lucide glyphs rather than shipping a brand icon set.
 */
const SOURCE_ICON: Record<MusicProviderId, string> = {
    spotify: "i-brand-spotify",
    soundcloud: "i-lucide-cloud",
    youtube: "i-lucide-youtube",
};

/** A service this deployment cannot load is not offered at all. */
const sources = computed(() =>
    (["spotify", "soundcloud", "youtube"] as const)
        .filter((id) => id !== "spotify" || spotify.isConfigured.value)
        .map((id) => MUSIC_PROVIDERS[id]),
);

type Notice = {
    /** Changes whenever the line should visibly swap. */
    key: string;
    tone: "info" | "ready" | "warning" | "error";
    icon: string;
    text: string;
    action?: "connect" | "retry";
};

/**
 * The single line under the field. With nothing typed it lists the services;
 * otherwise it carries whichever of these matters most right now.
 *
 * Spotify cannot play a note without a connected account, and learning that
 * from an error after the fact is the worst possible moment, so the
 * requirement is stated as soon as the link is recognised, with the way to
 * meet it beside it.
 */
const notice = computed<Notice | null>(() => {
    const error = player.loadError.value;
    if (error) {
        return {
            key: `error:${error.code}`,
            tone: "error",
            icon: "i-lucide-circle-alert",
            text: error.message,
            action:
                error.action === "retry"
                    ? "retry"
                    : error.action === "connect-spotify" && !spotify.blockedReason.value
                      ? "connect"
                      : undefined,
        };
    }

    // Starting a sign-in can fail before the page ever leaves. Nothing else
    // on this screen would say so.
    const signIn = player.playbackError.value;
    if (signIn?.code === "auth") {
        return { key: "sign-in", tone: "error", icon: "i-lucide-circle-alert", text: signIn.message };
    }

    if (isQuery.value) {
        return {
            key: "search",
            tone: "info",
            icon: "i-lucide-search",
            text: "Press Enter to search songs, artists and playlists.",
        };
    }

    const provider = detected.value;
    if (!provider) return null;

    if (!provider.requiresAuth) {
        return {
            key: provider.id,
            tone: "ready",
            icon: "i-lucide-check",
            text: provider.note ?? `${provider.label} plays without signing in.`,
        };
    }

    if (!spotify.isConfigured.value) {
        return {
            key: `${provider.id}:unconfigured`,
            tone: "warning",
            icon: "i-lucide-circle-alert",
            text: `${provider.label} links can't load here: this app has no ${provider.label} credentials set up.`,
        };
    }

    if (spotify.blockedReason.value) {
        return {
            key: `${provider.id}:blocked`,
            tone: "warning",
            icon: "i-lucide-circle-alert",
            text: spotify.blockedReason.value,
        };
    }

    if (spotify.isConnected.value) {
        return {
            key: `${provider.id}:connected`,
            tone: "ready",
            icon: "i-lucide-check",
            text: `Signed in to ${provider.label}. Playing in the browser needs Premium.`,
        };
    }

    return {
        key: `${provider.id}:sign-in`,
        tone: "info",
        icon: "i-lucide-lock",
        text: spotify.needsReauthorization.value
            ? `Your ${provider.label} sign-in is missing permissions the app now needs.`
            : `${provider.label} needs a sign-in before it plays.`,
        action: "connect",
    };
});

const spotifyAction = computed(() => {
    if (spotify.isConnecting.value) return "Opening Spotify…";
    return spotify.needsReauthorization.value ? "Reconnect" : "Sign in";
});

const hasText = computed(() => url.value.trim().length > 0);
const canSubmit = computed(() => hasText.value && !player.isPlaylistLoading.value);

async function submit(): Promise<void> {
    if (!canSubmit.value) return;

    if (isQuery.value) {
        browse.search(url.value.trim());
        url.value = "";
        return;
    }

    const ok = await player.loadPlaylistUrl(url.value);
    if (ok) {
        url.value = "";
        emit("loaded");
    }
}

// Clearing the field should clear the complaint about it, and the sign-in
// keeps the half-finished link through the redirect, so it reads it from here.
watch(url, (value) => {
    player.draftSourceUrl.value = value;
    if (player.loadError.value) player.loadError.value = null;

    // SoundCloud's iframe takes seconds to come up, and nothing about it
    // depends on which set is wanted — so start it as soon as we know the
    // provider, not when the button is pressed.
    const parsed = parseMusicUrl(value);
    if (parsed?.provider === "soundcloud") prewarmSoundCloud(parsed.url);
    if (parsed?.provider === "youtube") prewarmYouTube();
});

onMounted(() => {
    const stored = player.playlist.value?.sourceUrl;
    if (stored) url.value = stored;
});
</script>

<template>
    <form class="w-full" novalidate @submit.prevent="submit">
        <div
            ref="field"
            class="liquid-field relative flex items-center rounded-2xl p-1.5"
            :data-invalid="Boolean(player.loadError.value) || undefined"
        >
            <!--
                The leading mark is the detection cue: it becomes the service
                the moment a link is recognised, right where the eye already is.
            -->
            <span class="grid size-10 shrink-0 place-items-center" aria-hidden="true">
                <Transition
                    mode="out-in"
                    enter-active-class="transition duration-200 ease-[var(--ease-out-soft)]"
                    enter-from-class="opacity-0 scale-75"
                    leave-active-class="transition duration-100"
                    leave-to-class="opacity-0 scale-90"
                >
                    <UIcon
                        :key="detected?.id ?? (isQuery ? 'search' : 'link')"
                        :name="
                            detected
                                ? SOURCE_ICON[detected.id]
                                : isQuery
                                  ? 'i-lucide-search'
                                  : 'i-lucide-link-2'
                        "
                        class="size-[18px]"
                        :class="detected ? detected.badgeClass : isQuery ? 'text-white/55' : 'text-white/30'"
                    />
                </Transition>
            </span>

            <!-- 16px on phones: anything smaller makes iOS zoom on focus. -->
            <input
                id="playlist-url"
                v-model="url"
                type="text"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                enterkeyhint="go"
                :autofocus="autofocus"
                :readonly="player.isPlaylistLoading.value"
                placeholder="Search for music, or paste a link"
                aria-label="Search for music, or paste a Spotify, SoundCloud or YouTube link"
                :aria-invalid="Boolean(player.loadError.value)"
                aria-describedby="playlist-url-help"
                class="h-10 min-w-0 flex-1 bg-transparent pr-2 text-base text-white placeholder:text-white/35 focus:outline-none! sm:text-[15px]"
            />

            <button
                type="submit"
                :disabled="!canSubmit"
                class="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 text-[14px] font-medium transition-[background-color,color,transform] duration-200 disabled:cursor-not-allowed"
                :class="
                    hasText
                        ? 'bg-white text-black hover:bg-white/90 active:scale-[0.98]'
                        : 'bg-white/[0.06] text-white/40'
                "
            >
                <UIcon
                    v-if="player.isPlaylistLoading.value"
                    name="i-lucide-loader-circle"
                    class="size-4 animate-spin"
                />
                {{ player.isPlaylistLoading.value ? "Loading…" : isQuery ? "Search" : "Open" }}
            </button>
        </div>

        <div
            id="playlist-url-help"
            aria-live="polite"
            class="mt-4 flex min-h-7 items-center justify-center"
        >
            <Transition
                mode="out-in"
                enter-active-class="transition duration-250 ease-[var(--ease-out-soft)]"
                enter-from-class="opacity-0 translate-y-0.5"
                leave-active-class="transition duration-100"
                leave-to-class="opacity-0"
            >
                <p
                    v-if="notice"
                    :key="notice.key"
                    :role="notice.tone === 'error' ? 'alert' : undefined"
                    class="max-w-[30rem] px-2 text-center text-[13px] leading-[1.6] text-balance"
                    :class="{
                        'text-white/60': notice.tone === 'info',
                        'text-emerald-200/75': notice.tone === 'ready',
                        'text-amber-200/80': notice.tone === 'warning',
                        'text-red-300/90': notice.tone === 'error',
                    }"
                >
                    <!-- Inline, so a wrapped message keeps its icon on the first line. -->
                    <UIcon
                        :name="notice.icon"
                        class="mr-1.5 inline-block size-4 align-[-3px]"
                    />{{ notice.text }}

                    <button
                        v-if="notice.action === 'connect'"
                        type="button"
                        :disabled="spotify.isConnecting.value"
                        class="source-pill ml-2"
                        @click="player.connectProvider('spotify')"
                    >
                        {{ spotifyAction }}
                    </button>

                    <button
                        v-else-if="notice.action === 'retry'"
                        type="submit"
                        class="source-pill ml-2"
                    >
                        Try again
                    </button>
                </p>

                <!--
                    Nothing typed yet: which services work, and the one thing
                    any of them asks for first.
                -->
                <ul
                    v-else
                    key="sources"
                    aria-label="Services you can paste from"
                    class="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[13px] text-white/45 sm:gap-x-5"
                >
                    <li
                        v-for="source in sources"
                        :key="source.id"
                        class="flex items-center gap-1.5"
                    >
                        <UIcon :name="SOURCE_ICON[source.id]" class="size-4 text-white/40" />
                        <span>{{ source.label }}</span>

                        <!-- Held back until storage is read, so no "Sign in" flashes past. -->
                        <template v-if="source.requiresAuth && spotify.isReady.value">
                            <span
                                v-if="spotify.isConnected.value"
                                class="ml-0.5 inline-flex items-center gap-1 text-emerald-200/70"
                            >
                                <UIcon name="i-lucide-check" class="size-3.5" />
                                <span>Signed in</span>
                            </span>

                            <span
                                v-else-if="spotify.blockedReason.value"
                                class="ml-0.5 text-amber-200/70"
                                :title="spotify.blockedReason.value"
                            >
                                Can't sign in here
                            </span>

                            <button
                                v-else
                                type="button"
                                :disabled="spotify.isConnecting.value"
                                class="source-pill ml-1"
                                :title="
                                    spotify.needsReauthorization.value
                                        ? 'Your sign-in is missing permissions the app now needs.'
                                        : undefined
                                "
                                @click="player.connectProvider('spotify')"
                            >
                                {{ spotifyAction }}
                            </button>
                        </template>
                    </li>
                </ul>
            </Transition>
        </div>
    </form>
</template>

<style scoped>
/* Registered so the rim colour can tween; a plain custom property would snap. */
@property --glass-rim-low {
    syntax: "<color>";
    inherits: true;
    initial-value: rgb(255 255 255 / 0.12);
}

/*
 * A pane of thick glass rather than a frosted card.
 *
 * Kept nearly clear on purpose: the scene is the product, so it should read
 * through the field, not be fogged out behind it. Chromium also bends the
 * backdrop at the rim (useLiquidLens); everywhere else the same pane simply
 * doesn't refract. Light comes from above: a bright top edge, a faint
 * reflected one at the bottom, never a uniform outline.
 */
.liquid-field {
    --glass-glow: 0 0 #0000;
    --glass-rim-low: rgb(255 255 255 / 0.12);

    background:
        linear-gradient(
            180deg,
            rgb(255 255 255 / 0.07),
            rgb(255 255 255 / 0.015) 48%,
            rgb(255 255 255 / 0.035)
        ),
        rgb(12 12 18 / 0.34);
    backdrop-filter: var(--liquid-lens,) blur(5px) saturate(175%) brightness(0.88);
    -webkit-backdrop-filter: blur(5px) saturate(175%) brightness(0.88);
    box-shadow:
        inset 0 1px 1.5px rgb(255 255 255 / 0.1),
        inset 0 -12px 20px -16px rgb(255 255 255 / 0.12),
        0 14px 34px -20px rgb(0 0 0 / 0.85),
        var(--glass-glow);
    transition:
        box-shadow 500ms var(--ease-out-soft),
        --glass-rim-low 300ms var(--ease-out-soft);
}

/* The rim: a 1px ring masked out of a top-lit gradient. */
.liquid-field::before {
    content: "";
    position: absolute;
    inset: 0;
    padding: 1px;
    border-radius: inherit;
    background: linear-gradient(
        180deg,
        rgb(255 255 255 / 0.36),
        rgb(255 255 255 / 0.07) 38%,
        rgb(255 255 255 / 0.03) 62%,
        var(--glass-rim-low)
    );
    -webkit-mask:
        linear-gradient(#000 0 0) content-box,
        linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask:
        linear-gradient(#000 0 0) content-box,
        linear-gradient(#000 0 0);
    mask-composite: exclude;
    pointer-events: none;
}

/*
 * Focus borrows the scene's own accent, which the environment rewrites on
 * every track: the lower rim catches it and the pane throws it below.
 */
.liquid-field:focus-within {
    --glass-glow: 0 22px 60px -24px rgb(var(--ambient-accent) / 0.65);
    --glass-rim-low: rgb(var(--ambient-accent) / 0.7);
}

.liquid-field[data-invalid] {
    --glass-glow: 0 0 #0000;
    --glass-rim-low: rgb(248 113 113 / 0.75);
}

/* The graphics budget sheds the costly parts first: the lens, then the blur. */
:root[data-gfx="mid"] .liquid-field {
    backdrop-filter: blur(5px) saturate(160%) brightness(0.88);
}

:root[data-gfx="low"] .liquid-field {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    background: rgb(12 12 16 / 0.94);
}

@media (prefers-reduced-transparency: reduce) {
    .liquid-field {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        background: rgb(12 12 16 / 0.96);
    }
}

.source-pill {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    border-radius: 999px;
    border: 1px solid rgb(255 255 255 / 0.16);
    padding: 0.125rem 0.625rem;
    font-size: 12.5px;
    font-weight: 500;
    color: #fff;
    transition:
        background-color 200ms,
        border-color 200ms;
}

.source-pill:hover:not(:disabled) {
    border-color: rgb(255 255 255 / 0.3);
    background-color: rgb(255 255 255 / 0.08);
}

.source-pill:disabled {
    cursor: progress;
    opacity: 0.6;
}
</style>
