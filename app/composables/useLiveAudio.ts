import {
    LiveAudioAnalyser,
    type LiveAudioFrame,
    type LiveBeat,
} from "~/utils/music/liveAudio";

/**
 * Live listening: the scene reacts to the sound this tab is actually making.
 *
 * No provider hands its audio to an embedding page — YouTube's iframe is
 * cross-origin, SoundCloud's widget too — so the only honest way to hear the
 * music is the one the browser offers the listener: sharing this tab. The
 * browser owns the prompt and the "stop sharing" control, and the listener
 * can end it at any moment.
 *
 * What is captured, and what is not:
 *
 *  - audio only. A screen share must ask for video, so the picture track is
 *    stopped the moment it arrives — it is never read, and a live video
 *    track would cost an encoder for nothing;
 *  - this tab only. `preferCurrentTab` offers just this one, and system and
 *    other-tab audio are excluded;
 *  - never a microphone, and nothing is recorded, stored or sent. The stream
 *    goes into an analyser and nowhere else.
 *
 * It belongs to the tab, not to a provider: once on, it drives the scene for
 * whatever plays here. That is the point for YouTube, which publishes no
 * loudness data at all, and an upgrade for SoundCloud, whose envelope is a
 * coarse summary of the track.
 *
 * Nothing per-frame touches Vue. Reactive state changes on transitions only;
 * frames and beats go to plain subscribers.
 */

export type LiveAudioStatus = "off" | "requesting" | "listening";

/** 2048 at 48kHz: 23Hz bins — enough to separate a kick from a bassline. */
const FFT_SIZE = 2048;
/** Analysis is capped near 60Hz; faster displays gain nothing measurable. */
const MIN_FRAME_MS = 14;
/** Silence for this long while listening means nothing is reaching us. */
const SILENCE_GRACE_MS = 2500;

interface Runtime {
    stream: MediaStream;
    context: AudioContext;
    source: MediaStreamAudioSourceNode;
    analyser: AnalyserNode;
    sink: GainNode;
    spectrum: Float32Array<ArrayBuffer>;
    waveform: Float32Array<ArrayBuffer>;
    engine: LiveAudioAnalyser;
    raf: number | null;
    lastFrameAt: number;
    lastAudibleAt: number;
}

let runtime: Runtime | null = null;

const beatListeners = new Set<(beat: LiveBeat) => void>();
const frameListeners = new Set<(frame: Readonly<LiveAudioFrame>) => void>();

/**
 * The browser options. Several are Chromium-only hints the DOM typings do
 * not know yet; browsers ignore what they do not understand.
 */
const CAPTURE_OPTIONS = {
    video: { displaySurface: "browser" },
    audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        // Keep playing out loud: the listener is still listening.
        suppressLocalAudioPlayback: false,
    },
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
    monitorTypeSurfaces: "exclude",
} as DisplayMediaStreamOptions;

/**
 * Only Chromium shares tab audio. Firefox and Safari accept the request but
 * hand back a silent picture, so offering the control there would be a lie.
 */
function detectSupport(): boolean {
    if (!import.meta.client) return false;
    if (!navigator.mediaDevices?.getDisplayMedia) return false;
    const agent = (
        navigator as Navigator & {
            userAgentData?: { mobile?: boolean; brands?: { brand: string }[] };
        }
    ).userAgentData;
    if (!agent || agent.mobile) return false;
    return Boolean(agent.brands?.some((entry) => entry.brand === "Chromium"));
}

export function useLiveAudio() {
    const status = useState<LiveAudioStatus>("live-audio:status", () => "off");
    const error = useState<string | null>("live-audio:error", () => null);
    /** False after a stretch of silence while listening. */
    const isHearing = useState<boolean>("live-audio:hearing", () => true);
    /** Settled on the client; false during SSR so markup never mismatches. */
    const isSupported = useState<boolean>("live-audio:supported", () => false);

    const isListening = computed(() => status.value === "listening");

    /* ---------------------------------------------------------------- */

    function loop(now: number): void {
        const current = runtime;
        if (!current) return;
        current.raf = requestAnimationFrame(loop);

        if (now - current.lastFrameAt < MIN_FRAME_MS) return;
        current.lastFrameAt = now;

        current.analyser.getFloatFrequencyData(current.spectrum);
        current.analyser.getFloatTimeDomainData(current.waveform);
        const beat = current.engine.process(current.spectrum, current.waveform, now);
        const frame = current.engine.frame;

        // Hearing rises on the first sound and falls only after a grace
        // period, so a pause or a quiet bar never flickers the UI.
        if (frame.audible) {
            current.lastAudibleAt = now;
            if (!isHearing.value) isHearing.value = true;
        } else if (isHearing.value && now - current.lastAudibleAt > SILENCE_GRACE_MS) {
            isHearing.value = false;
        }

        for (const listener of frameListeners) listener(frame);
        if (beat) for (const listener of beatListeners) listener(beat);
    }

    function teardown(): void {
        const current = runtime;
        runtime = null;
        if (!current) return;

        if (current.raf !== null) cancelAnimationFrame(current.raf);
        current.stream.getTracks().forEach((track) => track.stop());
        current.source.disconnect();
        current.analyser.disconnect();
        current.sink.disconnect();
        void current.context.close().catch(() => undefined);
    }

    function stop(): void {
        teardown();
        status.value = "off";
        isHearing.value = true;
    }

    async function start(): Promise<boolean> {
        if (!import.meta.client || status.value !== "off") return isListening.value;

        error.value = null;
        if (!detectSupport()) {
            error.value = "Live listening needs Chrome or Edge on a computer.";
            return false;
        }

        status.value = "requesting";

        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getDisplayMedia(CAPTURE_OPTIONS);
        } catch (reason) {
            status.value = "off";
            // Dismissing the prompt is a choice, not a failure.
            const cancelled =
                reason instanceof DOMException && reason.name === "NotAllowedError";
            error.value = cancelled ? null : "The browser wouldn't share this tab's sound.";
            return false;
        }

        // The picture was only ever the price of asking. Stop it at once.
        stream.getVideoTracks().forEach((track) => track.stop());

        const audio = stream.getAudioTracks()[0];
        if (!audio) {
            stream.getTracks().forEach((track) => track.stop());
            status.value = "off";
            error.value =
                "No sound came with the share. Choose this tab and keep “Also share tab audio” on.";
            return false;
        }

        try {
            const context = new AudioContext({ latencyHint: "interactive" });
            const source = context.createMediaStreamSource(stream);
            const analyser = context.createAnalyser();
            analyser.fftSize = FFT_SIZE;
            // The detector does its own smoothing; the analyser's would blur
            // every attack before the detector ever saw it.
            analyser.smoothingTimeConstant = 0;

            // A silent path to the output keeps the graph pulled in every
            // browser. Nothing is ever heard twice: the gain is zero.
            const sink = context.createGain();
            sink.gain.value = 0;
            source.connect(analyser);
            analyser.connect(sink);
            sink.connect(context.destination);

            runtime = {
                stream,
                context,
                source,
                analyser,
                sink,
                spectrum: new Float32Array(analyser.frequencyBinCount),
                waveform: new Float32Array(analyser.fftSize),
                engine: new LiveAudioAnalyser(context.sampleRate, analyser.fftSize),
                raf: null,
                lastFrameAt: 0,
                lastAudibleAt: performance.now(),
            };

            // The browser's own "Stop sharing" ends the track, not us.
            audio.addEventListener("ended", stop, { once: true });

            await context.resume();
            isHearing.value = true;
            status.value = "listening";
            runtime.raf = requestAnimationFrame(loop);
            return true;
        } catch (reason) {
            console.error("[live-audio] analyser failed to start", reason);
            stream.getTracks().forEach((track) => track.stop());
            teardown();
            status.value = "off";
            error.value = "Couldn't start listening to this tab.";
            return false;
        }
    }

    function toggle(): void {
        if (status.value === "listening") stop();
        else void start();
    }

    /** Called with every analysed frame (~60Hz). Returns an unsubscribe. */
    function onFrame(listener: (frame: Readonly<LiveAudioFrame>) => void): () => void {
        frameListeners.add(listener);
        return () => frameListeners.delete(listener);
    }

    /** Called the moment a beat is confirmed. Returns an unsubscribe. */
    function onBeat(listener: (beat: LiveBeat) => void): () => void {
        beatListeners.add(listener);
        return () => beatListeners.delete(listener);
    }

    /** The latest frame, or null when not listening. Non-reactive. */
    function readFrame(): Readonly<LiveAudioFrame> | null {
        return runtime?.engine.frame ?? null;
    }

    /** For the debug panel: filterbank band centres, in Hz. */
    function bandCenters(): Float32Array | null {
        return runtime?.engine.bandCenters ?? null;
    }

    if (import.meta.client) {
        onMounted(() => {
            isSupported.value = detectSupport();
        });
    }

    return {
        status: readonly(status),
        error: readonly(error),
        isHearing: readonly(isHearing),
        isSupported: readonly(isSupported),
        isListening,
        start,
        stop,
        toggle,
        onFrame,
        onBeat,
        readFrame,
        bandCenters,
    };
}
