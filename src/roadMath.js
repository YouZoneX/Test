import * as THREE from 'three';

export const ROAD_HALF_WIDTH = 4.6;
export const CHUNK_LENGTH = 40.0;
export const STATION_INTERVAL = 5000;  // Exact 5 km between freight truck stations (5, 10, 15... km)
export const FIRST_DHABA_S = 320;      // First Pahad Dhaba 320 m ahead for quick tea break
export const DHABA_INTERVAL = 2500;    // Roadside chai dhabas halfway between 5 km stations

const UP_VEC = new THREE.Vector3(0, 1, 0);

// Smooth endless winding Himalayan highway along -Z (1 unit = 1 metre)
export function getRoadCenter(s, out = new THREE.Vector3()) {
  const x = Math.sin(s * 0.0058) * 30.0 + Math.sin(s * 0.0142 + 1.1) * 13.0;
  const y = Math.sin(s * 0.0038) * 9.0 + Math.cos(s * 0.0090 + 0.5) * 3.0;
  return out.set(x, y, -s);
}

export function getRoadDeriv(s, out = new THREE.Vector3()) {
  const dx =
    Math.cos(s * 0.0058) * 30.0 * 0.0058 +
    Math.cos(s * 0.0142 + 1.1) * 13.0 * 0.0142;
  const dy =
    Math.cos(s * 0.0038) * 9.0 * 0.0038 -
    Math.sin(s * 0.0090 + 0.5) * 3.0 * 0.0090;
  return out.set(dx, dy, -1.0);
}

const _derivScratch = new THREE.Vector3();
const _pScratch = new THREE.Vector3();

export function sampleRoad(s, target = null) {
  const res = target || {
    s: 0,
    point: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    normal: new THREE.Vector3(),
  };
  res.s = s;
  getRoadCenter(s, res.point);
  getRoadDeriv(s, res.tangent).normalize();
  res.right.crossVectors(res.tangent, UP_VEC).normalize();
  res.normal.crossVectors(res.right, res.tangent).normalize();
  return res;
}

// O(1) analytical 2-step projection onto endless centerline
export function projectToRoad(x, z, target = null) {
  let s = -z;
  for (let i = 0; i < 2; i++) {
    getRoadCenter(s, _pScratch);
    getRoadDeriv(s, _derivScratch);
    const dx = x - _pScratch.x;
    const dz = z - _pScratch.z;
    const lenSq = _derivScratch.x * _derivScratch.x + 1.0;
    s += (dx * _derivScratch.x + dz * _derivScratch.z) / lenSq;
  }
  const res = sampleRoad(s, target);
  res.lateral = (x - res.point.x) * res.right.x + (z - res.point.z) * res.right.z;
  return res;
}

export function getStationForRange(sStart, sEnd) {
  const idx = Math.ceil(sStart / STATION_INTERVAL);
  if (idx < 1) return null;
  const s = idx * STATION_INTERVAL;
  if (s >= sStart && s < sEnd) {
    return { type: 'station', index: idx, s, km: idx * 5 };
  }
  return null;
}

// Returns the 4 inline parking bays for a 5 km Truck Station (3 occupied by trucks, 1 EMPTY green bay!)
export function getStationBayLayout(stationInfo) {
  const sOffsets = [-16.5, -5.5, 5.5, 16.5];
  const emptyBayIndex = (stationInfo.index * 3 + 1) % 4;
  const bayLat = 8.6;
  const bayHalfW = 1.95; // 3.9 m wide
  const bayHalfL = 4.6;  // 9.2 m long
  return sOffsets.map((ds, i) => ({
    bayNumber: i + 1,
    sOffset: ds,
    s: stationInfo.s + ds,
    lateral: bayLat,
    halfW: bayHalfW,
    halfL: bayHalfL,
    empty: i === emptyBayIndex,
  }));
}

export function getDhabaForRange(sStart, sEnd) {
  if (FIRST_DHABA_S >= sStart && FIRST_DHABA_S < sEnd) {
    return { type: 'dhaba', index: 0, s: FIRST_DHABA_S, km: +(FIRST_DHABA_S / 1000).toFixed(2) };
  }
  const slot = Math.ceil(sStart / DHABA_INTERVAL);
  if (slot < 1) return null;
  const s = slot * DHABA_INTERVAL;
  if (s % STATION_INTERVAL === 0) return null;
  if (s >= sStart && s < sEnd) {
    return { type: 'dhaba', index: slot, s, km: +(s / 1000).toFixed(1) };
  }
  return null;
}

export function getNextStation(currentS) {
  const idx = Math.max(1, Math.floor((Math.max(0, currentS) - 38) / STATION_INTERVAL) + 1);
  return {
    type: 'station',
    index: idx,
    s: idx * STATION_INTERVAL,
    km: idx * 5,
  };
}

export function getNextDhaba(currentS, visitedDhabas = null) {
  if (currentS < FIRST_DHABA_S + 25 && (!visitedDhabas || !visitedDhabas.has(FIRST_DHABA_S))) {
    return { type: 'dhaba', index: 0, s: FIRST_DHABA_S, km: +(FIRST_DHABA_S / 1000).toFixed(2) };
  }
  let slot = Math.max(1, Math.floor((Math.max(0, currentS) - 25) / DHABA_INTERVAL) + 1);
  for (let guard = 0; guard < 10; guard++) {
    const s = slot * DHABA_INTERVAL;
    if (s % STATION_INTERVAL !== 0 && (!visitedDhabas || !visitedDhabas.has(s))) {
      return { type: 'dhaba', index: slot, s, km: +(s / 1000).toFixed(1) };
    }
    slot++;
  }
  const fallbackS = slot * DHABA_INTERVAL;
  return { type: 'dhaba', index: slot, s: fallbackS, km: +(fallbackS / 1000).toFixed(1) };
}

function smoothBump(s, center, halfFlat, rampLen) {
  const dist = Math.abs(s - center);
  if (dist <= halfFlat) return 1.0;
  if (dist >= halfFlat + rampLen) return 0.0;
  const t = 1.0 - (dist - halfFlat) / rampLen;
  return t * t * (3.0 - 2.0 * t);
}

// Smoothly widens valley-side apron at every Dhaba (+9.5 m) & 4-bay Truck Station (+14.8 m)
export function getApronExtraRight(s) {
  let extra = 0.0;

  const b0 = smoothBump(s, FIRST_DHABA_S, 14.0, 14.0);
  if (b0 > 0) extra = Math.max(extra, 9.5 * b0);

  const dSlot = Math.round(s / DHABA_INTERVAL);
  if (dSlot >= 1 && (dSlot * DHABA_INTERVAL) % STATION_INTERVAL !== 0) {
    const bd = smoothBump(s, dSlot * DHABA_INTERVAL, 14.0, 14.0);
    if (bd > 0) extra = Math.max(extra, 9.5 * bd);
  }

  const stIdx = Math.round(s / STATION_INTERVAL);
  if (stIdx >= 1) {
    const bs = smoothBump(s, stIdx * STATION_INTERVAL, 29.0, 16.0);
    if (bs > 0) extra = Math.max(extra, 14.8 * bs);
  }

  return extra;
}

export function getMaxDriveLateral(s) {
  const extra = getApronExtraRight(s);
  const stIdx = Math.round(s / STATION_INTERVAL);
  const nearStation = stIdx >= 1 && Math.abs(s - stIdx * STATION_INTERVAL) < 38.0;
  // Let players steer freely into the empty parking bay at lat=+8.6 m!
  const allowedExtra = nearStation ? Math.min(extra, 7.6) : Math.min(extra, 2.35);
  return ROAD_HALF_WIDTH + allowedExtra - 1.55;
}
