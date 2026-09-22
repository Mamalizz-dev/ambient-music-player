<script setup lang="ts">
import gsap from "gsap";

const root = useTemplateRef<HTMLDivElement>("root");
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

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

            <p
                data-enter
                class="mt-10 flex items-center justify-center gap-2.5 text-[11px] font-medium tracking-[0.14em] text-white/25 uppercase"
            >
                <span>Spotify</span>
                <span class="size-0.5 rounded-full bg-white/25" />
                <span>SoundCloud</span>
            </p>
        </div>
    </div>
</template>
