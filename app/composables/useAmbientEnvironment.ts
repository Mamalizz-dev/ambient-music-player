import gsap from "gsap";
import type { AmbientSceneControls } from "~/composables/useAmbientField";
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
 * Colour is extracted from the artwork once per track and tweened. Movement
 * comes from the best signal available, in this order:
 *
 *  1. **live listening** — the tab's own sound, analysed as it plays (see
 *     `useLiveAudio`). Beats land on the beat, and bass, mids and treble
 *     keep the scene moving between them. Any provider, once the listener
 *     has shared the tab;
 *  2. **the published envelope** — SoundCloud's amplitude summary, read at
 *     the playhead. Real data, so the scene swells on a chorus and drops out
 *     in a breakdown, but coarse: one sample per tenth of a second or so;
 *  3. **playback state**, when there is nothing to hear.
 *
 * Colours are published as CSS custom properties — never Tailwind classes —
 * and the only animated property downstream is `opacity`, which the
 * compositor handles without repainting.
 */

/** 20Hz. The envelope itself is coarser; the scene's springs smooth it. */
const ENERGY_INTERVAL_MS = 50;
/** Only touch the DOM when the value moved enough to see. */
const ENERGY_WRITE_EPSILON = 0.012;
/**
 * Above this, a rise in loudness counts as a hit worth punctuating.
 *
 * Measured against the real envelopes of four tracks rather than tuned by
 * eye. At 0.07 the rate collapsed on anything without a hard transient —
 * 25/min on one track, 35/min on another, against the 90–140/min a 90–140bpm
 * song should produce. Whole songs went by with the scene barely moving,
 * which is what "not connected to the music" actually was.
 *
 * At 0.03 the same four tracks give 93, 103, 156 and 178 per minute: every
 * one of them in musical territory.
 */
const TRANSIENT_THRESHOLD = 0.03;
/** Ticks to wait after an accent. 2 * 50ms — no two hits inside 100ms. */
const ONSET_REFRACTORY_TICKS = 2;
/**
 * Onset size → kick strength.
 *
 * A lower threshold means smaller onsets, so this scales up to compensate.
 * The floor matters: anything that cleared the threshold *is* a beat, and
 * should be felt as one even when the envelope's rise was shallow.
 */
const BEAT_GAIN = 10;
const BEAT_MIN = 0.5;
const BEAT_MAX = 1.3;

/**
 * Envelope follower, asymmetric on purpose: it snaps up on an attack and
 * eases back down, which is what makes a hit land on the beat instead of
 * smearing across it.
 */
const ATTACK = 0.55;
const RELEASE = 0.12;
/** The slow term. Drives brightness and shape, so it must never be spiky. */
const SUSTAIN_SMOOTHING = 0.07;
/**
 * Read slightly ahead of the playhead, so the response lands on the beat.
 *
 * This was 120ms while a pulse took ~100ms to peak in the scene. The scene
 * now peaks within a frame of a pulse, so most of that lead would put every
 * hit ahead of the music it belongs to — and a flash before the sound reads
 * as wrong far sooner than one just after it. What remains covers the
 * followers' own lag.
 */
const LOOKAHEAD_MS = 40;

/**
 * Live beats → pulse strength. A kick gets the full range; any other onset
 * is scaled down, and the faintest non-kick ones — in practice hi-hats in a
 * sparse passage — are let go. A breakdown of nothing but hats otherwise
 * kept the scene twitching two or three times a second.
 */
const LIVE_ACCENT_WEIGHT = 0.7;
const LIVE_MIN_ACCENT = 0.4;

/** Which signal is driving the scene this tick. */
type EnergySource = "live" | "envelope" | "playback";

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

export function useAmbientEnvironment(smoke: Ref<AmbientSceneControls | null>) {
    /** The palette currently on screen — used for artwork glow and accents. */
    const palette = shallowRef<AmbientPalette>(FALLBACK_PALETTE);
    /** True when the scene follows real audio: live listening or an envelope. */
    const hasEnergySignal = ref(false);

    // The whole system writes to `document` and drives a GSAP ticker, so it
    // exists only in the browser. The markup renders identically without it
    // because the CSS variables have real defaults in `:root`.
    if (!import.meta.client) return { palette, hasEnergySignal };

    const player = useMusicPlayer();
    const live = useLiveAudio();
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
    let follower = 0.3;
    let sustain = 0.3;
    let lastWritten = -1;
    let onsetCooldown = 0;

    function writeEnergy(value: number): void {
        if (Math.abs(value - lastWritten) < ENERGY_WRITE_EPSILON) return;
        lastWritten = value;
        document.documentElement.style.setProperty("--ambient-energy", value.toFixed(3));
    }

    function idleEnergy(): number {
        if (!player.currentTrack.value) return 0.24;
        return player.isPlaying.value ? 0.55 : 0.28;
    }

    function energySource(): EnergySource {
        if (!player.isPlaying.value) return "playback";
        // Listening but hearing nothing — muted, or the share carried no
        // sound — is not a signal, and would hold the scene at silence.
        if (live.isListening.value && live.isHearing.value) return "live";
        if (envelope && player.durationMs.value > 0) return "envelope";
        return "playback";
    }

    function tickEnergy(): void {
        const controls = smoke.value;
        const source = energySource();

        let level: number;

        if (source === "live") {
            // Beats and tone arrive on their own, at display rate, through
            // the subscriptions below. Only the slow loudness comes through
            // this loop, into the same followers the envelope uses.
            level = live.readFrame()?.level ?? idleEnergy();
        } else if (source === "envelope") {
            // Real data: the provider's own amplitude envelope, read at the
            // playhead. `getPositionMs()` is the non-reactive playhead, so
            // this never triggers a render.
            const at = (player.getPositionMs() + LOOKAHEAD_MS) / player.durationMs.value;
            level = sampleEnvelope(envelope!, at);
        } else {
            level = idleEnergy();
        }

        follower += (level - follower) * (level > follower ? ATTACK : RELEASE);
        sustain += (follower - sustain) * SUSTAIN_SMOOTHING;

        // Two separate outputs: the gap between the followers is an onset,
        // which becomes movement, while the slow term becomes brightness.
        const onset = follower - sustain;

        if (onsetCooldown > 0) {
            onsetCooldown--;
        } else if (source === "envelope" && onset > TRANSIENT_THRESHOLD) {
            onsetCooldown = ONSET_REFRACTORY_TICKS;
            controls?.pulse(
                Math.min(BEAT_MAX, Math.max(BEAT_MIN, onset * BEAT_GAIN)),
            );
        }

        // Slight gamma keeps quiet detail readable without letting a loud
        // master sit pinned at the top of the range.
        const shaped = sustain <= 0 ? 0 : Math.pow(sustain, 1.15);

        controls?.setEnergy(shaped);
        writeEnergy(shaped);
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

    function refreshSignal(): void {
        hasEnergySignal.value = Boolean(envelope) || live.isListening.value;
    }

    watch(
        () => player.currentTrack.value?.waveformUrl ?? null,
        async (waveformUrl) => {
            const token = ++envelopeToken;
            envelope = null;
            refreshSignal();

            if (!waveformUrl) return;

            const loaded = await getWaveform(waveformUrl);
            if (token !== envelopeToken) return;

            envelope = loaded;
            refreshSignal();
        },
        { immediate: true },
    );

    /* ---------------------------------------------------------------- */
    /* Live listening                                                    */
    /* ---------------------------------------------------------------- */

    // Straight from the analyser to the scene, at display rate. Routing a
    // beat through the 20Hz loop above would add up to 50ms to every hit,
    // and timing is the whole difference between "reacts" and "in time".
    const stopBeats = live.onBeat((beat) => {
        if (!player.isPlaying.value) return;
        if (!beat.kick && beat.strength < LIVE_MIN_ACCENT) return;

        const weight = beat.kick ? 1 : LIVE_ACCENT_WEIGHT;
        smoke.value?.pulse(weight * (BEAT_MIN + (BEAT_MAX - BEAT_MIN) * beat.strength));
    });

    // Silence reports a neutral tone on its own, so a pause needs no
    // special case here.
    const stopFrames = live.onFrame((frame) => {
        smoke.value?.setTone(frame.bass, frame.mid, frame.treble);
    });

    watch(
        () => live.isListening.value,
        (listening) => {
            refreshSignal();
            if (!listening) smoke.value?.setTone(0, 0, 0);
        },
    );

    watch(
        () => player.isPlaying.value,
        (playing) => {
            smoke.value?.setPlaying(playing);
            if (playing) energyLoop.resume();
            else {
                energyLoop.pause();
                // Settle to the paused level rather than freezing mid-swell.
                follower = idleEnergy();
                sustain = follower;
                onsetCooldown = 0;
                smoke.value?.setEnergy(follower);
                writeEnergy(follower);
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
            follower = idleEnergy();
            sustain = follower;
            onsetCooldown = 0;
            smoke.value?.pulse(1);
        },
    );

    // The scene may mount after the first track is already cued.
    watch(smoke, (controls) => {
        if (!controls) return;
        controls.setColors(palette.value.primary, palette.value.secondary);
        controls.setPlaying(player.isPlaying.value);
        controls.setEnergy(sustain);
    });

    onBeforeUnmount(() => {
        energyLoop.pause();
        stopBeats();
        stopFrames();
        tween?.kill();
        tween = null;
    });

    return { palette, hasEnergySignal };
}
