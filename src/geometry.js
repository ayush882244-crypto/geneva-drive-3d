import * as THREE from 'three';
import {
  createLinearBrushedMaps,
  createPlaqueTexture,
  createPlinthTexture,
  createProtractorTexture,
  createRadialBrushedMaps,
} from './textures.js';
import { TAU } from './genevaMath.js';

/**
 * Helper to create a clean beveled extruded mesh whose 2D shape lies in XZ
 * (math +X -> world +X, math +Y -> world -Z, extrude thickness -> world +Y).
 */
function extrudeXZ(shape, depth, bevelSize = 0.018, bevelThickness = 0.018, material, curveSegments = 48) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, depth - bevelThickness * 2),
    bevelEnabled: bevelSize > 0 && bevelThickness > 0,
    bevelSegments: 4,
    steps: 1,
    bevelSize,
    bevelThickness,
    curveSegments,
  });
  // Rotate so shape plane (XY) becomes horizontal (XZ), extrude goes upward (+Y)
  geo.rotateX(-Math.PI / 2);
  // Shift up by bevelThickness so bottom face sits at local y = 0
  geo.translate(0, bevelThickness, 0);
  // Normalize UVs in XY space for crisp radial metal brushing
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const span = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z, 0.001);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.setXY(i, x / span + 0.5, z / span + 0.5);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Compute intersection angle of a concave locking arc (center d at angle `lobeAngle`,
 * radius `arcR`) with the Geneva wheel outer circle (center 0, radius `wheelR`).
 */
function computeConcaveArcAngles(d, wheelR, arcR) {
  // In local frame where lobe center is on +X at (d, 0):
  // x^2 + y^2 = wheelR^2  and  (x - d)^2 + y^2 = arcR^2
  // => x = (d^2 + wheelR^2 - arcR^2) / (2d)
  const x = (d * d + wheelR * wheelR - arcR * arcR) / (2 * d);
  const y = Math.sqrt(Math.max(0, wheelR * wheelR - x * x));
  const rimHalfAngle = Math.atan2(y, x); // angle from wheel center to intersection
  const arcHalfAngle = Math.atan2(y, d - x); // angle from arc center (measured from -X) to intersection
  return { x, y, rimHalfAngle, arcHalfAngle };
}

/**
 * Build the exact watertight 2D THREE.Shape for the N-slot Geneva wheel.
 * Slots lie at angles: 0, 2*gamma, 4*gamma, ...
 * Concave locking arcs lie at angles: gamma, 3*gamma, 5*gamma, ...
 */
function buildGenevaWheelShape(p) {
  const { N, gamma, d, wheelR, slotHalf, slotInnerR, arcR, shaftR } = p;
  const sAng = Math.asin(Math.min(0.95, slotHalf / wheelR));
  const { rimHalfAngle, arcHalfAngle } = computeConcaveArcAngles(d, wheelR, arcR);
  const hasConcave = rimHalfAngle > 0.005 && arcHalfAngle > 0.005;

  const shape = new THREE.Shape();

  const addLine = (ang, r) => shape.lineTo(r * Math.cos(ang), r * Math.sin(ang));
  const addArcPoints = (cx, cy, radius, a0, a1, steps, moveFirst = false) => {
    for (let i = 0; i <= steps; i++) {
      if (i === 0 && !moveFirst) continue;
      const a = a0 + (a1 - a0) * (i / steps);
      const x = cx + radius * Math.cos(a);
      const y = cy + radius * Math.sin(a);
      if (i === 0 && moveFirst) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
  };

  for (let k = 0; k < N; k++) {
    const slotA = k * 2 * gamma;
    const nextSlotA = (k + 1) * 2 * gamma;
    const lobeA = slotA + gamma;

    // Direction unit vector of slot k and perpendicular normal
    const cs = Math.cos(slotA);
    const ss = Math.sin(slotA);
    const nx = -ss;
    const ny = cs;

    // Start of slot k upper wall (near rounded root)
    const rootCx = slotInnerR * cs;
    const rootCy = slotInnerR * ss;

    if (k === 0) {
      shape.moveTo(rootCx + slotHalf * nx, rootCy + slotHalf * ny);
    } else {
      shape.lineTo(rootCx + slotHalf * nx, rootCy + slotHalf * ny);
    }

    // Straight upper wall of slot k out to wheel outer circle
    const rimStartA = slotA + sAng;
    addLine(rimStartA, wheelR);

    // Lobe outer rim and concave locking arc
    const rimEndA = nextSlotA - sAng;
    if (hasConcave && lobeA - rimHalfAngle > rimStartA + 0.005) {
      // Outer circular rim up to first concave corner
      addArcPoints(0, 0, wheelR, rimStartA, lobeA - rimHalfAngle, 12);

      // Concave locking arc centered at (d cos lobeA, d sin lobeA)
      // In world angles centered at the arc center, direction back to wheel center is lobeA + PI.
      // First corner is at (lobeA + PI + arcHalfAngle), second corner at (lobeA + PI - arcHalfAngle)
      // Wait: check sign! Local y < 0 has vector from (d,0) to (x, -y) = (-(d-x), -y), angle = PI + arcHalfAngle.
      const acx = d * Math.cos(lobeA);
      const acy = d * Math.sin(lobeA);
      addArcPoints(
        acx,
        acy,
        arcR,
        lobeA + Math.PI + arcHalfAngle,
        lobeA + Math.PI - arcHalfAngle,
        56
      );

      // Outer circular rim from second concave corner to next slot mouth
      addArcPoints(0, 0, wheelR, lobeA + rimHalfAngle, rimEndA, 22);
    } else {
      // Fallback smooth outer arc if concave doesn't intersect rim
      addArcPoints(0, 0, wheelR, rimStartA, rimEndA, 40);
    }

    // Straight lower wall of slot k+1 inward to its rounded root
    const ncs = Math.cos(nextSlotA);
    const nss = Math.sin(nextSlotA);
    const nnx = -nss;
    const nny = ncs;
    const nRootCx = slotInnerR * ncs;
    const nRootCy = slotInnerR * nss;

    shape.lineTo(nRootCx - slotHalf * nnx, nRootCy - slotHalf * nny);

    // Rounded semicircular inner end of slot k+1 (going around the back side toward the center)
    const rootArcStart = nextSlotA - Math.PI / 2;
    const rootArcEnd = nextSlotA - Math.PI * 1.5;
    addArcPoints(nRootCx, nRootCy, slotHalf, rootArcStart, rootArcEnd, 14);
  }
  shape.closePath();

  // Center bore hole for shaft
  const bore = new THREE.Path();
  bore.absarc(0, 0, shaftR + 0.004, 0, TAU, true);
  shape.holes.push(bore);

  return shape;
}

/**
 * Build the C-shaped / gibbous locking crescent disc shape.
 * Cutout faces +X (toward the drive pin) at local angle 0.
 */
function buildLockingDiscShape(p) {
  const { lockR, cutoutHalf, driverHubR, shaftR } = p;
  const shape = new THREE.Shape();

  // Outer locking perimeter arc from +cutoutHalf CCW around to 2*PI - cutoutHalf
  const stepsOuter = 112;
  for (let i = 0; i <= stepsOuter; i++) {
    const a = cutoutHalf + (TAU - 2 * cutoutHalf) * (i / stepsOuter);
    const x = lockR * Math.cos(a);
    const y = lockR * Math.sin(a);
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }

  // Smooth concave machined relief notch facing +X (clears Geneva wheel lobe while keeping
  // a thick collar around the central driver hub).
  const neckR = Math.min(lockR * 0.62, Math.max(driverHubR + 0.10, lockR - 0.34));
  const pStart = new THREE.Vector2(lockR * Math.cos(-cutoutHalf), lockR * Math.sin(-cutoutHalf));
  const pEnd = new THREE.Vector2(lockR * Math.cos(cutoutHalf), lockR * Math.sin(cutoutHalf));
  const pMid = new THREE.Vector2(neckR * 0.84, 0);

  shape.quadraticCurveTo(pStart.x * 0.56 + neckR * 0.16, pStart.y * 0.58, pMid.x, pMid.y);
  shape.quadraticCurveTo(pEnd.x * 0.56 + neckR * 0.16, pEnd.y * 0.58, pEnd.x, pEnd.y);
  shape.closePath();

  const bore = new THREE.Path();
  bore.absarc(0, 0, shaftR + 0.004, 0, TAU, true);
  shape.holes.push(bore);

  return shape;
}

/**
 * Build sculpted CNC crank arm with counterweight lobe and lightening slot.
 * Pin sits at (+r, 0).
 */
function buildCrankArmShape(p) {
  const { r, pinR, driverHubR, shaftR } = p;
  const hubEndR = Math.max(driverHubR * 1.15, 0.36);
  const tipR = pinR + 0.17;
  const counterLen = Math.min(0.68, Math.max(0.42, r * 0.36));
  const counterR = hubEndR * 0.88;

  const shape = new THREE.Shape();

  // Counterweight rounded tail at (-counterLen, 0)
  shape.absarc(-counterLen, 0, counterR, Math.PI * 0.55, Math.PI * 1.45, false);

  // Lower tapered edge from counterweight toward pin boss
  shape.bezierCurveTo(
    -counterLen * 0.15,
    -hubEndR * 1.02,
    r * 0.35,
    -hubEndR * 0.72,
    r,
    -tipR
  );

  // Rounded tip around driving pin at (+r, 0)
  shape.absarc(r, 0, tipR, -Math.PI / 2, Math.PI / 2, false);

  // Upper tapered edge back to counterweight
  shape.bezierCurveTo(
    r * 0.35,
    hubEndR * 0.72,
    -counterLen * 0.15,
    hubEndR * 1.02,
    -counterLen + counterR * Math.cos(Math.PI * 0.55),
    counterR * Math.sin(Math.PI * 0.55)
  );
  shape.closePath();

  // Center shaft bore
  const bore = new THREE.Path();
  bore.absarc(0, 0, shaftR + 0.004, 0, TAU, true);
  shape.holes.push(bore);

  // CNC lightening pocket inside arm (when arm is long enough)
  if (r > 0.92) {
    const slotStart = hubEndR + 0.14;
    const slotEnd = r - tipR - 0.14;
    if (slotEnd - slotStart > 0.22) {
      const sw = 0.085;
      const pocket = new THREE.Path();
      pocket.absarc(slotEnd, 0, sw, -Math.PI / 2, Math.PI / 2, false);
      pocket.absarc(slotStart, 0, sw, Math.PI / 2, Math.PI * 1.5, false);
      pocket.closePath();
      shape.holes.push(pocket);
    }
  }

  return shape;
}

/**
 * Create a realistic socket-head cap screw (hex bolt).
 */
function createBolt(radius = 0.055, height = 0.05, material, darkMat) {
  const g = new THREE.Group();
  const head = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 0.96, height, 18),
    material
  );
  head.position.y = height / 2;
  head.castShadow = true;
  g.add(head);

  const socket = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.52, radius * 0.52, height * 0.35, 6),
    darkMat
  );
  socket.position.y = height * 0.92;
  g.add(socket);

  return g;
}

/**
 * Build a realistic 608-series flanged ball bearing assembly with visible chrome steel balls.
 */
function createBearingAssembly(outerR, innerR, height, housingMat, chromeMat, brassMat, boltMat, darkMat) {
  const g = new THREE.Group();

  // Machined mounting flange base
  const flangeR = outerR + 0.25;
  const flange = new THREE.Mesh(
    new THREE.CylinderGeometry(flangeR, flangeR + 0.04, height * 0.42, 48),
    housingMat
  );
  flange.position.y = height * 0.21;
  flange.castShadow = true;
  flange.receiveShadow = true;
  g.add(flange);

  // Housing collar wall rising up
  const collarShape = new THREE.Shape();
  collarShape.absarc(0, 0, outerR + 0.11, 0, TAU, false);
  const collarHole = new THREE.Path();
  collarHole.absarc(0, 0, outerR, 0, TAU, true);
  collarShape.holes.push(collarHole);
  const collar = extrudeXZ(collarShape, height, 0.015, 0.015, housingMat, 40);
  g.add(collar);

  // Outer bearing steel race
  const outerRaceShape = new THREE.Shape();
  outerRaceShape.absarc(0, 0, outerR - 0.004, 0, TAU, false);
  const outerRaceHole = new THREE.Path();
  outerRaceHole.absarc(0, 0, outerR - 0.075, 0, TAU, true);
  outerRaceShape.holes.push(outerRaceHole);
  const outerRace = extrudeXZ(outerRaceShape, height * 0.88, 0.008, 0.008, chromeMat, 36);
  outerRace.position.y = height * 0.14;
  g.add(outerRace);

  // Inner bearing steel race
  const innerRaceShape = new THREE.Shape();
  innerRaceShape.absarc(0, 0, innerR + 0.07, 0, TAU, false);
  const innerRaceHole = new THREE.Path();
  innerRaceHole.absarc(0, 0, innerR + 0.002, 0, TAU, true);
  innerRaceShape.holes.push(innerRaceHole);
  const innerRace = extrudeXZ(innerRaceShape, height * 0.88, 0.008, 0.008, chromeMat, 36);
  innerRace.position.y = height * 0.14;
  g.add(innerRace);

  // Brass bearing ball cage + visible steel balls
  const ballOrbitR = (outerR - 0.075 + innerR + 0.07) * 0.5;
  const ballR = Math.max(0.032, (outerR - 0.075 - (innerR + 0.07)) * 0.44);
  const numBalls = 9;
  const ballGeo = new THREE.SphereGeometry(ballR, 14, 14);
  const ballsGroup = new THREE.Group();
  for (let i = 0; i < numBalls; i++) {
    const a = (i / numBalls) * TAU;
    const ball = new THREE.Mesh(ballGeo, chromeMat);
    ball.position.set(Math.cos(a) * ballOrbitR, height * 0.62, Math.sin(a) * ballOrbitR);
    ballsGroup.add(ball);
  }
  const cage = new THREE.Mesh(
    new THREE.TorusGeometry(ballOrbitR, ballR * 0.34, 8, 32),
    brassMat
  );
  cage.rotation.x = Math.PI / 2;
  cage.position.y = height * 0.72;
  ballsGroup.add(cage);
  g.add(ballsGroup);

  // 4 flange mounting SHCS bolts
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const bolt = createBolt(0.046, 0.045, boltMat, darkMat);
    bolt.position.set(Math.cos(a) * (outerR + 0.18), height * 0.42, Math.sin(a) * (outerR + 0.18));
    g.add(bolt);
  }

  return { group: g, ballsGroup };
}

/**
 * Rounded rectangle 2D shape for plinth and CNC baseplate.
 */
function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/**
 * Builds the entire interactive photorealistic 3D Geneva Drive Exhibition Assembly.
 */
export function buildGenevaAssembly(p, theme) {
  const root = new THREE.Group();

  // Center the whole mechanism visually around world origin (0, 0, 0)
  // Wheel center is at x = -d/2, Driver center is at x = +d/2
  const wheelOffsetX = -p.d * 0.5;
  const driverOffsetX = p.d * 0.5;

  // Shared procedural PBR maps
  const radialMaps = createRadialBrushedMaps(512, 42);
  const linearMaps = createLinearBrushedMaps(512, 101);
  const plinthMaps = createPlinthTexture(theme.plinthType);

  // Materials palette
  const mats = {
    plinth: new THREE.MeshStandardMaterial({
      map: plinthMaps.map,
      bumpMap: plinthMaps.bumpMap,
      bumpScale: 0.015,
      roughness: theme.plinthType === 'walnut' ? 0.52 : 0.72,
      metalness: theme.plinthType === 'walnut' ? 0.04 : 0.12,
    }),
    deck: new THREE.MeshStandardMaterial({
      color: theme.deckColor,
      bumpMap: linearMaps.bumpMap,
      bumpScale: 0.008,
      roughness: theme.deckRoughness,
      metalness: theme.deckMetalness,
    }),
    wheel: new THREE.MeshStandardMaterial({
      color: theme.wheelColor,
      bumpMap: radialMaps.bumpMap,
      bumpScale: 0.009,
      roughnessMap: radialMaps.roughnessMap,
      roughness: theme.wheelRoughness,
      metalness: theme.wheelMetalness,
    }),
    lock: new THREE.MeshStandardMaterial({
      color: theme.lockColor,
      bumpMap: radialMaps.bumpMap,
      bumpScale: 0.007,
      roughness: theme.lockRoughness,
      metalness: theme.lockMetalness,
    }),
    crank: new THREE.MeshStandardMaterial({
      color: theme.crankColor,
      bumpMap: linearMaps.bumpMap,
      bumpScale: 0.007,
      roughness: theme.crankRoughness,
      metalness: theme.crankMetalness,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xe8edf2,
      roughness: 0.12,
      metalness: 0.98,
    }),
    darkSteel: new THREE.MeshStandardMaterial({
      color: 0x16181e,
      roughness: 0.55,
      metalness: 0.75,
    }),
    hub: new THREE.MeshStandardMaterial({
      color: theme.hubColor,
      bumpMap: radialMaps.bumpMap,
      bumpScale: 0.006,
      roughness: 0.22,
      metalness: 0.92,
    }),
    roller: new THREE.MeshStandardMaterial({
      color: theme.pinRollerColor,
      roughness: 0.19,
      metalness: 0.95,
    }),
    housing: new THREE.MeshStandardMaterial({
      color: theme.housingColor,
      roughness: 0.42,
      metalness: 0.74,
    }),
    brassFoot: new THREE.MeshStandardMaterial({
      color: 0xd4aa5a,
      roughness: 0.24,
      metalness: 0.94,
    }),
    rimAccent: new THREE.MeshStandardMaterial({
      color: theme.wheelRimColor,
      emissive: theme.wheelRimColor,
      emissiveIntensity: 0.18,
      roughness: 0.25,
      metalness: 0.8,
    }),
    activeGlow: new THREE.MeshStandardMaterial({
      color: theme.accentEngaged,
      emissive: theme.accentEngaged,
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.3,
      transparent: true,
      opacity: 0.92,
    }),
    dwellGlow: new THREE.MeshStandardMaterial({
      color: theme.accentDwell,
      emissive: theme.accentDwell,
      emissiveIntensity: 0.85,
      roughness: 0.2,
      metalness: 0.3,
      transparent: true,
      opacity: 0.9,
    }),
    motorBody: new THREE.MeshStandardMaterial({
      color: 0x1e222a,
      roughness: 0.45,
      metalness: 0.78,
    }),
    rubberFoot: new THREE.MeshStandardMaterial({
      color: 0x141518,
      roughness: 0.92,
      metalness: 0.05,
    }),
  };

  // Track materials that can switch to Cutaway/X-Ray translucent mode
  const xrayable = [mats.deck, mats.housing, mats.wheel, mats.lock, mats.crank];

  // Track exploded-view layers: { group, baseY, offsetY }
  const explodedLayers = [];

  // ---------------------------------------------------------------------------
  // 1. EXHIBITION PLINTH (Walnut / Slate / Basalt) + Brass Leveling Feet + Plaque
  // ---------------------------------------------------------------------------
  const plinthW = 9.0;
  const plinthD = 5.95;
  const plinthH = 0.68;
  const plinthGroup = new THREE.Group();

  const plinthShape = roundedRectShape(plinthW, plinthD, 0.26);
  const plinthMesh = extrudeXZ(plinthShape, plinthH, 0.055, 0.05, mats.plinth, 24);
  plinthMesh.position.y = -plinthH - 0.16;
  plinthGroup.add(plinthMesh);

  // Machined brass leveling feet at 4 corners
  const footPositions = [
    [-plinthW / 2 + 0.65, -plinthD / 2 + 0.65],
    [plinthW / 2 - 0.65, -plinthD / 2 + 0.65],
    [-plinthW / 2 + 0.65, plinthD / 2 - 0.65],
    [plinthW / 2 - 0.65, plinthD / 2 - 0.65],
  ];
  for (const [fx, fz] of footPositions) {
    const foot = new THREE.Group();
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.31, 0.06, 28),
      mats.rubberFoot
    );
    pad.position.y = 0.03;
    pad.castShadow = true;
    pad.receiveShadow = true;
    foot.add(pad);

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.27, 0.12, 28),
      mats.brassFoot
    );
    collar.position.y = 0.11;
    collar.castShadow = true;
    foot.add(collar);

    foot.position.set(fx, -plinthH - 0.32, fz);
    plinthGroup.add(foot);
  }

  // Front angled engraved brass exhibition plaque
  const plaqueTex = createPlaqueTexture(p.N, theme);
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    roughness: 0.34,
    metalness: 0.72,
  });
  const plaqueFrame = new THREE.Mesh(
    new THREE.BoxGeometry(3.7, 0.76, 0.09),
    mats.brassFoot
  );
  const plaqueFace = new THREE.Mesh(new THREE.PlaneGeometry(3.56, 0.68), plaqueMat);
  plaqueFace.position.z = 0.048;
  plaqueFrame.add(plaqueFace);
  plaqueFrame.position.set(0, -plinthH * 0.56 - 0.16, plinthD / 2 + 0.04);
  plaqueFrame.rotation.x = -0.18;
  plinthGroup.add(plaqueFrame);

  // Subtle side chamfered brass inlay trim band around plinth
  const trimGeo = new THREE.BoxGeometry(plinthW + 0.02, 0.038, plinthD + 0.02);
  const trim = new THREE.Mesh(trimGeo, mats.brassFoot);
  trim.position.y = -0.175;
  plinthGroup.add(trim);

  root.add(plinthGroup);
  explodedLayers.push({ group: plinthGroup, baseY: 0, offsetY: -0.95 });

  // ---------------------------------------------------------------------------
  // 2. MACHINED ALUMINUM DECK PLATE + Engraved Protractors + Side Motor Housing
  // ---------------------------------------------------------------------------
  const deckW = 8.15;
  const deckD = 5.15;
  const deckH = 0.24;
  const deckGroup = new THREE.Group();

  const deckShape = roundedRectShape(deckW, deckD, 0.22);
  const deckMesh = extrudeXZ(deckShape, deckH, 0.035, 0.03, mats.deck, 24);
  deckMesh.position.y = -0.12;
  deckGroup.add(deckMesh);

  // 8 perimeter countersunk mounting bolts anchoring deck to plinth
  const deckBolts = [
    [-deckW / 2 + 0.3, -deckD / 2 + 0.3],
    [0, -deckD / 2 + 0.3],
    [deckW / 2 - 0.3, -deckD / 2 + 0.3],
    [-deckW / 2 + 0.3, deckD / 2 - 0.3],
    [0, deckD / 2 - 0.3],
    [deckW / 2 - 0.3, deckD / 2 - 0.3],
    [-deckW / 2 + 0.3, 0],
    [deckW / 2 - 0.3, 0],
  ];
  for (const [bx, bz] of deckBolts) {
    const bolt = createBolt(0.068, 0.048, mats.chrome, mats.darkSteel);
    bolt.position.set(bx, 0.12, bz);
    deckGroup.add(bolt);
  }

  // Engraved radial protractor dials on the machined deck surface
  const wheelDialTex = createProtractorTexture({
    accent: '#' + theme.accentEngaged.toString(16).padStart(6, '0'),
    label: `OUTPUT · ${p.N} SLOTS`,
    slots: p.N,
    isDriver: false,
  });
  const wheelDial = new THREE.Mesh(
    new THREE.PlaneGeometry(p.wheelR * 2.18, p.wheelR * 2.18),
    new THREE.MeshBasicMaterial({ map: wheelDialTex, transparent: true, opacity: 0.9, depthWrite: false })
  );
  wheelDial.rotation.x = -Math.PI / 2;
  wheelDial.position.set(wheelOffsetX, 0.125, 0);
  deckGroup.add(wheelDial);

  const driverDialTex = createProtractorTexture({
    accent: '#' + theme.accentEngaged.toString(16).padStart(6, '0'),
    label: `DRIVER · ${p.engageDeg.toFixed(0)}° ENGAGE`,
    engageStartDeg: (p.entry * 180) / Math.PI,
    engageEndDeg: (p.exit * 180) / Math.PI,
    isDriver: true,
  });
  const driverDial = new THREE.Mesh(
    new THREE.PlaneGeometry(p.r * 2.28, p.r * 2.28),
    new THREE.MeshBasicMaterial({ map: driverDialTex, transparent: true, opacity: 0.92, depthWrite: false })
  );
  driverDial.rotation.x = -Math.PI / 2;
  driverDial.position.set(driverOffsetX, 0.125, 0);
  deckGroup.add(driverDial);

  // Subtle machined centerline datum bar between shafts
  const datumLine = new THREE.Mesh(
    new THREE.BoxGeometry(p.d, 0.008, 0.022),
    mats.rimAccent
  );
  datumLine.position.set(0, 0.124, 0);
  deckGroup.add(datumLine);

  // Compact NEMA-style brushless drive motor mounted right behind the deck
  const motorGroup = new THREE.Group();
  const motorBlock = new THREE.Mesh(
    new THREE.BoxGeometry(1.05, 0.92, 1.05),
    mats.motorBody
  );
  motorBlock.position.set(0, 0.46, 0);
  motorBlock.castShadow = true;
  motorBlock.receiveShadow = true;
  motorGroup.add(motorBlock);
  // Cooling fins
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(1.11, 0.035, 1.11),
      mats.housing
    );
    fin.position.y = 0.15 + i * 0.12;
    motorGroup.add(fin);
  }
  // Power status LED on motor top
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x4ade80,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), ledMat);
  led.position.set(0.32, 0.93, 0.32);
  motorGroup.add(led);
  // Belt / drive shroud bridging motor to driver shaft
  const shroud = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.16, 1.6),
    mats.housing
  );
  shroud.position.set(0, 0.08, 0.72);
  shroud.castShadow = true;
  motorGroup.add(shroud);
  motorGroup.position.set(driverOffsetX, 0.12, -1.9);
  deckGroup.add(motorGroup);

  // Rear machined reference toggle / rotary speed knob replica on plinth deck
  const dialGroup = new THREE.Group();
  const dialBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.26, 0.08, 28),
    mats.housing
  );
  dialBase.position.y = 0.04;
  dialGroup.add(dialBase);
  const dialKnob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.17, 0.18, 0.18, 24),
    mats.brassFoot
  );
  dialKnob.position.y = 0.16;
  dialKnob.castShadow = true;
  dialGroup.add(dialKnob);
  const dialMarker = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.04, 0.14),
    mats.darkSteel
  );
  dialMarker.position.set(0, 0.25, -0.06);
  dialGroup.add(dialMarker);
  dialGroup.position.set(wheelOffsetX - 0.95, 0.12, -1.92);
  deckGroup.add(dialGroup);

  root.add(deckGroup);
  explodedLayers.push({ group: deckGroup, baseY: 0, offsetY: -0.25 });

  // ---------------------------------------------------------------------------
  // 3. FLANGED BALL-BEARING HOUSINGS (Visible chrome balls + brass cage!)
  // ---------------------------------------------------------------------------
  const bearingsGroup = new THREE.Group();
  const bearingH = 0.38;
  const wheelBearing = createBearingAssembly(
    0.42,
    p.shaftR + 0.02,
    bearingH,
    mats.housing,
    mats.chrome,
    mats.brassFoot,
    mats.chrome,
    mats.darkSteel
  );
  wheelBearing.group.position.set(wheelOffsetX, 0.12, 0);
  bearingsGroup.add(wheelBearing.group);

  const driverBearing = createBearingAssembly(
    0.40,
    p.shaftR + 0.02,
    bearingH,
    mats.housing,
    mats.chrome,
    mats.brassFoot,
    mats.chrome,
    mats.darkSteel
  );
  driverBearing.group.position.set(driverOffsetX, 0.12, 0);
  bearingsGroup.add(driverBearing.group);

  root.add(bearingsGroup);
  explodedLayers.push({ group: bearingsGroup, baseY: 0, offsetY: 0.22 });

  // ---------------------------------------------------------------------------
  // 4. STAINLESS STEEL SHAFTS (fixed axis verticals rising through both tiers)
  // ---------------------------------------------------------------------------
  const shaftsGroup = new THREE.Group();
  const wheelShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(p.shaftR, p.shaftR, 1.38, 32),
    mats.chrome
  );
  wheelShaft.position.set(wheelOffsetX, 0.56, 0);
  wheelShaft.castShadow = true;
  shaftsGroup.add(wheelShaft);

  const driverShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(p.shaftR, p.shaftR, 1.56, 32),
    mats.chrome
  );
  driverShaft.position.set(driverOffsetX, 0.68, 0);
  driverShaft.castShadow = true;
  shaftsGroup.add(driverShaft);
  root.add(shaftsGroup);

  // ---------------------------------------------------------------------------
  // 5. GENEVA WHEEL (Maltese Cross) — exact beveled CNC extrusion + Hub + Collar
  // ---------------------------------------------------------------------------
  const wheelLayer = new THREE.Group();
  wheelLayer.position.set(wheelOffsetX, p.wheelBottomY, 0);

  const wheelPivot = new THREE.Group();
  const wheelShape = buildGenevaWheelShape(p);
  const wheelMesh = extrudeXZ(wheelShape, p.wheelThickness, 0.022, 0.022, mats.wheel, 72);
  wheelPivot.add(wheelMesh);

  // Stepped machined center hub boss with subtle chamfer ring
  const hubBoss = new THREE.Mesh(
    new THREE.CylinderGeometry(p.wheelHubR, p.wheelHubR + 0.035, 0.11, 36),
    mats.hub
  );
  hubBoss.position.y = p.wheelThickness + 0.055;
  hubBoss.castShadow = true;
  wheelPivot.add(hubBoss);

  const hubAccentRing = new THREE.Mesh(
    new THREE.TorusGeometry(p.wheelHubR * 0.78, 0.016, 10, 36),
    mats.rimAccent
  );
  hubAccentRing.rotation.x = Math.PI / 2;
  hubAccentRing.position.y = p.wheelThickness + 0.11;
  wheelPivot.add(hubAccentRing);

  // Engraved orientation pointer notch on wheel hub so rotation is super clear
  const pointer = new THREE.Mesh(
    new THREE.BoxGeometry(p.wheelHubR * 0.56, 0.022, 0.036),
    mats.rimAccent
  );
  pointer.position.set(p.wheelHubR * 0.44, p.wheelThickness + 0.118, 0);
  wheelPivot.add(pointer);

  // Retaining nut + washer at top of output shaft
  const wheelNut = new THREE.Mesh(
    new THREE.CylinderGeometry(p.shaftR + 0.075, p.shaftR + 0.075, 0.09, 6),
    mats.chrome
  );
  wheelNut.position.y = p.wheelThickness + 0.155;
  wheelNut.castShadow = true;
  wheelPivot.add(wheelNut);

  // Active slot glow highlight bars (one per slot, exact U-contour TubeGeometry)
  const slotGlows = [];
  for (let k = 0; k < p.N; k++) {
    const a = k * 2 * p.gamma;
    const pts = [];
    // Upper wall from outer rim inward to root
    pts.push(new THREE.Vector3(p.wheelR * 0.99, p.wheelThickness + 0.012, -p.slotHalf));
    pts.push(new THREE.Vector3(p.slotInnerR, p.wheelThickness + 0.012, -p.slotHalf));
    // Semicircular inner root
    for (let s = 1; s < 14; s++) {
      const ra = -Math.PI / 2 - (Math.PI * s) / 14;
      pts.push(
        new THREE.Vector3(
          p.slotInnerR + p.slotHalf * Math.cos(ra),
          p.wheelThickness + 0.012,
          p.slotHalf * Math.sin(ra)
        )
      );
    }
    // Lower wall back out to outer rim
    pts.push(new THREE.Vector3(p.slotInnerR, p.wheelThickness + 0.012, p.slotHalf));
    pts.push(new THREE.Vector3(p.wheelR * 0.99, p.wheelThickness + 0.012, p.slotHalf));
    const slotCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.1);
    const sg = new THREE.Mesh(
      new THREE.TubeGeometry(slotCurve, 40, 0.017, 8, false),
      mats.activeGlow.clone()
    );
    sg.rotation.y = a;
    sg.visible = false;
    wheelPivot.add(sg);
    slotGlows.push(sg);
  }

  // Concave locking arc golden contact highlight ribbons (one per lobe, exact XZ curve)
  const lockArcGlows = [];
  const { arcHalfAngle } = computeConcaveArcAngles(p.d, p.wheelR, p.arcR);
  for (let k = 0; k < p.N; k++) {
    const lobeA = k * 2 * p.gamma + p.gamma;
    const acx = p.d * Math.cos(lobeA);
    const acy = p.d * Math.sin(lobeA);
    const pts = [];
    const segs = 28;
    for (let s = 0; s <= segs; s++) {
      const ang = lobeA + Math.PI - arcHalfAngle * 0.96 + (arcHalfAngle * 1.92 * s) / segs;
      const mx = acx + (p.arcR + 0.004) * Math.cos(ang);
      const my = acy + (p.arcR + 0.004) * Math.sin(ang);
      pts.push(new THREE.Vector3(mx, p.wheelThickness + 0.014, -my));
    }
    const arcMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segs, 0.018, 8, false),
      mats.dwellGlow.clone()
    );
    arcMesh.visible = false;
    wheelPivot.add(arcMesh);
    lockArcGlows.push(arcMesh);
  }

  // Decorative recessed index markers on wheel top lobes (tiny brass dot per slot)
  for (let k = 0; k < p.N; k++) {
    const a = k * 2 * p.gamma;
    const dot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.016, 16),
      k === 0 ? mats.dwellGlow : mats.brassFoot
    );
    const mr = Math.max(p.wheelHubR + 0.14, p.slotInnerR - 0.18);
    dot.position.set(mr * Math.cos(a), p.wheelThickness + 0.006, -mr * Math.sin(a));
    wheelPivot.add(dot);
  }

  wheelLayer.add(wheelPivot);
  root.add(wheelLayer);
  explodedLayers.push({ group: wheelLayer, baseY: p.wheelBottomY, offsetY: 0.72 });

  // ---------------------------------------------------------------------------
  // 6. LOCKING CRESCENT DISC (Coplanar with Geneva wheel!)
  // ---------------------------------------------------------------------------
  const lockLayer = new THREE.Group();
  lockLayer.position.set(driverOffsetX, p.wheelBottomY, 0);
  const lockPivot = new THREE.Group();

  const lockShape = buildLockingDiscShape(p);
  const lockMesh = extrudeXZ(lockShape, p.wheelThickness, 0.02, 0.02, mats.lock, 96);
  lockPivot.add(lockMesh);

  // Subtle concentric machined groove ring on locking crescent top (exact XZ curve)
  const makeLockArcTube = (radius, tubeR, margin, y, mat) => {
    const pts = [];
    const segs = 56;
    const a0 = p.cutoutHalf + margin;
    const a1 = TAU - (p.cutoutHalf + margin);
    for (let s = 0; s <= segs; s++) {
      const a = a0 + (a1 - a0) * (s / segs);
      pts.push(new THREE.Vector3(radius * Math.cos(a), y, -radius * Math.sin(a)));
    }
    return new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segs, tubeR, 8, false),
      mat
    );
  };

  const lockGroove = makeLockArcTube(p.lockR * 0.80, 0.009, 0.08, p.wheelThickness + 0.004, mats.darkSteel);
  lockPivot.add(lockGroove);

  // Locking crescent spacer hub
  const lockHub = new THREE.Mesh(
    new THREE.CylinderGeometry(p.driverHubR, p.driverHubR, 0.072, 48),
    mats.hub
  );
  lockHub.position.y = p.wheelThickness + 0.036;
  lockHub.castShadow = true;
  lockPivot.add(lockHub);

  // Subtle golden contact edge arc along outer locking rim (lit during dwell)
  const lockRimGlow = makeLockArcTube(p.lockR + 0.005, 0.011, 0.04, p.wheelThickness + 0.012, mats.dwellGlow);
  lockPivot.add(lockRimGlow);

  lockLayer.add(lockPivot);
  root.add(lockLayer);
  explodedLayers.push({ group: lockLayer, baseY: p.wheelBottomY, offsetY: 0.72 });

  // ---------------------------------------------------------------------------
  // 7. CRANK ARM + COUNTERWEIGHT + CLAMP COLLAR (Upper tier above Geneva plane)
  // ---------------------------------------------------------------------------
  const crankLayer = new THREE.Group();
  crankLayer.position.set(driverOffsetX, p.crankBottomY, 0);
  const crankPivot = new THREE.Group();

  const crankShape = buildCrankArmShape(p);
  const crankMesh = extrudeXZ(crankShape, p.crankThickness, 0.02, 0.02, mats.crank, 44);
  crankPivot.add(crankMesh);

  // Clamping collar cap + 3 radial SHCS bolts on driver crank hub
  const crankHub = new THREE.Mesh(
    new THREE.CylinderGeometry(p.driverHubR * 0.92, p.driverHubR * 0.96, 0.14, 32),
    mats.hub
  );
  crankHub.position.y = p.crankThickness + 0.07;
  crankHub.castShadow = true;
  crankPivot.add(crankHub);

  const driverCap = new THREE.Mesh(
    new THREE.CylinderGeometry(p.shaftR + 0.068, p.shaftR + 0.068, 0.08, 6),
    mats.chrome
  );
  driverCap.position.y = p.crankThickness + 0.16;
  driverCap.castShadow = true;
  crankPivot.add(driverCap);

  // Drive pin retaining nut on TOP of crank arm at (+r, 0)
  const pinTopNut = new THREE.Mesh(
    new THREE.CylinderGeometry(p.pinR * 0.95, p.pinR * 0.95, 0.075, 6),
    mats.chrome
  );
  pinTopNut.position.set(p.r, p.crankThickness + 0.042, 0);
  pinTopNut.castShadow = true;
  crankPivot.add(pinTopNut);

  const pinWasher = new THREE.Mesh(
    new THREE.CylinderGeometry(p.pinR * 1.25, p.pinR * 1.25, 0.025, 24),
    mats.brassFoot
  );
  pinWasher.position.set(p.r, p.crankThickness + 0.012, 0);
  crankPivot.add(pinWasher);

  // Subtle brass counterweight accent insert opposite pin
  const cw = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, p.crankThickness + 0.012, 24),
    mats.brassFoot
  );
  cw.position.set(-Math.min(0.66, Math.max(0.4, p.r * 0.34)), p.crankThickness * 0.5, 0);
  cw.castShadow = true;
  crankPivot.add(cw);

  // Invisible large hit cylinder on crank + pin for effortless drag-the-crank interaction!
  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 0.72, 16),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.set(p.r, 0.02, 0);
  crankPivot.add(hitMesh);

  crankLayer.add(crankPivot);
  root.add(crankLayer);
  explodedLayers.push({ group: crankLayer, baseY: p.crankBottomY, offsetY: 1.55 });

  // ---------------------------------------------------------------------------
  // 8. HARDENED STEEL DRIVE PIN + FREE-SPINNING BRONZE ROLLER SLEEVE
  // ---------------------------------------------------------------------------
  const pinLayer = new THREE.Group();
  pinLayer.position.set(driverOffsetX, 0, 0);
  const pinPivot = new THREE.Group();

  const rollerH = p.wheelThickness + 0.04;
  const rollerMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(p.pinR, p.pinR, rollerH, 28),
    mats.roller
  );
  rollerMesh.position.set(p.r, p.wheelBottomY + p.wheelThickness * 0.5, 0);
  rollerMesh.castShadow = true;
  pinPivot.add(rollerMesh);

  // Hardened steel inner pin shaft extending up into crank arm
  const pinCore = new THREE.Mesh(
    new THREE.CylinderGeometry(p.pinR * 0.56, p.pinR * 0.56, p.crankBottomY + 0.08 - p.wheelBottomY, 20),
    mats.chrome
  );
  pinCore.position.set(p.r, (p.crankBottomY + 0.08 + p.wheelBottomY) * 0.5, 0);
  pinCore.castShadow = true;
  pinPivot.add(pinCore);

  // Bottom circlip retaining cap under the roller
  const circlip = new THREE.Mesh(
    new THREE.CylinderGeometry(p.pinR * 0.88, p.pinR * 0.88, 0.032, 20),
    mats.chrome
  );
  circlip.position.set(p.r, p.wheelBottomY - 0.022, 0);
  pinPivot.add(circlip);

  // Subtle glowing indicator cap on pin top during engagement
  const pinHalo = new THREE.Mesh(
    new THREE.TorusGeometry(p.pinR * 1.15, 0.02, 10, 28),
    mats.activeGlow
  );
  pinHalo.rotation.x = Math.PI / 2;
  pinHalo.position.set(p.r, p.crankBottomY + p.crankThickness + 0.055, 0);
  pinPivot.add(pinHalo);

  pinLayer.add(pinPivot);
  root.add(pinLayer);
  explodedLayers.push({ group: pinLayer, baseY: 0, offsetY: 1.12 });

  // ---------------------------------------------------------------------------
  // 9. PHYSICS OVERLAYS (Pin path, Velocity vector arrow, Angular velocity arcs)
  // ---------------------------------------------------------------------------
  const overlays = new THREE.Group();

  // Pin circular orbit path (split: engagement arc in cyan, dwell arc in amber/purple)
  const orbitY = p.crankBottomY + p.crankThickness + 0.02;
  const engageArcGeo = new THREE.TorusGeometry(p.r, 0.015, 8, 64, p.exit - p.entry);
  const engageArc = new THREE.Mesh(
    engageArcGeo,
    new THREE.MeshBasicMaterial({ color: theme.accentEngaged, transparent: true, opacity: 0.78 })
  );
  engageArc.rotation.x = Math.PI / 2;
  // In math angles, pin orbits CCW: TorusGeometry in XY goes CCW from 0, after rotX=PI/2 it goes CW in XZ (which is math -theta!)
  // So invert by using scale.y = -1 before rotating or simply place curve points directly!
  const makeOrbitTube = (a0, a1, color, opacity, rad = 0.016) => {
    const pts = [];
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const a = a0 + (a1 - a0) * (i / segs);
      pts.push(new THREE.Vector3(driverOffsetX + p.r * Math.cos(a), orbitY, -p.r * Math.sin(a)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.Mesh(
      new THREE.TubeGeometry(curve, segs, rad, 8, false),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity })
    );
  };
  overlays.add(engageArc); // remove unused
  overlays.remove(engageArc);
  engageArcGeo.dispose();

  const pinEngagePath = makeOrbitTube(p.entry, p.exit, theme.accentEngaged, 0.72, 0.014);
  const pinDwellPath = makeOrbitTube(p.exit, p.entry + TAU, theme.accentDriver, 0.34, 0.009);
  overlays.add(pinEngagePath, pinDwellPath);

  // Subtle engagement window wedge lines on deck showing exact tangent entry/exit
  const makeRadialLine = (ox, a, len, y, color, opacity) => {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(ox, y, 0),
      new THREE.Vector3(ox + len * Math.cos(a), y, -len * Math.sin(a)),
    ]);
    return new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  };
  overlays.add(makeRadialLine(driverOffsetX, p.entry, p.r * 1.16, 0.132, theme.accentEngaged, 0.65));
  overlays.add(makeRadialLine(driverOffsetX, p.exit, p.r * 1.16, 0.132, theme.accentEngaged, 0.65));

  // Dynamic 3D velocity vector arrows (hidden/shown with Vectors toggle)
  const vectorsGroup = new THREE.Group();
  const pinVelArrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(driverOffsetX + p.r, orbitY + 0.04, 0),
    0.8,
    theme.accentDriver,
    0.2,
    0.11
  );
  vectorsGroup.add(pinVelArrow);

  const wheelVelArrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(wheelOffsetX + p.wheelR * 0.72, p.wheelTopY + 0.25, 0),
    0.8,
    theme.accentEngaged,
    0.22,
    0.12
  );
  vectorsGroup.add(wheelVelArrow);
  overlays.add(vectorsGroup);

  root.add(overlays);

  // Set X-Ray / Cutaway toggle helper
  function setXray(enabled) {
    for (const m of xrayable) {
      if (enabled) {
        m.transparent = true;
        m.opacity = m === mats.deck ? 0.34 : 0.44;
        m.depthWrite = false;
      } else {
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
      }
      m.needsUpdate = true;
    }
  }

  // Update visual pose every animation frame
  function updatePose(theta, k, explodedAmount, showPath, showVectors, reverse) {
    wheelPivot.rotation.y = k.wheelAngleMath;
    lockPivot.rotation.y = theta;
    crankPivot.rotation.y = theta;
    pinPivot.rotation.y = theta;

    // Spin ball bearing cages slightly in sync with shafts!
    wheelBearing.ballsGroup.rotation.y = k.wheelAngleMath * 0.45;
    driverBearing.ballsGroup.rotation.y = theta * 0.45;
    dialKnob.rotation.y = -theta * 0.25;

    // Exploded view interpolation
    for (const layer of explodedLayers) {
      layer.group.position.y = layer.baseY + layer.offsetY * explodedAmount;
    }

    // Highlight active slot walls during engagement, and concave locking arc during dwell
    for (let i = 0; i < slotGlows.length; i++) {
      slotGlows[i].visible = k.engaged && i === k.activeSlot;
    }
    for (let i = 0; i < lockArcGlows.length; i++) {
      lockArcGlows[i].visible = !k.engaged && i === k.lockArcIndex;
    }
    lockRimGlow.visible = !k.engaged;
    pinHalo.material = k.engaged ? mats.activeGlow : mats.dwellGlow;

    // Overlays
    pinEngagePath.visible = showPath;
    pinDwellPath.visible = showPath;
    overlays.children[2].visible = showPath;
    overlays.children[3].visible = showPath;

    vectorsGroup.visible = showVectors;
    if (showVectors) {
      const dirSign = reverse ? -1 : 1;
      // Driver pin tangent velocity vector in XZ plane
      const px = driverOffsetX + p.r * Math.cos(theta);
      const pz = -p.r * Math.sin(theta);
      const tx = -Math.sin(theta) * dirSign;
      const tz = -Math.cos(theta) * dirSign;
      pinVelArrow.position.set(px, orbitY + 0.08 + explodedAmount * 1.55, pz);
      pinVelArrow.setDirection(new THREE.Vector3(tx, 0, tz).normalize());
      pinVelArrow.setLength(0.72, 0.18, 0.1);
      pinVelArrow.setColor(k.engaged ? theme.accentEngaged : theme.accentDriver);

      // Geneva wheel angular velocity vector at rim radius
      const activeSlotA = k.wheelAngleMath + k.activeSlot * 2 * p.gamma;
      if (k.engaged && k.omegaRatio > 0.04) {
        wheelVelArrow.visible = true;
        const vr = p.wheelR * 0.72;
        const wx = wheelOffsetX + vr * Math.cos(activeSlotA);
        const wz = -vr * Math.sin(activeSlotA);
        // Wheel rotates CW (negative math angle) when dirSign = +1!
        const wtx = Math.sin(activeSlotA) * dirSign;
        const wtz = Math.cos(activeSlotA) * dirSign;
        wheelVelArrow.position.set(wx, p.wheelTopY + 0.12 + explodedAmount * 0.72, wz);
        wheelVelArrow.setDirection(new THREE.Vector3(wtx, 0, wtz).normalize());
        const len = Math.min(1.65, 0.35 + k.omegaRatio * 0.42);
        wheelVelArrow.setLength(len, 0.2, 0.11);
      } else {
        wheelVelArrow.visible = false;
      }
    }
  }

  function dispose() {
    root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) {
          if (m.map) m.map.dispose();
          if (m.bumpMap) m.bumpMap.dispose();
          if (m.roughnessMap) m.roughnessMap.dispose();
          m.dispose();
        }
      }
    });
  }

  return {
    root,
    updatePose,
    setXray,
    dispose,
    hitTargets: [crankMesh, rollerMesh, hitMesh],
    driverOffsetX,
    wheelOffsetX,
    crankPlaneY: p.crankBottomY + p.crankThickness * 0.5,
  };
}
