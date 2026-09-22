/**
 * Publishes the current track to the OS — lock screen, media keys, the
 * notification shade. Entirely feature-detected: browsers without the API
 * simply never see any of this.
 */
export function useMediaSession(): void {
    if (!import.meta.client) return;

    const player = useMusicPlayer();

    const supported = "mediaSession" in navigator;
    if (!supported) return;

    const session = navigator.mediaSession;

    function setHandler(
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null,
    ): void {
        try {
            session.setActionHandler(action, handler);
        } catch {
            // Chrome throws for actions it does not implement.
        }
    }

    onMounted(() => {
        setHandler("play", () => void player.play());
        setHandler("pause", () => void player.pause());
        setHandler("nexttrack", () => void player.next());
        setHandler("previoustrack", () => void player.previous());
        setHandler("seekto", (details) => {
            if (typeof details.seekTime === "number") {
                void player.seek(details.seekTime * 1000);
            }
        });
    });

    watch(
        () => player.currentTrack.value,
        (track) => {
            if (!track) {
                session.metadata = null;
                return;
            }

            session.metadata = new MediaMetadata({
                title: track.title,
                artist: track.artist,
                album: track.album ?? "",
                artwork: track.artworkUrl
                    ? [{ src: track.artworkUrl, sizes: "512x512", type: "image/jpeg" }]
                    : [],
            });
        },
        { immediate: true },
    );

    watch(
        () => player.isPlaying.value,
        (playing) => {
            session.playbackState = playing ? "playing" : "paused";
        },
    );

    // Position is pushed once per second at most, alongside the time labels.
    watch(
        () => player.positionMs.value,
        (position) => {
            const duration = player.durationMs.value;
            if (!duration || !("setPositionState" in session)) return;

            try {
                session.setPositionState({
                    duration: duration / 1000,
                    position: Math.min(position, duration) / 1000,
                    playbackRate: 1,
                });
            } catch {
                // Safari rejects states it considers inconsistent.
            }
        },
    );

    onBeforeUnmount(() => {
        for (const action of [
            "play",
            "pause",
            "nexttrack",
            "previoustrack",
            "seekto",
        ] as const) {
            setHandler(action, null);
        }
        session.metadata = null;
    });
}
