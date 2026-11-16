import * as THREE from "three";
import {
    classifyDevice,
    deviceGfxBaseline,
    publishGfxClass,
    TIERS,
    type GfxClass,
} from "~/utils/ambient/device";
import {
    VERTEX_SHADER,
    WEBGL_SCENES,
    type WebglSceneId,
} from "~/utils/ambient/shaders";
import type { Rgb } from "~/utils/color";

/**
 * The WebGL ambient field.
 *
 * One renderer, one render loop, one quality ladder — and a fragment shader
 * that can be swapped underneath them. Switching scenes rebuilds a material;
 * it never tears down the GL context, so there is no hitch and no moment
 * where two contexts are alive at once.
 *
 * What this owns:
 *
 *  - a quality ladder that adapts to the device *while it runs*, so a weak
 *    GPU settles somewhere it can hold a steady frame instead of crawling;
 *  - a pixel budget rather than devicePixelRatio, because a soft volumetric
 *    effect gains nothing from a retina buffer and pays 4x for it;
 *  - step counts as uniforms, so changing quality never recompiles a shader;
 *  - spring integrators for speed, intensity, turbulence and width, driven by
 *    targets the music layer writes.
 *
 * Nothing here reads or writes Vue reactive state per frame.
 */

export interface AmbientFieldOptions {
    /** Degrees. Tilts the smoke pillar across the viewport. */
    pillarRotation?: number;
    /** Movement while playing. Pausing damps towards a fraction of this. */
    baseSpeed?: number;
    /** Which shader to start on. */
    variant?: WebglSceneId;
}

export interface AmbientSceneControls {
    isSupported: Readonly<Ref<boolean>>;
    /** Coarse device class, mirrored onto `<html data-gfx>` for CSS. */
    tierName: Readonly<Ref<GfxClass>>;
    /** Both ends of the gradient the pillar is lit with. */
    setColors(top: Rgb, bottom: Rgb): void;
    setPlaying(playing: boolean): void;
    /** 0 → 1 sustained loudness. Drives speed, brightness and shape. */
    setEnergy(energy: number): void;
    /**
     * Multiplies brightness. The scene is normally held down so a track list
     * stays readable over it; with the UI hidden there is nothing to protect
     * and it can open up.
     */
    setExposure(multiplier: number): void;
    /** A transient hit. Kicks the springs so they overshoot and settle. */
    pulse(strength?: number): void;
    /** Swaps the fragment shader in place, reusing the GL context. */
    setVariant(id: WebglSceneId): void;
}

/* Spring constants. Speed was measured; the rest are by feel. */
/*
 * Simulated against a 120bpm pulse train through this exact integrator: at
 * 0.045 a beat moved the velocity by 21% on a typical track — present in the
 * numbers, invisible on screen. The spring was simply too slow to follow an
 * impulse that decays inside 200ms, so the beat was filtered out before it
 * ever became motion. At 0.16 the same beat swings velocity 42–51%, and the
 * *mean* speed is unchanged: the scene breathes rather than just running
 * faster.
 */
const SPEED_SPRING = 0.16;
const SPEED_DAMPING = 0.86;
const INTENSITY_SPRING = 0.05;
const INTENSITY_DAMPING = 0.84;
const SHAPE_SPRING = 0.055;
const SHAPE_DAMPING = 0.82;
/** Per-frame colour approach rate — roughly a 1.5s crossfade at 60fps. */
const COLOR_LERP = 0.022;
/** Speed multiplier while paused: the scene keeps breathing, barely. */
const PAUSED_SPEED_FACTOR = 0.16;
/** Hard ceiling on the transient term so onsets cannot stack into a flash. */
const BEAT_CEILING = 0.75;

/* Adaptive controller thresholds. */
const WARMUP_FRAMES = 24;
const DEMOTE_RATIO = 1.35;
const PROMOTE_RATIO = 1.1;
const DEMOTE_AFTER_MS = 1200;
const PROMOTE_AFTER_MS = 6000;

export function useAmbientField(
    container: Ref<HTMLElement | null>,
    options: AmbientFieldOptions = {},
): AmbientSceneControls {
    const { pillarRotation = 35, baseSpeed = 0.5, variant = "smoke" } = options;

    let sceneId: WebglSceneId = variant;

    const isSupported = ref(true);
    const tierName = ref<GfxClass>("mid");

    const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
    const documentVisibility = useDocumentVisibility();

    /* ----------------------------------------------------------------
       Render-layer state. Deliberately plain: Three.js objects never go
       into refs, so they are never made reactive.
       ---------------------------------------------------------------- */
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.OrthographicCamera | null = null;
    let geometry: THREE.PlaneGeometry | null = null;
    let material: THREE.ShaderMaterial | null = null;
    let mesh: THREE.Mesh | null = null;
    let rafId: number | null = null;
    let renderFrame: ((now: number) => void) | null = null;

    const topColor = new THREE.Color("#5227FF");
    const bottomColor = new THREE.Color("#FF9FFC");
    const targetTop = topColor.clone();
    const targetBottom = bottomColor.clone();
    const baseColor = new THREE.Color("#0a0a0e");

    let shaderTime = 0;

    let speed = baseSpeed;
    let speedTarget = baseSpeed * PAUSED_SPEED_FACTOR;
    let speedVelocity = 0;

    let intensity = 0.8;
    let intensityTarget = 0.8;
    let intensityVelocity = 0;

    let turbulence = 1;
    let turbulenceTarget = 1;
    let turbulenceVelocity = 0;

    let width = 3;
    let widthTarget = 3;
    let widthVelocity = 0;

    /** Transient, decays on its own. */
    let beat = 0;
    let beatVelocity = 0;

    let energy = 0.3;
    let exposure = 1;
    let playing = false;

    /* Adaptive controller state. */
    let tier = 0;
    /** Once a tier proves too slow we never climb back above this. */
    let ceiling = 0;
    let frameEma = 0;
    let framesSeen = 0;
    let badSince = 0;
    let goodSince = 0;

    /* ---------------------------------------------------------------- */

    function motionScale(): number {
        return prefersReducedMotion.value ? 0.25 : 1;
    }

    function refreshTargets(): void {
        const scale = motionScale();

        speedTarget =
            baseSpeed * scale * (playing ? 0.7 + energy * 0.95 : PAUSED_SPEED_FACTOR);

        // Brightness is deliberately on a short leash. It has to stay legible
        // behind a track list at peak loudness, and a wide range here is what
        // made loud passages read as lightning rather than as atmosphere.
        intensityTarget = (playing ? 0.3 + energy * 0.26 : 0.34) * exposure;

        // Shape carries the dynamics instead. Louder passages churn harder
        // and the column swells; hits pinch it inwards.
        turbulenceTarget = scale * (0.8 + energy * 0.7);
        widthTarget = 2.8 + energy * 1.0;
    }

    function step(): void {
        // The beat is integrated first and hard-clamped. Without the clamp,
        // a run of close onsets stacks velocity and the scene flashes.
        beat += beatVelocity;
        beatVelocity *= 0.8;
        beat *= 0.9;
        if (beat > BEAT_CEILING) beat = BEAT_CEILING;
        if (beat < 0.0005) beat = 0;

        // Damped springs, integrated in the render loop rather than driven by
        // any reactive value. Overshoot is what makes it feel physical.
        //
        // Note where the beat goes: almost entirely into motion and shape,
        // barely into brightness. A hit should move the smoke, not light it.
        speedVelocity += (speedTarget + beat * 0.9 - speed) * SPEED_SPRING;
        speedVelocity *= SPEED_DAMPING;
        speed += speedVelocity;

        intensityVelocity += (intensityTarget + beat * 0.06 - intensity) * INTENSITY_SPRING;
        intensityVelocity *= INTENSITY_DAMPING;
        intensity += intensityVelocity;

        turbulenceVelocity += (turbulenceTarget + beat * 1.1 - turbulence) * SHAPE_SPRING;
        turbulenceVelocity *= SHAPE_DAMPING;
        turbulence += turbulenceVelocity;

        widthVelocity += (widthTarget - beat * 0.9 - width) * SHAPE_SPRING;
        widthVelocity *= SHAPE_DAMPING;
        width += widthVelocity;

        topColor.lerp(targetTop, COLOR_LERP);
        bottomColor.lerp(targetBottom, COLOR_LERP);
    }

    /* ---------------------------------------------------------------- */
    /* Shader                                                            */
    /* ---------------------------------------------------------------- */


    /* ---------------------------------------------------------------- */
    /* Sizing                                                            */
    /* ---------------------------------------------------------------- */

    /** Resolution comes from a pixel budget, never from devicePixelRatio. */
    function applySize(): void {
        const element = container.value;
        if (!renderer || !material || !element) return;

        const cssWidth = element.clientWidth;
        const cssHeight = element.clientHeight;
        if (!cssWidth || !cssHeight) return;

        const budget = TIERS[tier]!.pixels;
        const ratio = Math.min(
            Math.min(window.devicePixelRatio || 1, 1.5),
            Math.sqrt(budget / (cssWidth * cssHeight)),
        );

        renderer.setPixelRatio(Math.max(0.3, ratio));
        renderer.setSize(cssWidth, cssHeight, false);
        writeSharedUniforms();
    }

    function applyTier(): void {
        const current = TIERS[tier]!;
        if (material) {
            WEBGL_SCENES[sceneId].applyQuality(material.uniforms, tier);
        }
        tierName.value = current.gfx;
        publishGfxClass(current.gfx);
        applySize();
    }

    function changeTier(next: number): void {
        const clamped = Math.max(ceiling, Math.min(TIERS.length - 1, next));
        if (clamped === tier) return;
        tier = clamped;
        frameEma = 0;
        framesSeen = 0;
        badSince = 0;
        goodSince = 0;
        applyTier();
    }

    /**
     * Watches realised frame periods and moves down the ladder when the
     * device cannot hold the target, or back up when it clearly can.
     */
    function governFrameRate(period: number, budgetMs: number, now: number): void {
        framesSeen++;
        if (framesSeen < WARMUP_FRAMES) return;

        frameEma = frameEma === 0 ? period : frameEma * 0.9 + period * 0.1;

        if (frameEma > budgetMs * DEMOTE_RATIO) {
            goodSince = 0;
            if (!badSince) badSince = now;
            else if (now - badSince > DEMOTE_AFTER_MS && tier < TIERS.length - 1) {
                // This tier is not sustainable; never return to it.
                ceiling = tier + 1;
                changeTier(tier + 1);
            }
            return;
        }

        badSince = 0;

        // Promotion is a trial, not a measurement: an FPS cap means hitting
        // the budget proves nothing about headroom. If the richer tier turns
        // out to be too slow, the demotion above pins the ceiling for good,
        // so this converges after at most one bad step per rung.
        if (frameEma < budgetMs * PROMOTE_RATIO && tier > ceiling) {
            if (!goodSince) goodSince = now;
            else if (now - goodSince > PROMOTE_AFTER_MS) changeTier(tier - 1);
        } else {
            goodSince = 0;
        }
    }

    /* ---------------------------------------------------------------- */
    /* Lifecycle                                                         */
    /* ---------------------------------------------------------------- */

    /** Uniforms every scene declares, written outside the per-frame path. */
    function writeSharedUniforms(): void {
        if (!material || !renderer) return;
        const uniforms = material.uniforms;

        const buffer = new THREE.Vector2();
        renderer.getDrawingBufferSize(buffer);
        (uniforms.uResolution!.value as THREE.Vector2).copy(buffer);

        (uniforms.uTopColor!.value as THREE.Vector3).set(
            topColor.r,
            topColor.g,
            topColor.b,
        );
        (uniforms.uBottomColor!.value as THREE.Vector3).set(
            bottomColor.r,
            bottomColor.g,
            bottomColor.b,
        );
        (uniforms.uBaseColor!.value as THREE.Vector3).set(
            baseColor.r,
            baseColor.g,
            baseColor.b,
        );
    }

    /** (Re)compiles the active scene's material. Reuses the GL context. */
    function buildMaterial(): void {
        const definition = WEBGL_SCENES[sceneId];
        const uniforms = definition.createUniforms({ pillarRotation });

        const next = new THREE.ShaderMaterial({
            vertexShader: VERTEX_SHADER,
            fragmentShader: definition.fragment,
            uniforms,
            depthWrite: false,
            depthTest: false,
        });

        const previous = material;
        material = next;
        definition.applyQuality(uniforms, tier);
        writeSharedUniforms();

        if (mesh) mesh.material = next;
        previous?.dispose();
    }

    function initScene(): void {
        const element = container.value;
        if (!element || renderer) return;

        scene = new THREE.Scene();
        camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

        try {
            renderer = new THREE.WebGLRenderer({
                antialias: false,
                // Opaque: removes a full-viewport blend from the compositor.
                alpha: false,
                powerPreference: tier <= 1 ? "high-performance" : "low-power",
                stencil: false,
                depth: false,
                failIfMajorPerformanceCaveat: false,
            });
        } catch (error) {
            console.error("[smoke] WebGL unavailable", error);
            isSupported.value = false;
            return;
        }

        buildMaterial();
        if (!material) return;

        geometry = new THREE.PlaneGeometry(2, 2);
        mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);

        element.appendChild(renderer.domElement);
        renderer.domElement.style.display = "block";
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";

        applyTier();
        refreshTargets();

        // Start already settled so the first frame is not a lurch.
        speed = speedTarget;
        intensity = intensityTarget;
        turbulence = turbulenceTarget;
        width = widthTarget;

        let lastRendered = performance.now();

        renderFrame = (now: number) => {
            rafId = requestAnimationFrame(renderFrame!);
            if (!material || !renderer || !scene || !camera) return;

            const budgetMs = 1000 / TIERS[tier]!.fps;
            const elapsed = now - lastRendered;
            // Allow a small tolerance so a 30fps cap on a 60Hz display does
            // not alias into 20fps.
            if (elapsed < budgetMs - 2) return;

            governFrameRate(elapsed, budgetMs, now);
            lastRendered = now;

            step();

            /*
             * Real elapsed time, not a fixed 1/60. The tier ladder caps
             * weaker devices at 30 or 24fps, and a per-frame constant made
             * the whole scene run at half or a third of the intended rate
             * there — slower motion on exactly the devices already
             * struggling. Clamped so returning to a background tab does not
             * jump the pattern forwards.
             */
            shaderTime += (Math.min(elapsed, 50) / 1000) * speed;
            const uniforms = material.uniforms;

            WEBGL_SCENES[sceneId].updateUniforms(uniforms, {
                time: shaderTime,
                intensity,
                turbulence,
                width,
                beat,
                energy,
            });

            // Colour is shared ground: every scene is tinted by the artwork.
            (uniforms.uTopColor!.value as THREE.Vector3).set(
                topColor.r,
                topColor.g,
                topColor.b,
            );
            (uniforms.uBottomColor!.value as THREE.Vector3).set(
                bottomColor.r,
                bottomColor.g,
                bottomColor.b,
            );

            renderer.render(scene, camera);
        };

        startLoop();
    }

    function startLoop(): void {
        if (rafId !== null || !renderFrame) return;
        frameEma = 0;
        framesSeen = 0;
        rafId = requestAnimationFrame(renderFrame);
    }

    function stopLoop(): void {
        if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
    }

    function dispose(): void {
        stopLoop();

        const element = container.value;
        if (renderer) {
            if (element?.contains(renderer.domElement)) {
                element.removeChild(renderer.domElement);
            }
            renderer.dispose();
            renderer.forceContextLoss();
        }

        material?.dispose();
        geometry?.dispose();

        renderer = null;
        material = null;
        mesh = null;
        geometry = null;
        scene = null;
        camera = null;
        renderFrame = null;
    }

    onMounted(() => {
        const probe = document.createElement("canvas");
        if (!probe.getContext("webgl") && !probe.getContext("experimental-webgl")) {
            isSupported.value = false;
            publishGfxClass("low");
            return;
        }

        const device = classifyDevice();
        ceiling = device.ceiling;
        tier = device.start;

        // Reduced motion asks for less of everything, cost included.
        if (prefersReducedMotion.value) {
            ceiling = Math.max(ceiling, 2);
            tier = Math.max(tier, ceiling);
        }

        initScene();
    });

    useResizeObserver(container, useDebounceFn(() => applySize(), 120));

    // A hidden tab should not burn a GPU on a background animation.
    watch(documentVisibility, (state) => {
        if (!renderer) return;
        if (state === "hidden") stopLoop();
        else startLoop();
    });

    watch(prefersReducedMotion, refreshTargets);

    onBeforeUnmount(() => {
        dispose();
        // Hand the budget back to the device baseline rather than clearing
        // it. A DOM-only scene still needs the page to shed backdrop blur
        // and the artwork bloom on weak hardware.
        publishGfxClass(deviceGfxBaseline());
    });

    /* ---------------------------------------------------------------- */
    /* Controls                                                          */
    /* ---------------------------------------------------------------- */

    return {
        isSupported: readonly(isSupported),
        tierName: readonly(tierName),

        setColors(top, bottom) {
            targetTop.setRGB(top.r / 255, top.g / 255, top.b / 255);
            targetBottom.setRGB(bottom.r / 255, bottom.g / 255, bottom.b / 255);
        },

        setPlaying(value) {
            playing = value;
            refreshTargets();
        },

        setEnergy(value) {
            energy = value < 0 ? 0 : value > 1 ? 1 : value;
            refreshTargets();
        },

        setExposure(multiplier) {
            exposure = multiplier < 0.5 ? 0.5 : multiplier > 2 ? 2 : multiplier;
            refreshTargets();
        },

        setVariant(id) {
            if (id === sceneId) return;
            sceneId = id;
            if (material) buildMaterial();
        },

        pulse(strength = 1) {
            if (prefersReducedMotion.value) return;
            // Injected straight into the springs' velocity, so they overshoot
            // and settle instead of cutting to a new value.
            beatVelocity += 0.16 * strength;
            if (beatVelocity > 0.4) beatVelocity = 0.4;
        },
    };
}
