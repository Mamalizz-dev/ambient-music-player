import {
    AMBIENT_SCENES,
    DEFAULT_SCENE,
    type AmbientSceneId,
} from "~/utils/ambient/scenes";

const STORAGE_KEY = "ambient:scene";

/** Which background the listener chose. Remembered between visits. */
export function useScenePreference() {
    const sceneId = useState<AmbientSceneId>("ambient:scene", () => DEFAULT_SCENE);
    const hydrated = useState("ambient:scene-hydrated", () => false);

    function isKnown(value: string | null): value is AmbientSceneId {
        return AMBIENT_SCENES.some((scene) => scene.id === value);
    }

    // Read once on the client. The server always renders the default, so the
    // markup matches until hydration finishes.
    if (import.meta.client && !hydrated.value) {
        hydrated.value = true;
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            if (isKnown(stored)) sceneId.value = stored;
        } catch {
            // Private browsing — the choice just will not survive a reload.
        }
    }

    function setScene(next: AmbientSceneId): void {
        if (next === sceneId.value) return;
        sceneId.value = next;
        try {
            localStorage.setItem(STORAGE_KEY, next);
        } catch {
            // Ignored, as above.
        }
    }

    return { sceneId, setScene, scenes: AMBIENT_SCENES };
}
