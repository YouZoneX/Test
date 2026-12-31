import * as THREE from 'three';
import { CHUNK_LENGTH, sampleRoad, getApronExtraRight } from './roadMath.js';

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
  for (let j = cliffCols - 2; j >= 0; j--) {
    const bd0 = cliffOffsets[j + 1];
    const bd1 = cliffOffsets[j];
    const d0 = Math.max(0, -bd0 - 5.0);
    const d1 = Math.max(0, -bd1 - 5.0);
    const y0 = bd0 < -5.0 ? -0.1 + d0 * 0.96 + Math.pow(d0, 1.08) * 0.24 : -0.22;
    const y1 = bd1 < -5.0 ? -0.1 + d1 * 0.96 + Math.pow(d1, 1.08) * 0.24 : -0.22;
    cliffArcDist[j] = cliffArcDist[j + 1] + Math.hypot(bd1 - bd0, y1 - y0);
  }

  // Photographic-style stratified rock albedo + normal + roughness maps (Image 3!)
  const rockMaps = createRockTextureSet(highRes ? 512 : 256, isWet);
  const cliffMat = new THREE.MeshStandardMaterial({
    map: rockMaps.map,
    normalMap: settings.cliffNormalMap ? rockMaps.normalMap : null,
    normalScale: new THREE.Vector2(settings.cliffNormalScale ?? 1.15, settings.cliffNormalScale ?? 1.15),
    roughnessMap: rockMaps.roughnessMap,
    roughness: 1.0, // roughnessMap encodes exact damp matte-satin 0.48..0.88 stone
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.72,
  });

  const valleyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: isWet ? 0.72 : 0.92,
    metalness: 0.0,
    envMapIntensity: 0.65,
  });

  // Alpha-tested drooping Himalayan pine/deodar branch card trees (Images 1, 2 & 3!)
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.34, 4.4, 6);
  trunkGeo.translate(0, 2.0, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: createBarkTexture(),
    roughness: isWet ? 0.68 : 0.95,
    metalness: 0.0,
  });

  const crownGeo = createMergedPineCrownGeometry();
  const branchTex = createPineBranchTexture(256);
  const crownMat = new THREE.MeshStandardMaterial({
    map: branchTex,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: isWet ? 0.56 : 0.86,
    metalness: 0.0,
    envMapIntensity: 0.72,
  });

  const grassGeo = createCrossedGrassGeometry();
  const grassMat = new THREE.MeshStandardMaterial({
    color: isWet ? 0xbec9b8 : 0xffffff,
    roughness: isWet ? 0.58 : 0.90,
    side: THREE.DoubleSide,
  });

  // Vertex tint multipliers for the rock albedo map (keeps rock natural taupe/grey & drapes olive moss on ledges!)
  const rockTintBase = new THREE.Color(0xffffff);
  const rockScreeTint = new THREE.Color(0xd2c8ba);
  const mossTint = new THREE.Color(0x6d8252);
  const valleyGrass = new THREE.Color(0x4b5e3c);
  const rockDark = new THREE.Color(0x62605d);
  const tmpColor = new THREE.Color();

  const group = new THREE.Group();
  const grassAllGroup = new THREE.Group();
  group.add(grassAllGroup);

  const chunks = new Map();
  const skipSet = new Set();
  const chunksBehind = settings.chunksBehind ?? 2;
  let chunksAhead = Math.ceil((settings.renderDistance ?? 500) / CHUNK_LENGTH) + 1;
  let treesPerChunk = settings.trees ? (settings.treesPerChunk ?? 13) : 0;
  let grassPerChunk = settings.grass ? (settings.grassPerChunk ?? 20) : 0;

  const dummy = new THREE.Object3D();
  const treeCol = new THREE.Color();

  function buildChunk(k) {
    const sStart = k * CHUNK_LENGTH;
    const chunkGroup = new THREE.Group();
    const chunkGrassGroup = new THREE.Group();
    const disposables = [];
    const chunkSkips = [];

    // 1. Displaced Rock Cliff Ribbon
    const cCount = (cliffSegs + 1) * cliffCols;
    const cPos = new Float32Array(cCount * 3);
    const cUV = new Float32Array(cCount * 2);
    const cCol = new Float32Array(cCount * 3);
    const cIdx = [];
    const rowD = new Float32Array(cliffCols);
    const rowY = new Float32Array(cliffCols);

    for (let i = 0; i <= cliffSegs; i++) {
      const s = sStart + (i / cliffSegs) * CHUNK_LENGTH;
      const sample = sampleRoad(s);

      for (let j = 0; j < cliffCols; j++) {
        const bd = cliffOffsets[j];
        const dist = Math.max(0.0, -bd - 5.0);
        const baseY = bd < -5.0 ? -0.1 + dist * 0.96 + Math.pow(dist, 1.08) * 0.24 : -0.22;
        let finalD = bd;
        let finalY = baseY;

        if (useDisp && bd < -5.0) {
          const disp = layeredRidgeDisplacement(s, baseY);
          const envH = THREE.MathUtils.smoothstep(-bd, 5.0, 7.8);
          const envLat = THREE.MathUtils.smoothstep(-bd, 5.3, 8.8) * (1.0 - THREE.MathUtils.smoothstep(-bd, 45.0, 74.0) * 0.25);
          finalY = baseY + disp.heightDisp * envH * dispScale;
          finalD = Math.min(bd + disp.lateralDisp * envLat * dispScale, -5.05);
        }
        rowD[j] = finalD;
        rowY[j] = finalY;
      }

      for (let j = cliffCols - 2; j >= 0; j--) {
        if (rowD[j] > rowD[j + 1] - 0.14) rowD[j] = rowD[j + 1] - 0.14;
      }

      for (let j = 0; j < cliffCols; j++) {
        const idx = i * cliffCols + j;
        cPos[idx * 3] = sample.point.x + sample.right.x * rowD[j];
        cPos[idx * 3 + 1] = sample.point.y + rowY[j];
        cPos[idx * 3 + 2] = sample.point.z + sample.right.z * rowD[j];
        // Scale world UVs nicely (~11 m rock tile) so strata match Image 3 scale
        cUV[idx * 2] = s / 11.0;
        cUV[idx * 2 + 1] = cliffArcDist[j] / 11.0;

        if (i < cliffSegs && j < cliffCols - 1) {
          const a = idx; const b = idx + 1; const c = idx + cliffCols; const e = c + 1;
          cIdx.push(a, b, c, b, e, c);
        }
      }
    }

    const cliffGeo = new THREE.BufferGeometry();
    cliffGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
    cliffGeo.setAttribute('uv', new THREE.BufferAttribute(cUV, 2));
    cliffGeo.setIndex(cIdx);
    cliffGeo.computeVertexNormals();

    // Slope-aware olive moss patches draped over flatter cliff ledges (Image 3!)
    const cliffNorm = cliffGeo.attributes.normal;
    for (let i = 0; i <= cliffSegs; i++) {
      for (let j = 0; j < cliffCols; j++) {
        const idx = i * cliffCols + j;
        const bd = cliffOffsets[j];
        const dist = Math.max(0.0, -bd - 5.0);
        const ny = cliffNorm.getY(idx);
        const screeMix = THREE.MathUtils.clamp(dist / 7.5, 0, 1);
        const nMoss = valueNoise2D(cPos[idx * 3] * 0.085, cPos[idx * 3 + 2] * 0.085) * 0.5 + 0.5;

        tmpColor.copy(rockScreeTint).lerp(rockTintBase, screeMix);
        // Natural mossy grass draping onto ledges & mid-slope shelves
        if (dist > 4.0 && ny > 0.42) {
          const mAmt =
            THREE.MathUtils.smoothstep(ny, 0.42, 0.78) *
            THREE.MathUtils.smoothstep(nMoss, 0.25, 0.72) *
            0.88;
          tmpColor.lerp(mossTint, mAmt);
        } else if (dist > 14.0 && nMoss > 0.62) {
          tmpColor.lerp(mossTint, 0.42);
        }
        cCol[idx * 3] = tmpColor.r; cCol[idx * 3 + 1] = tmpColor.g; cCol[idx * 3 + 2] = tmpColor.b;
      }
    }
    cliffGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3));

    const cliffMesh = new THREE.Mesh(cliffGeo, cliffMat);
    cliffMesh.castShadow = Boolean(settings.shadows && settings.cliffCastShadow);
    cliffMesh.receiveShadow = Boolean(settings.shadows && settings.cliffReceiveShadow);
    chunkGroup.add(cliffMesh);
    disposables.push(cliffGeo);

    // 2. Valley Slope & Far Ridge
    const vCount = (valleySegs + 1) * valleyCols;
    const vPos = new Float32Array(vCount * 3);
    const vCol = new Float32Array(vCount * 3);
    const vIdx = [];

    for (let i = 0; i <= valleySegs; i++) {
      const s = sStart + (i / valleySegs) * CHUNK_LENGTH;
      const sample = sampleRoad(s);
      const apronExtra = getApronExtraRight(s);

      for (let j = 0; j < valleyCols; j++) {
        const bd = valleyOffsets[j];
        const d = bd > 4.2 ? bd + apronExtra : bd;
        const wx = sample.point.x + sample.right.x * d;
        const wz = sample.point.z + sample.right.z * d;
        let wy = sample.point.y - 0.22;
        const n = fbm2D(wx * 0.42, wz * 0.42);
        if (bd > 5.0) {
          const dist = bd - 5.0;
          if (dist < 62) {
            wy = sample.point.y - 0.18 - dist * 0.78 + n * Math.min(dist * 0.28, 4.8);
          } else {
            const far = dist - 62;
            wy = sample.point.y - 48.5 + far * 0.58 + Math.pow(far, 1.05) * 0.12 + n * 7.5;
          }
          tmpColor.copy(rockDark).lerp(valleyGrass, THREE.MathUtils.smoothstep(dist, 2, 16));
        } else {
          tmpColor.copy(rockDark);
        }

        const idx = i * valleyCols + j;
        vPos[idx * 3] = wx; vPos[idx * 3 + 1] = wy; vPos[idx * 3 + 2] = wz;
        vCol[idx * 3] = tmpColor.r; vCol[idx * 3 + 1] = tmpColor.g; vCol[idx * 3 + 2] = tmpColor.b;
        if (i < valleySegs && j < valleyCols - 1) {
          const a = idx; const b = idx + 1; const c = idx + valleyCols; const e = c + 1;
          vIdx.push(a, b, c, b, e, c);
        }
      }
    }
    const valleyGeo = new THREE.BufferGeometry();
    valleyGeo.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
    valleyGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));
    valleyGeo.setIndex(vIdx);
    valleyGeo.computeVertexNormals();
    const valleyMesh = new THREE.Mesh(valleyGeo, valleyMat);
    valleyMesh.receiveShadow = Boolean(settings.shadows);
    chunkGroup.add(valleyMesh);
    disposables.push(valleyGeo);

    // 3. Instanced Drooping Feathery Pine Trees (only 2 draw calls per chunk!)
    const rand = createRng(k * 7919 + 202612);
    if (treesPerChunk > 0) {
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treesPerChunk);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, treesPerChunk);
      trunks.castShadow = false;
      crowns.castShadow = Boolean(settings.shadows && highRes);
      crowns.receiveShadow = Boolean(settings.shadows);

      let placed = 0;
      for (let attempt = 0; attempt < treesPerChunk * 5 && placed < treesPerChunk; attempt++) {
        const onValley = rand() < 0.72;
        const iFloat = rand() * (onValley ? valleySegs : cliffSegs);
        let px, py, pz;
        if (onValley) {
          const jFloat = 3.2 + rand() * (valleyCols - 4.4);
          const i0 = Math.min(Math.floor(iFloat), valleySegs - 1);
          const j0 = Math.min(Math.floor(jFloat), valleyCols - 2);
          const ti = iFloat - i0; const tj = jFloat - j0;
          const a = i0 * valleyCols + j0; const b = a + 1; const c = a + valleyCols; const d = c + 1;
          const bi = (off) => (vPos[a * 3 + off] * (1 - tj) + vPos[b * 3 + off] * tj) * (1 - ti) + (vPos[c * 3 + off] * (1 - tj) + vPos[d * 3 + off] * tj) * ti;
          px = bi(0); py = bi(1); pz = bi(2);
        } else {
          // Place pines along mid-to-upper cliff shelves (just like Image 3!)
          const jFloat = rand() * Math.max(2.0, cliffCols * 0.42);
          const i0 = Math.min(Math.floor(iFloat), cliffSegs - 1);
          const j0 = Math.min(Math.floor(jFloat), cliffCols - 2);
          const ti = iFloat - i0; const tj = jFloat - j0;
          const a = i0 * cliffCols + j0; const b = a + 1; const c = a + cliffCols; const d = c + 1;
          const bi = (off) => (cPos[a * 3 + off] * (1 - tj) + cPos[b * 3 + off] * tj) * (1 - ti) + (cPos[c * 3 + off] * (1 - tj) + cPos[d * 3 + off] * tj) * ti;
          px = bi(0); py = bi(1); pz = bi(2);
        }

        const scale = 0.85 + rand() * 0.95;
        dummy.position.set(px, py - 0.85, pz);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(scale * (0.9 + rand() * 0.2), scale * (0.95 + rand() * 0.35), scale * (0.9 + rand() * 0.2));
        dummy.updateMatrix();
        trunks.setMatrixAt(placed, dummy.matrix);
        crowns.setMatrixAt(placed, dummy.matrix);

        const tint = 0.82 + rand() * 0.32;
        treeCol.setRGB(tint, tint * 1.02, tint * 0.98);
        crowns.setColorAt(placed, treeCol);
        placed++;
      }
      trunks.count = crowns.count = placed;
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      chunkGroup.add(trunks, crowns);
    }

    // 4. Instanced Roadside Grass Tufts
    if (grassPerChunk > 0) {
      const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassPerChunk);
      grassMesh.userData.skipAONormal = true;
      let gPlaced = 0;
      for (let g = 0; g < grassPerChunk; g++) {
        const cliffSide = rand() < 0.48;
        const s = sStart + rand() * CHUNK_LENGTH;
        const sample = sampleRoad(s);
        const lat = cliffSide ? (-4.85 - rand() * 1.6) : (4.85 + getApronExtraRight(s) + rand() * 1.1);
        if (!cliffSide && getApronExtraRight(s) > 2.0) continue;
        dummy.position.copy(sample.point).addScaledVector(sample.right, lat);
        dummy.position.y -= cliffSide ? 0.08 : 0.18;
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        const sc = 0.72 + rand() * 0.9;
        dummy.scale.set(sc, sc * (0.85 + rand() * 0.45), sc);
        dummy.updateMatrix();
        grassMesh.setMatrixAt(gPlaced, dummy.matrix);
        const dry = rand();
        treeCol.setRGB(0.32 + dry * 0.14, 0.46 + dry * 0.06, 0.22 + dry * 0.04);
        grassMesh.setColorAt(gPlaced, treeCol);
        gPlaced++;
      }
      grassMesh.count = gPlaced;
      grassMesh.instanceMatrix.needsUpdate = true;
      if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
      grassMesh.computeBoundingSphere();
      chunkGrassGroup.add(grassMesh);
      chunkSkips.push(grassMesh);
    }

    for (const sk of chunkSkips) skipSet.add(sk);
    group.add(chunkGroup);
    grassAllGroup.add(chunkGrassGroup);
    return { k, chunkGroup, chunkGrassGroup, disposables, chunkSkips };
  }

  function disposeChunk(chunk) {
    group.remove(chunk.chunkGroup);
    grassAllGroup.remove(chunk.chunkGrassGroup);
    for (const sk of chunk.chunkSkips) skipSet.delete(sk);
    for (const d of chunk.disposables) d.dispose();
  }

  let lastCenter = -999999;

  function updateChunks(currentS) {
    const center = Math.floor(Math.max(0, currentS) / CHUNK_LENGTH);
    if (center === lastCenter) return;
    lastCenter = center;

    const minK = Math.max(0, center - chunksBehind);
    const maxK = center + chunksAhead;
    for (const [k, chunk] of chunks.entries()) {
      if (k < minK || k > maxK) {
        disposeChunk(chunk);
        chunks.delete(k);
      }
    }
    for (let k = minK; k <= maxK; k++) {
      if (!chunks.has(k)) {
        chunks.set(k, buildChunk(k));
      }
    }
  }

  const snowUniform = { value: 0.0 };
  function applySlopeSnow(mat, minNy = 0.20, strength = 0.92) {
    mat.customProgramCacheKey = () => `slope-snow-${minNy}-${strength}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowCover = snowUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSnowWorldN;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowWorldN = normalize(mat3(modelMatrix) * objectNormal);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSnowCover;\nvarying vec3 vSnowWorldN;')
        .replace(
          '#include <opaque_fragment>',
          `if (uSnowCover > 0.01) {
             float upMask = smoothstep(${minNy.toFixed(2)}, ${(minNy + 0.36).toFixed(2)}, vSnowWorldN.y);
             float snowAmt = clamp(max(upMask, 0.26) * uSnowCover * ${strength.toFixed(2)}, 0.0, 0.94);
             outgoingLight = mix(outgoingLight, vec3(0.88, 0.92, 0.97), snowAmt);
           }
           #include <opaque_fragment>`
        );
    };
  }
  applySlopeSnow(cliffMat, 0.14, 0.92);
  applySlopeSnow(valleyMat, 0.05, 0.95);
  applySlopeSnow(crownMat, -0.25, 0.88);
  applySlopeSnow(trunkMat, 0.10, 0.65);
  applySlopeSnow(grassMat, -0.20, 0.92);

  function setSnowCover(val) {
    snowUniform.value = THREE.MathUtils.clamp(val, 0, 1);
  }

  function setCliffNormalScale(val) {
    cliffMat.normalScale.set(val, val);
  }

  function setRenderDistance(distM, currentS) {
    chunksAhead = Math.max(4, Math.ceil(distM / CHUNK_LENGTH) + 1);
    lastCenter = -999999;
    updateChunks(currentS);
  }

  function setVegetationDensity(tCount, gCount, currentS) {
    treesPerChunk = tCount;
    grassPerChunk = gCount;
    for (const [, chunk] of chunks.entries()) disposeChunk(chunk);
    chunks.clear();
    lastCenter = -999999;
    updateChunks(currentS);
  }

  const snowPeaks = buildSnowPeaks(scene, settings);
  updateChunks(8);
  scene.add(group);

  function updateHorizon(targetPos, renderDist = 500) {
    if (snowPeaks) {
      snowPeaks.position.set(targetPos.x, targetPos.y, targetPos.z);
      const s = Math.max(1.0, (renderDist * 1.15) / 500);
      snowPeaks.scale.setScalar(s);
    }
  }

  return {
    group,
    grassAllGroup,
    skipObjects: skipSet,
    snowPeaks,
    setSnowCover,
    setCliffNormalScale,
    setRenderDistance,
    setVegetationDensity,
    updateChunks,
    updateHorizon,
  };
}
