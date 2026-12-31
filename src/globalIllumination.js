import * as THREE from 'three';

const GI_ENV_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GI_ENV_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uCloudAmt;
  uniform float uSnowFactor;
  uniform float uWetFactor;
  varying vec3 vDir;

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 sky = mix(uHorizon, uZenith, pow(max(h, 0.0001), 0.65));
    vec3 cloudAvg = mix(uHorizon * 0.92, vec3(0.84, 0.88, 0.93), 0.35 + uSnowFactor * 0.35);
    sky = mix(sky, cloudAvg, uCloudAmt * 0.48);
    float sd = max(dot(d, normalize(uSunDir)), 0.0001);
    sky += uSunColor * (pow(sd, 5.0) * 0.45 + pow(sd, 28.0) * 1.15) * (1.0 - uWetFactor * 0.65);
    vec3 groundBounce = mix(uGround, vec3(0.76, 0.83, 0.92), uSnowFactor * 0.82);
    vec3 col = mix(groundBounce, sky, smoothstep(-0.10, 0.08, d.y));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createGlobalIllumination(renderer, scene, settings) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envUniforms = {
    uZenith: { value: new THREE.Color(0x3b588f) },
    uHorizon: { value: new THREE.Color(0xf4a46a) },
    uGround: { value: new THREE.Color(0x3c3430) },
    uSunDir: { value: new THREE.Vector3(0.6, 0.3, -0.7).normalize() },
    uSunColor: { value: new THREE.Color(0xffc688) },
    uCloudAmt: { value: 0.35 },
    uSnowFactor: { value: 0.0 },
    uWetFactor: { value: 0.0 },
  };
  const envGeo = new THREE.SphereGeometry(40, 20, 12);
  const envMat = new THREE.ShaderMaterial({
    uniforms: envUniforms,
    vertexShader: GI_ENV_VERT,
    fragmentShader: GI_ENV_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
  });
  envScene.add(new THREE.Mesh(envGeo, envMat));

  // Virtual multi-bounce fill lights (no extra shadow passes)
  const valleyBounce = new THREE.DirectionalLight(0x88b4e8, 0.24);
  const cliffBounce = new THREE.DirectionalLight(0x9a8874, 0.18);
  const roadBounce = new THREE.PointLight(0xd8c8a8, 12, 14, 1.8);
  valleyBounce.castShadow = false;
  cliffBounce.castShadow = false;
  roadBounce.castShadow = false;
  scene.add(valleyBounce, valleyBounce.target, cliffBounce, cliffBounce.target, roadBounce);

  let enabled = Boolean(settings.giEnabled ?? true);
  let updateInterval = settings.giUpdateInterval ?? 4.0;
  let lastBakeTime = -999;
  let currentEnvRT = null;

  // Pre-allocated scratch colors/vectors for zero per-frame GC allocation
  const _tmpCol = new THREE.Color();
  const _snowTintA = new THREE.Color(0xdbe6f2);
  const _snowTintB = new THREE.Color(0xc8e0ff);
  const _snowGround = new THREE.Color(0xdde8f4);
  const _bouncePos = new THREE.Vector3();

  function bakeIBL(envState) {
    envUniforms.uZenith.value.copy(envState.hemiSky).multiplyScalar(0.85);
    envUniforms.uHorizon.value.copy(envState.fogColor);
    envUniforms.uGround.value.copy(envState.hemiGround);
    envUniforms.uSunDir.value.copy(envState.lightDir);
    envUniforms.uSunColor.value.copy(envState.sunColor);
    envUniforms.uCloudAmt.value = envState.cloudAmt ?? Math.max(0.22, envState.wetFactor * 0.85 + envState.snowFactor * 0.78);
    envUniforms.uSnowFactor.value = envState.snowFactor;
    envUniforms.uWetFactor.value = envState.wetFactor;

    const nextRT = pmrem.fromScene(envScene, 0.04, 0.1, 100);
    scene.environment = nextRT.texture;
    if (currentEnvRT) currentEnvRT.dispose();
    currentEnvRT = nextRT;
  }

  function update(simTime, envState, truckPos, truckForward, headlightsOn, forceBake = false) {
    valleyBounce.visible = enabled;
    cliffBounce.visible = enabled;
    roadBounce.visible = enabled;
    if (!enabled) return;

    if (forceBake || simTime - lastBakeTime >= updateInterval) {
      bakeIBL(envState);
      lastBakeTime = simTime;
    }

    // Valley sky bounce from +X hitting the cliff wall and truck's right flank
    valleyBounce.color.copy(envState.hemiSky).lerp(envState.fogColor, 0.35);
    valleyBounce.intensity = 0.16 + envState.hemiIntensity * 0.18 + envState.snowFactor * 0.22;
    valleyBounce.position.set(truckPos.x + 38, truckPos.y + 10, truckPos.z - 22);
    valleyBounce.target.position.copy(truckPos);
    valleyBounce.target.updateMatrixWorld();

    // Cliff-face warm granite bounce from -X hitting road edge and truck's left flank
    _tmpCol.setHex(0x8e8070).lerp(envState.sunColor, 0.35).lerp(_snowTintA, envState.snowFactor * 0.75);
    cliffBounce.color.copy(_tmpCol);
    cliffBounce.intensity = 0.10 + envState.sunIntensity * 0.10 + envState.snowFactor * 0.18;
    cliffBounce.position.set(truckPos.x - 28, truckPos.y + 9, truckPos.z - 4);
    cliffBounce.target.position.copy(truckPos);
    cliffBounce.target.updateMatrixWorld();

    // Indirect upward road/headlight bounce onto bumper, grille, and wheel wells
    _bouncePos.copy(truckPos).addScaledVector(truckForward, 5.2);
    _bouncePos.y += 0.45;
    roadBounce.position.copy(_bouncePos);
    if (headlightsOn) {
      roadBounce.color.setHex(0xffd79e).lerp(_snowTintB, envState.snowFactor * 0.35);
      roadBounce.intensity = 14.0 + envState.wetFactor * 5.0 + envState.snowFactor * 7.0;
    } else {
      roadBounce.color.copy(envState.hemiGround).lerp(_snowGround, envState.snowFactor * 0.85);
      roadBounce.intensity = 4.0 + envState.snowFactor * 7.0;
    }
  }

  function setQuality(isEnabled, intervalSec) {
    enabled = Boolean(isEnabled);
    if (intervalSec) updateInterval = intervalSec;
  }

  function dispose() {
    scene.remove(valleyBounce, valleyBounce.target, cliffBounce, cliffBounce.target, roadBounce);
    if (currentEnvRT) currentEnvRT.dispose();
    envGeo.dispose();
    envMat.dispose();
    pmrem.dispose();
  }

  return {
    update,
    setQuality,
    forceBake(es, simTime = 0) {
      bakeIBL(es);
      lastBakeTime = simTime;
    },
    dispose,
  };
}
