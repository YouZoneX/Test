import * as THREE from 'three';
import {
  ROAD_HALF_WIDTH,
  CHUNK_LENGTH,
  STATION_INTERVAL,
  sampleRoad,
  getApronExtraRight,
  getDhabaForRange,
  getStationForRange,
  getStationBayLayout,
} from './roadMath.js';
import { createParkedTruck } from './truck.js';
import { createStoneWallPBR, createGravelPBR, createCorrugatedMetalPBR } from './pbrTextures.js';
import { createBarrierReflectorAssets, buildChunkBarrierReflectors } from './instancing.js';


function hash2PeriodicRoad(ix, iy, px, py, seedOff = 0.0) {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  const n = Math.sin(wx * 127.1 + wy * 311.7 + px * 13.7 + py * 29.3 + seedOff) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoisePeriodicRoad(u, v, px, py, seedOff = 0.0) {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
  const uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);

  const a = hash2PeriodicRoad(ix, iy, px, py, seedOff);
  const b = hash2PeriodicRoad(ix + 1, iy, px, py, seedOff);
  const c = hash2PeriodicRoad(ix, iy + 1, px, py, seedOff);
  const d = hash2PeriodicRoad(ix + 1, iy + 1, px, py, seedOff);

  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2.0 - 1.0;
}

function ridgePeriodicRoad(u, v, px, py, sharpness = 1.6) {
  const r = 1.0 - Math.abs(valueNoisePeriodicRoad(u, v, px, py));
  return Math.pow(Math.max(0.0, r), sharpness);
}

/**
 * Generates paired pixel-aligned textures for the two-lane Himalayan asphalt road:
 * - map (albedo, sRGB): worn aggregate tarmac, dusty shoulders, tire paths, hairline cracks,
 *   edge/center lines, and softly blended darker colour across damp & puddle zones.
 * - roughnessMap (linear): 0.06 in irregular puddles (mostly along wheel tracks & road edges),
 *   0.50 on damp asphalt, 0.95 on dry asphalt, with soft smoothstep edge transitions.
 * - normalMap (linear): coarse aggregate, wheel-track wear & cracks on dry/damp asphalt,
 *   smoothly flattened inside puddles so standing rainwater reflects like calm water.
 */
function createRoadTextures(isWet) {
  const size = 512;
  const total = size * size;

  // --- 1. Smooth worn charcoal-grey Himalayan asphalt (matches Images 1 & 2) ---
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#4e535b';
  ctx.fillRect(0, 0, size, size);

  // Very subtle darkened gravel-dust edges (no loud brown stripes!)
  const leftDust = ctx.createLinearGradient(0, 0, 38, 0);
  leftDust.addColorStop(0, 'rgba(72, 69, 64, 0.65)');
  leftDust.addColorStop(1, 'rgba(72, 69, 64, 0)');
  ctx.fillStyle = leftDust;
  ctx.fillRect(0, 0, 38, size);

  const rightDust = ctx.createLinearGradient(size, 0, size - 38, 0);
  rightDust.addColorStop(0, 'rgba(72, 69, 64, 0.65)');
  rightDust.addColorStop(1, 'rgba(72, 69, 64, 0)');
  ctx.fillStyle = rightDust;
  ctx.fillRect(size - 38, 0, 38, size);

  // Gentle mineral aggregate speckle (fine & low-contrast so zero moire sparkling!)
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 14000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 1.6;
    const v = 64 + Math.floor(rand() * 32);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.52)`;
    ctx.fillRect(x, y, s, s);
  }

  // Faintly worn tyre polish bands (subtle darkening only, zero sharp edges)
  for (const cx of [122, 198, 314, 390]) {
    const tg = ctx.createLinearGradient(cx - 26, 0, cx + 26, 0);
    tg.addColorStop(0, 'rgba(28, 32, 38, 0)');
    tg.addColorStop(0.5, 'rgba(28, 32, 38, 0.16)');
    tg.addColorStop(1, 'rgba(28, 32, 38, 0)');
    ctx.fillStyle = tg;
    ctx.fillRect(cx - 26, 0, 52, size);
  }

  // Clean slightly worn white shoulder lines
  ctx.fillStyle = 'rgba(218, 222, 228, 0.72)';
  ctx.fillRect(34, 0, 7, size);
  ctx.fillRect(size - 41, 0, 7, size);

  // Dashed weathered white-amber centerline (subtle like Images 1 & 2)
  ctx.fillStyle = 'rgba(222, 214, 184, 0.78)';
  ctx.fillRect(252, 28, 8, 170);
  ctx.fillRect(252, 284, 8, 170);

  const imgData = ctx.getImageData(0, 0, size, size);
  const albedoPixels = imgData.data;

  // --- 2. Broad organic domain-warped puddles (ZERO rigid straight ribbons or sine stripes) ---
  const dampMaskArr = new Float32Array(total);
  const puddleMaskArr = new Float32Array(total);
  const heightArr = new Float32Array(total);
  const roughData = new Uint8Array(total * 4);

  for (let y = 0; y < size; y++) {
    const v = 1.0 - (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const idx = y * size + x;

      // Balanced scattered organic puddles (~12.4% water / ~87.6% solid textured road — 50% less than v19)
      // Taper smoothly to 0 along left cliff & right shoulder edges so water never sticks to either side!
      const sOff = 95.0;
      const wu = u + valueNoisePeriodicRoad(u, v, 3, 5, sOff) * 0.075 + valueNoisePeriodicRoad(u + 0.37, v + 0.19, 6, 10, sOff) * 0.03;
      const wv = v + valueNoisePeriodicRoad(u + 0.61, v + 0.43, 3, 5, sOff) * 0.06 + valueNoisePeriodicRoad(u + 0.11, v + 0.77, 6, 10, sOff) * 0.025;

      const n1 = valueNoisePeriodicRoad(wu, wv, 4, 6, sOff);
      const n2 = valueNoisePeriodicRoad(wu + 0.29, wv + 0.63, 8, 12, sOff);
      const n3 = valueNoisePeriodicRoad(wu + 0.71, wv + 0.17, 14, 20, sOff);

      const borderMask =
        THREE.MathUtils.smoothstep(u, 0.06, 0.16) *
        THREE.MathUtils.smoothstep(1.0 - u, 0.06, 0.16);

      let dampMask = 0.0;
      let puddleMask = 0.0;

      if (isWet) {
        const wetness = THREE.MathUtils.clamp(
          (n1 * 0.56 + n2 * 0.30 + n3 * 0.14 + 0.27) * borderMask,
          0.0,
          1.0
        );
        // Smoothly feathered natural puddle edges (not harsh cutouts, not excessively blurred!)
        dampMask = THREE.MathUtils.smoothstep(wetness, 0.41, 0.57);
        puddleMask = THREE.MathUtils.smoothstep(wetness, 0.50, 0.66);
      }

      dampMaskArr[idx] = dampMask;
      puddleMaskArr[idx] = puddleMask;

      const rough = 0.90 + (0.54 - 0.90) * dampMask + (0.06 - 0.54) * puddleMask;
      const rByte = Math.round(THREE.MathUtils.clamp(rough, 0.0, 1.0) * 255);
      const gByte = Math.round(THREE.MathUtils.clamp(puddleMask, 0.0, 1.0) * 255);
      const bByte = Math.round(THREE.MathUtils.clamp(dampMask, 0.0, 1.0) * 255);
      const p4 = idx * 4;
      // Encode: R = wet roughness (0.06..0.90), G = exact puddle mask (also drives snowfall patches!), B = soft damp rim
      roughData[p4] = rByte;
      roughData[p4 + 1] = gByte;
      roughData[p4 + 2] = bByte;
      roughData[p4 + 3] = 255;

      // Subtle clean mineral micro-height (NO corduroy sine grooves!)
      const aggCoarse = valueNoisePeriodicRoad(u, v, 34, 42) * 0.30;
      const aggFine = valueNoisePeriodicRoad(u + 0.41, v + 0.29, 78, 96) * 0.20;
      heightArr[idx] = aggCoarse + aggFine;

      // Darken damp & submerged asphalt cleanly (keeps neutral cool grey!)
      const darkMult = 1.0 - dampMask * 0.08 - puddleMask * 0.06;
      albedoPixels[p4] = Math.round(albedoPixels[p4] * darkMult);
      albedoPixels[p4 + 1] = Math.round(albedoPixels[p4 + 1] * darkMult);
      albedoPixels[p4 + 2] = Math.round(albedoPixels[p4 + 2] * Math.min(1.0, darkMult * 1.04));
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // --- 3. Smooth gentle normalMap, flattened 100% calm inside puddles ---
  const normalData = new Uint8Array(total * 4);
  const normalStrength = 0.52; // tactile asphalt grit outside puddles; flattened 100% inside puddles

  const sampleH = (ix, iy) => {
    const cx = THREE.MathUtils.clamp(ix, 0, size - 1);
    const wy = ((iy % size) + size) % size;
    return heightArr[wy * size + cx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
      const gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);

      // Completely flatten standing rainwater pools so reflections look glassy-smooth
      const flatten = 1.0 - puddleMaskArr[idx];
      let nx = -gx * normalStrength * flatten;
      let ny = -gy * normalStrength * flatten;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen; ny *= invLen; nz *= invLen;

      const p4 = idx * 4;
      normalData[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.generateMipmaps = true;
  roughnessMap.anisotropy = 8;
  roughnessMap.needsUpdate = true;

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.generateMipmaps = true;
  normalMap.anisotropy = 8;
  normalMap.needsUpdate = true;

  return { map, roughnessMap, normalMap };
}

function createGravelTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#8b7b66';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 6500; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 1 + rand() * 2.5;
    const shade = 100 + Math.floor(rand() * 65);
    ctx.fillStyle = `rgb(${shade},${shade - 10},${shade - 24})`;
    ctx.fillRect(x, y, r, r);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 5);
  return tex;
}

function createStoneWallTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4e4c47';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let row = 0; row < 8; row++) {
    const y = row * 32;
    let x = -Math.floor(rand() * 32);
    while (x < 256) {
      const w = 36 + Math.floor(rand() * 34);
      const base = 92 + Math.floor(rand() * 44);
      const warm = Math.floor(rand() * 14);
      ctx.fillStyle = `rgb(${base + warm},${base + warm * 0.4},${base - 6})`;
      ctx.fillRect(x + 2, y + 2, w - 4, 28);
      x += w;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createBarrierStripeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  // Classic Indian highway black & yellow concrete barrier paint
  ctx.fillStyle = '#f2be1a';
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = '#181a1d';
  const stripeW = 42;
  for (let x = -128; x < 384; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 128);
    ctx.lineTo(x + stripeW, 128);
    ctx.lineTo(x + stripeW + 52, 0);
    ctx.lineTo(x + 52, 0);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle grime at bottom
  const grime = ctx.createLinearGradient(0, 88, 0, 128);
  grime.addColorStop(0, 'rgba(65,55,40,0)');
  grime.addColorStop(1, 'rgba(65,55,40,0.45)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 88, 256, 40);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createDhabaSignTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f4b91c';
  ctx.fillRect(0, 0, 512, 192);

  ctx.strokeStyle = '#8a1c14';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 492, 172);

  ctx.strokeStyle = '#174f2f';
  ctx.lineWidth = 4;
  ctx.strokeRect(22, 22, 468, 148);

  ctx.fillStyle = '#8a1c14';
  ctx.font = 'bold 58px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PAHAD DHABA', 256, 78);

  ctx.fillStyle = '#163d28';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText('CHAI  •  PARATHA  •  MAGGI', 256, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createMilestoneTexture(kmText) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f0eee8';
  ctx.fillRect(0, 0, 128, 192);
  ctx.fillStyle = '#efb81a';
  ctx.fillRect(0, 0, 128, 66);

  ctx.fillStyle = '#1c1d20';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NH-5', 64, 42);

  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText('SHIMLA', 64, 108);
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.fillText(kmText, 64, 154);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function markNoAO(mat) {
  mat.userData.noAO = true;
  mat.customProgramCacheKey = () => 'ao-exclude-lamp';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      '#include <opaque_fragment>\ngl_FragColor.a = 0.0;'
    );
  };
  return mat;
}



// Soft additive radial halo sprite texture (gives cozy warm bulb & headlight bloom at zero post-process cost)
function createGlowSpriteTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 250, 232, 0.95)');
  g.addColorStop(0.28, 'rgba(255, 198, 110, 0.50)');
  g.addColorStop(0.65, 'rgba(255, 148, 56, 0.12)');
  g.addColorStop(1.0, 'rgba(255, 120, 30, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStationSignTexture(stationNum, kmMark) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  // Deep Himalayan freight hub blue/teal plate with safety amber border
  ctx.fillStyle = '#0d2b45';
  ctx.fillRect(0, 0, 512, 192);

  ctx.strokeStyle = '#f4b91c';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 496, 176);

  // Diagonal hazard stripe accent at bottom
  ctx.fillStyle = '#f4b91c';
  ctx.fillRect(18, 146, 476, 28);
  ctx.fillStyle = '#15181c';
  for (let x = 22; x < 488; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 174);
    ctx.lineTo(x + 20, 174);
    ctx.lineTo(x + 34, 146);
    ctx.lineTo(x + 14, 146);
    ctx.closePath();
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd54a';
  ctx.font = 'bold 46px system-ui, sans-serif';
  ctx.fillText(`TRUCK STATION #${stationNum}`, 256, 62);

  ctx.fillStyle = '#e7f2ff';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText(`${kmMark} KM  •  FREIGHT & DELIVERY`, 256, 114);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createSharedRoadAssets(settings, wallPBR, pbrSize) {
  const wet = Boolean(settings.wetSurfaces);
  const glowTex = settings.glowSprites ? createGlowSpriteTexture() : null;
  const roofPBR = createCorrugatedMetalPBR(pbrSize, wet);

  return {
    wet,
    glowTex,
    dhabaWallMat: new THREE.MeshStandardMaterial({ color: wet ? 0xc0ae90 : 0xe6d2b0, roughness: wet ? 0.50 : 0.90 }),
    dhabaAccentMat: new THREE.MeshStandardMaterial({ color: wet ? 0x7a2116 : 0x9b2d1f, roughness: wet ? 0.42 : 0.85 }),
    woodMat: new THREE.MeshStandardMaterial({ color: wet ? 0x4e311d : 0x6e472b, roughness: wet ? 0.36 : 0.88 }),
    roofMat: new THREE.MeshStandardMaterial({
      map: roofPBR.map,
      normalMap: roofPBR.normalMap,
      roughnessMap: roofPBR.roughnessMap,
      aoMap: roofPBR.aoMap,
      aoMapIntensity: 0.80,
      metalnessMap: roofPBR.metalnessMap,
      metalness: 1.0,
      roughness: 1.0,
      color: 0xffffff,
      envMapIntensity: wet ? 1.55 : 1.0,
    }),
    tarpMat: new THREE.MeshStandardMaterial({ color: wet ? 0x15417a : 0x1d5aa6, roughness: wet ? 0.26 : 0.72, envMapIntensity: wet ? 1.4 : 1.0, side: THREE.DoubleSide }),
    tarpStripeMat: new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: wet ? 0.35 : 0.72, side: THREE.DoubleSide }),
    signBackMat: new THREE.MeshStandardMaterial({ color: 0x8a1c14, roughness: 0.7 }),
    stoneFoundationMat: new THREE.MeshStandardMaterial({
      map: wallPBR.map,
      normalMap: wallPBR.normalMap,
      roughnessMap: wallPBR.roughnessMap,
      aoMap: wallPBR.aoMap,
      aoMapIntensity: 0.80,
      color: 0xffffff,
      roughness: 1.0,
      envMapIntensity: wet ? 1.35 : 1.0,
    }),
    interiorMat: markNoAO(new THREE.MeshStandardMaterial({
      color: 0x3b281c,
      emissive: 0xffa63a,
      emissiveIntensity: settings.dhabaLights ? 2.25 : 0.08,
      roughness: 0.9,
    })),
    mattressMat: new THREE.MeshStandardMaterial({ color: 0xc93b29, roughness: 0.92 }),
    dhabaSignTex: createDhabaSignTexture(),
    bulbMat: markNoAO(new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: 0xffb74d,
      emissiveIntensity: settings.dhabaLights ? 3.8 : 0.0,
      roughness: 0.2,
    })),
    warmGlowSpriteMat: glowTex
      ? new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffbe66,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      : null,
    stationLampMat: markNoAO(new THREE.MeshStandardMaterial({
      color: 0xeaf6ff,
      emissive: 0xbde2ff,
      emissiveIntensity: settings.dhabaLights ? 3.2 : 0.0,
      roughness: 0.2,
    })),
    coolGlowSpriteMat: glowTex
      ? new THREE.SpriteMaterial({
          map: glowTex,
          color: 0x9ed4ff,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      : null,
    flagMats: [0x1c65b8, 0xf2f2f2, 0xc92c25, 0x26854c, 0xf2bf1a].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, side: THREE.DoubleSide, roughness: 0.85 })
    ),
    // Shared Freight Station materials
    concreteMat: new THREE.Mes
