import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

// Simple 3-peak imperial crown SDF (for Red Joker / Landlord cap motif)
function inCrown(x, y) {
  if (y < -0.22 || y > 0.24) return false;
  if (y > 0.14 && Math.abs(x) < 0.30) return true; // base band
  if (y >= -0.06 && y <= 0.14) {
    const halfW = 0.28 + (y - 0.14) * -0.14;
    if (Math.abs(x) < halfW) return true;
  }
  // Center peak
  if (Math.abs(x) < (y + 0.22) * 0.48 && y >= -0.22 && y <= 0.02) return true;
  // Left & right peaks
  if (Math.abs(x + 0.22) < (y + 0.16) * 0.45 && y >= -0.16 && y <= 0.04) return true;
  if (Math.abs(x - 0.22) < (y + 0.16) * 0.45 && y >= -0.16 && y <= 0.04) return true;
  // Peak pearls
  if (Math.hypot(x, y + 0.21) < 0.055) return true;
  if (Math.hypot(x + 0.23, y + 0.15) < 0.048) return true;
  if (Math.hypot(x - 0.23, y + 0.15) < 0.048) return true;
  return false;
}

// 4-point star SDF (for Black Joker accent)
function inStar4(x, y, r) {
  const ax = Math.abs(x), ay = Math.abs(y);
  return (ax + ay < r) && (Math.pow(ax / r, 0.58) + Math.pow(ay / r, 0.58) < 1.0);
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x34, 0x57, 0x47];      // Deep pine felt
  const bgDark = [0x22, 0x3b, 0x30];  // Vignette
  const cardBack = [0x2f, 0x48, 0x58];// Slate blue small joker card
  const cardFront = [0xfb, 0xf9, 0xf4];// Ivory card
  const border = [0xc9, 0xc0, 0xae];
  const gold = [0xd4, 0x9b, 0x35];
  const red = [0xb8, 0x32, 0x27];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.55,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.55,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.55
          ];

          // Back tilted card (Small Joker slate card with pale star)
          const [bx, by] = rot(u, v, 0.42, 0.52, -14);
          const dBack = roundedRect(bx, by, 0.42, 0.52, 0.21, 0.29, 0.04);
          if (dBack < 0) {
            col = dBack > -0.014 ? [0xe8, 0xe2, 0xd4] : cardBack;
            if (inStar4(bx - 0.34, by - 0.35, 0.095)) col = [0xe8, 0xe2, 0xd4];
          }

          // Front upright card (Big Joker / Landlord Crown)
          const [fx, fy] = rot(u, v, 0.56, 0.49, 7);
          const dFrontShadow = roundedRect(fx - 0.016, fy - 0.02, 0.56, 0.49, 0.22, 0.30, 0.042);
          if (dFrontShadow < 0 && roundedRect(fx, fy, 0.56, 0.49, 0.22, 0.30, 0.042) >= 0) {
            col = [col[0] * 0.62, col[1] * 0.62, col[2] * 0.62];
          }
          const dFront = roundedRect(fx, fy, 0.56, 0.49, 0.22, 0.30, 0.042);
          if (dFront < 0) {
            col = dFront > -0.013 ? border : cardFront;
            const cpx = (fx - 0.56) / 0.46;
            const cpy = (fy - 0.50) / 0.46;
            if (inCrown(cpx, cpy)) col = cpy > 0.14 ? gold : red;
            // Corner diamonds
            if (inStar4(fx - 0.42, fy - 0.27, 0.048)) col = red;
            if (inStar4(fx - 0.70, fy - 0.71, 0.048)) col = red;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated icons: 180, 192, 512');
