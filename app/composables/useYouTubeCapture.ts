/**
 * Optional, user-approved tab-audio capture for YouTube beat response.
 *
 * The browser owns the permission prompt. We never request a microphone and
 * the captured stream is connected only to an analyser, not back to output.
 */
interface CaptureRuntime {
    stream: MediaStream;
    context: AudioContext;
    analyser: AnalyserNode;
    spectrum: Float32Array<ArrayBuffer>;
    analysis: AudioAnalyzer;
}

let runtime: CaptureRuntime | null = null;
const EMPTY_ANALYSIS = createEmptyAnalysis();

export function useYouTubeCapture() {
    const active = useState<boolean>("youtube:capture-active", () => false);
    const pending = useState<boolean>("youtube:capture-pending", () => false);
    const error = useState<string | null>("youtube:capture-error", () => null);
    const analysis = useState<AudioAnalysisSnapshot>(
        "youtube:analysis",
        createEmptyAnalysis,
    );
    const revision = useState<number>("youtube:analysis-revision", () => 0);

    function stop(): void {
        const current = runtime;
        runtime = null;
        current?.stream.getTracks().forEach((track) => track.stop());
        void current?.context.close();
        active.value = false;
        pending.value = false;
    }

    async function start(): Promise<boolean> {
        if (!import.meta.client || active.value || pending.value) return active.value;
        if (!navigator.mediaDevices?.getDisplayMedia) {
            error.value = "This browser does not support tab-audio capture.";
            return false;
        }

        pending.value = true;
        error.value = null;

        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({
                video: true,
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false,
                },
            });

            if (!stream.getAudioTracks().length) {
                stream.getTracks().forEach((track) => track.stop());
                throw new Error("no-audio-track");
            }

            const context = new AudioContext();
            const analyser = context.createAnalyser();
            analyser.fftSize = 512;
            analyser.smoothingTimeConstant = 0.15;
            const source = context.createMediaStreamSource(stream);
            source.connect(analyser);

            const next: CaptureRuntime = {
                stream,
                context,
                analyser,
                spectrum: new Float32Array(analyser.frequencyBinCount),
                analysis: new AudioAnalyzer(context.sampleRate, analyser.fftSize),
            };
            runtime = next;
            stream.getTracks().forEach((track) => {
                track.addEventListener("ended", stop, { once: true });
            });
            await context.resume();
            active.value = true;
            return true;
        } catch (captureError) {
            error.value =
                captureError instanceof DOMException && captureError.name === "NotAllowedError"
                    ? "Tab sharing was cancelled."
                    : "Could not capture YouTube audio from this tab.";
            stop();
            return false;
        } finally {
            pending.value = false;
        }
    }

    /**
     * Returns a normalized 0..1 spectral energy value for the current tab.
     * Reading this is intentionally non-reactive and safe inside a 20Hz loop.
     */
    function getAnalysis(): AudioAnalysisSnapshot {
        const current = runtime;
        if (!current || !active.value) return EMPTY_ANALYSIS;
        current.analyser.getFloatFrequencyData(current.spectrum);
        for (let index = 0; index < current.spectrum.length; index++) {
            const decibels = current.spectrum[index]!;
            current.spectrum[index] = Number.isFinite(decibels)
                ? Math.min(1, Math.max(0, (decibels + 100) / 80))
                : 0;
        }
        const next = current.analysis.analyze(current.spectrum);
        analysis.value = next;
        revision.value++;
        return next;
    }

    onBeforeUnmount(() => {
        // The global capture belongs to the page, so individual composable
        // consumers must not stop it when they unmount.
    });

    function getSpectrum(): Float32Array<ArrayBuffer> | null {
        return runtime?.spectrum ?? null;
    }

    return {
        active,
        pending,
        error,
        analysis,
        revision,
        start,
        stop,
        getAnalysis,
        getSpectrum,
    };
}
import {
    AudioAnalyzer,
    createEmptyAnalysis,
    type AudioAnalysisSnapshot,
} from "~/utils/music/audioAnalysis";
