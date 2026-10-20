<script setup lang="ts">
const props = withDefaults(
    defineProps<{
        icon: string;
        /** Required: these buttons never carry a visible text label. */
        label: string;
        size?: "sm" | "md" | "lg";
        variant?: "ghost" | "solid";
        active?: boolean;
        disabled?: boolean;
        loading?: boolean;
        pressed?: boolean;
        /** Overrides the icon's colour — for a brand mark that owns its own. */
        iconClass?: string;
    }>(),
    { size: "md", variant: "ghost", active: false, disabled: false, loading: false },
);

const sizeClass = computed(
    () =>
        ({
            sm: "size-8 rounded-lg",
            md: "size-10 rounded-xl",
            lg: "size-14 rounded-full",
        })[props.size],
);

const sizeIconClass = computed(
    () => ({ sm: "size-4", md: "size-[18px]", lg: "size-6" })[props.size],
);

const variantClass = computed(() => {
    if (props.variant === "solid") {
        return "bg-white text-black shadow-[0_8px_30px_-8px_rgb(255_255_255/0.45)] hover:bg-white/90 active:scale-[0.96]";
    }
    if (props.active) {
        return "text-[rgb(var(--ambient-accent))] hover:bg-white/8";
    }
    return "text-white/55 hover:text-white hover:bg-white/8";
});
</script>

<template>
    <button
        type="button"
        :aria-label="label"
        :title="label"
        :disabled="disabled || loading"
        :aria-pressed="pressed"
        :class="[
            sizeClass,
            variantClass,
            'relative inline-flex shrink-0 items-center justify-center transition-[color,background-color,transform,opacity] duration-200 ease-[var(--ease-out-soft)] disabled:pointer-events-none disabled:opacity-35',
        ]"
    >
        <UIcon
            :name="loading ? 'i-lucide-loader-circle' : icon"
            :class="[sizeIconClass, !loading && iconClass, loading && 'animate-spin']"
        />

        <!-- A dot, not a fill, so the row of controls keeps one silhouette. -->
        <span
            v-if="active && variant === 'ghost'"
            class="absolute -bottom-0.5 size-1 rounded-full bg-[rgb(var(--ambient-accent))]"
        />
    </button>
</template>
