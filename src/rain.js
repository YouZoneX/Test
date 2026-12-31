import * as THREE from 'three';

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const RAIN_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aProps; // x=speedScale, y=lengthScale, z=widthScale, w=brightness

  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform vec3 uBoxSize;
  uniform vec3 uVelocity;
  uniform float uBaseLength;
  uniform float uBaseWidth;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vDistFade;
  varying float vBright;

  void main() {
    vUv = uv;
    vBright = aProps.w;

    vec3 vel = uVelocity * aProps.x;
    vec3 halfBox = uBoxSize * 0.5;

    // Wrap every streak strictly inside the box centered on cameraPos (GLSL mod is always >= 0)
    vec3 shifted = aOffset * uBoxSize + vel * uTime - uCameraPos + halfBox;
    vec3 rel = mod(shifted, uBoxSize) - halfBox;
    vec3 worldCenter = uCameraPos + rel;

    // Align streak along the exact wind-slanted falling direction and billboard around it
    vec3 dir = normalize(vel);
    vec3 toCamVec = uCameraPos - worldCenter;
    float distToCam = length(toCamVec);
    vec3 toCam = distToCam > 0.001 ? (toCamVec / distToCam) : vec3(0.0, 0.0, 1.0);

    vec3 side = cross(dir, toCam);
    float sideLen = length(side);
    side = sideLen > 0.001
      ? (side / sideLen)
      : normalize(cross(dir, abs(dir.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0)));

    float streakLen = uBaseLength * aProps.y;
    // Slight distance widening stops far streaks from disappearing between pixels
    float distWidthBoost = mix(1.0, 1.65, smoothstep(2.0, 22.0, distToCam));
    float streakWidth = uBaseWidth * aProps.z * distWidthBoost;

    vec3 worldPos = worldCenter + dir * (position.y * streakLen) + side * (position.x * streakWidth);
    vWorldPos = worldPos;

    // Fade close to lens (no screen-blocking blur) and smoothly toward the wrap box boundary
    float nearFade = smoothstep(0.65, 2.3, distToCam);
    float farFade = 1.0 - smoothstep(halfBox.x * 0.62, halfBox.x * 0.96, distToCam);
    vDistFade = nearFade * farFade;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  uniform vec3 uCameraPos;
  uniform vec3 uAmbientColor;
  uniform vec3 uHeadlightColor;
  uniform vec3 uHeadlightPos[2];
  uniform vec3 uHeadlightDir[2];
  uniform float uHeadlightOn[2];
  uniform float uHeadlightBoost;
  uniform float uHeadlightRange;
  uniform float uCosOuter;
  uniform float uCosInner;
  uniform vec3 uDhabaPos;
  uniform float uDhabaEnabled;
  uniform vec3 uDhabaColor;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vDistFade;
  varying float vBright;

  void main() {
    // Tapered sharp raindrop streak profile: thin glowing tail, brighter falling tip
    float across = abs(vUv.x - 0.5) * 2.0;
    float edgeMask = 1.0 - smoothstep(0.15, 1.0, across);
    float lengthMask = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.42, vUv.y);
    float tipAccent = mix(0.65, 1.25, vUv.y);
    float shape = edgeMask * lengthMask * tipAccent;

    if (shape * vDistFade < 0.005) discard;

    // Compute per-fragment lighting from both truck headlights so streaks brighten
    // naturally the instant they enter a beam cone (even mid-streak!)
    float headlightGlow = 0.0;
    vec3 viewToDrop = normalize(uCameraPos - vWorldPos);

    for (int k = 0; k < 2; k++) {
      if (uHeadlightOn[k] > 0.5) {
        vec3 toDrop = vWorldPos - uHeadlightPos[k];
        float d = length(toDrop);
        if (d > 0.15 && d < uHeadlightRange) {
          vec3 lDir = toDrop / d;
          float spotCos = dot(lDir, normalize(uHeadlightDir[k]));
          float cone = smoothstep(uCosOuter, uCosInner, spotCos);
          float atten = 1.0 / (1.0 + 0.075 * d + 0.011 * d * d);
          float rangeFade = 1.0 - smoothstep(uHeadlightRange * 0.62, uHeadlightRange, d);
          // Slight Mie forward-scatter glint when raindrops lie between truck and camera
          float fwdDot = max(dot(viewToDrop, -lDir), 0.0);
          float scatter = 1.0 + 0.6 * (fwdDot * fwdDot);
          headlightGlow += cone * atten * rangeFade * scatter;
        }
      }
    }

    // Subtle warm scatter around Pahad Dhaba's hanging bulbs
    float dhabaGlow = 0.0;
    if (uDhabaEnabled > 0.5) {
      float dd = length(vWorldPos - uDhabaPos);
      if (dd < 16.0) {
        dhabaGlow = (1.0 - smoothstep(2.0, 16.0, dd)) / (1.0 + 0.08 * dd * dd);
      }
    }

    vec3 ambCol = uAmbientColor;
    vec3 litCol =
      uHeadlightColor * (headlightGlow * uHeadlightBoost) +
      uDhabaColor * (dhabaGlow * 0.85);

    // AdditiveBlending computes: dst.rgb + src.rgb * src.a
    float litAlphaBoost = clamp(headlightGlow * 0.55 + dhabaGlow * 0.25, 0.0, 0.65);
    float alpha = clamp(shape * vDistFade * (0.34 * vBright + litAlphaBoost), 0.0, 0.88);

    gl_FragColor = vec4(ambCol + litCol, alpha);
  }
`;

export function createRain(scene, settings) {
  const count = Math.max(0, Math.round(settings.rainCount ?? 5000));
  const enabled = Boolean(settings.rain && count > 0);

  const boxW = settings.rainBoxWidth ?? 48.0;
  const boxH = settings.rainBoxHeight ?? 26.0;
  const fallSpeed = settings.rainFallSpeed ?? 28.0;
  const windX = settings.rainWindX ?? -9.5;
  const windZ = settings.rainWindZ ?? 4.2;

  const baseGeo = new THREE.PlaneGeometry(1, 1, 1, 1);

  const offsets = new Float32Array(count * 3);
  const props = new Float32Array(count * 4);
  const rand = createRng(99417);

  for (let i = 0; i < count; i++) {
    offsets[i * 3] = rand();
    offsets[i * 3 + 1] = rand();
    offsets[i * 3 + 2] = rand();

    props[i * 4] = 0.84 + rand() * 0.40;     // speed variation
    props[i * 4 + 1] = 0.72 + rand() * 0.72; // streak length variation
    props[i * 4 + 2] = 0.75 + rand() * 0.60; // streak width variation
    props[i * 4 + 3] = 0.55 + rand() * 0.45; // brightness seed
  }

  baseGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  baseGeo.setAttribute('aProps', new THREE.InstancedBufferAttribute(props, 4));

  const uniforms = {
    uTime: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uBoxSize: { value: new THREE.Vector3(boxW, boxH, boxW) },
    uVelocity: { value: new THREE.Vector3(windX, -fallSpeed, windZ) },
    uBaseLength: { value: 1.65 },
    uBaseWidth: { value: 0.020 },
    uAmbientColor: { value: new THREE.Color(0.76, 0.80, 0.86) },
    uHeadlightColor: { value: new THREE.Color(1.0, 0.86, 0.60) },
    uHeadlightPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uHeadlightDir: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
    uHeadlightOn: { value: [0, 0] },
    uHeadlightBoost: { value: settings.rainHeadlightGlow ?? 1.85 },
    uHeadlightRange: { value: settings.rainHeadlightRange ?? 48.0 },
    uCosOuter: { value: Math.cos(0.60) }, // slightly wider scatter cone than spotlight edge
    uCosInner: { value: Math.cos(0.16) },
    uDhabaPos: { value: new THREE.Vector3() },
    uDhabaEnabled: { value: settings.dhabaLights ? 1.0 : 0.0 },
    uDhabaColor: { value: new THREE.Color(1.0, 0.68, 0.32) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.InstancedMesh(baseGeo, material, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 25;
  mesh.userData.skipAONormal = true;
  mesh.visible = enabled;

  // Populate valid identity instance matrices
  const identity = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, identity);
  }
  mesh.instanceMatrix.needsUpdate = true;

  scene.add(mesh);

  return {
    mesh,
    count,
    setActiveCount(n) {
      mesh.count = Math.max(0, Math.min(count, Math.round(n)));
    },
    update(elapsed, cameraPos, headlightStates, dhabaPos, wetFactor = 1.0) {
      mesh.visible = Boolean(enabled && wetFactor > 0.04 && mesh.count > 0);
      if (!mesh.visible) return;
      uniforms.uAmbientColor.value.setRGB(0.76 * wetFactor, 0.80 * wetFactor, 0.86 * wetFactor);
      uniforms.uTime.value = elapsed;
      uniforms.uCameraPos.value.copy(cameraPos);

      if (headlightStates && headlightStates.length >= 2) {
        for (let k = 0; k < 2; k++) {
          uniforms.uHeadlightPos.value[k].copy(headlightStates[k].position);
          uniforms.uHeadlightDir.value[k].copy(headlightStates[k].direction);
          uniforms.uHeadlightOn.value[k] = headlightStates[k].enabled ? 1.0 : 0.0;
        }
      }

      if (dhabaPos) {
        uniforms.uDhabaPos.value.copy(dhabaPos);
      }
    },
  };
}
