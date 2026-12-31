import * as THREE from 'three';

// Soft diffused overcast Himalayan rain sun direction (valley side +X, ~24° elevation)
export const SUN_DIRECTION = new THREE.Vector3(0.62, 0.42, -0.66).normalize();
export const SUN_COLOR = new THREE.Color().setRGB(0.88, 0.91, 0.96, THREE.LinearSRGBColorSpace);

function readHDRChannel(data, idx) {
  if (data instanceof Uint16Array) {
    return THREE.DataUtils.fromHalfFloat(data[idx]);
  }
  return data[idx];
}

export function extractSunFromHDR(hdrTexture) {
  const img = hdrTexture.image;
  if (!img || !img.data || !img.width || !img.height) {
    return { direction: SUN_DIRECTION.clone(), color: SUN_COLOR.clone() };
  }

  const { data, width, height } = img;
  const stride = Math.max(3, Math.round(data.length / (width * height)));

  let maxLum = 0;
  for (let y = 0; y < height; y++) {
    const v = 1.0 - (y + 0.5) / height;
    const dirY = Math.sin((v - 0.5) * Math.PI);
    if (dirY <= 0.04) continue;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * stride;
      const r = readHDRChannel(data, i);
      const g = readHDRChannel(data, i + 1);
      const b = readHDRChannel(data, i + 2);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > maxLum && Number.isFinite(lum)) maxLum = lum;
    }
  }

  if (maxLum <= 0.01) {
    return { direction: SUN_DIRECTION.clone(), color: SUN_COLOR.clone() };
  }

  const threshold = maxLum * 0.70;
  let sumX = 0, sumY = 0, sumZ = 0, sumR = 0, sumG = 0, sumB = 0, sumW = 0;
  for (let y = 0; y < height; y++) {
    const v = 1.0 - (y + 0.5) / height;
    const theta = (v - 0.5) * Math.PI;
    const cosT = Math.cos(theta);
    const dirY = Math.sin(theta);
    if (dirY <= 0.04) continue;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * stride;
      const r = readHDRChannel(data, i);
      const g = readHDRChannel(data, i + 1);
      const b = readHDRChannel(data, i + 2);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (!Number.isFinite(lum) || lum < threshold) continue;
      const u = (x + 0.5) / width;
      const phi = (u - 0.5) * Math.PI * 2.0;
      sumX += cosT * Math.cos(phi) * lum;
      sumY += dirY * lum;
      sumZ += cosT * Math.sin(phi) * lum;
      sumR += r * lum;
      sumG += g * lum;
      sumB += b * lum;
      sumW += lum;
    }
  }

  const direction = new THREE.Vector3(sumX, sumY, sumZ);
  if (direction.lengthSq() > 1e-6) direction.normalize();
  else direction.copy(SUN_DIRECTION);

  const avgR = sumR / sumW, avgG = sumG / sumW, avgB = sumB / sumW;
  const maxC = Math.max(avgR, avgG, avgB, 1e-5);
  const color = new THREE.Color().setRGB(avgR / maxC, avgG / maxC, avgB / maxC, THREE.LinearSRGBColorSpace);
  return { direction, color };
}

async function createHDRLoaderInstance() {
  try {
    const mod = await import('three/addons/loaders/HDRLoader.js');
    return new mod.HDRLoader();
  } catch {
    const mod = await import('three/addons/loaders/RGBELoader.js');
    return new mod.RGBELoader();
  }
}

/**
 * Instant procedural cool overcast Himalayan rain sky & PMREM environment map
 * so frame 1 renders bright, readable, and misty (matching reference Images 1 & 2)
 * even before public/overcast_rain.hdr finishes loading.
 */
export function buildImmediateRainEnv(renderer, scene, settings) {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(60, 32, 18);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float sd = max(dot(d, normalize(uSunDir)), 0.0001);

        vec3 horizon = vec3(0.245, 0.278, 0.320);
        vec3 mid = vec3(0.145, 0.178, 0.225);
        vec3 zenith = vec3(0.085, 0.112, 0.155);

        vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.24, h));
        sky = mix(sky, zenith, smoothstep(0.16, 0.78, h));

        float cWave = sin(d.x * 6.5 + d.z * 2.8) * cos(d.z * 5.8 - d.x * 2.2);
        vec3 cloudCol = mix(vec3(0.085, 0.108, 0.145), vec3(0.24, 0.272, 0.312), 0.5 + 0.5 * cWave);
        sky = mix(sky, cloudCol, smoothstep(0.04, 0.30, h) * 0.45);
        sky += vec3(0.13, 0.14, 0.155) * pow(sd, 3.0);
        sky += vec3(0.38, 0.39, 0.41) * pow(sd, 22.0);

        vec3 ground = mix(vec3(0.135, 0.150, 0.172), vec3(0.062, 0.070, 0.082), smoothstep(0.0, -0.45, d.y));
        vec3 col = mix(ground, sky, smoothstep(-0.04, 0.04, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(geo, mat));

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.0, 0.1, 150);
  geo.dispose();
  mat.dispose();
  pmrem.dispose();

  if (settings.envMap) {
    scene.environment = envRT.texture;
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = settings.envMapIntensity ?? 0.92;
    }
  }
  if (false && settings.hdriAsBackground) {
    scene.background = envRT.texture;
    if ('backgroundIntensity' in scene) {
      scene.backgroundIntensity = settings.backgroundIntensity ?? 0.96;
    }
  }

  return {
    envRT,
    sunDirection: SUN_DIRECTION.clone(),
    sunColor: SUN_COLOR.clone(),
    usedFallback: true,
  };
}

export function applySkyFog(scene, settings) {
  if (settings.fog) {
    scene.fog = new THREE.FogExp2(settings.fogColor ?? 0x7c8a99, settings.fogDensity ?? 0.00205);
  } else {
    scene.fog = null;
  }
}

export async function loadDuskHDRI(renderer, scene, settings, timeoutMs = 15000) {
  applySkyFog(scene, settings);
  if (!scene.background) scene.background = new THREE.Color(0x6e7d8d);

  if (!settings.hdri) {
    return buildImmediateRainEnv(renderer, scene, settings);
  }

  try {
    const loader = await createHDRLoaderInstance();
    const gl = renderer.getContext();
    const canHalfTex = renderer.capabilities.isWebGL2 || Boolean(gl.getExtension('OES_texture_half_float'));
    loader.setDataType(canHalfTex ? THREE.HalfFloatType : THREE.FloatType);

    const hdrPath = settings.hdriPath || './public/overcast_rain.hdr';
    const hdrTexture = await Promise.race([
      loader.loadAsync(hdrPath),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('HDRI request timed out after ' + Math.round(timeoutMs / 1000) + 's')), timeoutMs)
      ),
    ]);
    hdrTexture.mapping = THREE.EquirectangularReflectionMapping;

    const { direction, color } = extractSunFromHDR(hdrTexture);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    const envRT = pmremGenerator.fromEquirectangular(hdrTexture);

    hdrTexture.dispose();
    pmremGenerator.dispose();

    if (settings.envMap) {
      scene.environment = envRT.texture;
      if ('environmentIntensity' in scene) {
        scene.environmentIntensity = settings.envMapIntensity ?? 0.92;
      }
    } else {
      scene.environment = null;
    }

    if (false && settings.hdriAsBackground) {
      scene.background = envRT.texture;
      if ('backgroundIntensity' in scene) {
        scene.backgroundIntensity = settings.backgroundIntensity ?? 0.96;
      }
      if ('backgroundBlurriness' in scene) {
        scene.backgroundBlurriness = settings.backgroundBlurriness ?? 0.0;
      }
    }

    return {
      envRT,
      sunDirection: direction,
      sunColor: color,
      usedFallback: false,
    };
  } catch (err) {
    console.warn('Could not load HDRI from', settings.hdriPath, '- keeping built-in overcast rain sky.', err);
    if (scene.environment || scene.background instanceof THREE.Texture) {
      return {
        envRT: null,
        sunDirection: SUN_DIRECTION.clone(),
        sunColor: SUN_COLOR.clone(),
        usedFallback: true,
        error: err,
      };
    }
    return buildImmediateRainEnv(renderer, scene, settings);
  }
}
