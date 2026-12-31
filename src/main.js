import * as THREE from 'three';
import { SETTINGS, GRAPHICS_MODES, FPS_MODES, RENDER_DISTANCES } from './settings.js';
import { createEnvironment } from './environment.js';
import { loadDuskHDRI, applySkyFog, buildImmediateRainEnv } from './sky.js';
import { createLights } from './lights.js';
import {
  ROAD_HALF_WIDTH,
  STATION_INTERVAL,
  sampleRoad,
  projectToRoad,
  getNextStation,
  getNextDhaba,
  getMaxDriveLateral,
} from './roadMath.js';
import { createRoad } from './road.js';
import { createCliffs } from './cliffs.js';
import { createTruck } from './truck.js';
import { createRain } from './rain.js';
import { createWheelSpray } from './spray.js';
import { createPostProcessing, probeRenderTargetSupport } from './postProcessing.js';

window.__htBooted = true;

// --- Renderer & Scene (ACES Filmic Tone Mapping) ---
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: SETTINGS.antialias,
  powerPreference: 'high-performance',
});
let currentDpr = Math.min(window.devicePixelRatio || 1, SETTINGS.pixelRatioCap);
renderer.setPixelRatio(currentDpr);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = SETTINGS.toneMapping
  ? THREE.ACESFilmicToneMapping
  : THREE.NoToneMapping;
renderer.toneMappingExposure = SETTINGS.toneMappingExposure;
renderer.shadowMap.enabled = Boolean(SETTINGS.shadows);
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// Toggle zero-cost CSS film grade overlay (active in Fast 60 FPS mode)
const cssGradeEl = document.getElementById('css-grade');
if (cssGradeEl && !SETTINGS.cssGradeOverlay) {
  cssGradeEl.classList.add('hidden');
}

const errorBannerEl = document.getElementById('error-banner');
function showError(msg) {
  if (!errorBannerEl) return;
  errorBannerEl.classList.remove('hidden');
  errorBannerEl.textContent = String(msg);
}

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  showError('WebGL context lost — waiting for browser to restore graphics.');
});
canvas.addEventListener('webglcontextrestored', () => {
  if (errorBannerEl) errorBannerEl.classList.add('hidden');
});

const glCaps = probeRenderTargetSupport(renderer);
const scene = new THREE.Scene();
applySkyFog(scene, SETTINGS);

let renderDistance = SETTINGS.renderDistance ?? 500;
let currentRoadS = 8;
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.25,
  renderDistance + 650
);

// --- Endless World Modules ---
const lights = createLights(scene, SETTINGS);
const envCycle = createEnvironment(scene, SETTINGS);
const road = createRoad(scene, SETTINGS, glCaps);
const cliffs = createCliffs(scene, SETTINGS);
const truck = createTruck(scene, SETTINGS);
const rain = createRain(scene, SETTINGS);
const spray = createWheelSpray(scene, SETTINGS);

// Dynamic skip list provider so post-processing pre-pass never holds stale disposed chunk meshes
function getDynamicSkipMeshes() {
  const arr = [];
  for (const m of road.skipObjects) arr.push(m);
  for (const m of cliffs.skipObjects) arr.push(m);
  return arr;
}

let post = null;
let useRawFallback = !SETTINGS.postProcessing;
if (SETTINGS.postProcessing) {
  try {
    post = createPostProcessing(renderer, scene, camera, SETTINGS, glCaps, getDynamicSkipMeshes);
  } catch (err) {
    console.error('Post-processing initialization failed, using direct ACES render:', err);
    useRawFallback = true;
    showError('Direct render fallback: ' + (err && err.message ? err.message : String(err)));
  }
}

// --- HUD & Modal Elements ---
const fpsEl = document.getElementById('fps');
const telemetryEl = document.getElementById('telemetry');
const controlsEl = document.getElementById('controls');
const speedEl = document.getElementById('speed');
const cameraModeEl = document.getElementById('camera-mode');
const distanceEl = document.getElementById('distance');
const stationDistEl = document.getElementById('station-dist');
const cargoHudEl = document.getElementById('cargo-hud');
const weatherHudEl = document.getElementById('weather-hud');
const hzReadoutEl = document.getElementById('hz-readout');
const arrivedEl = document.getElementById('arrived');
const hdriStatusEl = document.getElementById('hdri-status');

const btnLeft = document.getElementById('btn-left');
const btnRight = document.getElementById('btn-right');
const btnGas = document.getElementById('btn-gas');
const btnBrake = document.getElementById('btn-brake');
const btnCamera = document.getElementById('btn-camera');
const btnPause = document.getElementById('btn-pause');
const pauseOverlayEl = document.getElementById('pause-overlay');
const btnResume = document.getElementById('btn-resume');
const btnPauseLights = document.getElementById('btn-pause-lights');
const btnPausePhase = document.getElementById('btn-pause-phase');
const btnPauseRestart = document.getElementById('btn-pause-restart');
const touchUiGroups = document.querySelectorAll('.touch-ui');

const stopPromptEl = document.getElementById('stop-prompt');
const btnStopAction = document.getElementById('btn-stop-action');
const dhabaModalEl = document.getElementById('dhaba-modal');
const dhabaOdoEl = document.getElementById('dhaba-odo');
const dhabaChaiCountEl = document.getElementById('dhaba-chai-count');
const dhabaCargoInfoEl = document.getElementById('dhaba-cargo-info');
const btnDhabaContinue = document.getElementById('btn-dhaba-continue');

const stationModalEl = document.getElementById('station-modal');
const stationHeaderBadgeEl = document.getElementById('station-header-badge');
const stationDeliveredTextEl = document.getElementById('station-delivered-text');
const stationPayoutTextEl = document.getElementById('station-payout-text');
const stationPickupTextEl = document.getElementById('station-pickup-text');
const stationDestTextEl = document.getElementById('station-dest-text');
const stationWalletEl = document.getElementById('station-wallet');
const stationTotalPkgEl = document.getElementById('station-total-pkg');
const btnStationContinue = document.getElementById('btn-station-continue');

if (!SETTINGS.mobileControls) {
  touchUiGroups.forEach((el) => el.classList.add('hidden'));
}
if (!SETTINGS.showFPS) fpsEl.classList.add('hidden');
if (!SETTINGS.showHUD) {
  telemetryEl.classList.add('hidden');
  controlsEl.classList.add('hidden');
}

// Independent Pause Controls:
// 1) Graphics (Low | Medium | High) — controls resolution, shadows, reflections, density, precipitation
// 2) Target FPS (60 | 90 | 120) — ONLY controls frame pacing (NEVER lowers Graphics!)
// 3) Render Distance (250 | 500 | 1000 m, default 500 m) — controls camera far clip, chunk span & fog
let graphicsMode = SETTINGS.graphicsMode ?? 'medium';
let targetFps = SETTINGS.targetFps ?? 60;
let activePixelRatioCap = SETTINGS.pixelRatioCap;
let activeMinPixelRatio = SETTINGS.pixelRatioCap;
let nextFrameDue = 0;
let userOverrodeLights = false;
let lastAutoHeadlights = null;

function syncPauseOptionButtons() {
  document.querySelectorAll('.g-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-gfx') === graphicsMode);
  });
  document.querySelectorAll('.f-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.getAttribute('data-fps')) === targetFps);
  });
  document.querySelectorAll('.r-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.getAttribute('data-dist')) === renderDistance);
  });
}

function applyGraphicsMode(key) {
  const g = GRAPHICS_MODES[key];
  if (!g) return;
  graphicsMode = key;
  activePixelRatioCap = g.pixelRatioCap;
  activeMinPixelRatio = g.pixelRatioCap;
  try { window.localStorage.setItem('ht_graphics_mode', key); } catch {}

  const w = window.innerWidth;
  const h = window.innerHeight;
  const nextDpr = Math.min(window.devicePixelRatio || 1, activePixelRatioCap);
  currentDpr = nextDpr;
  renderer.setPixelRatio(currentDpr);
  renderer.setSize(w, h);
  renderer.shadowMap.enabled = Boolean(g.shadows);
  lights.setShadowQuality(g.shadows, g.shadowMapSize);

  road.setReflectionScale(g.reflectionScale, w, h, currentDpr);
  road.setRoadNormalScale(g.roadNormalScale);
  cliffs.setCliffNormalScale(g.cliffNormalScale);
  cliffs.setVegetationDensity(g.treesPerChunk, g.grassPerChunk, currentRoadS);
  rain.setActiveCount(g.rainActiveCount);
  envCycle.setSnowCount(g.snowActiveCount);
  spray.setIntensity(g.sprayIntensity);
  syncPauseOptionButtons();
}

function applyFpsMode(fpsVal) {
  const mode = FPS_MODES[fpsVal];
  if (!mode) return;
  targetFps = mode.capFps;
  try { window.localStorage.setItem('ht_target_fps', String(targetFps)); } catch {}
  nextFrameDue = 0;
  // Intentionally does NOT alter resolution, shadows, reflections, or vegetation!
  syncPauseOptionButtons();
}

function applyRenderDistance(distM) {
  if (!RENDER_DISTANCES.includes(distM)) return;
  renderDistance = distM;
  try { window.localStorage.setItem('ht_render_dist', String(distM)); } catch {}
  camera.far = distM + 650;
  camera.updateProjectionMatrix();
  const sNow = currentRoadS;
  road.setRenderDistance(distM, sNow);
  cliffs.setRenderDistance(distM, sNow);
  syncPauseOptionButtons();
}

document.querySelectorAll('.g-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyGraphicsMode(btn.getAttribute('data-gfx'));
  });
});
document.querySelectorAll('.f-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyFpsMode(Number(btn.getAttribute('data-fps')));
  });
});
document.querySelectorAll('.r-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyRenderDistance(Number(btn.getAttribute('data-dist')));
  });
});

// Apply initial saved independent settings cleanly
syncPauseOptionButtons();
{
  const g0 = GRAPHICS_MODES[graphicsMode];
  if (g0) {
    rain.setActiveCount(g0.rainActiveCount);
    envCycle.setSnowCount(g0.snowActiveCount);
    spray.setIntensity(g0.sprayIntensity);
  }
}

// --- Cargo Delivery & Stop Tracking State ---
const CARGO_CATALOG = [
  { name: 'Himachal Apples', payPerPkg: 550 },
  { name: 'Darjeeling Tea Crates', payPerPkg: 620 },
  { name: 'Woollen Blankets', payPerPkg: 480 },
  { name: 'Cement Bags', payPerPkg: 420 },
  { name: 'Solar Inverter Boxes', payPerPkg: 760 },
  { name: 'Medical Supply Kits', payPerPkg: 850 },
  { name: 'Spices & Dry Fruits', payPerPkg: 680 },
  { name: 'Hardware & Tools', payPerPkg: 520 },
];

const trip = {
  cash: 0,
  packagesDelivered: 0,
  chaiBreaks: 0,
  cargo: { name: 'Himachal Apples', count: 4, payout: 2200, destStationIdx: 1 },
  visitedDhabas: new Set(),
  visitedStations: new Set(),
  pendingStop: null, // active stop object while near a Dhaba or Truck Station
  modalOpen: null,   // null | 'dhaba' | 'station' | 'pause'
};

function generateNextCargo(destStationIdx) {
  const pickIdx = (destStationIdx * 3 + Math.floor(Math.random() * CARGO_CATALOG.length)) % CARGO_CATALOG.length;
  const item = CARGO_CATALOG[pickIdx];
  const count = 3 + Math.floor(Math.random() * 6); // 3 to 8 packages
  return {
    name: item.name,
    count,
    payout: count * item.payPerPkg,
    destStationIdx,
  };
}

function resetTrip() {
  trip.cash = 0;
  trip.packagesDelivered = 0;
  trip.chaiBreaks = 0;
  trip.cargo = { name: 'Himachal Apples', count: 4, payout: 2200, destStationIdx: 1 };
  trip.visitedDhabas.clear();
  trip.visitedStations.clear();
  trip.pendingStop = null;
  truck.setCargoCount(trip.cargo.count);
  hideStopPrompt();
  hideStopModals();
}

// --- Input, Pause & Camera Orbit State ---
const keys = { forward: false, backward: false, left: false, right: false };
const touchKeys = { forward: false, backward: false, left: false, right: false };

const CAMERA_MODES = ['Chase', 'Front', 'Low Wheel'];
let cameraModeIndex = 0;
let snapCamera = true;
let snapDof = true;
let isPaused = false;
let simTime = 0;

const DEFAULT_CHASE_YAW = 0.18;
const DEFAULT_CHASE_PITCH = 0.125;
const DEFAULT_WHEEL_YAW = 0.90;
const DEFAULT_WHEEL_PITCH = 0.08;

let chaseOrbitYaw = DEFAULT_CHASE_YAW;
let chaseOrbitPitch = DEFAULT_CHASE_PITCH;
let frontLookYaw = 0.0;
let frontLookPitch = -0.017;
let wheelOrbitYaw = DEFAULT_WHEEL_YAW;
let wheelOrbitPitch = DEFAULT_WHEEL_PITCH;

const dragState = { pointerId: null, lastX: 0, lastY: 0, lastTapTime: 0 };

function resetCameraAngles() {
  if (cameraModeIndex === 0) {
    chaseOrbitYaw = DEFAULT_CHASE_YAW;
    chaseOrbitPitch = DEFAULT_CHASE_PITCH;
  } else if (cameraModeIndex === 1) {
    frontLookYaw = 0.0;
    frontLookPitch = -0.017;
  } else {
    wheelOrbitYaw = DEFAULT_WHEEL_YAW;
    wheelOrbitPitch = DEFAULT_WHEEL_PITCH;
  }
  snapCamera = true;
}

function cycleCameraMode() {
  cameraModeIndex = (cameraModeIndex + 1) % CAMERA_MODES.length;
  resetCameraAngles();
  snapDof = true;
}

function clearAllInputs() {
  keys.forward = false; keys.backward = false; keys.left = false; keys.right = false;
  touchKeys.forward = false; touchKeys.backward = false; touchKeys.left = false; touchKeys.right = false;
  dragState.pointerId = null;
  canvas.classList.remove('dragging');
  [btnLeft, btnRight, btnGas, btnBrake].forEach((b) => {
    if (b) b.classList.remove('active');
  });
}

function syncPauseLightsLabel() {
  if (!btnPauseLights) return;
  btnPauseLights.textContent = truck.getHeadlights() ? 'Lights: ON' : 'Lights: OFF';
}

function hideStopPrompt() {
  if (stopPromptEl) stopPromptEl.classList.add('hidden');
  trip.pendingStop = null;
}

function hideStopModals() {
  if (dhabaModalEl) dhabaModalEl.classList.add('hidden');
  if (stationModalEl) stationModalEl.classList.add('hidden');
  if (trip.modalOpen === 'dhaba' || trip.modalOpen === 'station') {
    trip.modalOpen = null;
  }
}

function setPaused(paused, mode = 'pause') {
  isPaused = Boolean(paused);
  if (isPaused) {
    clearAllInputs();
    trip.modalOpen = mode;
    if (mode === 'pause') {
      syncPauseLightsLabel();
      if (pauseOverlayEl) pauseOverlayEl.classList.remove('hidden');
      if (dhabaModalEl) dhabaModalEl.classList.add('hidden');
      if (stationModalEl) stationModalEl.classList.add('hidden');
    }
  } else {
    trip.modalOpen = null;
    if (pauseOverlayEl) pauseOverlayEl.classList.add('hidden');
    if (dhabaModalEl) dhabaModalEl.classList.add('hidden');
    if (stationModalEl) stationModalEl.classList.add('hidden');
    clock.getDelta();
  }
}

function openDhabaBreak(stop) {
  if (trip.visitedDhabas.has(stop.s)) return;
  trip.chaiBreaks++;
  trip.visitedDhabas.add(stop.s);
  hideStopPrompt();
  state.speed = 0;

  dhabaOdoEl.textContent = `${(state.roadS / 1000).toFixed(2)} km`;
  dhabaChaiCountEl.textContent = String(trip.chaiBreaks);
  dhabaCargoInfoEl.textContent = `${trip.cargo.count} pkg → Stn #${trip.cargo.destStationIdx} (${trip.cargo.destStationIdx * 5} km)`;
  dhabaModalEl.classList.remove('hidden');
  setPaused(true, 'dhaba');
}

function openStationExchange(stop) {
  if (trip.visitedStations.has(stop.s)) return;
  trip.visitedStations.add(stop.s);
  hideStopPrompt();
  state.speed = 0;

  // Deliver old cargo (always grant payout for the cargo brought into this station)
  const delivered = trip.cargo;
  trip.cash += delivered.payout;
  trip.packagesDelivered += delivered.count;

  // Load new shipment headed for the NEXT 10 km Truck Station
  const nextDestIdx = stop.index + 1;
  const nextCargo = generateNextCargo(nextDestIdx);
  trip.cargo = nextCargo;
  truck.setCargoCount(nextCargo.count);

  stationHeaderBadgeEl.textContent = `TRUCK STATION #${stop.index} • ${stop.km} KM`;
  stationDeliveredTextEl.textContent = `${delivered.count}× ${delivered.name}`;
  stationPayoutTextEl.textContent = `+₹${delivered.payout.toLocaleString('en-IN')}`;
  stationPickupTextEl.textContent = `${nextCargo.count}× ${nextCargo.name}`;
  stationDestTextEl.textContent = `Deliver to Truck Station #${nextDestIdx} (${nextDestIdx * 5} km)`;
  stationWalletEl.textContent = `₹${trip.cash.toLocaleString('en-IN')}`;
  stationTotalPkgEl.textContent = String(trip.packagesDelivered);

  stationModalEl.classList.remove('hidden');
  setPaused(true, 'station');
}

if (btnStopAction) {
  btnStopAction.addEventListener('pointerdown', (e) => e.stopPropagation());
  btnStopAction.addEventListener('click', (e) => {
    e.stopPropagation();
    const st = trip.pendingStop;
    if (!st) return;
    if (st.type === 'dhaba') {
      openDhabaBreak(st);
    } else {
      openStationExchange(st);
    }
  });
}

if (btnDhabaContinue) {
  btnDhabaContinue.addEventListener('click', (e) => {
    e.stopPropagation();
    setPaused(false);
    // Gentle forward toast banner fading away as you pull back onto the highway
    arrivedEl.textContent = 'Chai Break Done — Ride Continued!';
    arrivedEl.classList.remove('hidden');
    setTimeout(() => arrivedEl.classList.add('hidden'), 2600);
  });
}

if (btnStationContinue) {
  btnStationContinue.addEventListener('click', (e) => {
    e.stopPropagation();
    setPaused(false);
    arrivedEl.textContent = `Loaded ${trip.cargo.count}× ${trip.cargo.name} → Stn #${trip.cargo.destStationIdx} (${trip.cargo.destStationIdx * 5} km)`;
    arrivedEl.classList.remove('hidden');
    setTimeout(() => arrivedEl.classList.add('hidden'), 3200);
  });
}

// --- Multi-Touch Button Binding ---
function bindHoldButton(btn, controlKey) {
  if (!btn) return;
  const activePointers = new Set();

  const update = () => {
    const held = activePointers.size > 0;
    touchKeys[controlKey] = held;
    btn.classList.toggle('active', held);
  };

  btn.addEventListener('pointerdown', (e) => {
    if (isPaused) return;
    e.preventDefault();
    e.stopPropagation();
    activePointers.add(e.pointerId);
    try { btn.setPointerCapture(e.pointerId); } catch {}
    update();
  });

  const release = (e) => {
    e.stopPropagation();
    activePointers.delete(e.pointerId);
    update();
  };

  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('blur', () => {
    activePointers.clear();
    update();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      activePointers.clear();
      update();
    }
  });
}

bindHoldButton(btnLeft, 'left');
bindHoldButton(btnRight, 'right');
bindHoldButton(btnGas, 'forward');
bindHoldButton(btnBrake, 'backward');

if (btnCamera) {
  btnCamera.addEventListener('pointerdown', (e) => e.stopPropagation());
  btnCamera.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!isPaused) cycleCameraMode();
  });
  btnCamera.addEventListener('contextmenu', (e) => e.preventDefault());
}

if (btnPause) {
  btnPause.addEventListener('pointerdown', (e) => e.stopPropagation());
  btnPause.addEventListener('click', (e) => {
    e.stopPropagation();
    if (trip.modalOpen === 'dhaba' || trip.modalOpen === 'station') return;
    setPaused(!isPaused, 'pause');
  });
  btnPause.addEventListener('contextmenu', (e) => e.preventDefault());
}

if (btnResume) {
  btnResume.addEventListener('click', (e) => {
    e.stopPropagation();
    setPaused(false);
  });
}

if (btnPauseLights) {
  btnPauseLights.addEventListener('click', (e) => {
    e.stopPropagation();
    userOverrodeLights = true;
    truck.setHeadlights(!truck.getHeadlights());
    syncPauseLightsLabel();
  });
}

if (btnPausePhase) {
  btnPausePhase.addEventListener('click', (e) => {
    e.stopPropagation();
    userOverrodeLights = false;
    const label = envCycle.skipNextPhase();
    btnPausePhase.textContent = label.split(' ')[0] + ' ⏭';
    setTimeout(() => { btnPausePhase.textContent = 'Skip Time'; }, 1400);
    // Force an immediate env tick so the sky & road update visibly behind the Pause backdrop
    const es = envCycle.update(0, simTime, camera.position, renderDistance);
    applyEnvironmentFrame(es);
  });
}

if (btnPauseRestart) {
  btnPauseRestart.addEventListener('click', (e) => {
    e.stopPropagation();
    resetTruck();
    resetTrip();
    setPaused(false);
  });
}

// --- Touch Swipe & Mouse Drag on Empty Canvas to Rotate Camera ---
const dragSens = SETTINGS.cameraDragSensitivity ?? 0.0055;

canvas.addEventListener('touchmove', (e) => {
  if (!isPaused) e.preventDefault();
}, { passive: false });

canvas.addEventListener('pointerdown', (e) => {
  if (isPaused) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (dragState.pointerId !== null) return;

  const now = performance.now();
  if (now - dragState.lastTapTime < 280) {
    resetCameraAngles();
    dragState.lastTapTime = 0;
  } else {
    dragState.lastTapTime = now;
  }

  dragState.pointerId = e.pointerId;
  dragState.lastX = e.clientX;
  dragState.lastY = e.clientY;
  canvas.classList.add('dragging');
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});

canvas.addEventListener('pointermove', (e) => {
  if (isPaused || e.pointerId !== dragState.pointerId) return;
  const dx = e.clientX - dragState.lastX;
  const dy = e.clientY - dragState.lastY;
  dragState.lastX = e.clientX;
  dragState.lastY = e.clientY;

  if (cameraModeIndex === 0) {
    chaseOrbitYaw -= dx * dragSens;
    chaseOrbitPitch = THREE.MathUtils.clamp(chaseOrbitPitch + dy * dragSens, 0.03, 0.68);
  } else if (cameraModeIndex === 1) {
    frontLookYaw = THREE.MathUtils.clamp(frontLookYaw - dx * dragSens * 0.85, -1.35, 1.35);
    frontLookPitch = THREE.MathUtils.clamp(frontLookPitch - dy * dragSens * 0.75, -0.35, 0.55);
  } else {
    wheelOrbitYaw -= dx * dragSens;
    wheelOrbitPitch = THREE.MathUtils.clamp(wheelOrbitPitch + dy * dragSens, -0.05, 0.72);
  }
});

const endCanvasDrag = (e) => {
  if (e.pointerId !== dragState.pointerId) return;
  dragState.pointerId = null;
  canvas.classList.remove('dragging');
};
canvas.addEventListener('pointerup', endCanvasDrag);
canvas.addEventListener('pointercancel', endCanvasDrag);
canvas.addEventListener('lostpointercapture', endCanvasDrag);
window.addEventListener('blur', clearAllInputs);

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  switch (e.code) {
    case 'KeyW':
    case 'ArrowUp':
      keys.forward = true;
      break;
    case 'KeyS':
    case 'ArrowDown':
      keys.backward = true;
      break;
    case 'KeyA':
    case 'ArrowLeft':
      keys.left = true;
      break;
    case 'KeyD':
    case 'ArrowRight':
      keys.right = true;
      break;
    case 'KeyH':
      if (!e.repeat) {
        userOverrodeLights = true;
        truck.setHeadlights(!truck.getHeadlights());
        syncPauseLightsLabel();
      }
      break;
    case 'KeyC':
      if (!e.repeat && !isPaused) cycleCameraMode();
      break;
    case 'KeyP':
    case 'Escape':
      if (!e.repeat) {
        if (trip.modalOpen === 'dhaba' || trip.modalOpen === 'station') {
          setPaused(false);
        } else {
          setPaused(!isPaused, 'pause');
        }
      }
      break;
    case 'Enter':
      if (!e.repeat && trip.modalOpen === 'dhaba') {
        setPaused(false);
      } else if (!e.repeat && trip.modalOpen === 'station') {
        setPaused(false);
      } else if (!e.repeat && !isPaused && trip.pendingStop) {
        if (trip.pendingStop.type === 'dhaba') openDhabaBreak(trip.pendingStop);
        else openStationExchange(trip.pendingStop);
      }
      break;
    case 'KeyR':
      if (!e.repeat && !isPaused) {
        resetTruck();
        resetTrip();
      }
      break;
  }
});

window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'KeyW':
    case 'ArrowUp':
      keys.forward = false;
      break;
    case 'KeyS':
    case 'ArrowDown':
      keys.backward = false;
      break;
    case 'KeyA':
    case 'ArrowLeft':
      keys.left = false;
      break;
    case 'KeyD':
    case 'ArrowRight':
      keys.right = false;
      break;
  }
});

// --- Driving Physics State ---
const state = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  speed: 0,
  steerAngle: 0,
  angularVelocity: 0,
  roadS: 8,
};

function resetTruck() {
  const startS = 8;
  const sample = sampleRoad(startS);
  const startLateral = -1.75;
  state.roadS = startS;
  currentRoadS = startS;
  state.x = sample.point.x + sample.right.x * startLateral;
  state.z = sample.point.z + sample.right.z * startLateral;
  state.y = sample.point.y;
  state.yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);
  state.pitch = 0;
  state.speed = 0;
  state.steerAngle = 0;
  state.angularVelocity = 0;

  road.updateChunks(startS);
  cliffs.updateChunks(startS);
  truck.resetVisuals();
  spray.reset();
  truck.group.rotation.order = 'YXZ';
  truck.group.position.set(state.x, state.y, state.z);
  truck.group.rotation.set(state.pitch, state.yaw, 0);
  cliffs.updateHorizon(truck.group.position);
  resetCameraAngles();
  snapCamera = true;
  snapDof = true;
}

resetTruck();
truck.setCargoCount(trip.cargo.count);

// Pre-allocated scratch objects (zero per-frame GC churn for steady 60 FPS)
const projMain = { s: 0, point: new THREE.Vector3(), tangent: new THREE.Vector3(), right: new THREE.Vector3(), normal: new THREE.Vector3(), lateral: 0 };
const projFront = { s: 0, point: new THREE.Vector3(), tangent: new THREE.Vector3(), right: new THREE.Vector3(), normal: new THREE.Vector3(), lateral: 0 };
const projRear = { s: 0, point: new THREE.Vector3(), tangent: new THREE.Vector3(), right: new THREE.Vector3(), normal: new THREE.Vector3(), lateral: 0 };
const projCam = { s: 0, point: new THREE.Vector3(), tangent: new THREE.Vector3(), right: new THREE.Vector3(), normal: new THREE.Vector3(), lateral: 0 };
const clampSample = { s: 0, point: new THREE.Vector3(), tangent: new THREE.Vector3(), right: new THREE.Vector3(), normal: new THREE.Vector3() };

const camTargetPos = new THREE.Vector3();
const camLookAt = new THREE.Vector3();
const chasePos = new THREE.Vector3();
const chaseLook = new THREE.Vector3();
const wheelCenterWorld = new THREE.Vector3();

const headlightStates = [
  { position: new THREE.Vector3(), targetPos: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, -1), enabled: true },
  { position: new THREE.Vector3(), targetPos: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, -1), enabled: true },
];
const taillightStates = [
  { position: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, 1), intensity: 1.35 },
  { position: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, 1), intensity: 1.35 },
];
const wheelContacts = [
  { contactPos: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), halfWidth: 0.14, isDual: false },
  { contactPos: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), halfWidth: 0.14, isDual: false },
  { contactPos: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), halfWidth: 0.26, isDual: true },
  { contactPos: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), halfWidth: 0.26, isDual: true },
];

const dofState = {
  focusDistance: 13.0,
  sharpNear: 8.8,
  sharpFar: 17.5,
  strength: SETTINGS.dofDrivingStrength ?? 0.45,
};
const truckLocalCorners = [
  new THREE.Vector3(-1.39, 0.0, -3.50),
  new THREE.Vector3( 1.39, 0.0, -3.50),
  new THREE.Vector3(-1.39, 3.04, -3.50),
  new THREE.Vector3( 1.39, 3.04, -3.50),
  new THREE.Vector3(-1.39, 0.0,  3.53),
  new THREE.Vector3( 1.39, 0.0,  3.53),
  new THREE.Vector3(-1.39, 3.04,  3.53),
  new THREE.Vector3( 1.39, 3.04,  3.53),
];
const dofCamPos = new THREE.Vector3();
const dofCamFwd = new THREE.Vector3();
const dofFocusPt = new THREE.Vector3();
const dofCornerWorld = new THREE.Vector3();

function updateDoFFocus(dt) {
  if (!post || !SETTINGS.dof) return;
  camera.updateMatrixWorld();
  truck.group.updateMatrixWorld();
  dofCamPos.setFromMatrixPosition(camera.matrixWorld);
  camera.getWorldDirection(dofCamFwd).normalize();

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < 8; i++) {
    dofCornerWorld.copy(truckLocalCorners[i]).applyMatrix4(truck.group.matrixWorld);
    const z = dofCornerWorld.sub(dofCamPos).dot(dofCamFwd);
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const nearMargin = SETTINGS.dofTruckMarginNear ?? 0.35;
  const farMargin = SETTINGS.dofTruckMarginFar ?? 0.50;
  let targetFocus = 13.0;
  let targetNear = 8.8;
  let targetFar = 17.5;
  let targetStrength = SETTINGS.dofDrivingStrength ?? 0.45;

  if (cameraModeIndex === 0) {
    dofFocusPt.set(0, 1.5, 0).applyMatrix4(truck.group.matrixWorld);
    targetFocus = Math.max(0.5, dofFocusPt.sub(dofCamPos).dot(dofCamFwd));
    targetNear = Math.max(0.25, Math.min(minZ - nearMargin, targetFocus - 4.0));
    targetFar = Math.max(maxZ + farMargin, targetFocus + 4.0);
  } else if (cameraModeIndex === 1) {
    dofFocusPt.set(0.55, 1.95, -26.0).applyMatrix4(truck.group.matrixWorld);
    targetFocus = Math.max(1.0, dofFocusPt.sub(dofCamPos).dot(dofCamFwd));
    targetNear = 0.25;
    targetFar = Math.max(34.0, targetFocus + 11.5);
    targetStrength *= 0.78;
  } else {
    dofFocusPt.set(0.88, 0.52, -2.05).applyMatrix4(truck.group.matrixWorld);
    targetFocus = Math.max(0.5, dofFocusPt.sub(dofCamPos).dot(dofCamFwd));
    targetNear = 0.25;
    targetFar = Math.max(maxZ + 0.25, targetFocus + 1.6);
    targetStrength = SETTINGS.dofCloseupStrength ?? 0.90;
  }

  if (snapDof) {
    dofState.focusDistance = targetFocus;
    dofState.sharpNear = targetNear;
    dofState.sharpFar = targetFar;
    dofState.strength = targetStrength;
    snapDof = false;
  } else {
    const a = 1 - Math.exp(-10 * dt);
    dofState.focusDistance = THREE.MathUtils.lerp(dofState.focusDistance, targetFocus, a);
    dofState.sharpNear = THREE.MathUtils.lerp(dofState.sharpNear, targetNear, a);
    dofState.sharpFar = THREE.MathUtils.lerp(dofState.sharpFar, targetFar, a);
    dofState.strength = THREE.MathUtils.lerp(dofState.strength, targetStrength, a);
  }
}

function updatePhysics(dt) {
  const maxForwardSpeed = 33.334; // 120 km/h top speed!
  const maxReverseSpeed = -7.5;
  const accel = 9.4;
  const brakeDecel = 18.5;
  const reverseAccel = 5.4;
  const rollingDrag = 2.1;

  let braking = false;
  const forwardPressed = keys.forward || touchKeys.forward;
  const backwardPressed = keys.backward || touchKeys.backward;

  if (forwardPressed) {
    if (state.speed < 0) {
      state.speed = Math.min(0, state.speed + brakeDecel * dt);
      braking = true;
    } else {
      state.speed = Math.min(maxForwardSpeed, state.speed + accel * dt);
    }
  } else if (backwardPressed) {
    if (state.speed > 0.2) {
      state.speed = Math.max(0, state.speed - brakeDecel * dt);
      braking = true;
    } else {
      state.speed = Math.max(maxReverseSpeed, state.speed - reverseAccel * dt);
      braking = true;
    }
  } else {
    if (Math.abs(state.speed) <= rollingDrag * dt) {
      state.speed = 0;
    } else {
      state.speed -= Math.sign(state.speed) * rollingDrag * dt;
    }
  }

  const rawSteer = ((keys.left || touchKeys.left) ? 1 : 0) - ((keys.right || touchKeys.right) ? 1 : 0);
  const speedRatio = Math.min(Math.abs(state.speed) / maxForwardSpeed, 1);
  const maxSteerNow = truck.maxSteerAngle * THREE.MathUtils.lerp(1.0, 0.30, speedRatio);
  const targetSteer = rawSteer * maxSteerNow;
  const steerRate = rawSteer !== 0 ? 5.6 : 7.5;
  state.steerAngle = THREE.MathUtils.lerp(state.steerAngle, targetSteer, 1 - Math.exp(-steerRate * dt));

  state.angularVelocity = (state.speed / truck.wheelBase) * Math.tan(state.steerAngle);
  state.yaw += state.angularVelocity * dt;

  const fwdX = -Math.sin(state.yaw);
  const fwdZ = -Math.cos(state.yaw);
  state.x += fwdX * state.speed * dt;
  state.z += fwdZ * state.speed * dt;

  // O(1) projection onto endless Himalayan curve — ZERO max-distance wall!
  projectToRoad(state.x, state.z, projMain);

  const minS = 4.0;
  if (projMain.s < minS) {
    sampleRoad(minS, clampSample);
    state.x = clampSample.point.x + clampSample.right.x * projMain.lateral;
    state.z = clampSample.point.z + clampSample.right.z * projMain.lateral;
    if (state.speed < 0) state.speed = 0;
    projectToRoad(state.x, state.z, projMain);
  }

  const minLateral = -ROAD_HALF_WIDTH + 1.45;
  const maxLateral = getMaxDriveLateral(projMain.s);

  if (projMain.lateral < minLateral) {
    state.x = projMain.point.x + projMain.right.x * minLateral;
    state.z = projMain.point.z + projMain.right.z * minLateral;
    state.speed *= Math.max(0.75, 1 - dt * 2.2);
    const roadYaw = Math.atan2(-projMain.tangent.x, -projMain.tangent.z);
    state.yaw = THREE.MathUtils.lerp(state.yaw, roadYaw, 1 - Math.exp(-3.5 * dt));
    projMain.lateral = minLateral;
  } else if (projMain.lateral > maxLateral) {
    state.x = projMain.point.x + projMain.right.x * maxLateral;
    state.z = projMain.point.z + projMain.right.z * maxLateral;
    state.speed *= Math.max(0.75, 1 - dt * 2.2);
    const roadYaw = Math.atan2(-projMain.tangent.x, -projMain.tangent.z);
    state.yaw = THREE.MathUtils.lerp(state.yaw, roadYaw, 1 - Math.exp(-3.5 * dt));
    projMain.lateral = maxLateral;
  }

  // Soft collision against parked freight trucks occupying station bays
  for (let i = 0; i < road.activeStops.length; i++) {
    const st = road.activeStops[i];
    if (st.type !== 'station' || !st.bays) continue;
    if (Math.abs(projMain.s - st.s) > 32) continue;
    for (let b = 0; b < st.bays.length; b++) {
      const bay = st.bays[b];
      if (bay.empty) continue; // empty green bay is open to drive into!
      const ds = projMain.s - bay.s;
      const dl = projMain.lateral - bay.lateral;
      if (Math.abs(ds) < 4.5 && Math.abs(dl) < 2.25) {
        // Push truck gently clear onto the open road aisle side
        if (Math.abs(dl) / 2.25 > Math.abs(ds) / 4.5) {
          const safeLat = bay.lateral - 2.38;
          state.x = projMain.point.x + projMain.right.x * safeLat;
          state.z = projMain.point.z + projMain.right.z * safeLat;
          projMain.lateral = safeLat;
        } else {
          state.speed *= -0.18;
          const pushS = bay.s + Math.sign(ds || 1) * 4.7;
          sampleRoad(pushS, clampSample);
          state.x = clampSample.point.x + clampSample.right.x * projMain.lateral;
          state.z = clampSample.point.z + clampSample.right.z * projMain.lateral;
          projMain.s = pushS;
        }
      }
    }
  }

  state.roadS = projMain.s;
  currentRoadS = projMain.s;
  state.y = projMain.point.y;

  // Match truck pitch to endless road slope under front & rear axles
  projectToRoad(state.x + fwdX * -truck.frontAxleZ, state.z + fwdZ * -truck.frontAxleZ, projFront);
  projectToRoad(state.x - fwdX * truck.rearAxleZ, state.z - fwdZ * truck.rearAxleZ, projRear);
  const targetPitch = Math.atan2(projFront.point.y - projRear.point.y, truck.wheelBase);
  state.pitch = THREE.MathUtils.lerp(state.pitch, targetPitch, 1 - Math.exp(-10 * dt));

  truck.group.position.set(state.x, state.y, state.z);
  truck.group.rotation.set(state.pitch, state.yaw, 0);
  truck.update(dt, {
    speed: state.speed,
    steerAngle: state.steerAngle,
    angularVelocity: state.angularVelocity,
    braking,
    raining: envCycle.state.wetFactor > 0.25,
  });

  road.updateChunks(state.roadS);
  cliffs.updateChunks(state.roadS);
  cliffs.updateHorizon(truck.group.position, renderDistance);
}

function updateCamera(dt) {
  truck.group.updateMatrixWorld();

  if (cameraModeIndex === 0) {
    const totalYaw = state.yaw + chaseOrbitYaw;
    const dist = 12.0;
    const cosP = Math.cos(chaseOrbitPitch);
    const sinP = Math.sin(chaseOrbitPitch);
    const fwdSin = Math.sin(state.yaw);
    const fwdCos = Math.cos(state.yaw);

    const pivotX = state.x - fwdSin * 1.4;
    const pivotY = state.y + 1.85;
    const pivotZ = state.z - fwdCos * 1.4;

    camTargetPos.set(
      pivotX + Math.sin(totalYaw) * cosP * dist,
      pivotY + sinP * dist,
      pivotZ + Math.cos(totalYaw) * cosP * dist
    );
    camLookAt.set(pivotX, pivotY, pivotZ);

    if (snapCamera || dragState.pointerId !== null) {
      chasePos.copy(camTargetPos);
      chaseLook.copy(camLookAt);
      snapCamera = false;
    } else {
      const alpha = 1 - Math.exp(-SETTINGS.cameraSmoothness * dt);
      chasePos.lerp(camTargetPos, alpha);
      chaseLook.lerp(camLookAt, alpha);
    }

    projectToRoad(chasePos.x, chasePos.z, projCam);
    if (chasePos.y < projCam.point.y + 1.15) {
      chasePos.y = projCam.point.y + 1.15;
    }
    camera.position.copy(chasePos);
    camera.lookAt(chaseLook);
  } else if (cameraModeIndex === 1) {
    camTargetPos.set(0.55, 2.38, -3.55).applyMatrix4(truck.group.matrixWorld);
    const lookDist = 24.0;
    const cosP = Math.cos(frontLookPitch);
    camLookAt.set(
      0.55 - Math.sin(frontLookYaw) * cosP * lookDist,
      2.38 + Math.sin(frontLookPitch) * lookDist,
      -3.55 - Math.cos(frontLookYaw) * cosP * lookDist
    ).applyMatrix4(truck.group.matrixWorld);
    camera.position.copy(camTargetPos);
    camera.lookAt(camLookAt);
    snapCamera = false;
  } else {
    wheelCenterWorld.set(0.88, 0.56, -2.05).applyMatrix4(truck.group.matrixWorld);
    const dist = 2.42;
    const totalYaw = state.yaw + wheelOrbitYaw;
    const cosP = Math.cos(wheelOrbitPitch);
    camTargetPos.set(
      wheelCenterWorld.x + Math.sin(totalYaw) * cosP * dist,
      Math.max(state.y + 0.34, wheelCenterWorld.y + Math.sin(wheelOrbitPitch) * dist),
      wheelCenterWorld.z + Math.cos(totalYaw) * cosP * dist
    );
    camera.position.copy(camTargetPos);
    camera.lookAt(wheelCenterWorld);
    snapCamera = false;
  }
}

// Check proximity to active Pahad Dhabas & 5 km Truck Stations (MUST park inside EMPTY green bay!)
function updateStopTriggers() {
  if (isPaused) return;
  let found = null;
  let bestDist = Infinity;

  for (let i = 0; i < road.activeStops.length; i++) {
    const st = road.activeStops[i];
    if (st.type === 'dhaba' && trip.visitedDhabas.has(st.s)) continue;
    if (st.type === 'station' && trip.visitedStations.has(st.s)) continue;

    const d = Math.abs(state.roadS - st.s);
    const range = st.type === 'station' ? 42 : 22;
    if (d <= range && d < bestDist) {
      bestDist = d;
      found = st;
    }
  }

  if (!found) {
    hideStopPrompt();
    return;
  }

  const absSpeed = Math.abs(state.speed);
  if (found.type === 'dhaba') {
    trip.pendingStop = found;
    if (bestDist <= 16 && absSpeed < 1.6) {
      openDhabaBreak(found);
      return;
    }
    btnStopAction.textContent = '☕ Take Chai Break';
    btnStopAction.classList.remove('station-pill');
    stopPromptEl.classList.remove('hidden');
    return;
  }

  // Truck Station: strict empty-bay check!
  const emptyBay = found.emptyBay;
  const dsBay = Math.abs(state.roadS - emptyBay.s);
  const dlBay = Math.abs(projMain.lateral - emptyBay.lateral);
  const insideEmptyBay = dsBay <= (emptyBay.halfL + 0.5) && dlBay <= (emptyBay.halfW + 0.45);

  if (insideEmptyBay) {
    trip.pendingStop = found;
    if (absSpeed < 2.4) {
      openStationExchange(found);
      return;
    }
    btnStopAction.textContent = `📦 Bay #${emptyBay.bayNumber}: Deliver & Load`;
    btnStopAction.classList.add('station-pill');
    stopPromptEl.classList.remove('hidden');
  } else {
    // NOT in empty bay -> block delivery & instruct clearly!
    trip.pendingStop = null;
    btnStopAction.textContent = `Park in EMPTY Green Bay #${emptyBay.bayNumber} to deliver`;
    btnStopAction.classList.add('station-pill');
    stopPromptEl.classList.remove('hidden');
  }
}

function applyResolution(dpr) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  currentDpr = dpr;
  renderer.setPixelRatio(currentDpr);
  renderer.setSize(w, h);
  road.resizeReflection(w, h, currentDpr);
  if (post && !useRawFallback) post.resize(w, h);
}

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  applyResolution(Math.min(window.devicePixelRatio || 1, activePixelRatioCap));
});

// --- Main Loop, Dynamic DPR Scaler (targets 60 FPS!) & FPS Counter ---
const clock = new THREE.Clock();
let fpsFrames = 0;
let fpsAccum = 0;
let emaDt = 1 / 60;
let dprCooldown = 2.0;

function formatDist(meters) {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function applyEnvironmentFrame(es) {
  if (scene.fog) {
    scene.fog.color.copy(es.fogColor);
    scene.fog.density = es.fogDensity;
  }
  renderer.toneMappingExposure = es.exposure;
  if ('environmentIntensity' in scene) {
    scene.environmentIntensity = es.envIntensity;
  }
  lights.applyEnv(es, truck.group.position);
  road.setWeather(es.wetFactor, es.snowFactor);
  cliffs.setSnowCover(es.snowFactor);

  // Auto toggle headlights for Evening, Midnight, Rain & Snowfall (unless user manually toggled!)
  if (lastAutoHeadlights !== es.headlightsAuto) {
    lastAutoHeadlights = es.headlightsAuto;
    if (!userOverrodeLights) {
      truck.setHeadlights(es.headlightsAuto);
      syncPauseLightsLabel();
    }
  }
}

// Measure native display rAF Hz quietly so Pause menu shows accurate device cap
let hzSamples = 0;
let hzStart = 0;
let measuredHz = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const ts = now || performance.now();
  if (hzStart === 0) hzStart = ts;
  hzSamples++;
  if (ts - hzStart >= 1000) {
    measuredHz = Math.round((hzSamples * 1000) / (ts - hzStart));
    hzSamples = 0;
    hzStart = ts;
    if (hzReadoutEl) hzReadoutEl.textContent = `Screen: ~${measuredHz} Hz`;
  }

  // Drift-free frame pacer for 60 / 90 FPS (avoids dropping 90 FPS -> 60 FPS on 120 Hz screens!)
  if (!isPaused && targetFps < 120) {
    const period = 1000.0 / targetFps;
    if (nextFrameDue === 0) {
      nextFrameDue = ts + period;
    } else if (ts + 1.0 < nextFrameDue) {
      return;
    } else {
      nextFrameDue += period;
      if (nextFrameDue < ts) nextFrameDue = ts + period * 0.5;
    }
  }

  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.05);

  if (!isPaused) {
    simTime += dt;
    updatePhysics(dt);
    updateCamera(dt);
    updateDoFFocus(dt);
    const es = envCycle.update(dt, simTime, camera.position, renderDistance);
    applyEnvironmentFrame(es);
    road.animateBeacons(simTime);
    road.updateStopLight(state.roadS);
    truck.getHeadlightStates(headlightStates);
    truck.getTaillightStates(taillightStates);
    truck.getWheelContactStates(wheelContacts);
    spray.update(dt, simTime, {
      speed: state.speed,
      wheelContacts,
      taillightStates,
      headlightStates,
      wetFactor: es.wetFactor,
      snowFactor: es.snowFactor,
    });
    rain.update(simTime, camera.position, headlightStates, road.dhabaPosition, es.wetFactor);
    road.updateReflection(renderer, scene, camera, state.roadS, simTime, [
      rain.mesh,
      envCycle.snowMesh,
      envCycle.birdsGroup,
      cliffs.grassAllGroup,
    ]);
    updateStopTriggers();
  }

  if (post && !useRawFallback) {
    try {
      post.render(simTime, headlightStates, dofState, road.dhabaPosition);
    } catch (err) {
      console.error('Post-processing render failed, switching to direct render:', err);
      useRawFallback = true;
      showError('Direct render fallback: ' + (err && err.message ? err.message : String(err)));
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    }
  } else {
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  // Telemetry HUD
  if (SETTINGS.showHUD) {
    const kmh = Math.round(Math.abs(state.speed) * 3.6);
    const dir = state.speed < -0.2 ? ' R' : '';
    speedEl.textContent = `${kmh} km/h${dir}`;
    cameraModeEl.textContent = `${CAMERA_MODES[cameraModeIndex]} • ${(state.roadS / 1000).toFixed(2)} km`;

    const nextDhaba = getNextDhaba(state.roadS, trip.visitedDhabas);
    const dhabaGap = Math.max(0, nextDhaba.s - state.roadS);
    distanceEl.textContent = dhabaGap <= 15 ? 'Dhaba: Right here' : `Dhaba: ${formatDist(dhabaGap)}`;

    const nextStn = getNextStation(state.roadS);
    const stnGap = Math.max(0, nextStn.s - state.roadS);
    stationDistEl.textContent = stnGap <= 25
      ? `Stn #${nextStn.index}: Right here`
      : `Stn #${nextStn.index} (${nextStn.km} km): ${formatDist(stnGap)}`;

    cargoHudEl.textContent = `Cargo: ${trip.cargo.count} pkg • ₹${trip.cash.toLocaleString('en-IN')}`;
    if (weatherHudEl) weatherHudEl.textContent = envCycle.state.phaseLabel;
  }

  // Dynamic DPR auto-tuner keeps mobile gameplay locked close to 60 FPS
  if (!isPaused && rawDt > 0.001 && rawDt < 0.25) {
    emaDt = emaDt * 0.92 + rawDt * 0.08;
    dprCooldown -= rawDt;
    if (false && SETTINGS.dynamicResolution && dprCooldown <= 0) {
      const emaFps = 1.0 / emaDt;
      const lowThresh = targetFps * 0.86;
      const highThresh = targetFps * 0.97;
      if (emaFps < lowThresh && currentDpr > activeMinPixelRatio + 0.01) {
        applyResolution(Math.max(activeMinPixelRatio, +(currentDpr - 0.07).toFixed(2)));
        dprCooldown = 0.85;
      } else if (emaFps > highThresh && currentDpr < activePixelRatioCap - 0.01) {
        applyResolution(Math.min(activePixelRatioCap, +(currentDpr + 0.05).toFixed(2)));
        dprCooldown = 1.6;
      }
    }
  }

  if (SETTINGS.showFPS && !isPaused) {
    fpsFrames++;
    fpsAccum += rawDt;
    if (fpsAccum >= 0.4) {
      const fps = Math.round(fpsFrames / fpsAccum);
      fpsEl.textContent = `${fps} FPS`;
      fpsFrames = 0;
      fpsAccum = 0;
    }
  }
}

async function init() {
  let immediateEnv = null;
  try {
    immediateEnv = buildImmediateRainEnv(renderer, scene, SETTINGS);
    lights.applySun(immediateEnv.sunDirection, immediateEnv.sunColor);
    lights.update(truck.group.position);
  } catch (err) {
    console.warn('Immediate procedural env failed:', err);
  }

  applyEnvironmentFrame(envCycle.update(0, 0, camera.position, renderDistance));
  syncPauseLightsLabel();
  clock.start();
  animate();

  if (!SETTINGS.hdri) {
    hdriStatusEl.classList.add('hidden');
    return;
  }

  try {
    const env = await loadDuskHDRI(renderer, scene, SETTINGS, 15000);
    if (!env.usedFallback) {
      // Live Sun/Moon direction & color stay controlled by the 20-minute envCycle!
      if (immediateEnv && immediateEnv.envRT && immediateEnv.envRT !== env.envRT) {
        immediateEnv.envRT.dispose();
      }
      hdriStatusEl.classList.add('hidden');
    } else {
      hdriStatusEl.textContent = 'Using built-in rain sky';
      setTimeout(() => hdriStatusEl.classList.add('hidden'), 3000);
    }
  } catch {
    hdriStatusEl.textContent = 'Using built-in rain sky';
    setTimeout(() => hdriStatusEl.classList.add('hidden'), 3000);
  }
}

init();
