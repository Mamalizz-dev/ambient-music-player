<script setup lang="ts">
import gsap from "gsap";

const props = withDefaults(
    defineProps<{
        centered?: boolean;
        /** Zen with a video: the player stays, everything around it goes. */
        videoOnly?: boolean;
    }>(),
    { centered: false, videoOnly: false },
);

const player = useMusicPlayer();
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const meta = useTemplateRef<HTMLDivElement>("meta");
let context: gsap.Context | null = null;

const track = computed(() => player.currentTrack.value);

const eyebrow = computed(() => {
    if (player.isTrackLoading.value) return "Loading";
    return player.isPlaying.value ? "Now playing" : "Paused";
});

onMounted(() => {
    context = gsap.context(() => {}, meta.value ?? undefined);
});

// Metadata follows the artwork rather than moving with it, which is what
// makes the change read as one considered transition instead of two.
watch(
    () => player.trackChangeTick.value,
    () => {
        if (prefersReducedMotion.value || !meta.value) return;

        context?.add(() => {
            const lines = gsap.utils.toArray<HTMLElement>("[data-meta-line]");
            if (!lines.length) return;

            gsap.fromTo(
                lines,
                { opacity: 0, y: 12 },
                {
                    opacity: 1,
                    y: 0,
                    duration: 0.6,
                    ease: "power3.out",
                    stagger: 0.06,
                    delay: 0.28,
                    clearProps: "all",
                },
            );
        });
    },
);

onBeforeUnmount(() => {
    context?.revert();
    context = null;
});
</script>

<template>
    <section
        class="flex flex-col gap-6"
        :class="centered && 'items-center text-center'"
        aria-label="Now playing"
    >
        <MusicArtwork
            data-flip="artwork"
            :track="track"
            :playing="player.isPlaying.value"
            :ring="centered"
            class="w-full"
            :class="
                centered
                    ? 'mx-auto max-w-[min(24rem,44vh)]'
                    : 'mx-auto max-w-[min(20rem,62vw)] md:mx-0 lg:max-w-[22rem]'
            "
        />

        <div
            v-show="!videoOnly"
            ref="meta"
            data-flip="meta"
            class="min-w-0"
            :class="centered && 'w-full'"
        >
            <p
                data-meta-line
                class="flex items-center gap-2 text-[11px] font-medium tracking-[0.18em] text-white/35 uppercase"
                :class="centered && 'justify-center'"
            >
                <span
                    v-if="player.isPlaying.value"
                    class="size-1.5 rounded-full bg-[rgb(var(--ambient-accent))]"
                />
                {{ eyebrow }}
            </p>

            <h1
                data-meta-line
                class="mt-2.5 line-clamp-4 font-semibold tracking-[-0.02em] text-balance text-white"
                :class="
                    centered
                        ? 'text-[clamp(1.7rem,3.6vw,2.6rem)] leading-[1.1]'
                        : 'text-[clamp(1.5rem,3.2vw,2.25rem)] leading-[1.12]'
                "
            >
                {{ track?.title ?? "Nothing cued" }}
            </h1>

            <p data-meta-line class="mt-2 truncate text-[15px] text-white/60">
                <a
                    v-if="track?.artistUrl"
                    :href="track.artistUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="transition-colors hover:text-white"
                >
                    {{ track.artist }}
                </a>
                <template v-else>{{ track?.artist }}</template>
            </p>

            <div
                data-meta-line
                class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-white/40"
                :class="centered && 'justify-center'"
            >
                <span v-if="track?.album" class="truncate">{{ track.album }}</span>
                <span v-if="track?.album" class="text-white/20">·</span>
                <MusicProviderBadge
                    v-if="track"
                    :provider="track.provider"
                    :href="track.externalUrl"
                />
            </div>
        </div>

        <MusicProviderNotice
            v-if="!videoOnly"
            :class="centered && 'max-w-xl text-left'"
        />
    </section>
</template>
