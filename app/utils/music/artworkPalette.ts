import {
    hslToRgb,
    hueDistance,
    luminance,
    mixRgb,
    normalizeForAmbient,
    rgbToHsl,
    type Rgb,
} from "~/utils/color";

export interface AmbientPalette {
    primary: Rgb;
    secondary: Rgb;
    accent: Rgb;
    /** Very dark tint used behind the whole composition. */
    surface: Rgb;
    source: "artwork" | "fallback";
}

/**
 * The scene's identity when there is no artwork: the violet → pink pair the
 * smoke shader already shipped with.
 */
export const FALLBACK_PALETTE: AmbientPalette = {
    primary: { r: 124, g: 92, b: 255 },
    secondary: { r: 255, g: 159, b: 252 },
    accent: { r: 167, g: 139, b: 250 },
    surface: { r: 10, g: 10, b: 14 },
    source: "fallback",
};

const SAMPLE_SIZE = 48;
const LOAD_TIMEOUT_MS = 6000;

/** Palettes are pure functions of the artwork URL, so cache them forever. */
const cache = new Map<string, AmbientPalette>();
const inflight = new Map<string, Promise<AmbientPalette>>();

interface Bucket {
    r: number;
    g: number;
    b: number;
    count: number;
}

function loadImage(url: string, useProxy: boolean): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.decoding = "async";

        const timer = window.setTimeout(() => {
            image.src = "";
            reject(new Error("artwork-timeout"));
        }, LOAD_TIMEOUT_MS);

        image.onload = () => {
            window.clearTimeout(timer);
            resolve(image);
        };
        image.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error("artwork-load-failed"));
        };

        image.src = useProxy
            ? `/api/music/artwork?url=${encodeURIComponent(url)}`
            : url;
    });
}

function readPixels(image: HTMLImageElement): Uint8ClampedArray | null {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;

    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);

    try {
        return context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
    } catch {
        // Tainted canvas — the host did not allow a cross-origin read.
        return null;
    }
}

function collectBuckets(pixels: Uint8ClampedArray): Bucket[] {
    const buckets = new Map<number, Bucket>();

    for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3]!;
        if (alpha < 125) continue; // transparent artwork

        const r = pixels[i]!;
        const g = pixels[i + 1]!;
        const b = pixels[i + 2]!;

        // 4 bits per channel keeps neighbouring shades in one bucket.
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const bucket = buckets.get(key);
        if (bucket) {
            bucket.r += r;
            bucket.g += g;
            bucket.b += b;
            bucket.count += 1;
        } else {
            buckets.set(key, { r, g, b, count: 1 });
        }
    }

    return [...buckets.values()];
}

interface Candidate {
    color: Rgb;
    hsl: { h: number; s: number; l: number };
    score: number;
}

function scoreCandidates(buckets: Bucket[]): Candidate[] {
    return buckets
        .map((bucket): Candidate => {
            const color = {
                r: bucket.r / bucket.count,
                g: bucket.g / bucket.count,
                b: bucket.b / bucket.count,
            };
            const hsl = rgbToHsl(color);

            // Mid-tones carry the identity of a cover; the extremes do not.
            const lightnessWeight = 1 - Math.abs(hsl.l - 0.5) * 1.6;
            const score =
                Math.sqrt(bucket.count) *
                (0.25 + hsl.s) *
                Math.max(0.05, lightnessWeight);

            return { color, hsl, score };
        })
        .sort((a, b) => b.score - a.score);
}

function buildPalette(candidates: Candidate[]): AmbientPalette {
    const primaryCandidate = candidates[0];
    if (!primaryCandidate) return FALLBACK_PALETTE;

    const pool = candidates.slice(0, 12);
    const isGrayscale = pool.every((candidate) => candidate.hsl.s < 0.08);

    // A greyscale cover keeps its brightness but borrows the house hue,
    // otherwise the scene would drain to a flat wash.
    const tint = (color: Rgb, reference: Rgb) =>
        isGrayscale ? mixRgb(color, reference, 0.78) : color;

    // Secondary: the most prominent colour that is genuinely a different hue.
    const secondaryCandidate =
        pool
            .slice(1)
            .find(
                (candidate) =>
                    hueDistance(candidate.hsl.h, primaryCandidate.hsl.h) > 35 &&
                    candidate.score > primaryCandidate.score * 0.12,
            ) ??
        pool[1] ??
        primaryCandidate;

    // Accent: the most saturated thing on the cover, used sparingly.
    const accentCandidate = [...pool].sort(
        (a, b) => b.hsl.s * (0.6 + b.score / primaryCandidate.score) - a.hsl.s,
    )[0]!;

    const primary = normalizeForAmbient(
        tint(primaryCandidate.color, FALLBACK_PALETTE.primary),
    );
    let secondary = normalizeForAmbient(
        tint(secondaryCandidate.color, FALLBACK_PALETTE.secondary),
    );

    // If the two ended up on the same hue, rotate the second one so the
    // gradient still has somewhere to travel.
    if (hueDistance(rgbToHsl(primary).h, rgbToHsl(secondary).h) < 18) {
        const hsl = rgbToHsl(secondary);
        secondary = hslToRgb({ ...hsl, h: hsl.h + 42 });
    }

    const accent = normalizeForAmbient(
        tint(accentCandidate.color, FALLBACK_PALETTE.accent),
        { minSaturation: 0.6, minLightness: 0.56, maxLightness: 0.72 },
    );

    // Surface is the cover's mood pushed almost to black — it tints the page
    // without ever competing with the UI.
    const surfaceHsl = rgbToHsl(primary);
    const surface = hslToRgb({
        h: surfaceHsl.h,
        s: Math.min(0.4, surfaceHsl.s * 0.6),
        l: 0.045 + luminance(primary) * 0.03,
    });

    return { primary, secondary, accent, surface, source: "artwork" };
}

async function extract(url: string): Promise<AmbientPalette> {
    // Same-origin reads never need the proxy; everything else tries the
    // provider's CORS headers first and only then falls back.
    for (const useProxy of [false, true]) {
        try {
            const image = await loadImage(url, useProxy);
            const pixels = readPixels(image);
            if (!pixels) continue;

            const buckets = collectBuckets(pixels);
            if (!buckets.length) return FALLBACK_PALETTE;

            return buildPalette(scoreCandidates(buckets));
        } catch {
            // Try the next strategy.
        }
    }

    return FALLBACK_PALETTE;
}

/**
 * Resolves the ambient palette for a piece of artwork.
 * Cached by URL — this runs once per track, never per frame.
 */
export function getArtworkPalette(
    url: string | undefined | null,
): Promise<AmbientPalette> {
    if (!import.meta.client || !url) return Promise.resolve(FALLBACK_PALETTE);

    const cached = cache.get(url);
    if (cached) return Promise.resolve(cached);

    const pending = inflight.get(url);
    if (pending) return pending;

    const request = extract(url)
        .then((palette) => {
            cache.set(url, palette);
            return palette;
        })
        .catch(() => FALLBACK_PALETTE)
        .finally(() => {
            inflight.delete(url);
        });

    inflight.set(url, request);
    return request;
}

/** Warms the cache for a track the listener is likely to reach next. */
export function prefetchArtworkPalette(url: string | undefined | null): void {
    if (!url || cache.has(url) || inflight.has(url)) return;
    void getArtworkPalette(url);
}

export function getCachedArtworkPalette(
    url: string | undefined | null,
): AmbientPalette | undefined {
    return url ? cache.get(url) : undefined;
}
