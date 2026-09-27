import * as THREE from "three";
import type { Rgb } from "~/utils/color";

/**
 * The smoke field.
 *
 * The raymarching technique is unchanged — it is the visual foundation of the
 * product. What this owns is everything around it:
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

export interface SmokeSceneOptions {
    /** Degrees. Tilts the pillar across the viewport. */
    pillarRotation?: number;
    /** Movement while playing. Pausing damps towards a fraction of this. */
    baseSpeed?: number;
}

export interface SmokeSceneControls {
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
}

export type GfxClass = "high" | "mid" | "low";

/* ------------------------------------------------------------------ */
/* Quality ladder                                                      */
/* ------------------------------------------------------------------ */

interface Tier {
    /** Ceiling on drawing-buffer pixels. The scene upscales from here. */
    pixels: number;
    steps: number;
    waves: number;
    /**
     * How far each march step travels. Fewer steps have to cover the same
     * depth, otherwise the column is simply cut short instead of softened.
     */
    stepScale: number;
    fps: number;
    gfx: GfxClass;
}

/** Compile-time ceilings. Actual counts come from uniforms. */
const MAX_STEPS = 56;
const MAX_WAVES = 3;

const TIERS: Tier[] = [
    { pixels: 900_000, steps: 44, waves: 3, stepScale: 1.15, fps: 60, gfx: "high" },
    { pixels: 620_000, steps: 36, waves: 2, stepScale: 1.3, fps: 60, gfx: "high" },
    { pixels: 420_000, steps: 28, waves: 2, stepScale: 1.5, fps: 30, gfx: "mid" },
    { pixels: 260_000, steps: 20, waves: 1, stepScale: 1.8, fps: 30, gfx: "mid" },
    { pixels: 150_000, steps: 14, waves: 1, stepScale: 2.2, fps: 24, gfx: "low" },
];

/* Spring constants, tuned by feel rather than derived. */
const SPEED_SPRING = 0.045;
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

interface DeviceClass {
    /** Best tier this device may ever use. Index 0 is the richest. */
    ceiling: number;
    /** Where to begin, one rung below the cap so the device earns it. */
    start: number;
}

/**
 * The ladder is capped by what the device *is*, not only by what it proves.
 *
 * Runtime measurement alone is not enough: a phone's GPU can be an order of
 * magnitude slower than its CPU suggests, and by the time a dropped-frame
 * average notices, the listener has already seen it stutter. So hardware
 * hints set a hard cap up front, and measurement only ever moves down from
 * there.
 */
function classifyDevice(): DeviceClass {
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

export function useSmokeScene(
    container: Ref<HTMLElement | null>,
    options: SmokeSceneOptions = {},
): SmokeSceneControls {
    const { pillarRotation = 35, baseSpeed = 0.5 } = options;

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

    const vertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position, 1.0);
    }
  `;

    /*
       The marching itself is untouched. Three differences from the original:

       1. `uSteps` / `uWaveSteps` bound the loops at runtime, so the quality
          controller never triggers a shader recompile.
       2. `softSaturate` replaces `tanh`, which does not exist in GLSL ES 1.00
          — the original only worked because Three upgrades shaders on WebGL2.
          This keeps the effect alive on WebGL1-only hardware.
       3. The wave rotation is two scalars instead of a uniform array; every
          entry held the same value, and indexed array reads in the inner loop
          stop some drivers from unrolling it.
    */
    const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec3 uTopColor;
    uniform vec3 uBottomColor;
    uniform vec3 uBaseColor;
    uniform float uIntensity;
    uniform float uGlowAmount;
    uniform float uPillarWidth;
    uniform float uPillarHeight;
    uniform float uNoiseIntensity;
    uniform float uTurbulence;
    uniform float uStepScale;
    uniform float uRotCos;
    uniform float uRotSin;
    uniform float uPillarRotCos;
    uniform float uPillarRotSin;
    uniform float uWaveSin;
    uniform float uWaveCos;
    uniform int uSteps;
    uniform int uWaveSteps;
    varying vec2 vUv;

    const float EPSILON = 0.001;
    const float E = 2.71828182845904523536;

    float noise(vec2 coord) {
      vec2 r = (E * sin(E * coord));
      return fract(r.x * r.y * (1.0 + coord.x));
    }

    vec3 softSaturate(vec3 x) {
      vec3 e = exp(-2.0 * x);
      return (1.0 - e) / (1.0 + e);
    }

    void main() {
      vec2 fragCoord = vUv * uResolution;
      vec2 uv = (fragCoord * 2.0 - uResolution) / uResolution.y;

      uv = vec2(
        uv.x * uPillarRotCos - uv.y * uPillarRotSin,
        uv.x * uPillarRotSin + uv.y * uPillarRotCos
      );

      vec3 origin = vec3(0.0, 0.0, -10.0);
      vec3 direction = normalize(vec3(uv, 1.0));

      float maxDepth = 50.0;
      float depth = 0.1;

      float rotCos = uRotCos;
      float rotSin = uRotSin;

      vec3 color = vec3(0.0);

      for (int i = 0; i < ${MAX_STEPS}; i++) {
        if (i >= uSteps) break;

        vec3 pos = origin + direction * depth;

        float newX = pos.x * rotCos - pos.z * rotSin;
        float newZ = pos.x * rotSin + pos.z * rotCos;
        pos.x = newX;
        pos.z = newZ;

        vec3 deformed = pos;
        deformed.y *= uPillarHeight;
        deformed = deformed + vec3(0.0, uTime, 0.0);

        float frequency = 1.0;
        float amplitude = uTurbulence;
        for (int j = 0; j < ${MAX_WAVES}; j++) {
          if (j >= uWaveSteps) break;

          float wx = deformed.x * uWaveCos - deformed.z * uWaveSin;
          float wz = deformed.x * uWaveSin + deformed.z * uWaveCos;
          deformed.x = wx;
          deformed.z = wz;

          float phase = uTime * float(j) * 2.0;
          vec3 oscillation = cos(deformed.zxy * frequency - phase);
          deformed += oscillation * amplitude;
          frequency *= 2.0;
          amplitude *= 0.5;
        }

        vec2 cosinePair = cos(deformed.xz);
        float fieldDistance = length(cosinePair) - 0.2;

        float radialBound = length(pos.xz) - uPillarWidth;
        float k = 4.0;
        float h = max(k - abs(-radialBound - (-fieldDistance)), 0.0);
        fieldDistance = -(min(-radialBound, -fieldDistance) - h * h * 0.25 / k);

        fieldDistance = abs(fieldDistance) * 0.15 + 0.01;

        vec3 gradient = mix(uBottomColor, uTopColor, smoothstep(15.0, -15.0, pos.y));
        color += gradient / fieldDistance;

        if (fieldDistance < EPSILON || depth > maxDepth) break;
        depth += fieldDistance * uStepScale;
      }

      float widthNormalization = uPillarWidth / 3.0;
      color = softSaturate(color * uGlowAmount / widthNormalization);

      float rnd = noise(gl_FragCoord.xy);
      color -= rnd / 15.0 * uNoiseIntensity;

      // Opaque: the canvas is the page's base layer, so the room's tint lives
      // here instead of in a blended element stacked on top of it.
      gl_FragColor = vec4(uBaseColor + max(color, 0.0) * uIntensity, 1.0);
    }
  `;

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

        const buffer = new THREE.Vector2();
        renderer.getDrawingBufferSize(buffer);
        (material.uniforms.uResolution!.value as THREE.Vector2).copy(buffer);
    }

    function applyTier(): void {
        const current = TIERS[tier]!;
        if (material) {
            material.uniforms.uSteps!.value = current.steps;
            material.uniforms.uWaveSteps!.value = current.waves;
            material.uniforms.uStepScale!.value = current.stepScale;
        }
        tierName.value = current.gfx;
        document.documentElement.dataset.gfx = current.gfx;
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

        const waveAngle = 0.4;
        const pillarRad = (pillarRotation * Math.PI) / 180;

        material = new THREE.ShaderMaterial({
            vertexShader,
            fragmentShader,
            uniforms: {
                uTime: { value: 0 },
                uResolution: { value: new THREE.Vector2(1, 1) },
                uTopColor: { value: new THREE.Vector3(topColor.r, topColor.g, topColor.b) },
                uBottomColor: {
                    value: new THREE.Vector3(bottomColor.r, bottomColor.g, bottomColor.b),
                },
                uBaseColor: {
                    value: new THREE.Vector3(baseColor.r, baseColor.g, baseColor.b),
                },
                uIntensity: { value: intensity },
                uGlowAmount: { value: 0.005 },
                uPillarWidth: { value: width },
                uPillarHeight: { value: 0.4 },
                uNoiseIntensity: { value: 0.6 },
                uTurbulence: { value: turbulence },
                uStepScale: { value: TIERS[tier]!.stepScale },
                uRotCos: { value: 1 },
                uRotSin: { value: 0 },
                uPillarRotCos: { value: Math.cos(pillarRad) },
                uPillarRotSin: { value: Math.sin(pillarRad) },
                uWaveSin: { value: Math.sin(waveAngle) },
                uWaveCos: { value: Math.cos(waveAngle) },
                uSteps: { value: TIERS[tier]!.steps },
                uWaveSteps: { value: TIERS[tier]!.waves },
            },
            depthWrite: false,
            depthTest: false,
        });

        geometry = new THREE.PlaneGeometry(2, 2);
        scene.add(new THREE.Mesh(geometry, material));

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

            shaderTime += 0.016 * speed;
            const uniforms = material.uniforms;
            uniforms.uTime!.value = shaderTime;
            uniforms.uIntensity!.value = intensity;
            uniforms.uTurbulence!.value = turbulence;
            uniforms.uPillarWidth!.value = width;

            const rotation = shaderTime * 0.3;
            uniforms.uRotCos!.value = Math.cos(rotation);
            uniforms.uRotSin!.value = Math.sin(rotation);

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
        geometry = null;
        scene = null;
        camera = null;
        renderFrame = null;
    }

    onMounted(() => {
        const probe = document.createElement("canvas");
        if (!probe.getContext("webgl") && !probe.getContext("experimental-webgl")) {
            isSupported.value = false;
            document.documentElement.dataset.gfx = "low";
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
        delete document.documentElement.dataset.gfx;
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

        pulse(strength = 1) {
            if (prefersReducedMotion.value) return;
            // Injected straight into the springs' velocity, so they overshoot
            // and settle instead of cutting to a new value.
            beatVelocity += 0.16 * strength;
            if (beatVelocity > 0.4) beatVelocity = 0.4;
        },
    };
}
