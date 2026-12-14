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
    type SceneEcho,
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
    /**
     * The music's momentary balance: bass, mids and treble each against
     * their own recent average, −1 → 1. Zero-mean, so it changes how the
     * scene moves rather than how it looks on average. Only live listening
     * produces it; everything else leaves it at zero.
     */
    setTone(bass: number, mid: number, treble: number): void;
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

/*
 * Every constant above is per step, tuned at 60 steps a second, so the
 * springs integrate at that fixed rate whatever the display does.
 *
 * They used to advance once per *rendered* frame. The quality ladder caps
 * weaker devices at 30 and 24fps, which ran every spring at half or 40% of
 * its intended speed there — a beat that peaked 100ms after the hit on a
 * fast machine peaked 250ms after it on a slow one, most of the way to the
 * next beat at 120bpm.
 */
const STEP_MS = 1000 / 60;
/** After a long stall, catch up this far and drop the rest. */
const MAX_STEPS_PER_FRAME = 6;

/*
 * The hit: what a beat does to the scene.
 *
 * It used to be a velocity kick into a spring, and the spring took six
 * steps to peak — the scene's response landed ~100ms behind every beat even
 * before any frame-rate penalty. Now the hit has a near-instant attack (80%
 * in one step) and an exponential release, so it peaks on the beat and the
 * springs it feeds overshoot from there.
 */
/** pulse(1) → 0.4: the same peak the old spring reached, just on time. */
const HIT_GAIN = 0.4;
const HIT_ATTACK = 0.8;
/** Per step: a ~140ms release. */
const HIT_RELEASE = 0.885;
/** Hard ceiling on the transient term so onsets cannot stack into a flash. */
const HIT_CEILING = 0.75;
/**
 * The pinch is applied straight to the column's width, not through a
 * spring: it is the one part of a hit that has to land on the beat itself.
 */
const HIT_PINCH = 0.6;

/** Per step. The analyser already smooths; this only bridges its frames. */
const TONE_FOLLOW = 0.35;

/*
 * Calm outputs, for scenes whose geometry follows the music directly (see
 * `SceneFrameState`). Each stage is a one-pole lowpass at 60 steps a second.
 * Two stages of 90ms give the swell an S-shaped rise that peaks ~180ms after
 * the beat — chosen by rendering the neural shader through a beat train and
 * measuring how much of the image changed per frame.
 */
const SWELL_FOLLOW = 1 - Math.exp(-STEP_MS / 90);
const FLOW_SPEED_FOLLOW = 1 - Math.exp(-STEP_MS / 300);
const FLOW_TURBULENCE_FOLLOW = 1 - Math.exp(-STEP_MS / 250);

/*
 * The glide: the beat for a shape that has to move *on* it and still move
 * smoothly — the orb's zoom. Both easy answers failed on screen:
 *
 *  - the swell leaves zero with zero slope, so nothing visibly moves until
 *    ~50ms after the kick is confirmed and the zoom is largest at ~220ms:
 *    it read as running behind the song;
 *  - the hit itself, barely softened, landed on time but zoomed at up to
 *    2% of the ring's size a frame and snapped straight back.
 *
 * So two stages: a 25ms lowpass takes the one-frame edge off the hit, and a
 * follower rises on that over ~100ms and lets go over ~400ms. A first-order
 * rise is already moving in its first frame — measured on a test groove
 * through the real detector, the zoom starts 33ms after the kick, as early
 * as the sharp version — but at a third of its speed, with a fifth of its
 * jolt, and it eases back instead of snapping.
 */
const PUNCH_FOLLOW = 1 - Math.exp(-STEP_MS / 25);
const GLIDE_RISE = 1 - Math.exp(-STEP_MS / 100);
const GLIDE_FALL = 1 - Math.exp(-STEP_MS / 400);
/**
 * Tone as the scenes receive it. The smoke's springs smooth it on their own;
 * a scene that maps it straight onto geometry needs it calmer than the
 * analyser's 15ms attack, or every kick also jolts the shape through the bass.
 */
const SCENE_TONE_FOLLOW = 1 - Math.exp(-STEP_MS / 120);

/*
 * Echoes: the last few strong beats, for a scene that draws each one as
 * something travelling away from where it struck (the orb's ripples).
 *
 * Pulse strengths run 0.5 → 1.3. Above 0.8 is in practice a kick or a hard
 * accent; below it a ripple per onset turned a busy hi-hat line into a
 * screen full of rings. The gap does the same for very fast kick patterns.
 */
const ECHO_SLOTS = 3;
const ECHO_MIN_STRENGTH = 0.8;
const ECHO_GAP_MS = 380;
const ECHO_FULL_STRENGTH = 1.3;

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
    /** A scene's own geometry, when it draws things rather than a pass. */
    let sceneGeometry: THREE.BufferGeometry | null = null;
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
    /** Plain seconds, slowed for reduced motion. Nothing musical touches it. */
    let clock = 0;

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

    /** Transient, decays on its own. `hit` chases `hitPeak` up, then falls. */
    let hit = 0;
    let hitPeak = 0;
    /** Fractional steps owed to the fixed-rate integrator. */
    let stepDebt = 0;

    /** Calm outputs: the beat as a wave, a clock beats cannot lurch. */
    let swellStage = 0;
    let swell = 0;
    let flowSpeed = baseSpeed * PAUSED_SPEED_FACTOR;
    let flowTime = 0;
    let flowTurbulence = 1;
    /** The hit, softened just enough to have no one-frame edge. */
    let punch = 0;
    /** On the beat, but gently: see GLIDE_RISE. */
    let glide = 0;
    /** ∫ glide dt: a phase that moves forward on each beat, without a lurch. */
    let surge = 0;
    /** Newest first. An unused slot has an infinite age. */
    const echoes: SceneEcho[] = Array.from({ length: ECHO_SLOTS }, () => ({
        age: Number.POSITIVE_INFINITY,
        strength: 0,
    }));
    let sinceEcho = Number.POSITIVE_INFINITY;

    /** Momentary spectral balance, −1 → 1, and the smoothed values used. */
    const toneTarget = { bass: 0, mid: 0, treble: 0 };
    const tone = { bass: 0, mid: 0, treble: 0 };
    /** `tone`, calmer and scaled by the motion preference, for the scenes. */
    const sceneTone = { bass: 0, mid: 0, treble: 0 };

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

    /** One fixed 60Hz integration step. */
    function step(): void {
        // The hit: a near-instant rise to the latest peak, then a release.
        // Taking the max rather than summing is what stops a run of close
        // onsets stacking into a flash; the ceiling is a second guard.
        hitPeak *= HIT_RELEASE;
        hit += (hitPeak - hit) * (hitPeak > hit ? HIT_ATTACK : 1);
        if (hit < 0.0005) hit = hitPeak = 0;

        tone.bass += (toneTarget.bass - tone.bass) * TONE_FOLLOW;
        tone.mid += (toneTarget.mid - tone.mid) * TONE_FOLLOW;
        tone.treble += (toneTarget.treble - tone.treble) * TONE_FOLLOW;
        const motion = motionScale();

        // Damped springs, integrated in the render loop rather than driven by
        // any reactive value. Overshoot is what makes it feel physical.
        //
        // Note where the hit goes: almost entirely into motion and shape,
        // barely into brightness. A hit should move the smoke, not light it.
        //
        // Tone is the music between the hits, and each band gets the part of
        // the image that sounds like it: bass swells the column and pushes
        // it along, treble churns it, mids lift it a shade. It is zero-mean,
        // so the scene's resting look is unchanged — it only moves more.
        speedVelocity +=
            (speedTarget + hit * 0.9 + tone.bass * 0.12 * motion - speed) * SPEED_SPRING;
        speedVelocity *= SPEED_DAMPING;
        speed += speedVelocity;

        intensityVelocity +=
            (intensityTarget * (1 + tone.mid * 0.08) + hit * 0.06 - intensity) *
            INTENSITY_SPRING;
        intensityVelocity *= INTENSITY_DAMPING;
        intensity += intensityVelocity;

        turbulenceVelocity +=
            (turbulenceTarget + (hit * 0.9 + tone.treble * 0.35) * motion - turbulence) *
            SHAPE_SPRING;
        turbulenceVelocity *= SHAPE_DAMPING;
        turbulence += turbulenceVelocity;

        widthVelocity += (widthTarget + tone.bass * 0.45 * motion - width) * SHAPE_SPRING;
        widthVelocity *= SHAPE_DAMPING;
        width += widthVelocity;

        swellStage += (hit - swellStage) * SWELL_FOLLOW;
        swell += (swellStage - swell) * SWELL_FOLLOW;
        flowSpeed += (speed - flowSpeed) * FLOW_SPEED_FOLLOW;
        flowTurbulence += (turbulence - flowTurbulence) * FLOW_TURBULENCE_FOLLOW;
        punch += (hit - punch) * PUNCH_FOLLOW;
        glide += (punch - glide) * (punch > glide ? GLIDE_RISE : GLIDE_FALL);
        surge += glide * (STEP_MS / 1000);
        sceneTone.bass += (tone.bass * motion - sceneTone.bass) * SCENE_TONE_FOLLOW;
        sceneTone.mid += (tone.mid * motion - sceneTone.mid) * SCENE_TONE_FOLLOW;
        sceneTone.treble += (tone.treble * motion - sceneTone.treble) * SCENE_TONE_FOLLOW;

        for (const echo of echoes) echo.age += STEP_MS / 1000;
        sinceEcho += STEP_MS;

        topColor.lerp(targetTop, COLOR_LERP);
        bottomColor.lerp(targetBottom, COLOR_LERP);
    }

    /** Advances the springs by real elapsed time, in whole fixed steps. */
    function advance(elapsed: number): void {
        stepDebt += Math.min(elapsed, 100);
        // Rounded rather than floored: a frame 0.2ms short of a step would
        // otherwise integrate nothing and repeat the last image.
        const steps = Math.min(MAX_STEPS_PER_FRAME, Math.max(0, Math.round(stepDebt / STEP_MS)));
        for (let i = 0; i < steps; i++) step();
        stepDebt = steps === MAX_STEPS_PER_FRAME ? 0 : stepDebt - steps * STEP_MS;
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
        const device = window.devicePixelRatio || 1;
        const perScene = WEBGL_SCENES[sceneId].pixelRatio;
        const ratio = perScene
            ? Math.min(device, perScene(tier))
            : Math.min(Math.min(device, 1.5), Math.sqrt(budget / (cssWidth * cssHeight)));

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

        const drawsThings = Boolean(definition.createGeometry);
        const next = new THREE.ShaderMaterial({
            vertexShader: definition.vertex ?? VERTEX_SHADER,
            fragmentShader: definition.fragment,
            uniforms,
            depthWrite: false,
            depthTest: false,
            // Things are added over the cleared base colour; a pass paints
            // every pixel itself.
            ...(drawsThings ? { blending: THREE.AdditiveBlending, transparent: true } : {}),
        });

        const previous = material;
        const previousGeometry = sceneGeometry;
        material = next;
        sceneGeometry = definition.createGeometry?.() ?? null;
        definition.applyQuality(uniforms, tier);
        writeSharedUniforms();

        if (mesh) {
            mesh.material = next;
            if (sceneGeometry ?? geometry) mesh.geometry = (sceneGeometry ?? geometry)!;
        }
        previous?.dispose();
        previousGeometry?.dispose();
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
        mesh = new THREE.Mesh(sceneGeometry ?? geometry, material);
        // Instanced geometry's bounds are the one template quad, not where
        // the instances land; the camera never moves, so nothing is culled.
        mesh.frustumCulled = false;
        scene.add(mesh);
        // What a scene that draws things is drawn over.
        renderer.setClearColor(baseColor, 1);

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
        flowSpeed = speed;
        flowTurbulence = turbulence;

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

            advance(elapsed);

            /*
             * Real elapsed time, not a fixed 1/60. The tier ladder caps
             * weaker devices at 30 or 24fps, and a per-frame constant made
             * the whole scene run at half or a third of the intended rate
             * there — slower motion on exactly the devices already
             * struggling. Clamped so returning to a background tab does not
             * jump the pattern forwards.
             */
            shaderTime += (Math.min(elapsed, 50) / 1000) * speed;
            clock += (Math.min(elapsed, 50) / 1000) * motionScale();
            flowTime += (Math.min(elapsed, 50) / 1000) * flowSpeed;
            const uniforms = material.uniforms;

            const motion = motionScale();

            WEBGL_SCENES[sceneId].updateUniforms(uniforms, {
                time: shaderTime,
                intensity,
                turbulence,
                width: width - hit * HIT_PINCH * motion,
                beat: hit,
                energy,
                swell,
                flowTime,
                flowTurbulence,
                glide,
                surge,
                clock,
                exposure,
                tone: sceneTone,
                echoes,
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
        sceneGeometry?.dispose();

        renderer = null;
        material = null;
        mesh = null;
        geometry = null;
        sceneGeometry = null;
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
            if (!material) return;
            buildMaterial();
            // Scenes may size their buffer differently (see `pixelRatio`).
            applySize();
        },

        pulse(strength = 1) {
            if (prefersReducedMotion.value) return;
            // The peak is set, not added to: the hit rises to it within a
            // step and the springs it feeds overshoot and settle from there.
            hitPeak = Math.min(HIT_CEILING, Math.max(hitPeak, HIT_GAIN * strength));

            if (strength >= ECHO_MIN_STRENGTH && sinceEcho >= ECHO_GAP_MS) {
                sinceEcho = 0;
                // Recycle the oldest slot as the newest.
                const echo = echoes.pop()!;
                echo.age = 0;
                echo.strength = Math.min(1, strength / ECHO_FULL_STRENGTH);
                echoes.unshift(echo);
            }
        },

        setTone(bass, mid, treble) {
            toneTarget.bass = bass;
            toneTarget.mid = mid;
            toneTarget.treble = treble;
        },
    };
}
