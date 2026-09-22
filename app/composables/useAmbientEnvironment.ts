import gsap from "gsap";
import type { SmokeSceneControls } from "~/composables/useSmokeScene";
import {
    FALLBACK_PALETTE,
    getArtworkPalette,
    getCachedArtworkPalette,
    type AmbientPalette,
} from "~/utils/music/artworkPalette";
import {
    getWaveform,
    sampleEnvelope,
    type TrackEnvelope,
} from "~/utils/music/waveform";
import { toRgbTriplet, type Rgb } from "~/utils/color";

/**
 * Turns "what is playing" into "what the room looks like".
 *
 * Two signals drive it:
 *
 *  - colour, extracted from the artwork once per track and tweened;
 *  - loudness, read from the provider's own published amplitude envelope at
 *    the playhead. That is real audio data, so the scene genuinely swells on
 *    a chorus and drops out in a breakdown. Providers without an envelope
 *    fall back to playback state.
 *
 * Colours are published as CSS custom properties — never Tailwind classes —
 * and the only animated property downstream is `opacity`, which the
 * compositor handles without repainting.
 */

/** 20Hz. The envelope itself is coarser; the scene's springs smooth it. */
const ENERGY_INTERVAL_MS = 50;
/** Only touch the DOM when the value moved enough to see. */
const ENERGY_WRITE_EPSILON = 0.012;
/** Above this, a rise in loudness counts as a hit worth punctuating. */
const TRANSIENT_THRESHOLD = 0.055;

interface TweenChannels {
    pr: number;
    pg: number;
    pb: number;
    sr: number;
    sg: number;
    sb: number;
    ar: number;
    ag: number;
    ab: number;
    ur: number;
    ug: number;
    ub: number;
}

function channelsFrom(palette: AmbientPalette): TweenChannels {
    return {
        pr: palette.primary.r,
        pg: palette.primary.g,
        pb: palette.primary.b,
        sr: palette.secondary.r,
        sg: palette.secondary.g,
        sb: palette.secondary.b,
        ar: palette.accent.r,
        ag: palette.accent.g,
        ab: palette.accent.b,
        ur: palette.surface.r,
        ug: palette.surface.g,
        ub: palette.surface.b,
    };
}

export function useAmbientEnvironment(smoke: Ref<SmokeSceneControls | null>) {
    /** The palette currently on screen — used for artwork glow and accents. */
    const palette = shallowRef<AmbientPalette>(FALLBACK_PALETTE);
    /** True when the current track exposes a real amplitude envelope. */
    const hasEnergySignal = ref(false);

    // The whole system writes to `document` and drives a GSAP ticker, so it
    // exists only in the browser. The markup renders identically without it
    // because the CSS variables have real defaults in `:root`.
    if (!import.meta.client) return { palette, hasEnergySignal };

    const player = useMusicPlayer();
    const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

    const channels = channelsFrom(FALLBACK_PALETTE);
    let tween: gsap.core.Tween | null = null;
    /** Guards against a slow palette extraction landing after a track change. */
    let paletteToken = 0;

    /* ---------------------------------------------------------------- */
    /* Colour                                                            */
    /* ---------------------------------------------------------------- */

    function writeColorVars(): void {
        const root = document.documentElement.style;
        const rgb = (r: number, g: number, b: number): Rgb => ({ r, g, b });

        root.setProperty(
            "--ambient-primary",
            toRgbTriplet(rgb(channels.pr, channels.pg, channels.pb)),
        );
        root.setProperty(
            "--ambient-secondary",
            toRgbTriplet(rgb(channels.sr, channels.sg, channels.sb)),
        );
        root.setProperty(
            "--ambient-accent",
            toRgbTriplet(rgb(channels.ar, channels.ag, channels.ab)),
        );
        root.setProperty(
            "--ambient-surface",
            toRgbTriplet(rgb(channels.ur, channels.ug, channels.ub)),
        );
    }

    function applyPalette(next: AmbientPalette, immediate = false): void {
        palette.value = next;
        smoke.value?.setColors(next.primary, next.secondary);

        const destination = channelsFrom(next);
        tween?.kill();

        if (immediate || prefersReducedMotion.value) {
            Object.assign(channels, destination);
            writeColorVars();
            return;
        }

        tween = gsap.to(channels, {
            ...destination,
            duration: 1.5,
            ease: "power2.out",
            onUpdate: writeColorVars,
        });
    }

    /* ---------------------------------------------------------------- */
    /* Loudness                                                          */
    /* ---------------------------------------------------------------- */

    let envelope: TrackEnvelope | null = null;
    let envelopeToken = 0;

    /** Fast and slow followers; their gap is the onset detector. */
    let fast = 0.3;
    let slow = 0.3;
    let lastWritten = -1;

    function writeEnergy(value: number): void {
        if (Math.abs(value - lastWritten) < ENERGY_WRITE_EPSILON) return;
        lastWritten = value;
        document.documentElement.style.setProperty("--ambient-energy", value.toFixed(3));
    }

    function idleEnergy(): number {
        if (!player.currentTrack.value) return 0.24;
        return player.isPlaying.value ? 0.55 : 0.28;
    }

    function tickEnergy(): void {
        const controls = smoke.value;
        const duration = player.durationMs.value;

        let level: number;

        if (envelope && player.isPlaying.value && duration > 0) {
            // Real data: the provider's own amplitude envelope, read at the
            // playhead. `getPositionMs()` is the non-reactive playhead, so
            // this never triggers a render.
            level = sampleEnvelope(envelope, player.getPositionMs() / duration);
        } else {
            level = idleEnergy();
        }

        fast += (level - fast) * 0.34;
        slow += (level - slow) * 0.05;

        const transient = fast - slow;
        if (
            transient > TRANSIENT_THRESHOLD &&
            envelope &&
            player.isPlaying.value
        ) {
            controls?.pulse(Math.min(1.4, transient * 7));
        }

        controls?.setEnergy(fast);
        writeEnergy(fast);
    }

    const energyLoop = useIntervalFn(tickEnergy, ENERGY_INTERVAL_MS, {
        immediate: false,
    });

    /* ---------------------------------------------------------------- */
    /* Reactions                                                         */
    /* ---------------------------------------------------------------- */

    watch(
        () => player.currentTrack.value?.artworkUrl ?? null,
        async (artworkUrl) => {
            const token = ++paletteToken;

            if (!artworkUrl) {
                applyPalette(FALLBACK_PALETTE);
                return;
            }

            // A cached palette applies in the same tick as the artwork swap,
            // so the two never arrive out of step.
            const cached = getCachedArtworkPalette(artworkUrl);
            if (cached) {
                applyPalette(cached);
                return;
            }

            const extracted = await getArtworkPalette(artworkUrl);
            if (token === paletteToken) applyPalette(extracted);
        },
        { immediate: true },
    );

    watch(
        () => player.currentTrack.value?.waveformUrl ?? null,
        async (waveformUrl) => {
            const token = ++envelopeToken;
            envelope = null;
            hasEnergySignal.value = false;

            if (!waveformUrl) return;

            const loaded = await getWaveform(waveformUrl);
            if (token !== envelopeToken) return;

            envelope = loaded;
            hasEnergySignal.value = Boolean(loaded);
        },
        { immediate: true },
    );

    watch(
        () => player.isPlaying.value,
        (playing) => {
            smoke.value?.setPlaying(playing);
            if (playing) energyLoop.resume();
            else {
                energyLoop.pause();
                // Settle to the paused level rather than freezing mid-swell.
                fast = idleEnergy();
                slow = fast;
                smoke.value?.setEnergy(fast);
                writeEnergy(fast);
            }
        },
        { immediate: true },
    );

    // A new track kicks the smoke, then it settles on its own. The loudness
    // followers reset too, so a quiet opening does not inherit the last
    // track's crescendo.
    watch(
        () => player.trackChangeTick.value,
        () => {
            fast = idleEnergy();
            slow = fast;
            smoke.value?.pulse(1.2);
        },
    );

    // The scene may mount after the first track is already cued.
    watch(smoke, (controls) => {
        if (!controls) return;
        controls.setColors(palette.value.primary, palette.value.secondary);
        controls.setPlaying(player.isPlaying.value);
        controls.setEnergy(fast);
    });

    onBeforeUnmount(() => {
        energyLoop.pause();
        tween?.kill();
        tween = null;
    });

    return { palette, hasEnergySignal };
}
