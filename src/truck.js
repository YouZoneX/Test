import * as THREE from 'three';
import { createTireTreadPBR, createTarpWeavePBR } from './pbrTextures.js';

function makeSubUVPlane(width, height, u0, v0, u1, v1) {
  const geo = new THREE.PlaneGeometry(width, height);
  const uv = geo.attributes.uv;
  // PlaneGeometry default vertex order: TL(0,1), TR(1,1), BL(0,0), BR(1,0)
  uv.setXY(0, u0, v1);
  uv.setXY(1, u1, v1);
  uv.setXY(2, u0, v0);
  uv.setXY(3, u1, v0);
  uv.needsUpdate = true;
  return geo;
}

function createContactShadowTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const g = ctx.createRadialGradient(w / 2, h / 2, 12, w / 2, h / 2, h * 0.48);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.72)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.42)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.save();
  ctx.scale(0.62, 1.0);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(w / (2 * 0.62), h / 2, h * 0.46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const drawWheelBlob = (cx, cy, rx, ry) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const wg = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1.0);
    wg.addColorStop(0.0, 'rgba(0, 0, 0, 0.78)');
    wg.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawWheelBlob(34, 54, 16, 26);
  drawWheelBlob(94, 54, 16, 26);
  drawWheelBlob(32, 198, 22, 28);
  drawWheelBlob(96, 198, 22, 28);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHeadlightHaloTexture() {
  const s = 64;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 1, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, 'rgba(255, 248, 224, 0.95)');
  g.addColorStop(0.32, 'rgba(255, 220, 150, 0.50)');
  g.addColorStop(0.70, 'rgba(255, 190, 95, 0.12)');
  g.addColorStop(1.0, 'rgba(255, 170, 70, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHeadlightBeamCone(length = 22.0, endRadius = 3.6, opacity = 0.085) {
  const geo = new THREE.CylinderGeometry(0.14, endRadius, length, 18, 1, true);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, -length * 0.5);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffe6b8) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      void main() {
        float distFade = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        float vnLen = max(length(vViewNormal), 0.0001);
        float vdLen = max(length(vViewDir), 0.0001);
        float edgeSoft = pow(max(abs(dot(vViewNormal / vnLen, vViewDir / vdLen)), 0.0001), 1.55);
        float alpha = distFade * edgeSoft * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const cone = new THREE.Mesh(geo, mat);
  cone.frustumCulled = false;
  cone.renderOrder = 10;
  cone.userData.skipAONormal = true;
  return cone;
}

function createTarpCanvasTexture() {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4c564f';
  ctx.fillRect(0, 0, w, h);
  let seed = 919;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < 65; i++) {
    const x = rand() * w;
    const lw = 3 + rand() * 8;
    const alpha = 0.06 + rand() * 0.14;
    ctx.fillStyle = rand() > 0.5 ? `rgba(18,22,19,${alpha})` : `rgba(110,122,112,${alpha})`;
    ctx.fillRect(x, 0, lw, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function buildWheelMesh(radius, width, tireMat, rimMat, hubMat, boltMat) {
  const wheel = new THREE.Group();

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 24), tireMat);
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheel.add(tire);

  // Sidewall tread ribs (subtle ring bevel look)
  const tread = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.90, width * 0.12, 6, 20), tireMat);
  tread.rotation.y = Math.PI / 2;
  tread.position.x = width * 0.36;
  wheel.add(tread);
  const treadIn = tread.clone();
  treadIn.position.x = -width * 0.36;
  wheel.add(treadIn);

  // Rust-red deep dish steel rim matching side.png
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.025, 16), rimMat);
  rim.rotation.z = Math.PI / 2;
  wheel.add(rim);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.21, radius * 0.24, width + 0.065, 12), hubMat);
  hub.rotation.z = Math.PI / 2;
  wheel.add(hub);

  const boltGeo = new THREE.CylinderGeometry(0.020, 0.020, width + 0.08, 6);
  boltGeo.rotateZ(Math.PI / 2);
  const boltInst = new THREE.InstancedMesh(boltGeo, boltMat, 8);
  const _bm = new THREE.Matrix4();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    _bm.makeTranslation(0, Math.sin(a) * radius * 0.35, Math.cos(a) * radius * 0.35);
    boltInst.setMatrixAt(i, _bm);
  }
  boltInst.instanceMatrix.needsUpdate = true;
  wheel.add(boltInst);

  return wheel;
}

function buildSculptedTarp(length, halfWidth, baseY, peakY, tarpMat) {
  const segZ = 22;
  const segX = 12;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const tz = iz / segZ;
    const z = (tz - 0.5) * length;
    for (let ix = 0; ix <= segX; ix++) {
      const tx = ix / segX;
      const nx = tx * 2.0 - 1.0; // -1..+1 across width
      const x = nx * (halfWidth + 0.045);

      // Arched top curving down cleanly into draped side skirts matching side.png & rear.png
      const arch = Math.sqrt(Math.max(0.0, 1.0 - nx * nx * 0.90));
      const fold =
        Math.sin(tz * Math.PI * 9.0 + nx * 1.4) * 0.032 +
        Math.cos(tz * Math.PI * 16.0 - nx * 2.1) * 0.016 +
        Math.sin(nx * Math.PI * 5.0) * 0.010;
      const skirtDrop = Math.abs(nx) > 0.90 ? -0.22 * ((Math.abs(nx) - 0.90) / 0.10) : 0.0;
      const y = baseY + arch * (peakY - baseY) + fold * (0.4 + 0.6 * (1.0 - Math.abs(nx) * 0.3)) + skirtDrop;
      const waveOut = Math.abs(nx) > 0.90 ? Math.sign(nx) * Math.sin(tz * Math.PI * 10.0) * 0.025 : 0.0;

      positions.push(x + waveOut, y, z);
      uvs.push(tz, tx);

      if (iz < segZ && ix < segX) {
        const a = iz * (segX + 1) + ix;
        const b = a + 1;
        const c = a + (segX + 1);
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, tarpMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Shared loader helper with clean texture settings
function loadPhotoTexture(loader, path, isColor) {
  const tex = loader.load(path);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Lightweight shared material pack created once and reused across hero + parked station trucks
let _cachedPhotoPack = null;
function getTruckPhotoPack() {
  if (_cachedPhotoPack) return _cachedPhotoPack;
  const loader = new THREE.TextureLoader();

  const frontMap   = loadPhotoTexture(loader, './public/front.png', true);
  const frontNorm  = loadPhotoTexture(loader, './public/front_normal.jpg', false);
  const frontRough = loadPhotoTexture(loader, './public/front_rough.jpg', false);

  const rearMap    = loadPhotoTexture(loader, './public/rear.png', true);
  const rearNorm   = loadPhotoTexture(loader, './public/rear_normal.jpg', false);
  const rearRough  = loadPhotoTexture(loader, './public/rear_rough.jpg', false);

  const sideMap    = loadPhotoTexture(loader, './public/side.png', true);
  const sideNorm   = loadPhotoTexture(loader, './public/side_normal.jpg', false);
  const sideRough  = loadPhotoTexture(loader, './public/side_rough.jpg', false);

  const tarpPBR = createTarpWeavePBR(128);
  const tirePBR = createTireTreadPBR(128);
  _cachedPhotoPack = {
    frontMap, frontNorm, frontRough,
    rearMap, rearNorm, rearRough,
    sideMap, sideNorm, sideRough,
    tarpPBR,
    tirePBR,
    tarpTex: tarpPBR.map,
  };
  return _cachedPhotoPack;
}

/**
 * Rebuilds the real 3D Indian goods truck strictly matching proportions of
 * public/front.png, public/rear.png, and public/side.png (facing local -Z, wheels at y = 0).
 */
export function createTruck(scene, settings) {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const isWet = Boolean(settings.wetSurfaces);
  const useClearcoat = Boolean(settings.truckClearcoat);
  const photos = getTruckPhotoPack();

  // Exact proportions measured from side.png (936x395 -> 7.05 m total length)
  const wheelRadius = 0.50;
  const frontAxleZ = -2.28;
  const rearAxleZ = 1.98;
  const wheelBase = rearAxleZ - frontAxleZ; // 4.26 m
  const bodyW = 2.38;
  const cargoStartZ = -1.78;
  const cargoEndZ = 3.52;
  const cargoLen = cargoEndZ - cargoStartZ; // 5.30 m
  const cargoCenterZ = (cargoStartZ + cargoEndZ) * 0.5; // +0.87 m
  const cargoBotY = 1.04;
  const cargoTopY = 2.74;
  const cargoH = cargoTopY - cargoBotY; // 1.70 m
  const cabFrontZ = -3.45;
  const cabBackZ = -1.80;
  const cabLen = cabBackZ - cabFrontZ; // 1.65 m
  const cabCenterZ = (cabFrontZ + cabBackZ) * 0.5; // -2.625 m
  const cabBotY = 0.80;
  const cabTopY = 2.98;
  const cabH = cabTopY - cabBotY; // 2.18 m

  // Contact shadow blob beneath tyres & chassis
  if (settings.contactShadowBlob) {
    const shadowGeo = new THREE.PlaneGeometry(3.45, 8.2);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const contactBlob = new THREE.Mesh(shadowGeo, shadowMat);
    contactBlob.position.set(0, 0.032, 0.05);
    contactBlob.userData.skipAONormal = true;
    contactBlob.renderOrder = 2;
    group.add(contactBlob);
  }

  // --- Photo-projected PBR materials (derived normal + roughness maps!) ---
  const envBoost = settings.truckEnvIntensity ?? 1.25;

  const frontMat = useClearcoat
    ? new THREE.MeshPhysicalMaterial({
        map: photos.frontMap,
        normalMap: photos.frontNorm,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: photos.frontRough,
        roughness: 1.0,
        metalness: 0.06,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
        envMapIntensity: envBoost,
        alphaTest: 0.45,
      })
    : new THREE.MeshStandardMaterial({
        map: photos.frontMap,
        normalMap: photos.frontNorm,
        roughnessMap: photos.frontRough,
        roughness: 1.0,
        metalness: 0.05,
        alphaTest: 0.45,
      });

  const rearMat = new THREE.MeshStandardMaterial({
    map: photos.rearMap,
    normalMap: photos.rearNorm,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: photos.rearRough,
    roughness: 1.0,
    metalness: 0.05,
    envMapIntensity: envBoost * 0.75,
    alphaTest: 0.40,
  });

  const sideMat = useClearcoat
    ? new THREE.MeshPhysicalMaterial({
        map: photos.sideMap,
        normalMap: photos.sideNorm,
        normalScale: new THREE.Vector2(0.90, 0.90),
        roughnessMap: photos.sideRough,
        roughness: 1.0,
        metalness: 0.06,
        clearcoat: 0.42,
        clearcoatRoughness: 0.28,
        envMapIntensity: envBoost * 0.85,
        alphaTest: 0.45,
      })
    : new THREE.MeshStandardMaterial({
        map: photos.sideMap,
        normalMap: photos.sideNorm,
        roughnessMap: photos.sideRough,
        roughness: 1.0,
        metalness: 0.05,
        alphaTest: 0.45,
      });

  // Solid structural metal/wood materials matching photo palette
  const cabBlueMat = new THREE.MeshStandardMaterial({ color: 0x265490, roughness: 0.38, metalness: 0.14, envMapIntensity: envBoost });
  const ribBlueMat = new THREE.MeshStandardMaterial({ color: 0x295082, roughness: 0.56, metalness: 0.24 });
  const rustIronMat = new THREE.MeshStandardMaterial({ color: 0x5c3e2c, roughness: 0.82, metalness: 0.35 });
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x292b2e, roughness: 0.70, metalness: 0.48 });
  const darkInteriorMat = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.92 });
  const tarpMat = new THREE.MeshStandardMaterial({
    map: photos.tarpPBR.map,
    normalMap: photos.tarpPBR.normalMap,
    roughnessMap: photos.tarpPBR.roughnessMap,
    aoMap: photos.tarpPBR.aoMap,
    aoMapIntensity: 0.72,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x9b8c72, roughness: 0.92 });
  const tireMat = new THREE.MeshStandardMaterial({
    map: photos.tirePBR.map,
    normalMap: photos.tirePBR.normalMap,
    roughnessMap: photos.tirePBR.roughnessMap,
    aoMap: photos.tirePBR.aoMap,
    aoMapIntensity: 0.80,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.04,
  });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x6f3124, roughness: 0.45, metalness: 0.65 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x2e2926, roughness: 0.72, metalness: 0.40 });
  const boltMat = new THREE.MeshStandardMaterial({ color: 0x544a42, roughness: 0.52, metalness: 0.60 });
  const mirrorMat = new THREE.MeshStandardMaterial({ color: 0x232528, roughness: 0.48, metalness: 0.25 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x76899e,
    roughness: 0.08,
    metalness: 0.12,
    transparent: true,
    opacity: 0.44,
    reflectivity: 0.92,
    envMapIntensity: 1.35,
  });

  // --- 1. CHASSIS, UNDERBODY, FUEL TANK, TOOLBOX & REAR AXLE ---
  const railGeo = new THREE.BoxGeometry(0.14, 0.24, 6.75);
  for (const sx of [-0.52, 0.52]) {
    const rail = new THREE.Mesh(railGeo, chassisMat);
    rail.position.set(sx, 0.78, 0.04);
    rail.castShadow = Boolean(settings.shadows);
    bodyGroup.add(rail);
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.12, cargoLen), chassisMat);
  deck.position.set(0, 1.00, cargoCenterZ);
  deck.castShadow = Boolean(settings.shadows);
  bodyGroup.add(deck);

  // Underbody cylindrical diesel tank (matched to side.png mid-underbody)
  const fuelTank = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.25, 14), chassisMat);
  fuelTank.rotation.x = Math.PI / 2;
  fuelTank.position.set(0.86, 0.70, 0.22);
  bodyGroup.add(fuelTank);
  const fuelTankL = fuelTank.clone();
  fuelTankL.position.x = -0.86;
  bodyGroup.add(fuelTankL);

  for (const sz of [-0.15, 0.58]) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.02, 6, 14), rustIronMat);
    strap.position.set(0.86, 0.70, sz);
    bodyGroup.add(strap);
    const strapL = strap.clone();
    strapL.position.x = -0.86;
    bodyGroup.add(strapL);
  }

  // Rectangular steel toolbox forward of fuel tank (side.png!)
  const toolbox = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.44, 0.68), chassisMat);
  toolbox.position.set(0.88, 0.72, -0.92);
  bodyGroup.add(toolbox);

  // Rear solid axle beam + differential pumpkin visible under rear bumper (rear.png!)
  const rearAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.02, 10), chassisMat);
  rearAxle.rotation.z = Math.PI / 2;
  rearAxle.position.set(0, wheelRadius, rearAxleZ);
  group.add(rearAxle);
  const diffPumpkin = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), rustIronMat);
  diffPumpkin.position.set(0, wheelRadius, rearAxleZ);
  group.add(diffPumpkin);

  // Front axle beam
  const frontAxle = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.12, 0.14), chassisMat);
  frontAxle.position.set(0, wheelRadius - 0.04, frontAxleZ);
  group.add(frontAxle);

  // --- 2. CAB (Real 3D shell + interior cavity + wheel arches + photo projections!) ---
  const cabCore = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.06, cabH, cabLen), darkInteriorMat);
  cabCore.position.set(0, cabBotY + cabH * 0.5, cabCenterZ);
  cabCore.castShadow = Boolean(settings.shadows);
  cabCore.receiveShadow = true;
  bodyGroup.add(cabCore);

  // Cab roof cap + rear wall
  const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.16, cabLen + 0.04), cabBlueMat);
  cabRoof.position.set(0, cabTopY - 0.05, cabCenterZ);
  cabRoof.castShadow = Boolean(settings.shadows);
  bodyGroup.add(cabRoof);

  const cabBack = new THREE.Mesh(new THREE.BoxGeometry(bodyW, cabH, 0.08), cabBlueMat);
  cabBack.position.set(0, cabBotY + cabH * 0.5, cabBackZ);
  bodyGroup.add(cabBack);

  // Solid lower cab nose box (keeps grille solid)
  const cabNoseLower = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.02, 1.05, cabLen), cabBlueMat);
  cabNoseLower.position.set(0, cabBotY + 0.525, cabCenterZ);
  bodyGroup.add(cabNoseLower);

  // Recessed interior steering wheel & seats visible through real glass
  const dash = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.24, 0.34, 0.45), darkInteriorMat);
  dash.position.set(0, 1.88, cabFrontZ + 0.30);
  bodyGroup.add(dash);
  const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.20, 0.025, 6, 14), chassisMat);
  steerWheel.position.set(-0.62, 2.08, cabFrontZ + 0.44);
  steerWheel.rotation.x = Math.PI * 0.36;
  bodyGroup.add(steerWheel);

  // FRONT FACE projection (exact sub-rect of front.png excluding mirrors & bumper!)
  // u=[0.122..0.871], v=[0.289..0.947] -> rotated Math.PI so KOLKATA reads left-to-right!
  const frontUpperGeo = makeSubUVPlane(bodyW, cabH - 0.04, 0.122, 0.289, 0.871, 0.947);
  const frontUpper = new THREE.Mesh(frontUpperGeo, frontMat);
  frontUpper.rotation.y = Math.PI;
  frontUpper.position.set(0, cabBotY + cabH * 0.5 + 0.02, cabFrontZ - 0.012);
  bodyGroup.add(frontUpper);

  // SIDE CAB projections (both left -X and right +X using side.png u=[0.752..0.980], v=[0.310..0.960])
  const cabSideRGeo = makeSubUVPlane(cabLen, cabH, 0.752, 0.310, 0.980, 0.960);
  const cabSideR = new THREE.Mesh(cabSideRGeo, sideMat);
  cabSideR.rotation.y = Math.PI / 2;
  cabSideR.position.set(bodyW * 0.5 + 0.008, cabBotY + cabH * 0.5, cabCenterZ);
  bodyGroup.add(cabSideR);

  const cabSideLGeo = makeSubUVPlane(cabLen, cabH, 0.980, 0.310, 0.752, 0.960);
  const cabSideL = new THREE.Mesh(cabSideLGeo, sideMat);
  cabSideL.rotation.y = -Math.PI / 2;
  cabSideL.position.set(-bodyW * 0.5 - 0.008, cabBotY + cabH * 0.5, cabCenterZ);
  bodyGroup.add(cabSideL);

  // Real 3D flared front wheel arch fenders
  
