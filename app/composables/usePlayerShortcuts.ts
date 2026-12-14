const SEEK_STEP_MS = 5000;
const VOLUME_STEP = 0.05;

/** True when the keystroke belongs to whatever the listener is typing in. */
export function isTyping(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;

    if (target.isContentEditable) return true;

    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;

    // Custom widgets that accept text.
    return target.getAttribute("role") === "textbox";
}

/**
 * Transport shortcuts. Deliberately small: every binding maps to a control
 * that is also visible on screen.
 */
export function usePlayerShortcuts(): void {
    const player = useMusicPlayer();

    useEventListener(
        "keydown",
        (event: KeyboardEvent) => {
            if (event.defaultPrevented) return;
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            if (isTyping(event.target)) return;
            if (!player.currentTrack.value) return;

            switch (event.key) {
                case " ":
                case "Spacebar":
                    event.preventDefault();
                    void player.togglePlay();
                    break;
                case "ArrowRight":
                    event.preventDefault();
                    void player.nudge(SEEK_STEP_MS);
                    break;
                case "ArrowLeft":
                    event.preventDefault();
                    void player.nudge(-SEEK_STEP_MS);
                    break;
                case "ArrowUp":
                    event.preventDefault();
                    player.setVolume(player.volume.value + VOLUME_STEP);
                    break;
                case "ArrowDown":
                    event.preventDefault();
                    player.setVolume(player.volume.value - VOLUME_STEP);
                    break;
                default:
                    break;
            }

            switch (event.key.toLowerCase()) {
                case "n":
                    event.preventDefault();
                    void player.next();
                    break;
                case "p":
                    event.preventDefault();
                    void player.previous();
                    break;
                case "m":
                    event.preventDefault();
                    player.toggleMute();
                    break;
                default:
                    break;
            }
        },
        { passive: false },
    );
}
