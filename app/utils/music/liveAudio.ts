/**
 * Live audio analysis: turns the sound this tab is playing into the signals
 * the ambient scene reacts to.
 *
 * Pure on purpose — no DOM, no Web Audio. It is fed exactly what an
 * `AnalyserNode` hands out (a dB spectrum and the raw waveform) so it can be
 * exercised offline against rendered music, and that is how its constants
 * were chosen.
 *
 * Three outputs, at three time scales:
 *
 *  - **beats** — discrete onsets from a log-spectral-flux detector with an
 *    adaptive threshold. This is what lands on the kick;
 *  - **tone** — how far bass, mids and treble sit above or below their own
 *    recent average, in −1 → 1. This is what keeps the scene moving between
 *    beats, and it is zero-mean, so it changes how the scene moves without
 *    changing how it looks on average;
 *  - **level** — loudness against the song's own recent range, for the slow
 *    swell through a chorus and the thinning in a breakdown.
 *
 * Everything is normalised against the music itself. The player's volume
 * scales the captured signal, so nothing here may depend on absolute level.
 */

export interface LiveAudioFrame {
    /** 0 → 1. Loudness against the song's recent dynamic range. */
    level: number;
    /** −1 → 1. Each band against its own recent average. */
    bass: number;
    mid: number;
    treble: number;
    /** False during digital silence: paused, muted, or nothing shared. */
    audible: boolean;

    /* Diagnostics, for the debug panel. */
    loudnessDb: number;
    floorDb: number;
    ceilingDb: number;
    novelty: number;
    threshold: number;
    /** Filterbank levels in dB, one per band of `bandCenters`. */
    bands: Float32Array;
}

export interface LiveBeat {
    /**
     * 0 → 1. 0.3 means it barely cleared the threshold, 0.7 is this song's
     * typical hit, 1 is a hit well above that. Anything reported *is* a beat.
     */
    strength: number;
    /** Most of the onset's novelty came from below ~160 Hz. */
    kick: boolean;
    /** The `now` of the frame the onset peaked in. */
    at: number;
}

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Filterbank: third-octave bands, so every octave weighs the same. */
const BANDS_PER_OCTAVE = 3;
const LOWEST_HZ = 30;
const HIGHEST_HZ = 16_000;

/** Below this centre frequency a band counts as kick/bass. */
const BASS_TOP_HZ = 160;
/** Above this, treble. Between the two, mids. */
const TREBLE_BOTTOM_HZ = 2_000;

/**
 * Onset weighting by band. Kicks carry the groove and get the most say;
 * hi-hats change on every eighth note, so above 5 kHz counts for less, or a
 * busy hat pattern turns into continuous agitation.
 */
function onsetWeight(centerHz: number): number {
    if (centerHz < BASS_TOP_HZ) return 2.2;
    if (centerHz < 500) return 1.3;
    if (centerHz < 5_000) return 1;
    return 0.45;
}

/**
 * Flux compares against the spectrum this long ago, not the previous frame.
 * The analyser's 43ms window overlaps heavily from one frame to the next, so
 * a one-frame difference would see only a sliver of each attack.
 */
const FLUX_LAG_MS = 24;
/** Bands this far below the loudest recent band are treated as silence. */
const GATE_RANGE_DB = 55;

/** Adaptive threshold: mean + K × mean-absolute-deviation of the novelty. */
const THRESHOLD_TAU_MS = 1_100;
const THRESHOLD_K = 2.4;
/** In dB of rise per band. Keeps quiet passages from triggering on noise. */
const MIN_NOVELTY = 0.9;
/** No two beats inside this. A 16th at 140bpm is 107ms. */
const REFRACTORY_MS = 115;
/** Share of an onset's novelty from the bass bands that makes it a kick. */
const KICK_SHARE = 0.42;

/** Loudness smoothing, in dB. */
const LOUD_ATTACK_MS = 40;
const LOUD_RELEASE_MS = 160;
/** dBFS RMS. Below this the tab is silent, whatever the volume. */
const SILENCE_DB = -62;
/**
 * Automatic gain, from percentiles of a loudness histogram that forgets on
 * this time constant — the live equivalent of the 5th/97th percentiles the
 * SoundCloud envelope is normalised against.
 *
 * Percentiles rather than peak followers, because followers are dragged by
 * moments: a fade-in once calibrated the floor at near-silence, and from
 * then on everything read as loud. In a histogram a fade-in is one brief
 * moment among many.
 */
const HISTORY_TAU_MS = 25_000;
const HISTORY_MIN_DB = -80;
const HISTORY_BINS = 80;
const FLOOR_PERCENTILE = 0.1;
const CEILING_PERCENTILE = 0.95;
/**
 * A heavily compressed master has almost no range. Stretching that to 0 → 1
 * would make it read loud everywhere, so the range never closes below this.
 */
const MIN_RANGE_DB = 15;
const MAX_RANGE_DB = 36;
/**
 * What the histogram starts with: a couple of seconds of "a loudness-
 * normalised master at full volume". Without a prior the first sound defines
 * loud, so a quiet intro read as a chorus. The prior decays like any other
 * memory, so a wrong guess — a low volume, say — costs only a few seconds.
 */
const PRIOR_DB: [number, number] = [-22, -14];
const PRIOR_WEIGHT_MS = 2_000;

/** Tone: a fast band level against a slow one. */
const TONE_ATTACK_MS = 15;
const TONE_RELEASE_MS = 150;
const TONE_AVERAGE_MS = 1_500;
/** dB above the band's recent average that reads as a full +1. */
const TONE_RANGE_DB = 12;
/**
 * A region this far below the loudest band is absent, not quiet. Its level
 * is pinned there, so a mix with no low end does not report noise as bass.
 */
const TONE_GATE_DB = 45;
/**
 * A kick needs a low end that matters in the mix. Log flux credits a quiet
 * band's rise as much as a loud one's, so without this a guitar's attack
 * — which sprays a little energy below 160 Hz — passed as a kick.
 */
const KICK_PRESENCE_DB = 6;

/** Longer than this between frames, and the history no longer applies. */
const DISCONTINUITY_MS = 150;

/* ------------------------------------------------------------------ */

function smoothing(dt: number, tau: number): number {
    return 1 - Math.exp(-dt / tau);
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

interface Band {
    start: number;
    end: number;
    center: number;
    weight: number;
}

interface FluxFrame {
    at: number;
    values: Float32Array;
}

export class LiveAudioAnalyser {
    readonly bandCenters: Float32Array;
    readonly frame: LiveAudioFrame;

    private readonly bands: Band[];
    private readonly weightSum: number;
    private readonly bandPower: Float32Array;

    /** Recent compressed spectra, newest last, for the lagged flux. */
    private history: FluxFrame[] = [];
    private readonly pool: Float32Array[] = [];

    private lastNow = -1;

    private spectralCeiling = -60;
    private loud = -60;
    private loudReady = false;
    /** Seconds of loudness per 1dB bin, decaying. */
    private readonly histogram = new Float32Array(HISTORY_BINS);
    private histogramMass = 0;

    private noveltyMean = 0;
    private noveltyDeviation = 0.5;
    /** Novelty and threshold one and two frames back, for peak picking. */
    private n1 = 0;
    private n2 = 0;
    private t1 = Infinity;
    private share1 = 0;
    private at1 = 0;
    private lastBeatAt = -Infinity;
    /** Running average of detected peaks: what a typical hit looks like. */
    private peakAverage = 0;

    private readonly toneFast = new Float32Array(3);
    private readonly toneSlow = new Float32Array(3);
    private toneReady = false;
    /** Whether the low end is a real part of the mix right now. */
    private bassPresent = false;

    constructor(sampleRate: number, fftSize: number) {
        const binHz = sampleRate / fftSize;
        const bins = fftSize / 2;
        const top = Math.min(HIGHEST_HZ, sampleRate / 2 - binHz);

        // Edges on a log scale, then snapped to bins. At low frequencies a
        // third of an octave is narrower than a bin, so empty bands are
        // merged into their neighbour rather than kept as permanent zeros.
        const edges: number[] = [];
        for (let hz = LOWEST_HZ; hz <= top * 1.0001; hz *= 2 ** (1 / BANDS_PER_OCTAVE)) {
            const bin = clamp(Math.round(hz / binHz), 1, bins);
            if (edges.at(-1) !== bin) edges.push(bin);
        }

        this.bands = [];
        for (let i = 0; i < edges.length - 1; i++) {
            const start = edges[i]!;
            const end = edges[i + 1]!;
            const center = Math.sqrt(start * end) * binHz;
            this.bands.push({ start, end, center, weight: onsetWeight(center) });
        }

        this.weightSum = this.bands.reduce((sum, band) => sum + band.weight, 0);
        this.bandPower = new Float32Array(this.bands.length);
        this.bandCenters = Float32Array.from(this.bands, (band) => band.center);

        this.frame = {
            level: 0,
            bass: 0,
            mid: 0,
            treble: 0,
            audible: false,
            loudnessDb: -100,
            floorDb: PRIOR_DB[0],
            ceilingDb: PRIOR_DB[1],
            novelty: 0,
            threshold: MIN_NOVELTY,
            bands: new Float32Array(this.bands.length),
        };

        const [low, high] = PRIOR_DB;
        for (let db = low; db < high; db++) {
            this.histogram[this.binOf(db)]! += PRIOR_WEIGHT_MS / (high - low);
        }
        this.histogramMass = PRIOR_WEIGHT_MS;
    }

    /** Forget the onset history, e.g. after the tab was hidden. */
    resetHistory(): void {
        for (const entry of this.history) this.pool.push(entry.values);
        this.history = [];
        this.n1 = 0;
        this.n2 = 0;
        this.t1 = Infinity;
    }

    /**
     * Feed one analyser frame.
     *
     * @param spectrumDb `getFloatFrequencyData` output.
     * @param waveform `getFloatTimeDomainData` output.
     * @param now Milliseconds, monotonic.
     * @returns A beat, if this frame confirmed one.
     */
    process(spectrumDb: Float32Array, waveform: Float32Array, now: number): LiveBeat | null {
        const dt = this.lastNow < 0 ? 0 : now - this.lastNow;
        if (this.lastNow >= 0 && dt <= 0) return null;
        this.lastNow = now;

        if (dt === 0 || dt > DISCONTINUITY_MS) this.resetHistory();
        const step = clamp(dt, 1, 50);

        this.measureBands(spectrumDb);
        this.measureLoudness(waveform, step);
        this.measureTone(step);

        return this.frame.audible ? this.detectOnset(now, step) : this.quiet();
    }

    /* ---------------------------------------------------------------- */

    private measureBands(spectrumDb: Float32Array): void {
        let loudest = -Infinity;

        for (let b = 0; b < this.bands.length; b++) {
            const band = this.bands[b]!;
            let power = 0;
            for (let k = band.start; k < band.end; k++) {
                const db = spectrumDb[k]!;
                // -Infinity is a silent bin, and 10^-∞ is a clean zero.
                if (db > -200) power += 10 ** (db / 10);
            }
            power /= band.end - band.start;
            this.bandPower[b] = power;

            const db = power > 0 ? 10 * Math.log10(power) : -200;
            this.frame.bands[b] = db;
            if (db > loudest) loudest = db;
        }

        // Tracks the loudest band slowly, so the gate follows the volume.
        if (loudest > this.spectralCeiling) this.spectralCeiling = loudest;
        else this.spectralCeiling += (loudest - this.spectralCeiling) * 0.002;
    }

    private measureLoudness(waveform: Float32Array, dt: number): void {
        let sum = 0;
        for (let i = 0; i < waveform.length; i++) sum += waveform[i]! * waveform[i]!;
        const rms = Math.sqrt(sum / waveform.length);
        const raw = rms > 1e-6 ? 20 * Math.log10(rms) : -120;

        const frame = this.frame;
        frame.audible = raw > SILENCE_DB;
        frame.loudnessDb = raw;

        if (!frame.audible) {
            // Hold the calibration through a pause: silence says nothing
            // about how loud the song is.
            frame.level = 0;
            return;
        }

        if (!this.loudReady) {
            this.loudReady = true;
            this.loud = raw;
        }
        this.loud +=
            (raw - this.loud) *
            smoothing(dt, raw > this.loud ? LOUD_ATTACK_MS : LOUD_RELEASE_MS);

        // Forget a little, then remember this frame.
        const keep = Math.exp(-dt / HISTORY_TAU_MS);
        for (let i = 0; i < HISTORY_BINS; i++) this.histogram[i]! *= keep;
        this.histogramMass = this.histogramMass * keep + dt;
        this.histogram[this.binOf(this.loud)]! += dt;

        const ceiling = this.percentile(CEILING_PERCENTILE);
        const floor = this.percentile(FLOOR_PERCENTILE);
        const range = clamp(ceiling - floor, MIN_RANGE_DB, MAX_RANGE_DB);

        frame.level = clamp((this.loud - (ceiling - range)) / range, 0, 1);
        frame.floorDb = ceiling - range;
        frame.ceilingDb = ceiling;
    }

    private binOf(db: number): number {
        return clamp(Math.floor(db - HISTORY_MIN_DB), 0, HISTORY_BINS - 1);
    }

    /** Linear within a bin, so the bounds glide rather than step by 1dB. */
    private percentile(q: number): number {
        const target = q * this.histogramMass;
        let below = 0;
        for (let i = 0; i < HISTORY_BINS; i++) {
            const mass = this.histogram[i]!;
            if (below + mass >= target && mass > 0) {
                return HISTORY_MIN_DB + i + (target - below) / mass;
            }
            below += mass;
        }
        return HISTORY_MIN_DB + HISTORY_BINS;
    }

    private measureTone(dt: number): void {
        const frame = this.frame;
        if (!frame.audible) {
            frame.bass = frame.mid = frame.treble = 0;
            this.toneReady = false;
            return;
        }

        let bass = 0;
        let mid = 0;
        let treble = 0;
        for (let b = 0; b < this.bands.length; b++) {
            const band = this.bands[b]!;
            // Total power, not the per-bin mean: the bands have different
            // widths and a region's loudness is the sum over all of them.
            const power = this.bandPower[b]! * (band.end - band.start);
            if (band.center < BASS_TOP_HZ) bass += power;
            else if (band.center < TREBLE_BOTTOM_HZ) mid += power;
            else treble += power;
        }

        const levels = [bass, mid, treble];
        const regionDb = [0, 0, 0];
        const gate = this.spectralCeiling - TONE_GATE_DB;
        for (let i = 0; i < 3; i++) {
            const db = Math.max(gate, 10 * Math.log10(levels[i]! + 1e-12));
            regionDb[i] = db;
            // Measured above the gate rather than in absolute dB. The gate
            // follows the volume, and an absent region pinned to it then
            // swung with every change — while one reset to zero whenever it
            // went quiet made every hi-hat a lift from nothing, so it read
            // permanently high. Relative to the gate, absence is a steady 0
            // and an on/off sound averages out.
            const level = db - gate;
            if (!this.toneReady) {
                this.toneFast[i] = level;
                this.toneSlow[i] = level;
                continue;
            }
            const fast = this.toneFast[i]!;
            this.toneFast[i] =
                fast +
                (level - fast) * smoothing(dt, level > fast ? TONE_ATTACK_MS : TONE_RELEASE_MS);
            // The average follows the *fast* level, not the raw one. The
            // fast follower's quick attack biases it upwards, and averaging
            // the raw level kept that bias in the difference: bass sat at
            // +0.45 on average and shifted the whole scene, rather than
            // moving it.
            this.toneSlow[i] =
                this.toneSlow[i]! +
                (this.toneFast[i]! - this.toneSlow[i]!) * smoothing(dt, TONE_AVERAGE_MS);
        }
        this.toneReady = true;
        this.bassPresent = regionDb[0]! > Math.max(regionDb[1]!, regionDb[2]!) - KICK_PRESENCE_DB;

        const lift = (i: number) =>
            clamp((this.toneFast[i]! - this.toneSlow[i]!) / TONE_RANGE_DB, -1, 1);
        frame.bass = lift(0);
        frame.mid = lift(1);
        frame.treble = lift(2);
    }

    /** Log-spectral flux → adaptive threshold → peak picking. */
    private detectOnset(now: number, dt: number): LiveBeat | null {
        const gate = this.spectralCeiling - GATE_RANGE_DB;

        const values = this.pool.pop() ?? new Float32Array(this.bands.length);
        for (let b = 0; b < this.bands.length; b++) {
            values[b] = Math.max(0, this.frame.bands[b]! - gate);
        }

        // The newest spectrum at least FLUX_LAG_MS old.
        let reference: Float32Array | null = null;
        for (let i = this.history.length - 1; i >= 0; i--) {
            if (now - this.history[i]!.at >= FLUX_LAG_MS) {
                reference = this.history[i]!.values;
                break;
            }
        }

        this.history.push({ at: now, values });
        while (this.history.length > 2 && now - this.history[1]!.at >= FLUX_LAG_MS) {
            this.pool.push(this.history.shift()!.values);
        }

        if (!reference) return null;

        let novelty = 0;
        let bassNovelty = 0;
        const bassPresent = this.bassPresent;
        const last = this.bands.length - 1;
        for (let b = 0; b <= last; b++) {
            // Compared against the loudest neighbour of the older frame, so
            // vibrato and glides that drift across a band edge are not
            // mistaken for new notes.
            const previous = Math.max(
                reference[b]!,
                b > 0 ? reference[b - 1]! : 0,
                b < last ? reference[b + 1]! : 0,
            );
            const rise = values[b]! - previous;
            if (rise <= 0) continue;
            const weighted = rise * this.bands[b]!.weight;
            novelty += weighted;
            if (this.bands[b]!.center < BASS_TOP_HZ) bassNovelty += weighted;
        }
        novelty /= this.weightSum;
        const share =
            novelty > 0 && bassPresent ? bassNovelty / this.weightSum / novelty : 0;

        // The threshold is computed before this frame is folded in, so a hit
        // never raises the bar it is being measured against.
        const threshold = Math.max(
            MIN_NOVELTY,
            this.noveltyMean + THRESHOLD_K * this.noveltyDeviation,
        );
        const rate = smoothing(dt, THRESHOLD_TAU_MS);
        this.noveltyDeviation +=
            (Math.abs(novelty - this.noveltyMean) - this.noveltyDeviation) * rate;
        this.noveltyMean += (novelty - this.noveltyMean) * rate;

        this.frame.novelty = novelty;
        this.frame.threshold = threshold;

        // The previous frame is a beat if it cleared its threshold and was
        // a local peak. One frame of latency buys an honest strength: the
        // rising edge alone would under-report every hit.
        let beat: LiveBeat | null = null;
        if (
            this.n1 > this.t1 &&
            this.n1 >= this.n2 &&
            this.n1 > novelty &&
            this.at1 - this.lastBeatAt >= REFRACTORY_MS
        ) {
            beat = this.confirm(this.n1, this.t1, this.share1, this.at1);
        }

        this.n2 = this.n1;
        this.n1 = novelty;
        this.t1 = threshold;
        this.share1 = share;
        this.at1 = now;

        return beat;
    }

    private confirm(peak: number, threshold: number, share: number, at: number): LiveBeat {
        this.lastBeatAt = at;

        if (this.peakAverage <= threshold) this.peakAverage = peak;
        const typical = Math.max(this.peakAverage - threshold, 1e-3);
        const strength = clamp(0.3 + (0.4 * (peak - threshold)) / typical, 0.3, 1);
        // Slow on purpose: a breakdown of nothing but hi-hats should not
        // promote a hat to "a typical hit" within a bar.
        this.peakAverage += (peak - this.peakAverage) * 0.06;

        return { strength, kick: share >= KICK_SHARE, at };
    }

    private quiet(): null {
        this.frame.novelty = 0;
        this.n1 = 0;
        this.n2 = 0;
        this.t1 = Infinity;
        return null;
    }
}
