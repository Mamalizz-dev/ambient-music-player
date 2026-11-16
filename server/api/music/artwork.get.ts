/**
 * Artwork read-through for palette extraction only.
 *
 * Provider CDNs do not consistently send `Access-Control-Allow-Origin`, which
 * taints the canvas we sample colours from. This forwards the image bytes
 * unchanged, from an allowlist of provider CDNs, so the browser can read
 * pixels. Nothing is stored, rehosted or transformed.
 */
const ALLOWED_HOST_SUFFIXES = [
    ".scdn.co",
    ".spotifycdn.com",
    ".sndcdn.com",
    ".ytimg.com",
] as const;

const ALLOWED_CONTENT_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/avif",
    "image/gif",
];

export default defineEventHandler(async (event) => {
    const raw = getQuery(event).url;
    if (typeof raw !== "string" || !raw) {
        throw createError({ statusCode: 400, statusMessage: "Missing url" });
    }

    let target: URL;
    try {
        target = new URL(raw);
    } catch {
        throw createError({ statusCode: 400, statusMessage: "Invalid url" });
    }

    const host = target.hostname.toLowerCase();
    const allowed =
        target.protocol === "https:" &&
        ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));

    if (!allowed) {
        throw createError({ statusCode: 403, statusMessage: "Host not allowed" });
    }

    const response = await fetch(target, {
        headers: { Accept: "image/*" },
        redirect: "follow",
    });

    if (!response.ok || !response.body) {
        throw createError({
            statusCode: 502,
            statusMessage: "Could not load artwork",
        });
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!ALLOWED_CONTENT_TYPES.some((type) => contentType.startsWith(type))) {
        throw createError({ statusCode: 415, statusMessage: "Not an image" });
    }

    setHeaders(event, {
        "content-type": contentType,
        "cache-control": "public, max-age=86400, immutable",
        "cross-origin-resource-policy": "same-origin",
    });

    return response.body;
});
