<script setup lang="ts">
import gsap from "gsap";

/**
 * The only chrome left in zen view: a floating transport that recedes when
 * the listener stops interacting, so the scene has the screen to itself.
 */
const player = useMusicPlayer();
const view = usePlayerView();
const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const root = useTemplateRef<HTMLElement>("root");

/** Any pointer or key activity anywhere brings it back. */
const { idle } = useIdle(3200);
const isPointerOver = ref(false);
const hasFocusWithin = ref(false);

const isDimmed = computed(
    () => idle.value && !isPointerOver.value && !hasFocusWithin.value,
);

const track = computed(() => player.currentTrack.value);

onMounted(() => {
    if (prefersReducedMotion.value || !root.value) return;
    gsap.from(root.value, {
        y: 28,
        opacity: 0,
        duration: 0.7,
        ease: "power3.out",
        clearProps: "transform",
    });
});
</script>

<template>
    <div
        ref="root"
        class="fixed inset-x-0 bottom-6 z-40 flex justify-center px-4"
        @pointerenter="isPointerOver = true"
        @pointerleave="isPointerOver = false"
        @focusin="hasFocusWithin = true"
        @focusout="hasFocusWithin = false"
    >
        <div
            class="glass zen-pill flex max-w-[min(30rem,100%)] items-center gap-3 rounded-2xl py-2 pr-2 pl-2.5"
            :class="isDimmed ? 'zen-pill--dim' : 'zen-pill--awake'"
        >
            <div
                class="size-11 shrink-0 overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/10"
            >
                <img
                    v-if="track?.artworkUrl"
                    :src="track.artworkUrl"
                    alt=""
                    class="size-full object-cover"
                    decoding="async"
                />
                <div v-else class="flex size-full items-center justify-center">
                    <UIcon name="i-lucide-music" class="size-4 text-white/25" />
                </div>
            </div>

            <div class="min-w-0 flex-1">
                <p class="truncate text-[13px] font-medium text-white">
                    {{ track?.title ?? "Nothing cued" }}
                </p>
                <p class="truncate text-[12px] text-white/45">
                    {{ track?.artist ?? "" }}
                </p>
            </div>

            <MusicControls compact />

            <span class="mx-0.5 h-6 w-px shrink-0 bg-white/10" />

            <UiIconButton
                icon="i-lucide-eye"
                label="Show the player"
                size="sm"
                @click="view.toggleZen()"
            />
        </div>
    </div>
</template>

<style scoped>
.zen-pill {
    /* Opacity only: the compositor handles this without a repaint. */
    transition: opacity 600ms var(--ease-out-soft);
    will-change: opacity;
}

.zen-pill--awake {
    opacity: 1;
}

.zen-pill--dim {
    opacity: 0.22;
}

@media (prefers-reduced-motion: reduce) {
    .zen-pill {
        transition-duration: 1ms;
    }
}
</style>
