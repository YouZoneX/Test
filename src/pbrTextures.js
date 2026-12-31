import * as THREE from 'three';

function hash2P(ix, iy, px, py, seed = 0) {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  const n = Math.sin(wx * 127.1 + wy * 311.7 + px * 17.3 + py * 29.1 + seed) * 43758.5453123;
  return n - Math.floor(n);
}

function noiseP(u, v, px, py, seed = 0) {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2P(ix, iy, px, py, seed);
  const b = hash2P(ix + 1, iy, px, py, seed);
  const c = hash2P(ix, iy + 1, px, py, seed);
  const d = hash2P(ix + 1, iy + 1, px, py, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function configureTex(tex, isColor, repeatX = 1, repeatY = 1, aniso = 4) {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = aniso;
  tex.channel = 0; // Use primary UV (channel 0) for aoMap/roughnessMap/metalnessMap in Three.js 0.181
  tex.needsUpdate = true;
  return tex;
}

function buildMapsFromHeight(heights, albedo, roughArr, aoArr, metalArr, size, normalStrength, rx = 1, ry = 1) {
  const total = size * size;
  const normalData = new Uint8Array(total * 4);
  const roughData = new Uint8Array(total * 4);
  const aoData = new Uint8Array(total * 4);
  const metalData = metalArr ? new Uint8Array(total * 4) : null;

  const sampleH = (x, y) => heights[(((y % size) + size) % size) * size + (((x % size) + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p4 = idx * 4;

      const gx = (sampleH(x + 1, y - 1) + 2 * sampleH(x + 1, y) + sampleH(x + 1, y + 1)) -
                 (sampleH(x - 1, y - 1) + 2 * sampleH(x - 1, y) + sampleH(x - 1, y + 1));
      const gy = (sampleH(x - 1, y + 1) + 2 * sampleH(x, y + 1) + sampleH(x + 1, y + 1)) -
                 (sampleH(x - 1, y - 1) + 2 * sampleH(x, y - 1) + sampleH(x + 1, y - 1));

      let nx = -gx * normalStrength;
      let ny = -gy * normalStrength;
      let nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;

      normalData[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;

      const rv = Math.round(THREE.MathUtils.clamp(roughArr[idx], 0, 1) * 255);
      roughData[p4] = rv; roughData[p4 + 1] = rv; roughData[p4 + 2] = rv; roughData[p4 + 3] = 255;

      const av = Math.round(THREE.MathUtils.clamp(aoArr[idx], 0, 1) * 255);
      aoData[p4] = av; aoData[p4 + 1] = av; aoData[p4 + 2] = av; aoData[p4 + 3] = 255;

      if (metalData) {
        const mv = Math.round(THREE.MathUtils.clamp(metalArr[idx], 0, 1) * 255);
        metalData[p4] = mv; metalData[p4 + 1] = mv; metalData[p4 + 2] = mv; metalData[p4 + 3] = 255;
      }
    }
  }

  return {
    map: configureTex(new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat), true, rx, ry),
    normalMap: configureTex(new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat), false, rx, ry),
    roughnessMap: configureTex(new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat), false, rx, ry),
    aoMap: configureTex(new THREE.DataTexture(aoData, size, size, THREE.RGBAFormat), false, rx, ry),
    metalnessMap: metalData
      ? configureTex(new THREE.DataTexture(metalData, size, size, THREE.RGBAFormat), false, rx, ry)
      : null,
  };
}

export function createStoneWallPBR(size = 256, wet = true) {
  const total = size * size;
  const h = new Float32Array(total);
  const albedo = new Uint8Array(total * 4);
  const rough = new Float32Array(total);
  const ao = new Float32Array(total);
  const rows = 8;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const rv = (v * rows) % 1;
    const offset = (row % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;
      const cols = 4;
      const cu = ((u * cols + offset) % 1);
      const mortar = Math.min(rv, 1 - rv) < 0.085 || Math.min(cu, 1 - cu) < 0.045;
      const grain = noiseP(u, v, 24, 24, 3.1) * 0.6 + noiseP(u, v, 48, 48, 8.7) * 0.4;
      const blockTone = hash2P(Math.floor(u * cols + offset), row, cols, rows, 11.0);

      if (mortar) {
        h[idx] = 0.14 + grain * 0.10;
        ao[idx] = 0.42;
        rough[idx] = wet ? 0.68 : 0.96;
        albedo[p4] = 56; albedo[p4 + 1] = 54; albedo[p4 + 2] = 50; albedo[p4 + 3] = 255;
      } else {
        const edge = Math.min(Math.min(rv, 1 - rv) / 0.18, Math.min(cu, 1 - cu) / 0.10, 1.0);
        h[idx] = 0.58 + edge * 0.24 + (grain - 0.5) * 0.20;
        ao[idx] = 0.72 + edge * 0.28;
        rough[idx] = wet ? (0.42 + grain * 0.24) : (0.78 + grain * 0.16);
        const base = 92 + blockTone * 42 + (grain - 0.5) * 26;
        const w = wet ? 0.86 : 1.0;
        albedo[p4] = Math.round(Math.min(255, (base + 8) * w));
        albedo[p4 + 1] = Math.round(Math.min(255, (base + 2) * w));
        albedo[p4 + 2] = Math.round(Math.min(255, (base - 6) * w));
        albedo[p4 + 3] = 255;
      }
    }
  }
  return buildMapsFromHeight(h, albedo, rough, ao, null, size, 3.6);
}

export function createGravelPBR(size = 256, wet = true) {
  const total = size * size;
  const h = new Float32Array(total);
  const albedo = new Uint8Array(total * 4);
  const rough = new Float32Array(total);
  const ao = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;
      const n1 = noiseP(u, v, 14, 14, 2.2);
      const n2 = noiseP(u, v, 32, 32, 7.9);
      const n3 = noiseP(u, v, 64, 64, 13.4);
      const pebble = n1 * 0.35 + n2 * 0.40 + n3 * 0.25;
      h[idx] = pebble;
      ao[idx] = 0.58 + pebble * 0.42;
      rough[idx] = wet ? (0.48 + (1.0 - pebble) * 0.32) : (0.82 + (1.0 - pebble) * 0.16);
      const shade = (92 + pebble * 72) * (wet ? 0.84 : 1.0);
      albedo[p4] = Math.round(shade * 1.04);
      albedo[p4 + 1] = Math.round(shade * 0.94);
      albedo[p4 + 2] = Math.round(shade * 0.80);
      albedo[p4 + 3] = 255;
    }
  }
  return buildMapsFromHeight(h, albedo, rough, ao, null, size, 2.4, 3, 5);
}

export function createCorrugatedMetalPBR(size = 256, wet = true) {
  const total = size * size;
  const h = new Float32Array(total);
  const albedo = new Uint8Array(total * 4);
  const rough = new Float32Array(total);
  const ao = new Float32Array(total);
  const metal = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;
      const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 2.0 * 14.0);
      const rustMask = THREE.MathUtils.smoothstep(noiseP(u, v, 6, 6, 5.5), 0.58, 0.84);
      const micro = noiseP(u, v, 28, 28, 19.2);

      h[idx] = wave * 0.85 + micro * 0.15;
      ao[idx] = 0.62 + wave * 0.38;
      metal[idx] = (1.0 - rustMask * 0.85) * 0.82;
      rough[idx] = THREE.MathUtils.lerp(wet ? 0.24 : 0.44, 0.86, rustMask) + (micro - 0.5) * 0.08;

      const r = THREE.MathUtils.lerp(88 + wave * 28, 118, rustMask);
      const g = THREE.MathUtils.lerp(98 + wave * 28, 66, rustMask);
      const b = THREE.MathUtils.lerp(108 + wave * 30, 42, rustMask);
      albedo[p4] = Math.round(r); albedo[p4 + 1] = Math.round(g); albedo[p4 + 2] = Math.round(b); albedo[p4 + 3] = 255;
    }
  }
  return buildMapsFromHeight(h, albedo, rough, ao, metal, size, 3.2, 2, 2);
}

export function createTireTreadPBR(size = 128) {
  const total = size * size;
  const h = new Float32Array(total);
  const albedo = new Uint8Array(total * 4);
  const rough = new Float32Array(total);
  const ao = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;
      const groove = (Math.abs(u - 0.32) < 0.05 || Math.abs(u - 0.68) < 0.05);
      const lug = Math.sin((v * 18.0 + Math.abs(u - 0.5) * 3.0) * Math.PI * 2.0) > -0.25;
      const raised = !groove && lug;
      h[idx] = raised ? 0.88 : 0.20;
      ao[idx] = raised ? 1.0 : 0.40;
      rough[idx] = raised ? 0.72 : 0.94;
      const c = raised ? 38 : 18;
      albedo[p4] = c; albedo[p4 + 1] = c + 1; albedo[p4 + 2] = c + 2; albedo[p4 + 3] = 255;
    }
  }
  return buildMapsFromHeight(h, albedo, rough, ao, null, size, 3.0, 1, 2);
}

export function createTarpWeavePBR(size = 128) {
  const total = size * size;
  const h = new Float32Array(total);
  const albedo = new Uint8Array(total * 4);
  const rough = new Float32Array(total);
  const ao = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;
      const weave = 0.5 + 0.25 * Math.sin(u * Math.PI * 2 * 32) + 0.25 * Math.sin(v * Math.PI * 2 * 32);
      const fold = noiseP(u, v, 4, 8, 9.4);
      h[idx] = weave * 0.45 + fold * 0.55;
      ao[idx] = 0.68 + fold * 0.32;
      rough[idx] = 0.64 + (1.0 - weave) * 0.22;
      const c = 76 + fold * 40;
      albedo[p4] = Math.round(c * 0.88);
      albedo[p4 + 1] = Math.round(c * 1.0);
      albedo[p4 + 2] = Math.round(c * 0.91);
      albedo[p4 + 3] = 255;
    }
  }
  return buildMapsFromHeight(h, albedo, rough, ao, null, size, 2.0, 3, 2);
}
