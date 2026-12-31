import * as THREE from 'three';

export function createLights(scene, settings) {
  const hemiLight = new THREE.HemisphereLight(0xffd2a8, 0x4b4238, 0.82);
  scene.add(hemiLight);

  const ambientLight = new THREE.AmbientLight(0xc8d4e4, 0.18);
  scene.add(ambientLight);

  const sunLight = new THREE.DirectionalLight(0xffc688, settings.sunIntensity ?? 1.25);
  const offset = new THREE.Vector3(60, 42, -64).normalize().multiplyScalar(120);
  sunLight.position.copy(offset);
  sunLight.castShadow = Boolean(settings.shadows);

  if (settings.shadows) {
    sunLight.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.055;
    const r = settings.shadowFollowRange ?? 34;
    sunLight.shadow.camera.left = -r;
    sunLight.shadow.camera.right = r;
    sunLight.shadow.camera.top = r;
    sunLight.shadow.camera.bottom = -r;
    sunLight.shadow.camera.near = 40;
    sunLight.shadow.camera.far = 210;
  }

  scene.add(sunLight);
  scene.add(sunLight.target);

  return {
    sunLight,
    hemiLight,
    ambientLight,
    setShadowQuality(enabled, mapSize) {
      sunLight.castShadow = Boolean(enabled);
      if (enabled && mapSize && sunLight.shadow.mapSize.x !== mapSize) {
        if (sunLight.shadow.map) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
        sunLight.shadow.mapSize.set(mapSize, mapSize);
      }
    },
    applyEnv(envState, targetPos) {
      hemiLight.color.copy(envState.hemiSky);
      hemiLight.groundColor.copy(envState.hemiGround);
      hemiLight.intensity = envState.hemiIntensity;
      ambientLight.intensity = envState.ambientIntensity;
      sunLight.color.copy(envState.sunColor);
      sunLight.intensity = envState.sunIntensity;
      offset.copy(envState.lightDir).multiplyScalar(120);
      sunLight.target.position.copy(targetPos);
      sunLight.position.copy(targetPos).add(offset);
      sunLight.target.updateMatrixWorld();
    },
    applySun(direction, color) {
      offset.copy(direction).normalize().multiplyScalar(120);
      if (color) sunLight.color.copy(color);
      sunLight.position.copy(sunLight.target.position).add(offset);
      sunLight.target.updateMatrixWorld();
    },
    update(targetPos) {
      sunLight.target.position.copy(targetPos);
      sunLight.position.copy(targetPos).add(offset);
      sunLight.target.updateMatrixWorld();
    },
  };
}
