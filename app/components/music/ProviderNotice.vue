<script setup lang="ts">
const player = useMusicPlayer();

interface Notice {
    tone: "info" | "warning";
    icon: string;
    message: string;
    actionLabel?: string;
    action?: () => void;
}

/**
 * One honest line about whether playback is actually possible. It never
 * claims more than the provider allows.
 */
const notice = computed<Notice | null>(() => {
    const playbackError = player.playbackError.value;
    if (playbackError) {
        return {
            tone: "warning",
            icon: "i-lucide-triangle-alert",
            message: playbackError.message,
            actionLabel:
                playbackError.action === "connect-spotify" ? "Connect Spotify" : undefined,
            action:
                playbackError.action === "connect-spotify"
                    ? () => void player.connectProvider()
                    : undefined,
        };
    }

    const status = player.providerStatus.value;

    switch (status.kind) {
        case "auth-required":
            return {
                tone: "info",
                icon: "i-lucide-link",
                message: status.message ?? "Connect Spotify to start playback.",
                actionLabel: "Connect Spotify",
                action: () => void player.connectProvider(),
            };
        case "premium-required":
            return {
                tone: "warning",
                icon: "i-lucide-crown",
                message:
                    status.message ??
                    "Spotify only allows in-browser playback for Premium accounts.",
            };
        case "unsupported":
            return {
                tone: "warning",
                icon: "i-lucide-circle-slash",
                message: status.message ?? "Playback isn't available in this browser.",
            };
        case "connecting":
            return {
                tone: "info",
                icon: "i-lucide-loader-circle",
                message: status.message ?? "Connecting to Spotify…",
            };
        case "error":
            return {
                tone: "warning",
                icon: "i-lucide-triangle-alert",
                message: status.message ?? "Playback is unavailable right now.",
            };
        default:
            return null;
    }
});
</script>

<template>
    <Transition
        enter-active-class="transition duration-500 ease-[var(--ease-out-soft)]"
        enter-from-class="opacity-0 translate-y-1"
        leave-active-class="transition duration-200"
        leave-to-class="opacity-0"
    >
        <div
            v-if="notice"
            role="status"
            class="flex items-start gap-3 rounded-xl border px-3.5 py-3 text-[13px]"
            :class="
                notice.tone === 'warning'
                    ? 'border-amber-400/15 bg-amber-400/[0.06] text-amber-100/80'
                    : 'border-white/10 bg-white/[0.04] text-white/70'
            "
        >
            <UIcon
                :name="notice.icon"
                class="mt-px size-4 shrink-0"
                :class="notice.icon.includes('loader') && 'animate-spin'"
            />
            <p class="min-w-0 flex-1 leading-relaxed">{{ notice.message }}</p>

            <button
                v-if="notice.actionLabel"
                type="button"
                class="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[12px] font-medium text-white transition-colors hover:bg-white/20"
                @click="notice.action?.()"
            >
                {{ notice.actionLabel }}
            </button>
        </div>
    </Transition>
</template>
