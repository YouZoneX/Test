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

function createSharedRoadAssets(settings) {
  const wet = Boolean(settings.wetSurfaces);
  const glowTex = settings.glowSprites ? createGlowSpriteTexture() : null;

  return {
    wet,
    glowTex,
    dhabaWallMat: new THREE.MeshStandardMaterial({ color: wet ? 0xc0ae90 : 0xe6d2b0, roughness: wet ? 0.50 : 0.90 }),
    dhabaAccentMat: new THREE.MeshStandardMaterial({ color: wet ? 0x7a2116 : 0x9b2d1f, roughness: wet ? 0.42 : 0.85 }),
    woodMat: new THREE.MeshStandardMaterial({ color: wet ? 0x4e311d : 0x6e472b, roughness: wet ? 0.36 : 0.88 }),
    roofMat: new THREE.MeshStandardMaterial({ color: 0x56616a, metalness: 0.55, roughness: wet ? 0.20 : 0.55, envMapIntensity: wet ? 1.55 : 1.0 }),
    tarpMat: new THREE.MeshStandardMaterial({ color: wet ? 0x15417a : 0x1d5aa6, roughness: wet ? 0.26 : 0.72, envMapIntensity: wet ? 1.4 : 1.0, side: THREE.DoubleSide }),
    tarpStripeMat: new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: wet ? 0.35 : 0.72, side: THREE.DoubleSide }),
    signBackMat: new THREE.MeshStandardMaterial({ color: 0x8a1c14, roughness: 0.7 }),
    stoneFoundationMat: new THREE.MeshStandardMaterial({
      map: createStoneWallTexture(),
      color: wet ? 0x90959c : 0xffffff,
      roughness: wet ? 0.32 : 0.92,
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
    concreteMat: new THREE.MeshStandardMaterial({ color: wet ? 0x5c6269 : 0x7b8085, roughness: wet ? 0.34 : 0.88 }),
    steelMat: new THREE.MeshStandardMaterial({ color: 0x2f3b48, metalness: 0.68, roughness: wet ? 0.26 : 0.55 }),
    yellowSafetyMat: new THREE.MeshStandardMaterial({ color: 0xf2be1a, roughness: wet ? 0.28 : 0.6 }),
    crateWoodMat: new THREE.MeshStandardMaterial({ color: wet ? 0x7b5632 : 0x9e7144, roughness: wet ? 0.45 : 0.86 }),
    crateTapeMat: new THREE.MeshStandardMaterial({ color: 0xc29e6d, roughness: 0.7 }),
    drumBlueMat: new THREE.MeshStandardMaterial({ color: 0x1b5c9e, metalness: 0.35, roughness: wet ? 0.26 : 0.55 }),
    drumRedMat: new THREE.MeshStandardMaterial({ color: 0xb83226, metalness: 0.35, roughness: wet ? 0.26 : 0.55 }),
  };
}

function buildDhabaInstance(assets, settings, skipList) {
  const group = new THREE.Group();
  const signMat = new THREE.MeshStandardMaterial({
    map: assets.dhabaSignTex,
    roughness: assets.wet ? 0.22 : 0.48,
    emissive: 0xffe0a0,
    emissiveMap: assets.dhabaSignTex,
    emissiveIntensity: settings.dhabaLights ? 0.58 : 0.0,
  });

  // Solid stone retaining foundation descending deep into the hillside
  const foundation = new THREE.Mesh(new THREE.BoxGeometry(5.6, 12.0, 9.8), assets.stoneFoundationMat);
  foundation.position.set(0.3, -6.0, 0);
  foundation.receiveShadow = true;
  group.add(foundation);

  // Back room wall
  const room = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.0, 7.2), assets.dhabaWallMat);
  room.position.set(1.0, 1.5, 0);
  room.castShadow = Boolean(settings.shadows);
  room.receiveShadow = true;
  group.add(room);

  const dado = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.85, 7.26), assets.dhabaAccentMat);
  dado.position.set(1.0, 0.425, 0);
  group.add(dado);

  const counterOpening = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.45, 2.8), assets.interiorMat);
  counterOpening.position.set(-0.62, 1.68, -0.5);
  group.add(counterOpening);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 3.1), assets.woodMat);
  counterTop.position.set(-0.82, 0.95, -0.5);
  group.add(counterTop);

  // Tin main roof
  const mainRoof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 8.1), assets.roofMat);
  mainRoof.position.set(0.75, 3.18, 0);
  mainRoof.rotation.z = -0.14;
  mainRoof.castShadow = Boolean(settings.shadows);
  group.add(mainRoof);

  // Awning tarp canopy + front valance + poles
  const tarp = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.04, 7.8), assets.tarpMat);
  tarp.position.set(-2.35, 2.7, 0);
  tarp.rotation.z = 0.14;
  group.add(tarp);

  const tarpBorder = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 0.42), assets.tarpStripeMat);
  tarpBorder.position.set(-3.93, 2.31, 0);
  tarpBorder.rotation.y = -Math.PI / 2;
  group.add(tarpBorder);

  const poleGeo = new THREE.CylinderGeometry(0.06, 0.07, 2.55, 6);
  for (const pz of [-3.6, -1.2, 1.2, 3.6]) {
    const pole = new THREE.Mesh(poleGeo, assets.woodMat);
    pole.position.set(-3.8, 1.25, pz);
    group.add(pole);
  }

  // Two rustic tables & benches
  for (const tz of [-2.0, 1.8]) {
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 1.8), assets.woodMat);
    tableTop.position.set(-2.25, 0.78, tz);
    group.add(tableTop);
    for (const bx of [-0.72, 0.72]) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.07, 1.65), assets.woodMat);
      bench.position.set(-2.25 + bx, 0.45, tz);
      group.add(bench);
    }
  }

  // Charpoy
  const charpoyFrame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 2.0), assets.woodMat);
  charpoyFrame.position.set(-2.1, 0.46, 3.85);
  group.add(charpoyFrame);
  const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 1.82), assets.mattressMat);
  mattress.position.set(-2.1, 0.54, 3.85);
  group.add(mattress);

  // Signs facing approaching drivers (+Z) and road (-X)
  const roadSign = new THREE.Mesh(
    new THREE.BoxGeometry(3.6, 1.35, 0.12),
    [assets.signBackMat, assets.signBackMat, assets.signBackMat, assets.signBackMat, signMat, signMat]
  );
  roadSign.position.set(-2.0, 3.55, 3.9);
  group.add(roadSign);

  const frontSign = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 1.15, 3.4),
    [signMat, signMat, assets.signBackMat, assets.signBackMat, assets.signBackMat, assets.signBackMat]
  );
  frontSign.position.set(-0.75, 3.42, -0.5);
  group.add(frontSign);

  // Warm tungsten bulbs + fast additive glow sprites
  const bulbGeo = new THREE.SphereGeometry(0.08, 8, 6);
  for (let i = 0; i < 6; i++) {
    const zPos = -3.1 + i * 1.24;
    const bulb = new THREE.Mesh(bulbGeo, assets.bulbMat);
    bulb.position.set(-3.7, 2.32, zPos);
    group.add(bulb);

    if (assets.warmGlowSpriteMat && settings.dhabaLights) {
      const sprite = new THREE.Sprite(assets.warmGlowSpriteMat);
      sprite.position.set(-3.7, 2.32, zPos);
      sprite.scale.set(2.2, 2.2, 1);
      sprite.userData.skipAONormal = true;
      group.add(sprite);
      if (skipList) skipList.push(sprite);
    }
  }

  // Prayer flags along roof edge
  for (let i = 0; i < 8; i++) {
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.36), assets.flagMats[i % assets.flagMats.length]);
    flag.userData.skipAONormal = true;
    const zPos = -3.2 + i * 0.90;
    const sag = Math.sin((i / 7) * Math.PI) * 0.34;
    flag.position.set(-3.82, 2.66 - sag, zPos);
    flag.rotation.y = Math.PI / 2;
    group.add(flag);
    if (skipList) skipList.push(flag);
  }

  return { group, lightLocalPos: new THREE.Vector3(-2.4, 2.2, 0.2), lightColor: 0xffb55c, lightIntensity: 56, lightDist: 34, disposables: [signMat] };
}

function buildTruckStationInstance(assets, settings, stationInfo, skipList) {
  const group = new THREE.Group();
  const bays = getStationBayLayout(stationInfo);
  const emptyBay = bays.find((b) => b.empty) || bays[0];

  const bayBorderGeoW = new THREE.PlaneGeometry(4.1, 0.24);
  bayBorderGeoW.rotateX(-Math.PI / 2);
  const bayBorderGeoL = new THREE.PlaneGeometry(0.24, 9.6);
  bayBorderGeoL.rotateX(-Math.PI / 2);
  const lineWhiteMat = new THREE.MeshBasicMaterial({ color: 0xf0f2f4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const lineGreenMat = new THREE.MeshBasicMaterial({ color: 0x39ff88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const emptyPadMat = new THREE.MeshBasicMaterial({ color: 0x1ee66d, transparent: true, opacity: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });

  let emptyBeacon = null;
  for (let i = 0; i < bays.length; i++) {
    const bay = bays[i];
    // Station root sits at road right=+15.2 m; local X = bay.lateral - 15.2 = -6.6 m
    const lx = bay.lateral - 15.2;
    const lz = -bay.sOffset; // forward tangent points along local -Z
    const bMat = bay.empty ? lineGreenMat : lineWhiteMat;

    const topL = new THREE.Mesh(bayBorderGeoW, bMat); topL.position.set(lx, 0.03, lz - 4.7); group.add(topL);
    const botL = new THREE.Mesh(bayBorderGeoW, bMat); botL.position.set(lx, 0.03, lz + 4.7); group.add(botL);
    const sideL = new THREE.Mesh(bayBorderGeoL, bMat); sideL.position.set(lx - 1.95, 0.03, lz); group.add(sideL);
    const sideR = new THREE.Mesh(bayBorderGeoL, bMat); sideR.position.set(lx + 1.95, 0.03, lz); group.add(sideR);

    if (bay.empty) {
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(3.85, 9.2), emptyPadMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(lx, 0.025, lz);
      group.add(pad);

      // Glowing green floating chevron beacon + target ring for the EMPTY bay
      const bGrp = new THREE.Group();
      bGrp.position.set(lx, 4.4, lz);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.65, 1.35, 4),
        new THREE.MeshBasicMaterial({ color: 0x39ff88 })
      );
      cone.rotation.x = Math.PI;
      bGrp.add(cone);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.95, 0.09, 6, 16),
        new THREE.MeshBasicMaterial({ color: 0x7affb0 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -3.8;
      bGrp.add(ring);
      group.add(bGrp);
      emptyBeacon = bGrp;
      if (skipList) skipList.push(bGrp);
    } else {
      const parked = createParkedTruck(i + stationInfo.index);
      parked.position.set(lx, 0.0, lz);
      group.add(parked);
    }
  }
  const signTex = createStationSignTexture(stationInfo.index, stationInfo.km);
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.28,
    emissive: 0xffe8b0,
    emissiveMap: signTex,
    emissiveIntensity: settings.dhabaLights ? 0.55 : 0.0,
  });

  // Heavy stone foundation extending down the valley slope
  const foundation = new THREE.Mesh(new THREE.BoxGeometry(7.8, 16.0, 22.0), assets.stoneFoundationMat);
  foundation.position.set(1.1, -8.0, 0);
  foundation.receiveShadow = true;
  group.add(foundation);

  // Raised concrete freight loading dock (local -X edge at -2.8 m, top at y = +0.95 m)
  const dock = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.95, 19.5), assets.concreteMat);
  dock.position.set(0.4, 0.475, 0);
  dock.receiveShadow = true;
  group.add(dock);

  // Safety yellow edge curb facing arriving trucks
  const curb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 19.5), assets.yellowSafetyMat);
  curb.position.set(-2.66, 0.92, 0);
  group.add(curb);

  // Dispatch office block at back-south corner of the dock
  const office = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.3, 6.2), assets.dhabaWallMat);
  office.position.set(1.5, 2.6, 5.2);
  office.castShadow = Boolean(settings.shadows);
  office.receiveShadow = true;
  group.add(office);

  const officeWin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.3, 3.0), assets.interiorMat);
  officeWin.position.set(-0.42, 2.7, 5.2);
  group.add(officeWin);

  // Steel I-beam pillars supporting high corrugated canopy over loading bay
  const pillarGeo = new THREE.BoxGeometry(0.28, 4.6, 0.28);
  for (const pz of [-8.8, -3.0, 3.0, 8.8]) {
    const pFront = new THREE.Mesh(pillarGeo, assets.steelMat);
    pFront.position.set(-2.45, 3.25, pz);
    group.add(pFront);

    const pBack = new THREE.Mesh(pillarGeo, assets.steelMat);
    pBack.position.set(3.2, 3.25, pz);
    group.add(pBack);
  }

  // Tall steel-framed cargo bay canopy roof
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.22, 20.6), assets.roofMat);
  canopy.position.set(0.1, 5.55, 0);
  canopy.rotation.z = -0.05;
  canopy.castShadow = Boolean(settings.shadows);
  canopy.receiveShadow = true;
  group.add(canopy);

  // Yellow & blue fascia trim facing approaching trucks (+Z) and road (-X)
  const fasciaRoad = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.55, 20.6), assets.yellowSafetyMat);
  fasciaRoad.position.set(-4.05, 5.38, 0);
  group.add(fasciaRoad);

  // Big illuminated Truck Station signboard facing approaching drivers (+Z) and road (-X)
  const signFrameBack = assets.steelMat;
  const approachSign = new THREE.Mesh(
    new THREE.BoxGeometry(6.8, 2.25, 0.18),
    [signFrameBack, signFrameBack, signFrameBack, signFrameBack, signMat, signMat]
  );
  approachSign.position.set(-1.1, 6.9, 9.8);
  group.add(approachSign);

  const sideSign = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 1.85, 6.0),
    [signMat, signMat, signFrameBack, signFrameBack, signFrameBack, signFrameBack]
  );
  sideSign.position.set(-4.15, 6.3, 0);
  group.add(sideSign);

  // Stacked delivery wooden cargo crates waiting on the dock
  const crateSpecs = [
    [-1.2, 1.35, -7.2, 0.9, 0.8, 0.9],
    [-0.2, 1.35, -6.9, 0.85, 0.8, 0.85],
    [-0.7, 2.15, -7.0, 0.8, 0.8, 0.8],
    [-1.1, 1.35, -4.5, 1.1, 0.8, 1.2],
    [0.2, 1.45, -4.4, 1.0, 1.0, 1.0],
    [-1.3, 1.30, -1.6, 0.9, 0.7, 0.9],
    [-1.1, 1.35, 0.6, 0.95, 0.8, 0.95],
    [-1.1, 2.10, 0.6, 0.72, 0.7, 0.72],
  ];
  for (const [cx, cy, cz, sx, sy, sz] of crateSpecs) {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), assets.crateWoodMat);
    crate.position.set(cx, cy, cz);
    crate.castShadow = Boolean(settings.shadows);
    group.add(crate);
  }

  // Fuel / oil barrels near back pillar
  const drumGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.92, 10);
  for (let i = 0; i < 4; i++) {
    const drum = new THREE.Mesh(drumGeo, i % 2 === 0 ? assets.drumBlueMat : assets.drumRedMat);
    drum.position.set(1.9 - (i % 2) * 0.75, 1.41, -7.8 + Math.floor(i / 2) * 0.8);
    group.add(drum);
  }

  // Safety yellow bollards marking the drop-off bay zone
  const bollardGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.95, 8);
  for (const bz of [-9.4, -0.5, 9.4]) {
    const bol = new THREE.Mesh(bollardGeo, assets.yellowSafetyMat);
    bol.position.set(-3.35, 0.475, bz);
    group.add(bol);
  }

  // Overhead bay lamps (bright cool-white sodium bay lights + warm office lamp)
  const lampGeo = new THREE.BoxGeometry(0.55, 0.12, 1.15);
  for (const lz of [-6.4, 0.0, 6.4]) {
    const lamp = new THREE.Mesh(lampGeo, assets.stationLampMat);
    lamp.position.set(-1.35, 5.26, lz);
    group.add(lamp);

    if (assets.coolGlowSpriteMat && settings.dhabaLights) {
      const sprite = new THREE.Sprite(assets.coolGlowSpriteMat);
      sprite.position.set(-1.35, 4.95, lz);
      sprite.scale.set(4.5, 4.5, 1);
      sprite.userData.skipAONormal = true;
      group.add(sprite);
      if (skipList) skipList.push(sprite);
    }
  }

  return { group, bays, emptyBay, emptyBeacon, lightLocalPos: new THREE.Vector3(-2.6, 4.2, 0), lightColor: 0xd8eeff, lightIntensity: 78, lightDist: 46, disposables: [signTex, signMat] };
}

function applyRoadPlanarReflection(roadMat, uniforms) {
  roadMat.customProgramCacheKey = () => 'road-weather-reflection-v2';
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.tReflection = uniforms.tReflection;
    shader.uniforms.uReflTextureMatrix = uniforms.uReflTextureMatrix;
    shader.uniforms.uReflTime = uniforms.uReflTime;
    shader.uniforms.uReflStrength = uniforms.uReflStrength;
    shader.uniforms.uReflRippleStrength = uniforms.uReflRippleStrength;
    shader.uniforms.uReflPlaneOrigin = uniforms.uReflPlaneOrigin;
    shader.uniforms.uReflEnabled = uniforms.uReflEnabled;
    shader.uniforms.uRainWetness = uniforms.uRainWetness;
    shader.uniforms.uSnowCover = uniforms.uSnowCover;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform mat4 uReflTextureMatrix;
        varying vec4 vReflUv;
        varying vec3 vReflWorldPos;
        varying vec3 vReflWorldNormal;
        varying vec2 vRoadUv;
        `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vec4 reflWorldPosition = modelMatrix * vec4( transformed, 1.0 );
        vReflWorldPos = reflWorldPosition.xyz;
        vReflWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
        vReflUv = uReflTextureMatrix * reflWorldPosition;
        vRoadUv = uv;
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D tReflection;
        uniform float uReflTime;
        uniform float uReflStrength;
        uniform float uReflRippleStrength;
        uniform vec3 uReflPlaneOrigin;
        uniform float uReflEnabled;
        uniform float uRainWetness;
        uniform float uSnowCover;
        varying vec4 vReflUv;
        varying vec3 vReflWorldPos;
        varying vec3 vReflWorldNormal;
        varying vec2 vRoadUv;

        vec2 reflHash22( vec2 p ) {
          vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
          p3 += dot( p3, p3.yzx + 33.33 );
          return fract( ( p3.xx + p3.yz ) * p3.zy );
        }

        // Expanding concentric raindrop ring gradient, strictly contained inside each cell
        vec2 rainRippleLayer( vec2 wp, float t, float cellSize ) {
          vec2 g = wp / cellSize;
          vec2 cell = floor( g );
          vec2 f = fract( g );
          vec2 h = reflHash22( cell );
          vec2 center = 0.34 + 0.32 * h;
          float age = fract( t * ( 0.95 + 0.45 * h.x ) + h.y * 7.31 );
          vec2 d = f - center;
          float dist = length( d );
          float ringR = 0.04 + age * 0.25;
          float dr = ( dist - ringR ) / 0.055;
          float env = exp( -( dr * dr ) );
          float edgeKill = 1.0 - smoothstep( 0.24, 0.34, dist );
          float fade = sin( age * 3.14159265 ) * ( 1.0 - age * 0.35 );
          float wave = cos( ( dist - ringR ) * 44.0 ) * env * edgeKill * fade;
          return ( d / max( dist, 0.002 ) ) * wave;
        }
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        vec3 roadMaskSample = vec3( 0.90, 0.0, 0.0 );
        #ifdef USE_ROUGHNESSMAP
          roadMaskSample = texture2D( roughnessMap, vRoadUv ).rgb;
        #endif
        float puddleMaskG = roadMaskSample.g;
        float dampMaskB   = roadMaskSample.b;
        float liveRough   = mix( 0.88, roadMaskSample.r, uRainWetness );
        float shoulderSnow = clamp( ( 1.0 - smoothstep( 0.04, 0.18, vRoadUv.x ) ) + ( 1.0 - smoothstep( 0.04, 0.18, 1.0 - vRoadUv.x ) ), 0.0, 1.0 );
        float roadSnowPatch = clamp( max( smoothstep( 0.14, 0.56, puddleMaskG + dampMaskB * 0.55 ), shoulderSnow * 0.85 ), 0.0, 1.0 );
        float roadSnowAmt = roadSnowPatch * uSnowCover;
        roughnessFactor = mix( liveRough, 0.88, roadSnowAmt );
        `
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        // Mix clean bright snow right over exact rain-puddle spots & shoulders during Snowfall!
        if ( uSnowCover > 0.01 && roadSnowAmt > 0.005 ) {
          vec3 snowColor = vec3( 0.86, 0.90, 0.96 );
          outgoingLight = mix( outgoingLight, snowColor, roadSnowAmt * 0.92 );
        }

        float activeWetRefl = uRainWetness * ( 1.0 - uSnowCover );
        if ( uReflEnabled > 0.5 && activeWetRefl > 0.01 && vReflUv.w > 0.001 ) {
          // Smooth natural shoreline blending directly from puddleMaskG & dampMaskB
          float puddleZone = smoothstep( 0.06, 0.68, puddleMaskG );
          float dampZone = clamp( max( smoothstep( 0.08, 0.72, dampMaskB ), puddleZone ), 0.0, 1.0 ) * activeWetRefl;

          if ( dampZone > 0.002 ) {
            // Viewing angle Fresnel (stronger at low grazing angles)
            vec3 viewDirW = normalize( cameraPosition - vReflWorldPos );
            float ndotv = clamp( dot( normalize( vReflWorldNormal ), viewDirW ), 0.0, 1.0 );
            float fBase = max( 1.0 - ndotv, 0.0001 );
            float fresnelPuddle = 0.38 + 0.62 * pow( fBase, 2.2 );
            float fresnelDamp = 0.02 + 0.98 * pow( fBase, 3.8 );

            // Fade smoothly far away where the winding slope diverges from the tangent plane
            float planeDist = length( vReflWorldPos.xz - uReflPlaneOrigin.xz );
            float distFade = 1.0 - smoothstep( 55.0, 125.0, planeDist );

            float dampW = dampZone * ( 0.012 + 0.055 * fresnelDamp );
            float puddleW = puddleZone * activeWetRefl * ( 0.34 + 0.52 * fresnelPuddle );
            float reflWeight = clamp( mix( dampW, puddleW, puddleZone ) * distFade * uReflStrength, 0.0, 0.86 );

            if ( reflWeight > 0.002 ) {
              // Animated raindrop impact rings + subtle wind-driven surface tremor
              vec2 wp = vReflWorldPos.xz;
              vec2 r1 = rainRippleLayer( wp, uReflTime, 1.15 );
              vec2 r2 = rainRippleLayer( wp + vec2( 0.53, 0.37 ), uReflTime * 1.13 + 3.1, 0.78 );
              vec2 tremor = vec2(
                sin( wp.x * 3.1 + wp.y * 1.7 + uReflTime * 3.4 ),
                cos( wp.x * 1.9 - wp.y * 2.9 + uReflTime * 2.8 )
              ) * 0.14;

              // Stronger crisp ripple distortion in puddles, gentle break-up on damp asphalt
              float rippleAmt = mix( 0.0020, 0.0075, puddleZone ) * uReflRippleStrength;
              vec2 rippleOffset = ( r1 * 0.65 + r2 * 0.55 + tremor ) * rippleAmt;
              vec2 baseUv = vReflUv.xy / vReflUv.w;
              float screenFade =
                smoothstep( 0.0, 0.07, baseUv.x ) * ( 1.0 - smoothstep( 0.93, 1.0, baseUv.x ) ) *
                smoothstep( 0.0, 0.06, baseUv.y ) * ( 1.0 - smoothstep( 0.94, 1.0, baseUv.y ) );
              reflWeight *= screenFade;
              if ( reflWeight <= 0.002 ) {
                // Outside reflection viewport margin — skip border clamp smear completely
                baseUv = vec2( 0.5 );
              }
              vec2 uvCenter = clamp( baseUv + rippleOffset, vec2( 0.002 ), vec2( 0.998 ) );

              vec3 reflColor;
              if ( puddleZone > 0.85 ) {
                // Crisp mirror reflection inside standing water puddles
                reflColor = texture2D( tReflection, uvCenter ).rgb;
              } else {
                // Softly diffused 5-tap blur on damp asphalt so it reads as wet sheen, not a flat mirror
                float spread = mix( 0.0095, 0.0012, puddleZone );
                vec3 sum = texture2D( tReflection, uvCenter ).rgb * 0.36;
                sum += texture2D( tReflection, clamp( uvCenter + vec2( spread, 0.0 ), vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.16;
                sum += texture2D( tReflection, clamp( uvCenter - vec2( spread, 0.0 ), vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.16;
                sum += texture2D( tReflection, clamp( uvCenter + vec2( 0.0, spread * 1.35 ), vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.16;
                sum += texture2D( tReflection, clamp( uvCenter - vec2( 0.0, spread * 1.35 ), vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.16;
                reflColor = sum;
              }

              // Blend linear HDR reflection cleanly & add subtle pale concentric rain-ring glints inside puddles
              if ( reflColor.r >= 0.0 && reflColor.g >= 0.0 && reflColor.b >= 0.0 && reflColor.r < 64.0 && reflColor.g < 64.0 && reflColor.b < 64.0 ) {
                vec2 ringVis = ( r1 + r2 );
                float ringMag = clamp( length( ringVis ) * 1.15, 0.0, 1.0 ) * puddleZone * distFade * screenFade;
                vec3 rippledRefl = reflColor + vec3( 0.14, 0.16, 0.19 ) * ringMag;
                outgoingLight = mix( outgoingLight, rippledRefl, reflWeight );
              }
            }
          }
        }
        #include <opaque_fragment>
        `
      );
  };
}



export function createRoad(scene, settings, glCaps = null) {
  const upVec = new THREE.Vector3(0, 1, 0);
  const group = new THREE.Group();
  const roadSurfaceGroup = new THREE.Group(); // hidden cleanly during planar reflection pass
  const roadPropsGroup = new THREE.Group();   // barriers, walls, milestones, dhabas, stations (reflected!)
  group.add(roadSurfaceGroup);
  group.add(roadPropsGroup);

  const isWet = Boolean(settings.wetSurfaces);
  const useRoughMap = settings.roadRoughnessMap !== false;
  const useNormMap = settings.roadNormalMap !== false;
  const normScale = settings.roadNormalScale ?? 1.15;
  const roadTex = createRoadTextures(isWet);

  // Shared planar reflection target (~0.35x in 60 FPS, 0.48x High, 0.60x Ultra)
  const reflEnabled = Boolean(settings.planarReflections && isWet);
  const reflScale = THREE.MathUtils.clamp(settings.reflectionResolutionScale ?? 0.35, 0.2, 1.0);
  const initDpr = Math.min(window.devicePixelRatio || 1, settings.pixelRatioCap ?? 1.0);
  const initW = Math.max(1, Math.round(window.innerWidth * initDpr * reflScale));
  const initH = Math.max(1, Math.round(window.innerHeight * initDpr * reflScale));
  const reflUseHalf = glCaps ? Boolean(glCaps.halfFloatRT) : true;

  const reflRT = new THREE.WebGLRenderTarget(initW, initH, {
    format: THREE.RGBAFormat,
    type: reflUseHalf ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
  });

  const reflTextureMatrix = new THREE.Matrix4();
  const reflUniforms = {
    tReflection: { value: reflRT.texture },
    uReflTextureMatrix: { value: reflTextureMatrix },
    uReflTime: { value: 0 },
    uReflStrength: { value: settings.reflectionStrength ?? 1.0 },
    uReflRippleStrength: { value: settings.reflectionRippleStrength ?? 1.0 },
    uReflPlaneOrigin: { value: new THREE.Vector3() },
    uReflEnabled: { value: reflEnabled ? 1.0 : 0.0 },
    uRainWetness: { value: 0.0 },
    uSnowCover: { value: 0.0 },
  };

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex.map,
    color: 0xffffff,
    roughness: useRoughMap ? 1.0 : (isWet ? 0.50 : 0.95),
    roughnessMap: useRoughMap ? roadTex.roughnessMap : null,
    normalMap: useNormMap ? roadTex.normalMap : null,
    normalScale: new THREE.Vector2(normScale, normScale),
    metalness: 0.0,
    envMapIntensity: isWet ? 0.55 : 0.50,
  });
  applyRoadPlanarReflection(roadMat, reflUniforms);

  const apronMat = new THREE.MeshStandardMaterial({
    map: createGravelTexture(),
    color: isWet ? 0x7c7f82 : 0xffffff,
    roughness: isWet ? 0.62 : 0.96,
  });

  const wallMat = new THREE.MeshStandardMaterial({
    map: createStoneWallTexture(),
    color: isWet ? 0x8b8e90 : 0xffffff,
    roughness: isWet ? 0.62 : 0.94,
    envMapIntensity: isWet ? 1.35 : 1.0,
  });

  const barrierGeo = new THREE.BoxGeometry(0.46, 0.78, 1.55);
  const barrierMat = new THREE.MeshStandardMaterial({
    map: createBarrierStripeTexture(),
    color: isWet ? 0xcfd4da : 0xffffff,
    roughness: isWet ? 0.42 : 0.72,
    metalness: 0.04,
    envMapIntensity: isWet ? 1.45 : 1.0,
  });

  const milestoneGeo = new THREE.BoxGeometry(0.42, 0.85, 0.24);
  const sharedAssets = createSharedRoadAssets(settings);

  // Reusable local PointLight moved to whichever Dhaba or Truck Station is closest to the truck
  const stopPointLight = settings.dhabaLights
    ? new THREE.PointLight(0xffb55c, 56, 36, 1.55)
    : null;
  if (stopPointLight) {
    stopPointLight.castShadow = false;
    stopPointLight.visible = false;
    roadPropsGroup.add(stopPointLight);
  }
  const activeStopLightWorld = new THREE.Vector3();

  // Active streamed chunks keyed by integer index k (chunk spans [k*40, (k+1)*40])
  const chunks = new Map();
  const skipSet = new Set();
  const activeStops = []; // { type, index, s, km, lightWorldPos, lightColor, lightIntensity, lightDist }
  const chunksBehind = settings.chunksBehind ?? 2;
  let chunksAhead = Math.ceil((settings.renderDistance ?? 500) / CHUNK_LENGTH) + 1;

  const dummy = new THREE.Object3D();
  const basis = new THREE.Matrix4();
  const tmpNegT = new THREE.Vector3();

  function buildChunk(k) {
    const sStart = k * CHUNK_LENGTH;
    const sEnd = sStart + CHUNK_LENGTH;
    const segs = 12;

    const surfaceGroup = new THREE.Group();
    const propsGroup = new THREE.Group();
    const disposables = [];
    const chunkSkips = [];
    const chunkStops = [];

    // 1. Two-lane asphalt road ribbon
    const roadPos = new Float32Array((segs + 1) * 6);
    const roadUV = new Float32Array((segs + 1) * 4);
    const roadIdx = [];
    let hasApron = false;

    for (let i = 0; i <= segs; i++) {
      const s = sStart + (i / segs) * CHUNK_LENGTH;
      const sample = sampleRoad(s);
      if (getApronExtraRight(s) > 0.05) hasApron = true;

      const lx = sample.point.x - sample.right.x * ROAD_HALF_WIDTH;
      const ly = sample.point.y;
      const lz = sample.point.z - sample.right.z * ROAD_HALF_WIDTH;
      const rx = sample.point.x + sample.right.x * ROAD_HALF_WIDTH;
      const ry = sample.point.y;
      const rz = sample.point.z + sample.right.z * ROAD_HALF_WIDTH;

      const p6 = i * 6;
      roadPos[p6] = lx; roadPos[p6 + 1] = ly; roadPos[p6 + 2] = lz;
      roadPos[p6 + 3] = rx; roadPos[p6 + 4] = ry; roadPos[p6 + 5] = rz;

      const u4 = i * 4;
      const v = s / 28.0;
      roadUV[u4] = 0; roadUV[u4 + 1] = v;
      roadUV[u4 + 2] = 1; roadUV[u4 + 3] = v;

      if (i < segs) {
        const a = i * 2;
        roadIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUV, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    surfaceGroup.add(roadMesh);
    disposables.push(roadGeo);

    // 2. Valley-side gravel apron (only created on chunks near Dhabas or 10 km Truck Stations!)
    if (hasApron) {
      const aPos = new Float32Array((segs + 1) * 6);
      const aUV = new Float32Array((segs + 1) * 4);
      const aIdx = [];
      for (let i = 0; i <= segs; i++) {
        const s = sStart + (i / segs) * CHUNK_LENGTH;
        const sample = sampleRoad(s);
        const extra = getApronExtraRight(s);
        const innerOff = 4.15;
        const outerOff = ROAD_HALF_WIDTH + Math.max(extra, 0.05);

        const p6 = i * 6;
        aPos[p6] = sample.point.x + sample.right.x * innerOff;
        aPos[p6 + 1] = sample.point.y - 0.015;
        aPos[p6 + 2] = sample.point.z + sample.right.z * innerOff;
        aPos[p6 + 3] = sample.point.x + sample.right.x * outerOff;
        aPos[p6 + 4] = sample.point.y - 0.015;
        aPos[p6 + 5] = sample.point.z + sample.right.z * outerOff;

        const u4 = i * 4;
        aUV[u4] = 0; aUV[u4 + 1] = s / 10.0;
        aUV[u4 + 2] = Math.max(0.2, extra / 8.0); aUV[u4 + 3] = s / 10.0;

        if (i < segs) {
          const a = i * 2;
          aIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const apronGeo = new THREE.BufferGeometry();
      apronGeo.setAttribute('position', new THREE.BufferAttribute(aPos, 3));
      apronGeo.setAttribute('uv', new THREE.BufferAttribute(aUV, 2));
      apronGeo.setIndex(aIdx);
      apronGeo.computeVertexNormals();
      const apronMesh = new THREE.Mesh(apronGeo, apronMat);
      apronMesh.receiveShadow = true;
      surfaceGroup.add(apronMesh);
      disposables.push(apronGeo);
    }

    // 3. Valley-side stone retaining wall skirt
    const wPos = new Float32Array((segs + 1) * 6);
    const wUV = new Float32Array((segs + 1) * 4);
    const wIdx = [];
    for (let i = 0; i <= segs; i++) {
      const s = sStart + (i / segs) * CHUNK_LENGTH;
      const sample = sampleRoad(s);
      const edgeOff = ROAD_HALF_WIDTH + getApronExtraRight(s);
      const tx = sample.point.x + sample.right.x * edgeOff;
      const ty = sample.point.y;
      const tz = sample.point.z + sample.right.z * edgeOff;
      const p6 = i * 6;
      wPos[p6] = tx; wPos[p6 + 1] = ty + 0.06; wPos[p6 + 2] = tz;
      wPos[p6 + 3] = tx; wPos[p6 + 4] = ty - 26.0; wPos[p6 + 5] = tz;
      const u4 = i * 4;
      wUV[u4] = s / 10.0; wUV[u4 + 1] = 0;
      wUV[u4 + 2] = s / 10.0; wUV[u4 + 3] = 3;
      if (i < segs) {
        const a = i * 2;
        wIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
    wallGeo.setAttribute('uv', new THREE.BufferAttribute(wUV, 2));
    wallGeo.setIndex(wIdx);
    wallGeo.computeVertexNormals();
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.receiveShadow = true;
    propsGroup.add(wallMesh);
    disposables.push(wallGeo);

    // 4. Black & yellow roadside barriers (12 per 40 m chunk = 3.33 m spacing)
    if (settings.barriers) {
      const bCount = 12;
      const spacing = CHUNK_LENGTH / bCount;
      const barriers = new THREE.InstancedMesh(barrierGeo, barrierMat, bCount);
      barriers.castShadow = Boolean(settings.shadows);
      barriers.receiveShadow = true;
      for (let i = 0; i < bCount; i++) {
        const s = sStart + (i + 0.5) * spacing;
        const sample = sampleRoad(s);
        const offset = ROAD_HALF_WIDTH - 0.12 + getApronExtraRight(s);
        dummy.position.copy(sample.point).addScaledVector(sample.right, offset);
        dummy.position.y += 0.36;
        tmpNegT.copy(sample.tangent).negate();
        basis.makeBasis(sample.right, upVec, tmpNegT);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        barriers.setMatrixAt(i, dummy.matrix);
      }
      barriers.instanceMatrix.needsUpdate = true;
      barriers.computeBoundingSphere();
      propsGroup.add(barriers);
    }

    // 5. NH-5 Milestone every 200 m (k % 5 === 2, so first at ~100 m)
    if (k >= 1 && k % 5 === 2) {
      const msS = sStart + 20;
      const msSample = sampleRoad(msS);
      const kmLeft = Math.max(1, 5 - (Math.floor(msS / 1000) % 5));
      const msTex = createMilestoneTexture(String(kmLeft));
      const msMat = new THREE.MeshStandardMaterial({
        map: msTex,
        roughness: isWet ? 0.34 : 0.85,
      });
      const stone = new THREE.Mesh(milestoneGeo, msMat);
      stone.position.copy(msSample.point).addScaledVector(msSample.right, -ROAD_HALF_WIDTH - 0.35);
      stone.position.y += 0.42;
      tmpNegT.copy(msSample.tangent).negate();
      basis.makeBasis(msSample.right, upVec, tmpNegT);
      stone.quaternion.setFromRotationMatrix(basis);
      propsGroup.add(stone);
      disposables.push(msTex, msMat);
    }

    // 6. Pahad Dhaba stop (320 m first, then every 2.5 km skipping 5 km stations)
    const dhabaInfo = getDhabaForRange(sStart, sEnd);
    if (dhabaInfo) {
      const ds = sampleRoad(dhabaInfo.s);
      const dhabaObj = buildDhabaInstance(sharedAssets, settings, chunkSkips);
      dhabaObj.group.position.copy(ds.point).addScaledVector(ds.right, 10.8);
      tmpNegT.copy(ds.tangent).negate();
      basis.makeBasis(ds.right, upVec, tmpNegT);
      dhabaObj.group.quaternion.setFromRotationMatrix(basis);
      dhabaObj.group.updateMatrixWorld(true);
      propsGroup.add(dhabaObj.group);
      disposables.push(...dhabaObj.disposables);

      const lightW = dhabaObj.lightLocalPos.clone().applyMatrix4(dhabaObj.group.matrixWorld);
      chunkStops.push({
        ...dhabaInfo,
        lightWorldPos: lightW,
        lightColor: dhabaObj.lightColor,
        lightIntensity: dhabaObj.lightIntensity,
        lightDist: dhabaObj.lightDist,
      });
    }

    // 7. Freight Truck Station every exact 5 km (deliver old packages & load new packages!)
    const stationInfo = getStationForRange(sStart, sEnd);
    if (stationInfo) {
      const ss = sampleRoad(stationInfo.s);
      const stObj = buildTruckStationInstance(sharedAssets, settings, stationInfo, chunkSkips);
      stObj.group.position.copy(ss.point).addScaledVector(ss.right, 15.2);
      tmpNegT.copy(ss.tangent).negate();
      basis.makeBasis(ss.right, upVec, tmpNegT);
      stObj.group.quaternion.setFromRotationMatrix(basis);
      stObj.group.updateMatrixWorld(true);
      propsGroup.add(stObj.group);
      disposables.push(...stObj.disposables);

      const lightW = stObj.lightLocalPos.clone().applyMatrix4(stObj.group.matrixWorld);
      chunkStops.push({
        ...stationInfo,
        bays: stObj.bays,
        emptyBay: stObj.emptyBay,
        emptyBeacon: stObj.emptyBeacon,
        lightWorldPos: lightW,
        lightColor: stObj.lightColor,
        lightIntensity: stObj.lightIntensity,
        lightDist: stObj.lightDist,
      });
    }

    for (const sk of chunkSkips) skipSet.add(sk);
    roadSurfaceGroup.add(surfaceGroup);
    roadPropsGroup.add(propsGroup);

    return { k, surfaceGroup, propsGroup, disposables, chunkSkips, chunkStops };
  }

  function disposeChunk(chunk) {
    roadSurfaceGroup.remove(chunk.surfaceGroup);
    roadPropsGroup.remove(chunk.propsGroup);
    for (const sk of chunk.chunkSkips) skipSet.delete(sk);
    for (const d of chunk.disposables) d.dispose();
  }

  let lastCenterChunk = -999999;

  function updateChunks(currentS) {
    const centerChunk = Math.floor(Math.max(0, currentS) / CHUNK_LENGTH);
    if (centerChunk === lastCenterChunk) return;
    lastCenterChunk = centerChunk;

    const minK = Math.max(0, centerChunk - chunksBehind);
    const maxK = centerChunk + chunksAhead;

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

    activeStops.length = 0;
    for (const chunk of chunks.values()) {
      for (const st of chunk.chunkStops) {
        activeStops.push(st);
      }
    }
  }

  // Build initial highway window around spawn (s = 8)
  updateChunks(8);
  scene.add(group);

  // Move single local PointLight smoothly onto nearest Dhaba or Truck Station
  const _snowTmpCol = new THREE.Color();
  function setWeather(wetFactor, snowFactor) {
    reflUniforms.uRainWetness.value = THREE.MathUtils.clamp(wetFactor, 0, 1);
    reflUniforms.uSnowCover.value = THREE.MathUtils.clamp(snowFactor, 0, 1);
    const sc = THREE.MathUtils.clamp(snowFactor, 0, 1);
    apronMat.color.setHex(0x7c7f82).lerp(_snowTmpCol.setHex(0xdce6f0), sc * 0.85);
    sharedAssets.roofMat.color.setHex(0x56616a).lerp(_snowTmpCol.setHex(0xdce6f2), sc * 0.72);
    sharedAssets.tarpMat.color.setHex(0x15417a).lerp(_snowTmpCol.setHex(0xc8d8e6), sc * 0.60);
    wallMat.color.setHex(0x8b8e90).lerp(_snowTmpCol.setHex(0xd4dee8), sc * 0.55);
  }

  function setRoadNormalScale(val) {
    roadMat.normalScale.set(val, val);
  }

  function setRenderDistance(distM, currentS) {
    chunksAhead = Math.max(4, Math.ceil(distM / CHUNK_LENGTH) + 1);
    lastCenterChunk = -999999;
    updateChunks(currentS);
  }

  function animateBeacons(simTime) {
    for (let i = 0; i < activeStops.length; i++) {
      const b = activeStops[i].emptyBeacon;
      if (b) {
        b.position.y = 4.5 + Math.sin(simTime * 3.2) * 0.45;
        b.rotation.y = simTime * 1.4;
      }
    }
  }

  function updateStopLight(currentS) {
    let nearest = null;
    let bestD = Infinity;
    for (let i = 0; i < activeStops.length; i++) {
      const st = activeStops[i];
      const d = Math.abs(st.s - currentS);
      if (d < bestD) {
        bestD = d;
        nearest = st;
      }
    }
    if (nearest && bestD < 180) {
      activeStopLightWorld.copy(nearest.lightWorldPos);
      if (stopPointLight) {
        stopPointLight.visible = true;
        stopPointLight.position.copy(nearest.lightWorldPos);
        stopPointLight.color.setHex(nearest.lightColor);
        stopPointLight.intensity = nearest.lightIntensity;
        stopPointLight.distance = nearest.lightDist;
      }
      return nearest;
    }
    if (stopPointLight) stopPointLight.visible = false;
    activeStopLightWorld.set(0, -9999, 0);
    return null;
  }

  // --- Mirrored-Camera Planar Reflections ---
  const virtualCamera = new THREE.PerspectiveCamera();
  const camWorldPos = new THREE.Vector3();
  const camRotMat = new THREE.Matrix4();
  const camLookAtPos = new THREE.Vector3();
  const viewVec = new THREE.Vector3();
  const targetVec = new THREE.Vector3();
  const upDirVec = new THREE.Vector3();
  const planeClipOrigin = new THREE.Vector3();
  const clipPlane = new THREE.Plane();
  const clipVec = new THREE.Vector4();
  const qVec = new THREE.Vector4();
  const clipBias = settings.reflectionClipBias ?? 0.003;
  let reflTypeChecked = false;
  let reflDisabledByError = false;
  let curReflScale = reflScale;

  function resizeReflection(width, height, dpr) {
    const rw = Math.max(1, Math.round(width * dpr * curReflScale));
    const rh = Math.max(1, Math.round(height * dpr * curReflScale));
    if (reflRT.width !== rw || reflRT.height !== rh) {
      reflRT.setSize(rw, rh);
    }
  }

  function setReflectionScale(scale, width, height, dpr) {
    curReflScale = THREE.MathUtils.clamp(scale, 0.2, 1.0);
    resizeReflection(width, height, dpr);
  }

  function updateReflection(renderer, targetScene, camera, roadS, elapsed, extraHidden = []) {
    reflUniforms.uReflTime.value = elapsed;
    if (!reflEnabled || reflDisabledByError || reflUniforms.uRainWetness.value < 0.02 || reflUniforms.uSnowCover.value > 0.5) {
      reflUniforms.uReflEnabled.value = 0.0;
      return;
    }

    if (!reflTypeChecked) {
      reflTypeChecked = true;
      const gl = renderer.getContext();
      const canHalf = Boolean(
        (gl.getExtension('EXT_color_buffer_float') ||
          gl.getExtension('EXT_color_buffer_half_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float')) &&
        (renderer.capabilities.isWebGL2 || gl.getExtension('OES_texture_half_float_linear'))
      );
      if (!canHalf && reflRT.texture.type === THREE.HalfFloatType) {
        reflRT.texture.type = THREE.UnsignedByteType;
        reflRT.dispose();
      }
    }

    const planeSample = sampleRoad(roadS);
    const planeOrigin = planeSample.point;
    const planeNormal = planeSample.normal;
    reflUniforms.uReflPlaneOrigin.value.copy(planeOrigin);

    camera.updateMatrixWorld();
    camWorldPos.setFromMatrixPosition(camera.matrixWorld);

    viewVec.subVectors(camWorldPos, planeOrigin);
    if (viewVec.dot(planeNormal) <= 0.05) {
      reflUniforms.uReflEnabled.value = 0.0;
      return;
    }
    reflUniforms.uReflEnabled.value = 1.0;

    viewVec.subVectors(planeOrigin, camWorldPos);
    viewVec.reflect(planeNormal).negate();
    viewVec.add(planeOrigin);

    camRotMat.extractRotation(camera.matrixWorld);
    camLookAtPos.set(0, 0, -1).applyMatrix4(camRotMat).add(camWorldPos);

    targetVec.subVectors(planeOrigin, camLookAtPos);
    targetVec.reflect(planeNormal).negate();
    targetVec.add(planeOrigin);

    upDirVec.set(0, 1, 0).applyMatrix4(camRotMat).reflect(planeNormal);

    virtualCamera.position.copy(viewVec);
    virtualCamera.up.copy(upDirVec);
    virtualCamera.lookAt(targetVec);
    virtualCamera.near = camera.near;
    virtualCamera.far = camera.far;
    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.updateMatrixWorld(true);
    virtualCamera.matrixWorldInverse.copy(virtualCamera.matrixWorld).invert();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    reflTextureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    reflTextureMatrix.multiply(virtualCamera.projectionMatrix);
    reflTextureMatrix.multiply(virtualCamera.matrixWorldInverse);

    planeClipOrigin.copy(planeOrigin).addScaledVector(planeNormal, -0.06);
    clipPlane.setFromNormalAndCoplanarPoint(planeNormal, planeClipOrigin);
    clipPlane.applyMatrix4(virtualCamera.matrixWorldInverse);

    clipVec.set(clipPlane.normal.x, clipPlane.normal.y, clipPlane.normal.z, clipPlane.constant);
    const pm = virtualCamera.projectionMatrix.elements;
    qVec.x = (Math.sign(clipVec.x) + pm[8]) / pm[0];
    qVec.y = (Math.sign(clipVec.y) + pm[9]) / pm[5];
    qVec.z = -1.0;
    qVec.w = (1.0 + pm[10]) / pm[14];

    const dotCQ = clipVec.dot(qVec);
    if (Math.abs(dotCQ) > 1e-6) {
      clipVec.multiplyScalar(2.0 / dotCQ);
      pm[2] = clipVec.x;
      pm[6] = clipVec.y;
      pm[10] = clipVec.z + 1.0 - clipBias;
      pm[14] = clipVec.w;
    }

    const prevRT = renderer.getRenderTarget();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevSurfVis = roadSurfaceGroup.visible;
    const prevExtraVis = extraHidden.map((obj) => (obj ? obj.visible : false));

    try {
      roadSurfaceGroup.visible = false;
      for (let i = 0; i < extraHidden.length; i++) {
        if (extraHidden[i]) extraHidden[i].visible = false;
      }
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(reflRT);
      renderer.clear(true, true, false);
      renderer.render(targetScene, virtualCamera);
    } catch (err) {
      console.warn('Planar reflection disabled after WebGL error:', err);
      reflDisabledByError = true;
      reflUniforms.uReflEnabled.value = 0.0;
    } finally {
      roadSurfaceGroup.visible = prevSurfVis;
      for (let i = 0; i < extraHidden.length; i++) {
        if (extraHidden[i]) extraHidden[i].visible = prevExtraVis[i];
      }
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.setRenderTarget(prevRT);
    }
  }

  return {
    group,
    roadHalfWidth: ROAD_HALF_WIDTH,
    dhabaPosition: activeStopLightWorld,
    skipObjects: skipSet,
    activeStops,
    sampleRoad,
    getApronExtraRight,
    updateChunks,
    updateStopLight,
    setWeather,
    setRoadNormalScale,
    setRenderDistance,
    animateBeacons,
    updateReflection,
    resizeReflection,
    setReflectionScale,
  };
}
