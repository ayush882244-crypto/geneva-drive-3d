export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const SUPPORTED_SLOTS = [3, 4, 5, 6, 8];

/**
 * Exact parametric geometry for an external N-slot Geneva drive.
 * All dimensions are in scene units (approx. decimeters on an exhibition model).
 * Wheel center sits at (0, 0), driver center sits at (+d, 0) in 2D math plane.
 */
export function computeGenevaParams(N = 4, d = 2.6) {
  const gamma = Math.PI / N;
  const n = 1 / Math.sin(gamma); // d / r
  const r = d * Math.sin(gamma); // crank radius (driver axis to pin center)
  const rw0 = d * Math.cos(gamma); // wheel axis to pin center at entry/exit

  const pinR = N === 3 ? 0.125 : N >= 8 ? 0.115 : 0.145;
  const slotClear = 0.016;
  const slotHalf = pinR + slotClear;

  // Outer wheel radius meets the entry point plus slot mouth thickness
  const wheelR = Math.sqrt(rw0 * rw0 + (slotHalf + 0.012) ** 2);

  // Inner slot root center (slightly past minimum pin distance for clearance)
  const slotInnerR = Math.max(0.30, d - r - pinR * 0.06);

  // Locking disc radius sized for a deep, unmistakable scalloped concave pocket
  // while leaving generous clearance before the pin and hub.
  const minLock = Math.max(0.44, d - wheelR + 0.24);
  const targetBite = 0.34;
  const lockR = Math.min(r - pinR - 0.22, Math.max(minLock, d - wheelR + targetBite));
  const lockArcClear = 0.024;
  const arcR = lockR + lockArcClear;

  // Engagement window in driver angle theta (0 = pin pointing +X away from wheel,
  // PI = pin pointing -X directly toward wheel center).
  const entry = Math.PI / 2 + gamma;
  const exit = 1.5 * Math.PI - gamma;

  // Exact numerical sweep to find the minimum cutout half-angle needed on the
  // locking crescent disc so it never intersects the scalloped wheel lobes.
  const sAng = Math.asin(slotHalf / wheelR);
  let maxCut = 0;
  for (let i = 0; i <= 180; i++) {
    const th = entry + (exit - entry) * (i / 180);
    const phi = Math.atan2(r * Math.sin(th), d + r * Math.cos(th));
    const ct = Math.cos(-th);
    const st = Math.sin(-th);
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    for (let k = 0; k < N; k++) {
      const lobeCenter = k * 2 * gamma + gamma;
      const uStart = lobeCenter - (gamma - sAng);
      const uEnd = lobeCenter + (gamma - sAng);
      for (let j = 0; j <= 44; j++) {
        const u = uStart + (uEnd - uStart) * (j / 44);
        const pxw = wheelR * Math.cos(u);
        const pyw = wheelR * Math.sin(u);
        let carved = false;
        for (let m = 0; m < N; m++) {
          const mc = m * 2 * gamma + gamma;
          if (Math.hypot(pxw - d * Math.cos(mc), pyw - d * Math.sin(mc)) < arcR - 0.002) {
            carved = true;
            break;
          }
        }
        if (carved) continue;
        const wx = pxw * cp - pyw * sp - d;
        const wy = pxw * sp + pyw * cp;
        const lx = wx * ct - wy * st;
        const ly = wx * st + wy * ct;
        if (Math.hypot(lx, ly) < lockR + 0.015) {
          maxCut = Math.max(maxCut, Math.abs(Math.atan2(ly, lx)));
        }
      }
    }
  }
  const cutoutHalf = Math.min(1.22, maxCut + 5.5 * DEG);

  // Peak velocity and acceleration ratios for graphing scale
  const peakOmegaRatio = 1 / (n - 1);
  // Find peak alpha ratio numerically over [0, gamma]
  let peakAlphaRatio = 0;
  for (let i = 0; i <= 200; i++) {
    const b = (gamma * i) / 200;
    const denom = n * n - 2 * n * Math.cos(b) + 1;
    const a = (n * (n * n - 1) * Math.sin(b)) / (denom * denom);
    if (a > peakAlphaRatio) peakAlphaRatio = a;
  }

  // Exact angular half-span where concave arc intersects wheel outer circle
  const cosArc = (d * d + arcR * arcR - wheelR * wheelR) / (2 * d * arcR);
  const arcHalfSpan = Math.acos(Math.max(-1, Math.min(1, cosArc)));

  // Hub radii
  const wheelHubR = Math.max(0.26, Math.min(0.56, slotInnerR - slotHalf - 0.09));
  const driverHubR = Math.max(0.24, Math.min(0.42, lockR * 0.44));
  const shaftR = 0.145;

  // Vertical elevation layers (Y-up in Three.js)
  const plateThickness = 0.34;
  const wheelThickness = 0.36;
  const wheelBottomY = 0.62;
  const wheelTopY = wheelBottomY + wheelThickness;
  const crankBottomY = wheelTopY + 0.07;
  const crankThickness = 0.22;

  return {
    N,
    gamma,
    n,
    d,
    r,
    rw0,
    pinR,
    slotClear,
    slotHalf,
    wheelR,
    slotInnerR,
    lockR,
    lockArcClear,
    arcR,
    arcHalfSpan,
    cutoutHalf,
    entry,
    exit,
    engageDeg: ((exit - entry) * 180) / Math.PI,
    dwellDeg: 360 - ((exit - entry) * 180) / Math.PI,
    indexDeg: 360 / N,
    dwellPct: (1 - (exit - entry) / TAU) * 100,
    peakOmegaRatio,
    peakAlphaRatio,
    wheelHubR,
    driverHubR,
    shaftR,
    plateThickness,
    wheelThickness,
    wheelBottomY,
    wheelTopY,
    crankBottomY,
    crankThickness,
  };
}

/**
 * Exact continuous kinematics for any unwrapped driver angle `theta` (radians).
 *
 * Wheel frame convention (in 2D math plane before mapping to XZ):
 * - Wheel center at (0, 0), Driver center at (+d, 0).
 * - Slots are at local angles: 0, +2*gamma, +4*gamma, ... (mod 2*PI).
 * - Concave locking arcs sit at local angles: +gamma, +3*gamma, ... (mod 2*PI).
 * - At theta = PI (mid-engagement of cycle 0), pin is at (d - r, 0), so slot 0 points at 0!
 * - At theta = entry (PI/2 + gamma), pin enters slot 0 when slot 0 is at angle +gamma!
 *   And during dwell before cycle 0, concave arc at -gamma sits at angle 0 (facing driver at +d)!
 *   Wait: when wheel rotation is `phi = +gamma`, slot 0 is at `+gamma` and concave arc at `-gamma` is at `0`!
 *   As theta advances from entry to exit, phi smoothly decreases from `+gamma` to `-gamma`!
 *   Then concave arc at `+gamma` lands right at `0` (facing driver) during the next dwell!
 */
export function evaluateKinematics(theta, p) {
  const { N, gamma, r, d, n, entry, exit } = p;
  const cycle = Math.floor(theta / TAU);
  const phase = theta - cycle * TAU; // [0, 2*PI)

  const engaged = phase >= entry && phase <= exit;
  let localPhi; // within [-gamma, +gamma]
  let omegaRatio = 0; // d(output_cw)/d(theta) >= 0 during engagement
  let alphaRatio = 0; // d^2(output_cw)/d(theta)^2
  let progress = 0;

  // Define output advance positively in the CW wheel direction (-phi in math CCW)
  // so that during cycle 0 output advances from 0 to +360/N deg!
  if (phase < entry) {
    localPhi = gamma;
    progress = 0;
  } else if (phase <= exit) {
    const beta = Math.PI - phase; // sweeps +gamma -> -gamma
    const denom = n * n - 2 * n * Math.cos(beta) + 1;
    localPhi = -Math.atan2(Math.sin(beta), n - Math.cos(beta));
    // Wait: check sign! At entry, phase = PI/2+gamma, beta = PI/2-gamma -> localPhi = -gamma?
    // Earlier we verified: alpha = atan2(r*sin(phase), d+r*cos(phase)):
    //   at entry (phase = PI/2+gamma): alpha = +gamma
    //   at exit  (phase = 3PI/2-gamma): alpha = -gamma
    localPhi = Math.atan2(r * Math.sin(phase), d + r * Math.cos(phase));
    omegaRatio = (n * Math.cos(beta) - 1) / denom;
    alphaRatio = (n * (n * n - 1) * Math.sin(beta)) / (denom * denom);
    progress = (phase - entry) / (exit - entry);
  } else {
    localPhi = -gamma;
    progress = 1;
  }

  // Total continuous wheel math angle (CCW): starts at +gamma at theta=0,
  // drops by 2*gamma per cycle!
  const wheelAngleMath = gamma - cycle * 2 * gamma + (localPhi - gamma);

  // Positive output advance angle (for display: starts at 0 at theta=0, increases by +360/N per cycle!)
  const outputAdvance = cycle * 2 * gamma + (gamma - localPhi);

  // Which slot index is currently active (or about to engage)?
  const activeSlot = ((cycle % N) + N) % N;

  // Which concave arc index is facing the driver during dwell?
  // When phase < entry, wheelAngleMath = gamma - cycle*2*gamma, so local angle = -gamma + cycle*2*gamma = (cycle-1)*2*gamma + gamma
  const lockArcIndex = phase < entry
    ? (((cycle - 1) % N) + N) % N
    : ((cycle % N) + N) % N;

  // Exact drive pin coordinates in 2D math plane
  const pinX = d + r * Math.cos(theta);
  const pinY = r * Math.sin(theta);

  // Pin radial distance along the active slot (useful for checking contact)
  const slotDist = Math.hypot(pinX, pinY);

  return {
    cycle,
    phase,
    inputDeg: (phase * 180) / Math.PI,
    engaged,
    wheelAngleMath,
    outputAdvance,
    outputAdvanceDeg: (outputAdvance * 180) / Math.PI,
    outputCycleDeg: (outputAdvance * 180) / Math.PI % 360,
    omegaRatio,
    alphaRatio,
    progress,
    activeSlot,
    lockArcIndex,
    pinX,
    pinY,
    slotDist,
    // Distance from entry/exit edge (degrees) for subtle mechanical sound cues
    degFromEntry: ((phase - entry) * 180) / Math.PI,
    degFromExit: ((exit - phase) * 180) / Math.PI,
  };
}

/**
 * Normalize degrees to [0, 360).
 */
export function normDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

/**
 * Curated museum-grade material finishes.
 */
export const FINISH_THEMES = {
  brass: {
    id: 'brass',
    name: 'Watchmaker Brass',
    plinthType: 'walnut',
    deckColor: 0x262930,
    deckRoughness: 0.42,
    deckMetalness: 0.65,
    wheelColor: 0x41607c,
    wheelMetalness: 0.88,
    wheelRoughness: 0.28,
    wheelRimColor: 0x7ec8e8,
    lockColor: 0xd9b366,
    lockMetalness: 0.94,
    lockRoughness: 0.22,
    crankColor: 0xd4d8de,
    crankMetalness: 0.92,
    crankRoughness: 0.25,
    pinRollerColor: 0xc9934b,
    hubColor: 0xd8dee6,
    housingColor: 0x30343c,
    accentEngaged: 0x4fdcff,
    accentDwell: 0xf5b942,
    accentDriver: 0xd9b366,
    plaqueBg: '#231b11',
    plaqueInk: '#e9c87a',
    bgTop: '#191d24',
    bgBottom: '#0b0d11',
    studioKey: 0xfff3e0,
    studioRim: 0x8cc8ff,
    studioFill: 0xaab6c8,
    exposure: 1.08,
  },
  cnc: {
    id: 'cnc',
    name: 'Modern CNC Lab',
    plinthType: 'slate',
    deckColor: 0x181726,
    deckRoughness: 0.45,
    deckMetalness: 0.58,
    wheelColor: 0x295f78,
    wheelMetalness: 0.86,
    wheelRoughness: 0.24,
    wheelRimColor: 0x67e8f9,
    lockColor: 0x8b6ae8,
    lockMetalness: 0.85,
    lockRoughness: 0.24,
    crankColor: 0xb9a8f5,
    crankMetalness: 0.88,
    crankRoughness: 0.22,
    pinRollerColor: 0x67e8f9,
    hubColor: 0xd9e1ec,
    housingColor: 0x222036,
    accentEngaged: 0x67e8f9,
    accentDwell: 0xfbbf24,
    accentDriver: 0xa78bfa,
    plaqueBg: '#151226',
    plaqueInk: '#cfc3ff',
    bgTop: '#161327',
    bgBottom: '#090811',
    studioKey: 0xf4f7ff,
    studioRim: 0x67e8f9,
    studioFill: 0xa78bfa,
    exposure: 1.12,
  },
  obsidian: {
    id: 'obsidian',
    name: 'Copper & Obsidian',
    plinthType: 'basalt',
    deckColor: 0x1c1d21,
    deckRoughness: 0.52,
    deckMetalness: 0.35,
    wheelColor: 0x3b4048,
    wheelMetalness: 0.90,
    wheelRoughness: 0.27,
    wheelRimColor: 0xd9875f,
    lockColor: 0xc97349,
    lockMetalness: 0.93,
    lockRoughness: 0.21,
    crankColor: 0xc8cdd4,
    crankMetalness: 0.93,
    crankRoughness: 0.22,
    pinRollerColor: 0xe39a6d,
    hubColor: 0xd18a62,
    housingColor: 0x23252a,
    accentEngaged: 0x5eead4,
    accentDwell: 0xf59e0b,
    accentDriver: 0xe08b60,
    plaqueBg: '#171412',
    plaqueInk: '#e39a6d',
    bgTop: '#191716',
    bgBottom: '#090909',
    studioKey: 0xffe9d1,
    studioRim: 0xffb38a,
    studioFill: 0x8fa3bd,
    exposure: 1.1,
  },
};
