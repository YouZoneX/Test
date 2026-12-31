import * as THREE from 'three';
import { createVolumetricCloudMaterial } from './volumetricClouds.js';
import { createInstancedBirds } from './instancing.js';

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Exact 20-minute (1200 s) cycle schedule
// Keyframes at normalized cycle progress u in [0..1]
export const CYCLE_PHASES = [
  { name: 'Sunrise',  start: 0,    end: 150,  label: 'Sunrise (Dawn)' },
  { name: 'Day',      start: 150,  end: 420,  label: 'Day' },
  { name: 'Sunset',   start: 420,  end: 560,  label: 'Sunset' },
  { name: 'Evening',  start: 560,  end: 690,  label: 'Evening' },
  { name: 'Night',    start: 690,  end: 870,  label: 'Midnight' },
  { name: 'Rain',     start: 870,  end: 1040, label: 'Rain' },
  { name: 'Snowfall', start: 1040, end: 1200, label: 'Snowfall' },
];

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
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
  uniform float uTime;

  varying vec3 vDir;

  float starGlow(vec3 d, vec3 starDir, float phase, float size) {
    float c = max(dot(d, starDir), 0.0);
    float twinkle = 0.72 + 0.28 * sin(uTime * 2.6 + phase);
    float core = smoothstep(1.0 - size * 0.22, 1.0 - size * 0.03, c);
    float halo = pow(max(c, 0.0001), 1.0 / max(size * 0.45, 0.0005)) * 0.42;
    return (core + halo) * twinkle;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);

    vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));
    sky = mix(sky, uZenith, smoothstep(0.18, 0.82, h));

    // Soft drifting cloud wisps
    float cWave = sin(d.x * 5.2 + uTime * 0.035 + d.z * 2.3) * cos(d.z * 4.7 - uTime * 0.02 + d.x * 1.9);
    float cMask = smoothstep(0.05, 0.35, h) * (0.5 + 0.5 * cWave) * uCloudAmt;
    vec3 cloudCol = mix(uHorizon * 0.85, vec3(0.88, 0.90, 0.94), 0.35);
    sky = mix(sky, cloudCol, cMask * 0.38);

    // Visible SUN disc + warm atmospheric halo
    if (uSunVis > 0.01) {
      float sDot = max(dot(d, normalize(uSunDir)), 0.0);
      float sBase = max(sDot, 0.0001);
      float halo = pow(sBase, 7.0) * 0.38 + pow(sBase, 42.0) * 0.55;
      float disc = smoothstep(0.9980, 0.9993, sDot);
      float aboveHoriz = smoothstep(-0.04, 0.03, d.y);
      sky += uSunColor * (halo + disc * 3.8) * uSunVis * aboveHoriz;
    }

    // Visible MOON disc + subtle lunar corona (crisp crater tint)
    if (uMoonVis > 0.01) {
      float mDot = max(dot(d, normalize(uMoonDir)), 0.0);
      float mBase = max(mDot, 0.0001);
      float mHalo = pow(mBase, 22.0) * 0.20 + pow(mBase, 140.0) * 0.35;
      float mDisc = smoothstep(0.9984, 0.9992, mDot);
      float aboveHoriz = smoothstep(-0.02, 0.04, d.y);
      vec3 moonCol = vec3(0.88, 0.92, 1.0);
      sky += moonCol * (mHalo + mDisc * 2.1) * uMoonVis * aboveHoriz;
    }

    // 3 prominent crisp twinkling stars clearly visible across the night & dusk sky!
    if (uStarVis > 0.01 && d.y > 0.06) {
      float s1 = starGlow(d, normalize(vec3(-0.34, 0.34, -0.88)), 0.4, 0.0022);
      float s2 = starGlow(d, normalize(vec3( 0.28, 0.46, -0.84)), 2.1, 0.0019);
      float s3 = starGlow(d, normalize(vec3(-0.06, 0.56, -0.82)), 4.3, 0.0024);
      vec3 starCol = vec3(0.96, 0.98, 1.0) * (s1 + s2 + s3) * 1.65 * uStarVis;
      sky += starCol * smoothstep(0.06, 0.20, d.y);
    }

    vec3 col = mix(uGround, sky, smoothstep(-0.06, 0.03, d.y));
    gl_FragColor = vec4(col, 1.0);
  }
`;

// Soft drifting falling snow particle shader
const SNOW_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aProps; // x=fallSpeedScale, y=size, z=swayPhase, w=swayAmp

  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform vec3 uBoxSize;

  varying vec2 vUv;
  varying float vFade;

  void main() {
    vUv = uv;
    vec3 halfBox = uBoxSize * 0.5;
    float swayX = sin(uTime * 1.1 + aProps.z) * aProps.w;
    float swayZ = cos(uTime * 0.9 + aProps.z * 1.3) * aProps.w * 0.8;
    vec3 fall = vec3(-1.4 * uTime + swayX, -3.4 * aProps.x * uTime, 0.7 * uTime + swayZ);

    vec3 shifted = aOffset * uBoxSize + fall - uCameraPos + halfBox;
    vec3 rel = mod(shifted, uBoxSize) - halfBox;
    vec3 center = uCameraPos + rel;

    float d = length(uCameraPos - center);
    float nearF = smoothstep(0.8, 2.2, d);
    float farF = 1.0 - smoothstep(halfBox.x * 0.65, halfBox.x * 0.98, d);
    vFade = nearF * farF;

    // Camera-facing flake quad
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 wp = center + (right * position.x + up * position.y) * aProps.y;

    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const SNOW_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vFade;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float alpha = (1.0 - smoothstep(0.15, 1.0, r2)) * 0.86 * vFade;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(0.95, 0.98, 1.0, alpha);
  }
`;

function createBirdGeometry() {
  // Simple V-wing flapping silhouette (left wing, body center, right wing)
  const positions = new Float32Array([
    0, 0, -0.35,   -0.95, 0.0, 0.15,   0, 0, 0.30, // left wing
    0, 0, -0.35,    0, 0, 0.30,        0.95, 0.0, 0.15, // right wing
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeBirdMesh() {
  const mat = new THREE.MeshBasicMaterial({ color: 0x16141a, side: THREE.DoubleSide });
  const root = new THREE.Group();

  const lwGeo = new THREE.BufferGeometry();
  lwGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, -0.28,  -1.0, 0, 0.12,  0, 0, 0.25,
  ], 3));
  const rwGeo = new THREE.BufferGeometry();
  rwGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, -0.28,   0, 0, 0.25,    1.0, 0, 0.12,
  ], 3));

  const lw = new THREE.Mesh(lwGeo, mat);
  const rw = new THREE.Mesh(rwGeo, mat);
  root.add(lw, rw);
  return { root, lw, rw };
}

function lerpColorHex(out, hexA, hexB, t) {
  out.setHex(hexA).lerp(_colTmp.setHex(hexB), t);
  return out;
}
const _colTmp = new THREE.Color();

// Palette keyframes for the 7 real phases
const PALETTES = {
  Sunrise: {
    zenith: 0x3b588f, mid: 0x916e8b, horizon: 0xf4a46a, ground: 0x3c3430,
    fog: 0xc9967a, fogMult: 0.72, sun: 0xffc688, sunInt: 1.45,
    hemiSky: 0xffd2a8, hemiGround: 0x4b4238, hemiInt: 0.78, ambInt: 0.16,
    cloud: 0.35, exposure: 1.04, envInt: 0.68, wet: 0.0, snow: 0.0, birds: 0.0, headlights: false,
  },
  Day: {
    zenith: 0x3572be, mid: 0x6ea6df, horizon: 0xc4ddf4, ground: 0x5c6458,
    fog: 0xb6cde0, fogMult: 0.56, sun: 0xfff7e6, sunInt: 1.85,
    hemiSky: 0xd8ecff, hemiGround: 0x606658, hemiInt: 1.00, ambInt: 0.22,
    cloud: 0.30, exposure: 1.00, envInt: 0.85, wet: 0.0, snow: 0.0, birds: 0.0, headlights: false,
  },
  Sunset: {
    zenith: 0x2c3468, mid: 0xa14d5c, horizon: 0xf98842, ground: 0x2d2424,
    fog: 0xb56d57, fogMult: 0.78, sun: 0xff9248, sunInt: 1.35,
    hemiSky: 0xffaa70, hemiGround: 0x3b2c2a, hemiInt: 0.65, ambInt: 0.14,
    cloud: 0.42, exposure: 1.06, envInt: 0.62, wet: 0.0, snow: 0.0, birds: 1.0, headlights: false,
  },
  Evening: {
    zenith: 0x10183a, mid: 0x282d5e, horizon: 0x875463, ground: 0x181722,
    fog: 0x38344c, fogMult: 0.88, sun: 0xff7b42, sunInt: 0.45,
    hemiSky: 0x5c6496, hemiGround: 0x222026, hemiInt: 0.48, ambInt: 0.16,
    cloud: 0.30, exposure: 1.12, envInt: 0.46, wet: 0.0, snow: 0.0, birds: 0.9, headlights: true,
  },
  Night: {
    zenith: 0x050918, mid: 0x0a132c, horizon: 0x1a2645, ground: 0x0b0e16,
    fog: 0x111a30, fogMult: 0.90, sun: 0x9cb8f0, sunInt: 0.42,
    hemiSky: 0x3b4d78, hemiGround: 0x12151d, hemiInt: 0.42, ambInt: 0.18,
    cloud: 0.15, exposure: 1.18, envInt: 0.36, wet: 0.0, snow: 0.0, birds: 0.0, headlights: true,
  },
  Rain: {
    zenith: 0x3b485a, mid: 0x5c6978, horizon: 0x7c8a99, ground: 0x353b42,
    fog: 0x748292, fogMult: 1.08, sun: 0xd8e4f0, sunInt: 0.95,
    hemiSky: 0xbfd0e0, hemiGround: 0x4c524c, hemiInt: 0.92, ambInt: 0.22,
    cloud: 0.82, exposure: 1.04, envInt: 0.88, wet: 1.0, snow: 0.0, birds: 0.0, headlights: true,
  },
  Snowfall: {
    zenith: 0x6f7f94, mid: 0x99a9ba, horizon: 0xcbd5df, ground: 0x9da9b5,
    fog: 0xc2ccd6, fogMult: 1.18, sun: 0xeef5ff, sunInt: 1.15,
    hemiSky: 0xeaf2fa, hemiGround: 0x9aa4b0, hemiInt: 1.08, ambInt: 0.28,
    cloud: 0.78, exposure: 1.00, envInt: 0.88, wet: 0.0, snow: 1.0, birds: 0.0, headlights: true,
  },
};

export function createEnvironment(scene, settings) {
  const cycleDuration = settings.dayCycleSeconds ?? 1200; // 20 min full cycle
  let cycleTime = ((settings.startCycleTime ?? 50) % cycleDuration + cycleDuration) % cycleDuration;

  // --- 1. Live Sky Dome with Sun, Moon & 3 Twinkling Stars ---
  const skyUniforms = {
    uZenith:   { value: new THREE.Color(0x3b588f) },
    uMid:      { value: new THREE.Color(0x916e8b) },
    uHorizon:  { value: new THREE.Color(0xf4a46a) },
    uGround:   { value: new THREE.Color(0x3c3430) },
    uSunDir:   { value: new THREE.Vector3(0.7, 0.22, -0.68).normalize() },
    uSunColor: { value: new THREE.Color(0xffc688) },
    uSunVis:   { value: 1.0 },
    uMoonDir:  { value: new THREE.Vector3(-0.35, 0.42, -0.84).normalize() },
    uMoonVis:  { value: 0.0 },
    uStarVis:  { value: 0.0 },
    uCloudAmt: { value: 0.35 },
    uTime:     { value: 0.0 },
  };
  const skyGeo = new THREE.SphereGeometry(900, 32, 18);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -100;
  scene.add(skyMesh);

  // --- 2. Flocking Flying Birds (visible during Sunset & Dusk/Evening!) ---
  const birdsGroup = new THREE.Group();
  const birds = [];
  const birdRand = createRng(5521);
  for (let i = 0; i < 9; i++) {
    const b = makeBirdMesh();
    const scale = 0.75 + birdRand() * 0.48;
    b.root.scale.setScalar(scale);
    birdsGroup.add(b.root);
    birds.push({
      ...b,
      baseX: -55 + birdRand() * 110,
      baseY: 22 + birdRand() * 16,
      baseZ: -75 - birdRand() * 95,
      speed: 8 + birdRand() * 5.5,
      phase: birdRand() * Math.PI * 2,
      flapFreq: 4.5 + birdRand() * 2.2,
    });
  }
  birdsGroup.visible = false;
  scene.add(birdsGroup);

  // --- 3. Falling Snowflakes Particle System (active during Snowfall phase!) ---
  const snowMax = Math.max(0, Math.round(settings.snowCount ?? 1650));
  const snowBaseGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
  const snowOffsets = new Float32Array(snowMax * 3);
  const snowProps = new Float32Array(snowMax * 4);
  const sRand = createRng(88421);
  for (let i = 0; i < snowMax; i++) {
    snowOffsets[i * 3] = sRand();
    snowOffsets[i * 3 + 1] = sRand();
    snowOffsets[i * 3 + 2] = sRand();
    snowProps[i * 4] = 0.72 + sRand() * 0.65;      // fall speed variation
    snowProps[i * 4 + 1] = 0.08 + sRand() * 0.14;  // snowflake size (m)
    snowProps[i * 4 + 2] = sRand() * Math.PI * 2;  // sway phase
    snowProps[i * 4 + 3] = 0.45 + sRand() * 1.15;  // horizontal drift amp
  }
  snowBaseGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(snowOffsets, 3));
  snowBaseGeo.setAttribute('aProps', new THREE.InstancedBufferAttribute(snowProps, 4));

  const snowUniforms = {
    uTime: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uBoxSize: { value: new THREE.Vector3(44, 24, 44) },
  };
  const snowMat = new THREE.ShaderMaterial({
    uniforms: snowUniforms,
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const snowMesh = new THREE.InstancedMesh(snowBaseGeo, snowMat, snowMax);
  snowMesh.frustumCulled = false;
  snowMesh.renderOrder = 26;
  snowMesh.visible = false;
  const idMat = new THREE.Matrix4();
  for (let i = 0; i < snowMax; i++) snowMesh.setMatrixAt(i, idMat);
  snowMesh.instanceMatrix.needsUpdate = true;
  scene.add(snowMesh);

  let snowActiveCap = snowMax;
  function setSnowCount(n) {
    snowActiveCap = Math.max(0, Math.min(snowMax, Math.round(n)));
    snowMesh.count = snowActiveCap;
  }

  // Output state object (mutated in-place every frame for zero GC)
  const out = {
    phaseIndex: 0,
    phaseName: 'Sunrise',
    phaseLabel: 'Sunrise (Dawn)',
    cycleTime,
    wetFactor: 0,
    snowFactor: 0,
    birdFactor: 0,
    sunDir: new THREE.Vector3(0.65, 0.2, -0.72).normalize(),
    lightDir: new THREE.Vector3(0.65, 0.2, -0.72).normalize(),
    sunColor: new THREE.Color(0xffc688),
    sunIntensity: 1.45,
    hemiSky: new THREE.Color(0xffd2a8),
    hemiGround: new THREE.Color(0x4b4238),
    hemiIntensity: 0.78,
    ambientIntensity: 0.16,
    fogColor: new THREE.Color(0xc9967a),
    fogDensity: 0.0018,
    exposure: 1.04,
    envIntensity: 0.68,
    headlightsAuto: false,
  };

  const _cA = new THREE.Color();
  const _cB = new THREE.Color();
  const _sunTmp = new THREE.Vector3();
  const _moonTmp = new THREE.Vector3();

  function getPhaseForTime(t) {
    for (let i = 0; i < CYCLE_PHASES.length; i++) {
      if (t >= CYCLE_PHASES[i].start && t < CYCLE_PHASES[i].end) return i;
    }
    return 0;
  }

  function skipNextPhase() {
    const cur = getPhaseForTime(cycleTime);
    const next = (cur + 1) % CYCLE_PHASES.length;
    cycleTime = CYCLE_PHASES[next].start + 22; // land cleanly inside the new phase
    return CYCLE_PHASES[next].label;
  }

  function update(dt, simTime, cameraPos, renderDistance = 500) {
    cycleTime = (cycleTime + dt) % cycleDuration;
    const idx = getPhaseForTime(cycleTime);
    const ph = CYCLE_PHASES[idx];
    const nextIdx = (idx + 1) % CYCLE_PHASES.length;
    const prevIdx = (idx - 1 + CYCLE_PHASES.length) % CYCLE_PHASES.length;

    const pCur = PALETTES[ph.name];
    const pPrev = PALETTES[CYCLE_PHASES[prevIdx].name];
    const pNext = PALETTES[CYCLE_PHASES[nextIdx].name];

    const localT = cycleTime - ph.start;
    const dur = ph.end - ph.start;
    const blendIn = 22.0; // smooth 22 s transition across phase boundary

    let palFrom = pCur;
    let palTo = pCur;
    let blend = 0.0;
    if (localT < blendIn) {
      palFrom = pPrev;
      palTo = pCur;
      blend = localT / blendIn;
      blend = blend * blend * (3.0 - 2.0 * blend);
    }

    const mixCol = (target, key) => {
      _cA.setHex(palFrom[key]);
      _cB.setHex(palTo[key]);
      target.copy(_cA).lerp(_cB, blend);
    };

    mixCol(skyUniforms.uZenith.value, 'zenith');
    mixCol(skyUniforms.uMid.value, 'mid');
    mixCol(skyUniforms.uHorizon.value, 'horizon');
    mixCol(skyUniforms.uGround.value, 'ground');
    mixCol(out.fogColor, 'fog');
    mixCol(out.sunColor, 'sun');
    mixCol(out.hemiSky, 'hemiSky');
    mixCol(out.hemiGround, 'hemiGround');

    const mixNum = (key) => palFrom[key] + (palTo[key] - palFrom[key]) * blend;
    out.sunIntensity = mixNum('sunInt');
    out.hemiIntensity = mixNum('hemiInt');
    out.ambientIntensity = mixNum('ambInt');
    out.exposure = mixNum('exposure');
    out.envIntensity = mixNum('envInt');
    out.wetFactor = mixNum('wet');
    out.snowFactor = mixNum('snow');
    out.birdFactor = mixNum('birds');
    skyUniforms.uCloudAmt.value = mixNum('cloud');

    // Keep dry clear road during Dawn, Day, Sunset, Evening, Night!
    // Force exact zero when target is dry and past first transition
    if (pCur.wet === 0 && pPrev.wet === 0) out.wetFactor = 0;
    if (pCur.snow === 0 && pPrev.snow === 0) out.snowFactor = 0;

    // Scale fog smoothly with chosen render distance (250 m / 500 m / 1000 m)
    const distScale = 500.0 / Math.max(200, renderDistance);
    out.fogDensity = 0.00175 * mixNum('fogMult') * Math.pow(distScale, 0.72);

    // Sun arc from Sunrise (east/+X) -> Day (overhead) -> Sunset (west/-X, forward-left horizon)
    // Map [0..600s] cleanly into visible arc in front/side of the highway (-Z)!
    let sunU = 0.0;
    let sunVis = 0.0;
    if (cycleTime < 610) {
      sunU = THREE.MathUtils.clamp(cycleTime / 580.0, 0, 1);
      sunVis = 1.0 - THREE.MathUtils.smoothstep(cycleTime, 560, 610);
    }
    const sunElev = Math.sin(sunU * Math.PI) * 0.72 + 0.04;
    const sunAz = (0.5 - sunU) * 1.65;
    _sunTmp.set(Math.sin(sunAz), sunElev, -Math.cos(sunAz)).normalize();
    out.sunDir.copy(_sunTmp);
    skyUniforms.uSunDir.value.copy(_sunTmp);
    skyUniforms.uSunColor.value.copy(out.sunColor);
    skyUniforms.uSunVis.value = sunVis * (1.0 - out.wetFactor * 0.78 - out.snowFactor * 0.65);

    // Moon arc visible cleanly during Evening, Midnight/Night & early Dawn!
    let moonVis = 0.0;
    let moonU = 0.5;
    if (cycleTime >= 540 && cycleTime <= 900) {
      moonU = THREE.MathUtils.clamp((cycleTime - 540) / 360.0, 0, 1);
      moonVis = THREE.MathUtils.smoothstep(cycleTime, 540, 620) * (1.0 - THREE.MathUtils.smoothstep(cycleTime, 845, 900));
    } else if (cycleTime < 45) {
      moonVis = 1.0 - THREE.MathUtils.smoothstep(cycleTime, 0, 45);
      moonU = 0.85;
    }
    _moonTmp.set(-0.32 + (moonU - 0.5) * 0.62, 0.30 + Math.sin(moonU * Math.PI) * 0.24, -0.86).normalize();
    skyUniforms.uMoonDir.value.copy(_moonTmp);
    skyUniforms.uMoonVis.value = moonVis;

    // 3 bright twinkling stars visible during Evening & Night!
    let starVis = 0.0;
    if (cycleTime >= 565 && cycleTime <= 890) {
      starVis = THREE.MathUtils.smoothstep(cycleTime, 565, 650) * (1.0 - THREE.MathUtils.smoothstep(cycleTime, 840, 890));
    } else if (cycleTime < 35) {
      starVis = 1.0 - THREE.MathUtils.smoothstep(cycleTime, 0, 35);
    }
    skyUniforms.uStarVis.value = starVis;

    // Active directional shadow light follows Sun during day, Moon at night, soft valley angle in rain/snow
    if (idx <= 2) out.lightDir.copy(_sunTmp);
    else if (idx === 4) out.lightDir.copy(_moonTmp);
    else out.lightDir.set(0.62, 0.44, -0.66).normalize();

    out.phaseIndex = idx;
    out.phaseName = ph.name;
    out.phaseLabel = ph.label;
    out.cycleTime = cycleTime;
    out.headlightsAuto = pCur.headlights;

    // Position sky dome centered on camera & scale past renderDistance so it never clips
    skyMesh.position.copy(cameraPos);
    const skyScale = Math.max(1.0, (renderDistance + 240) / 900);
    skyMesh.scale.setScalar(skyScale);
    skyUniforms.uTime.value = simTime;

    // Animate Sunset/Evening flying birds across the sky ahead of the truck
    birdsGroup.visible = out.birdFactor > 0.05;
    if (birdsGroup.visible) {
      birdsGroup.position.set(cameraPos.x, cameraPos.y, cameraPos.z);
      for (let i = 0; i < birds.length; i++) {
        const b = birds[i];
        const xSpan = 160;
        const bx = ((b.baseX + simTime * b.speed) % xSpan) - xSpan * 0.5;
        const by = b.baseY + Math.sin(simTime * 0.8 + b.phase) * 2.4;
        const bz = b.baseZ + Math.cos(simTime * 0.25 + b.phase) * 8.0;
        b.root.position.set(bx, by, bz);
        b.root.rotation.y = Math.PI * 0.5 + Math.sin(simTime * 0.2 + b.phase) * 0.1;
        const flap = Math.sin(simTime * b.flapFreq + b.phase) * 0.55;
        b.lw.rotation.z = flap;
        b.rw.rotation.z = -flap;
      }
    }

    // Update falling snowflakes (strictly active when snowFactor > 0.02!)
    snowMesh.visible = out.snowFactor > 0.02 && snowActiveCap > 0;
    if (snowMesh.visible) {
      snowUniforms.uTime.value = simTime;
      snowUniforms.uCameraPos.value.copy(cameraPos);
      snowMesh.count = Math.max(1, Math.round(snowActiveCap * THREE.MathUtils.clamp(out.snowFactor * 1.15, 0, 1)));
    }

    return out;
  }

  return {
    skyMesh,
    birdsGroup,
    snowMesh,
    state: out,
    setSnowCount,
    skipNextPhase,
    update,
  };
}
