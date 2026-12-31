import * as THREE from 'three';

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function markRingUpload(attr, startIdx, writeCount, capacity) {
  if (writeCount <= 0) return;
  const stride = attr.itemSize;
  if (
    typeof attr.clearUpdateRanges === 'function' &&
    typeof attr.addUpdateRange === 'function'
  ) {
    attr.clearUpdateRanges();
    const firstChunk = Math.min(writeCount, capacity - startIdx);
    attr.addUpdateRange(startIdx * stride, firstChunk * stride);
    if (writeCount > firstChunk) {
      attr.addUpdateRange(0, (writeCount - firstChunk) * stride);
    }
  }
  attr.needsUpdate = true;
}

const SPRAY_VERT = /* glsl */ `
  attribute vec3 aSpawnPos;
  attribute vec3 aSpawnVel;
  attribute vec4 aBirth; // x=birthTime, y=life, z=groundY, w=drag
  attribute vec4 aStyle; // x=baseSize, y=isMist (0=drop, 1=mist), z=rotSeed, w=gravity

  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vNormAge;
  varying float vIsMist;
  varying float vRotSeed;
  varying float vGroundFade;
  varying float vCamFade;

  void main() {
    float age = uTime - aBirth.x;
    float life = max(aBirth.y, 0.001);

    if (aBirth.x < -50.0 || age < 0.0 || age >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vUv = vec2(0.0);
      vWorldPos = vec3(0.0);
      vNormAge = 1.0;
      vIsMist = 0.0;
      vRotSeed = 0.0;
      vGroundFade = 0.0;
      vCamFade = 0.0;
      return;
    }

    float normAge = clamp(age / life, 0.0, 1.0);
    float k = aBirth.w;
    float gravity = aStyle.w;
    float baseSize = aStyle.x;
    float isMist = aStyle.y;
    vec3 gVec = vec3(0.0, -gravity, 0.0);

    float dTerm;
    float gTerm;
    vec3 instVel;
    if (k > 0.001) {
      float ekt = exp(-k * age);
      dTerm = (1.0 - ekt) / k;
      gTerm = (age - dTerm) / k;
      instVel = aSpawnVel * ekt + (gVec / k) * (1.0 - ekt);
    } else {
      dTerm = age;
      gTerm = 0.5 * age * age;
      instVel = aSpawnVel + gVec * age;
    }

    vec3 rawPos = aSpawnPos + aSpawnVel * dTerm + gVec * gTerm;
    float groundY = aBirth.z;
    float floorPad = (isMist > 0.5) ? 0.05 : 0.015;
    vec3 centerPos = vec3(rawPos.x, max(rawPos.y, groundY + floorPad), rawPos.z);

    float groundFade = (isMist > 0.5)
      ? smoothstep(-0.22, 0.02, rawPos.y - groundY)
      : smoothstep(-0.08, 0.01, rawPos.y - groundY);

    vec3 toCamVec = cameraPosition - centerPos;
    float distToCam = length(toCamVec);
    vec3 toCam = distToCam > 0.001 ? (toCamVec / distToCam) : vec3(0.0, 0.0, 1.0);

    vec3 worldOffset;
    if (isMist > 0.5) {
      // Delicate small misty veil puff (NOT huge opaque cotton balls!)
      vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      float angle = aStyle.z * 6.2831853 + (aStyle.z - 0.5) * age * 1.4;
      float cs = cos(angle);
      float sn = sin(angle);
      float sizeNow = baseSize * mix(0.65, 1.65, sqrt(normAge));
      vec2 p = position.xy * sizeNow;
      vec2 rp = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
      worldOffset = camRight * rp.x + camUp * rp.y;
    } else {
      // Crisp small water fleck / droplet (matches Image 4 right panel!)
      float spd = length(instVel);
      vec3 dir = spd > 0.05 ? (instVel / spd) : vec3(0.0, -1.0, 0.0);
      vec3 side = cross(dir, toCam);
      float sLen = length(side);
      side = sLen > 0.001
        ? (side / sLen)
        : normalize(cross(dir, abs(dir.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0)));

      // Subtle motion stretch only when moving quickly so close-up droplets look round & crisp
      float stretch = clamp(1.05 + spd * 0.14, 1.05, 2.35);
      worldOffset = side * (position.x * baseSize) + dir * (position.y * baseSize * stretch);
    }

    vec3 worldPos = centerPos + worldOffset;
    vUv = uv;
    vWorldPos = worldPos;
    vNormAge = normAge;
    vIsMist = isMist;
    vRotSeed = aStyle.z;
    vGroundFade = groundFade;
    vCamFade = smoothstep(0.65, 1.8, distToCam);

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPRAY_FRAG = /* glsl */ `
  uniform vec3 uTaillightPos[2];
  uniform vec3 uTaillightDir[2];
  uniform float uTaillightIntensity;
  uniform float uTaillightTintStrength;
  uniform vec3 uHeadlightPos[2];
  uniform vec3 uHeadlightDir[2];
  uniform float uHeadlightOn[2];
  uniform float uSprayIntensity;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vNormAge;
  varying float vIsMist;
  varying float vRotSeed;
  varying float vGroundFade;
  varying float vCamFade;

  void main() {
    float alpha = 0.0;
    vec3 baseCol;

    if (vIsMist > 0.5) {
      // Very sheer, delicate airy water-mist haze (never builds solid opaque clouds!)
      vec2 p = vUv * 2.0 - 1.0;
      float r2 = dot(p, p);
      if (r2 > 1.0) discard;

      float radial = exp(-r2 * 5.2) * (1.0 - smoothstep(0.55, 1.0, r2));
      float fadeIn = smoothstep(0.0, 0.16, vNormAge);
      float fadeOut = 1.0 - smoothstep(0.24, 1.0, vNormAge);
      alpha = radial * fadeIn * fadeOut * 0.052 * uSprayIntensity;
      baseCol = vec3(0.76, 0.81, 0.86);
    } else {
      // Crisp bright white/cool-grey droplet fleck (exact Image 4 look!)
      vec2 p = (vUv - 0.5) * 2.0;
      float r2 = dot(p, p);
      if (r2 > 1.0) discard;

      float core = 1.0 - smoothstep(0.10, 0.90, r2);
      float fadeIn = smoothstep(0.0, 0.04, vNormAge);
      float fadeOut = 1.0 - smoothstep(0.42, 1.0, vNormAge);
      alpha = core * fadeIn * fadeOut * 0.78 * uSprayIntensity;
      baseCol = vec3(0.86, 0.90, 0.94);
    }

    alpha *= vGroundFade * vCamFade;
    if (alpha < 0.003) discard;

    // Gentle, realistic red taillight kiss ONLY within ~2.4 m behind the tail lamps!
    float redGlow = 0.0;
    for (int i = 0; i < 2; i++) {
      vec3 toP = vWorldPos - uTaillightPos[i];
      float d = length(toP);
      if (d < 2.6) {
        vec3 dirP = toP / max(d, 0.001);
        float cone = smoothstep(0.25, 0.88, dot(dirP, normalize(uTaillightDir[i])));
        float fall = (1.0 - smoothstep(0.3, 2.6, d));
        redGlow += cone * fall * fall;
      }
    }
    float tailMix = clamp(redGlow * uTaillightIntensity * 0.18 * uTaillightTintStrength, 0.0, 0.42);
    vec3 finalCol = mix(baseCol, vec3(0.95, 0.28, 0.24), tailMix);

    // Subtle cool-warm glint on front droplets crossing headlight edge
    float hlGlow = 0.0;
    for (int i = 0; i < 2; i++) {
      if (uHeadlightOn[i] > 0.5) {
        vec3 toP = vWorldPos - uHeadlightPos[i];
        float d = length(toP);
        if (d > 0.2 && d < 6.0) {
          float cone = smoothstep(0.75, 0.95, dot(toP / d, normalize(uHeadlightDir[i])));
          hlGlow += cone * (1.0 - smoothstep(1.0, 6.0, d));
        }
      }
    }
    finalCol = mix(finalCol, vec3(1.0, 0.96, 0.86), clamp(hlGlow * 0.30, 0.0, 0.35));

    if (uFogDensity > 0.0) {
      float camDist = length(cameraPosition - vWorldPos);
      float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
      finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 1.0));
    }

    gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.85));
  }
`;

export function createWheelSpray(scene, settings) {
  const maxCount = Math.max(0, Math.round(settings.sprayCount ?? 950));
  const enabled = Boolean(settings.wheelSpray && settings.wetSurfaces && maxCount > 0);
  const mistRatio = THREE.MathUtils.clamp(settings.sprayMistRatio ?? 0.18, 0.0, 1.0);
  const baseGravity = settings.sprayGravity ?? 9.8;
  const minLife = settings.sprayMinLife ?? 0.45;
  const maxLife = settings.sprayMaxLife ?? 0.85;

  const baseGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
  const spawnPosArr = new Float32Array(maxCount * 3);
  const spawnVelArr = new Float32Array(maxCount * 3);
  const birthArr = new Float32Array(maxCount * 4);
  const styleArr = new Float32Array(maxCount * 4);

  for (let i = 0; i < maxCount; i++) {
    birthArr[i * 4] = -100.0;
    birthArr[i * 4 + 1] = 1.0;
    birthArr[i * 4 + 2] = 0.0;
    birthArr[i * 4 + 3] = 0.6;
  }

  const aSpawnPos = new THREE.InstancedBufferAttribute(spawnPosArr, 3);
  const aSpawnVel = new THREE.InstancedBufferAttribute(spawnVelArr, 3);
  const aBirth = new THREE.InstancedBufferAttribute(birthArr, 4);
  const aStyle = new THREE.InstancedBufferAttribute(styleArr, 4);

  aSpawnPos.setUsage(THREE.DynamicDrawUsage);
  aSpawnVel.setUsage(THREE.DynamicDrawUsage);
  aBirth.setUsage(THREE.DynamicDrawUsage);
  aStyle.setUsage(THREE.DynamicDrawUsage);

  baseGeo.setAttribute('aSpawnPos', aSpawnPos);
  baseGeo.setAttribute('aSpawnVel', aSpawnVel);
  baseGeo.setAttribute('aBirth', aBirth);
  baseGeo.setAttribute('aStyle', aStyle);

  const uniforms = {
    uTime: { value: 0 },
    uTaillightPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uTaillightDir: { value: [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] },
    uTaillightIntensity: { value: 1.35 },
    uTaillightTintStrength: { value: settings.sprayTaillightTint ?? 0.50 },
    uHeadlightPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uHeadlightDir: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
    uHeadlightOn: { value: [0, 0] },
    uSprayIntensity: { value: settings.sprayIntensity ?? 1.0 },
    uFogColor: { value: new THREE.Color(settings.fog ? (settings.fogColor ?? 0x7c8a99) : 0x000000) },
    uFogDensity: { value: settings.fog ? (settings.fogDensity ?? 0.00205) : 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SPRAY_VERT,
    fragmentShader: SPRAY_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.InstancedMesh(baseGeo, material, maxCount);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  mesh.userData.skipAONormal = true;
  mesh.visible = enabled;

  const identity = new THREE.Matrix4();
  for (let i = 0; i < maxCount; i++) {
    mesh.setMatrixAt(i, identity);
  }
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);

  const rand = createRng(618033);
  const wheelAccum = [0, 0, 0, 0];
  let cursor = 0;

  function reset() {
    for (let i = 0; i < maxCount; i++) birthArr[i * 4] = -100.0;
    for (let w = 0; w < 4; w++) wheelAccum[w] = 0;
    cursor = 0;
    if (typeof aBirth.clearUpdateRanges === 'function') aBirth.clearUpdateRanges();
    aBirth.needsUpdate = true;
  }

  function update(dt, elapsed, { speed, wheelContacts, taillightStates, headlightStates, wetFactor = 1.0, snowFactor = 0.0 }) {
    uniforms.uTime.value = elapsed;

    if (taillightStates && taillightStates.length >= 2) {
      let maxInt = 0;
      for (let i = 0; i < 2; i++) {
        uniforms.uTaillightPos.value[i].copy(taillightStates[i].position);
        uniforms.uTaillightDir.value[i].copy(taillightStates[i].direction);
        if (taillightStates[i].intensity > maxInt) maxInt = taillightStates[i].intensity;
      }
      uniforms.uTaillightIntensity.value = maxInt;
    }

    if (headlightStates && headlightStates.length >= 2) {
      for (let i = 0; i < 2; i++) {
        uniforms.uHeadlightPos.value[i].copy(headlightStates[i].position);
        uniforms.uHeadlightDir.value[i].copy(headlightStates[i].direction);
        uniforms.uHeadlightOn.value[i] = headlightStates[i].enabled ? 1.0 : 0.0;
      }
    }

    const surfaceActive = Math.max(wetFactor, snowFactor);
    if (!enabled || surfaceActive < 0.08 || !wheelContacts || wheelContacts.length === 0) return;

    const absSpeed = Math.abs(speed);
    if (absSpeed <= 0.15) {
      for (let w = 0; w < 4; w++) wheelAccum[w] = 0;
      return;
    }

    const speedNorm = THREE.MathUtils.clamp((absSpeed - 0.15) / 18.0, 0.0, 1.0);
    const dirSign = speed >= 0 ? 1.0 : -1.0;
    // Crisp sparse spray density matching Image 4 right panel (never thick solid plumes!)
    const baseRate = (18.0 + 215.0 * Math.pow(speedNorm, 1.25)) * surfaceActive;

    const startCursor = cursor;
    let totalWritten = 0;

    for (let w = 0; w < wheelContacts.length; w++) {
      const wc = wheelContacts[w];
      const wheelRate = baseRate * (wc.isDual ? 1.45 : 0.70);
      wheelAccum[w] += wheelRate * dt;
      let emitCount = Math.floor(wheelAccum[w]);
      wheelAccum[w] -= emitCount;
      emitCount = Math.min(emitCount, 42);

      const backX = -wc.forward.x * dirSign;
      const backY = -wc.forward.y * dirSign;
      const backZ = -wc.forward.z * dirSign;
      const rightX = wc.right.x;
      const rightZ = wc.right.z;
      const groundY = wc.contactPos.y;

      for (let k = 0; k < emitCount; k++) {
        const slot = cursor;
        cursor = (cursor + 1) % maxCount;
        totalWritten++;

        const isMist = rand() < mistRatio ? 1.0 : 0.0;
        const life = minLife + rand() * (maxLife - minLife);
        const birthTime = elapsed - rand() * dt;

        // Birth tightly along rear tyre tread & mudflap lower edge (matches Image 4!)
        const latOff = (rand() * 2.0 - 1.0) * (wc.halfWidth * 1.15);
        const backOff = 0.16 + rand() * 0.24;
        const upOff = isMist > 0.5 ? (0.08 + rand() * 0.18) : (0.02 + rand() * 0.18);

        const s3 = slot * 3;
        const s4 = slot * 4;

        spawnPosArr[s3] = wc.contactPos.x + rightX * latOff + backX * backOff;
        spawnPosArr[s3 + 1] = groundY + upOff;
        spawnPosArr[s3 + 2] = wc.contactPos.z + rightZ * latOff + backZ * backOff;

        // Outward fan angle + low arc (stays below/around bumper height just like Image 4)
        const sideSign = latOff >= 0 ? 1.0 : -1.0;
        const latSpread =
          sideSign * (0.15 + rand() * 0.95) * (0.35 + 0.65 * speedNorm) +
          (rand() * 2.0 - 1.0) * 0.45;

        let worldBackSpeed;
        let upSpeed;
        let drag;
        let gravity;
        let baseSize;

        if (isMist > 0.5) {
          worldBackSpeed = (0.05 + rand() * 0.18) * absSpeed;
          upSpeed = (0.55 + 1.15 * speedNorm) * (0.65 + rand() * 0.55);
          drag = 1.65 + rand() * 0.85;
          gravity = 3.2 + rand() * 1.8;
          baseSize = 0.18 + rand() * 0.16; // small sheer wispy puffs, NOT giant cotton balls!
        } else {
          // Small sharp white-grey droplets slinging cleanly off the spinning tread
          worldBackSpeed = (0.14 + rand() * 0.28) * absSpeed;
          upSpeed = (0.85 + 2.35 * Math.pow(speedNorm, 0.85)) * (0.45 + rand() * 0.72);
          drag = 0.55 + rand() * 0.40;
          gravity = baseGravity * (0.95 + rand() * 0.30);
          baseSize = 0.016 + rand() * 0.022; // crisp tiny water flecks!
        }

        spawnVelArr[s3] = backX * worldBackSpeed + rightX * latSpread;
        spawnVelArr[s3 + 1] = Math.max(0.10, backY * worldBackSpeed + upSpeed);
        spawnVelArr[s3 + 2] = backZ * worldBackSpeed + rightZ * latSpread;

        birthArr[s4] = birthTime;
        birthArr[s4 + 1] = life;
        birthArr[s4 + 2] = groundY;
        birthArr[s4 + 3] = drag;

        styleArr[s4] = baseSize;
        styleArr[s4 + 1] = isMist;
        styleArr[s4 + 2] = rand();
        styleArr[s4 + 3] = gravity;
      }
    }

    if (totalWritten > 0) {
      markRingUpload(aSpawnPos, startCursor, Math.min(totalWritten, maxCount), maxCount);
      markRingUpload(aSpawnVel, startCursor, Math.min(totalWritten, maxCount), maxCount);
      markRingUpload(aBirth, startCursor, Math.min(totalWritten, maxCount), maxCount);
      markRingUpload(aStyle, startCursor, Math.min(totalWritten, maxCount), maxCount);
    }
  }

  function setIntensity(val) {
    uniforms.uSprayIntensity.value = Math.max(0, val);
  }

  return { mesh, maxCount, reset, setIntensity, update };
}
