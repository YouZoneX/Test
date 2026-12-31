import * as THREE from 'three';
import { SETTINGS, GRAPHICS_MODES, FPS_MODES, RENDER_DISTANCES } from './settings.js';
import { createEnvironment } from './environment.js';
import { loadDuskHDRI, applySkyFog, buildImmediateRainEnv } from './sky.js';
import { createLights } from './lights.js';
import { createGlobalIllumination } from './globalIllumination.js';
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
const gi = createGlobalIllumination(renderer, scene, SETTINGS);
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
  road.setReflectorDensity(g.reflectorsPerChunk, currentRoadS);
  cliffs.setCliffNormalScale(g.cliffNormalScale);
  cliffs.setVegetationDensity(g.treesPerChunk, g.grassPerChunk, currentRoadS, g.bouldersPerChunk);
  rain.setActiveCount(g.rainActiveCount);
  envCycle.setSnowCount(g.snowActiveCount);
  envCycle.setCloudSteps(g.volumetricClouds === false ? 0 : g.cloudSteps);
  gi.setQuality(g.giEnabled, g.giUpdateInterval);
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
    userOverrodeLights = fal
