import { unrefElement, useResizeObserver, type MaybeElementRef } from "@vueuse/core";

export interface LiquidLensOptions {
    /** Corner radius of the element, in CSS px. Must match its border-radius. */
    radius: number;
    /** How far in from the edge the glass curves, in CSS px. */
    bezel: number;
    /** Largest sample offset at the very edge, in CSS px. */
    depth: number;
}

let lensCount = 0;

/**
 * Real refraction is only drawn where `backdrop-filter` accepts an SVG filter,
 * which today means Chromium. Safari and Firefox parse it and then either
 * ignore the whole declaration or render nothing, so they are not offered it:
 * they keep the plain blurred glass, which is the intended fallback.
 */
function canRefract(): boolean {
    const brands = (
        navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }
    ).userAgentData?.brands;
    return Boolean(brands?.some(({ brand }) => brand === "Chromium"));
}

/**
 * The displacement map for a rounded rectangle of glass.
 *
 * Red and green carry, per pixel, how far to look for the backdrop along the
 * surface normal. The middle stays flat (no offset), and only a band of
 * `bezel` pixels at the rim bends, more steeply towards the edge, the way a
 * thick pane's rounded edge would. Samples are pulled inwards, so the rim
 * shows a compressed copy of what sits just inside it, never empty space
 * from outside the element.
 */
function drawMap(width: number, height: number, { radius, bezel }: LiquidLensOptions): string {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return "";

    const image = context.createImageData(width, height);
    const data = image.data;
    const hw = width / 2;
    const hh = height / 2;
    const r = Math.min(radius, hw, hh);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const px = x + 0.5 - hw;
            const py = y + 0.5 - hh;
            const qx = Math.abs(px) - (hw - r);
            const qy = Math.abs(py) - (hh - r);

            // Distance in from the rounded edge (positive inside).
            const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
            const inside = Math.min(Math.max(qx, qy), 0);
            const depthIn = r - (outside + inside);

            let nx = 0;
            let ny = 0;

            if (depthIn > 0 && depthIn < bezel) {
                // Outward surface normal of the rounded rectangle.
                if (qx > 0 && qy > 0) {
                    const length = Math.hypot(qx, qy) || 1;
                    nx = (qx / length) * Math.sign(px);
                    ny = (qy / length) * Math.sign(py);
                } else if (qx > qy) {
                    nx = Math.sign(px);
                } else {
                    ny = Math.sign(py);
                }

                const t = 1 - depthIn / bezel;
                const strength = t * t;
                nx *= strength;
                ny *= strength;
            }

            const index = (y * width + x) * 4;
            // Negative along the outward normal: sample from further inside.
            data[index] = Math.round(128 - nx * 127);
            data[index + 1] = Math.round(128 - ny * 127);
            data[index + 2] = 128;
            data[index + 3] = 255;
        }
    }

    context.putImageData(image, 0, 0);
    return canvas.toDataURL("image/png");
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Bends the backdrop at an element's rim like a thick pane of glass.
 *
 * Writes `--liquid-lens: url(#…)` on the element; its stylesheet decides
 * whether to use it (and the graphics budget can still switch it off).
 */
export function useLiquidLens(target: MaybeElementRef, options: LiquidLensOptions): void {
    if (import.meta.server) return;

    const id = `liquid-lens-${++lensCount}`;
    let host: SVGSVGElement | null = null;
    let filter: SVGFilterElement | null = null;
    let map: SVGFEImageElement | null = null;
    let lastSize = "";

    function mount(): void {
        host = document.createElementNS(SVG_NS, "svg");
        host.setAttribute("aria-hidden", "true");
        host.setAttribute("width", "0");
        host.setAttribute("height", "0");
        host.style.position = "absolute";
        host.style.pointerEvents = "none";

        filter = document.createElementNS(SVG_NS, "filter");
        filter.id = id;
        filter.setAttribute("filterUnits", "userSpaceOnUse");
        filter.setAttribute("primitiveUnits", "userSpaceOnUse");
        // The map encodes offsets, not colours: a gamma conversion would move
        // its neutral grey off centre and shift the whole backdrop.
        filter.setAttribute("color-interpolation-filters", "sRGB");
        filter.setAttribute("x", "0");
        filter.setAttribute("y", "0");

        map = document.createElementNS(SVG_NS, "feImage");
        map.setAttribute("x", "0");
        map.setAttribute("y", "0");
        map.setAttribute("preserveAspectRatio", "none");
        map.setAttribute("result", "map");

        const displace = document.createElementNS(SVG_NS, "feDisplacementMap");
        displace.setAttribute("in", "SourceGraphic");
        displace.setAttribute("in2", "map");
        displace.setAttribute("scale", String(options.depth * 2));
        displace.setAttribute("xChannelSelector", "R");
        displace.setAttribute("yChannelSelector", "G");

        filter.append(map, displace);
        host.append(filter);
        document.body.append(host);
    }

    function render(element: HTMLElement, width: number, height: number): void {
        const size = `${width}x${height}`;
        if (!filter || !map || width < 2 || height < 2 || size === lastSize) return;
        lastSize = size;

        for (const node of [filter, map]) {
            node.setAttribute("width", String(width));
            node.setAttribute("height", String(height));
        }
        map.setAttribute("href", drawMap(width, height, options));
        element.style.setProperty("--liquid-lens", `url(#${id})`);
    }

    useResizeObserver(target, ([entry]) => {
        const element = entry?.target as HTMLElement | undefined;
        const box = entry?.borderBoxSize?.[0];
        if (!element || !box) return;
        render(element, Math.round(box.inlineSize), Math.round(box.blockSize));
    });

    onMounted(() => {
        if (!canRefract()) return;
        mount();

        // The observer may have reported before the filter existed.
        const element = unrefElement(target) as HTMLElement | null | undefined;
        if (element) render(element, element.offsetWidth, element.offsetHeight);
    });

    onBeforeUnmount(() => {
        host?.remove();
        host = null;
        filter = null;
        map = null;
        unrefElement(target)?.style.removeProperty("--liquid-lens");
    });
}
