import * as THREE from 'three';
import { CHUNK_LENGTH, sampleRoad, getApronExtraRight } from './roadMath.js';
import { buildInstancedSnowPeaks, createBoulderGeometry, buildChunkBoulders } from './instancing.js';

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function hash2(ix, iy) {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2.0 - 1.0;
}

function hash2Periodic(ix, iy, px, py) {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  return hash2(wx + 17.3, wy + 53.7);
}

function valueNoisePeriodic(x, y, px, py) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2Periodic(ix, iy, px, py);
  const b = hash2Periodic(ix + 1, iy, px, py);
  const c = hash2Periodic(ix, iy + 1, px, py);
  const d = hash2Periodic(ix + 1, iy + 1, px, py);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2.0 - 1.0;
}

function ridgeOctave(x, y, sharpness = 2.0) {
  const r = 1.0 - Math.abs(valueNoise2D(x, y));
  return Math.pow(Math.max(0.0, r), sharpness);
}

function ridgePeriodic(x, y, px, py, sharpness = 2.0) {
  const r = 1.0 - Math.abs(valueNoisePeriodic(x, y, px, py));
  return Math.pow(Math.max(0.0, r), sharpness);
}

function fbm2D(x, y) {
  return (
    valueNoise2D(x * 0.08, y * 0.08) * 0.50 +
    valueNoise2D(x * 0.19 + 11.4, y * 0.19 - 7.2) * 0.28 +
    valueNoise2D(x * 0.41 - 5.1, y * 0.41 + 19.3) * 0.14 +
    valueNoise2D(x * 0.83 + 23.7, y * 0.83 + 3.8) * 0.08
  );
}

function layeredRidgeDisplacement(s, elev) {
  const macro = ridgeOctave(s * 0.036 + elev * 0.014, elev * 0.044 - s * 0.012, 1.85);
  const wx = s + (macro - 0.5) * 4.5;
  const wy = elev + (macro - 0.5) * 3.0;
  const midRaw = ridgeOctave(wx * 0.092 - wy * 0.052, wy * 0.112 + wx * 0.046, 2.2);
  const mid = midRaw * (0.45 + 0.55 * macro);
  const smallRaw = ridgeOctave(wx * 0.24 + wy * 0.13, wy * 0.26 - wx * 0.11, 2.4);
  const small = smallRaw * (0.35 + 0.65 * midRaw);
  const crackLine = ridgeOctave(wx * 0.19 - wy * 0.035, wy * 0.08 + wx * 0.025, 1.4);
  const crackMask = Math.pow(Math.max(0.0, (crackLine - 0.60) / 0.40), 1.8);
  const strataPhase = elev * 0.58 + s * 0.035 + macro * 1.4;
  const strata = Math.sin(strataPhase) + 0.32 * Math.sin(strataPhase * 2.1 + 0.9);

  return {
    heightDisp:
      (macro - 0.46) * 6.5 +
      (mid - 0.33) * 2.5 +
      (small - 0.24) * 1.1 +
      strata * 0.48 -
      crackMask * 1.55,
    lateralDisp:
      (macro - 0.48) * 1.75 +
      (mid - 0.32) * 0.68 +
      (small - 0.22) * 0.30 +
      strata * 0.16 -
      crackMask * 0.42,
  };
}

/**
 * Generates seamless tileable stratified Himalayan cliff maps matching Image 3 (117125.jpg):
 * - albedo map (sRGB): warm taupe, grey-brown, cool granite, dark shale bedding fractures,
 *   pale mineral veins & weathered ochre staining.
 * - normalMap (linear): sharp layered horizontal bedding planes & diagonal rock crevices.
 * - roughnessMap (linear): natural damp matte-satin stone (0.52..0.86) — zero plastic tin sparkle!
 */
function createRockTextureSet(size = 512, wet = true) {
  const total = size * size;
  const heights = new Float32Array(total);
  const albedoData = new Uint8Array(total * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      // Warp UVs slightly for natural crooked bedding strata (diagonal + horizontal like Image 3!)
      const warpX = u + valueNoisePeriodic(u * 4, v * 4, 4, 4) * 0.06;
      const warpY = v + valueNoisePeriodic(u * 4 + 3.1, v * 4 + 1.7, 4, 4) * 0.05;

      // Tilted layered sedimentary/granite bedding strata
      const strataCoord = warpY * 14.0 + warpX * 2.2;
      const strata =
        Math.sin(strataCoord * Math.PI * 2.0 * 0.5) * 0.42 +
        Math.sin(strataCoord * Math.PI * 2.0 * 1.15 + 1.2) * 0.26 +
        Math.sin(strataCoord * Math.PI * 2.0 * 2.3 - 0.5) * 0.12;

      // Horizontal bedding cleavage fissures + jagged diagonal fractures
      const bedCrackR = ridgePeriodic(u * 4, warpY * 14, 4, 14, 1.45);
      const bedCrack = Math.pow(Math.max(0.0, (bedCrackR - 0.72) / 0.28), 2.1);

      const diagCrackR = ridgePeriodic(warpX * 6 + warpY * 3, warpY * 6 - warpX * 2, 6, 6, 1.35);
      const diagCrack = Math.pow(Math.max(0.0, (diagCrackR - 0.74) / 0.26), 2.0);

      const fineCrackR = ridgePeriodic(warpX * 14, warpY * 14, 14, 14, 1.5);
      const fineCrack = Math.pow(Math.max(0.0, (fineCrackR - 0.76) / 0.24), 1.9);

      // Rock blockiness & mineral surface grain
      const macroVar = valueNoisePeriodic(u * 4 + 7.2, v * 4 + 2.9, 4, 4) * 0.5 + 0.5;
      const warmPatch = valueNoisePeriodic(u * 6 + 1.4, v * 6 + 5.1, 6, 6) * 0.5 + 0.5;
      const grain = valueNoisePeriodic(u * 28, v * 28, 28, 28) * 0.14 +
                    valueNoisePeriodic(u * 56, v * 56, 56, 56) * 0.08;

      const h = THREE.MathUtils.clamp(
        0.58 + strata * 0.20 + grain - bedCrack * 0.48 - diagCrack * 0.42 - fineCrack * 0.22,
        0.0,
        1.0
      );
      heights[idx] = h;

      // Rich photographic taupe / grey-brown / cool granite palette matching Image 3
      let r = 114 + macroVar * 32;
      let g = 107 + macroVar * 28;
      let b = 99 + macroVar * 22;

      // Subtle weathered warm ochre-tan iron staining patches
      const ochre = THREE.MathUtils.smoothstep(warmPatch, 0.48, 0.85) * 0.55;
      r = r * (1 - ochre) + 150 * ochre;
      g = g * (1 - ochre) + 128 * ochre;
      b = b * (1 - ochre) + 100 * ochre;

      // Lighter mineral edge highlights on raised rock strata shelves
      const shelfHi = THREE.MathUtils.smoothstep(h, 0.66, 0.90) * 0.24;
      r += 42 * shelfHi;
      g += 40 * shelfHi;
      b += 36 * shelfHi;

      // Deep dark charcoal crevices inside fractures
      const crevice = THREE.MathUtils.clamp(bedCrack * 0.95 + diagCrack * 0.85 + fineCrack * 0.55, 0.0, 1.0);
      const cDark = 1.0 - crevice * 0.66;
      r *= cDark;
      g *= cDark;
      b *= cDark * 1.02;

      // Slight darkening when wet from rain (still bright & legible in overcast light!)
      const wetTint = wet ? 0.86 : 1.0;
      const p4 = idx * 4;
      albedoData[p4] = Math.round(THREE.MathUtils.clamp(r * wetTint, 0, 255));
      albedoData[p4 + 1] = Math.round(THREE.MathUtils.clamp(g * wetTint, 0, 255));
      albedoData[p4 + 2] = Math.round(THREE.MathUtils.clamp(b * wetTint, 0, 255));
      albedoData[p4 + 3] = 255;
    }
  }

  const normalData = new Uint8Array(total * 4);
  const roughData = new Uint8Array(total * 4);
  const strength = 3.8;
  const sampleH = (ix, iy) => heights[(((iy % size) + size) % size) * size + (((ix % size) + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y + 1);
      const t = sampleH(x, y + 1);
      const tr = sampleH(x + 1, y + 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y - 1);
      const b = sampleH(x, y - 1);
      const br = sampleH(x + 1, y - 1);

      let nx = -((tr + 2 * r + br) - (tl + 2 * l + bl)) * strength;
      let ny = -((tl + 2 * t + tr) - (bl + 2 * b + br)) * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen; ny *= invLen; nz *= invLen;

      const idx = y * size + x;
      const p4 = idx * 4;
      normalData[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;

      // Damp matte-satin stone roughness (no glittering metallic speckle!)
      const h = heights[idx];
      const rough = wet
        ? THREE.MathUtils.clamp(0.84 - h * 0.34, 0.48, 0.88)
        : THREE.MathUtils.clamp(0.96 - h * 0.16, 0.78, 0.98);
      const rv = Math.round(rough * 255);
      roughData[p4] = rv; roughData[p4 + 1] = rv; roughData[p4 + 2] = rv; roughData[p4 + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true; map.anisotropy = 4; map.needsUpdate = true;

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = THREE.RepeatWrapping; normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.magFilter = THREE.LinearFilter; normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.generateMipmaps = true; normalMap.anisotropy = 4; normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping; roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.magFilter = THREE.LinearFilter; roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.generateMipmaps = true; roughnessMap.anisotropy = 4; roughnessMap.needsUpdate = true;

  return { map, normalMap, roughnessMap };
}

/**
 * Generates an alpha-tested RGBA radial Himalayan Deodar / Pine branch skirt texture
 * matching the drooping layered conifer silhouettes in Images 1, 2, and 3!
 */
function createPineBranchTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const rand = createRng(44109);

  // Subtle dark center stem ring
  ctx.fillStyle = '#1b281d';
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.08, 0, Math.PI * 2);
  ctx.fill();

  // 14 main radiating cedar boughs filled with fine dark-green feathered needles
  const boughCount = 14;
  for (let b = 0; b < boughCount; b++) {
    const baseAngle = (b / boughCount) * Math.PI * 2 + (rand() - 0.5) * 0.22;
    const bLen = size * (0.36 + rand() * 0.12);

    // Draw twig backbone
    const ex = cx + Math.cos(baseAngle) * bLen * 0.85;
    const ey = cy + Math.sin(baseAngle) * bLen * 0.85;
    ctx.strokeStyle = '#33281d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    // Cluster feathery needles along each bough & sub-twigs
    const steps = 22;
    for (let s = 2; s < steps; s++) {
      const t = s / steps;
      const bx = cx + Math.cos(baseAngle) * (bLen * t);
      const by = cy + Math.sin(baseAngle) * (bLen * t);
      const spread = (1.0 - t * 0.62) * (size * 0.095);

      for (let side = -1; side <= 1; side += 2) {
        const subAngle = baseAngle + side * (0.65 + (rand() - 0.5) * 0.35);
        const nLen = spread * (0.55 + rand() * 0.72);
        const shade = Math.floor(32 + t * 28 + rand() * 20);
        const r = Math.floor(shade * 0.66);
        const g = Math.floor(shade * 1.12);
        const bl = Math.floor(shade * 0.78);
        ctx.strokeStyle = `rgb(${r},${g},${bl})`;
        ctx.lineWidth = 2.6 + (1.0 - t) * 2.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(subAngle) * nLen, by + Math.sin(subAngle) * nLen);
        ctx.stroke();
      }
    }
  }

  // Extra inner needle fill for lush realistic silhouette
  for (let i = 0; i < 60; i++) {
    const a = rand() * Math.PI * 2;
    const rad = size * (0.04 + rand() * 0.20);
    const lx = cx + Math.cos(a) * rad;
    const ly = cy + Math.sin(a) * rad;
    const shade = 24 + Math.floor(rand() * 26);
    ctx.fillStyle = `rgb(${Math.floor(shade * 0.7)},${Math.floor(shade * 1.18)},${Math.floor(shade * 0.8)})`;
    ctx.beginPath();
    ctx.ellipse(lx, ly, 7 + rand() * 6, 4 + rand() * 3, a, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBarkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#3b2b1e';
  ctx.fillRect(0, 0, 64, 128);
  const rand = createRng(8813);
  for (let i = 0; i < 120; i++) {
    const x = rand() * 64;
    const y = rand() * 128;
    const w = 1 + rand() * 3;
    const h = 8 + rand() * 24;
    const v = 36 + Math.floor(rand() * 32);
    ctx.fillStyle = `rgb(${v + 12},${v + 2},${v - 8})`;
    ctx.fillRect(x, y, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Merges 7 drooping layered feathery branch skirts into a single BufferGeometry
 * (only ONE InstancedMesh draw call for all pine foliage per chunk!).
 */
function createMergedPineCrownGeometry() {
  const tiers = [
    { r: 2.95, y: 2.7, droop: 0.72, rot: 0.0 },
    { r: 2.65, y: 4.0, droop: 0.65, rot: 0.55 },
    { r: 2.30, y: 5.3, droop: 0.58, rot: 1.12 },
    { r: 1.92, y: 6.5, droop: 0.52, rot: 1.75 },
    { r: 1.50, y: 7.7, droop: 0.45, rot: 2.40 },
    { r: 1.08, y: 8.8, droop: 0.36, rot: 0.85 },
    { r: 0.62, y: 9.7, droop: 0.25, rot: 1.95 },
  ];

  const positions = [];
  const uvs = [];
  const indices = [];
  const radialSegs = 8;
  let vBase = 0;

  for (const tier of tiers) {
    // Center apex vertex
    positions.push(0, tier.y + tier.droop * 0.42, 0);
    uvs.push(0.5, 0.5);

    for (let i = 0; i <= radialSegs; i++) {
      const a = (i / radialSegs) * Math.PI * 2 + tier.rot;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const wave = Math.sin(i * 2.5 + tier.rot) * 0.14;
      positions.push(ca * tier.r, tier.y - tier.droop * 0.55 + wave, sa * tier.r);
      uvs.push(0.5 + ca * 0.48, 0.5 + sa * 0.48);

      if (i < radialSegs) {
        indices.push(vBase, vBase + 1 + i, vBase + 2 + i);
      }
    }
    vBase += 1 + (radialSegs + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeCliffOffsets(highRes) {
  if (!highRes) {
    return [-74, -56, -42, -31, -23, -17, -13, -10.2, -8.0, -6.5, -5.5, -4.9, -4.5, -4.2];
  }
  const offsets = [-4.2, -4.75];
  let d = -5.4;
  while (d >= -18.0) {
    offsets.push(Number(d.toFixed(2)));
    d -= 0.9;
  }
  offsets.push(-20.5, -24.0, -29.0, -36.0, -45.0, -58.0, -74.0);
  return offsets.sort((a, b) => a - b);
}

function createCrossedGrassGeometry() {
  const positions = [];
  const uvs = [];
  const specs = [
    { angle: 0, width: 0.28, height: 0.46 },
    { angle: Math.PI / 2, width: 0.28, height: 0.40 },
  ];
  for (const b of specs) {
    const hw = b.width * 0.5;
    const c = Math.cos(b.angle);
    const s = Math.sin(b.angle);
    positions.push(-hw * c, 0, -hw * s, hw * c, 0, hw * s, 0, b.height, 0);
    uvs.push(0, 0, 1, 0, 0.5, 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds dramatic towering snow-capped Himalayan mountain peaks matching Image 2 (117127.jpg)!
 * Dark rugged granite ridges poke cleanly through bright white snow fields on the upper peaks.
 */
function buildSnowPeaks(scene, settings) {
  if (!settings.snowPeaks) return null;
  const group = new THREE.Group();
  const rand = createRng(70821);

  const configs = [
    // Mid-distance jagged ridges towering across the valley right side & ahead
    { radius: 290, height: 175, count: 14, tint: 0x4b535e, snowLineBase: 0.44, yBase: -35 },
    // Far high Himalayan snow peaks looming through the cool rain mist
    { radius: 440, height: 260, count: 18, tint: 0x56606d, snowLineBase: 0.36, yBase: -45 },
  ];

  for (const cfg of configs) {
    for (let i = 0; i < cfg.count; i++) {
      // Spread densely around the forward horizon (-Z) and valley side (+X)
      const angle = -Math.PI * 0.32 + (i / (cfg.count - 1)) * Math.PI * 1.48;
      const dist = cfg.radius + (rand() - 0.5) * 65;
      const px = Math.cos(angle) * dist;
      const pz = -Math.sin(angle) * dist;
      const peakH = cfg.height * (0.72 + rand() * 0.58);
      const baseR = peakH * (0.78 + rand() * 0.32);

      const geo = new THREE.ConeGeometry(baseR, peakH, 14, 10);
      const pos = geo.attributes.position;
      const nAttr = [];

      // First sculpt rugged alpine ridges & peaks
      for (let v = 0; v < pos.count; v++) {
        let vx = pos.getX(v);
        let vy = pos.getY(v);
        let vz = pos.getZ(v);
        const hNorm = (vy + peakH * 0.5) / peakH;
        const n = fbm2D(vx * 0.045 + i * 7.1, vz * 0.045 - i * 3.7);
        const ridge = ridgeOctave(vx * 0.028 + i * 4.3, vz * 0.028 - i * 2.1, 1.8) - 0.4;
        const radScale = 1.0 + n * 0.32 * (1.0 - hNorm * 0.42) + ridge * 0.25;
        vx *= radScale;
        vz *= radScale;
        if (hNorm < 0.99) {
          vy += ridge * 18.0 * (1.0 - Math.abs(hNorm - 0.5));
        }
        pos.setXYZ(v, vx, vy, vz);
        nAttr.push(hNorm, n);
      }

      geo.computeVertexNormals();
      const norm = geo.attributes.normal;
      const colors = new Float32Array(pos.count * 3);
      const tmp = new THREE.Color();
      const rockC = new THREE.Color(cfg.tint);
      const snowC = new THREE.Color(0xf2f6fa);

      // Slope- + altitude-aware snow mask so vertical rock crags poke out of crisp white snow caps!
      for (let v = 0; v < pos.count; v++) {
        const hNorm = nAttr[v * 2];
        const n = nAttr[v * 2 + 1];
        const ny = norm.getY(v);
        const snowThresh = cfg.snowLineBase + n * 0.14 + (0.65 - ny) * 0.32;
        const snowMix = THREE.MathUtils.smoothstep(hNorm, snowThresh - 0.08, snowThresh + 0.10);
        tmp.copy(rockC).lerp(snowC, snowMix);
        colors[v * 3] = tmp.r; colors[v * 3 + 1] = tmp.g; colors[v * 3 + 2] = tmp.b;
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      const peak = new THREE.Mesh(geo, mat);
      peak.position.set(px, cfg.yBase + peakH * 0.5, pz);
      peak.rotation.y = rand() * Math.PI * 2;
      group.add(peak);
    }
  }
  scene.add(group);
  return group;
}

export function createCliffs(scene, settings) {
  const highRes = Boolean(settings.cliffHighRes);
  const useDisp = Boolean(settings.cliffDisplacement);
  const dispScale = settings.cliffDisplacementScale ?? 0.88;
  const isWet = Boolean(settings.wetSurfaces);

  const cliffOffsets = makeCliffOffsets(highRes);
  const cliffCols = cliffOffsets.length;
  const cliffSegs = highRes ? 32 : 10;

  const valleyOffsets = [-4.6, 4.2, 5.2, 8.5, 16, 29, 48, 76, 120, 175];
  const valleyCols = valleyOffsets.length;
  const valleySegs = 8;

  const cliffArcDist = new Float32Array(cliffCols);
  for (let j = cliffCols - 2; j 
