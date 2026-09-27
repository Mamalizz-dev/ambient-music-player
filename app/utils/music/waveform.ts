/**
 * Amplitude envelopes.
 *
 * SoundCloud publishes the waveform of every track as JSON so embedders can
 * draw it — the same data its own player uses. Sampling it at the playhead
 * gives a genuine loudness signal, which is what makes the scene react to a
 * drop instead of to a guess.
 *
 * This is metadata, not audio: nothing here touches a stream. Spotify serves
 * no equivalent, so Spotify falls back to playback state.
 */

export interface TrackEnvelope {
    samples: Float32Array;
    /**
     * The track's own quiet and loud reference points. Normalising against
     * these rather than against 0→1 keeps a quiet acoustic track as
     * expressive as a loud one.
     */
    floor: number;
    ceiling: number;
}

const cache = new Map<string, TrackEnvelope | null>();
const inflight = new Map<string, Promise<TrackEnvelope | null>>();

const FETCH_TIMEOUT_MS = 6000;

interface WaveformPayload {
    width?: number;
    height?: number;
    samples?: number[];
}

/** Percentile without sorting the whole array twice. */
function percentile(sorted: Float32Array, q: number): number {
    const index = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
    return sorted[index]!;
}

async function load(url: string): Promise<TrackEnvelope | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
        const response = await fetch(url, {
            signal: controller.signal,
            mode: "cors",
            credentials: "omit",
        });
        if (!response.ok) return null;

        const payload = (await response.json()) as WaveformPayload;
        const samples = payload.samples;
        if (!Array.isArray(samples) || samples.length < 8) return null;

        // `height` is the peak the samples are drawn against.
        const peak = payload.height && payload.height > 0 ? payload.height : 140;

        const normalized = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) {
            const value = samples[i]! / peak;
            normalized[i] = value < 0 ? 0 : value > 1 ? 1 : value;
        }

        const sorted = Float32Array.from(normalized).sort();
        const floor = percentile(sorted, 0.05);
        const ceiling = percentile(sorted, 0.97);

        // A heavily compressed master has a narrow envelope. Stretching that
        // to the full range would make an already-loud track read as loud
        // *everywhere*, so the range has a floor on how far it may open up.
        const MIN_RANGE = 0.14;

        return {
            samples: normalized,
            floor,
            ceiling: ceiling - floor < MIN_RANGE ? floor + MIN_RANGE : ceiling,
        };
    } catch {
        // Offline, CORS refused, or malformed — the caller falls back.
        return null;
    } finally {
        window.clearTimeout(timer);
    }
}

/** Resolves (and caches) the envelope for a track. Null when unavailable. */
export function getWaveform(
    url: string | undefined | null,
): Promise<TrackEnvelope | null> {
    if (!import.meta.client || !url) return Promise.resolve(null);

    if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);

    const pending = inflight.get(url);
    if (pending) return pending;

    const request = load(url)
        .then((result) => {
            cache.set(url, result);
            return result;
        })
        .finally(() => inflight.delete(url));

    inflight.set(url, request);
    return request;
}

/**
 * Reads the envelope at a point in the track, interpolating between samples
 * so the result moves smoothly rather than in steps, and normalising against
 * the track's own dynamic range.
 *
 * @param progress 0 → 1 through the track.
 * @returns loudness, 0 → 1.
 */
export function sampleEnvelope(
    envelope: TrackEnvelope,
    progress: number,
): number {
    const { samples, floor, ceiling } = envelope;

    const clamped = progress < 0 ? 0 : progress > 1 ? 1 : progress;
    const position = clamped * (samples.length - 1);

    const index = Math.floor(position);
    const next = Math.min(index + 1, samples.length - 1);
    const fraction = position - index;

    const raw = samples[index]! * (1 - fraction) + samples[next]! * fraction;
    const scaled = (raw - floor) / (ceiling - floor);

    return scaled < 0 ? 0 : scaled > 1 ? 1 : scaled;
}
