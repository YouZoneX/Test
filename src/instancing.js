import * as THREE from 'three';

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Replaces the 32 separate Himalayan peak meshes with ONE InstancedMesh draw call.
 */
export function buildInstancedSnowPeaks(scene, settings) {
  if (!settings.snowPeaks) return null;
  const rand = createRng(70821);
  const totalPeaks = 32;

  const geo = new THREE.ConeGeometry(1.0, 1.0, 14, 9);
  const pos = geo.attributes.position;
  const nArr = new Float32Array(pos.count);
  for (let v = 0; v < pos.count; v++) {
    const vx = pos.getX(v);
    const vy = pos.getY(v);
    const vz = pos.getZ(v);
    const hNorm = vy + 0.5;
    const ridge = Math.sin(vx * 7.2 + vz * 5.4) * 0.16 + Math.cos(vz * 9.1 - vx * 4.3) * 0.10;
    const s = 1.0 + ridge * (1.0 - hNorm * 0.45);
    pos.setXYZ(v, vx * s, vy, vz * s);
    nArr[v] = hNorm;
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const rockC = new THREE.Color(0x4b535e);
  const snowC = new THREE.Color(0xf2f6fa);
  const tmp = new THREE.Color();
  for (let v = 0; v < pos.count; v++) {
    const hNorm = nArr[v];
    const ny = norm.getY(v);
    const thresh = 0.42 + (0.65 - ny) * 0.28;
    const mixAmt = THREE.MathUtils.smoothstep(hNorm, thresh - 0.10, thresh + 0.10);
    tmp.copy(rockC).lerp(snowC, mixAmt);
    colors[v * 3] = tmp.r;
    colors[v * 3 + 1] = tmp.g;
    colors[v * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, totalPeaks);
  mesh.frustumCulled = false; // Horizon ring translates/scales around player camera
  const dummy = new THREE.Object3D();
  const instTint = new THREE.Color();

  const configs = [
    { radius: 290, height: 175, count: 14, yBase: -35 },
    { radius: 440, height: 260, count: 18, yBase: -45 },
  ];
  let idx = 0;
  for (const cfg of configs) {
    for (let i = 0; i < cfg.count; i++) {
      const angle = -Math.PI * 0.32 + (i / (cfg.count - 1)) * Math.PI * 1.48;
      const dist = cfg.radius + (rand() - 0.5) * 65;
      const peakH = cfg.height * (0.72 + rand() * 0.58);
      const baseR = peakH * (0.78 + rand() * 0.32);
      dummy.position.set(Math.cos(angle) * dist, cfg.yBase + peakH * 0.5, -Math.sin(angle) * dist);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(baseR, peakH, baseR);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
      const shade = 0.90 + rand() * 0.18;
      instTint.setRGB(shade, shade * 1.02, shade * 1.04);
      mesh.setColorAt(idx, instTint);
      idx++;
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  return mesh;
}

/**
 * Shared boulder geometry for instanced roadside scree rocks inside cliffs.js chunks.
 * Includes a vertex color attribute so cliffMat (vertexColors: true) never renders black.
 */
export function createBoulderGeometry() {
  const geo = new THREE.IcosahedronGeometry(0.45, 1);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 0.80 + 0.35 * Math.abs(Math.sin(x * 5.3 + y * 3.7 + z * 4.1));
    pos.setXYZ(i, x * k, y * k * 0.72, z * k);
    const shade = THREE.MathUtils.clamp(0.76 + (y + 0.45) * 0.28, 0.68, 1.0);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade * 0.98;
    colors[i * 3 + 2] = shade * 0.95;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildChunkBoulders(k, sStart, chunkLen, sampleRoad, getApronExtraRight, boulderGeo, cliffMat, count) {
  if (!count || count <= 0) return null;
  const rand = createRng(k * 13001 + 4049);
  const mesh = new THREE.InstancedMesh(boulderGeo, cliffMat, count);
  mesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let placed = 0;
  for (let i = 0; i < count; i++) {
    const s = sStart + rand() * chunkLen;
    const sample = sampleRoad(s);
    const leftSide = rand() < 0.78;
    if (!leftSide && getApronExtraRight(s) > 1.5) continue;
    const lat = leftSide ? (-4.85 - rand() * 1.9) : (4.85 + rand() * 1.1);
    const sc = 0.45 + rand() * 1.25;
    dummy.position.copy(sample.point).addScaledVector(sample.right, lat);
    dummy.position.y -= 0.08 * sc;
    dummy.rotation.set(rand() * 3, rand() * 6, rand() * 3);
    dummy.scale.set(sc * (0.9 + rand() * 0.4), sc * 0.75, sc * (0.9 + rand() * 0.4));
    dummy.updateMatrix();
    mesh.setMatrixAt(placed++, dummy.matrix);
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Shared geometry & material created once for instanced roadside reflector cat-eyes (zero leak).
 */
export function createBarrierReflectorAssets() {
  const geo = new THREE.BoxGeometry(0.08, 0.14, 0.16);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffc83b,
    emissive: 0xff9f1a,
    emissiveIntensity: 0.9,
    roughness: 0.25,
    metalness: 0.2,
  });
  return { geo, mat };
}

export function buildChunkBarrierReflectors(sStart, chunkLen, count, sampleRoad, getApronExtraRight, roadHalfWidth, assets) {
  if (!count || count <= 0) return null;
  const mesh = new THREE.InstancedMesh(assets.geo, assets.mat, count);
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const basis = new THREE.Matrix4();
  const negT = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const s = sStart + (i + 0.5) * (chunkLen / count);
    const sample = sampleRoad(s);
    const off = roadHalfWidth - 0.36 + getApronExtraRight(s);
    dummy.position.copy(sample.point).addScaledVector(sample.right, off);
    dummy.position.y += 0.62;
    negT.copy(sample.tangent).negate();
    basis.makeBasis(sample.right, up, negT);
    dummy.quaternion.setFromRotationMatrix(basis);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Replaces 18 separate bird wing meshes in environment.js with ONE animated InstancedMesh.
 */
export function createInstancedBirds(count = 14) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, -0.32,  -1.0, 0, 0.14,  0, 0, 0.28,
    0, 0, -0.32,   0, 0, 0.28,    1.0, 0, 0.14,
  ], 3));
  geo.setAttribute('aWingSide', new THREE.Float32BufferAttribute([0, -1, 0, 0, 0, 1], 1));

  const seeds = new Float32Array(count * 4);
  const rand = createRng(5521);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = -55 + rand() * 110;
    seeds[i * 4 + 1] = 22 + rand() * 18;
    seeds[i * 4 + 2] = -75 - rand() * 105;
    seeds[i * 4 + 3] = rand() * Math.PI * 2;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));

  const uniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aWingSide;
      attribute vec4 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      void main() {
        float flap = sin(uTime * 5.6 + aSeed.w) * 0.55;
        vec3 p = position;
        p.y += abs(aWingSide) * flap;
        float x = mod(aSeed.x + uTime * 9.5 + 80.0, 160.0) - 80.0;
        float y = aSeed.y + sin(uTime * 0.8 + aSeed.w) * 2.4;
        float z = aSeed.z + cos(uTime * 0.25 + aSeed.w) * 8.0;
        vec3 wp = uCamPos + vec3(x, y, z) + p * (0.8 + 0.4 * fract(aSeed.w * 1.7));
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      void main() {
        gl_FragColor = vec4(0.085, 0.078, 0.102, 1.0);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const id = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, id);
  mesh.instanceMatrix.needsUpdate = true;

  return {
    mesh,
    update(simTime, camPos, visible) {
      mesh.visible = Boolean(visible);
      if (mesh.visible) {
        uniforms.uTime.value = simTime;
        uniforms.uCamPos.value.copy(camPos);
      }
    },
  };
}
