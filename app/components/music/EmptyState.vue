<script setup lang="ts">
import gsap from "gsap";

const root = useTemplateRef<HTMLDivElement>("root");
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
const browse = useBrowse();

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
        class="relative z-10 flex min-h-[100svh] w-full items-center justify-center px-5 py-20 transition-[padding] duration-300 ease-[var(--ease-out-soft)]"
        :class="browse.isOpen.value && 'xl:pr-[29rem]'"
    >
        <!--
            The scene is the whole experience before a playlist exists, so
            the background picker has to be reachable from here too.
        -->
        <!-- Wide screens keep these clear of the open browse panel, as the player does. -->
        <div
            class="absolute top-6 right-5 flex items-center gap-1 transition-[right] duration-300 ease-[var(--ease-out-soft)] md:top-8 md:right-8"
            :class="browse.isOpen.value && 'xl:right-[31rem]'"
        >
            <MusicBrowseButtons />
            <MusicAccountControls />
            <MusicSceneControls />
        </div>

        <div class="w-full max-w-[36rem] text-center">
            <h1
                data-enter
                class="text-[clamp(2rem,6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-white"
            >
                Bring your playlist into the atmosphere.
            </h1>

            <p
                data-enter
                class="mx-auto mt-5 max-w-[28rem] text-[15px] leading-relaxed text-balance text-white/50"
            >
                Search for something, or paste a link — a playlist, an album, a
                track or an artist. The scene follows it, track by track.
            </p>

            <!--
                Which services work, and the Spotify sign-in, live in the
                form's own status line: one place, stated once.
            -->
            <div data-enter class="mt-10">
                <MusicSourceForm autofocus />
            </div>

            <ClientOnly>
                <MusicJumpBackIn class="mt-10 text-left" />
            </ClientOnly>
        </div>
    </div>
</template>
