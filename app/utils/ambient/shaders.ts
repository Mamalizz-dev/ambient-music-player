import type { IUniform } from "three";
import { Vector2, Vector3 } from "three";

/**
 * The WebGL scenes.
 *
 * Each one is just a fragment shader plus the rules for feeding it. They all
 * run inside the same renderer, the same quality ladder and the same spring
 * integrators, so a scene never brings its own render loop, its own
 * devicePixelRatio buffer or its own event listeners.
 */

export type WebglSceneId = "smoke" | "neural";

/** Spring outputs the music layer produces, read once per frame. */
export interface SceneFrameState {
    time: number;
    intensity: number;
    turbulence: number;
    width: number;
    beat: number;
    energy: number;
}

export interface WebglSceneDefinition {
    id: WebglSceneId;
    fragment: string;
    createUniforms(options: { pillarRotation: number }): Record<string, IUniform>;
    /** Quality rung, 0 = richest. */
    applyQuality(uniforms: Record<string, IUniform>, tier: number): void;
    updateUniforms(uniforms: Record<string, IUniform>, state: SceneFrameState): void;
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
        uniforms.uTime!.value = state.time * 2.2;
        uniforms.uTurbulence!.value = state.turbulence;
        uniforms.uBeat!.value = state.beat;
        // The neural field only lights where its accumulation clears a hard
        // threshold, so a given brightness number produces far less light
        // here than in the smoke. This scales it back onto the same footing.
        uniforms.uIntensity!.value = state.intensity * 6.0;
    },
};

export const WEBGL_SCENES: Record<WebglSceneId, WebglSceneDefinition> = {
    smoke: SMOKE_SCENE,
    neural: NEURAL_SCENE,
};
