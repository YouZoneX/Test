// Decoupled Graphics (Low | Medium | High), Target FPS (60 | 90 | 120),
// and Render Distance (250 m | 500 m | 1000 m, default 500 m).
// Changing FPS NEVER lowers Graphics quality!

const SAVED_GRAPHICS = (() => {
  try {
    const v = window.localStorage.getItem('ht_graphics_mode');
    return (v === 'low' || v === 'medium' || v === 'high') ? v : 'medium';
  } catch {
    return 'medium';
  }
})();

const SAVED_TARGET_FPS = (() => {
  try {
    const v = Number(window.localStorage.getItem('ht_target_fps'));
    return (v === 60 || v === 90 || v === 120) ? v : 60;
  } catch {
    return 60;
  }
})();

const SAVED_RENDER_DIST = (() => {
  try {
    const v = Number(window.localStorage.getItem('ht_render_dist'));
    return (v === 250 || v === 500 || v === 1000) ? v : 500;
  } catch {
    return 500;
  }
})();

// Independent Graphics presets (controlled strictly by Low | Medium | High buttons)
export const GRAPHICS_MODES = {
  low: {
    label: 'Low',
    pixelRatioCap: 0.78,
    antialias: false,
    shadows: false,
    shadowMapSize: 512,
    reflectionScale: 0.28,
    planarReflections: true,
    rainActiveCount: 800,
    snowActiveCount: 650,
    sprayIntensity: 0.70,
    treesPerChunk: 8,
    grassPerChunk: 10,
    bouldersPerChunk: 6,
    reflectorsPerChunk: 12,
    roadNormalScale: 0.28,
    cliffNormalScale: 0.75,
    pbrMapSize: 128,
    volumetricClouds: true,
    cloudSteps: 8,
    giEnabled: true,
    giUpdateInterval: 8.0,
  },
  medium: {
    label: 'Medium',
    pixelRatioCap: 1.0,
    antialias: false,
    shadows: true,
    shadowMapSize: 1024,
    reflectionScale: 0.44,
    planarReflections: true,
    rainActiveCount: 1450,
    snowActiveCount: 1100,
    sprayIntensity: 0.95,
    treesPerChunk: 13,
    grassPerChunk: 20,
    bouldersPerChunk: 10,
    reflectorsPerChunk: 12,
    roadNormalScale: 0.46,
    cliffNormalScale: 1.15,
    pbrMapSize: 256,
    volumetricClouds: true,
    cloudSteps: 14,
    giEnabled: true,
    giUpdateInterval: 4.0,
  },
  high: {
    label: 'High',
    pixelRatioCap: 1.5,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    reflectionScale: 0.62,
    planarReflections: true,
    rainActiveCount: 2400,
    snowActiveCount: 1650,
    sprayIntensity: 1.10,
    treesPerChunk: 18,
    grassPerChunk: 32,
    bouldersPerChunk: 16,
    reflectorsPerChunk: 24,
    roadNormalScale: 0.62,
    cliffNormalScale: 1.45,
    pbrMapSize: 512,
    volumetricClouds: true,
    cloudSteps: 24,
    giEnabled: true,
    giUpdateInterval: 2.0,
  },
};

// Target FPS ONLY controls frame pacing (never degrades Graphics!)
export const FPS_MODES = {
  60:  { label: '60 FPS',  capFps: 60  },
  90:  { label: '90 FPS',  capFps: 90  },
  120: { label: '120 FPS', capFps: 120 },
};

// Render distance options (default 500 m)
export const RENDER_DISTANCES = [250, 500, 1000];

const GFX = GRAPHICS_MODES[SAVED_GRAPHICS];

export const SETTINGS = {
  graphicsMode: SAVED_GRAPHICS,
  graphicsLabel: GFX.label,
  targetFps: SAVED_TARGET_FPS,
  renderDistance: SAVED_RENDER_DIST,

  // Renderer & ACES Tone Mapping
  antialias: GFX.antialias,
  pixelRatioCap: GFX.pixelRatioCap,
  dynamicResolution: false, // Disabled so selected Graphics quality never drops automatically!
  minPixelRatio: GFX.pixelRatioCap,
  toneMapping: true,
  toneMappingExposure: 1.06,

  // HDRI fallback used when Global Illumination is disabled
  hdri: true,
  hdriPath: './public/overcast_rain.hdr',
  hdriAsBackground: false,
  envMap: true,
  envMapIntensity: 0.72,

  // PBR Material Maps
  pbrMapSize: GFX.pbrMapSize,

  // Volumetric Clouds (raymarched 3D sky dome)
  volumetricClouds: GFX.volumetricClouds,
  cloudSteps: GFX.cloudSteps,

  // Real-Time Multi-Bounce Global Illumination & Live PMREM
  giEnabled: GFX.giEnabled,
  giUpdateInterval: GFX.giUpdateInterval,

  // Lighting & Shadows
  shadows: GFX.shadows,
  shadowMapSize: GFX.shadowMapSize,
  shadowFollowRange: 34,
  sunIntensity: 1.15,
  fillLight: true,
  dhabaLights: true,
  glowSprites: true,

  // 20-minute Real Day & Weather Cycle (1200 seconds)
  dayCycleSeconds: 1200,
  startCycleTime: 50, // Starts in warm golden Sunrise/Dawn (clear dry road!)

  // Precipitation Pools (live active count driven by Graphics mode + Weather phase)
  rain: true,
  rainCount: 2400, // max allocated pool
  rainFallSpeed: 28.0,
  rainWindX: -7.5,
  rainWindZ: 3.5,
  rainBoxWidth: 42.0,
  rainBoxHeight: 24.0,
  rainHeadlightGlow: 1.35,
  rainHeadlightRange: 46.0,

  snowCount: 1650, // max allocated snowfall pool

  // Wheel Spray (active on wet Rain road or snowy Snowfall road; zero on dry road!)
  wheelSpray: true,
  sprayCount: 1000,
  sprayIntensity: GFX.sprayIntensity,
  sprayGravity: 9.8,
  sprayMistRatio: 0.16,
  sprayMinLife: 0.42,
  sprayMaxLife: 0.80,
  sprayTaillightTint: 0.50,

  // Wet Road Surface & Smooth Puddle Blending
  wetSurfaces: true,
  roadRoughnessMap: true,
  roadNormalMap: true,
  roadNormalScale: GFX.roadNormalScale,

  // Planar Road Reflections (active during Rain phase only; zero on dry/snow road!)
  planarReflections: GFX.planarReflections,
  reflectionResolutionScale: GFX.reflectionScale,
  reflectionStrength: 0.95,
  reflectionRippleStrength: 0.80,
  reflectionClipBias: 0.003,

  // Truck Clearcoat, Grounded Contact Shadow & Headlights
  truckClearcoat: true,
  truckEnvIntensity: 1.25,
  truckPanelRipple: true,
  truckRoadBounce: true,
  contactShadowBlob: true,
  headlights: true,
  headlightIntensity: 185,
  headlightDistance: 92,
  headlightBeams: true,

  // Cliffs & Layered Pine Trees
  cliffHighRes: false,
  cliffDisplacement: true,
  cliffDisplacementScale: 0.88,
  cliffNormalMap: true,
  cliffNormalScale: GFX.cliffNormalScale,
  cliffCastShadow: false,
  cliffReceiveShadow: true,

  // Atmosphere (colors driven live by 20-minute cycle)
  fog: true,
  fogColor: 0x7c8a99,
  fogDensity: 0.0020,

  // Endless Streaming Highway Corridor (chunksAhead computed dynamically from renderDistance!)
  chunksBehind: 2,
  barriers: true,
  snowPeaks: true,
  trees: true,
  treesPerChunk: GFX.treesPerChunk,
  grass: true,
  grassPerChunk: GFX.grassPerChunk,
  bouldersPerChunk: GFX.bouldersPerChunk,
  reflectorsPerChunk: GFX.reflectorsPerChunk,

  // Keep lightweight native ACES path fast across Low/Medium/High
  postProcessing: false,
  cssGradeOverlay: true,

  // Camera, Mobile Touch Controls & HUD
  cameraSmoothness: 7.5,
  cameraDragSensitivity: 0.0055,
  mobileControls: true,
  showFPS: true,
  showHUD: true,
};
