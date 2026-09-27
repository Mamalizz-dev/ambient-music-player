/**
 * How much of the product is on screen.
 *
 *  - `default`  the full layout: hero, playlist, transport bar.
 *  - `cinema`   browser fullscreen. The playlist steps aside and the current
 *               track takes the middle of the screen.
 *  - `zen`      everything hides so the scene can be watched on its own,
 *               with a small floating transport that fades when idle.
 *
 * Fullscreen state is read from the document rather than stored, so leaving
 * with Escape keeps the UI honest.
 */
export type PlayerViewMode = "default" | "cinema" | "zen";

export function usePlayerView() {
    const isZen = useState("view:zen", () => false);

    const {
        isFullscreen,
        toggle: toggleFullscreenElement,
        isSupported: isFullscreenSupported,
    } = useFullscreen();

    /** Cinema is fullscreen that zen has not overridden. */
    const isCinema = computed(() => isFullscreen.value && !isZen.value);

    const mode = computed<PlayerViewMode>(() =>
        isZen.value ? "zen" : isCinema.value ? "cinema" : "default",
    );

    /** True whenever the playlist should be out of the way. */
    const isFocused = computed(() => mode.value !== "default");

    function toggleZen(): void {
        isZen.value = !isZen.value;
    }

    async function toggleFullscreen(): Promise<void> {
        if (!isFullscreenSupported.value) return;
        try {
            await toggleFullscreenElement();
        } catch (error) {
            // Safari rejects the request outside a trusted gesture.
            console.error("[view] fullscreen was refused", error);
        }
    }

    // Leaving fullscreen from zen should land back in the normal layout
    // rather than in a half-state the listener did not ask for.
    watch(isFullscreen, (value) => {
        if (!value && isZen.value) isZen.value = false;
    });

    return {
        mode,
        isZen,
        isCinema,
        isFocused,
        isFullscreen,
        isFullscreenSupported,
        toggleZen,
        toggleFullscreen,
    };
}
