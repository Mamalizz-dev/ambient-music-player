export interface Rgb {
    r: number;
    g: number;
    b: number;
}

export interface Hsl {
    h: number;
    s: number;
    l: number;
}

export const clamp01 = (value: number) =>
    value < 0 ? 0 : value > 1 ? 1 : value;

/** Below this, a colour carries no usable hue — it is a shade of grey. */
export const NEUTRAL_SATURATION = 0.06;

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;

    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const delta = max - min;
    const l = (max + min) / 2;

    if (delta === 0) return { h: 0, s: 0, l };

    const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);

    let h: number;
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;

    h *= 60;
    if (h < 0) h += 360;

    return { h, s, l };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
    const hue = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c / 2;

    let rp = 0;
    let gp = 0;
    let bp = 0;

    if (hue < 60) [rp, gp, bp] = [c, x, 0];
    else if (hue < 120) [rp, gp, bp] = [x, c, 0];
    else if (hue < 180) [rp, gp, bp] = [0, c, x];
    else if (hue < 240) [rp, gp, bp] = [0, x, c];
    else if (hue < 300) [rp, gp, bp] = [x, 0, c];
    else [rp, gp, bp] = [c, 0, x];

    return {
        r: Math.round((rp + m) * 255),
        g: Math.round((gp + m) * 255),
        b: Math.round((bp + m) * 255),
    };
}

/** Perceived brightness, 0 → 1. Cheap approximation, good enough for art. */
export function luminance({ r, g, b }: Rgb): number {
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Shortest distance between two hues, 0 → 180. */
export function hueDistance(a: number, b: number): number {
    const delta = Math.abs(a - b) % 360;
    return delta > 180 ? 360 - delta : delta;
}

/** `{ r: 99, g: 102, b: 241 }` → `"99 102 241"` for `rgb(var(--x) / a)`. */
export function toRgbTriplet({ r, g, b }: Rgb): string {
    return `${Math.round(r)} ${Math.round(g)} ${Math.round(b)}`;
}

/**
 * Pulls a colour into a range that reads well as light in a dark scene:
 * saturated enough to be a colour, bright enough to glow, never white.
 */
export function normalizeForAmbient(
    color: Rgb,
    { minSaturation = 0.45, minLightness = 0.42, maxLightness = 0.62 } = {},
): Rgb {
    const hsl = rgbToHsl(color);

    // Never invent a hue. A colour with almost no chroma has an arbitrary
    // one — `rgbToHsl` reports 0° for every shade of grey — so forcing
    // saturation onto it would turn grey into red.
    const saturation =
        hsl.s < NEUTRAL_SATURATION
            ? hsl.s
            : Math.min(0.92, Math.max(hsl.s, minSaturation));

    return hslToRgb({
        h: hsl.h,
        s: saturation,
        l: Math.min(maxLightness, Math.max(hsl.l, minLightness)),
    });
}
