<script setup lang="ts">
import { parseMusicUrl } from "~/utils/music/parseMusicUrl";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

withDefaults(defineProps<{ autofocus?: boolean }>(), { autofocus: false });
const emit = defineEmits<{ loaded: [] }>();

const player = useMusicPlayer();

const url = ref("");
const input = useTemplateRef<HTMLInputElement>("input");

/** Live detection: the listener never has to say which service it is. */
const detected = computed(() => {
    const parsed = parseMusicUrl(url.value);
    return parsed ? MUSIC_PROVIDERS[parsed.provider] : null;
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
            enter-active-class="transition duration-300 ease-[var(--ease-out-soft)]"
            enter-from-class="opacity-0 -translate-y-1"
            leave-active-class="transition duration-150"
            leave-to-class="opacity-0"
        >
            <p
                v-if="player.loadError.value"
                id="playlist-url-help"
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
                    @click="player.connectProvider()"
                >
                    Connect Spotify
                </button>
            </p>
            <p
                v-else
                id="playlist-url-help"
                class="mt-2.5 text-[12.5px] text-white/30"
            >
                open.spotify.com/playlist/… · soundcloud.com/…/sets/…
            </p>
        </Transition>
    </form>
</template>
