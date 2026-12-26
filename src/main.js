import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  FINISH_THEMES,
  TAU,
  computeGenevaParams,
  evaluateKinematics,
  normDeg,
} from './genevaMath.js';
import { buildGenevaAssembly } from './geometry.js';
import { createFloorTexture } from './textures.js';
import { MechanicalAudio } from './audio.js';

// -----------------------------------------------------------------------------
// STATE
// -----------------------------------------------------------------------------
const state = {
  N: 4,
  themeId: 'brass',
  theta: 0, // unwrapped driver angle (radians)
  playing: true,
  speed: 0.8,
  reverse: false,
  oneRevTarget: null,
  explodedTarget: 0,
  explodedCurrent: 0,
  showPath: true,
  showVectors: true,
  xray: false,
  autoOrbit: false,
  wasEngaged: false,
  lastStepTickBucket: -1,
};

const audio = new MechanicalAudio();

// -----------------------------------------------------------------------------
// THREE.JS RENDERER, SCENE, ENVIRONMENT & LIGHTING
// -----------------------------------------------------------------------------
const container = document.getElementById('canvas-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();

// Procedural museum studio HDRI environment (100% offline — zero external fetch!)
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.035);
scene.environment = envRT.texture;
scene.environmentIntensity = 0.72;

// Backdrop gradient sphere so camera orbits smoothly through rich museum studio lighting
const bgMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    uTop: { value: new THREE.Color('#191d24') },
    uBottom: { value: new THREE.Color('#0b0d11') },
  },
  vertexShader: `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 uTop;
    uniform vec3 uBottom;
    varying vec3 vWorldPos;
    void main() {
      float h = normalize(vWorldPos).y * 0.5 + 0.5;
      gl_FragColor = vec4(mix(uBottom, uTop, smoothstep(0.15, 0.85, h)), 1.0);
    }
  `,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(60, 24, 16), bgMat));

// Studio floor sitting flush under the four brass leveling feet (y = -1.00)
const floorTex = createFloorTexture();
const floorMat = new THREE.MeshStandardMaterial({
  map: floorTex,
  roughness: 0.76,
  metalness: 0.14,
});
const floor = new THREE.Mesh(new THREE.CircleGeometry(28, 64), floorMat);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -1.0;
floor.receiveShadow = true;
scene.add(floor);

// Soft radial shadow fog ring fading into background
scene.fog = new THREE.FogExp2(0x0c0e13, 0.028);

// Three-point museum exhibition studio lighting
const hemiLight = new THREE.HemisphereLight(0xdce8ff, 0x1c1e26, 0.55);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff3e0, 2.35);
keyLight.position.set(5.5, 9.2, 6.2);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 2;
keyLight.shadow.camera.far = 26;
keyLight.shadow.camera.left = -6.5;
keyLight.shadow.camera.right = 6.5;
keyLight.shadow.camera.top = 5.5;
keyLight.shadow.camera.bottom = -5.5;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.025;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x8cc8ff, 1.15);
rimLight.position.set(-7.5, 5.0, -5.5);
scene.add(rimLight);

const fillLight = new THREE.PointLight(0xaab6c8, 12, 24, 1.6);
fillLight.position.set(-4.2, 3.2, 5.8);
scene.add(fillLight);

// -----------------------------------------------------------------------------
// CAMERA & ORBIT CONTROLS
// -----------------------------------------------------------------------------
const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 120);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.minDistance = 2.6;
controls.maxDistance = 18;
controls.maxPolarAngle = Math.PI * 0.495;

const CAM_PRESETS = {
  hero: { pos: new THREE.Vector3(0.45, 7.65, 13.8), target: new THREE.Vector3(0.55, -0.35, 0.2) },
  top: { pos: new THREE.Vector3(0.65, 14.2, 0.01), target: new THREE.Vector3(0.65, 0.1, 0) },
  macro: { pos: new THREE.Vector3(0.4, 2.75, 4.45), target: new THREE.Vector3(0.35, 0.68, 0.05) },
  side: { pos: new THREE.Vector3(0.3, 1.85, 13.2), target: new THREE.Vector3(0.3, -0.15, 0) },
};

let camTransition = null;
function goToCamera(presetKey, immediate = false) {
  const preset = CAM_PRESETS[presetKey];
  if (!preset) return;
  document.querySelectorAll('#camButtons button').forEach((b) => {
    b.classList.toggle('active', b.dataset.cam === presetKey);
  });
  if (immediate) {
    camera.position.copy(preset.pos);
    controls.target.copy(preset.target);
    controls.update();
    camTransition = null;
  } else {
    camTransition = {
      startPos: camera.position.clone(),
      startTarget: controls.target.clone(),
      endPos: preset.pos.clone(),
      endTarget: preset.target.clone(),
      t: 0,
    };
  }
}
goToCamera('hero', true);

// Cancel camera transition if user manually interacts
controls.addEventListener('start', () => {
  camTransition = null;
});

// -----------------------------------------------------------------------------
// BUILD / REBUILD ASSEMBLY
// -----------------------------------------------------------------------------
let params = computeGenevaParams(state.N);
let assembly = null;

function applyThemeLighting(theme) {
  bgMat.uniforms.uTop.value.set(theme.bgTop);
  bgMat.uniforms.uBottom.value.set(theme.bgBottom);
  scene.fog.color.set(theme.bgBottom);
  keyLight.color.setHex(theme.studioKey);
  rimLight.color.setHex(theme.studioRim);
  fillLight.color.setHex(theme.studioFill);
  renderer.toneMappingExposure = theme.exposure;
}

function rebuildAssembly() {
  if (assembly) {
    scene.remove(assembly.root);
    assembly.dispose();
  }
  params = computeGenevaParams(state.N);
  const theme = FINISH_THEMES[state.themeId];
  applyThemeLighting(theme);
  assembly = buildGenevaAssembly(params, theme);
  assembly.setXray(state.xray);
  scene.add(assembly.root);

  // Sync static UI readouts
  document.getElementById('slotBadge').textContent = `${state.N}-SLOT`;
  document.getElementById('valDwell').innerHTML = `${params.dwellPct.toFixed(1).replace(/\.0$/, '')}<span class="unit">%</span>`;
  document.getElementById('peakOmegaStat').textContent = `Peak ω₂/ω₁ = ${params.peakOmegaRatio.toFixed(2)}×`;
  document.getElementById('engageWindowStat').textContent = `Engage: ${((params.entry * 180) / Math.PI).toFixed(0)}°–${((params.exit * 180) / Math.PI).toFixed(0)}° (${params.engageDeg.toFixed(0)}°)`;
  document.getElementById('modN').textContent = state.N;
  document.getElementById('modIdx').textContent = `${params.indexDeg.toFixed(state.N === 8 ? 1 : 0)}°`;
  document.getElementById('modRatio').textContent = params.n.toFixed(3);
  document.getElementById('modEng').textContent = `${params.engageDeg.toFixed(0)}°`;
  document.getElementById('modDwell').textContent = `${params.dwellPct.toFixed(1).replace(/\.0$/, '')}%`;

  const k = evaluateKinematics(state.theta, params);
  state.wasEngaged = k.engaged;
  assembly.updatePose(state.theta, k, state.explodedCurrent, state.showPath, state.showVectors, state.reverse);
  drawKinematicsGraph(k);
}

// -----------------------------------------------------------------------------
// DIRECT 3D CRANK DRAGGING (Raycasting pointer onto horizontal crank plane)
// -----------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.0);
const planeHit = new THREE.Vector3();
let draggingCrank = false;
let prevDragAngle = 0;

function updatePointerNDC(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !assembly) return;
  updatePointerNDC(e);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(assembly.hitTargets, false);
  if (hits.length > 0) {
    draggingCrank = true;
    controls.enabled = false;
    state.playing = false;
    state.oneRevTarget = null;
    updatePlayButton();
    container.classList.add('dragging-crank');
    dragPlane.constant = -(assembly.crankPlaneY + state.explodedCurrent * 1.55);
    if (raycaster.ray.intersectPlane(dragPlane, planeHit)) {
      prevDragAngle = Math.atan2(-planeHit.z, planeHit.x - assembly.driverOffsetX);
    }
    e.stopPropagation();
  }
});

window.addEventListener('pointermove', (e) => {
  if (!assembly) return;
  updatePointerNDC(e);
  raycaster.setFromCamera(pointerNDC, camera);

  if (draggingCrank) {
    if (raycaster.ray.intersectPlane(dragPlane, planeHit)) {
      const a = Math.atan2(-planeHit.z, planeHit.x - assembly.driverOffsetX);
      let delta = a - prevDragAngle;
      while (delta > Math.PI) delta -= TAU;
      while (delta < -Math.PI) delta += TAU;
      prevDragAngle = a;
      state.theta += delta;
      // Subtle tick sound every 15° of manual hand-cranking
      const bucket = Math.floor(normDeg((state.theta * 180) / Math.PI) / 15);
      if (bucket !== state.lastStepTickBucket) {
        state.lastStepTickBucket = bucket;
        audio.playStepTick();
      }
    }
  } else {
    const hits = raycaster.intersectObjects(assembly.hitTargets, false);
    container.classList.toggle('hover-crank', hits.length > 0);
  }
});

window.addEventListener('pointerup', () => {
  if (draggingCrank) {
    draggingCrank = false;
    controls.enabled = true;
    container.classList.remove('dragging-crank');
  }
});

// -----------------------------------------------------------------------------
// LIVE KINEMATICS OSCILLOSCOPE GRAPH (ω₂/ω₁ & α₂/ω₁²)
// -----------------------------------------------------------------------------
const chartCanvas = document.getElementById('kinematicsChart');
const chartCtx = chartCanvas.getContext('2d');

function drawKinematicsGraph(k) {
  const w = chartCanvas.width;
  const h = chartCanvas.height;
  const padL = 28;
  const padR = 12;
  const padT = 16;
  const padB = 22;
  const gw = w - padL - padR;
  const gh = h - padT - padB;
  const midY = padT + gh * 0.56;

  chartCtx.clearRect(0, 0, w, h);

  // Shaded engagement window band
  const eStartX = padL + (params.entry / TAU) * gw;
  const eEndX = padL + (params.exit / TAU) * gw;
  chartCtx.fillStyle = 'rgba(84, 221, 255, 0.09)';
  chartCtx.fillRect(eStartX, padT, eEndX - eStartX, gh);

  // Grid & zero axis
  chartCtx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  chartCtx.lineWidth = 1;
  chartCtx.beginPath();
  chartCtx.moveTo(padL, midY);
  chartCtx.lineTo(w - padR, midY);
  chartCtx.moveTo(eStartX, padT);
  chartCtx.lineTo(eStartX, h - padB);
  chartCtx.moveTo(eEndX, padT);
  chartCtx.lineTo(eEndX, h - padB);
  chartCtx.stroke();

  const samples = 240;
  const omegaScale = (gh * 0.48) / Math.max(1, params.peakOmegaRatio);
  const alphaScale = (gh * 0.42) / Math.max(1, params.peakAlphaRatio);

  // α₂/ω₁² curve (amber)
  chartCtx.strokeStyle = '#f5b942';
  chartCtx.lineWidth = 1.8;
  chartCtx.beginPath();
  for (let i = 0; i <= samples; i++) {
    const th = (TAU * i) / samples;
    const sk = evaluateKinematics(th, params);
    const x = padL + (i / samples) * gw;
    const y = midY - sk.alphaRatio * alphaScale;
    if (i === 0) chartCtx.moveTo(x, y);
    else chartCtx.lineTo(x, y);
  }
  chartCtx.stroke();

  // ω₂/ω₁ curve (cyan)
  chartCtx.strokeStyle = '#54ddff';
  chartCtx.lineWidth = 2.4;
  chartCtx.beginPath();
  for (let i = 0; i <= samples; i++) {
    const th = (TAU * i) / samples;
    const sk = evaluateKinematics(th, params);
    const x = padL + (i / samples) * gw;
    const y = midY - sk.omegaRatio * omegaScale;
    if (i === 0) chartCtx.moveTo(x, y);
    else chartCtx.lineTo(x, y);
  }
  chartCtx.stroke();

  // Live cursor line & glowing dots
  const curX = padL + (k.phase / TAU) * gw;
  chartCtx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  chartCtx.setLineDash([3, 3]);
  chartCtx.beginPath();
  chartCtx.moveTo(curX, padT);
  chartCtx.lineTo(curX, h - padB);
  chartCtx.stroke();
  chartCtx.setLineDash([]);

  const wy = midY - k.omegaRatio * omegaScale;
  chartCtx.fillStyle = '#54ddff';
  chartCtx.beginPath();
  chartCtx.arc(curX, wy, 4.5, 0, TAU);
  chartCtx.fill();

  const ay = midY - k.alphaRatio * alphaScale;
  chartCtx.fillStyle = '#f5b942';
  chartCtx.beginPath();
  chartCtx.arc(curX, ay, 3.5, 0, TAU);
  chartCtx.fill();

  // Axis labels
  chartCtx.fillStyle = 'rgba(180, 192, 210, 0.72)';
  chartCtx.font = '600 10px ui-monospace, monospace';
  chartCtx.textAlign = 'center';
  chartCtx.fillText('0°', padL, h - 6);
  chartCtx.fillText('180°', padL + gw * 0.5, h - 6);
  chartCtx.fillText('360°', w - padR - 8, h - 6);
  chartCtx.textAlign = 'right';
  chartCtx.fillText('0', padL - 6, midY + 3);
}

// -----------------------------------------------------------------------------
// UI BINDINGS & CONTROLS
// -----------------------------------------------------------------------------
const playBtn = document.getElementById('playBtn');
const angleSlider = document.getElementById('angleSlider');
const angleSliderVal = document.getElementById('angleSliderVal');
const explodeSlider = document.getElementById('explodeSlider');
const explodeSliderVal = document.getElementById('explodeSliderVal');
const speedSlider = document.getElementById('speedSlider');
const speedLabel = document.getElementById('speedLabel');
const phasePill = document.getElementById('phasePill');
const phaseLabel = document.getElementById('phaseLabel');

function updatePlayButton() {
  playBtn.textContent = state.playing ? '❚❚ Pause' : '▶ Play';
}

playBtn.addEventListener('click', () => {
  state.playing = !state.playing;
  state.oneRevTarget = null;
  updatePlayButton();
});

document.getElementById('oneRevBtn').addEventListener('click', () => {
  const dir = state.reverse ? -1 : 1;
  state.oneRevTarget = state.theta + dir * TAU;
  state.playing = true;
  updatePlayButton();
});

document.getElementById('stepPhaseBtn').addEventListener('click', () => {
  const k = evaluateKinematics(state.theta, params);
  const cycleStart = k.cycle * TAU;
  if (k.phase < params.entry - 0.01) {
    state.theta = cycleStart + params.entry;
  } else if (k.phase < params.exit - 0.01) {
    state.theta = cycleStart + params.exit;
  } else {
    state.theta = cycleStart + TAU;
  }
  state.playing = false;
  state.oneRevTarget = null;
  updatePlayButton();
  audio.playStepTick();
});

document.getElementById('resetBtn').addEventListener('click', () => {
  state.theta = 0;
  state.oneRevTarget = null;
  state.playing = false;
  updatePlayButton();
});

speedSlider.addEventListener('input', () => {
  state.speed = parseFloat(speedSlider.value);
  speedLabel.textContent = `${state.speed.toFixed(1)}×`;
});

angleSlider.addEventListener('input', () => {
  const deg = parseFloat(angleSlider.value);
  const k = evaluateKinematics(state.theta, params);
  state.theta = k.cycle * TAU + (deg * Math.PI) / 180;
  state.playing = false;
  state.oneRevTarget = null;
  updatePlayButton();
});

explodeSlider.addEventListener('input', () => {
  const val = parseFloat(explodeSlider.value);
  state.explodedTarget = val / 100;
  explodeSliderVal.textContent = `${Math.round(val)}%`;
});

document.querySelectorAll('#slotButtons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const n = parseInt(btn.dataset.n, 10);
    if (n === state.N) return;
    state.N = n;
    state.theta = 0;
    state.oneRevTarget = null;
    document.querySelectorAll('#slotButtons button').forEach((b) => b.classList.toggle('active', b === btn));
    rebuildAssembly();
  });
});

document.querySelectorAll('#themeButtons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.theme;
    if (id === state.themeId) return;
    state.themeId = id;
    document.querySelectorAll('#themeButtons button').forEach((b) => b.classList.toggle('active', b === btn));
    rebuildAssembly();
  });
});

document.querySelectorAll('#camButtons button').forEach((btn) => {
  btn.addEventListener('click', () => goToCamera(btn.dataset.cam));
});

document.getElementById('chkPath').addEventListener('change', (e) => { state.showPath = e.target.checked; });
document.getElementById('chkVectors').addEventListener('change', (e) => { state.showVectors = e.target.checked; });
document.getElementById('chkXray').addEventListener('change', (e) => {
  state.xray = e.target.checked;
  if (assembly) assembly.setXray(state.xray);
});
document.getElementById('chkOrbit').addEventListener('change', (e) => {
  state.autoOrbit = e.target.checked;
  controls.autoRotate = state.autoOrbit;
  controls.autoRotateSpeed = 0.7;
});
document.getElementById('chkReverse').addEventListener('change', (e) => { state.reverse = e.target.checked; });
document.getElementById('chkSound').addEventListener('change', (e) => { audio.toggle(e.target.checked); });

// Collapsible panels
const graphCard = document.getElementById('graphCard');
const inspectorPanel = document.getElementById('inspectorPanel');
const toggleGraphsBtn = document.getElementById('toggleGraphsBtn');
const togglePanelBtn = document.getElementById('togglePanelBtn');

toggleGraphsBtn.addEventListener('click', () => {
  graphCard.classList.toggle('collapsed');
  toggleGraphsBtn.classList.toggle('active', !graphCard.classList.contains('collapsed'));
});
togglePanelBtn.addEventListener('click', () => {
  inspectorPanel.classList.toggle('collapsed');
  togglePanelBtn.classList.toggle('active', !inspectorPanel.classList.contains('collapsed'));
});

// Info modal
const infoModal = document.getElementById('infoModal');
document.getElementById('infoBtn').addEventListener('click', () => infoModal.classList.remove('hidden'));
document.getElementById('closeInfoBtn').addEventListener('click', () => infoModal.classList.add('hidden'));
infoModal.addEventListener('click', (e) => {
  if (e.target === infoModal) infoModal.classList.add('hidden');
});

// Fullscreen exhibition kiosk toggle
document.getElementById('fullscreenBtn').addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

// If viewport is narrow, start inspector collapsed so the 3D hero is 100% unobstructed
if (window.innerWidth < 1180) {
  inspectorPanel.classList.add('collapsed');
  togglePanelBtn.classList.remove('active');
  // Also center Hero camera cleanly when inspector starts collapsed
  CAM_PRESETS.hero.pos.set(0.0, 7.35, 13.4);
  CAM_PRESETS.hero.target.set(0.0, -0.35, 0.15);
  goToCamera('hero', true);
}

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    state.playing = !state.playing;
    state.oneRevTarget = null;
    updatePlayButton();
  } else if (e.key === 'r' || e.key === 'R') {
    state.theta = 0;
    state.oneRevTarget = null;
    goToCamera('hero');
  } else if (e.key === 'e' || e.key === 'E') {
    state.explodedTarget = state.explodedTarget > 0.2 ? 0 : 1;
    explodeSlider.value = Math.round(state.explodedTarget * 100);
    explodeSliderVal.textContent = `${explodeSlider.value}%`;
  } else if (e.key === 'g' || e.key === 'G') {
    toggleGraphsBtn.click();
  } else if (e.key === 'c' || e.key === 'C') {
    togglePanelBtn.click();
  } else if (e.key === 'f' || e.key === 'F') {
    document.getElementById('fullscreenBtn').click();
  } else if (e.key === '1') goToCamera('hero');
  else if (e.key === '2') goToCamera('top');
  else if (e.key === '3') goToCamera('macro');
  else if (e.key === '4') goToCamera('side');
  else if (e.key === 'Escape') infoModal.classList.add('hidden');
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// -----------------------------------------------------------------------------
// INITIALIZE & MAIN ANIMATION LOOP
// -----------------------------------------------------------------------------
rebuildAssembly();

let lastTime = performance.now();
const valTheta = document.getElementById('valTheta');
const valPhi = document.getElementById('valPhi');
const valOmega = document.getElementById('valOmega');
const phaseProgressBar = document.getElementById('phaseProgressBar');

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) * 0.001);
  lastTime = now;

  // Advance driver shaft
  if (state.playing) {
    const dir = state.reverse ? -1 : 1;
    const baseOmega = 1.25; // rad/s at 1.0x speed (~5s per revolution)
    state.theta += dir * baseOmega * state.speed * dt;
    if (state.oneRevTarget !== null) {
      if ((dir > 0 && state.theta >= state.oneRevTarget) || (dir < 0 && state.theta <= state.oneRevTarget)) {
        state.theta = state.oneRevTarget;
        state.oneRevTarget = null;
        state.playing = false;
        updatePlayButton();
      }
    }
  }

  // Smooth exploded view transition
  state.explodedCurrent += (state.explodedTarget - state.explodedCurrent) * Math.min(1, dt * 8);

  // Smooth camera preset easing
  if (camTransition) {
    camTransition.t = Math.min(1, camTransition.t + dt * 2.1);
    const e = 1 - Math.pow(1 - camTransition.t, 3);
    camera.position.lerpVectors(camTransition.startPos, camTransition.endPos, e);
    controls.target.lerpVectors(camTransition.startTarget, camTransition.endTarget, e);
    if (camTransition.t >= 1) camTransition = null;
  }

  controls.update();

  // Evaluate exact Geneva kinematics
  const k = evaluateKinematics(state.theta, params);

  // Trigger subtle audio click on phase transitions
  if (k.engaged !== state.wasEngaged) {
    if (k.engaged) audio.playEngage();
    else audio.playLock();
    state.wasEngaged = k.engaged;
  }

  // Update 3D mechanism pose
  if (assembly) {
    assembly.updatePose(state.theta, k, state.explodedCurrent, state.showPath, state.showVectors, state.reverse);
  }

  // Update telemetry HUD
  const inputDeg = normDeg(k.inputDeg);
  const outDeg = normDeg(k.outputAdvanceDeg);
  valTheta.innerHTML = `${inputDeg.toFixed(1)}<span class="unit">°</span>`;
  valPhi.innerHTML = `${outDeg.toFixed(1)}<span class="unit">°</span>`;
  valOmega.innerHTML = `${(k.omegaRatio * (state.reverse ? -1 : 1)).toFixed(2)}<span class="unit">×</span>`;
  angleSlider.value = inputDeg;
  angleSliderVal.textContent = `${Math.round(inputDeg)}°`;
  phaseProgressBar.style.width = `${(k.progress * 100).toFixed(1)}%`;

  if (k.engaged) {
    phasePill.classList.add('engaged');
    phaseLabel.textContent = `INDEXING · SLOT ${k.activeSlot + 1}`;
  } else {
    phasePill.classList.remove('engaged');
    phaseLabel.textContent = 'DWELL · LOCKED';
  }

  if (!graphCard.classList.contains('collapsed')) {
    drawKinematicsGraph(k);
  }

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
