import * as THREE from 'three';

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
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bolt = new THREE.Mesh(boltGeo, boltMat);
    bolt.position.set(0, Math.sin(a) * radius * 0.35, Math.cos(a) * radius * 0.35);
    wheel.add(bolt);
  }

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

  _cachedPhotoPack = {
    frontMap, frontNorm, frontRough,
    rearMap, rearNorm, rearRough,
    sideMap, sideNorm, sideRough,
    tarpTex: createTarpCanvasTexture(),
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
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x292b2e, roughness: 0.84, metalness: 0.32 });
  const darkInteriorMat = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.92 });
  const tarpMat = new THREE.MeshStandardMaterial({
    map: photos.tarpTex,
    color: 0x586259,
    roughness: 0.90,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x9b8c72, roughness: 0.92 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.88, metalness: 0.04 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x6f3124, roughness: 0.62, metalness: 0.36 });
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
  const archGeo = new THREE.TorusGeometry(wheelRadius + 0.12, 0.065, 6, 14, Math.PI * 0.92);
  archGeo.rotateY(Math.PI / 2);
  for (const sx of [-1, 1]) {
    const arch = new THREE.Mesh(archGeo, cabBlueMat);
    arch.position.set(sx * (bodyW * 0.5 - 0.04), wheelRadius + 0.05, frontAxleZ);
    arch.rotation.x = Math.PI * 0.04;
    bodyGroup.add(arch);
  }

  // --- 3. SEPARATE 3D GLASS (Split Windshields + Side Door Windows + Wipers) ---
  const winPaneW = 0.92;
  const winPaneH = 0.74;
  for (const sx of [-0.52, 0.52]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(winPaneW, winPaneH), glassMat);
    pane.rotation.y = Math.PI;
    pane.position.set(sx, 2.24, cabFrontZ - 0.025);
    bodyGroup.add(pane);
  }
  // Center windshield mullion & wiper blades
  const divider = new THREE.Mesh(new THREE.BoxGeometry(0.055, winPaneH + 0.08, 0.04), cabBlueMat);
  divider.position.set(0, 2.24, cabFrontZ - 0.032);
  bodyGroup.add(divider);

  const wipers = [];
  for (const wx of [-0.58, 0.42]) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 1.88, cabFrontZ - 0.040);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.025, 0.02), mirrorMat);
    blade.position.set(0.24, 0.10, 0);
    blade.rotation.z = 0.38;
    pivot.add(blade);
    bodyGroup.add(pivot);
    wipers.push(pivot);
  }

  // Side door glass panes (overlay reflection sheen matching side.png window openings)
  for (const sx of [-1, 1]) {
    const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.54), glassMat);
    sideGlass.rotation.y = sx * Math.PI / 2;
    sideGlass.position.set(sx * (bodyW * 0.5 + 0.022), 2.30, cabCenterZ - 0.08);
    bodyGroup.add(sideGlass);
  }

  // --- 4. SEPARATE 3D WING MIRRORS & TUBULAR BRACKETS ---
  for (const sx of [-1, 1]) {
    const armTop = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.38, 6), mirrorMat);
    armTop.rotation.z = Math.PI / 2;
    armTop.position.set(sx * (bodyW * 0.5 + 0.18), 2.52, cabFrontZ + 0.22);
    bodyGroup.add(armTop);

    const armBot = armTop.clone();
    armBot.position.y = 2.02;
    bodyGroup.add(armBot);

    const armVert = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.54, 6), mirrorMat);
    armVert.position.set(sx * (bodyW * 0.5 + 0.35), 2.27, cabFrontZ + 0.22);
    bodyGroup.add(armVert);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.38, 0.22), mirrorMat);
    head.position.set(sx * (bodyW * 0.5 + 0.36), 2.26, cabFrontZ + 0.20);
    head.castShadow = Boolean(settings.shadows);
    bodyGroup.add(head);
  }

  // --- 5. FRONT & REAR CHEVRON BUMPERS (Projected straight from front.png & rear.png!) ---
  const fBumpGeo = makeSubUVPlane(bodyW + 0.08, 0.38, 0.122, 0.168, 0.871, 0.290);
  const fBumpFace = new THREE.Mesh(fBumpGeo, frontMat);
  fBumpFace.rotation.y = Math.PI;
  fBumpFace.position.set(0, 0.62, cabFrontZ - 0.145);
  bodyGroup.add(fBumpFace);

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(bodyW + 0.08, 0.38, 0.22), chassisMat);
  frontBumper.position.set(0, 0.62, cabFrontZ - 0.03);
  frontBumper.castShadow = Boolean(settings.shadows);
  bodyGroup.add(frontBumper);

  const rBumpGeo = makeSubUVPlane(bodyW, 0.26, 0.070, 0.145, 0.926, 0.222);
  const rBumpFace = new THREE.Mesh(rBumpGeo, rearMat);
  rBumpFace.position.set(0, 0.60, cargoEndZ + 0.125);
  bodyGroup.add(rBumpFace);

  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.26, 0.18), rustIronMat);
  rearBumper.position.set(0, 0.60, cargoEndZ + 0.03);
  rearBumper.castShadow = Boolean(settings.shadows);
  bodyGroup.add(rearBumper);

  // Twin rear rubber mudflaps
  for (const sx of [-0.90, 0.90]) {
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.44, 0.03), tireMat);
    flap.position.set(sx, 0.44, rearAxleZ + 0.72);
    bodyGroup.add(flap);
  }

  // --- 6. CARGO BODY WITH REAL 3D VERTICAL STEEL RIBS & REAR LOCKING BARS ---
  const cargoCore = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.04, cargoH, cargoLen), rustIronMat);
  cargoCore.position.set(0, cargoBotY + cargoH * 0.5, cargoCenterZ);
  cargoCore.castShadow = Boolean(settings.shadows);
  cargoCore.receiveShadow = true;
  bodyGroup.add(cargoCore);

  // Side photo projections (cargo region of side.png: u=[0.017..0.752], v=[0.390..0.889])
  const cSideRGeo = makeSubUVPlane(cargoLen, cargoH, 0.017, 0.390, 0.752, 0.889);
  const cSideR = new THREE.Mesh(cSideRGeo, sideMat);
  cSideR.rotation.y = Math.PI / 2;
  cSideR.position.set(bodyW * 0.5 + 0.008, cargoBotY + cargoH * 0.5, cargoCenterZ);
  bodyGroup.add(cSideR);

  const cSideLGeo = makeSubUVPlane(cargoLen, cargoH, 0.752, 0.390, 0.017, 0.889);
  const cSideL = new THREE.Mesh(cSideLGeo, sideMat);
  cSideL.rotation.y = -Math.PI / 2;
  cSideL.position.set(-bodyW * 0.5 - 0.008, cargoBotY + cargoH * 0.5, cargoCenterZ);
  bodyGroup.add(cSideL);

  // Real 3D protruding vertical steel ribs matching exact side.png rib spacings!
  const ribFracs = [0.043, 0.126, 0.210, 0.294, 0.377, 0.472, 0.552, 0.631, 0.720];
  const ribGeo = new THREE.BoxGeometry(0.055, cargoH + 0.04, 0.08);
  for (const rf of ribFracs) {
    const t = (rf - 0.017) / (0.752 - 0.017); // 0=rear (+Z) .. 1=front (-Z)
    const rz = cargoEndZ - t * cargoLen;
    for (const sx of [-1, 1]) {
      const rib = new THREE.Mesh(ribGeo, ribBlueMat);
      rib.position.set(sx * (bodyW * 0.5 + 0.025), cargoBotY + cargoH * 0.5, rz);
      bodyGroup.add(rib);
    }
  }
  // Horizontal cargo top & bottom steel channel rails
  const railSideGeo = new THREE.BoxGeometry(0.05, 0.085, cargoLen + 0.04);
  for (const sx of [-1, 1]) {
    for (const ry of [cargoBotY + 0.04, cargoTopY - 0.04]) {
      const hRail = new THREE.Mesh(railSideGeo, rustIronMat);
      hRail.position.set(sx * (bodyW * 0.5 + 0.022), ry, cargoCenterZ);
      bodyGroup.add(hRail);
    }
  }

  // Rear face photo projection (rear.png u=[0.070..0.926], v=[0.299..0.889] — HORN OK PLEASE, peacocks, DHABA 10 KM!)
  const rearFaceGeo = makeSubUVPlane(bodyW, cargoH + 0.16, 0.070, 0.265, 0.926, 0.889);
  const rearFace = new THREE.Mesh(rearFaceGeo, rearMat);
  rearFace.position.set(0, cargoBotY + cargoH * 0.5 - 0.06, cargoEndZ + 0.012);
  bodyGroup.add(rearFace);

  // Real 3D rear vertical locking bars & hinge straps matching rear.png
  const lockBarGeo = new THREE.CylinderGeometry(0.024, 0.024, cargoH - 0.06, 8);
  for (const lx of [-0.15, 0.15, -0.68, 0.68]) {
    const bar = new THREE.Mesh(lockBarGeo, rustIronMat);
    bar.position.set(lx, cargoBotY + cargoH * 0.5 - 0.02, cargoEndZ + 0.045);
    bodyGroup.add(bar);
  }
  for (const hy of [1.45, 2.02, 2.52]) {
    for (const sx of [-1, 1]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.055), rustIronMat);
      hinge.position.set(sx * (bodyW * 0.5 - 0.10), hy, cargoEndZ + 0.032);
      bodyGroup.add(hinge);
    }
  }

  // --- 7. SCULPTED 3D TARPAULIN COVER + TIE-DOWN ROPES ---
  const tarpMesh = buildSculptedTarp(cargoLen + 0.08, bodyW * 0.5, cargoTopY - 0.02, 3.16, tarpMat);
  tarpMesh.position.set(0, 0, cargoCenterZ);
  bodyGroup.add(tarpMesh);

  // Vertical tie-down ropes on sides & rear matching photo tie lines
  const ropeSideGeo = new THREE.CylinderGeometry(0.013, 0.013, 1.35, 5);
  for (const rz of [cargoEndZ - 0.55, cargoCenterZ + 0.5, cargoCenterZ - 0.85, cargoStartZ + 0.55]) {
    for (const sx of [-1, 1]) {
      const rope = new THREE.Mesh(ropeSideGeo, ropeMat);
      rope.position.set(sx * (bodyW * 0.5 + 0.048), cargoTopY - 0.42, rz);
      bodyGroup.add(rope);
    }
  }
  for (const rx of [-0.62, 0.0, 0.62]) {
    const ropeR = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.60, 5), ropeMat);
    ropeR.position.set(rx, cargoTopY + 0.08, cargoEndZ + 0.045);
    bodyGroup.add(ropeR);
  }

  // Visible strapped delivery cargo crates on upper carrier rack (controlled by setCargoCount!)
  const cargoCrates = [];
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x9b6d3c, roughness: 0.72 });
  const crateBandMat = new THREE.MeshStandardMaterial({ color: 0xf0b818, roughness: 0.48 });
  const crateGeo = new THREE.BoxGeometry(0.46, 0.24, 0.54);
  const crateSlots = [
    [-0.56, 3.22, 2.25], [0.56, 3.22, 2.25],
    [-0.56, 3.22, 1.56], [0.56, 3.22, 1.56],
    [0.00, 3.22, 2.25],  [0.00, 3.22, 1.56],
    [-0.30, 3.22, 0.88], [0.30, 3.22, 0.88],
  ];
  for (let i = 0; i < crateSlots.length; i++) {
    const cg = new THREE.Group();
    cg.add(new THREE.Mesh(crateGeo, crateMat));
    cg.add(new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.56), crateBandMat));
    const [cx, cy, cz] = crateSlots[i];
    cg.position.set(cx, cy, cz);
    cg.visible = i < 4;
    bodyGroup.add(cg);
    cargoCrates.push(cg);
  }

  // --- 8. MARIGOLD GARLAND (3D beaded curve draped across front grille matching front.png!) ---
  const mgGeo = new THREE.SphereGeometry(0.056, 6, 5);
  const mgMatA = new THREE.MeshStandardMaterial({ color: 0xe68416, roughness: 0.72 });
  const mgMatB = new THREE.MeshStandardMaterial({ color: 0xf2b51f, roughness: 0.72 });
  for (let i = 0; i < 13; i++) {
    const t = i / 12;
    const gx = (t * 2.0 - 1.0) * 0.64;
    const gy = 1.62 - 0.34 * (1.0 - Math.pow(t * 2.0 - 1.0, 2));
    const bead = new THREE.Mesh(mgGeo, i % 2 === 0 ? mgMatA : mgMatB);
    bead.position.set(gx, gy, cabFrontZ - 0.055);
    bodyGroup.add(bead);
  }

  // --- 9. SEPARATE 3D LIGHTS (Headlights, Amber Indicators, Rear Lamps, Roof Marker LEDs) ---
  let headlightsOn = Boolean(settings.headlights);
  const hlIntensity = settings.headlightIntensity ?? 185;
  const hlDistance = settings.headlightDistance ?? 92;

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe4ad,
    emissiveIntensity: headlightsOn ? 3.8 : 0.08,
    roughness: 0.14,
  });
  const indicatorMats = [];
  const markerMats = [];
  const headlightLights = [];
  const headlightCones = [];
  const headlightHalos = [];
  const tailHalos = [];

  const haloTex = settings.glowSprites ? createHeadlightHaloTexture() : null;
  const hlHaloMat = haloTex
    ? new THREE.SpriteMaterial({
        map: haloTex, color: 0xffe8b8, transparent: true, opacity: 0.56,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    : null;
  const tlHaloMat = haloTex
    ? new THREE.SpriteMaterial({
        map: haloTex, color: 0xff3628, transparent: true, opacity: 0.45,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    : null;

  const hlGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.06, 16);
  hlGeo.rotateX(Math.PI / 2);

  for (const sx of [-0.64, 0.64]) {
    // Round headlight housing + lens matched to front.png!
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.025, 6, 16), mirrorMat);
    bezel.position.set(sx, 1.09, cabFrontZ - 0.036);
    bodyGroup.add(bezel);

    const lens = new THREE.Mesh(hlGeo, headlightMat);
    lens.position.set(sx, 1.09, cabFrontZ - 0.028);
    bodyGroup.add(lens);

    const spot = new THREE.SpotLight(0xffe7b8, headlightsOn ? hlIntensity : 0.0, hlDistance, 0.46, 0.60, 1.50);
    spot.position.set(sx, 1.09, cabFrontZ - 0.08);
    spot.castShadow = false;
    spot.target.position.set(sx * 0.55, -0.35, -30.0);
    bodyGroup.add(spot, spot.target);
    headlightLights.push(spot);

    if (settings.headlightBeams) {
      const beam = createHeadlightBeamCone(22.0, 3.6, 0.085);
      beam.position.set(sx, 1.09, cabFrontZ - 0.08);
      beam.rotation.x = -0.055;
      beam.visible = headlightsOn;
      bodyGroup.add(beam);
      headlightCones.push(beam);
    }
    if (hlHaloMat) {
      const hs = new THREE.Sprite(hlHaloMat);
      hs.position.set(sx, 1.09, cabFrontZ - 0.16);
      hs.scale.set(1.55, 1.55, 1);
      hs.visible = headlightsOn;
      hs.userData.skipAONormal = true;
      bodyGroup.add(hs);
      headlightHalos.push(hs);
    }
  }

  // Separate amber front turn indicators
  for (const sx of [-0.96, 0.96]) {
    const indMat = new THREE.MeshStandardMaterial({
      color: 0xffa61a, emissive: 0xff8000, emissiveIntensity: headlightsOn ? 1.4 : 0.12, roughness: 0.3,
    });
    const ind = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.05), indMat);
    ind.position.set(sx, 1.05, cabFrontZ - 0.028);
    bodyGroup.add(ind);
    indicatorMats.push(indMat);
  }

  // Multicolored cab crown marker LEDs
  const mColors = [0xff4b3a, 0xffd02e, 0x2ee06b, 0x3ac3ff, 0xffa62e, 0x2ee06b, 0xff4b3a];
  for (let i = 0; i < mColors.length; i++) {
    const mm = new THREE.MeshStandardMaterial({
      color: mColors[i], emissive: mColors[i], emissiveIntensity: headlightsOn ? 2.4 : 0.18,
    });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 5), mm);
    led.position.set((i - 3) * 0.31, cabTopY + 0.05, cabFrontZ + 0.04);
    bodyGroup.add(led);
    markerMats.push(mm);
  }

  // Separate rear dual round tail/brake & amber lamps inside steel cages (rear.png!)
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xd91c1c, emissive: 0xff2216, emissiveIntensity: headlightsOn ? 1.6 : 0.25, roughness: 0.26,
  });
  const rearAmberMat = new THREE.MeshStandardMaterial({
    color: 0xe69516, emissive: 0xff8c00, emissiveIntensity: headlightsOn ? 1.2 : 0.15, roughness: 0.32,
  });
  const tailLamps = [];
  const rlGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.05, 12);
  rlGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    const cage = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.08), chassisMat);
    cage.position.set(side * 0.80, 0.82, cargoEndZ + 0.04);
    bodyGroup.add(cage);

    const redLamp = new THREE.Mesh(rlGeo, taillightMat);
    redLamp.position.set(side * 0.88, 0.82, cargoEndZ + 0.085);
    bodyGroup.add(redLamp);
    tailLamps.push(redLamp);

    const ambLamp = new THREE.Mesh(rlGeo, rearAmberMat);
    ambLamp.position.set(side * 0.72, 0.82, cargoEndZ + 0.085);
    bodyGroup.add(ambLamp);

    if (tlHaloMat) {
      const ts = new THREE.Sprite(tlHaloMat);
      ts.position.set(side * 0.88, 0.82, cargoEndZ + 0.16);
      ts.scale.set(1.05, 0.90, 1);
      ts.userData.skipAONormal = true;
      bodyGroup.add(ts);
      tailHalos.push(ts);
    }
  }

  // --- 10. SEPARATE 3D WHEELS (Front steerable singles, rear spinning duals!) ---
  const frontWheels = [];
  for (const sx of [-0.90, 0.90]) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(sx, wheelRadius, frontAxleZ);
    const spinGroup = buildWheelMesh(wheelRadius, 0.28, tireMat, rimMat, hubMat, boltMat);
    steerPivot.add(spinGroup);
    group.add(steerPivot);
    frontWheels.push({ steerPivot, spinGroup });
  }

  const rearWheels = [];
  for (const side of [-1, 1]) {
    for (const off of [0.76, 1.04]) {
      const spinGroup = buildWheelMesh(wheelRadius, 0.24, tireMat, rimMat, hubMat, boltMat);
      spinGroup.position.set(side * off, wheelRadius, rearAxleZ);
      group.add(spinGroup);
      rearWheels.push(spinGroup);
    }
  }

  scene.add(group);

  let wheelAngle = 0;
  let currentRoll = 0;
  let travelPhase = 0;
  let wiperPhase = 0;

  return {
    group,
    wheelBase,
    maxSteerAngle: 0.48,
    frontAxleZ,
    rearAxleZ,
    dimensions: { length: 7.05, width: 2.40, height: 3.16 },

    setHeadlights(on) {
      headlightsOn = Boolean(on);
      headlightMat.emissiveIntensity = headlightsOn ? 3.8 : 0.08;
      for (const spot of headlightLights) spot.intensity = headlightsOn ? hlIntensity : 0.0;
      for (const cone of headlightCones) cone.visible = headlightsOn;
      for (const h of headlightHalos) h.visible = headlightsOn;
      for (const im of indicatorMats) im.emissiveIntensity = headlightsOn ? 1.4 : 0.12;
      for (const mm of markerMats) mm.emissiveIntensity = headlightsOn ? 2.4 : 0.18;
    },

    getHeadlights() {
      return headlightsOn;
    },

    setCargoCount(count) {
      const clamped = Math.max(0, Math.min(cargoCrates.length, Math.round(count)));
      for (let i = 0; i < cargoCrates.length; i++) cargoCrates[i].visible = i < clamped;
    },

    getHeadlightStates(outArray) {
      bodyGroup.updateMatrixWorld();
      for (let i = 0; i < headlightLights.length; i++) {
        const spot = headlightLights[i];
        outArray[i].position.setFromMatrixPosition(spot.matrixWorld);
        outArray[i].targetPos.setFromMatrixPosition(spot.target.matrixWorld);
        outArray[i].direction.subVectors(outArray[i].targetPos, outArray[i].position).normalize();
        outArray[i].enabled = headlightsOn;
      }
      return outArray;
    },

    getTaillightStates(outArray) {
      bodyGroup.updateMatrixWorld();
      for (let i = 0; i < tailLamps.length; i++) {
        const lamp = tailLamps[i];
        outArray[i].position.setFromMatrixPosition(lamp.matrixWorld);
        outArray[i].direction.set(0, -0.14, 1).transformDirection(bodyGroup.matrixWorld).normalize();
        outArray[i].intensity = taillightMat.emissiveIntensity;
      }
      return outArray;
    },

    getWheelContactStates(outArray) {
      group.updateMatrixWorld();
      for (let i = 0; i < frontWheels.length; i++) {
        const sp = frontWheels[i].steerPivot;
        outArray[i].contactPos.set(0, -wheelRadius, 0).applyMatrix4(sp.matrixWorld);
        outArray[i].forward.set(0, 0, -1).transformDirection(sp.matrixWorld).normalize();
        outArray[i].right.set(1, 0, 0).transformDirection(sp.matrixWorld).normalize();
        outArray[i].halfWidth = 0.14;
        outArray[i].isDual = false;
      }
      const rearXs = [-0.90, 0.90];
      for (let i = 0; i < 2; i++) {
        const slot = outArray[2 + i];
        slot.contactPos.set(rearXs[i], 0, rearAxleZ).applyMatrix4(group.matrixWorld);
        slot.forward.set(0, 0, -1).transformDirection(group.matrixWorld).normalize();
        slot.right.set(1, 0, 0).transformDirection(group.matrixWorld).normalize();
        slot.halfWidth = 0.26;
        slot.isDual = true;
      }
      return outArray;
    },

    resetVisuals() {
      wheelAngle = 0;
      currentRoll = 0;
      travelPhase = 0;
      wiperPhase = 0;
      bodyGroup.rotation.set(0, 0, 0);
      bodyGroup.position.set(0, 0, 0);
    },

    update(dt, { speed, steerAngle, angularVelocity, braking, raining = false }) {
      wheelAngle -= (speed * dt) / wheelRadius;
      for (const fw of frontWheels) {
        fw.steerPivot.rotation.y = steerAngle;
        fw.spinGroup.rotation.x = wheelAngle;
      }
      for (const rw of rearWheels) {
        rw.rotation.x = wheelAngle;
      }

      // Animate windshield wipers gently during rain!
      if (raining) {
        wiperPhase += dt * 3.8;
        const wAng = Math.sin(wiperPhase) * 0.48;
        for (const w of wipers) w.rotation.z = wAng;
      }

      // Subtle chassis roll & road micro-bounce
      const targetRoll = THREE.MathUtils.clamp(-angularVelocity * speed * 0.0085, -0.045, 0.045);
      currentRoll = THREE.MathUtils.lerp(currentRoll, targetRoll, 1 - Math.exp(-8 * dt));
      bodyGroup.rotation.z = currentRoll;

      const moveFactor = settings.truckRoadBounce
        ? THREE.MathUtils.clamp(Math.abs(speed) / 14.0, 0, 1)
        : 0;
      travelPhase += dt * (4.0 + Math.abs(speed) * 1.1);
      bodyGroup.position.y =
        moveFactor * (Math.sin(travelPhase) * 0.011 + Math.sin(travelPhase * 2.13) * 0.005);

      taillightMat.emissiveIntensity = braking ? 4.2 : (headlightsOn ? 1.6 : 0.25);
      if (tlHaloMat) {
        tlHaloMat.opacity = braking ? 0.90 : (headlightsOn ? 0.45 : 0.0);
        const s = braking ? 1.70 : 1.05;
        for (let i = 0; i < tailHalos.length; i++) tailHalos[i].scale.set(s, s * 0.85, 1);
      }
    },
  };
}

/**
 * Lightweight parked AI truck placed in OCCUPIED bays at every 5 km Truck Station!
 * Reuses the real photo textures with subtle color variation across Indian freight liveries.
 */
export function createParkedTruck(variantIndex = 0) {
  const photos = getTruckPhotoPack();
  const tints = [0xd8b4a8, 0xb8d4c2, 0xe0d2a2, 0xb5c6e0];
  const tint = tints[variantIndex % tints.length];

  const grp = new THREE.Group();

  const bodyW = 2.34;
  const cargoMat = new THREE.MeshStandardMaterial({ map: photos.sideMap, color: tint, roughness: 0.72, alphaTest: 0.4 });
  const rearMat  = new THREE.MeshStandardMaterial({ map: photos.rearMap, color: tint, roughness: 0.74, alphaTest: 0.4 });
  const cabMat   = new THREE.MeshStandardMaterial({ map: photos.frontMap, color: tint, roughness: 0.50, alphaTest: 0.4 });
  const solidCab = new THREE.MeshStandardMaterial({ color: variantIndex % 2 === 0 ? 0x8b3328 : 0x2a5a42, roughness: 0.55 });
  const tarpMat  = new THREE.MeshStandardMaterial({ map: photos.tarpTex, color: 0x4c544e, roughness: 0.90 });
  const darkMat  = new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.88 });

  // Cargo box + projected rear & sides
  const cargo = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 1.70, 5.20), darkMat);
  cargo.position.set(0, 1.88, 0.86);
  grp.add(cargo);

  const rearP = new THREE.Mesh(makeSubUVPlane(bodyW, 1.80, 0.070, 0.265, 0.926, 0.889), rearMat);
  rearP.position.set(0, 1.84, 3.47);
  grp.add(rearP);

  const sR = new THREE.Mesh(makeSubUVPlane(5.20, 1.70, 0.017, 0.390, 0.752, 0.889), cargoMat);
  sR.rotation.y = Math.PI / 2; sR.position.set(bodyW * 0.5 + 0.01, 1.88, 0.86);
  grp.add(sR);

  const sL = new THREE.Mesh(makeSubUVPlane(5.20, 1.70, 0.752, 0.390, 0.017, 0.889), cargoMat);
  sL.rotation.y = -Math.PI / 2; sL.position.set(-bodyW * 0.5 - 0.01, 1.88, 0.86);
  grp.add(sL);

  // Tarpaulin arched roof
  const tarp = buildSculptedTarp(5.24, bodyW * 0.5, 2.70, 3.10, tarpMat);
  tarp.position.set(0, 0, 0.86);
  grp.add(tarp);

  // Cab block + projected front
  const cab = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.04, 2.15, 1.62), solidCab);
  cab.position.set(0, 1.88, -2.58);
  grp.add(cab);

  const frontP = new THREE.Mesh(makeSubUVPlane(bodyW - 0.02, 2.12, 0.122, 0.289, 0.871, 0.947), cabMat);
  frontP.rotation.y = Math.PI; frontP.position.set(0, 1.89, -3.40);
  grp.add(frontP);

  // Simple chassis & 4 parked wheels grounded at y=0
  const ch = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 6.4), darkMat);
  ch.position.set(0, 0.75, 0.0);
  grp.add(ch);

  const wGeo = new THREE.CylinderGeometry(0.49, 0.49, 0.30, 12);
  wGeo.rotateZ(Math.PI / 2);
  for (const wx of [-0.90, 0.90]) {
    for (const wz of [-2.22, 1.96]) {
      const wh = new THREE.Mesh(wGeo, darkMat);
      wh.position.set(wx, 0.49, wz);
      grp.add(wh);
    }
  }

  return grp;
}
