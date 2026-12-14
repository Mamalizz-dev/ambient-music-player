import type { BufferGeometry, IUniform } from "three";
import {
    BufferAttribute,
    InstancedBufferAttribute,
    InstancedBufferGeometry,
    Vector2,
    Vector3,
} from "three";

/**
 * The WebGL scenes.
 *
 * Each one is just a fragment shader plus the rules for feeding it. They all
 * run inside the same renderer, the same quality ladder and the same spring
 * integrators, so a scene never brings its own render loop, its own
 * devicePixelRatio buffer or its own event listeners.
 */

export type WebglSceneId = "smoke" | "neural" | "orb" | "galaxy";

/** Spring outputs the music layer produces, read once per frame. */
export interface SceneFrameState {
    time: number;
    intensity: number;
    turbulence: number;
    width: number;
    beat: number;
    energy: number;
    /*
     * Calm versions, for a scene whose *geometry* follows the music
     * directly. The smoke turns a beat into motion through its own springs
     * and wants it sharp; a pattern that is re-formed by the beat needs it
     * as a wave, or every kick re-draws the whole image in one frame.
     */
    /** The beat, smoothed in two stages: a ~180ms rise and a slow ebb. */
    swell: number;
    /** `time`, advanced by a smoothed speed, so a beat cannot lurch it. */
    flowTime: number;
    /** `turbulence`, smoothed further. */
    flowTurbulence: number;
    /**
     * The beat for a shape that must move on it *and* smoothly: already
     * moving in the frame the kick is confirmed, but rising over ~100ms
     * and easing back over ~400ms. Where the swell reads as late.
     */
    glide: number;
    /**
     * ∫ glide dt. A phase that steps forward on every beat as a smooth
     * curve rather than a jump; anything that should turn faster on the
     * beat can add it to its angle.
     */
    surge: number;
    /**
     * The music between the beats, with live listening: bass, mids and
     * treble against their own recent average, −1 → 1, zero-mean, smoothed
     * over ~120ms. Already scaled down for reduced motion. All zero without
     * live listening.
     */
    tone: Readonly<{ bass: number; mid: number; treble: number }>;
    /** The last few strong beats, newest first. */
    echoes: ReadonlyArray<Readonly<SceneEcho>>;
    /*
     * For a scene that ignores the music entirely: a plain clock and the
     * view's brightness multiplier, neither touched by loudness or beats.
     */
    /** Seconds since the scene started, at a quarter speed for reduced motion. */
    clock: number;
    /** 1 normally; higher with the UI hidden (see `setExposure`). */
    exposure: number;
}

export interface SceneEcho {
    /** Seconds since the beat; infinite for an unused slot. */
    age: number;
    /** 0 → 1. */
    strength: number;
}

export interface WebglSceneDefinition {
    id: WebglSceneId;
    fragment: string;
    createUniforms(options: { pillarRotation: number }): Record<string, IUniform>;
    /** Quality rung, 0 = richest. */
    applyQuality(uniforms: Record<string, IUniform>, tier: number): void;
    updateUniforms(uniforms: Record<string, IUniform>, state: SceneFrameState): void;
    /*
     * Most scenes are one full-screen pass, rendered into a pixel budget and
     * upscaled: their cost is per pixel, and soft light loses nothing to it.
     * A scene that draws small sharp *things* instead brings these: its own
     * geometry and vertex shader, drawn additively over the base colour, and
     * a pixel ratio per rung in place of the budget — its cost is per thing,
     * and the things are what upscaling would blur.
     */
    vertex?: string;
    createGeometry?(): BufferGeometry;
    /** Drawing-buffer pixels per CSS pixel at this rung, before the device's own cap. */
    pixelRatio?(tier: number): number;
}

const VERTEX_SHADER = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position, 1.0);
    }
`;

export { VERTEX_SHADER };

/* ------------------------------------------------------------------ */
/* Smoke — the original raymarched pillar                              */
/* ------------------------------------------------------------------ */

const SMOKE_MAX_STEPS = 56;
const SMOKE_MAX_WAVES = 3;

/** Steps, wave octaves and march length per quality rung. */
const SMOKE_QUALITY: Array<[steps: number, waves: number, stepScale: number]> = [
    [44, 3, 1.15],
    [36, 2, 1.3],
    [28, 2, 1.5],
    [20, 1, 1.8],
    [14, 1, 2.2],
];

const SMOKE_FRAGMENT = /* glsl */ `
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

      for (int i = 0; i < ${SMOKE_MAX_STEPS}; i++) {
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
        for (int j = 0; j < ${SMOKE_MAX_WAVES}; j++) {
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

      gl_FragColor = vec4(uBaseColor + max(color, 0.0) * uIntensity, 1.0);
    }
`;

export const SMOKE_SCENE: WebglSceneDefinition = {
    id: "smoke",
    fragment: SMOKE_FRAGMENT,

    createUniforms({ pillarRotation }) {
        const waveAngle = 0.4;
        const pillarRad = (pillarRotation * Math.PI) / 180;

        return {
            uTime: { value: 0 },
            uResolution: { value: new Vector2(1, 1) },
            uTopColor: { value: new Vector3(0.32, 0.15, 1) },
            uBottomColor: { value: new Vector3(1, 0.62, 0.99) },
            uBaseColor: { value: new Vector3(0.04, 0.04, 0.055) },
            uIntensity: { value: 0.34 },
            uGlowAmount: { value: 0.005 },
            uPillarWidth: { value: 3 },
            uPillarHeight: { value: 0.4 },
            uNoiseIntensity: { value: 0.6 },
            uTurbulence: { value: 1 },
            uStepScale: { value: 1.15 },
            uRotCos: { value: 1 },
            uRotSin: { value: 0 },
            uPillarRotCos: { value: Math.cos(pillarRad) },
            uPillarRotSin: { value: Math.sin(pillarRad) },
            uWaveSin: { value: Math.sin(waveAngle) },
            uWaveCos: { value: Math.cos(waveAngle) },
            uSteps: { value: SMOKE_QUALITY[0]![0] },
            uWaveSteps: { value: SMOKE_QUALITY[0]![1] },
        };
    },

    applyQuality(uniforms, tier) {
        const [steps, waves, stepScale] = SMOKE_QUALITY[tier] ?? SMOKE_QUALITY.at(-1)!;
        uniforms.uSteps!.value = steps;
        uniforms.uWaveSteps!.value = waves;
        uniforms.uStepScale!.value = stepScale;
    },

    updateUniforms(uniforms, state) {
        uniforms.uTime!.value = state.time;
        uniforms.uIntensity!.value = state.intensity;
        uniforms.uTurbulence!.value = state.turbulence;
        uniforms.uPillarWidth!.value = state.width;

        const rotation = state.time * 0.3;
        uniforms.uRotCos!.value = Math.cos(rotation);
        uniforms.uRotSin!.value = Math.sin(rotation);
    },
};

/* ------------------------------------------------------------------ */
/* Neural — ported from Inspira UI's bg-neural                         */
/* ------------------------------------------------------------------ */

const NEURAL_MAX_STEPS = 15;
const NEURAL_QUALITY = [15, 12, 9, 7, 5];

/*
   The `neuro_shape` accumulation is unchanged from the original. What is
   different:

   - the layer count is a uniform, so the quality ladder can move it without
     recompiling anything;
   - the original followed the mouse and the scroll position. Neither means
     anything behind a music player, so the focus drifts on its own and the
     music decides how hard it bites;
   - colour comes from the artwork palette rather than fixed hue props, so
     this scene tracks the cover exactly like the smoke does.
*/
const NEURAL_FRAGMENT = /* glsl */ `
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec3 uTopColor;
    uniform vec3 uBottomColor;
    uniform vec3 uBaseColor;
    uniform float uIntensity;
    uniform float uTurbulence;
    uniform float uBeat;
    uniform int uSteps;
    varying vec2 vUv;

    vec2 rotate(vec2 uv, float th) {
      return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv;
    }

    float neuroShape(vec2 uv, float t, float p) {
      vec2 sineAcc = vec2(0.0);
      vec2 res = vec2(0.0);
      float scale = 8.0;

      for (int j = 0; j < ${NEURAL_MAX_STEPS}; j++) {
        if (j >= uSteps) break;

        uv = rotate(uv, 1.0);
        sineAcc = rotate(sineAcc, 1.0);
        vec2 layer = uv * scale + float(j) + sineAcc - t;
        sineAcc += sin(layer) + 2.4 * p;
        res += (0.5 + 0.5 * cos(layer)) / scale;
        scale *= 1.2;
      }

      return res.x + res.y;
    }

    void main() {
      float ratio = uResolution.x / uResolution.y;

      // The original samples a small slice of the field, which fills a
      // hero-sized panel. Across a whole viewport that reads as a few large
      // smudges, so this widens the window until it reads as filaments.
      vec2 uv = 1.15 * vUv;
      uv.x *= ratio;

      // A slow wander where the pointer used to be.
      vec2 focus = vec2(
        0.5 + 0.24 * sin(uTime * 0.046),
        0.5 + 0.19 * cos(uTime * 0.034)
      );
      vec2 toFocus = vUv - focus;
      toFocus.x *= ratio;

      float d = clamp(length(toFocus), 0.0, 1.0);
      // The beat is the dominant term here, not a garnish on top of the
      // base motion: it is what makes the filaments thicken on a hit.
      float p = 0.5 * pow(1.0 - d, 2.0)
              * (0.25 + uTurbulence * 0.45 + uBeat * 1.7);

      float n = neuroShape(uv, uTime, p);

      n = 1.2 * pow(n, 3.0);
      n += pow(n, 10.0);
      n = max(0.0, n - 0.5);
      n *= (1.0 - length(vUv - 0.5));

      vec3 tint = mix(uBottomColor, uTopColor, clamp(n * 0.85, 0.0, 1.0));
      vec3 color = tint * n * uIntensity;

      gl_FragColor = vec4(uBaseColor + color, 1.0);
    }
`;

export const NEURAL_SCENE: WebglSceneDefinition = {
    id: "neural",
    fragment: NEURAL_FRAGMENT,

    createUniforms() {
        return {
            uTime: { value: 0 },
            uResolution: { value: new Vector2(1, 1) },
            uTopColor: { value: new Vector3(0.32, 0.15, 1) },
            uBottomColor: { value: new Vector3(1, 0.62, 0.99) },
            uBaseColor: { value: new Vector3(0.04, 0.04, 0.055) },
            // The neural field reads much brighter than the smoke for the
            // same number, so it carries its own scaling.
            uIntensity: { value: 1 },
            uTurbulence: { value: 1 },
            uBeat: { value: 0 },
            uSteps: { value: NEURAL_QUALITY[0] },
        };
    },

    applyQuality(uniforms, tier) {
        uniforms.uSteps!.value = NEURAL_QUALITY[tier] ?? NEURAL_QUALITY.at(-1)!;
    },

    updateUniforms(uniforms, state) {
        /*
         * This pattern needs a faster clock than the smoke to read as
         * filaments rather than stains — but 5x outran everything else in
         * the scene, so the base scroll swamped the beat and the whole thing
         * looked like it was ignoring the music. 2.2x still sweeps, and
         * leaves the modulation visible against it.
         */
        //
        // Everything here reads the calm outputs. The beat feeds straight
        // into the filaments' geometry, so a sharp one re-formed the whole
        // pattern within a frame — measured on this shader, a kick changed
        // 5.8x more of the image in one frame than its ordinary flow. As a
        // swell it is 1.6x: a wave moving through rather than a jump. And
        // the clock runs at 2.2x here, which magnified every beat's speed
        // surge into a lurch, so it follows the smoothed speed.
        uniforms.uTime!.value = state.flowTime * 2.2;
        uniforms.uTurbulence!.value = state.flowTurbulence;
        // The smoothing lowers the peak; this puts it back to ~75% of the
        // sharp beat's, enough to read clearly as the filaments thickening.
        uniforms.uBeat!.value = state.swell * 1.8;
        // The neural field only lights where its accumulation clears a hard
        // threshold, so a given brightness number produces far less light
        // here than in the smoke. This scales it back onto the same footing.
        uniforms.uIntensity!.value = state.intensity * 6.0;
    },
};

/* ------------------------------------------------------------------ */
/* Orb — ported from Vue Bits' Orb                                     */
/* ------------------------------------------------------------------ */

/*
 * The fragment shader below is adapted from Orb by David Haz, part of Vue
 * Bits (https://vue-bits.dev/backgrounds/orb), used under its licence:
 *
 *   MIT + Commons Clause License Condition v1.0
 *   Copyright (c) 2025 David Haz
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish, and
 *   distribute the Software as part of an application, website, or product,
 *   subject to the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   Commons Clause Restriction: You may use this Software, including for any
 *   commercial purpose, so long as you do not sell, sublicense, or
 *   redistribute the components themselves — whether alone, in a bundle,
 *   template, or as a ported version.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
 *   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 *   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 *   USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * The ring, its noise, the orbiting highlight and trail, the bloom and the
 * echo are the original's. What changed in the port:
 *
 *  - GLSL 1 inside the shared three.js renderer, not a second raw WebGL 2
 *    context with its own loop, ResizeObserver and devicePixelRatio buffer;
 *  - no pointer: the original wakes, leans, turns and pulses under the
 *    cursor through window-wide listeners. Here the music does all four,
 *    and it does them through the calm outputs, because this shape is
 *    redrawn by what drives it — fed the sharp hit, a kick re-cut the ring
 *    in a single frame;
 *  - several echoes instead of one, so a beat's ripple is still travelling
 *    when the next one leaves;
 *  - the dark-background path only (the scene is always on near-black),
 *    lit additively over the shared base colour like the other scenes, with
 *    the dither on the final colour where the banding actually shows;
 *  - colour from the artwork palette; the third, inner colour is derived
 *    from the other two rather than fixed;
 *  - reversed-edge `smoothstep` calls rewritten the right way round: the
 *    spec leaves them undefined, even though most GPUs happen to agree.
 */

const ORB_ECHOES = 3;
const ORB_FOCAL = 3.2;
/** The original's ring sits at 0.8 of the half-height; this is a multiple of that. */
const ORB_SIZE = 0.6;
/** Seconds an echo takes to reach the edge of its travel and vanish. */
const ORB_ECHO_LIFE = 1.4;
/** How far past the ring an echo travels, in the shader's units. */
const ORB_ECHO_REACH = 0.6;
/** Where an echo is born, past the rim: clear of the rim's own glow. */
const ORB_ECHO_START = 0.04;
/** Seconds an echo takes to fade in as it leaves the rim, on an S-curve. */
const ORB_ECHO_RISE = 0.2;
/** How far a beat zooms the ring, per unit of glide: ~2.5% on a hard kick. */
const ORB_GLIDE_SCALE = 0.2;
/** How far the bass line moves it between beats, per unit of tone. */
const ORB_BASS_SCALE = 0.025;
/** The original's click echo started at 1; on every beat that is too much. */
const ORB_ECHO_GAIN = 0.75;

const TAU = Math.PI * 2;
/** Angles go to the GPU wrapped, so a long session keeps float precision. */
const wrapAngle = (angle: number) => angle % TAU;

const ORB_FRAGMENT = /* glsl */ `
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec3 uTopColor;
    uniform vec3 uBottomColor;
    uniform vec3 uBaseColor;
    uniform float uIntensity;
    uniform float uScale;
    uniform float uRotation;
    uniform vec2 uTilt;
    uniform vec2 uReach;
    uniform float uAwake;
    uniform float uWobble;
    uniform float uGlow;
    uniform float uBleed;
    uniform float uHighlight;
    uniform float uTrail;
    uniform float uSwirl;
    uniform float uOrbit;
    uniform vec2 uEchoes[${ORB_ECHOES}];
    varying vec2 vUv;

    vec3 hash33(vec3 p3) {
      p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
      p3 += dot(p3, p3.yxz + 19.19);
      return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
    }

    float snoise3(vec3 p) {
      const float K1 = 0.333333333;
      const float K2 = 0.166666667;
      vec3 i = floor(p + (p.x + p.y + p.z) * K1);
      vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
      vec3 e = step(vec3(0.0), d0 - d0.yzx);
      vec3 i1 = e * (1.0 - e.zxy);
      vec3 i2 = 1.0 - e.zxy * (1.0 - e);
      vec3 d1 = d0 - (i1 - K2);
      vec3 d2 = d0 - (i2 - K1);
      vec3 d3 = d0 - 0.5;
      vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
      vec4 n = h * h * h * h * vec4(
        dot(d0, hash33(i)),
        dot(d1, hash33(i + i1)),
        dot(d2, hash33(i + i2)),
        dot(d3, hash33(i + 1.0))
      );
      return dot(vec4(31.316), n);
    }

    float light1(float intensity, float attenuation, float dist) {
      return intensity / (1.0 + dist * attenuation);
    }

    float light2(float intensity, float attenuation, float dist) {
      return intensity / (1.0 + dist * dist * attenuation);
    }

    /** 1 below a, 0 above b (a < b). */
    float fall(float a, float b, float x) {
      return 1.0 - smoothstep(a, b, x);
    }

    vec3 draw(vec2 uv) {
      float rawLen = length(uv);
      vec2 dir = rawLen > 0.0001 ? uv / rawLen : vec2(1.0, 0.0);

      // The lean: the ring reaches out towards one side.
      float reachAmount = length(uReach);
      vec2 reachDir = reachAmount > 0.00001 ? uReach / reachAmount : vec2(1.0, 0.0);
      float facing = exp((dot(dir, reachDir) - 1.0) * 3.2);
      float len = max(rawLen - reachAmount * facing * smoothstep(0.25, 0.65, rawLen), 0.0);
      uv = dir * len;
      float ang = atan(dir.y, dir.x);

      float n0 = snoise3(vec3(uv * 0.65, uTime * 0.5)) * 0.5 + 0.5;
      float r0 = mix(0.8 - 0.04 * uWobble, 0.8 + 0.04 * uWobble, n0);
      float d0 = abs(len - r0);
      float v0 = light1(1.0, 10.0 / uGlow, d0);
      v0 *= fall(r0, r0 * 1.05, len);
      float reach = max(uBleed, 0.04);
      v0 *= smoothstep(r0 * (1.0 - 0.2 * reach), r0 * (1.0 - 0.05 * reach), len);
      float body = smoothstep(0.8 - 0.2 * reach, 0.8, len);
      float cl = cos(ang + uSwirl) * 0.5 + 0.5;

      // The highlight orbiting the rim, and the trail it leaves.
      vec2 head = vec2(cos(uOrbit), sin(uOrbit));
      float d = distance(uv, head * r0);
      float lag = atan(head.x * dir.y - head.y * dir.x, dot(dir, head));
      float trail = smoothstep(0.0, 0.35, lag) * exp(-max(lag, 0.0) * 2.6 / uTrail);
      float v1 = (light2(1.5, 5.0, d) + trail * 0.6) * uHighlight;
      v1 *= light1(1.0, 50.0, d0);

      float shell = fall(mix(0.6, 1.0, n0 * 0.5), 1.0, len);
      float band = v0 * shell * body;
      float heat = pow(clamp(band / 0.82, 0.0, 1.0), 3.0);
      float bloom = light2(1.0, 160.0 / uGlow, max(len - r0, 0.0))
                  * fall(0.0, 0.4, len - r0) * step(r0, len);

      vec3 colBase = mix(uTopColor, uBottomColor, cl);

      float echo = 0.0;
      for (int i = 0; i < ${ORB_ECHOES}; i++) {
        float echoD = abs(len - r0 - uEchoes[i].x);
        echo += light1(1.0, 30.0, echoD) * fall(0.0, 0.16, echoD) * uEchoes[i].y;
      }

      vec3 deep = (uTopColor + uBottomColor) * 0.16;
      vec3 col = mix(deep, colBase, v0);
      col = (col + v1) * shell * body * (1.0 + uAwake)
          + mix(colBase, vec3(1.0), 0.25) * heat * 0.28;
      return clamp(col + colBase * (bloom * 0.1 + echo), 0.0, 1.0);
    }

    /** Projects the screen onto a plane tilted by uTilt (radians). */
    vec2 toPlane(vec2 p, out float hit) {
      float cx = cos(uTilt.x);
      float sx = sin(uTilt.x);
      float cy = cos(uTilt.y);
      float sy = sin(uTilt.y);
      vec3 ex = vec3(cy, 0.0, -sy);
      vec3 ey = vec3(sy * sx, cx, cy * sx);
      vec3 normal = vec3(sy * cx, -sx, cy * cx);
      vec3 origin = vec3(0.0, 0.0, ${ORB_FOCAL.toFixed(1)});
      vec3 ray = vec3(p, -${ORB_FOCAL.toFixed(1)});
      float denom = dot(normal, ray);
      float t = -dot(normal, origin) / (abs(denom) > 0.00001 ? denom : -0.00001);
      hit = t > 0.0 ? 1.0 : 0.0;
      vec3 q = origin + ray * t;
      return vec2(dot(q, ex), dot(q, ey));
    }

    void main() {
      vec2 fragCoord = vUv * uResolution;
      vec2 uv = (fragCoord - uResolution * 0.5) / min(uResolution.x, uResolution.y) * 2.0;
      uv *= uScale;

      float hit;
      uv = toPlane(uv, hit);

      float s = sin(uRotation);
      float c = cos(uRotation);
      uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);

      vec3 col = draw(uv);

      // The original goes through premultiplied alpha with alpha = the
      // brightest channel, squared on output: dim light falls away faster
      // than bright light, which is what keeps the ring crisp. Same curve.
      float peak = max(max(col.r, col.g), col.b) * hit;
      vec3 light = col * peak;

      float dither = (fract(sin(dot(fragCoord, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      gl_FragColor = vec4(uBaseColor + light * uIntensity + dither, 1.0);
    }
`;

export const ORB_SCENE: WebglSceneDefinition = {
    id: "orb",
    fragment: ORB_FRAGMENT,

    createUniforms() {
        return {
            uTime: { value: 0 },
            uResolution: { value: new Vector2(1, 1) },
            uTopColor: { value: new Vector3(0.32, 0.15, 1) },
            uBottomColor: { value: new Vector3(1, 0.62, 0.99) },
            uBaseColor: { value: new Vector3(0.04, 0.04, 0.055) },
            uIntensity: { value: 1 },
            uScale: { value: 1 / ORB_SIZE },
            uRotation: { value: 0 },
            uTilt: { value: new Vector2(0, 0) },
            uReach: { value: new Vector2(0, 0) },
            uAwake: { value: 0 },
            uWobble: { value: 1 },
            uGlow: { value: 1 },
            uBleed: { value: 1 },
            uHighlight: { value: 1 },
            uTrail: { value: 1 },
            uSwirl: { value: 0 },
            uOrbit: { value: 0 },
            uEchoes: {
                value: Array.from({ length: ORB_ECHOES }, () => new Vector2(0, 0)),
            },
        };
    },

    applyQuality() {
        // One noise sample a pixel and no loop worth the name: the cost is
        // flat, so the pixel budget each rung already sets is the lever.
    },

    updateUniforms(uniforms, state) {
        /*
         * Two clocks. The smoke's own, which surges on every beat, runs
         * everything the music should be seen to push: the ring's noise and
         * the colours chasing round it. The smoothed one runs the slow
         * ambient drift — sway, lean direction — which should not twitch.
         *
         * The beat moves the ring through the glide (see the field). On the
         * swell alone, as Neural takes it, the zoom read as running behind
         * the song; on a barely softened hit it landed on time but zoomed
         * hard and snapped back. The glide starts in the same frame as the
         * sharp version and moves at a third of its speed. Light stays on
         * the swell: a beat moves the ring, it barely lights it.
         */
        const t = state.time;
        const drift = state.flowTime;
        const tone = state.tone;

        // The ring's noise. The original ran at one unit a second; the
        // scene's clock sits around half that, so it is brought back up.
        uniforms.uTime!.value = t * 1.6;

        // Breathing: loudness sets how big it sits, each beat swells it out
        // and lets it ease back, and with live listening the bass line
        // moves it between the beats.
        uniforms.uScale!.value =
            1 /
            (ORB_SIZE *
                (1 +
                    state.energy * 0.05 +
                    state.glide * ORB_GLIDE_SCALE +
                    tone.bass * ORB_BASS_SCALE));

        // Where the original turned and leaned under the pointer, it drifts
        // on its own: a slow sway of the plane it is drawn on, and a lean
        // that wanders round the rim and deepens on the beat.
        uniforms.uRotation!.value = wrapAngle(drift * 0.05);
        (uniforms.uTilt!.value as Vector2).set(
            Math.sin(drift * 0.07) * 0.2,
            Math.cos(drift * 0.053) * 0.26,
        );
        const lean = 0.02 + state.energy * 0.025 + state.glide * 0.2;
        const leanAngle = drift * 0.21 + Math.sin(drift * 0.13) * 1.4;
        (uniforms.uReach!.value as Vector2).set(
            Math.cos(leanAngle) * lean,
            Math.sin(leanAngle) * lean,
        );

        // Hats and busy passages make the rim shimmer (turbulence carries
        // the treble); a beat wakes it, softly and only a little.
        uniforms.uWobble!.value = 0.6 + state.turbulence * 0.55;
        uniforms.uAwake!.value = state.swell * 0.3;
        uniforms.uHighlight!.value = 0.8 + state.swell * 0.7;
        uniforms.uGlow!.value = 0.9 + state.energy * 0.3;

        // The colours chase round the ring, and each beat throws them
        // forward; the highlight runs the other way.
        uniforms.uSwirl!.value = wrapAngle(t * 2.2 + state.surge * 8);
        uniforms.uOrbit!.value = wrapAngle(-(t * 1.4 + state.surge * 3.5));

        // Each strong beat leaves the rim as a ring of light. The original's
        // click echo appeared at full strength *on* the rim, and as a beat
        // that is a flash: it stepped the whole frame's brightness by 5% in
        // one frame, eight times what a beat does to the smoke. So it is
        // born just outside the rim, clear of its glow, fades in on an
        // S-curve that leaves zero with zero slope, and is fired outwards —
        // fast first, then slowing — so its start reads on the beat.
        const slots = uniforms.uEchoes!.value as Vector2[];
        for (let i = 0; i < ORB_ECHOES; i++) {
            const echo = state.echoes[i];
            const slot = slots[i]!;
            const progress = echo ? echo.age / ORB_ECHO_LIFE : 1;
            if (!echo || progress >= 1) {
                slot.set(0, 0);
                continue;
            }
            const remaining = 1 - progress;
            const rise = Math.min(1, echo.age / ORB_ECHO_RISE);
            slot.set(
                ORB_ECHO_START + (ORB_ECHO_REACH - ORB_ECHO_START) * progress * (2 - progress),
                ORB_ECHO_GAIN *
                    echo.strength *
                    rise *
                    rise *
                    (3 - 2 * rise) *
                    remaining *
                    remaining,
            );
        }

        uniforms.uIntensity!.value = state.intensity * 1.4;
    },
};

/* ------------------------------------------------------------------ */
/* Galaxy — ported from Vue Bits' Galaxy                               */
/* ------------------------------------------------------------------ */

/*
 * Adapted from Galaxy by David Haz, part of Vue Bits
 * (https://vue-bits.dev/backgrounds/galaxy), under the same MIT + Commons
 * Clause licence as the Orb — the full notice is reproduced above the Orb
 * shader in this file.
 *
 * Deliberately *not* driven by the music: no beat, loudness or tone reaches
 * it. It runs on the field's plain clock, slower than the original, and
 * only the view's exposure (the UI hidden or not) changes its brightness.
 *
 * Where each star is, how bright, its colour, wander, twinkle and flare,
 * and the layers' flight towards the viewer are the original's maths at its
 * default settings. How they reach the screen is not.
 *
 * The original is one full-screen pass that, at every pixel, evaluates the
 * nine nearest cells of four layers — 36 stars a pixel. That cost is why it
 * first ran here like the other passes, inside a pixel budget and upscaled
 * (about 2.3x on a retina screen), which blurred every star. And its star
 * is sampled, not drawn: a 1/d peak and flare rays a thousandth of a cell
 * wide, so a moving star brightened and dimmed as it crossed pixel centres,
 * and its rays broke into dots.
 *
 * So each star is drawn as its own small quad, instanced, at the device's
 * own resolution: the cost follows the stars, not the screen. Each quad is
 * sized to where its light is still visible, and the faintest are dropped
 * before they reach the rasteriser. The star is anti-aliased: its peak is
 * softened to half a pixel and a ray thinner than a pixel is spread over
 * one and dimmed to match, so both keep their brightness as they move.
 *
 * Also changed: no pointer (the cursor parallax, star repulsion, click and
 * intro warps, and their window-wide listeners, are gone); the per-star hue
 * maths, a no-op at the default saturation of 0, is not computed; the
 * output curve is applied per star rather than to the sum, which differs
 * only where two stars overlap; reversed-edge `smoothstep` calls are written
 * the right way round.
 */

const GALAXY_LAYERS = 4;
/** Widest viewport the instanced cells cover without a gap: 21:9 and a bit. */
const GALAXY_MAX_ASPECT = 2.4;
/** The original's `20 * density` at the far end of a layer's flight. */
const GALAXY_FAR_SCALE = 20;

/** Per rung: drawing-buffer pixels per CSS pixel, and the faintest star drawn. */
const GALAXY_QUALITY: Array<[pixelRatio: number, minAmp: number]> = [
    [2, 0.03],
    [2, 0.03],
    [1.5, 0.05],
    [1.25, 0.07],
    [1, 0.1],
];

/*
 * Rates per second of the clock. The original's defaults are 0.05 for the
 * flight, 0.1 rad for the turn and 1 for the twinkle; this is a drift, not
 * a flight, so all three are slowed.
 */
const GALAXY_FLIGHT = 0.02;
const GALAXY_TURN = 0.02;
const GALAXY_TWINKLE = 0.5;

const GALAXY_VERTEX = /* glsl */ `
    /* xy: the star's cell, in the original's cell space; z: its layer. */
    attribute vec3 aStar;

    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uGloss;
    uniform float uDepth;
    uniform float uRotationAngle;
    uniform float uSpeed;
    uniform float uStarGlow;
    uniform float uFlareGain;
    uniform float uTwinkleIntensity;
    uniform float uMinAmp;

    varying vec2 vLocal;
    varying float vAmp;
    varying float vFlare;
    varying float vPixel;

    #define STAR_COLOR_CUTOFF 0.2
    #define PERIOD 3.0

    float Hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float tri(float x) {
      return abs(fract(x) * 2.0 - 1.0);
    }

    float tris(float x) {
      float t = fract(x);
      return 1.0 - smoothstep(0.0, 1.0, abs(2.0 * t - 1.0));
    }

    float trisn(float x) {
      float t = fract(x);
      return 2.0 * (1.0 - smoothstep(0.0, 1.0, abs(2.0 * t - 1.0))) - 1.0;
    }

    void main() {
      vec2 si = aStar.xy;
      float i = aStar.z / ${GALAXY_LAYERS.toFixed(1)};
      float depth = fract(i + uDepth);
      float scale = mix(${GALAXY_FAR_SCALE.toFixed(1)}, 0.5, depth);
      float fade = depth * (1.0 - smoothstep(0.9, 1.0, depth));
      vec2 offset = vec2(i * 453.32);

      // The original's star, per cell.
      float seed = Hash21(si);
      float size = fract(seed * 345.32);
      float flare = smoothstep(0.9, 1.0, size) * tri(uGloss / (PERIOD * seed + 1.0));
      // At saturation 0 a star is grey at its brightest channel, and green
      // (min(red, blue) * seed) is never the brightest.
      float red = smoothstep(STAR_COLOR_CUTOFF, 1.0, Hash21(si + 1.0)) + STAR_COLOR_CUTOFF;
      float blu = smoothstep(STAR_COLOR_CUTOFF, 1.0, Hash21(si + 3.0)) + STAR_COLOR_CUTOFF;
      vec2 pad = vec2(
        tris(seed * 34.0 + uTime * uSpeed / 10.0),
        tris(seed * 38.0 + uTime * uSpeed / 30.0)
      ) - 0.5;
      float twinkle = mix(1.0, trisn(uTime * uSpeed + seed * 6.2831) * 0.5 + 1.0, uTwinkleIntensity);
      float amp = twinkle * size * max(red, blu) * fade;
      float flareAmp = flare * uFlareGain * amp;

      // Too faint to survive the output curve, and no visible flare: drop
      // it before the rasteriser ever sees it.
      if (amp < uMinAmp && flareAmp < 0.05) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }

      // One drawing-buffer pixel, in cells.
      float pixel = scale / uResolution.y;

      // How far the light still shows. The glow falls below ~1/255 past
      // ~0.6 * amp cells; the rays fade into the cut-off from 0.2 cells.
      float radius = min(0.6 * amp, 0.6);
      if (flareAmp > 0.05) radius = max(radius, 0.2 + 0.8 * (1.0 - 0.05 / flareAmp));
      radius = max(radius, 2.0 * pixel);

      // The original finds a cell from the screen: p = R(-a) * uv * scale +
      // offset. This runs it backwards, from the star to the screen.
      vec2 local = position.xy * radius;
      vec2 q = (si + 0.5 + pad + local - offset) / scale;
      float c = cos(uRotationAngle);
      float s = sin(uRotationAngle);
      vec2 uv = mat2(c, s, -s, c) * q;

      vLocal = local;
      vAmp = amp;
      vFlare = flare;
      vPixel = pixel;
      gl_Position = vec4(uv.x * 2.0 * uResolution.y / uResolution.x, uv.y * 2.0, 0.0, 1.0);
    }
`;

const GALAXY_FRAGMENT = /* glsl */ `
    uniform float uStarGlow;
    uniform float uFlareGain;
    uniform float uIntensity;

    varying vec2 vLocal;
    varying float vAmp;
    varying float vFlare;
    varying float vPixel;

    #define MAT45 mat2(0.7071, -0.7071, 0.7071, 0.7071)

    /*
     * The original's flare cross, |x * y| < 0.001: a ray whose half-width at
     * a distance along it is 0.001 / along. Thinner than a pixel, it is
     * widened to one and dimmed by the same factor, so it keeps its weight
     * as it slides across pixels instead of breaking into dots.
     */
    float rays(vec2 uv) {
      vec2 a = abs(uv);
      float along = max(a.x, a.y);
      float across = min(a.x, a.y);
      float width = 0.001 / max(along, 0.0001);
      float drawn = max(width, vPixel);
      return smoothstep(0.0, 1.0, 1.0 - across / drawn) * (width / drawn);
    }

    void main() {
      float d = length(vLocal);

      // uStarGlow / d peaks without limit at the centre, so a sampled star
      // was as bright as the nearest pixel centre happened to be. Softened
      // to half a pixel, its peak no longer depends on where it lands.
      float m = uStarGlow / sqrt(d * d + 0.25 * vPixel * vPixel);
      m += rays(vLocal) * vFlare * uFlareGain;
      m += rays(MAT45 * vLocal) * 0.3 * vFlare * uFlareGain;
      m *= 1.0 - smoothstep(0.2, 1.0, d);

      // The original's transparent mode over black, where faint light falls
      // away. It applied that to the sum of every star at a pixel, so the
      // overlapping tails of bright stars kept a soft halo; applied to one
      // star at a time, a slightly gentler knee keeps the same halo.
      float c = m * vAmp;
      c *= min(smoothstep(0.0, 0.22, c * 1.7320508), 1.0);

      gl_FragColor = vec4(vec3(c * uIntensity), 1.0);
    }
`;

/** Every cell any layer can show on screen, at any point of its flight. */
function createGalaxyGeometry(): InstancedBufferGeometry {
    // The farthest a star can sit from the centre: the half-diagonal of the
    // widest viewport (in units of its height) at the far scale, plus its
    // wander and its quad.
    const halfDiagonal = 0.5 * Math.hypot(GALAXY_MAX_ASPECT, 1);
    const reach = halfDiagonal * GALAXY_FAR_SCALE + 2;

    const stars: number[] = [];
    for (let k = 0; k < GALAXY_LAYERS; k++) {
        const offset = (k / GALAXY_LAYERS) * 453.32;
        const low = Math.floor(offset - reach);
        const high = Math.ceil(offset + reach);
        for (let y = low; y <= high; y++) {
            for (let x = low; x <= high; x++) {
                if (Math.hypot(x + 0.5 - offset, y + 0.5 - offset) <= reach) {
                    stars.push(x, y, k);
                }
            }
        }
    }

    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
        "position",
        new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute("aStar", new InstancedBufferAttribute(new Float32Array(stars), 3));
    geometry.instanceCount = stars.length / 3;
    return geometry;
}

export const GALAXY_SCENE: WebglSceneDefinition = {
    id: "galaxy",
    vertex: GALAXY_VERTEX,
    fragment: GALAXY_FRAGMENT,
    createGeometry: createGalaxyGeometry,

    pixelRatio(tier) {
        return (GALAXY_QUALITY[tier] ?? GALAXY_QUALITY.at(-1)!)[0];
    },

    createUniforms() {
        return {
            uTime: { value: 0 },
            uResolution: { value: new Vector2(1, 1) },
            // Declared for the shared writes; the stars keep their own colour
            // and are drawn over the cleared base colour.
            uTopColor: { value: new Vector3(0.32, 0.15, 1) },
            uBottomColor: { value: new Vector3(1, 0.62, 0.99) },
            uBaseColor: { value: new Vector3(0.04, 0.04, 0.055) },
            uIntensity: { value: 1 },
            uGloss: { value: 0 },
            uDepth: { value: 0 },
            uRotationAngle: { value: 0 },
            // The original's defaults: glowIntensity 0.3, starSize 1,
            // flareIntensity 1, twinkle 0.3, speed 1.
            uSpeed: { value: 1 },
            uStarGlow: { value: 0.05 * 0.3 },
            uFlareGain: { value: 0.3 },
            uTwinkleIntensity: { value: 0.3 },
            uMinAmp: { value: GALAXY_QUALITY[0]![1] },
        };
    },

    applyQuality(uniforms, tier) {
        uniforms.uMinAmp!.value = (GALAXY_QUALITY[tier] ?? GALAXY_QUALITY.at(-1)!)[1];
    },

    updateUniforms(uniforms, state) {
        const t = state.clock;
        // Wrapped where that is exact, to keep float precision over a long
        // session: the shader reads time through periods of 1, 10 and 30,
        // and depth only through fract(). Gloss is divided by a different
        // number per star, so no wrap is exact for it; it grows slowly.
        uniforms.uTime!.value = (t * GALAXY_TWINKLE) % 30;
        uniforms.uDepth!.value = (t * GALAXY_FLIGHT) % 1;
        uniforms.uGloss!.value = t * GALAXY_FLIGHT;
        uniforms.uRotationAngle!.value = wrapAngle(t * GALAXY_TURN);
        uniforms.uIntensity!.value = state.exposure;
    },
};

export const WEBGL_SCENES: Record<WebglSceneId, WebglSceneDefinition> = {
    smoke: SMOKE_SCENE,
    neural: NEURAL_SCENE,
    orb: ORB_SCENE,
    galaxy: GALAXY_SCENE,
};
