/**
 * The shared graphics budget.
 *
 * This lives outside the WebGL field because it outlives it: the DOM scene
 * has no renderer, but the page's expensive CSS — backdrop blur, the artwork
 * bloom — still needs to know what the device can afford.
 */

export type GfxClass = "high" | "mid" | "low";

export interface Tier {
    /** Ceiling on drawing-buffer pixels. The scene upscales from here. */
    pixels: number;
    fps: number;
    gfx: GfxClass;
}

/**
 * The ladder is shared; how many iterations each rung buys is the scene's
 * own business, since a raymarch step and a neural layer cost differently.
 * See `applyQuality` in `./shaders.ts`.
 */
export const TIERS: Tier[] = [
    { pixels: 900_000, fps: 60, gfx: "high" },
    { pixels: 620_000, fps: 60, gfx: "high" },
    { pixels: 420_000, fps: 30, gfx: "mid" },
    { pixels: 260_000, fps: 30, gfx: "mid" },
    { pixels: 150_000, fps: 24, gfx: "low" },
];

export interface DeviceClass {
    /** Best tier this device may ever use. Index 0 is the richest. */
    ceiling: number;
    /** Where to begin, one rung below the cap so the device earns it. */
    start: number;
}

/**
 * Runtime measurement alone is not enough: a phone's GPU can be an order of
 * magnitude slower than its CPU suggests, and by the time a dropped-frame
 * average notices, the listener has already seen it stutter. So hardware
 * hints set a hard cap up front, and measurement only ever moves down.
 */
export function classifyDevice(): DeviceClass {
    const ua = navigator.userAgent;
    const mobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const cores = navigator.hardwareConcurrency ?? 4;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    const weak = cores <= 4 || memory <= 4;

    // A phone never renders the top tiers, however many cores it reports.
    if (mobile) return weak ? { ceiling: 3, start: 4 } : { ceiling: 2, start: 3 };
    if (weak) return { ceiling: 2, start: 3 };
    if (cores <= 8) return { ceiling: 1, start: 2 };
    return { ceiling: 0, start: 1 };
}

/** What the page should assume before — or without — a WebGL scene. */
export function deviceGfxBaseline(): GfxClass {
    return TIERS[classifyDevice().start]?.gfx ?? "mid";
}

/** Publishes the budget for the stylesheet to read. */
export function publishGfxClass(value: GfxClass): void {
    document.documentElement.dataset.gfx = value;
}
