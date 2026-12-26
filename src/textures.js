import * as THREE from 'three';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Deterministic pseudo-random generator for consistent procedural textures.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Radial lathe-turned brushed metal texture (great for Geneva wheel, locking disc, hubs).
 */
export function createRadialBrushedMaps(size = 512, seed = 42) {
  const rand = mulberry32(seed);
  const bumpCanvas = makeCanvas(size, size);
  const ctx = bumpCanvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Fine concentric CNC lathe grooves
  for (let r = 4; r < size * 0.72; r += 1) {
    const shade = Math.floor(110 + (rand() - 0.5) * 44 + Math.sin(r * 0.35) * 8);
    ctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    ctx.lineWidth = 0.8 + rand() * 0.6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle anisotropic brightness lobes
  const roughCanvas = makeCanvas(size, size);
  const rctx = roughCanvas.getContext('2d');
  rctx.drawImage(bumpCanvas, 0, 0);
  const grad = rctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, 'rgba(255,255,255,0.12)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0.12)');
  rctx.fillStyle = grad;
  rctx.fillRect(0, 0, size, size);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  return { bumpMap, roughnessMap };
}

/**
 * Linear brushed aluminum texture (for machined deck plate & crank arm).
 */
export function createLinearBrushedMaps(size = 512, seed = 101) {
  const rand = mulberry32(seed);
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const v = Math.floor(114 + (rand() - 0.5) * 38);
    ctx.strokeStyle = `rgba(${v},${v},${v},0.85)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();
  }
  for (let i = 0; i < 600; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const len = 30 + rand() * 160;
    const v = Math.floor(85 + rand() * 90);
    ctx.strokeStyle = `rgba(${v},${v},${v},0.28)`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.stroke();
  }

  const bumpMap = new THREE.CanvasTexture(c);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;
  return { bumpMap };
}

/**
 * Procedural exhibition plinth texture: walnut wood, honed slate, or dark basalt.
 */
export function createPlinthTexture(type = 'walnut') {
  const size = 512;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const bc = makeCanvas(size, size);
  const bctx = bc.getContext('2d');
  const rand = mulberry32(type === 'walnut' ? 7 : type === 'slate' ? 19 : 31);

  if (type === 'walnut') {
    ctx.fillStyle = '#3b2416';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y++) {
      const wave = Math.sin(y * 0.045) * 14 + Math.sin(y * 0.13) * 5;
      const t = 0.5 + 0.5 * Math.sin((y + wave) * 0.09);
      const r = Math.floor(46 + t * 44 + (rand() - 0.5) * 10);
      const g = Math.floor(26 + t * 25 + (rand() - 0.5) * 7);
      const b = Math.floor(15 + t * 14 + (rand() - 0.5) * 5);
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      for (let x = 0; x <= size; x += 32) {
        const dy = Math.sin(x * 0.012 + y * 0.015) * 2.2;
        ctx.lineTo(x, y + dy);
      }
      ctx.stroke();

      const bv = Math.floor(105 + t * 45 + (rand() - 0.5) * 14);
      bctx.strokeStyle = `rgb(${bv},${bv},${bv})`;
      bctx.beginPath();
      bctx.moveTo(0, y + 0.5);
      bctx.lineTo(size, y + 0.5);
      bctx.stroke();
    }
    // Fine dark wood pores
    for (let i = 0; i < 1600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const l = 8 + rand() * 34;
      ctx.strokeStyle = `rgba(22,12,6,${0.18 + rand() * 0.25})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + l, y + (rand() - 0.5) * 1.4);
      ctx.stroke();
    }
  } else {
    // Honed slate or dark basalt stone
    const base = type === 'slate' ? [28, 30, 42] : [26, 26, 29];
    ctx.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rad = 1 + rand() * 14;
      const d = (rand() - 0.5) * 18;
      ctx.fillStyle = `rgba(${base[0] + d},${base[1] + d},${base[2] + d},0.16)`;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();

      const bd = Math.floor(128 + d * 2.5);
      bctx.fillStyle = `rgba(${bd},${bd},${bd},0.22)`;
      bctx.beginPath();
      bctx.arc(x, y, rad * 0.8, 0, Math.PI * 2);
      bctx.fill();
    }
    // Subtle mineral veins
    for (let v = 0; v < 8; v++) {
      let x = rand() * size;
      let y = rand() * size;
      ctx.strokeStyle = type === 'slate' ? 'rgba(130,145,190,0.08)' : 'rgba(220,165,120,0.07)';
      ctx.lineWidth = 0.8 + rand() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 14; s++) {
        x += (rand() - 0.35) * 55;
        y += (rand() - 0.5) * 28;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 1.2);
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 1.2);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

/**
 * Crisp laser-engraved radial degree protractor dial texture for the deck plate.
 */
export function createProtractorTexture({
  accent = '#67e8f9',
  secondary = '#9ca3af',
  label = 'OUTPUT',
  engageStartDeg = null,
  engageEndDeg = null,
  slots = null,
  isDriver = false,
} = {}) {
  const size = 1024;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.455;

  ctx.clearRect(0, 0, size, size);

  // Subtle translucent ring backdrop
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R - 30, 0, Math.PI * 2);
  ctx.stroke();

  // Engagement arc highlight on driver protractor
  if (isDriver && engageStartDeg !== null && engageEndDeg !== null) {
    // Remember: in math plane theta=0 is +X, CCW; on PlaneGeometry rotated -PI/2 around X:
    // canvas +X -> world +X, canvas +Y -> world +Z (which is math -Y!).
    // So math angle `th` maps to canvas angle `-th`!
    const a1 = -(engageStartDeg * Math.PI) / 180;
    const a2 = -(engageEndDeg * Math.PI) / 180;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 18, a2, a1, false);
    ctx.stroke();

    ctx.globalAlpha = 0.25;
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 18, a1, a2 + Math.PI * 2, false);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Slot index tick markers on output protractor
  if (!isDriver && slots) {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    for (let i = 0; i < slots; i++) {
      const a = (i * Math.PI * 2) / slots;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (R - 30), cy + Math.sin(a) * (R - 30));
      ctx.lineTo(cx + Math.cos(a) * (R + 4), cy + Math.sin(a) * (R + 4));
      ctx.stroke();
    }
  }

  // Degree graduations every 5° / 15° / 45°
  for (let d = 0; d < 360; d += 5) {
    const rad = -(d * Math.PI) / 180;
    const major = d % 45 === 0;
    const mid = d % 15 === 0;
    const inner = major ? R - 26 : mid ? R - 18 : R - 11;
    ctx.strokeStyle = major ? accent : secondary;
    ctx.globalAlpha = major ? 0.9 : mid ? 0.55 : 0.3;
    ctx.lineWidth = major ? 3 : mid ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * inner, cy + Math.sin(rad) * inner);
    ctx.lineTo(cx + Math.cos(rad) * R, cy + Math.sin(rad) * R);
    ctx.stroke();

    if (major) {
      // Avoid crowding between Output dial (right seam: 0/45/315) and Driver dial (left seam: 135/180/225)
      if (!isDriver && (d === 45 || d === 315)) continue;
      if (isDriver && (d === 135 || d === 225)) continue;
      const tr = R - 50;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = d === 0 || d === 180 ? accent : '#d7dde8';
      ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${d}°`, cx + Math.cos(rad) * tr, cy + Math.sin(rad) * tr);
    }
  }

  ctx.globalAlpha = 0.8;
  ctx.fillStyle = accent;
  ctx.font = '700 20px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, cx, cy + R * 0.63);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Engraved brushed-brass exhibition nameplate on front of the wooden/stone plinth.
 */
export function createPlaqueTexture(N, theme) {
  const w = 1024;
  const h = 220;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rand = mulberry32(55);

  ctx.fillStyle = theme.plaqueBg;
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal brushed sheen
  for (let y = 0; y < h; y += 2) {
    const a = 0.02 + rand() * 0.035;
    ctx.fillStyle = `rgba(255,240,210,${a})`;
    ctx.fillRect(0, y, w, 1);
  }

  // Engraved double border
  ctx.strokeStyle = theme.plaqueInk;
  ctx.globalAlpha = 0.78;
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(24, 24, w - 48, h - 48);
  ctx.globalAlpha = 1;

  // Corner rivet dots
  const corners = [
    [36, 36],
    [w - 36, 36],
    [36, h - 36],
    [w - 36, h - 36],
  ];
  for (const [rx, ry] of corners) {
    ctx.fillStyle = theme.plaqueInk;
    ctx.beginPath();
    ctx.arc(rx, ry, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(rx + 1.5, ry + 1.5, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const indexDeg = (360 / N).toFixed(N === 8 ? 1 : 0);
  const dwellPct = (100 - (180 - 360 / N) / 3.6).toFixed(1).replace(/\.0$/, '');

  ctx.fillStyle = theme.plaqueInk;
  ctx.textAlign = 'center';
  ctx.font = '700 44px Georgia, "Times New Roman", serif';
  ctx.fillText('GENEVA DRIVE MECHANISM', w / 2, 92);

  ctx.globalAlpha = 0.85;
  ctx.font = '600 22px Inter, system-ui, sans-serif';
  ctx.fillText(
    `${N}-SLOT EXTERNAL MALTESE CROSS  ·  ${indexDeg}° INDEX  ·  ${dwellPct}% DWELL`,
    w / 2,
    142
  );

  ctx.globalAlpha = 0.55;
  ctx.font = '500 16px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('INTERMITTENT ROTARY MOTION DEMONSTRATOR', w / 2, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Radial studio floor texture for subtle museum pedestal ground contact.
 */
export function createFloorTexture() {
  const size = 512;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  g.addColorStop(0, '#2a2f3a');
  g.addColorStop(0.55, '#171a22');
  g.addColorStop(1, '#0b0d12');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Very subtle architectural studio grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.032)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= size; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
