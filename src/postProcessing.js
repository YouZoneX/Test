import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Deterministic golden-angle hemisphere kernel distributed from minFrac..1.0.
 * Keeping z >= minZ prevents flat road/cliff faces from self-occluding.
 */
/**
 * Real runtime WebGL2/WebGL1 capability & framebuffer-completeness probe.
 * Fixes silent black screens on mobile GPUs that expose WebGL2 without
 * EXT_color_buffer_float / HalfFloat FBO rendering or DepthTexture support.
 */
export function probeRenderTargetSupport(renderer) {
  const gl = renderer.getContext();
  const isWebGL2 = Boolean(renderer.capabilities.isWebGL2);

  let halfFloatRT = false;
  let depthTexType = null;

  const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const prevRbo = gl.getParameter(gl.RENDERBUFFER_BINDING);

  const testFbo = gl.createFramebuffer();

  // 1. Test HalfFloat color-renderable + linearly filterable FBO
  const hasColorFloatExt = Boolean(
    gl.getExtension('EXT_color_buffer_float') ||
    gl.getExtension('EXT_color_buffer_half_float')
  );
  const hasHalfLinear = isWebGL2 || Boolean(gl.getExtension('OES_texture_half_float_linear'));
  const hasHalfTex = isWebGL2 || Boolean(gl.getExtension('OES_texture_half_float'));

  if (testFbo && hasColorFloatExt && hasHalfTex && hasHalfLinear) {
    const tex = gl.createTexture();
    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      if (isWebGL2) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
      } else {
        const hfExt = gl.getExtension('OES_texture_half_float');
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, hfExt.HALF_FLOAT_OES, null);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, testFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      halfFloatRT = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    } catch {
      halfFloatRT = false;
    } finally {
      if (tex) gl.deleteTexture(tex);
    }
  }

  // 2. Test DepthTexture FBO completeness (24-bit UNSIGNED_INT, then 16-bit UNSIGNED_SHORT fallback)
  const hasDepthTex = isWebGL2 || Boolean(gl.getExtension('WEBGL_depth_texture'));
  if (testFbo && hasDepthTex) {
    const candidates = isWebGL2
      ? [
          { internalFormat: gl.DEPTH_COMPONENT24, type: gl.UNSIGNED_INT, threeType: THREE.UnsignedIntType },
          { internalFormat: gl.DEPTH_COMPONENT16, type: gl.UNSIGNED_SHORT, threeType: THREE.UnsignedShortType },
        ]
      : [
          { internalFormat: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, threeType: THREE.UnsignedIntType },
          { internalFormat: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT, threeType: THREE.UnsignedShortType },
        ];

    const cTex = gl.createTexture();
    const dTex = gl.createTexture();
    try {
      gl.bindTexture(gl.TEXTURE_2D, cTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, testFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cTex, 0);

      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        gl.bindTexture(gl.TEXTURE_2D, dTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, cand.internalFormat, 4, 4, 0, gl.DEPTH_COMPONENT, cand.type, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, dTex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          depthTexType = cand.threeType;
          break;
        }
      }
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    } catch {
      depthTexType = null;
    } finally {
      if (dTex) gl.deleteTexture(dTex);
      if (cTex) gl.deleteTexture(cTex);
    }
  }

  if (testFbo) gl.deleteFramebuffer(testFbo);
  gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
  gl.bindTexture(gl.TEXTURE_2D, prevTex);
  gl.bindRenderbuffer(gl.RENDERBUFFER, prevRbo);
  while (gl.getError() !== gl.NO_ERROR) {}

  return {
    isWebGL2,
    halfFloatRT,
    depthTexRT: depthTexType !== null,
    depthTexType,
  };
}

function buildHemisphereKernel(count, minFrac, minZ, power) {
  const kernel = [];
  const goldenAngle = Math.PI * (3.0 - Math.sqrt(5.0));

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const z = minZ + (0.94 - minZ) * ((i * 0.61803398875) % 1.0);
    const rXY = Math.sqrt(Math.max(0.0, 1.0 - z * z));
    const theta = i * goldenAngle * 2.0 + 0.35;
    const radius = minFrac + (1.0 - minFrac) * Math.pow(t, power);
    kernel.push(
      new THREE.Vector3(
        rXY * Math.cos(theta) * radius,
        rXY * Math.sin(theta) * radius,
        z * radius
      )
    );
  }
  return kernel;
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Custom Dual-Radius SSAO Shader (GLSL ES 1.00 compatible for WebGL2 desktop + mobile)
// .r = close contact detail (~0.55 m radius: tyre contact patches, rocks, barriers, poles)
// .g = wide soft shade (~3.0 m radius: underside of truck chassis, gullies, dhaba overhang)
const SSAO_FRAG = /* glsl */ `
  uniform sampler2D tNormal;
  uniform sampler2D tDepth;
  uniform mat4 uProjection;
  uniform mat4 uInvProjection;
  uniform vec3 uCloseKernel[16];
  uniform vec3 uWideKernel[16];
  uniform float uCloseRadius;
  uniform float uWideRadius;
  uniform float uNear;
  uniform float uFadeEnd;

  varying vec2 vUv;

  vec3 getViewPos(vec2 uv, float rawDepth) {
    vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 view = uInvProjection * clip;
    return view.xyz / (abs(view.w) > 0.00001 ? view.w : 1.0);
  }

  // Interleaved Gradient Noise (per-pixel kernel rotation -> zero repeating tile pattern)
  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  // Evaluates one rotated hemisphere sample; returns vec2(occlusion, validWeight)
  vec2 evalSample(vec3 centerPos, vec3 origin, mat3 tbn, vec3 kernelVec, float radius, float zBias) {
    vec3 samplePos = origin + (tbn * kernelVec) * radius;
    if (samplePos.z >= -uNear) return vec2(0.0);

    vec4 offsetClip = uProjection * vec4(samplePos, 1.0);
    if (offsetClip.w <= 0.0) return vec2(0.0);
    vec2 sampleUV = (offsetClip.xy / offsetClip.w) * 0.5 + 0.5;
    if (sampleUV.x < 0.0 || sampleUV.x > 1.0 || sampleUV.y < 0.0 || sampleUV.y > 1.0) return vec2(0.0);

    float hitDepth = texture2D(tDepth, sampleUV).r;
    if (hitDepth >= 0.99995) return vec2(0.0, 1.0); // sky cannot occlude

    vec3 hitPos = getViewPos(sampleUV, hitDepth);
    float distDiff = length(hitPos - centerPos);
    // Reject distant background/foreground silhouettes across depth jumps
    float rangeCheck = 1.0 - smoothstep(radius * 0.65, radius * 1.45, distDiff);

    // Camera looks down -Z, so larger (less negative) z is closer to the camera
    float occ = (hitPos.z >= samplePos.z + zBias) ? rangeCheck : 0.0;
    return vec2(occ, 1.0);
  }

  void main() {
    float rawDepth = texture2D(tDepth, vUv).r;
    // Skip sky pixels immediately
    if (rawDepth >= 0.99995) {
      gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      return;
    }

    vec3 centerPos = getViewPos(vUv, rawDepth);
    float viewDist = length(centerPos);
    if (viewDist >= uFadeEnd) {
      gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      return;
    }

    vec3 nRaw = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
    float nRawLen = length(nRaw);
    vec3 normal = nRawLen > 0.0001 ? (nRaw / nRawLen) : vec3(0.0, 0.0, 1.0);
    float angle = ign(gl_FragCoord.xy) * 6.2831853;
    vec3 rvec = vec3(cos(angle), sin(angle), 0.0);

    vec3 tangent = rvec - normal * dot(rvec, normal);
    float tLen = length(tangent);
    tangent = (tLen > 0.0001)
      ? (tangent / tLen)
      : normalize(abs(normal.z) < 0.9 ? cross(normal, vec3(0.0, 0.0, 1.0)) : cross(normal, vec3(1.0, 0.0, 0.0)));
    vec3 bitangent = cross(normal, tangent);
    mat3 tbn = mat3(tangent, bitangent, normal);

    float normalBias = 0.024 + viewDist * 0.0014;
    vec3 origin = centerPos + normal * normalBias;

    // Close band (~0.55 m): tyres, rocks, barriers, dhaba legs & cracks
    float closeAO = 1.0;
    if (viewDist < min(uFadeEnd, 62.0)) {
      float cBias = max(0.02, uCloseRadius * 0.026 + viewDist * 0.001);
      vec2 cAcc = vec2(0.0);
      for (int i = 0; i < 16; i++) {
        cAcc += evalSample(centerPos, origin, tbn, uCloseKernel[i], uCloseRadius, cBias);
      }
      closeAO = 1.0 - (cAcc.x / max(cAcc.y, 1.0));
    }

    // Wide band (~3.0 m): broad soft shade underneath the truck & cliff gullies
    float wBias = max(0.03, uWideRadius * 0.026 + viewDist * 0.001);
    vec2 wAcc = vec2(0.0);
    for (int i = 0; i < 16; i++) {
      wAcc += evalSample(centerPos, origin, tbn, uWideKernel[i], uWideRadius, wBias);
    }
    float wideAO = 1.0 - (wAcc.x / max(wAcc.y, 1.0));

    // Gentle contrast curve so contact patches and under-truck shade read smoothly
    closeAO = clamp(pow(clamp(closeAO, 0.0001, 1.0), 1.45), 0.0, 1.0);
    wideAO = clamp(pow(clamp(wideAO, 0.0001, 1.0), 1.35), 0.0, 1.0);

    gl_FragColor = vec4(closeAO, wideAO, 1.0, 1.0);
  }
`;

// Separable depth+normal-aware bilateral blur removes all rotation grain while preserving edges.
// Close AO (.r) uses a tighter step; wide AO (.g) uses a wider smooth step.
const BILATERAL_BLUR_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform sampler2D tNormal;
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform vec2 uTexelSize;
  uniform vec2 uDirection;

  varying vec2 vUv;

  float getViewZ(vec2 uv, float rawDepth) {
    vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 view = uInvProjection * clip;
    return view.z / (abs(view.w) > 0.00001 ? view.w : 1.0);
  }

  void main() {
    float cDepth = texture2D(tDepth, vUv).r;
    if (cDepth >= 0.99995) {
      gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      return;
    }

    float cViewZ = getViewZ(vUv, cDepth);
    float viewDist = abs(cViewZ);
    vec3 cNRaw = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
    vec3 cNormal = length(cNRaw) > 0.0001 ? normalize(cNRaw) : vec3(0.0, 0.0, 1.0);

    float closeDepthSigma = 0.09 + viewDist * 0.018;
    float wideDepthSigma = 0.24 + viewDist * 0.045;
    float closeInv2Var = 1.0 / (2.0 * 2.2 * 2.2);
    float wideInv2Var = 1.0 / (2.0 * 3.0 * 3.0);

    vec2 cVal = texture2D(tInput, vUv).rg;
    float sumClose = cVal.r;
    float wtClose = 1.0;
    float sumWide = cVal.g;
    float wtWide = 1.0;

    vec2 dirStep = uDirection * uTexelSize;

    for (int i = 1; i <= 5; i++) {
      float fi = float(i);
      float gClose = exp(-(fi * fi) * closeInv2Var);
      float gWide = exp(-(fi * fi) * wideInv2Var);

      for (int s = -1; s <= 1; s += 2) {
        float fs = float(s);

        // Close AO tap (step 1.0 texel — keeps tyre contact edges sharp)
        vec2 uvC = clamp(vUv + dirStep * (fi * fs), 0.0, 1.0);
        float dC = texture2D(tDepth, uvC).r;
        if (dC < 0.99995) {
          float vzC = getViewZ(uvC, dC);
          vec3 nCRaw = texture2D(tNormal, uvC).xyz * 2.0 - 1.0;
          vec3 nC = length(nCRaw) > 0.0001 ? normalize(nCRaw) : cNormal;
          float dzC = abs(vzC - cViewZ) / closeDepthSigma;
          float depthW = exp(-dzC * dzC);
          float dnc = max(dot(nC, cNormal), 0.0);
          float normW = dnc * dnc * dnc * dnc;
          float w = gClose * depthW * normW;
          sumClose += texture2D(tInput, uvC).r * w;
          wtClose += w;
        }

        // Wide AO tap (step 2.0 texels — silky smooth under-truck shading)
        vec2 uvW = clamp(vUv + dirStep * (fi * 2.0 * fs), 0.0, 1.0);
        float dW = texture2D(tDepth, uvW).r;
        if (dW < 0.99995) {
          float vzW = getViewZ(uvW, dW);
          vec3 nWRaw = texture2D(tNormal, uvW).xyz * 2.0 - 1.0;
          vec3 nW = length(nWRaw) > 0.0001 ? normalize(nWRaw) : cNormal;
          float dzW = abs(vzW - cViewZ) / wideDepthSigma;
          float depthW = exp(-dzW * dzW);
          float normW = pow(max(dot(nW, cNormal), 0.0001), 2.5);
          float w = gWide * depthW * normW;
          sumWide += texture2D(tInput, uvW).g * w;
          wtWide += w;
        }
      }
    }

    gl_FragColor = vec4(sumClose / max(wtClose, 0.0001), sumWide / max(wtWide, 0.0001), 1.0, 1.0);
  }
`;

// Composite pass multiplies dual-radius AO onto scene diffuse/ambient shading while leaving
// sky (depth = 1.0), tagged lamp meshes (alpha = 0.0), and bright HDR glints completely untouched.
const SSAO_COMPOSITE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tAO: { value: null },
    tDepth: { value: null },
    uInvProjection: { value: new THREE.Matrix4() },
    uAOTexelSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
    uCloseStrength: { value: 0.58 },
    uWideStrength: { value: 0.52 },
    uMinAO: { value: 0.48 },
    uCloseFadeStart: { value: 26.0 },
    uCloseFadeEnd: { value: 58.0 },
    uWideFadeStart: { value: 42.0 },
    uWideFadeEnd: { value: 115.0 },
    uDebug: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tAO;
    uniform sampler2D tDepth;
    uniform mat4 uInvProjection;
    uniform vec2 uAOTexelSize;
    uniform float uCloseStrength;
    uniform float uWideStrength;
    uniform float uMinAO;
    uniform float uCloseFadeStart;
    uniform float uCloseFadeEnd;
    uniform float uWideFadeStart;
    uniform float uWideFadeEnd;
    uniform float uDebug;

    varying vec2 vUv;

    float getViewZ(vec2 uv, float rawDepth) {
      vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 view = uInvProjection * clip;
      return view.z / (abs(view.w) > 0.00001 ? view.w : 1.0);
    }

    // 4-tap depth-aware bilateral upsample keeps tyre & truck silhouettes crisp against the sky
    vec2 sampleAOJoint(vec2 uv, float cViewZ, float viewDist) {
      vec2 texPos = uv / uAOTexelSize - 0.5;
      vec2 f = fract(texPos);
      vec2 baseUv = (floor(texPos) + 0.5) * uAOTexelSize;

      float sigma = 0.14 + viewDist * 0.025;
      vec2 sum = vec2(0.0);
      float wSum = 0.0;

      for (int y = 0; y <= 1; y++) {
        for (int x = 0; x <= 1; x++) {
          vec2 tapUv = clamp(baseUv + vec2(float(x), float(y)) * uAOTexelSize, 0.0, 1.0);
          float bil = (x == 0 ? (1.0 - f.x) : f.x) * (y == 0 ? (1.0 - f.y) : f.y);
          float sDepth = texture2D(tDepth, tapUv).r;
          if (sDepth >= 0.99995) continue;
          float sViewZ = getViewZ(tapUv, sDepth);
          float dz = abs(sViewZ - cViewZ) / sigma;
          float w = bil * exp(-dz * dz);
          sum += texture2D(tAO, tapUv).rg * w;
          wSum += w;
        }
      }

      if (wSum > 0.0001) {
        return sum / wSum;
      }
      return texture2D(tAO, uv).rg;
    }

    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      float rawDepth = texture2D(tDepth, vUv).r;

      // Sky is never darkened
      if (rawDepth >= 0.99995) {
        gl_FragColor = vec4(uDebug > 0.5 ? vec3(1.0) : color.rgb, 1.0);
        return;
      }

      float cViewZ = getViewZ(vUv, rawDepth);
      float viewDist = abs(cViewZ);

      float closeFade = 1.0 - smoothstep(uCloseFadeStart, uCloseFadeEnd, viewDist);
      float wideFade = 1.0 - smoothstep(uWideFadeStart, uWideFadeEnd, viewDist);

      vec2 aoPair = sampleAOJoint(vUv, cViewZ, viewDist);
      float aoClose = mix(1.0, aoPair.r, uCloseStrength * closeFade);
      float aoWide = mix(1.0, aoPair.g, uWideStrength * wideFade);
      float combinedAO = clamp(aoClose * aoWide, uMinAO, 1.0);

      // Protect tagged emissive lamps (alpha = 0.0) and blazing HDR highlights/headlights
      float lampMask = 1.0 - clamp(color.a, 0.0, 1.0);
      float maxChannel = max(color.r, max(color.g, color.b));
      float hdrGuard = smoothstep(0.95, 1.65, maxChannel);
      float finalAO = mix(combinedAO, 1.0, max(lampMask, hdrGuard));
      if (!(finalAO >= 0.0 && finalAO <= 1.0)) finalAO = 1.0;

      if (uDebug > 0.5) {
        gl_FragColor = vec4(vec3(finalAO), 1.0);
        return;
      }

      // Output alpha = 1.0 so downstream volumetric, bloom & output passes see opaque HDR pixels
      gl_FragColor = vec4(color.rgb * finalAO, 1.0);
    }
  `,
};

// Half-resolution Volumetric Headlight Raymarching Shader (GLSL ES 1.00 compatible)
// Intersects each camera ray analytically with both finite headlight cones and runs
// 32 jittered steps clamped to the solid depth buffer so beams stop cleanly at solid objects.
const VOLUMETRIC_FOG_FRAG = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform mat4 uCameraMatrixWorld;
  uniform vec3 uCamPos;
  uniform float uNear;
  uniform float uTime;

  uniform vec3 uHeadlightPos[2];
  uniform vec3 uHeadlightDir[2];
  uniform float uHeadlightOn[2];
  uniform float uBeamRange;
  uniform float uCosOuter;
  uniform float uCosInner;
  uniform float uBeamIntensity;
  uniform vec3 uBeamColor;
  uniform float uHeightFalloff;

  varying vec2 vUv;

  float getRoadBaseY(float z) {
    float s = -z;
    return sin(s * 0.0038) * 9.0 + cos(s * 0.0090 + 0.5) * 3.0;
  }

  // Interleaved Gradient Noise for banding-free per-pixel raymarch offset
  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  float hgPhase(float cosT, float g) {
    float g2 = g * g;
    float denom = max(0.05, 1.0 + g2 - 2.0 * g * cosT);
    return (1.0 - g2) / (denom * sqrt(denom));
  }

  // Exact analytic intersection of ray O + t*V (||V|| = 1) with convex finite forward cone
  // Returns vec2(tEnter, tExit) clamped to [tLo, tHi]; empty if result.x >= result.y.
  vec2 intersectRayCone(vec3 O, vec3 V, vec3 A, vec3 D, float cosTheta, float coneLen, float tLo, float tHi) {
    vec3 W = O - A;
    float dv = dot(V, D);
    float dw = dot(W, D);
    float c2 = cosTheta * cosTheta;

    // Slab constraint: 0 <= h(t) <= coneLen
    float s0 = tLo;
    float s1 = tHi;
    if (abs(dv) > 0.00001) {
      float ta = -dw / dv;
      float tb = (coneLen - dw) / dv;
      if (ta > tb) {
        float tmp = ta;
        ta = tb;
        tb = tmp;
      }
      s0 = max(s0, ta);
      s1 = min(s1, tb);
    } else if (dw < 0.0 || dw > coneLen) {
      return vec2(1.0, 0.0);
    }

    if (s0 >= s1) return vec2(1.0, 0.0);

    // Quadratic Q(t) = a*t^2 + b*t + q >= 0 inside [s0, s1]
    float a = dv * dv - c2;
    float b = 2.0 * (dv * dw - c2 * dot(V, W));
    float q = dw * dw - c2 * dot(W, W);

    if (abs(a) < 0.00001) {
      if (abs(b) < 0.00001) {
        return q >= 0.0 ? vec2(s0, s1) : vec2(1.0, 0.0);
      }
      float r = -q / b;
      if (b > 0.0) s0 = max(s0, r);
      else s1 = min(s1, r);
      return s0 < s1 ? vec2(s0, s1) : vec2(1.0, 0.0);
    }

    float disc = b * b - 4.0 * a * q;
    if (disc < 0.0) {
      return a > 0.0 ? vec2(s0, s1) : vec2(1.0, 0.0);
    }

    float sd = sqrt(disc);
    float r1 = (-b - sd) / (2.0 * a);
    float r2 = (-b + sd) / (2.0 * a);
    if (r1 > r2) {
      float tmp = r1;
      r1 = r2;
      r2 = tmp;
    }

    if (a < 0.0) {
      float out0 = max(s0, r1);
      float out1 = min(s1, r2);
      return out0 < out1 ? vec2(out0, out1) : vec2(1.0, 0.0);
    }

    // Parabola opens up; clipped forward cone is convex so at most one sub-interval qualifies
    float leftEnd = min(s1, r1);
    if (leftEnd - s0 > 0.0001) return vec2(s0, leftEnd);
    float rightStart = max(s0, r2);
    if (s1 - rightStart > 0.0001) return vec2(rightStart, s1);
    return vec2(1.0, 0.0);
  }

  float marchCone(vec3 O, vec3 V, float tScene, vec3 apex, vec3 axis, float jitter) {
    vec2 span = intersectRayCone(O, V, apex, axis, uCosOuter, uBeamRange, uNear, min(tScene, 140.0));
    if (span.x >= span.y) return 0.0;

    float dt = (span.y - span.x) / 32.0;
    float cosScatter = dot(-V, axis);
    // Balanced dual-lobe scattering so beams read clearly from Chase, Front & Low Wheel views
    float phase = 0.50 * hgPhase(cosScatter, 0.42) + 0.50 * hgPhase(cosScatter, -0.28);

    float accum = 0.0;
    for (int i = 0; i < 32; i++) {
      float t = span.x + (float(i) + jitter) * dt;
      vec3 P = O + V * t;
      vec3 toP = P - apex;
      float axial = dot(toP, axis);
      float d = length(toP);
      if (d < 0.05) continue;

      float spotCos = axial / d;
      float coneFall = smoothstep(uCosOuter, uCosInner, spotCos);
      coneFall *= coneFall;

      float nearFade = smoothstep(0.0, 0.90, axial);
      float endFade = 1.0 - smoothstep(uBeamRange * 0.42, uBeamRange, axial);
      float atten = 1.0 / (1.8 + 0.14 * d + 0.007 * d * d);

      // Height-weighted mist density (thicker right above the wet road!)
      float hAboveRoad = max(0.0, P.y - getRoadBaseY(P.z));
      float heightDens = 0.45 + 0.95 * exp(-hAboveRoad * (uHeightFalloff * 1.9));

      // Subtle animated rain-mist drift so headlight shafts feel alive in the storm
      vec3 wp = P + vec3(uTime * 1.6, uTime * 0.55, -uTime * 0.75);
      float mistWave = 0.86 + 0.14 * sin(wp.x * 0.65 + wp.z * 0.42) * cos(wp.y * 0.95 - wp.z * 0.31);

      // Gentle camera-to-sample transmittance fade
      float trans = exp(-t * 0.011);

      accum += coneFall * nearFade * endFade * atten * heightDens * mistWave * trans * dt;
    }

    return accum * phase * uBeamIntensity;
  }

  void main() {
    float rawDepth = texture2D(tDepth, vUv).r;
    vec4 clip = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 view = uInvProjection * clip;
    vec3 viewPos = view.xyz / (abs(view.w) > 0.00001 ? view.w : 1.0);
    vec3 worldPos = (uCameraMatrixWorld * vec4(viewPos, 1.0)).xyz;

    vec3 rayVec = worldPos - uCamPos;
    float rayLen = length(rayVec);
    vec3 rayDir = rayLen > 0.0001 ? (rayVec / rayLen) : vec3(0.0, 0.0, -1.0);
    float sceneDist = (rawDepth >= 0.99995) ? 140.0 : length(viewPos);

    float jitter = ign(gl_FragCoord.xy);
    float beam = 0.0;

    if (uHeadlightOn[0] > 0.5) {
      beam += marchCone(uCamPos, rayDir, sceneDist, uHeadlightPos[0], normalize(uHeadlightDir[0]), jitter);
    }
    if (uHeadlightOn[1] > 0.5) {
      beam += marchCone(uCamPos, rayDir, sceneDist, uHeadlightPos[1], normalize(uHeadlightDir[1]), jitter);
    }

    if (!(beam >= 0.0 && beam < 64.0)) beam = 0.0;
    vec3 color = uBeamColor * min(beam, 2.2);
    gl_FragColor = vec4(color, 1.0);
  }
`;

// Separable depth-aware Gaussian blur at half-res hides step jitter without bleeding across solid silhouettes
const VOLUMETRIC_BLUR_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform vec2 uTexelSize;
  uniform vec2 uDirection;

  varying vec2 vUv;

  float getViewZ(vec2 uv, float rawDepth) {
    vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 view = uInvProjection * clip;
    return view.z / (abs(view.w) > 0.00001 ? view.w : 1.0);
  }

  void main() {
    float cDepth = texture2D(tDepth, vUv).r;
    float cIsSkyF = cDepth >= 0.99995 ? 1.0 : 0.0;
    float cViewZ = cIsSkyF > 0.5 ? -1400.0 : getViewZ(vUv, cDepth);
    float depthSigma = 0.55 + abs(cViewZ) * 0.045;
    float inv2Var = 1.0 / (2.0 * 2.2 * 2.2);

    vec3 sum = texture2D(tInput, vUv).rgb;
    float wSum = 1.0;
    vec2 stepUv = uDirection * uTexelSize * 1.35;

    for (int i = 1; i <= 4; i++) {
      float fi = float(i);
      float g = exp(-(fi * fi) * inv2Var);
      for (int s = -1; s <= 1; s += 2) {
        vec2 tapUv = clamp(vUv + stepUv * (fi * float(s)), 0.0, 1.0);
        float sDepth = texture2D(tDepth, tapUv).r;
        float dw = 1.0;
        float sIsSkyF = sDepth >= 0.99995 ? 1.0 : 0.0;
        if (cIsSkyF < 0.5 && sIsSkyF < 0.5) {
          float sViewZ = getViewZ(tapUv, sDepth);
          float dz = abs(sViewZ - cViewZ) / depthSigma;
          dw = exp(-dz * dz);
        } else if (abs(cIsSkyF - sIsSkyF) > 0.5) {
          dw = 0.15;
        }
        float w = g * dw;
        sum += texture2D(tInput, tapUv).rgb * w;
        wSum += w;
      }
    }

    gl_FragColor = vec4(sum / max(wSum, 0.0001), 1.0);
  }
`;

// Composite pass:
// 1. Applies soft analytic height fog (thicker near the road & valley and in the distance)
// 2. Depth-aware 4-tap upsamples the blurred half-res volumetric headlight beam buffer and adds it
const VOLUMETRIC_COMPOSITE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tVolumetric: { value: null },
    tDepth: { value: null },
    uInvProjection: { value: new THREE.Matrix4() },
    uCameraMatrixWorld: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() },
    uVolTexelSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
    uHeightFogEnabled: { value: 1.0 },
    uHeightFogColor: { value: new THREE.Color(0x1d2536) },
    uHeightFogDensity: { value: 0.0085 },
    uHeightFogFalloff: { value: 0.115 },
    uHeightFogStart: { value: 7.0 },
    uHeightFogMaxOpacity: { value: 0.68 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tVolumetric;
    uniform sampler2D tDepth;
    uniform mat4 uInvProjection;
    uniform mat4 uCameraMatrixWorld;
    uniform vec3 uCamPos;
    uniform vec2 uVolTexelSize;
    uniform float uHeightFogEnabled;
    uniform vec3 uHeightFogColor;
    uniform float uHeightFogDensity;
    uniform float uHeightFogFalloff;
    uniform float uHeightFogStart;
    uniform float uHeightFogMaxOpacity;

    varying vec2 vUv;

    float getRoadBaseY(float z) {
      float s = -z;
      return sin(s * 0.0038) * 9.0 + cos(s * 0.0090 + 0.5) * 3.0;
    }

    vec3 getViewPos(vec2 uv, float rawDepth) {
      vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 view = uInvProjection * clip;
      return view.xyz / (abs(view.w) > 0.00001 ? view.w : 1.0);
    }

    vec3 sampleVolJoint(vec2 uv, float cViewZ, bool cIsSky) {
      vec2 texPos = uv / uVolTexelSize - 0.5;
      vec2 f = fract(texPos);
      vec2 baseUv = (floor(texPos) + 0.5) * uVolTexelSize;
      float sigma = 0.45 + abs(cViewZ) * 0.04;

      vec3 sum = vec3(0.0);
      float wSum = 0.0;

      for (int y = 0; y <= 1; y++) {
        for (int x = 0; x <= 1; x++) {
          vec2 tapUv = clamp(baseUv + vec2(float(x), float(y)) * uVolTexelSize, 0.0, 1.0);
          float bil = (x == 0 ? (1.0 - f.x) : f.x) * (y == 0 ? (1.0 - f.y) : f.y);
          float sDepth = texture2D(tDepth, tapUv).r;
          float sIsSkyF = sDepth >= 0.99995 ? 1.0 : 0.0;
          float cIsSkyF = cIsSky ? 1.0 : 0.0;
          float dw = 1.0;
          if (cIsSkyF < 0.5 && sIsSkyF < 0.5) {
            float sViewZ = getViewPos(tapUv, sDepth).z;
            float dz = abs(sViewZ - cViewZ) / sigma;
            dw = exp(-dz * dz);
          } else if (abs(cIsSkyF - sIsSkyF) > 0.5) {
            dw = 0.1;
          }
          float w = bil * dw;
          sum += texture2D(tVolumetric, tapUv).rgb * w;
          wSum += w;
        }
      }

      if (wSum > 0.0001) return sum / wSum;
      return texture2D(tVolumetric, uv).rgb;
    }

    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      float rawDepth = texture2D(tDepth, vUv).r;
      bool isSky = rawDepth >= 0.99995;

      vec3 viewPos = getViewPos(vUv, rawDepth);
      float dist = length(viewPos);
      vec3 worldPos = (uCameraMatrixWorld * vec4(viewPos, 1.0)).xyz;
      vec3 rayDiff = worldPos - uCamPos;
      float rayDiffLen = length(rayDiff);
      vec3 rayDir = rayDiffLen > 0.0001 ? (rayDiff / rayDiffLen) : vec3(0.0, 0.0, -1.0);

      float heightFogAmt = 0.0;
      if (uHeightFogEnabled > 0.5) {
        float fogDist = isSky ? 280.0 : dist;
        vec3 endPos = isSky ? (uCamPos + rayDir * fogDist) : worldPos;

        float h0 = max(uCamPos.y - getRoadBaseY(uCamPos.z), -3.0);
        float h1 = max(endPos.y - getRoadBaseY(endPos.z), -3.0);

        // Exact analytic integral of exp(-k * h) along camera ray segment
        float dh = h1 - h0;
        float avgDens;
        if (abs(dh) < 0.05) {
          avgDens = exp(-uHeightFogFalloff * h0);
        } else {
          avgDens = (exp(-uHeightFogFalloff * h0) - exp(-uHeightFogFalloff * h1)) / (uHeightFogFalloff * dh);
        }

        float distRamp = max(0.0, fogDist - uHeightFogStart);
        float opticalDepth = distRamp * uHeightFogDensity * max(avgDens, 0.0);
        heightFogAmt = min(uHeightFogMaxOpacity, 1.0 - exp(-opticalDepth));

        // Leave upper stormy rain sky completely crisp while blending low horizon mist softly
        if (isSky) {
          heightFogAmt *= (1.0 - smoothstep(0.04, 0.24, rayDir.y));
        }
      }

      vec3 fogged = mix(color.rgb, uHeightFogColor, heightFogAmt);
      vec3 beam = sampleVolJoint(vUv, isSky ? -1400.0 : viewPos.z, isSky);

      // Slight haze attenuation on the far tails of the headlight beams
      if (!(beam.r >= 0.0 && beam.g >= 0.0 && beam.b >= 0.0 && beam.r < 64.0 && beam.g < 64.0 && beam.b < 64.0)) beam = vec3(0.0);
      vec3 finalRgb = fogged + beam * mix(1.0, 0.86, heightFogAmt);
      if (!(finalRgb.r >= 0.0 && finalRgb.g >= 0.0 && finalRgb.b >= 0.0)) finalRgb = color.rgb;
      gl_FragColor = vec4(finalRgb, 1.0);
    }
  `,
};

// Shared thin-lens Circle of Confusion (CoC) GLSL helpers (GLSL ES 1.00 compatible)
// Uses real thin-lens scaling: f^2 / (N * (focus - f)) * |d - focus| / d,
// gated cleanly outside the full truck bounding depth [uSharpNear, uSharpFar].
const DOF_COMMON_GLSL = /* glsl */ `
  uniform float uFocusDistance;
  uniform float uSharpNear;
  uniform float uSharpFar;
  uniform float uFocalLengthM;
  uniform float uAperture;
  uniform float uStrength;
  uniform float uNearScale;
  uniform float uMaxBlurPx;
  uniform float uScreenHeight;
  uniform float uFarPlane;

  float dofViewDist(vec2 uv, float rawDepth, mat4 invProj) {
    if (rawDepth >= 0.99995) return uFarPlane;
    vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 view = invProj * clip;
    return max(0.05, -(view.z / (abs(view.w) > 0.00001 ? view.w : 1.0)));
  }

  // Returns vec2(bgCocNorm [0..1], nearCocNorm [0..1])
  vec2 computeThinLensCoc(float d) {
    if (uStrength <= 0.001 || (d >= uSharpNear && d <= uSharpFar)) {
      return vec2(0.0);
    }

    bool isBg = d > uSharpFar;
    float dEff = isBg
      ? (d - uSharpFar + uFocusDistance)
      : max(0.05, uFocusDistance - (uSharpNear - d));

    float denom = max(0.15, uFocusDistance - uFocalLengthM);
    float cocSensorM =
      (uFocalLengthM * uFocalLengthM) / (max(0.5, uAperture) * denom) *
      abs(dEff - uFocusDistance) / max(dEff, 0.05);
    float cocPx = (cocSensorM / 0.024) * uScreenHeight * uStrength;

    // Soft smoothstep ramp outside the sharp truck bounds avoids abrupt blur seams on the road
    float edgeDist = isBg ? (d - uSharpFar) : (uSharpNear - d);
    float rampW = isBg ? max(0.8, 0.72 * uSharpFar) : max(0.8, 0.40 * uSharpNear);
    float t = clamp(edgeDist / rampW, 0.0, 1.0);
    cocPx *= t * t * (3.0 - 2.0 * t);

    if (isBg) {
      return vec2(clamp(cocPx / max(uMaxBlurPx, 0.5), 0.0, 1.0), 0.0);
    }
    return vec2(0.0, clamp((cocPx * uNearScale) / max(uMaxBlurPx, 0.5), 0.0, 0.65));
  }
`;

// Sub-pass 1a (half-res): Clean background prefilter color (strictly excludes sharp truck pixels in mixed 2x2 quads)
const DOF_PREFILTER_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform vec2 uFullTexelSize;

  varying vec2 vUv;
` + DOF_COMMON_GLSL + /* glsl */ `
  void main() {
    vec2 h = uFullTexelSize * 0.5;
    vec3 bgSum = vec3(0.0);
    float bgCocSum = 0.0;
    float bgCount = 0.0;
    vec3 allSum = vec3(0.0);

    for (int oy = 0; oy < 2; oy++) {
      for (int ox = 0; ox < 2; ox++) {
        vec2 off = vec2(ox == 0 ? -h.x : h.x, oy == 0 ? -h.y : h.y);
        vec2 tapUv = clamp(vUv + off, 0.0, 1.0);
        vec3 c = texture2D(tScene, tapUv).rgb;
        float d = dofViewDist(tapUv, texture2D(tDepth, tapUv).r, uInvProjection);
        float bgCoc = computeThinLensCoc(d).x;
        allSum += c;
        if (bgCoc > 0.015) {
          bgSum += c * bgCoc;
          bgCocSum += bgCoc;
          bgCount += 1.0;
        }
      }
    }

    if (bgCount > 0.5) {
      vec3 cleanBg = bgSum / max(bgCocSum, 0.0001);
      float avgCoc = bgCocSum / bgCount;
      gl_FragColor = vec4(cleanBg, avgCoc);
    } else {
      // Quad sits entirely on sharp foreground / truck — alpha = 0 flags non-background texel
      gl_FragColor = vec4(allSum * 0.25, 0.0);
    }
  }
`;

// Sub-pass 1b (half-res): Clean background view distance matching DOF_PREFILTER_FRAG
// Avoids MRT extension assumptions on older mobile GPUs while keeping exact silhouette depth
const DOF_BG_DEPTH_FRAG = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform vec2 uFullTexelSize;

  varying vec2 vUv;
` + DOF_COMMON_GLSL + /* glsl */ `
  void main() {
    vec2 h = uFullTexelSize * 0.5;
    float bgDistMax = 0.0;
    float bgCocSum = 0.0;
    float bgCount = 0.0;
    float allDistMax = 0.0;

    for (int oy = 0; oy < 2; oy++) {
      for (int ox = 0; ox < 2; ox++) {
        vec2 off = vec2(ox == 0 ? -h.x : h.x, oy == 0 ? -h.y : h.y);
        vec2 tapUv = clamp(vUv + off, 0.0, 1.0);
        float d = dofViewDist(tapUv, texture2D(tDepth, tapUv).r, uInvProjection);
        float bgCoc = computeThinLensCoc(d).x;
        allDistMax = max(allDistMax, d);
        if (bgCoc > 0.015) {
          bgDistMax = max(bgDistMax, d);
          bgCocSum += bgCoc;
          bgCount += 1.0;
        }
      }
    }

    if (bgCount > 0.5) {
      gl_FragColor = vec4(bgDistMax, bgCocSum / bgCount, 1.0, 1.0);
    } else {
      gl_FragColor = vec4(allDistMax, 0.0, 0.0, 1.0);
    }
  }
`;

// Sub-pass 2 (half-res): 32-tap Vogel golden-angle spiral circular bokeh gather
// Strict occluder rejection prevents sharp truck colors from bleeding into background blur
// AND prevents blurry far sky/bulbs from leaking forward onto sharper midground surfaces.
const DOF_BOKEH_FRAG = /* glsl */ `
  uniform sampler2D tPrefilter;
  uniform sampler2D tBgDepth;
  uniform vec2 uHalfTexelSize;
  uniform float uMaxBlurPx;
  uniform float uResScale;

  varying vec2 vUv;

  float dofIgn(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    vec4 centerData = texture2D(tPrefilter, vUv);
    vec4 centerMeta = texture2D(tBgDepth, vUv);
    float cCoc = centerMeta.g;
    float cDist = centerMeta.r;

    if (cCoc <= 0.01) {
      gl_FragColor = vec4(centerData.rgb, 0.0);
      return;
    }

    float maxRadiusHalf = uMaxBlurPx * uResScale;
    float radiusHalf = max(0.5, cCoc * maxRadiusHalf);
    float goldenAngle = 2.39996323;
    float rot = dofIgn(gl_FragCoord.xy) * 6.2831853;
    float cr = cos(rot);
    float sr = sin(rot);
    mat2 rotMat = mat2(cr, -sr, sr, cr);

    // Subtle highlight bokeh bias so distant dhaba lights bloom as soft round orbs
    float cLum = dot(centerData.rgb, vec3(0.2126, 0.7152, 0.0722));
    float cWeight = 1.0 + min(cLum, 3.0) * 0.18;
    vec3 colorSum = centerData.rgb * cWeight;
    float weightSum = cWeight;

    float depthTol = 0.65 + cDist * 0.05;

    for (int i = 0; i < 32; i++) {
      float fi = float(i) + 0.5;
      float rNorm = sqrt(fi / 32.0);
      float theta = float(i) * goldenAngle;
      vec2 offsetDir = rotMat * vec2(cos(theta), sin(theta));
      vec2 tapUv = clamp(vUv + offsetDir * (rNorm * radiusHalf) * uHalfTexelSize, 0.001, 0.999);

      vec4 sData = texture2D(tPrefilter, tapUv);
      vec4 sMeta = texture2D(tBgDepth, tapUv);
      float sCoc = sMeta.g;
      float sDist = sMeta.r;

      // Reject sharp foreground / truck texels completely (zero dark halo around cab/tyres!)
      if (sCoc <= 0.015) continue;

      // Stop much blurrier far background from bleeding onto sharper nearer background layers
      float w = 1.0;
      if (sDist > cDist + depthTol && sCoc > cCoc) {
        w = clamp(cCoc / max(sCoc, 0.02), 0.0, 1.0);
      } else if (sDist < cDist - depthTol && sCoc < cCoc * 0.65) {
        w = clamp(sCoc / max(cCoc, 0.02), 0.0, 1.0);
      }

      // Soft aperture weighting for crisp circular disc silhouette
      float sLum = dot(sData.rgb, vec3(0.2126, 0.7152, 0.0722));
      w *= (1.0 + min(sLum, 3.0) * 0.22);

      colorSum += sData.rgb * w;
      weightSum += w;
    }

    gl_FragColor = vec4(colorSum / max(weightSum, 0.0001), cCoc);
  }
`;

// Sub-pass 3 (half-res): Fast 3x3 depth- & CoC-gated tent smoothing eliminates residual spiral stipple
const DOF_SMOOTH_FRAG = /* glsl */ `
  uniform sampler2D tBokeh;
  uniform sampler2D tBgDepth;
  uniform vec2 uHalfTexelSize;

  varying vec2 vUv;

  void main() {
    vec4 cData = texture2D(tBokeh, vUv);
    vec4 cMeta = texture2D(tBgDepth, vUv);
    float cCoc = cMeta.g;
    float cDist = cMeta.r;

    if (cCoc <= 0.01) {
      gl_FragColor = cData;
      return;
    }

    float depthSigma = 1.2 + cDist * 0.08;
    vec3 sum = vec3(0.0);
    float wSum = 0.0;

    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 tapUv = clamp(vUv + vec2(float(x), float(y)) * uHalfTexelSize, 0.001, 0.999);
        vec4 sMeta = texture2D(tBgDepth, tapUv);
        if (sMeta.g <= 0.015) continue;

        float tent = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
        float dz = abs(sMeta.r - cDist) / depthSigma;
        float dw = exp(-(dz * dz));
        float w = tent * dw * sMeta.g;

        sum += texture2D(tBokeh, tapUv).rgb * w;
        wSum += w;
      }
    }

    if (wSum > 0.0001) {
      gl_FragColor = vec4(sum / wSum, cCoc);
    } else {
      gl_FragColor = cData;
    }
  }
`;

// Sub-pass 4 (full-res): Edge-locked composite — hard early-out guarantees 100% sharp truck with zero bleed!
const DOF_COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tBokeh;
  uniform sampler2D tBgDepth;
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform vec2 uFullTexelSize;
  uniform vec2 uHalfTexelSize;

  varying vec2 vUv;
` + DOF_COMMON_GLSL + /* glsl */ `
  void main() {
    vec4 sharp = texture2D(tScene, vUv);
    float rawDepth = texture2D(tDepth, vUv).r;
    float cDist = dofViewDist(vUv, rawDepth, uInvProjection);
    vec2 cocPair = computeThinLensCoc(cDist);
    float bgCoc = cocPair.x;
    float nearCoc = cocPair.y;

    // HARD EDGE LOCK: every pixel on the sharp truck (and within its safety depth zone)
    // exits immediately with zero sampling from any blurred buffer -> 0% background bleed!
    if (bgCoc <= 0.004 && nearCoc <= 0.004) {
      gl_FragColor = vec4(sharp.rgb, 1.0);
      return;
    }

    if (bgCoc > 0.004) {
      // 4-tap depth- & bgCoc-aware joint upsample from half-res bokeh buffer
      vec2 texPos = vUv / uHalfTexelSize - 0.5;
      vec2 f = fract(texPos);
      vec2 baseUv = (floor(texPos) + 0.5) * uHalfTexelSize;
      float sigma = 1.4 + cDist * 0.09;

      vec3 bgSum = vec3(0.0);
      float wSum = 0.0;

      for (int y = 0; y <= 1; y++) {
        for (int x = 0; x <= 1; x++) {
          vec2 tapUv = clamp(baseUv + vec2(float(x), float(y)) * uHalfTexelSize, 0.001, 0.999);
          vec4 sMeta = texture2D(tBgDepth, tapUv);
          if (sMeta.g <= 0.015) continue;

          float bil = (x == 0 ? (1.0 - f.x) : f.x) * (y == 0 ? (1.0 - f.y) : f.y);
          float dz = abs(sMeta.r - cDist) / sigma;
          float dw = exp(-(dz * dz));
          float w = bil * dw * sMeta.g;

          bgSum += texture2D(tBokeh, tapUv).rgb * w;
          wSum += w;
        }
      }

      if (wSum > 0.0001) {
        vec3 blurredBg = bgSum / wSum;
        float blend = smoothstep(0.004, 0.14, bgCoc);
        gl_FragColor = vec4(mix(sharp.rgb, blurredBg, blend), 1.0);
      } else {
        gl_FragColor = vec4(sharp.rgb, 1.0);
      }
      return;
    }

    // Gentle scatter-free 8-tap gather for very close near-foreground (e.g. road right behind camera)
    // Rejects any sample farther than cDist so sharp truck/background never bleed onto near foreground
    float nearRad = max(0.5, nearCoc * uMaxBlurPx);
    vec3 nearSum = sharp.rgb;
    float nearW = 1.0;
    float goldenAngle = 2.39996323;
    for (int i = 0; i < 8; i++) {
      float r = sqrt((float(i) + 0.5) / 8.0);
      float a = float(i) * goldenAngle;
      vec2 tapUv = clamp(vUv + vec2(cos(a), sin(a)) * (r * nearRad) * uFullTexelSize, 0.001, 0.999);
      float sDist = dofViewDist(tapUv, texture2D(tDepth, tapUv).r, uInvProjection);
      if (sDist <= cDist + 0.25 && sDist < uSharpNear) {
        nearSum += texture2D(tScene, tapUv).rgb;
        nearW += 1.0;
      }
    }
    float nearBlend = smoothstep(0.004, 0.18, nearCoc);
    gl_FragColor = vec4(mix(sharp.rgb, nearSum / nearW, nearBlend), 1.0);
  }
`;

// Final Cinematic Colour Grade Shader (runs AFTER ACES Filmic OutputPass in display sRGB [0,1]).
// - Toe-protected gentle contrast curve + subtle black lift (never crushes dark truck chassis/tyres)
// - Cool blue shadow split-tone (additive non-crushing lift)
// - Warm golden highlight split-tone + subtle proximity warmth around Pahad Dhaba's lights
// - Saturation (~1.15) around Rec.709 luminance
// - Soft aspect-aware vignette (damped on deep shadows)
// - Very light animated 24 fps triangular film grain (midtone-weighted, precision-safe on mobile)
const COLOR_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uAspect: { value: 16.0 / 9.0 },
    uContrast: { value: 0.28 },
    uBlackLift: { value: 0.024 },
    uSaturation: { value: 1.15 },
    uShadowBlue: { value: 1.0 },
    uHighlightWarm: { value: 1.0 },
    uDhabaWarmth: { value: 0.55 },
    uDhabaUv: { value: new THREE.Vector2(0.5, 0.5) },
    uDhabaActive: { value: 0.0 },
    uVignette: { value: 0.22 },
    uGrain: { value: 0.020 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    uniform float uContrast;
    uniform float uBlackLift;
    uniform float uSaturation;
    uniform float uShadowBlue;
    uniform float uHighlightWarm;
    uniform float uDhabaWarmth;
    uniform vec2 uDhabaUv;
    uniform float uDhabaActive;
    uniform float uVignette;
    uniform float uGrain;

    varying vec2 vUv;

    // Precision-safe hash (Dave Hoskins hash12) avoids mobile GPU sin() striping
    float grainHash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec3 cIn = texture2D(tDiffuse, vUv).rgb;
      if (!(cIn.r >= 0.0 && cIn.g >= 0.0 && cIn.b >= 0.0)) cIn = vec3(0.0);
      vec3 c = clamp(cIn, 0.0, 1.0);

      // 1. Gentle toe-protected S-curve + soft black lift (keeps dark truck details clearly visible)
      vec3 sCurve = c * c * (3.0 - 2.0 * c);
      vec3 contrastMask = smoothstep(vec3(0.04), vec3(0.30), c);
      c = c + (sCurve - c) * (uContrast * contrastMask);
      vec3 invC = 1.0 - clamp(c, 0.0, 1.0);
      c = c + uBlackLift * (invC * invC * invC);

      // 2. Split toning: cool slate-blue shadows (strictly additive -> zero crushing)
      //    and warm golden highlights (stronger on warm lamps, headlights & Pahad Dhaba)
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      float shadowW = 1.0 - smoothstep(0.08, 0.56, lum);
      float hiW = smoothstep(0.38, 0.86, lum) * (1.0 - 0.35 * smoothstep(0.94, 1.0, lum));
      float warmHue = smoothstep(-0.04, 0.14, c.r - c.b);

      c += vec3(0.004, 0.010, 0.030) * (uShadowBlue * shadowW);
      c += vec3(0.048, 0.018, -0.026) * (uHighlightWarm * hiW * (0.55 + 0.45 * warmHue));

      // Localized subtle amber warmth on lit highlights around Pahad Dhaba when visible
      if (uDhabaActive > 0.001 && uDhabaWarmth > 0.001) {
        vec2 dv = vUv - uDhabaUv;
        dv.x *= clamp(uAspect, 0.5, 2.5);
        float dr = length(dv);
        float prox = 1.0 - smoothstep(0.06, 0.52, dr);
        float dhabaGate = smoothstep(0.18, 0.65, lum) * (0.45 + 0.55 * warmHue);
        c += vec3(0.055, 0.020, -0.032) * (uDhabaActive * uDhabaWarmth * prox * dhabaGate);
      }

      // 3. Filmic saturation (~1.15) around Rec.709 luminance
      float lum2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = clamp(vec3(lum2) + (c - vec3(lum2)) * uSaturation, 0.0, 1.0);

      // 4. Soft elliptical vignette (slightly damped on deep shadows so corners stay readable)
      if (uVignette > 0.001) {
        vec2 vp = (vUv - 0.5) * 2.0;
        float vr = length(vec2(vp.x * 0.88, vp.y * 0.95));
        float vig = 1.0 - uVignette * smoothstep(0.52, 1.38, vr);
        float vigLum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float vigBlend = mix(0.55, 1.0, smoothstep(0.02, 0.22, vigLum));
        c = mix(c, c * vig, vigBlend);
      }

      // 5. Very light animated film grain (24 fps cadence, triangular distribution, midtone-weighted)
      if (uGrain > 0.0005) {
        float frame = mod(floor(uTime * 24.0), 100.0);
        vec2 gp = floor(gl_FragCoord.xy) + vec2(frame * 17.3, frame * 31.7);
        float g1 = grainHash12(gp);
        float g2 = grainHash12(gp + vec2(43.7, 19.3));
        float triGrain = (g1 + g2) - 1.0; // smooth bell-like noise in [-1, 1]
        float gLum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float grainMask = 0.30 + 0.70 * clamp(4.0 * gLum * (1.0 - gLum), 0.0, 1.0);
        c += vec3(triGrain * uGrain * grainMask);
      }

      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }
  `,
};

class DepthOfFieldPass extends Pass {
  constructor(depthTexture, camera, fullW, fullH, settings) {
    super();
    this.needsSwap = true;
    this.clear = false;
    this.depthTexture = depthTexture;
    this.camera = camera;
    this.settings = settings;
    this.resScale = THREE.MathUtils.clamp(settings.dofResolutionScale ?? 0.5, 0.25, 1.0);
    this.typeChecked = false;

    const halfW = Math.max(1, Math.floor(fullW * this.resScale));
    const halfH = Math.max(1, Math.floor(fullH * this.resScale));

    const rtParams = {
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };

    const metaParams = {
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };

    this.prefilterRT = new THREE.WebGLRenderTarget(halfW, halfH, rtParams);
    this.bgDepthRT = new THREE.WebGLRenderTarget(halfW, halfH, metaParams);
    this.bokehRT = new THREE.WebGLRenderTarget(halfW, halfH, rtParams);
    this.smoothRT = new THREE.WebGLRenderTarget(halfW, halfH, rtParams);

    const sharedLens = {
      uFocusDistance: { value: 13.0 },
      uSharpNear: { value: 8.8 },
      uSharpFar: { value: 17.5 },
      uFocalLengthM: { value: (settings.dofFocalLengthMm ?? 85.0) * 0.001 },
      uAperture: { value: settings.dofAperture ?? 2.2 },
      uStrength: { value: settings.dofDrivingStrength ?? 0.45 },
      uNearScale: { value: settings.dofNearScale ?? 0.25 },
      uMaxBlurPx: { value: Math.min(26.0, (settings.dofMaxBlurPx ?? 13.0) * (fullH / 720.0)) },
      uScreenHeight: { value: fullH },
      uFarPlane: { value: camera.far },
    };
    this.sharedLens = sharedLens;

    this.prefilterMat = new THREE.ShaderMaterial({
      uniforms: {
        ...sharedLens,
        tScene: { value: null },
        tDepth: { value: depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uFullTexelSize: { value: new THREE.Vector2(1 / fullW, 1 / fullH) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOF_PREFILTER_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    this.bgDepthMat = new THREE.ShaderMaterial({
      uniforms: {
        ...sharedLens,
        tDepth: { value: depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uFullTexelSize: { value: new THREE.Vector2(1 / fullW, 1 / fullH) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOF_BG_DEPTH_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    this.bokehMat = new THREE.ShaderMaterial({
      uniforms: {
        tPrefilter: { value: this.prefilterRT.texture },
        tBgDepth: { value: this.bgDepthRT.texture },
        uHalfTexelSize: { value: new THREE.Vector2(1 / halfW, 1 / halfH) },
        uMaxBlurPx: sharedLens.uMaxBlurPx,
        uResScale: { value: this.resScale },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOF_BOKEH_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    this.smoothMat = new THREE.ShaderMaterial({
      uniforms: {
        tBokeh: { value: this.bokehRT.texture },
        tBgDepth: { value: this.bgDepthRT.texture },
        uHalfTexelSize: { value: new THREE.Vector2(1 / halfW, 1 / halfH) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOF_SMOOTH_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        ...sharedLens,
        tScene: { value: null },
        tBokeh: { value: settings.dofSmooth !== false ? this.smoothRT.texture : this.bokehRT.texture },
        tBgDepth: { value: this.bgDepthRT.texture },
        tDepth: { value: depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uFullTexelSize: { value: new THREE.Vector2(1 / fullW, 1 / fullH) },
        uHalfTexelSize: { value: new THREE.Vector2(1 / halfW, 1 / halfH) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOF_COMPOSITE_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    this.prefilterQuad = new FullScreenQuad(this.prefilterMat);
    this.bgDepthQuad = new FullScreenQuad(this.bgDepthMat);
    this.bokehQuad = new FullScreenQuad(this.bokehMat);
    this.smoothQuad = new FullScreenQuad(this.smoothMat);
    this.compositeQuad = new FullScreenQuad(this.compositeMat);
  }

  updateFocus(dofState) {
    if (!dofState) return;
    const fd = Math.max(0.35, dofState.focusDistance);
    const sn = Math.max(0.2, dofState.sharpNear);
    const sf = Math.max(sn + 0.1, dofState.sharpFar);
    const st = Math.max(0.0, dofState.strength);
    const mats = [this.prefilterMat, this.bgDepthMat, this.compositeMat];
    for (let i = 0; i < mats.length; i++) {
      mats[i].uniforms.uFocusDistance.value = fd;
      mats[i].uniforms.uSharpNear.value = sn;
      mats[i].uniforms.uSharpFar.value = sf;
      mats[i].uniforms.uStrength.value = st;
    }
  }

  setSize(fullW, fullH) {
    const halfW = Math.max(1, Math.floor(fullW * this.resScale));
    const halfH = Math.max(1, Math.floor(fullH * this.resScale));

    this.prefilterRT.setSize(halfW, halfH);
    this.bgDepthRT.setSize(halfW, halfH);
    this.bokehRT.setSize(halfW, halfH);
    this.smoothRT.setSize(halfW, halfH);

    this.sharedLens.uScreenHeight.value = fullH;
    this.sharedLens.uMaxBlurPx.value = Math.min(26.0, (this.settings.dofMaxBlurPx ?? 13.0) * (fullH / 720.0));

    this.prefilterMat.uniforms.uFullTexelSize.value.set(1 / fullW, 1 / fullH);
    this.bgDepthMat.uniforms.uFullTexelSize.value.set(1 / fullW, 1 / fullH);
    this.bokehMat.uniforms.uHalfTexelSize.value.set(1 / halfW, 1 / halfH);
    this.smoothMat.uniforms.uHalfTexelSize.value.set(1 / halfW, 1 / halfH);
    this.compositeMat.uniforms.uFullTexelSize.value.set(1 / fullW, 1 / fullH);
    this.compositeMat.uniforms.uHalfTexelSize.value.set(1 / halfW, 1 / halfH);
  }

  render(renderer, writeBuffer, readBuffer) {
    // HalfFloat FBO support is probed before creating DepthOfFieldPass.

    const invProj = this.camera.projectionMatrixInverse;
    this.prefilterMat.uniforms.uInvProjection.value.copy(invProj);
    this.bgDepthMat.uniforms.uInvProjection.value.copy(invProj);
    this.compositeMat.uniforms.uInvProjection.value.copy(invProj);
    this.sharedLens.uFarPlane.value = this.camera.far;

    // 1. Half-res mask-clean background color & depth prefilter
    this.prefilterMat.uniforms.tScene.value = readBuffer.texture;
    renderer.setRenderTarget(this.prefilterRT);
    this.prefilterQuad.render(renderer);

    renderer.setRenderTarget(this.bgDepthRT);
    this.bgDepthQuad.render(renderer);

    // 2. Half-res 32-tap Vogel spiral bokeh gather (depth- & CoC-gated)
    renderer.setRenderTarget(this.bokehRT);
    this.bokehQuad.render(renderer);

    // 3. Optional 3x3 depth- & CoC-gated smoothing for creamy bokeh
    if (this.settings.dofSmooth !== false) {
      renderer.setRenderTarget(this.smoothRT);
      this.smoothQuad.render(renderer);
      this.compositeMat.uniforms.tBokeh.value = this.smoothRT.texture;
    } else {
      this.compositeMat.uniforms.tBokeh.value = this.bokehRT.texture;
    }

    // 4. Full-res edge-locked composite -> writeBuffer (or screen)
    this.compositeMat.uniforms.tScene.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.compositeQuad.render(renderer);
  }
}

export function createPostProcessing(renderer, scene, camera, settings, glCaps = null, getDynamicSkip = null) {
  if (!settings.postProcessing) {
    return {
      render() {
        renderer.render(scene, camera);
      },
      resize() {},
    };
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio, settings.pixelRatioCap);
  const fullW = Math.max(1, Math.floor(width * dpr));
  const fullH = Math.max(1, Math.floor(height * dpr));

  const caps = glCaps || probeRenderTargetSupport(renderer);
  const useHalfFloat = Boolean(caps.halfFloatRT);
  const useDepthTex = Boolean(caps.depthTexRT);
  const depthType = caps.depthTexType || THREE.UnsignedIntType;

  // Explicitly pass an UnsignedByteType composer buffer when HalfFloat FBOs aren't supported
  // (Three.js r181 EffectComposer defaults internally to HalfFloatType, which renders black otherwise)
  const composerRT = new THREE.WebGLRenderTarget(fullW, fullH, {
    format: THREE.RGBAFormat,
    type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const composer = new EffectComposer(renderer, composerRT);
  composer.setPixelRatio(dpr);
  composer.setSize(width, height);

  // Explicit opaque clear alpha so tagged emissive lamps reliably encode alpha = 0.0
  const renderPass = new RenderPass(scene, camera, null, 0x000000, 1.0);
  composer.addPass(renderPass);

  const useSSAO = Boolean(settings.ssao && useDepthTex);
  const useVol = Boolean((settings.volumetricFog || settings.heightFog) && useDepthTex);
  const useVolBeams = Boolean(settings.volumetricFog && useDepthTex);
  // DoF stores real view distance up to 1400 m in bgDepthRT, so it cleanly requires HalfFloat FBO support
  const useDoF = Boolean(settings.dof && useDepthTex && useHalfFloat) && !settings.aoDebug;
  const needsPrePass = useSSAO || useVol || useDoF;

  let sharedPrePass = null;
  let aoCompositePass = null;
  let ssaoResources = null;
  let volCompositePass = null;
  let volResources = null;
  let dofPass = null;

  if (needsPrePass) {
    // Full-res normal + hardware depth buffer (samples: 0 required for DepthTexture in WebGL2)
    const depthTexture = new THREE.DepthTexture(fullW, fullH);
    depthTexture.format = THREE.DepthFormat;
    depthTexture.type = depthType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;

    const normalRT = new THREE.WebGLRenderTarget(fullW, fullH, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture,
      samples: 0,
    });

    const normalMaterial = new THREE.MeshNormalMaterial({ side: THREE.FrontSide });
    const normalClearColor = new THREE.Color().setRGB(0.5, 0.5, 1.0, THREE.LinearSRGBColorSpace);

    // Cache meshes tagged skipAONormal (sky, crossed grass tufts, flags, rain, water spray, legacy cones)
    const skipMeshes = [];
    scene.traverse((obj) => {
      if (obj.userData && obj.userData.skipAONormal) {
        skipMeshes.push(obj);
      }
    });

    const getSkipMeshes = getDynamicSkip
      ? () => [...skipMeshes, ...getDynamicSkip()]
      : null;
    sharedPrePass = { normalRT, depthTexture, normalMaterial, normalClearColor, skipMeshes, getSkipMeshes };
  }

  if (useSSAO) {
    const aoScale = THREE.MathUtils.clamp(settings.aoResolutionScale ?? 0.5, 0.25, 1.0);
    const aoW = Math.max(1, Math.floor(fullW * aoScale));
    const aoH = Math.max(1, Math.floor(fullH * aoScale));

    const aoRTParams = {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const aoRawRT = new THREE.WebGLRenderTarget(aoW, aoH, aoRTParams);
    const aoBlurTempRT = new THREE.WebGLRenderTarget(aoW, aoH, aoRTParams);
    const aoBlurRT = new THREE.WebGLRenderTarget(aoW, aoH, aoRTParams);

    const ssaoMat = new THREE.ShaderMaterial({
      uniforms: {
        tNormal: { value: sharedPrePass.normalRT.texture },
        tDepth: { value: sharedPrePass.depthTexture },
        uProjection: { value: new THREE.Matrix4() },
        uInvProjection: { value: new THREE.Matrix4() },
        uCloseKernel: { value: buildHemisphereKernel(16, 0.14, 0.16, 1.2) },
        uWideKernel: { value: buildHemisphereKernel(16, 0.20, 0.18, 1.05) },
        uCloseRadius: { value: settings.aoCloseRadius ?? 0.55 },
        uWideRadius: { value: settings.aoWideRadius ?? 3.0 },
        uNear: { value: camera.near },
        uFadeEnd: { value: settings.aoFadeEnd ?? 115.0 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: SSAO_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    const blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tInput: { value: aoRawRT.texture },
        tNormal: { value: sharedPrePass.normalRT.texture },
        tDepth: { value: sharedPrePass.depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uTexelSize: { value: new THREE.Vector2(1 / aoW, 1 / aoH) },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BILATERAL_BLUR_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    aoCompositePass = new ShaderPass(SSAO_COMPOSITE_SHADER);
    aoCompositePass.uniforms.tAO.value = settings.aoBlur ? aoBlurRT.texture : aoRawRT.texture;
    aoCompositePass.uniforms.tDepth.value = sharedPrePass.depthTexture;
    aoCompositePass.uniforms.uAOTexelSize.value.set(1 / aoW, 1 / aoH);
    aoCompositePass.uniforms.uCloseStrength.value = settings.aoCloseStrength ?? 0.58;
    aoCompositePass.uniforms.uWideStrength.value = settings.aoWideStrength ?? 0.52;
    aoCompositePass.uniforms.uMinAO.value = settings.aoMinValue ?? 0.48;
    aoCompositePass.uniforms.uWideFadeStart.value = settings.aoFadeStart ?? 42.0;
    aoCompositePass.uniforms.uWideFadeEnd.value = settings.aoFadeEnd ?? 115.0;
    aoCompositePass.uniforms.uDebug.value = settings.aoDebug ? 1.0 : 0.0;
    composer.addPass(aoCompositePass);

    ssaoResources = {
      aoScale,
      aoRawRT,
      aoBlurTempRT,
      aoBlurRT,
      ssaoMat,
      blurMat,
      ssaoQuad: new FullScreenQuad(ssaoMat),
      blurQuad: new FullScreenQuad(blurMat),
    };
  }

  if (useVol && !settings.aoDebug) {
    const volScale = THREE.MathUtils.clamp(settings.volumetricResolutionScale ?? 0.5, 0.25, 1.0);
    const volW = Math.max(1, Math.floor(fullW * volScale));
    const volH = Math.max(1, Math.floor(fullH * volScale));

    const volRTParams = {
      format: THREE.RGBAFormat,
      type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const volRawRT = new THREE.WebGLRenderTarget(volW, volH, volRTParams);
    const volBlurTempRT = new THREE.WebGLRenderTarget(volW, volH, volRTParams);
    const volBlurRT = new THREE.WebGLRenderTarget(volW, volH, volRTParams);

    const beamAngle = settings.volumetricBeamAngle ?? 0.24;
    const volMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: sharedPrePass.depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uCameraMatrixWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uNear: { value: camera.near },
        uTime: { value: 0 },
        uHeadlightPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
        uHeadlightDir: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
        uHeadlightOn: { value: [0, 0] },
        uBeamRange: { value: settings.volumetricBeamRange ?? 44.0 },
        uCosOuter: { value: Math.cos(beamAngle) },
        uCosInner: { value: Math.cos(Math.max(0.03, beamAngle * 0.17)) },
        uBeamIntensity: { value: settings.volumetricIntensity ?? 0.036 },
        uBeamColor: { value: new THREE.Color(0xffe1a8) },
        uHeightFalloff: { value: settings.heightFogFalloff ?? 0.115 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: VOLUMETRIC_FOG_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    const volBlurMat = new THREE.ShaderMaterial({
      uniforms: {
        tInput: { value: volRawRT.texture },
        tDepth: { value: sharedPrePass.depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uTexelSize: { value: new THREE.Vector2(1 / volW, 1 / volH) },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: VOLUMETRIC_BLUR_FRAG,
      depthWrite: false,
      depthTest: false,
    });

    volCompositePass = new ShaderPass(VOLUMETRIC_COMPOSITE_SHADER);
    volCompositePass.uniforms.tVolumetric.value = settings.volumetricBlur ? volBlurRT.texture : volRawRT.texture;
    volCompositePass.uniforms.tDepth.value = sharedPrePass.depthTexture;
    volCompositePass.uniforms.uVolTexelSize.value.set(1 / volW, 1 / volH);
    volCompositePass.uniforms.uHeightFogEnabled.value = settings.heightFog ? 1.0 : 0.0;
    volCompositePass.uniforms.uHeightFogColor.value.set(settings.heightFogColor ?? 0x1d2536);
    volCompositePass.uniforms.uHeightFogDensity.value = settings.heightFogDensity ?? 0.0085;
    volCompositePass.uniforms.uHeightFogFalloff.value = settings.heightFogFalloff ?? 0.115;
    volCompositePass.uniforms.uHeightFogStart.value = settings.heightFogStart ?? 7.0;
    volCompositePass.uniforms.uHeightFogMaxOpacity.value = settings.heightFogMaxOpacity ?? 0.68;
    composer.addPass(volCompositePass);

    volResources = {
      volScale,
      volRawRT,
      volBlurTempRT,
      volBlurRT,
      volMat,
      volBlurMat,
      volQuad: new FullScreenQuad(volMat),
      volBlurQuad: new FullScreenQuad(volBlurMat),
      typeChecked: false,
    };
  }

  if (useDoF) {
    dofPass = new DepthOfFieldPass(sharedPrePass.depthTexture, camera, fullW, fullH, settings);
    composer.addPass(dofPass);
  }

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    settings.bloomStrength,
    settings.bloomRadius,
    settings.bloomThreshold
  );
  bloomPass.enabled = Boolean(settings.bloom) && !settings.aoDebug;
  composer.addPass(bloomPass);

  // Handles renderer tone mapping & linear->sRGB output conversion
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // Final cinematic colour grade applied AFTER ACES tone mapping (OutputPass)
  let colorGradePass = null;
  if (settings.colorGrade && !settings.aoDebug) {
    colorGradePass = new ShaderPass(COLOR_GRADE_SHADER);
    colorGradePass.uniforms.uAspect.value = width / Math.max(height, 1);
    colorGradePass.uniforms.uContrast.value = settings.gradeContrast ?? 0.28;
    colorGradePass.uniforms.uBlackLift.value = settings.gradeBlackLift ?? 0.024;
    colorGradePass.uniforms.uSaturation.value = settings.gradeSaturation ?? 1.15;
    colorGradePass.uniforms.uShadowBlue.value = settings.gradeShadowBlue ?? 1.0;
    colorGradePass.uniforms.uHighlightWarm.value = settings.gradeHighlightWarm ?? 1.0;
    colorGradePass.uniforms.uDhabaWarmth.value = settings.gradeDhabaWarmth ?? 0.55;
    colorGradePass.uniforms.uVignette.value = settings.gradeVignette ?? 0.22;
    colorGradePass.uniforms.uGrain.value = settings.gradeGrain ?? 0.020;
    composer.addPass(colorGradePass);
  }

  const savedClearColor = new THREE.Color();
  const dhabaProjScratch = new THREE.Vector3();
  const dhabaToScratch = new THREE.Vector3();
  const dhabaCamFwdScratch = new THREE.Vector3();
  const camWorldPosScratch = new THREE.Vector3();

  function renderPrePasses(elapsed, headlightStates) {
    if (!sharedPrePass) return;

    camera.updateMatrixWorld();
    camWorldPosScratch.setFromMatrixPosition(camera.matrixWorld);

    // Save renderer & scene state before shared normal/depth pre-pass
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    const prevFog = scene.fog;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevAutoClear = renderer.autoClear;
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(savedClearColor);

    const skip = typeof sharedPrePass.getSkipMeshes === 'function'
      ? sharedPrePass.getSkipMeshes()
      : sharedPrePass.skipMeshes;
    const prevVis = skip.map((m) => m.visible);

    try {
      for (let i = 0; i < skip.length; i++) {
        skip[i].visible = false;
      }
      scene.overrideMaterial = sharedPrePass.normalMaterial;
      scene.background = null;
      scene.fog = null;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = false;

      // 1. Render view-space normals + hardware depth for solid geometry only
      renderer.setRenderTarget(sharedPrePass.normalRT);
      renderer.setClearColor(sharedPrePass.normalClearColor, 1.0);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // Restore scene state right after pre-pass
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      scene.fog = prevFog;
      for (let i = 0; i < skip.length; i++) {
        skip[i].visible = prevVis[i];
      }

      // 2. Dual-radius SSAO pass + separable bilateral blur
      if (ssaoResources) {
        const s = ssaoResources;
        s.ssaoMat.uniforms.uProjection.value.copy(camera.projectionMatrix);
        s.ssaoMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
        s.ssaoMat.uniforms.uNear.value = camera.near;
        s.blurMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
        aoCompositePass.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);

        renderer.setRenderTarget(s.aoRawRT);
        s.ssaoQuad.render(renderer);

        if (settings.aoBlur) {
          s.blurMat.uniforms.tInput.value = s.aoRawRT.texture;
          s.blurMat.uniforms.uDirection.value.set(1, 0);
          renderer.setRenderTarget(s.aoBlurTempRT);
          s.blurQuad.render(renderer);

          s.blurMat.uniforms.tInput.value = s.aoBlurTempRT.texture;
          s.blurMat.uniforms.uDirection.value.set(0, 1);
          renderer.setRenderTarget(s.aoBlurRT);
          s.blurQuad.render(renderer);
          aoCompositePass.uniforms.tAO.value = s.aoBlurRT.texture;
        } else {
          aoCompositePass.uniforms.tAO.value = s.aoRawRT.texture;
        }
      }

      // 3. Half-res 32-step volumetric headlight raymarch + depth-aware blur
      if (volResources) {
        const v = volResources;
        // HalfFloat FBO support already probed before creating volumetric render targets.

        volCompositePass.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
        volCompositePass.uniforms.uCameraMatrixWorld.value.copy(camera.matrixWorld);
        volCompositePass.uniforms.uCamPos.value.copy(camWorldPosScratch);

        if (useVolBeams) {
          v.volMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
          v.volMat.uniforms.uCameraMatrixWorld.value.copy(camera.matrixWorld);
          v.volMat.uniforms.uCamPos.value.copy(camWorldPosScratch);
          v.volMat.uniforms.uNear.value = camera.near;
          v.volMat.uniforms.uTime.value = elapsed;

          if (headlightStates && headlightStates.length >= 2) {
            for (let k = 0; k < 2; k++) {
              v.volMat.uniforms.uHeadlightPos.value[k].copy(headlightStates[k].position);
              v.volMat.uniforms.uHeadlightDir.value[k].copy(headlightStates[k].direction);
              v.volMat.uniforms.uHeadlightOn.value[k] = headlightStates[k].enabled ? 1.0 : 0.0;
            }
          }

          renderer.setRenderTarget(v.volRawRT);
          renderer.setClearColor(0x000000, 1.0);
          renderer.clear(true, false, false);
          v.volQuad.render(renderer);

          if (settings.volumetricBlur) {
            v.volBlurMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);

            v.volBlurMat.uniforms.tInput.value = v.volRawRT.texture;
            v.volBlurMat.uniforms.uDirection.value.set(1, 0);
            renderer.setRenderTarget(v.volBlurTempRT);
            v.volBlurQuad.render(renderer);

            v.volBlurMat.uniforms.tInput.value = v.volBlurTempRT.texture;
            v.volBlurMat.uniforms.uDirection.value.set(0, 1);
            renderer.setRenderTarget(v.volBlurRT);
            v.volBlurQuad.render(renderer);
            volCompositePass.uniforms.tVolumetric.value = v.volBlurRT.texture;
          } else {
            volCompositePass.uniforms.tVolumetric.value = v.volRawRT.texture;
          }
        } else {
          // Volumetric beams disabled while height fog remains enabled -> clear beam buffer black
          renderer.setRenderTarget(v.volRawRT);
          renderer.setClearColor(0x000000, 1.0);
          renderer.clear(true, false, false);
          volCompositePass.uniforms.tVolumetric.value = v.volRawRT.texture;
        }
      }
    } finally {
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      scene.fog = prevFog;
      for (let i = 0; i < skip.length; i++) {
        skip[i].visible = prevVis[i];
      }
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.autoClear = prevAutoClear;
      renderer.setClearColor(savedClearColor, prevClearAlpha);
      renderer.setRenderTarget(null);
    }
  }

  return {
    composer,
    bloomPass,
    aoCompositePass,
    volCompositePass,
    dofPass,
    colorGradePass,
    render(elapsed = 0, headlightStates = null, dofState = null, dhabaWorldPos = null) {
      if (dofPass) dofPass.updateFocus(dofState);
      if (colorGradePass) {
        colorGradePass.uniforms.uTime.value = elapsed;
        if (dhabaWorldPos && settings.dhabaLights) {
          camera.updateMatrixWorld();
          camWorldPosScratch.setFromMatrixPosition(camera.matrixWorld);
          camera.getWorldDirection(dhabaCamFwdScratch).normalize();
          dhabaToScratch.subVectors(dhabaWorldPos, camWorldPosScratch);
          const dist = dhabaToScratch.length();
          const ahead = dist > 0.01 ? dhabaToScratch.dot(dhabaCamFwdScratch) / dist : -1.0;

          if (ahead > 0.15 && dist < 175.0) {
            dhabaProjScratch.copy(dhabaWorldPos).project(camera);
            const u = dhabaProjScratch.x * 0.5 + 0.5;
            const v = dhabaProjScratch.y * 0.5 + 0.5;
            const inEdgeX = THREE.MathUtils.smoothstep(u, -0.35, 0.05) * (1.0 - THREE.MathUtils.smoothstep(u, 0.95, 1.35));
            const inEdgeY = THREE.MathUtils.smoothstep(v, -0.35, 0.05) * (1.0 - THREE.MathUtils.smoothstep(v, 0.95, 1.35));
            const distFade = 1.0 - THREE.MathUtils.smoothstep(dist, 55.0, 175.0);
            const zOk = dhabaProjScratch.z > -1.0 && dhabaProjScratch.z < 1.0 ? 1.0 : 0.0;
            colorGradePass.uniforms.uDhabaUv.value.set(u, v);
            colorGradePass.uniforms.uDhabaActive.value = inEdgeX * inEdgeY * distFade * zOk;
          } else {
            colorGradePass.uniforms.uDhabaActive.value = 0.0;
          }
        } else {
          colorGradePass.uniforms.uDhabaActive.value = 0.0;
        }
      }
      renderPrePasses(elapsed, headlightStates);
      composer.render();
    },
    resize(w, h) {
      const nextDpr = Math.min(window.devicePixelRatio, settings.pixelRatioCap);
      const nextFullW = Math.max(1, Math.floor(w * nextDpr));
      const nextFullH = Math.max(1, Math.floor(h * nextDpr));

      composer.setPixelRatio(nextDpr);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);

      if (sharedPrePass) {
        sharedPrePass.normalRT.setSize(nextFullW, nextFullH);
      }

      if (ssaoResources) {
        const aoW = Math.max(1, Math.floor(nextFullW * ssaoResources.aoScale));
        const aoH = Math.max(1, Math.floor(nextFullH * ssaoResources.aoScale));
        ssaoResources.aoRawRT.setSize(aoW, aoH);
        ssaoResources.aoBlurTempRT.setSize(aoW, aoH);
        ssaoResources.aoBlurRT.setSize(aoW, aoH);
        ssaoResources.blurMat.uniforms.uTexelSize.value.set(1 / aoW, 1 / aoH);
        aoCompositePass.uniforms.uAOTexelSize.value.set(1 / aoW, 1 / aoH);
      }

      if (volResources) {
        const volW = Math.max(1, Math.floor(nextFullW * volResources.volScale));
        const volH = Math.max(1, Math.floor(nextFullH * volResources.volScale));
        volResources.volRawRT.setSize(volW, volH);
        volResources.volBlurTempRT.setSize(volW, volH);
        volResources.volBlurRT.setSize(volW, volH);
        volResources.volBlurMat.uniforms.uTexelSize.value.set(1 / volW, 1 / volH);
        volCompositePass.uniforms.uVolTexelSize.value.set(1 / volW, 1 / volH);
      }

      if (dofPass) {
        dofPass.setSize(nextFullW, nextFullH);
      }

      if (colorGradePass) {
        colorGradePass.uniforms.uAspect.value = w / Math.max(h, 1);
      }
    },
  };
}
