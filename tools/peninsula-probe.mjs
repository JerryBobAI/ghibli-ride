// 半岛地形项数值探针：复制 world.js heightAt 的完整数学（不依赖 three），
// 验证 ①台面 20m ②崖头 s=124 后陡落 ③庄园丘(96m)被 grow 段削成什么样。
// estateGroundAt/estateSkirtAt 对北湖庄区域恒返回 null/0，探针里按此近似。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smoothstep = (x, min, max) => {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
};

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm(x, y, oct = 4) {
  let s = 0, amp = 0.5, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) { s += vnoise(x * f, y * f) * amp; tot += amp; amp *= 0.5; f *= 2.03; }
  return s / tot;
}

const ISLE = 3800, WATER_Y = 0, PLATEAU_Y = 152;
const LAKE = { x: -1500, z: 1000 };
const VALLEY = { x: 5450, z: -650 };
const VLAKE = { x: 5620, z: -410 };
const WEST = { x: -5410, z: 650 };
const WHILL = { x: -5210, z: 590 };
const COMO = { x: 550, z: -5560 };
const CVILLA = { x: 620, z: -5960 };
const CHILL = { x: 620, z: -6480 };
const VGAP_A = 3.02;
const RIVER = [
  [2350, -1750], [1550, -900], [1180, -100], [820, 900],
  [-100, 1560], [-950, 1400], [-1500, 1050],
];

const PD_U = (() => {
  const dx = COMO.x - CVILLA.x, dz = COMO.z - CVILLA.z;
  const l = Math.hypot(dx, dz);
  return { ux: dx / l, uz: dz / l };
})();
function penST(x, z) {
  const px = x - CVILLA.x, pz = z - CVILLA.z;
  return [px * PD_U.ux + pz * PD_U.uz, px * PD_U.uz - pz * PD_U.ux];
}
function stW(s, t) { // 逆映射：s/t → 世界坐标
  return { x: CVILLA.x + s * PD_U.ux + t * PD_U.uz, z: CVILLA.z + s * PD_U.uz - t * PD_U.ux };
}

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function riverDist(x, z) {
  let d = 1e9;
  for (let i = 0; i < RIVER.length - 1; i++) {
    d = Math.min(d, segDist(x, z, RIVER[i][0], RIVER[i][1], RIVER[i + 1][0], RIVER[i + 1][1]));
  }
  return d;
}

function heightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = 72
    + (fbm(x * 0.00070 + 13.2, z * 0.00070 - 4.7, 4) - 0.5) * 175
    + (fbm(x * 0.00190 - 7.1, z * 0.00190 + 2.3, 4) - 0.5) * 66
    + (fbm(x * 0.00520 + 3.4, z * 0.00520 - 8.8, 4) - 0.5) * 26
    + (fbm(x * 0.01400, z * 0.01400, 3) - 0.5) * 8;
  const hw = 1 - smoothstep(r, 760, 1560);
  const prof = PLATEAU_Y - 96 * smoothstep(r, 170, 980)
    + (fbm(x * 0.0062, z * 0.0062, 3) - 0.5) * 34
    + (fbm(x * 0.0145 + 4.4, z * 0.0145 - 1.9, 2) - 0.5) * 11;
  h = h * (1 - hw) + prof * hw;
  h += (PLATEAU_Y - h) * (1 - smoothstep(r, 170, 300));
  h = 8 + Math.log(1 + Math.exp((h - 8) / 10)) * 10;
  const lakeD = Math.hypot(x - LAKE.x, z - LAKE.z)
    * (0.80 + 0.40 * fbm(x * 0.0026 + 3.3, z * 0.0026 - 7.1, 3));
  const lb = 1 - smoothstep(lakeD, 380, 1150);
  h = h * (1 - lb) + -40 * lb;
  const rw = 280 * (0.68 + 0.64 * fbm(x * 0.0040 + 1.7, z * 0.0040 + 5.3, 2));
  const rb = Math.exp(-Math.pow(riverDist(x, z) / rw, 2));
  h = h * (1 - rb) + -30 * rb;
  const vd = Math.hypot(x - VALLEY.x, z - VALLEY.z);
  if (vd < 1750) {
    let vh = 34
      + (fbm(x * 0.0016 + 31.4, z * 0.0016 + 17.8, 4) - 0.5) * 52
      + (fbm(x * 0.0061 - 12.9, z * 0.0061 - 3.3, 3) - 0.5) * 18;
    const vld = Math.hypot(x - VLAKE.x, z - VLAKE.z)
      * (0.80 + 0.40 * fbm(x * 0.0026 + 8.8, z * 0.0026 + 4.1, 3));
    const vlb = 1 - smoothstep(vld, 300, 760);
    vh = vh * (1 - vlb) + -34 * vlb;
    const vw = 1 - smoothstep(vd, 1300, 1750);
    h = h * (1 - vw) + vh * vw;
  }
  const wd = Math.hypot(x - WEST.x, z - WEST.z);
  if (wd < 1650) {
    let wh = 26
      + (fbm(x * 0.0015 + 7.2, z * 0.0015 - 2.4, 4) - 0.5) * 40
      + (fbm(x * 0.0058 + 4.4, z * 0.0058 + 9.1, 3) - 0.5) * 16;
    const hd = Math.hypot(x - WHILL.x, z - WHILL.z)
      * (0.90 + 0.20 * fbm(x * 0.0034 - 6.6, z * 0.0034 + 2.8, 3));
    const hillTop = 152 + (fbm(x * 0.02, z * 0.02, 2) - 0.5) * 4;
    const hw = 1 - smoothstep(hd, 110, 330);
    wh = wh * (1 - hw) + hillTop * hw;
    const ww = 1 - smoothstep(wd, 1250, 1650);
    h = h * (1 - ww) + wh * ww;
  }
  const cd = Math.hypot(x - COMO.x, z - COMO.z);
  if (cd < 1650) {
    let ch = 24
      + (fbm(x * 0.0015 - 9.4, z * 0.0015 + 5.7, 4) - 0.5) * 40
      + (fbm(x * 0.0057 + 2.2, z * 0.0057 - 7.5, 3) - 0.5) * 16;
    const cld = Math.hypot(x - COMO.x, z - COMO.z)
      * (0.82 + 0.36 * fbm(x * 0.0026 - 3.9, z * 0.0026 + 6.2, 3));
    const clb = 1 - smoothstep(cld, 300, 640);
    ch = ch * (1 - clb) + -30 * clb;
    const vdd = Math.hypot(x - CVILLA.x, z - CVILLA.z)
      * (0.90 + 0.20 * fbm(x * 0.0033 + 8.1, z * 0.0033 - 1.6, 3));
    const vtop = 96 + (fbm(x * 0.02 + 5.5, z * 0.02 - 4.4, 2) - 0.5) * 4;
    const vhw = 1 - smoothstep(vdd, 90, 300);
    ch = ch * (1 - vhw) + vtop * vhw;
    { // 半岛项（与 world.js 逐字一致）
      const [ps, pt] = penST(x, z);
      if (ps > -150 && ps < 280 && Math.abs(pt) < 200) {
        const halfW = 44 + 26 * (1 - smoothstep(ps, 10, 130));
        const lat = Math.exp(-Math.pow(Math.max(0, Math.abs(pt) - halfW) / 22, 2));
        const grow = smoothstep(ps, -140, -60);
        const cap = lat * grow;
        if (cap > 0.004) ch = ch + (20 - ch) * cap;
        const cliff = smoothstep(ps, 124, 214) * lat * grow;
        if (cliff > 0.004) ch = ch + (-34 - ch) * cliff;
        const sea = smoothstep(ps, 30, 60) * (1 - smoothstep(ps, 200, 280));
        const skirt = smoothstep(Math.abs(pt), halfW - 8, halfW + 18);
        if (sea * skirt > 0.004) ch = ch + (-32 - ch) * sea * skirt;
      }
    }
    const hdd = Math.hypot(x - CHILL.x, z - CHILL.z)
      * (0.90 + 0.20 * fbm(x * 0.0034 - 5.2, z * 0.0034 + 3.7, 3));
    const htop = 150 + (fbm(x * 0.02 - 1.1, z * 0.02 + 2.9, 2) - 0.5) * 4;
    const hwv = 1 - smoothstep(hdd, 85, 300);
    ch = ch * (1 - hwv) + htop * hwv;
    const cw = 1 - smoothstep(cd, 1250, 1650);
    h = h * (1 - cw) + ch * cw;
  }
  return h;
}

// ── 1) 沿脊剖面 t=0 ──────────────────────────────────────────
console.log('== 脊线剖面 t=0（s: -220 → 300） ==');
console.log('s     worldX  worldZ   h       备注');
for (let s = -220; s <= 300; s += 10) {
  const { x, z } = stW(s, 0);
  const h = heightAt(x, z);
  const tag = s === 0 ? '←CVILLA丘心' : s === 58 ? '←dc/deckY(台面)' : s === 124 ? '←崖头' : '';
  console.log(`${String(s).padStart(4)}  ${x.toFixed(0).padStart(6)}  ${z.toFixed(0).padStart(6)}  ${h.toFixed(1).padStart(6)}  ${tag}`);
}

// ── 2) 横向剖面 s=0 与 s=80 ─────────────────────────────────
for (const ss of [0, 80]) {
  console.log(`\n== 横向剖面 s=${ss}（t: -120 → 120） ==`);
  for (let t = -120; t <= 120; t += 15) {
    const { x, z } = stW(ss, t);
    console.log(`t=${String(t).padStart(4)}  h=${heightAt(x, z).toFixed(1)}`);
  }
}

// ── 3) 半岛侧缘宽度检查：s=60/100 处 lat=0.5 的 t ────────────
console.log('\n== 半岛有效半宽（h 降到台面±2m 的 |t| 最大值） ==');
for (const ss of [40, 80, 120, 150]) {
  let edge = 0;
  for (let t = 0; t <= 160; t += 2) {
    const { x, z } = stW(ss, t);
    if (heightAt(x, z) > 2) edge = t;
  }
  console.log(`s=${ss}  半宽≈${edge}m`);
}
