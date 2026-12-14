import type { WebglSceneId } from "~/utils/ambient/shaders";

export type AmbientSceneId = WebglSceneId | "type";

export interface AmbientSceneMeta {
    id: AmbientSceneId;
    label: string;
    /** One line, shown under the name in the scene picker. */
    description: string;
    icon: string;
    /** `webgl` scenes share one renderer; `dom` scenes stand alone. */
    kind: "webgl" | "dom";
}

export const AMBIENT_SCENES: AmbientSceneMeta[] = [
    {
        id: "smoke",
        label: "Smoke",
        description: "A raymarched column of haze",
        icon: "i-lucide-wind",
        kind: "webgl",
    },
    {
        id: "neural",
        label: "Neural",
        description: "Filaments that thicken with the music",
        icon: "i-lucide-waypoints",
        kind: "webgl",
    },
    {
        id: "orb",
        label: "Orb",
        description: "A ring of light that breathes with the beat",
        icon: "i-lucide-orbit",
        kind: "webgl",
    },
    {
        id: "galaxy",
        label: "Galaxy",
        description: "A slow drift through the stars, untouched by the music",
        icon: "i-lucide-telescope",
        kind: "webgl",
    },
    {
        id: "type",
        label: "Typography",
        description: "The artist's name cut out of the cover",
        icon: "i-lucide-type",
        kind: "dom",
    },
];

export const DEFAULT_SCENE: AmbientSceneId = "smoke";

export function getSceneMeta(id: AmbientSceneId): AmbientSceneMeta {
    return AMBIENT_SCENES.find((scene) => scene.id === id) ?? AMBIENT_SCENES[0]!;
}

export function isWebglScene(id: AmbientSceneId): id is WebglSceneId {
    return getSceneMeta(id).kind === "webgl";
}
