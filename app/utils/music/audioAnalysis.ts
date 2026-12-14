export const AUDIO_BANDS = [
    { id: "subBass", label: "Sub bass", min: 20, max: 60 },
    { id: "bass", label: "Bass", min: 60, max: 250 },
    { id: "lowMid", label: "Low mid", min: 250, max: 500 },
    { id: "mid", label: "Mid", min: 500, max: 2000 },
    { id: "upperMid", label: "Upper mid", min: 2000, max: 4000 },
    { id: "high", label: "High", min: 4000, max: 8000 },
    { id: "air", label: "Air", min: 8000, max: 20000 },
] as const;

export type AudioBandId = (typeof AUDIO_BANDS)[number]["id"];

export interface AudioBandSnapshot {
    rms: number;
    normalized: number;
    peak: number;
    flux: number;
}

export type AudioBandMap = Record<AudioBandId, AudioBandSnapshot>;

export interface AudioAnalysisSnapshot {
    bands: AudioBandMap;
    energy: number;
    flux: number;
    kick: number;
    snare: number;
    hiHat: number;
    onset: number;
    drop: number;
}

export function createEmptyAnalysis(): AudioAnalysisSnapshot {
    return {
        bands: createBandMap(EMPTY_BAND),
        energy: 0,
        flux: 0,
        kick: 0,
        snare: 0,
        hiHat: 0,
        onset: 0,
        drop: 0,
    };
}

interface BandState {
    rms: number;
    peak: number;
    floor: number;
    ceiling: number;
    flux: number;
}

const EMPTY_BAND = (): AudioBandSnapshot => ({
    rms: 0,
    normalized: 0,
    peak: 0,
    flux: 0,
});

function createBandMap<T>(factory: () => T): Record<AudioBandId, T> {
    return {
        subBass: factory(),
        bass: factory(),
        lowMid: factory(),
        mid: factory(),
        upperMid: factory(),
        high: factory(),
        air: factory(),
    };
}

function approach(current: number, target: number, attack: number, release: number): number {
    return current + (target - current) * (target > current ? attack : release);
}

export class AudioAnalyzer {
    private readonly frequencyBin: number;
    private readonly ranges = createBandMap(() => ({ start: 0, end: 0 }));
    private readonly state = createBandMap<BandState>(() => ({
        rms: 0,
        peak: 0,
        floor: 0.008,
        ceiling: 0.15,
        flux: 0,
    }));
    private readonly previous: Float32Array;
    private readonly snapshot = createEmptyAnalysis();
    private previousEnergy = 0;

    constructor(sampleRate: number, fftSize: number) {
        this.frequencyBin = sampleRate / fftSize;
        const bins = fftSize / 2;
        for (const band of AUDIO_BANDS) {
            this.ranges[band.id] = {
                start: Math.max(0, Math.ceil(band.min / this.frequencyBin)),
                end: Math.min(bins, Math.max(1, Math.floor(band.max / this.frequencyBin))),
            };
        }
        // The array is intentionally allocated once and reused by analyze().
        this.previous = new Float32Array(bins);
    }

    analyze(spectrum: Float32Array<ArrayBufferLike>): AudioAnalysisSnapshot {
        let totalEnergy = 0;
        let totalFlux = 0;

        for (const band of AUDIO_BANDS) {
            const range = this.ranges[band.id];
            const state = this.state[band.id];
            let square = 0;
            let peak = 0;
            let flux = 0;
            let count = 0;

            for (let index = range.start; index < range.end; index++) {
                const magnitude = Math.max(0, spectrum[index] ?? 0);
                square += magnitude * magnitude;
                peak = Math.max(peak, magnitude);
                const delta = magnitude - this.previous[index]!;
                if (delta > 0) flux += delta;
                count++;
                this.previous[index] = magnitude;
            }

            const rms = Math.sqrt(square / Math.max(1, count));
            const normalizedFlux = Math.min(1, (flux / Math.max(1, count)) * 4);
            state.floor = approach(state.floor, Math.min(state.floor, rms), 0.002, 0.001);
            state.ceiling = approach(
                state.ceiling,
                Math.max(state.ceiling, rms),
                0.012,
                0.001,
            );
            const rangeSize = Math.max(0.035, state.ceiling - state.floor);
            const normalized = Math.min(
                1,
                Math.max(0, (rms - state.floor) / rangeSize) * 1.35,
            );

            state.rms = approach(state.rms, normalized, 0.42, 0.11);
            state.peak = Math.max(state.rms, state.peak * 0.94);
            state.flux = approach(state.flux, normalizedFlux, 0.55, 0.16);
            totalEnergy += state.rms;
            totalFlux += state.flux;

            const output = this.snapshot.bands[band.id];
            output.rms = state.rms;
            output.normalized = normalized;
            output.peak = state.peak;
            output.flux = state.flux;
        }

        const bands = this.snapshot.bands;
        const energy =
            bands.subBass.rms * 0.18 +
            bands.bass.rms * 0.24 +
            bands.lowMid.rms * 0.12 +
            bands.mid.rms * 0.2 +
            bands.upperMid.rms * 0.12 +
            bands.high.rms * 0.09 +
            bands.air.rms * 0.05;
        const flux = totalFlux / AUDIO_BANDS.length;
        const lowFlux = (bands.subBass.flux * 0.55 + bands.bass.flux * 0.45);
        const kick = Math.min(1, lowFlux * 1.55 * (bands.subBass.rms * 0.4 + bands.bass.rms * 0.6));
        const snare = Math.min(
            1,
            (bands.mid.flux * 0.55 + bands.upperMid.flux * 0.45) *
                (bands.mid.rms * 0.65 + bands.upperMid.rms * 0.35),
        );
        const hiHat = Math.min(
            1,
            (bands.high.flux * 0.65 + bands.air.flux * 0.35) *
                (bands.high.rms * 0.7 + bands.air.rms * 0.3),
        );
        const onset = Math.min(1, flux * 1.7);
        const drop = Math.max(0, energy - this.previousEnergy) * 3;

        this.snapshot.energy = energy;
        this.snapshot.flux = flux;
        this.snapshot.kick = kick;
        this.snapshot.snare = snare;
        this.snapshot.hiHat = hiHat;
        this.snapshot.onset = onset;
        this.snapshot.drop = Math.min(1, drop);
        this.previousEnergy = approach(this.previousEnergy, energy, 0.28, 0.06);
        return this.snapshot;
    }
}
