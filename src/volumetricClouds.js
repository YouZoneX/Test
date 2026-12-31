import * as THREE from 'three';

const CLOUD_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunVis;
  uniform vec3 uMoonDir;
  uniform float uMoonVis;
  uniform float uStarVis;
  uniform float uCloudAmt;
  uniform float uWetFactor;
  uniform float uSnowFactor;
  uniform float uTime;
  uniform vec3 uCamOffset;
  uniform int uSteps;

  varying vec3 vDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.52;
    v += a * noise3(p); p = p * 2.04 + vec3(13.1, 7.7, 5.3); a *= 0.50;
    v += a * noise3(p); p = p * 2.08 + vec3(4.3, 11.2, 9.1); a *= 0.50;
    v += a * noise3(p); p = p * 2.02 + vec3(2.1, 5.8, 17.4); a *= 0.48;
    v += a * noise3(p);
    return v;
  }

  float starGlow(vec3 d, vec3 starDir, float phase, float size) {
    float c = max(dot(d, starDir), 0.0);
    float twinkle = 0.72 + 0.28 * sin(uTime * 2.6 + phase);
    float core = smoothstep(1.0 - size * 0.22, 1.0 - size * 0.03, c);
    float halo = pow(max(c, 0.0001), 1.0 / max(size * 0.45, 0.0005)) * 0.42;
    return (core + halo) * twinkle;
  }

  float hgPhase(float cosT, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * g * cosT, 0.001), 1.5));
  }

  const float RE = 60000.0;
  const float H_BOT = 1200.0;
  const float H_TOP = 2850.0;

  float rayShellDist(float dy, float h) {
    float rTerm = h * (2.0 * RE + h);
    float b = RE * dy;
    return sqrt(max(b * b + rTerm, 0.0)) - b;
  }

  float sampleCloudDensity(vec3 p, float heightFrac) {
    vec3 wind = vec3(uTime * 16.0, 0.0, uTime * 9.0) + uCamOffset * 0.45;
    vec3 q = (p + wind) * vec3(0.00034, 0.00062, 0.00034);
    float baseShape = fbm3(q);
    float detail = noise3(q * 3.1 + vec3(uTime * 0.03, 0.0, -uTime * 0.02));

    float hProfile = smoothstep(0.0, 0.16, heightFrac) * (1.0 - smoothstep(0.58, 1.0, heightFrac));
    float coverage = mix(0.28, 0.72, clamp(uCloudAmt, 0.0, 1.0));
    float d = smoothstep(1.0 - coverage, 1.0 - coverage + 0.34, baseShape * hProfile + hProfile * 0.18);
    d = max(0.0, d - detail * 0.24 * (1.0 - uWetFactor * 0.45));
    return d * mix(0.85, 1.35, max(uWetFactor, uSnowFactor));
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);

    vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));
    sky = mix(sky, uZenith, smoothstep(0.18, 0.82, h));

    vec3 lightDir = (uSunVis >= uMoonVis) ? normalize(uSunDir) : normalize(uMoonDir);
    vec3 lightTint = (uSunVis >= uMoonVis) ? uSunColor : vec3(0.76, 0.85, 1.0);

    if (uSunVis > 0.01) {
      float sDot = max(dot(d, normalize(uSunDir)), 0.0);
      float sBase = max(sDot, 0.0001);
      float halo = pow(sBase, 7.0) * 0.38 + pow(sBase, 42.0) * 0.55;
      float disc = smoothstep(0.9980, 0.9993, sDot);
      sky += uSunColor * (halo + disc * 3.8) * uSunVis * smoothstep(-0.04, 0.03, d.y);
    }

    if (uMoonVis > 0.01) {
      float mDot = max(dot(d, normalize(uMoonDir)), 0.0);
      float mBase = max(mDot, 0.0001);
      float mHalo = pow(mBase, 22.0) * 0.20 + pow(mBase, 140.0) * 0.35;
      float mDisc = smoothstep(0.9984, 0.9992, mDot);
      sky += vec3(0.88, 0.92, 1.0) * (mHalo + mDisc * 2.1) * uMoonVis * smoothstep(-0.02, 0.04, d.y);
    }

    if (uStarVis > 0.01 && d.y > 0.06) {
      float s1 = starGlow(d, normalize(vec3(-0.34, 0.34, -0.88)), 0.4, 0.0022);
      float s2 = starGlow(d, normalize(vec3( 0.28, 0.46, -0.84)), 2.1, 0.0019);
      float s3 = starGlow(d, normalize(vec3(-0.06, 0.56, -0.82)), 4.3, 0.0024);
      sky += vec3(0.96, 0.98, 1.0) * (s1 + s2 + s3) * 1.65 * uStarVis * smoothstep(0.06, 0.20, d.y);
    }

    if (d.y > 0.018 && uCloudAmt > 0.04 && uSteps > 0) {
      float t0 = rayShellDist(d.y, H_BOT);
      float t1 = rayShellDist(d.y, H_TOP);
      float marchLen = min(t1 - t0, 7800.0);
      float stepLen = marchLen / float(uSteps);

      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float t = t0 + stepLen * jitter;

      float cosT = dot(d, lightDir);
      float phase = mix(hgPhase(cosT, -0.25), hgPhase(cosT, 0.62), 0.72);
      vec3 ambientCloud = mix(uMid * 0.92, uHorizon * 1.05, 0.38);
      vec3 stormTint = mix(vec3(1.0), vec3(0.56, 0.62, 0.69), uWetFactor * 0.75);
      vec3 snowTint = mix(vec3(1.0), vec3(0.92, 0.95, 1.0), uSnowFactor * 0.65);

      float trans = 1.0;
      vec3 cloudLight = vec3(0.0);
      float extinction = mix(0.0014, 0.0021, max(uWetFactor, uSnowFactor));

      for (int i = 0; i < 24; i++) {
        if (i >= uSteps) break;
        vec3 p = vec3(0.0, RE, 0.0) + d * t;
        float hFrac = clamp((length(p) - RE - H_BOT) / (H_TOP - H_BOT), 0.0, 1.0);
        float dens = sampleCloudDensity(p, hFrac);

        if (dens > 0.005) {
          float optical = 0.0;
          vec3 lp = p;
          for (int l = 1; l <= 2; l++) {
            lp += lightDir * (260.0 * float(l));
            float lh = clamp((length(lp) - RE - H_BOT) / (H_TOP - H_BOT), 0.0, 1.0);
            optical += sampleCloudDensity(lp, lh) * 0.85;
          }
          float lightT = exp(-optical * 1.65);
          float powder = 1.0 - exp(-dens * stepLen * 0.0042);
          float scatter = lightT * (0.65 + phase * 1.85) * (0.55 + powder * 0.9);
          vec3 sampleCol = (ambientCloud * mix(0.75, 1.22, hFrac) + lightTint * scatter * 1.45) * stormTint * snowTint;

          float stepTrans = exp(-dens * stepLen * extinction);
          cloudLight += trans * sampleCol * (1.0 - stepTrans);
          trans *= stepTrans;
          if (trans < 0.025) break;
        }
        t += stepLen;
      }

      float horizonFade = smoothstep(0.018, 0.16, d.y);
      float finalTrans = mix(1.0, trans, horizonFade);
      vec3 finalCloud = cloudLight * horizonFade;
      sky = sky * finalTrans + finalCloud;
    }

    vec3 col = mix(uGround, sky, smoothstep(-0.06, 0.03, d.y));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createVolumetricCloudMaterial(uniforms, cloudSteps = 14) {
  uniforms.uWetFactor = { value: 0.0 };
  uniforms.uSnowFactor = { value: 0.0 };
  uniforms.uCamOffset = { value: new THREE.Vector3() };
  uniforms.uSteps = { value: cloudSteps };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}
