// 城堡庄园外景构建器：一整块平台、主宅、独立建筑、院子、院墙、道路。
// 所有几何进一个顶点色批次；随机只走 erng，不碰 world.js 的 vrng。
import * as THREE from 'three';
import {
  SITE, ROT_Y, ESTATE_Y, siteToWorld, worldToSite, BUILDINGS, DOORS, ROADS,
  TERRACES, ENTRY_STAIR, COURTYARD, FOUNTAIN, PERGOLA, BENCHES,
  FRUIT_TREES, GUEST_COTTAGE, DOG_RUN, PLAYGROUND, HEDGES,
  GARDEN_BEDS, estateBlocked,
  estateTopAtSite, estateContains, estateRoomAt, estateFloorAt, slideAlongWalls,
  WALL_T, BUILDING_OPENINGS,
} from './estate-data.js?v=20261200';
import { buildPoodle } from './estate-dog.js?v=20261200';

const TAU = Math.PI * 2;
const SPHERE = new THREE.SphereGeometry(1, 7, 5);

// ── 狗舍角的 Canvas 程序纹理 ─────────────────────────────────────
// 搬自外部 artifact「阳光花园里的奶油贵宾犬」的狗屋/乡村小屋/庭院树一套
// 手绘质感材质。随机只走下面这个固定 seed 的 mulberry32——不碰 buildEstate
// 的 erng，也不碰 world 的 vrng：纹理是构建期一次性产物，seed 相同每次
// 构建像素级一致，主世界的森林/云布局一根汗毛都不会动。
function doghouseRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dogTex(canvas, repeat = false) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  return tex;
}

// 暖木横向木板：底色填充 + 每板木纹贝塞尔 + 板缝压暗/高光
function dogWoodPlankTexture(size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b98854';
  ctx.fillRect(0, 0, size, size);
  const rand = doghouseRng(301);
  const planks = 8;
  const plankH = size / planks;
  for (let p = 0; p < planks; p++) {
    const y0 = p * plankH;
    const tone = (rand() - 0.5) * 18;
    ctx.fillStyle = `rgb(${Math.round(186 + tone)}, ${Math.round(136 + tone * 0.8)}, ${Math.round(82 + tone * 0.6)})`;
    ctx.fillRect(0, y0, size, plankH);
    for (let i = 0; i < 34; i++) {
      const ly = y0 + rand() * plankH;
      ctx.strokeStyle = `rgba(98, 62, 30, ${0.08 + rand() * 0.14})`;
      ctx.lineWidth = 1 + rand() * 2.2;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.bezierCurveTo(size * 0.33, ly + (rand() - 0.5) * 5, size * 0.66, ly + (rand() - 0.5) * 5, size, ly);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(72, 46, 22, 0.55)';
    ctx.fillRect(0, y0, size, 3);
    ctx.fillStyle = 'rgba(245, 214, 168, 0.25)';
    ctx.fillRect(0, y0 + 3, size, 2);
  }
  return dogTex(canvas, true);
}

// 深棕爪印标志（狗屋山墙的透明贴片）
function dogPawPrintTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#5a3d28';
  ctx.beginPath();
  ctx.ellipse(size * 0.5, size * 0.64, size * 0.22, size * 0.17, 0, 0, Math.PI * 2);
  ctx.fill();
  const toes = [
    { x: 0.26, y: 0.42, rx: 0.08, ry: 0.105, rot: -0.35 },
    { x: 0.42, y: 0.30, rx: 0.085, ry: 0.115, rot: -0.12 },
    { x: 0.58, y: 0.30, rx: 0.085, ry: 0.115, rot: 0.12 },
    { x: 0.74, y: 0.42, rx: 0.08, ry: 0.105, rot: 0.35 },
  ];
  for (const t of toes) {
    ctx.save();
    ctx.translate(size * t.x, size * t.y);
    ctx.rotate(t.rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, size * t.rx, size * t.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  return dogTex(canvas);
}

// 瓦片人字顶：交错行圆角瓦 + 瓦缝描边
function dogShingleTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#6c5c52';
  ctx.fillRect(0, 0, size, size);
  const rand = doghouseRng(412);
  const rows = 8;
  const cols = 6;
  const rh = size / rows;
  const cw = size / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * cw + off;
      const tone = (rand() - 0.5) * 22;
      ctx.fillStyle = `rgb(${Math.round(112 + tone)}, ${Math.round(96 + tone * 0.85)}, ${Math.round(86 + tone * 0.7)})`;
      ctx.beginPath();
      ctx.roundRect(x + 1.5, r * rh + 1.5, cw - 3, rh - 3, 5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(40, 30, 26, 0.4)';
      ctx.stroke();
    }
  }
  return dogTex(canvas, true);
}

// 暖米黄灰泥墙（乡村小屋）：底色 + 大小圆斑揉出抹灰感
function dogStuccoTexture(size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#efe2c8';
  ctx.fillRect(0, 0, size, size);
  const rand = doghouseRng(718);
  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 4 + rand() * 24;
    const warm = rand() > 0.5 ? '230, 206, 168' : '255, 246, 228';
    ctx.fillStyle = `rgba(${warm}, ${0.06 + rand() * 0.08})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return dogTex(canvas, true);
}

// 红陶瓦顶（乡村小屋）：整排圆角瓦 + 深棕缝
function dogTerracottaTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#cf6d44';
  ctx.fillRect(0, 0, size, size);
  const rand = doghouseRng(995);
  for (let y = 0; y < size; y += 24) {
    for (let x = 0; x < size; x += 22) {
      const shift = (rand() - 0.5) * 26;
      ctx.fillStyle = `rgb(${208 + shift}, ${108 + shift * 0.6}, ${68 + shift * 0.4})`;
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, 20, 22, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110, 46, 22, 0.35)';
      ctx.stroke();
    }
  }
  const tex = dogTex(canvas, true);
  tex.repeat.set(3, 2);
  return tex;
}

export function buildEstate({ H, MAT, outlineMat, rng }) {
  const root = new THREE.Group();
  root.name = 'estate';
  const corner = siteToWorld(0, 0);
  root.position.set(corner.x, 0, corner.z);
  root.rotation.y = ROT_Y;

  const B = H.newBatch();
  const erng = rng.fork(12021);
  const { P, CLS } = H;
  const jit = (hex, amt = 0.08) => new THREE.Color(hex)
    .multiplyScalar(1 - amt / 2 + erng.range(0, amt)).getHex();
  const boxL = (w, h, d, x, y, z, color, rx = 0, rz = 0) =>
    H.box(B, w, h, d, x, y, z, 0, color, rx, rz);
  const plate = (w, d, x, y, top, thick, color) =>
    boxL(w, thick, d, x, top - thick / 2, y, color);
  const plane = (x, y) => siteToWorld(x, y);
  const groundAtSite = (x, y) => {
    const p = plane(x, y);
    return H.heightAt(p.x, p.z);
  };

  // 外墙：四片墙 + 门洞。原先每栋建筑是一整块实心盒子，人是进不去的；
  // 换成「洞口处断开、上面补过梁」的一圈墙之后，外观（色、描边、檐口、
  // 窗、屋顶）一点不变，中间空出来能走进去。墙厚统一 WALL_T。
  const wallShell = (b, y0, y1, color) => {
    const t = WALL_T;
    const sides = [
      { side: 'y0', along: 'x', fixed: b.y + t / 2, a0: b.x, a1: b.x + b.w },
      { side: 'y1', along: 'x', fixed: b.y + b.d - t / 2, a0: b.x, a1: b.x + b.w },
      { side: 'x0', along: 'z', fixed: b.x + t / 2, a0: b.y + t, a1: b.y + b.d - t },
      { side: 'x1', along: 'z', fixed: b.x + b.w - t / 2, a0: b.y + t, a1: b.y + b.d - t },
    ];
    const seg = (s, from, to, sy0, sy1) => {
      const len = to - from;
      if (len < 0.06 || sy1 - sy0 < 0.06) return;
      const mid = (from + to) / 2;
      const cy = (sy0 + sy1) / 2;
      if (s.along === 'x') boxL(len, sy1 - sy0, t, mid, cy, s.fixed, color);
      else boxL(t, sy1 - sy0, len, s.fixed, cy, mid, color);
    };
    for (const s of sides) {
      const origin = s.along === 'x' ? b.x : b.y;
      const list = (BUILDING_OPENINGS[b.id] || [])
        .filter((o) => o.side === s.side)
        .map((o) => ({
          lo: origin + o.at - o.w / 2,
          hi: origin + o.at + o.w / 2,
          top: Math.min(y0 + o.h, y1),
        }))
        .sort((p, q) => p.lo - q.lo);
      let cur = s.a0;
      for (const o of list) {
        const lo = Math.max(s.a0, o.lo);
        const hi = Math.min(s.a1, o.hi);
        if (hi <= lo) continue;
        seg(s, cur, lo, y0, y1);
        seg(s, lo, hi, o.top, y1);               // 过梁：洞口上沿到墙顶
        cur = Math.max(cur, hi);
      }
      seg(s, cur, s.a1, y0, y1);
    }
  };

  // 室内：木地板 + 顶棚 + 顶梁。原先屋里只有台基顶（深石色）和一层石带底面，
  // 四面墙吃不到太阳，只剩蓝灰天光——进门那一屏是一片冷灰雾，读不出「有顶有地」。
  // 这里只铺几何（地板/顶棚/梁），灯在主循环里：一盏跟着人走的暖色点光
  // （见 main.js 的 roomLamp），几何这边不引入光源。
  // 地板条数按短边 1.7m 一档，深浅交替，靠近看是板缝不是一整块色块。
  const insideFit = (b, floorY, ceilY) => {
    const t = WALL_T + 0.02;
    const x0 = b.x + t;
    const x1 = b.x + b.w - t;
    const y0 = b.y + t;
    const y1 = b.y + b.d - t;
    const w = x1 - x0;
    const d = y1 - y0;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const n = Math.max(2, Math.round(d / 1.7));
    const step = d / n;
    const lite = new THREE.Color(P.bark).multiplyScalar(1.22).getHex();
    H.setClass(CLS.wood);
    for (let i = 0; i < n; i++) {
      boxL(w, 0.06, step - 0.05, cx, floorY + 0.03, y0 + step * (i + 0.5),
        i % 2 ? P.bark : lite);
    }
    H.setClass(CLS.stone);
    boxL(w, 0.08, d, cx, ceilY - 0.04, cy, 0xe3ceac);
    // 顶梁压在天花板下面：屋里抬头是深色横梁，不是一块平整白板
    H.setClass(CLS.wood);
    const beams = Math.max(2, Math.round(Math.max(w, d) / 6));
    for (let i = 0; i < beams; i++) {
      const u = (i + 0.5) / beams;
      if (w >= d) boxL(0.34, 0.34, d - 0.2, x0 + w * u, ceilY - 0.26, cy, P.barkDark);
      else boxL(w - 0.2, 0.34, 0.34, cx, ceilY - 0.26, y0 + d * u, P.barkDark);
    }
  };

  function buildPlatforms() {
    H.setClass(CLS.ground);
    for (const t of TERRACES) {
      const d = t.y1 - t.y0;
      plate(SITE.w, d, SITE.w / 2, (t.y0 + t.y1) / 2, t.height + 0.02, 0.6,
        jit(P.meadowB, 0.03));
    }
  }

  function buildRetainingWalls() {
    H.setClass(CLS.stone);
    // 院子已压成一整块平台（ESTATE_Y），院内不再有台地内切墙；
    // 只剩外边界一圈挡墙兼院墙。

    // 外边界挡墙。这一圈是**填方**台地：实测左边界自然地面比台面低 8~12m，
    // 右边界低 1~11m，墙脚必须逐段下到 groundAtSite 以下，否则外侧会露出
    // 悬空的台板。门洞按 cuts 精确切开，不靠「整段跳过」。
    // 墙基要读**轮廓外**的自然地面：轮廓内 heightAt 一律返回台地标高，
    // 贴边采样会把 8~12m 的填方高差读成 0，整圈外墙悬空。
    const wallGroundAt = (axis, fixed, mid) => {
      const nx = axis === 'x' ? mid : (fixed === 0 ? -2 : SITE.w + 2);
      const ny = axis === 'x' ? (fixed === 0 ? -2 : SITE.d + 2) : mid;
      return groundAtSite(nx, ny) - 1.0;
    };
    // 墙身 + 压顶。整段一次建成：描边壳是按**每个盒子**放大 1.0015 倍画的，
    // 8m 一段一段建时相邻两段的壳各越界 1.2cm，交界面上就是一道竖向墨线，
    // 近看整面墙像拼接墙板。顶面等高时合并成一条就没有这排接缝了。
    const wallBody = (axis, fixed, s0, s1, top, gy) => {
      const run = s1 - s0;
      const mid = (s0 + s1) / 2;
      const h = Math.max(1.2, top - gy);
      const col = jit(P.stoneDeep, 0.05);
      if (axis === 'x') {
        boxL(run, h, 1.4, mid, gy + h / 2, fixed, col);
        boxL(run + 0.4, 0.3, 1.8, mid, top + 0.15, fixed, P.trim);
      } else {
        boxL(1.4, h, run, fixed, gy + h / 2, mid, col);
        boxL(1.8, 0.3, run + 0.4, fixed, top + 0.15, mid, P.trim);
      }
    };
    const edgeWall = (axis, fixed, from, to, topFn, gaps = []) => {
      // 院子已是单一平台，侧墙不再需要在 42/97 处断开（原台地交界）。
      const cuts = [from, to];
      for (const [g0, g1] of gaps) {
        if (g0 > from && g0 < to) cuts.push(g0);
        if (g1 > from && g1 < to) cuts.push(g1);
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c < cuts.length - 1; c++) {
        const ca = cuts[c];
        const cb = cuts[c + 1];
        if (cb - ca < 0.5) continue;
        if (gaps.some(([g0, g1]) => ca >= g0 && cb <= g1)) continue;
        // 每 8m 采一个墙脚点：墙身可以整段一条，但基脚要跟着草面逐段走。
        const n = Math.max(1, Math.ceil((cb - ca) / 8));
        const segs = [];
        for (let i = 0; i < n; i++) {
          const s0 = ca + (cb - ca) * (i / n);
          const s1 = ca + (cb - ca) * ((i + 1) / n);
          const mid = (s0 + s1) / 2;
          segs.push({ s0, s1, mid, gy: wallGroundAt(axis, fixed, mid), top: topFn(mid) });
        }
        const tops = segs.map((s) => s.top);
        // 顶面等高才合并；哪天 topFn 改成随位置变化，退回逐段（接缝回来，
        // 但墙顶跟着变才是对的）。
        if (Math.max(...tops) - Math.min(...tops) < 0.01) {
          wallBody(axis, fixed, ca, cb, tops[0],
            Math.min(...segs.map((s) => s.gy)));
        } else {
          for (const s of segs) wallBody(axis, fixed, s.s0, s.s1, s.top, s.gy);
        }
        for (const s of segs) {
          const mx = axis === 'x' ? s.mid : fixed;
          const my = axis === 'x' ? fixed : s.mid;
          const run = (s.s1 - s.s0) + 0.1;
          // 基脚：沿草面一道略外凸的石砌地基，露出草地约 1.2m。
          // 没有它，台地在下坡侧是十米高的挡墙、上坡侧却直接埋进草里，
          // 「院子垫在基座上」读不出来。逐段建——接缝落在两种石材的交界处，
          // 读起来是石砌缝，不是拼板线。
          const cf = jit(P.stoneWarm, 0.04);
          const fh = 2.2;
          if (axis === 'x') {
            boxL(run, fh, 1.8, mx, s.gy + fh / 2, my, cf);
            // 坡脚高大的填方墙：外侧每 12m 一道扶壁，给墙面一道硬节奏。
            const h = Math.max(1.2, s.top - s.gy);
            for (let bx = s.s0 + 6; h > 6 && bx < s.s1 - 2; bx += 12) {
              if (gaps.some(([g0, g1]) => bx > g0 - 1.5 && bx < g1 + 1.5)) continue;
              boxL(1.8, h, 1.0, bx, s.gy + h / 2, my + (fixed === 0 ? -1.2 : 1.2),
                jit(P.stoneDeep, 0.05));
            }
          } else {
            boxL(1.8, fh, run, mx, s.gy + fh / 2, my, cf);
          }
        }
      }
    };
    // 上边界：4m 挡土墙兼院墙，中间切 6.4m 主门洞（净宽同拱券 51.8..58.2）。
    edgeWall('x', 0, 0, SITE.w, () => ESTATE_Y + 3.7, [[51.8, 58.2]]);
    // 左右侧墙：台面以上 2.2m，墙脚贴地形下探；留服务门 / 车行口。
    edgeWall('z', 0, 0, SITE.d, () => ESTATE_Y + 2.2, [[126, 132]]);
    edgeWall('z', SITE.w, 0, SITE.d, () => ESTATE_Y + 2.2, [[126, 131]]);
    // 下边界：整块平台在坡脚是约 19m 填方，顶上加 1.5m 矮墙，院子仍能看出去。
    edgeWall('x', SITE.d, 0, SITE.w, () => ESTATE_Y + 1.5);
  }

  function buildGates() {
    H.setClass(CLS.stone);
    // 主门：6m 洞口 + 石拱 + 敞开的木门扇
    for (const x of [51, 59]) {
      boxL(1.6, 4.6, 1.6, x, ESTATE_Y + 2.3, 0, P.stoneWarm);
      boxL(2.0, 0.35, 2.0, x, ESTATE_Y + 4.7, 0, P.trim);
    }
    // 拱券用楔形块拼成环，洞口保持通透——能透过门看到里面的院子。
    const archRing = (cx, spring, span, thick, depth, z, color, n) => {
      const rr = span / 2 + thick / 2;
      for (let i = 0; i < n; i++) {
        const am = (Math.PI * (i + 0.5)) / n;
        const seg = 2 * rr * Math.sin(Math.PI / n / 2) + 0.05;
        boxL(seg, thick, depth, cx + Math.cos(am) * rr, spring + Math.sin(am) * rr, z,
          color, 0, am + Math.PI / 2);
      }
    };
    archRing(55, ESTATE_Y + 1.4, 6.4, 0.45, 1.0, -0.15, P.trim, 9);
    // 只放拱石环会在拱肩三角区露出天空。按环外缘（半径 3.65）逐层填实，
    // 从起拱线 ESTATE_Y+1.4 填到门墩压顶 ESTATE_Y+4.7。
    const SPRING = ESTATE_Y + 1.4;
    const R_OUT = 6.4 / 2 + 0.45;          // 环外缘半径 3.65
    const bands = 4;
    for (let i = 0; i < bands; i++) {
      const b0 = SPRING + (0.05 + i * 0.85);
      const b1 = b0 + 0.85;
      const yc = (b0 + b1) / 2;
      const half = Math.sqrt(Math.max(0, R_OUT * R_OUT - (b1 - SPRING) ** 2));
      const w = 55 - half - 51.8;          // 左肩：门墩内侧面 51.8 → 环外缘
      if (w > 0.05) {
        boxL(w, b1 - b0, 1.0, 51.8 + w / 2, yc, -0.15, P.stoneWarm);
        boxL(w, b1 - b0, 1.0, 58.2 - w / 2, yc, -0.15, P.stoneWarm);
      }
    }
    H.setClass(CLS.wood);
    boxL(0.2, 2.8, 2.6, 53.2, ESTATE_Y + 1.4, -0.8, P.barkDark);
    boxL(0.2, 2.8, 2.6, 56.8, ESTATE_Y + 1.4, -0.8, P.barkDark);

    // 左服务门：6m 切口、净宽 4.6m
    for (const y of [126, 132]) {
      boxL(1.4, 3.8, 1.4, 0, ESTATE_Y + 1.9, y, P.stoneWarm);
      boxL(1.8, 0.3, 1.8, 0, ESTATE_Y + 3.95, y, P.trim);
    }
    H.setClass(CLS.wood);
    boxL(1.2, 0.45, 5.6, 0, ESTATE_Y + 2.5, 129, P.barkDark);
    H.setClass(CLS.stone);

    // 右车行口：5m 洞口 + 木梁
    for (const y of [126, 131]) {
      boxL(1.4, 4.0, 1.4, SITE.w, ESTATE_Y + 2.0, y, P.stoneWarm);
    }
    H.setClass(CLS.wood);
    boxL(1.2, 0.5, 6.2, SITE.w, ESTATE_Y + 2.3, 128.5, P.barkDark);
    H.setClass(CLS.stone);
  }

  function buildRoads() {
    H.setClass(CLS.ground);
    for (const r of ROADS) {
      const base = ESTATE_Y + 0.22;
      const c = r.kind === 'stone' ? P.road : P.roadEdge;
      plate(r.x1 - r.x0, r.y1 - r.y0, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2,
        base, 0.12, jit(c, 0.05));
    }
    // 院子铺装
    const cy = COURTYARD;
    plate(cy.w, cy.d, cy.x + cy.w / 2, cy.y + cy.d / 2, ESTATE_Y + 0.10, 0.14,
      jit(P.stoneCool, 0.03));
  }

  function buildApproach() {
    H.setClass(CLS.stone);
    const steps = ENTRY_STAIR.steps;
    const dy = (ENTRY_STAIR.y1 - ENTRY_STAIR.y0) / steps;
    for (let i = 0; i < steps; i++) {
      const t = (i + 1) / steps;
      const top = ENTRY_STAIR.h0 + (ENTRY_STAIR.h1 - ENTRY_STAIR.h0) * t;
      // 从路侧 y0 铺到台地侧 y1，高度同向下坡。
      boxL(ENTRY_STAIR.width, 0.55, dy + 0.04,
        (ENTRY_STAIR.x0 + ENTRY_STAIR.x1) / 2, top - 0.275,
        ENTRY_STAIR.y0 + dy * (i + 0.5), P.stoneCool);
    }
    // 两侧矮栏板：跟着 1.7m 的坡度转，别做成一根水平长墙
    const dropE = ENTRY_STAIR.h0 - ENTRY_STAIR.h1;
    const rxE = Math.atan2(dropE, ENTRY_STAIR.y1 - ENTRY_STAIR.y0);
    for (const x of [ENTRY_STAIR.x0 - 0.4, ENTRY_STAIR.x1 + 0.4]) {
      boxL(0.8, 1.2, Math.hypot(ENTRY_STAIR.y1 - ENTRY_STAIR.y0, dropE) + 0.4, x,
        (ENTRY_STAIR.h0 + ENTRY_STAIR.h1) / 2 + 0.6,
        (ENTRY_STAIR.y0 + ENTRY_STAIR.y1) / 2, P.stoneDeep, rxE);
    }
    // 路旁灯：入口步道两侧各 6 盏
    H.setClass(CLS.wood);
    for (let i = 0; i < 12; i++) {
      const x = i % 2 ? 60 : 50;
      const y = -20 - Math.floor(i / 2) * 34;
      const gy = groundAtSite(x, y);
      H.cyl(B, 0.08, 0.12, 3.0, 6, x, gy + 1.5, y, P.barkDark);
      H.setClass(CLS.accent);
      H.addGeo(B, SPHERE, H.xf(x, gy + 3.1, y, 0, 0, 0, 0.22), P.gold);
      H.setClass(CLS.wood);
    }
    H.setClass(CLS.stone);
  }

  function buildMainHouse() {
    const b = BUILDINGS.find((v) => v.id === 'main');
    const x0 = b.x;
    const y0 = b.y;
    const w = b.w;
    const d = b.d;
    const cx = x0 + w / 2;
    const cy = y0 + d / 2;
    const base = ESTATE_Y;

    // 石造语言对齐城堡：台基 + 1F 高墙 + 层间石带 + 2F + 厚檐口 + 坡屋顶。
    // 层高按「宅邸」而非「谷仓」定：1F 净高 7.6m、2F 4.8m（原 6.1 / 3.7）。
    // 抬高的不只是数字——拱窗、隅石、厚檐口都要按这个高度重新排，
    // 否则旧比例贴在更高的墙面上会读成一排小窗口的仓库。
    const yP = base + 0.8;              // 室内地坪 = 1F 墙底
    const F1 = 7.6, F2 = 4.8, BAND = 0.35, CORN = 0.45, RISE = 6.6;
    const y1Top = yP + F1;              // base+8.4
    const y2Bot = y1Top + BAND;         // base+8.75
    const y2Top = y2Bot + F2;           // base+13.55
    const eave = y2Top + CORN;          // base+14.0
    const ridge = eave + RISE;          // base+19.8
    H.setClass(CLS.stone);
    boxL(w + 1.0, 0.8, d + 1.0, cx, base + 0.4, cy, P.stoneDeep);
    const wallC = jit(P.stoneWarm, 0.05);
    // 1F 是空心的：前后各开一个门洞，人能从正门进、从后门出。
    wallShell(b, yP, y1Top, wallC);
    boxL(w + 0.34, BAND, d + 0.34, cx, y1Top + BAND / 2, cy, P.trim);
    boxL(w, F2, d, cx, y2Bot + F2 / 2, cy, wallC);
    insideFit(b, b.floor, b.ceil);

    // 隅石：四角上下交错的浅色石块，是石造建筑最省的一笔「欧式」，
    // 让空白墙面有竖向收边，不再是一张平涂的米色板。
    const quoin = (xe, ze, ix, iz) => {
      for (let i = 0; ; i++) {
        const y = yP + 0.5 + i * 0.9;
        if (y + 0.4 > y2Top - 0.05) break;
        const len = i % 2 ? 0.72 : 1.16;
        const qc = i % 2 ? P.stoneCool : P.trim;
        boxL(0.24, 0.8, len, xe - ix * 0.11, y, ze + iz * (len / 2), qc);
        boxL(len, 0.8, 0.24, xe + ix * (len / 2), y, ze - iz * 0.11, qc);
      }
    };
    quoin(x0, y0, 1, 1);
    quoin(x0 + w, y0, -1, 1);
    quoin(x0, y0 + d, 1, -1);
    quoin(x0 + w, y0 + d, -1, -1);
    // 大厅两列柱 + 地毯：52×27 的空厅子只铺地板还是像仓库，
    // 柱列是「这是个大厅」最省的一条线索；地毯给出尺度参照（人能站在上面）。
    H.setClass(CLS.stone);
    for (const x of [39, 47, 63, 71]) {
      for (const y of [7.7, 32.3]) {
        boxL(0.8, F1 - 0.55, 0.8, x, yP + (F1 - 0.55) / 2, y, P.trim);
        boxL(1.06, 0.3, 1.06, x, yP + F1 - 0.2, y, P.trim);   // 柱头
        boxL(1.06, 0.22, 1.06, x, yP + 0.11, y, P.trim);      // 柱础
      }
    }
    H.setClass(CLS.ground);
    boxL(16, 0.04, 9, cx, base + 0.88, cy, 0x9c4f3a);
    boxL(14.6, 0.02, 7.6, cx, base + 0.91, cy, 0xc07a52);
    H.setClass(CLS.stone);
    boxL(w + 0.6, CORN, d + 0.6, cx, y2Top + CORN / 2, cy, P.trim);

    // 山墙：两坡之间的三角端墙。三棱柱，厚 0.4，只建两个三角端面
    // （斜面与底面被屋顶和墙体遮住）。各三角面用独立顶点，computeVertexNormals
    // 得到平法线；外端顶点按 -x 绕序、内端按 +x 绕序，正面朝外。
    const gable = (x, zc, halfZ, yEave, yRidge, thick, color) => {
      const gx0 = x - thick / 2;
      const gx1 = x + thick / 2;
      const z0 = zc - halfZ;
      const z1 = zc + halfZ;
      const p = [
        gx0, yEave, z0, gx0, yEave, z1, gx0, yRidge, zc,
        gx1, yEave, z0, gx1, yRidge, zc, gx1, yEave, z1,
      ];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.computeVertexNormals();
      H.setClass(CLS.stone);
      H.addGeo(B, g, new THREE.Matrix4(), color);
    };

    // 双坡屋顶：脊沿 x，脊高 eave+RISE（base+19.8），檐口 base+14.0。
    // 屋面加厚到 0.4 并把出檐放宽，与城堡塔楼的厚石檐一致。
    H.setClass(CLS.roof);
    const half = d / 2 + 1.2;
    const slabL = Math.hypot(half, RISE);
    const tilt = Math.atan2(RISE, half);
    for (const s of [-1, 1]) {
      boxL(w + 2.2, 0.4, slabL, cx, eave + RISE / 2, cy + s * half / 2,
        P.roofSlate, s * tilt);
    }
    boxL(w + 2.4, 0.7, 1.3, cx, ridge + 0.1, cy,
      new THREE.Color(P.roofSlate).multiplyScalar(0.84).getHex());
    // 屋面分缝：一整片灰泥板读不出坡，沿坡各压 5 道板缝线才有「石板瓦」的形态
    for (const s of [-1, 1]) {
      for (let k = 1; k <= 5; k++) {
        const t = k / 6;
        const y = eave + RISE * t + Math.cos(tilt) * 0.2;
        const z = cy + s * (half * (1 - t) + Math.sin(tilt) * 0.2);
        boxL(w + 2.2, 0.07, 0.18, cx, y, z,
          new THREE.Color(P.roofSlate).multiplyScalar(0.86).getHex(), s * tilt);
      }
    }

    // 两端山墙：底边落在檐口，顶点到屋脊，与墙同色
    for (const gx of [x0, x0 + w]) {
      gable(gx, cy, half, eave, ridge, 0.4, wallC);
    }

    // 两座烟囱：石柱 + 白石压顶。高度按「屋脊 +1.5m」算，脊一抬高就跟着长，
    // 固定高度会在更陡的屋面下被埋进去。
    H.setClass(CLS.stone);
    for (const x of [36, 74]) {
      boxL(2.0, RISE + 1.0, 2.0, x, eave + (RISE + 1.0) / 2 + 0.5, cy, P.stoneDeep);
      boxL(2.5, 0.4, 2.5, x, ridge + 1.7, cy, P.trim);
    }

    // 窗：一律换成城堡主堡那套「白石拱套 + 深玻璃 + 窗台」的拱窗。
    // 矩形窗是民居语言；拱窗 + 隅石 + 厚檐口才和山上的城堡是一家人。
    // 数量从每面六扇收到四扇、尺寸放大——「简约」靠减少元素，不靠缩小元素。
    const winArchZ = (x, zFace, dir, sill, ww, hh, color) => {
      const yS = base + sill;
      const ry = dir > 0 ? 0 : Math.PI;      // 朝 +y / -y 的墙面
      H.setClass(CLS.stone);
      H.addGeo(B, H.archGeo(ww + 0.46, hh + 0.46, 0.30),
        H.xf(x, yS, zFace + dir * 0.02, 0, ry), P.trim);
      H.setClass(CLS.accent);
      H.addGeo(B, H.archGeo(ww, hh, 0.40),
        H.xf(x, yS, zFace + dir * 0.02, 0, ry), color);
      H.setClass(CLS.stone);
      boxL(ww + 0.72, 0.2, 0.46, x, yS - 0.1, zFace + dir * 0.18, P.trim);
    };
    const winArchX = (z, xFace, dir, sill, ww, hh, color) => {
      const yS = base + sill;
      const ry = dir > 0 ? Math.PI / 2 : -Math.PI / 2;   // 朝 +x / -x 的墙面
      H.setClass(CLS.stone);
      H.addGeo(B, H.archGeo(ww + 0.46, hh + 0.46, 0.30),
        H.xf(xFace + dir * 0.02, yS, z, 0, ry), P.trim);
      H.setClass(CLS.accent);
      H.addGeo(B, H.archGeo(ww, hh, 0.40),
        H.xf(xFace + dir * 0.02, yS, z, 0, ry), color);
      H.setClass(CLS.stone);
      boxL(0.46, 0.2, ww + 0.72, xFace + dir * 0.18, yS - 0.1, z, P.trim);
    };

    const SILL1 = 1.2, SILL2 = 9.65;
    for (const x of [35, 41, 69, 75]) {
      winArchZ(x, y0, -1, SILL1, 2.2, 3.6, P.winDark);
      winArchZ(x, y0 + d, 1, SILL1, 2.2, 3.6, P.winDark);
      winArchZ(x, y0, -1, SILL2, 2.0, 3.3, P.winDark);
      winArchZ(x, y0 + d, 1, SILL2, 2.0, 3.3, P.winDark);
    }
    // 两侧各两排两扇
    for (const y of [14, 26]) {
      winArchX(y, x0, -1, SILL1, 2.0, 3.4, P.winDark);
      winArchX(y, x0 + w, 1, SILL1, 2.0, 3.4, P.winDark);
      winArchX(y, x0, -1, SILL2, 1.9, 3.1, P.winDark);
      winArchX(y, x0 + w, 1, SILL2, 1.9, 3.1, P.winDark);
    }

    // 主入口：4.0m 高门洞（白石门套）+ 16m 门廊。柱子随 1F 层高加到 7.1m，
    // 不然抬高的墙面上会顶着一个矮门廊，比例立刻露馅。
    H.setClass(CLS.stone);
    boxL(16, 0.35, 2.6, cx, base + 0.18, 4.9, P.stoneCool);
    for (const x of [cx - 1.62, cx + 1.62]) boxL(0.36, 4.3, 0.5, x, base + 2.95, y0 - 0.18, P.trim);
    boxL(3.96, 0.4, 0.5, cx, base + 5.2, y0 - 0.18, P.trim);
    for (const x of [47, 63]) {
      boxL(0.84, 7.1, 0.84, x, base + 3.9, 4.4, P.trim);
      boxL(1.1, 0.32, 1.1, x, base + 7.62, 4.4, P.trim);
    }
    boxL(17.2, 0.22, 3.4, cx, base + 7.7, 5.0, P.trim);
    boxL(17, 0.3, 3.2, cx, base + 7.92, 5.0, P.roofSlate);
    // 双开门两扇都开着：门扇垂直于墙立在外廊侧，洞口是穿得过去的。
    H.setClass(CLS.wood);
    boxL(0.2, 3.8, 1.3, cx - 1.3, base + 2.7, 5.42, P.barkDark);
    boxL(0.2, 3.8, 1.3, cx + 1.3, base + 2.7, 5.42, P.barkDark);
    H.setClass(CLS.accent);
    boxL(0.16, 0.16, 0.1, cx + 1.42, base + 2.7, 5.05, P.gold);
    H.setClass(CLS.stone);
    for (let i = 0; i < 2; i++) {
      boxL(8, 0.2, 0.7, cx, base + 0.1 + i * 0.2, 3.3 + i * 0.55, P.stoneCool);
    }

    // 后露台：12×4m 石平台 + 石栏板 + 三扇玻璃门（居中于轴线）。
    // 原来这里是木 deck + 木矮栏，和石造主宅是两套语言，改成石头。
    H.setClass(CLS.stone);
    boxL(12, 0.3, 4, cx, base + 0.7, y0 + d + 2, P.stoneCool);
    for (const x of [cx - 5.4, cx - 2.7, cx, cx + 2.7, cx + 5.4]) {
      boxL(0.26, 1.0, 0.26, x, base + 1.35, y0 + d + 4, P.stoneWarm);
    }
    boxL(12, 0.2, 0.34, cx, base + 1.95, y0 + d + 4, P.trim);
    H.setClass(CLS.accent);
    // 中间那扇拆成两片开着的玻璃门（往露台方向开），两侧固定玻璃留着。
    boxL(0.16, 3.6, 1.5, cx - 1.6, base + 2.6, y0 + d + 0.7, P.winWarm);
    boxL(0.16, 3.6, 1.5, cx + 1.6, base + 2.6, y0 + d + 0.7, P.winWarm);
    boxL(1.7, 3.6, 0.2, cx - 3.5, base + 2.6, y0 + d + 0.04, P.winWarm);
    boxL(1.7, 3.6, 0.2, cx + 3.5, base + 2.6, y0 + d + 0.04, P.winWarm);
    H.setClass(CLS.stone);
    boxL(12.4, 0.25, 0.32, cx, base + 4.95, y0 + d + 0.1, P.trim);
    // 露台下院子的两级踏步
    for (let i = 0; i < 2; i++) {
      boxL(4, 0.2, 0.6, cx, base + 0.45 - i * 0.2, y0 + d + 4.4 + i * 0.5, P.stoneCool);
    }

    // 2F 石阳台：12×3m，位于主宅左后角。楼板跟着 2F 层间石带抬到 base+8.9；
    // 下面补四道石托（牛腿），否则远看就是贴在墙上一块悬空的薄板。
    H.setClass(CLS.stone);
    for (const x of [33.2, 36.7, 39.3, 42.8]) {
      boxL(0.5, 0.9, 1.2, x, base + 8.35, y0 + d + 0.75, P.stoneWarm);
    }
    boxL(12, 0.3, 3, 38, base + 8.9, y0 + d + 1.5, P.stoneCool);
    for (const x of [32.2, 35.1, 38, 40.9, 43.8]) {
      boxL(0.32, 1.05, 0.32, x, base + 9.58, y0 + d + 3, P.stoneWarm);
    }
    boxL(12, 0.24, 0.42, 38, base + 10.24, y0 + d + 3, P.trim);
    H.setClass(CLS.accent);
    boxL(2.2, 2.6, 0.2, 38, base + 10.35, y0 + d + 0.04, P.winWarm);
    H.setClass(CLS.stone);
  }

  function buildOutbuildings() {
    // 各栋共用主宅/城堡那套「白石拱套 + 深玻璃 + 窗台」窗，风格才连成一片。
    const archZ = (base, x, zFace, dir, sill, ww, hh, color) => {
      const yS = base + sill;
      const ry = dir > 0 ? 0 : Math.PI;
      H.setClass(CLS.stone);
      H.addGeo(B, H.archGeo(ww + 0.46, hh + 0.46, 0.30), H.xf(x, yS, zFace + dir * 0.02, 0, ry), P.trim);
      H.setClass(CLS.accent);
      H.addGeo(B, H.archGeo(ww, hh, 0.40), H.xf(x, yS, zFace + dir * 0.02, 0, ry), color);
      H.setClass(CLS.stone);
      boxL(ww + 0.72, 0.2, 0.46, x, yS - 0.1, zFace + dir * 0.18, P.trim);
    };
    const archX = (base, z, xFace, dir, sill, ww, hh, color) => {
      const yS = base + sill;
      const ry = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      H.setClass(CLS.stone);
      H.addGeo(B, H.archGeo(ww + 0.46, hh + 0.46, 0.30), H.xf(xFace + dir * 0.02, yS, z, 0, ry), P.trim);
      H.setClass(CLS.accent);
      H.addGeo(B, H.archGeo(ww, hh, 0.40), H.xf(xFace + dir * 0.02, yS, z, 0, ry), color);
      H.setClass(CLS.stone);
      boxL(0.46, 0.2, ww + 0.72, xFace + dir * 0.18, yS - 0.1, z, P.trim);
    };

    // 隅石：和主宅同一套上下交错的浅色石块，给各栋墙角的竖向收边。
    const quoins = (base, yBot, yTop, xe, ze, ix, iz) => {
      for (let i = 0; ; i++) {
        const y = base + yBot + 0.45 + i * 0.9;
        if (y + 0.4 > base + yTop - 0.05) break;
        const len = i % 2 ? 0.72 : 1.16;
        const qc = i % 2 ? P.stoneCool : P.trim;
        boxL(0.24, 0.8, len, xe - ix * 0.11, y, ze + iz * (len / 2), qc);
        boxL(len, 0.8, 0.24, xe + ix * (len / 2), y, ze - iz * 0.11, qc);
      }
    };

    // ── 琴房：14×14，八角锥顶 ────────────────────────────────
    {
      const cx = 19, cy = 59, base = ESTATE_Y;
      H.setClass(CLS.stone);
      boxL(14.6, 0.6, 14.6, cx, base + 0.3, cy, P.stoneDeep);
      const bm = BUILDINGS.find((v) => v.id === 'music');
      wallShell(bm, base + 0.6, base + 6.4, jit(P.stoneWarm, 0.04));
      insideFit(bm, bm.floor, bm.ceil);
      boxL(14.4, 0.3, 14.4, cx, base + 6.4, cy, P.trim);
      H.setClass(CLS.stone);
      quoins(base, 0.6, 6.4, 12, 52, 1, 1);
      quoins(base, 0.6, 6.4, 26, 52, -1, 1);
      quoins(base, 0.6, 6.4, 12, 66, 1, -1);
      quoins(base, 0.6, 6.4, 26, 66, -1, -1);
      // 锥顶收窄抬高：出檐从 3.4m 收到 2.4m、坡度从 31° 抬到 38°，
      // 同一栋房子读起来才从「小教堂」变回「塔楼」。
      H.setClass(CLS.roof);
      H.addGeo(B, H.coneGeo(9.4, 7.4, 8), H.xf(cx, base + 6.4 + 3.7, cy), P.roof);
      H.setClass(CLS.accent);
      H.cyl(B, 0.06, 0.12, 1.2, 6, cx, base + 14.35, cy, P.gold);
      // 高窗：东墙（院子侧）与南墙，全部换成拱窗
      for (const y of [56, 62]) archX(base, y, 26, 1, 2.4, 2.2, 2.6, P.winWarm);
      archZ(base, cx, 66, 1, 2.4, 2.2, 2.6, P.winWarm);
      // 东门（门扇绕南缘门轴往外半开 45°——原先平贴墙外一块直板，从东面
      // 看是一根突兀的竖条，还和门匾视线重叠；斜开之后门是「门」）
      H.setClass(CLS.wood);
      H.addGeo(B, new THREE.BoxGeometry(1.4, 3.0, 0.14),
        H.xf(26.55, base + 2.1, 60.35, 0, Math.PI / 4, 0), P.barkDark);
      H.setClass(CLS.stone);
      boxL(1.2, 0.18, 2.4, 26.8, base + 0.09, 59, P.stoneCool);
      boxL(1.2, 0.18, 2.4, 27.4, base + 0.27, 59, P.stoneCool);
      // 西墙隔声百叶
      H.setClass(CLS.wood);
      for (const y of [54, 64]) boxL(0.14, 1.1, 2.4, 12.06, base + 3.6, y, P.barkDark);
      // 门口长凳与花盆
      H.setClass(CLS.wood);
      boxL(0.5, 0.5, 2.0, 28.2, base + 0.25, 61.5, P.bark);
      H.setClass(CLS.foliage);
      H.addGeo(B, SPHERE, H.xf(28.2, base + 0.6, 57.2, 0, 0, 0, 0.5), P.leafB);
      // 北墙下的书桌，桌上合着一本立体书——走近按 E / 点「翻开书」无缝进
      // popup-books 书房（iframe 叠加层，见 main.js book-btn）。位置与碰撞
      // 都定在 estate-data 的 BOOK_DESK，两处必须对齐。
      const dy = base + 0.6;                       // 琴房地坪
      H.setClass(CLS.wood);
      boxL(2.4, 0.07, 0.9, 15.3, dy + 0.755, 53.05, P.bark);           // 桌面
      for (const [lx, lz] of [[14.25, 52.72], [16.35, 52.72],
        [14.25, 53.38], [16.35, 53.38]]) {
        boxL(0.09, 0.72, 0.09, lx, dy + 0.36, lz, P.barkDark);         // 四腿
      }
      // 合着的书：暗红封面夹米白纸页，斜一点才像随手搁下的。书心在桌面
      // 偏左（台灯占右角），书脊朝西——进门第一眼看见的是书脊不是纸页。
      H.box(B, 0.46, 0.024, 0.34, 14.95, dy + 0.792, 53.0, 0.3, P.roof);
      H.box(B, 0.42, 0.062, 0.31, 14.95, dy + 0.835, 53.0, 0.3, P.trim);
      H.box(B, 0.46, 0.024, 0.34, 14.95, dy + 0.878, 53.0, 0.3, P.roof);
      H.box(B, 0.05, 0.112, 0.345, 14.71, dy + 0.848, 52.93, 0.3,
        new THREE.Color(P.roof).multiplyScalar(0.72).getHex());
      // 台灯：黄铜杆座 + 暖罩，压住桌右角，给书桌一个视觉锚点
      H.setClass(CLS.accent);
      H.cyl(B, 0.1, 0.13, 0.03, 10, 16.15, dy + 0.785, 53.2, P.gold);
      H.cyl(B, 0.018, 0.018, 0.34, 6, 16.15, dy + 0.955, 53.2, P.gold);
      H.cyl(B, 0.1, 0.16, 0.14, 10, 16.15, dy + 1.15, 53.2, P.winWarm);
    }

    // ── 游戏厅：26×12，低坡蓝灰瓦 + 院子侧外廊 ─────────────
    {
      const cx = 93, cy = 58, base = ESTATE_Y;
      H.setClass(CLS.stone);
      boxL(26.6, 0.6, 12.6, cx, base + 0.3, cy, P.stoneDeep);
      const bg = BUILDINGS.find((v) => v.id === 'game');
      wallShell(bg, base + 0.6, base + 5.8, jit(P.stoneWarm, 0.04));
      insideFit(bg, bg.floor, bg.ceil);
      boxL(26.4, 0.3, 12.4, cx, base + 5.8, cy, P.trim);
      H.setClass(CLS.stone);
      quoins(base, 0.6, 5.8, 80, 52, 1, 1);
      quoins(base, 0.6, 5.8, 106, 52, -1, 1);
      quoins(base, 0.6, 5.8, 80, 64, 1, -1);
      quoins(base, 0.6, 5.8, 106, 64, -1, -1);
      H.setClass(CLS.roof);
      const half = 6.8, rise = 2.8;
      const slabL = Math.hypot(half, rise);
      const tilt = Math.atan2(rise, half);
      // 屋面改成青石板灰：原来的高饱和蓝瓦在一排石头房子中间像粮仓铁皮顶。
      for (const s of [-1, 1]) {
        boxL(27.4, 0.35, slabL, cx, base + 5.8 + rise / 2, cy + s * half / 2,
          P.roofSlate, s * tilt);
      }
      boxL(27.6, 0.55, 1.1, cx, base + 8.6, cy,
        new THREE.Color(P.roofSlate).multiplyScalar(0.84).getHex());
      for (const s of [-1, 1]) {
        for (let k = 1; k <= 3; k++) {
          const t = k / 4;
          const y = base + 5.8 + rise * t + Math.cos(tilt) * 0.21;
          const z = cy + s * (half * (1 - t) + Math.sin(tilt) * 0.21);
          boxL(27.4, 0.07, 0.18, cx, y, z,
            new THREE.Color(P.roofSlate).multiplyScalar(0.86).getHex(), s * tilt);
        }
      }
      for (const x of [86, 102]) {
        H.setClass(CLS.stone);
        boxL(1.5, 3.8, 1.5, x, base + 7.5, cy, P.stoneDeep);
        boxL(1.9, 0.3, 1.9, x, base + 9.55, cy, P.trim);
      }
      // 院子侧外廊：x=78..80，y=52..64。柱子随层高加长到 4.6m。
      H.setClass(CLS.wood);
      boxL(2.0, 0.3, 12, 79, base + 0.35, cy, P.bark);
      // 柱子让开门轴：原来中间那根就立在 y=58 的门洞正前方，既挡着门匾的
      // 「戏」字，也把上台阶的动线堵了一半。改成门两侧各半跨，门框居中。
      for (const y of [53, 55.8, 60.2, 63]) {
        boxL(0.24, 4.6, 0.24, 78.2, base + 0.35 + 2.3, y, P.barkDark);
      }
      boxL(0.18, 0.16, 12, 78.2, base + 4.98, cy, P.barkDark);
      boxL(2.6, 0.22, 12.6, 79, base + 5.12, cy, P.roofSlate);
      // 三级石阶下院子
      H.setClass(CLS.stone);
      for (let i = 0; i < 3; i++) {
        boxL(1.0, 0.2, 2.4, 77.6 - i * 0.35, base + 0.1 + i * 0.1, cy, P.stoneCool);
      }
      // 门（门扇往外开到外廊上）与拱窗
      H.setClass(CLS.wood);
      boxL(2.2, 3.0, 0.2, 79.2, base + 2.1, 57.1, P.barkDark);
      archX(base, 54, 80, -1, 1.8, 2.6, 2.8, P.winDark);
      archX(base, 62, 80, -1, 1.8, 2.6, 2.8, P.winDark);
      archX(base, 56, 106, 1, 1.8, 2.2, 2.6, P.winDark);
      archX(base, 60, 106, 1, 1.8, 2.2, 2.6, P.winDark);
      // 两条长立面各开两扇，否则 26m 的墙是一整片空白奶油色，读不出「大厅」
      for (const x of [88, 98]) {
        archZ(base, x, 52, -1, 1.8, 2.4, 2.8, P.winDark);
        archZ(base, x, 64, 1, 1.8, 2.4, 2.8, P.winDark);
      }
      H.setClass(CLS.stone);
    }

    // ── 木工房：20×10，单坡顶，大门朝北（正对 service 农道的谷仓滑门）──
    {
      const cx = 31, cy = 139, base = ESTATE_Y;
      H.setClass(CLS.stone);
      boxL(20.6, 0.6, 10.6, cx, base + 0.3, cy, P.stoneDeep);
      const bw = BUILDINGS.find((v) => v.id === 'workshop');
      wallShell(bw, base + 0.6, base + 5.0, jit(P.stoneWarm, 0.05));
      insideFit(bw, bw.floor, bw.ceil);
      boxL(20.4, 0.28, 10.4, cx, base + 5.0, cy, P.trim);
      H.setClass(CLS.roof);
      boxL(21, 0.32, 11, cx, base + 5.36, cy, P.roofAlt, -0.12);
      H.setClass(CLS.stone);
      boxL(1.6, 5.4, 1.6, 39, base + 6.1, 137, P.stoneDeep);
      boxL(2.0, 0.3, 2.0, 39, base + 8.95, 137, P.trim);
      // 4m 双开门两扇都敞开（门扇贴北墙外立着），人从洞口进出。
      H.setClass(CLS.wood);
      boxL(0.18, 3.3, 2.0, cx - 2.0, base + 2.25, 133.0, P.barkDark);
      boxL(0.18, 3.3, 2.0, cx + 2.0, base + 2.25, 133.0, P.barkDark);
      boxL(0.16, 3.3, 0.16, cx - 2.1, base + 2.25, 134.1, P.bark);
      boxL(0.16, 3.3, 0.16, cx + 2.1, base + 2.25, 134.1, P.bark);
      // 背墙（南面）拱窗，避开西端的工具棚檐
      archZ(base, 37, 144, 1, 2.2, 2.2, 2.2, P.winDark);
      // 外部堆木（东南角地，挨着南墙又让开花境）
      H.setClass(CLS.wood);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3 - i; j++) {
          H.cyl(B, 0.35, 0.35, 3.2, 7, 36.8 + j * 0.75,
            base + 0.35 + i * 0.7, 145.3, P.bark);
        }
      }
      // 工具棚檐（北墙西端，让开东边的 4m 门洞）
      H.setClass(CLS.roof);
      boxL(6.0, 0.18, 1.6, 24, base + 3.6, 133.4, P.roofAlt, -0.2);
      H.setClass(CLS.wood);
      for (const x of [21.2, 26.8]) boxL(0.16, 3.4, 0.16, x, base + 1.7, 133.0, P.bark);
    }

    // ── 车棚：14×9，三面矮墙 + 开敞雨棚 + 一辆老爷车（农用院西侧车库，
    //    敞开面朝北对 service 农道）──
    {
      const cx = 10, cy = 138.5, base = ESTATE_Y;
      H.setClass(CLS.ground);
      plate(14, 9, cx, cy, base + 0.12, 0.2, P.stoneDeep);
      H.setClass(CLS.stone);
      for (const [x, y] of [[4, 135], [16, 135], [4, 142], [16, 142]]) {
        boxL(0.4, 5.2, 0.4, x, base + 2.6, y, P.stoneWarm);
      }
      // 后墙（南）与两侧 1.2m 矮墙；北面敞开进出
      boxL(14, 1.2, 0.5, cx, base + 0.6, 142.8, P.stoneDeep);
      boxL(0.5, 1.2, 8, 3.3, base + 0.6, cy, P.stoneDeep);
      boxL(0.5, 1.2, 8, 16.7, base + 0.6, cy, P.stoneDeep);
      H.setClass(CLS.roof);
      boxL(15, 0.28, 10, cx, base + 5.35, cy, P.roofSlate, 0.04);
      // 角落水罐（洗车的东西留一件，点到即止）
      H.cyl(B, 0.9, 1.0, 2.2, 10, 15.2, base + 1.1, 141.6, P.stoneCool);
      // 老爷车：车头朝北（敞开面），深灰蓝车身 + 深玻璃带 + 四轮 + 金色车灯
      H.setClass(CLS.accent);
      boxL(1.9, 0.62, 4.3, cx, base + 0.72, cy, 0x43505c);
      boxL(1.7, 0.55, 2.3, cx, base + 1.3, cy - 0.2, 0x4d5a66);
      boxL(1.72, 0.42, 1.9, cx, base + 1.34, cy - 0.3, P.winDark);
      for (const wx of [cx - 0.85, cx + 0.85]) {
        for (const wz of [cy - 1.5, cy + 1.5]) {
          H.addGeo(B, new THREE.CylinderGeometry(0.34, 0.34, 0.26, 10),
            H.xf(wx, base + 0.34, wz, 0, 0, Math.PI / 2), 0x1d1f22);
        }
      }
      for (const wx of [cx - 0.55, cx + 0.55]) {
        H.addGeo(B, SPHERE, H.xf(wx, base + 0.78, cy - 2.05, 0, 0, 0, 0.09), P.gold);
      }
      H.setClass(CLS.stone);
    }

    // ── 木料棚：6×4，四柱开敞（随木工房挪到农用院东侧）──────
    {
      const cx = 47, cy = 136, base = ESTATE_Y;
      H.setClass(CLS.wood);
      for (const [x, y] of [[44, 134], [50, 134], [44, 138], [50, 138]]) {
        boxL(0.25, 2.8, 0.25, x, base + 1.4, y, P.bark);
      }
      H.setClass(CLS.roof);
      boxL(7, 0.2, 4.8, cx, base + 2.9, cy, P.roofAlt, -0.08);
      H.setClass(CLS.wood);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 4; j++) {
          H.cyl(B, 0.28, 0.28, 3.4, 6, 45.2 + j * 0.62,
            base + 0.3 + i * 0.56, 136, P.bark);
        }
      }
      H.setClass(CLS.stone);
    }
  }

  // ── 院子：喷泉广场、藤架餐区、长椅、果树、绿篱、花园花坛、路灯 ──
  // 院子整块在单标高平台上，家具一律贴 ESTATE_Y 摆。2026-11-22 重排后
  // 骨架是「一纵一横的十字石路」：纵轴 x53..57 从喷泉广场直落到南墙，
  // 横路 y86..90 贯穿东西，四块草坪各归各的主题（详见 estate-data）。
  function buildCourtyard() {
    const base = ESTATE_Y;

    // 喷泉（取代老井）：方形水池 + 中央柱盘 + 金环雕塑 + 一柱水。
    // 池缘外沿 7.2m，与 FOUNTAIN.r+0.4 的阻挡圆同口径。
    const fx = FOUNTAIN.x;
    const fy = FOUNTAIN.y;
    H.setClass(CLS.stone);
    plate(6.4, 6.4, fx, fy, base + 0.3, 0.26, P.stoneDeep);
    boxL(7.2, 0.55, 0.5, fx, base + 0.42, fy - 3.35, P.stoneCool);
    boxL(7.2, 0.55, 0.5, fx, base + 0.42, fy + 3.35, P.stoneCool);
    boxL(0.5, 0.55, 6.2, fx - 3.35, base + 0.42, fy, P.stoneCool);
    boxL(0.5, 0.55, 6.2, fx + 3.35, base + 0.42, fy, P.stoneCool);
    H.setClass(CLS.accent);
    plate(6.1, 6.1, fx, fy, base + 0.52, 0.06, P.water);
    H.setClass(CLS.stone);
    H.cyl(B, 0.55, 0.7, 1.0, 10, fx, base + 0.9, fy, P.stoneDeep);
    H.cyl(B, 1.35, 1.05, 0.3, 12, fx, base + 1.5, fy, P.stoneCool);
    H.setClass(CLS.accent);
    H.cyl(B, 0.09, 0.12, 1.1, 8, fx, base + 2.1, fy, P.waterEdge);
    // 雕塑：金色竖环 + 顶珠（参考图泉心那尊金属雕塑的抽象版；环面正对
    // 南北两向的看线）
    H.addGeo(B, new THREE.TorusGeometry(0.62, 0.14, 8, 20),
      H.xf(fx, base + 2.5, fy, 0.35, 0, 0.2), P.gold);
    H.addGeo(B, SPHERE, H.xf(fx, base + 3.3, fy, 0, 0, 0, 0.18), P.gold);
    for (const sx of [-3.35, 3.35]) {
      for (const sy of [-3.35, 3.35]) {
        H.addGeo(B, SPHERE, H.xf(fx + sx, base + 0.8, fy + sy, 0, 0, 0, 0.16), P.gold);
      }
    }
    H.setClass(CLS.stone);

    // 藤架餐区：4 柱（柱脚花箱）+ 两道主梁 + 细椽 + 藤叶；架下长桌四凳
    // 与一席吊在梁上的木秋千。桌在西半跨（OBSTACLES 25.7..29.3），
    // 吊椅在东半跨（35.5..37.5），中间留出穿行的空档。
    const px0 = PERGOLA.x0;
    const px1 = PERGOLA.x1;
    const py0 = PERGOLA.y0;
    const py1 = PERGOLA.y1;
    const FLOWERS = [0xe79fb4, 0xf2ede0, 0xc75b4d, 0xe5b54f];
    H.setClass(CLS.wood);
    for (const [x, y] of PERGOLA.posts) {
      boxL(0.42, 3.0, 0.42, x, base + 1.5, y, P.barkDark);
      boxL(0.95, 0.5, 0.95, x, base + 0.25, y, P.bark);
      H.setClass(CLS.foliage);
      for (let i = 0; i < 3; i++) {
        H.addGeo(B, SPHERE, H.xf(x + erng.range(-0.28, 0.28), base + 0.66,
          y + erng.range(-0.28, 0.28), 0, 0, 0, erng.range(0.2, 0.28)),
        FLOWERS[erng.int(0, 3)]);
      }
      H.setClass(CLS.wood);
    }
    for (const y of [py0, py1]) {
      boxL(px1 - px0 + 0.7, 0.3, 0.3, (px0 + px1) / 2, base + 3.05, y, P.barkDark);
    }
    for (let x = px0; x <= px1; x += 0.9) {
      boxL(0.14, 0.12, py1 - py0 + 0.7, x, base + 3.26, (py0 + py1) / 2, P.bark);
    }
    H.setClass(CLS.foliage);
    for (let i = 0; i < 26; i++) {
      const x = erng.range(px0, px1);
      const y = erng.range(py0, py1);
      H.addGeo(B, SPHERE, H.xf(x, base + 3.32, y, 0, 0, 0,
        erng.range(0.2, 0.34)), erng.range(0, 1) < 0.7 ? P.leafC : P.leafE);
    }
    // 长桌 + 四腿 + 两凳 + 桌上陶罐
    const tbx = 27.5;
    const tby = (py0 + py1) / 2;
    H.setClass(CLS.wood);
    boxL(3.4, 0.1, 1.5, tbx, base + 0.85, tby, P.bark);
    for (const dx of [-1.5, 1.5]) {
      for (const dz of [-0.6, 0.6]) {
        boxL(0.14, 0.75, 0.14, tbx + dx, base + 0.38, tby + dz, P.barkDark);
      }
    }
    for (const dz of [-1.1, 1.1]) {
      boxL(2.8, 0.08, 0.42, tbx, base + 0.5, tby + dz, P.bark);
      for (const dx of [-1.2, 1.2]) {
        boxL(0.12, 0.44, 0.34, tbx + dx, base + 0.24, tby + dz, P.barkDark);
      }
    }
    H.setClass(CLS.accent);
    H.cyl(B, 0.16, 0.22, 0.42, 8, tbx, base + 1.1, tby, P.stoneWarm);
    // 吊椅：两根绳从梁上垂下 + 座板 + 矮靠背
    const swx = 36.5;
    H.setClass(CLS.wood);
    for (const dz of [-0.24, 0.24]) {
      boxL(0.06, 2.42, 0.06, swx, base + 1.85, tby + dz, P.barkDark);
    }
    boxL(1.8, 0.12, 0.56, swx, base + 0.62, tby, P.bark);
    boxL(1.8, 0.5, 0.1, swx, base + 0.94, tby + 0.26, P.bark);

    // 广场长椅：两条面向泉心（ry 决定朝向，几何见下）
    for (const b of BENCHES) {
      const ry = b.ry || 0;
      const cs = Math.cos(ry);
      const sn = Math.sin(ry);
      // 局部偏移 (ox, oz) 经 R_y(ry) 落到场地：靠背永远在座位的背后一侧
      const rot = (ox, oz) => [b.x + ox * cs + oz * sn, b.y - ox * sn + oz * cs];
      const [bx, bz] = rot(0, 0);
      const [kx, kz] = rot(0, 0.32);
      H.setClass(CLS.wood);
      H.box(B, 2.4, 0.15, 0.55, bx, base + 0.55, bz, ry, P.bark);
      H.box(B, 2.4, 0.5, 0.12, kx, base + 0.85, kz, ry, P.bark);
      for (const dx of [-1.0, 1.0]) {
        const [lx, lz] = rot(dx, 0);
        H.box(B, 0.14, 0.55, 0.5, lx, base + 0.28, lz, ry, P.barkDark);
      }
    }

    // 四棵果树
    for (const [x, y] of FRUIT_TREES) {
      const gy = groundAtSite(x, y);
      const s = erng.range(0.9, 1.15);
      H.setClass(CLS.wood);
      H.cyl(B, 0.22 * s, 0.34 * s, 2.8 * s, 6, x, gy + 1.4 * s, y, P.bark);
      H.setClass(CLS.foliage);
      for (let i = 0; i < 3; i++) {
        const a = erng.range(0, TAU);
        const rr = erng.range(0.4, 1.1) * s;
        H.addGeo(B, SPHERE, H.xf(x + Math.cos(a) * rr, gy + 3.2 * s + erng.range(0, 1.0) * s,
          y + Math.sin(a) * rr, 0, 0, 0, erng.range(1.5, 2.1) * s), P.leafD);
      }
    }

    // 绿篱：广场四角的修剪方灌 + 轴线两侧的绿篱带（把纵轴最初 22m
    // 夹成一条绿廊，参考图广场以南的那对矮篱）
    H.setClass(CLS.foliage);
    for (const h of HEDGES) {
      boxL(h.w, 1.0, h.d, h.x, base + 0.5, h.y, jit(P.hedge, 0.08));
    }

    // 花园花坛：沿西墙、南墙、藤架两侧与轴线旁的土畦花境
    for (const [x, y, ci] of GARDEN_BEDS) {
      H.setClass(CLS.ground);
      boxL(2.6, 0.26, 1.5, x, base + 0.13, y, P.soilA);
      H.setClass(CLS.foliage);
      for (let i = 0; i < 5; i++) {
        H.addGeo(B, SPHERE, H.xf(x - 1.0 + i * 0.5, base + 0.42,
          y + erng.range(-0.3, 0.3), 0, 0, 0, erng.range(0.2, 0.3)),
        FLOWERS[ci]);
      }
    }

    // 路灯：广场四角外 + 轴线中段两侧
    const lamp = (x, y) => {
      const gy = groundAtSite(x, y);
      H.setClass(CLS.wood);
      H.cyl(B, 0.07, 0.11, 2.8, 6, x, gy + 1.4, y, P.barkDark);
      H.setClass(CLS.accent);
      H.addGeo(B, SPHERE, H.xf(x, gy + 2.95, y, 0, 0, 0, 0.2), P.gold);
    };
    for (const [x, y] of [[43, 41], [67, 41], [43, 59], [67, 59],
      [52, 93], [58, 93]]) lamp(x, y);
    H.setClass(CLS.stone);
  }

  // ── 儿童游乐区：塔架（四柱平台 + 护栏 + 四棱锥顶 + 西侧滑梯）、
  // 双座秋千（A 字架）、沙坑（围板 + 沙面 + 小桶）──────────────
  function buildPlayground() {
    const base = ESTATE_Y;
    const { tower, swing, sandbox } = PLAYGROUND;
    const tx = tower.x;
    const ty = tower.y;
    const hf = tower.half;

    // 塔架：西面留滑梯口，其余三面护栏
    H.setClass(CLS.wood);
    for (const dx of [-hf, hf]) {
      for (const dz of [-hf, hf]) {
        boxL(0.26, 2.6, 0.26, tx + dx, base + 1.3, ty + dz, P.barkDark);
      }
    }
    boxL(hf * 2 + 0.6, 0.16, hf * 2 + 0.6, tx, base + 2.68, ty, P.bark);
    for (const dz of [-hf, hf]) {
      boxL(hf * 2 + 0.5, 0.55, 0.1, tx, base + 3.03, ty + dz, P.barkDark);
    }
    boxL(0.1, 0.55, hf * 2 + 0.5, tx + hf, base + 3.03, ty, P.barkDark);
    // 四棱锥小顶（4 段锥体转 45° 对齐轴线）
    H.setClass(CLS.roof);
    H.addGeo(B, H.coneGeo(hf + 1.0, 1.3, 4), H.xf(tx, base + 4.12, ty, 0, Math.PI / 4), P.roof);
    // 滑梯：从平台西沿斜到草地，米白滑面 + 两侧矮挡墙
    const slideDx = tx - hf - 1.9;
    const sTilt = Math.atan2(2.45, 3.8);
    H.setClass(CLS.accent);
    boxL(4.3, 0.12, 1.0, slideDx, base + 1.36, ty, P.trim, 0, sTilt);
    H.setClass(CLS.roof);
    for (const dz of [-0.42, 0.42]) {
      boxL(4.3, 0.2, 0.1, slideDx, base + 1.5, ty + dz, P.roofSlate, 0, sTilt);
    }

    // 秋千：横梁 + 两端 A 脚（沿 z 向张开的斜柱）+ 两席座板
    const sx = swing.x;
    const sy = swing.y;
    H.setClass(CLS.wood);
    boxL(4.6, 0.18, 0.18, sx, base + 2.55, sy, P.barkDark);
    for (const lx of [sx - 2.1, sx + 2.1]) {
      for (const dz of [-0.5, 0.5]) {
        boxL(0.16, 2.72, 0.16, lx, base + 1.3, sy + dz, P.barkDark, dz > 0 ? 0.36 : -0.36);
      }
    }
    for (const dx of [-0.8, 0.8]) {
      for (const dz of [-0.26, 0.26]) {
        boxL(0.05, 1.9, 0.05, sx + dx, base + 1.62, sy + dz, P.barkDark);
      }
      boxL(0.6, 0.1, 0.32, sx + dx, base + 0.62, sy, P.bark);
    }

    // 沙坑：沙面 + 四条木围板 + 一只小桶一把铲
    const b0 = sandbox;
    const bx = (b0.x0 + b0.x1) / 2;
    const by = (b0.y0 + b0.y1) / 2;
    H.setClass(CLS.ground);
    plate(b0.x1 - b0.x0 - 0.3, b0.y1 - b0.y0 - 0.3, bx, by, base + 0.14, 0.12, P.sand);
    H.setClass(CLS.wood);
    boxL(b0.x1 - b0.x0 + 0.3, 0.32, 0.28, bx, base + 0.16, b0.y0, P.bark);
    boxL(b0.x1 - b0.x0 + 0.3, 0.32, 0.28, bx, base + 0.16, b0.y1, P.bark);
    boxL(0.28, 0.32, b0.y1 - b0.y0 + 0.3, b0.x0, base + 0.16, by, P.bark);
    boxL(0.28, 0.32, b0.y1 - b0.y0 + 0.3, b0.x1, base + 0.16, by, P.bark);
    H.setClass(CLS.accent);
    H.cyl(B, 0.17, 0.21, 0.3, 8, bx + 1.8, base + 0.32, by + 1.4, P.gold);
    boxL(0.5, 0.05, 0.12, bx - 1.4, base + 0.18, by - 1.2, 0x4d5a66, 0, 0.5);
    H.setClass(CLS.stone);
  }

  // ── 庄园外围树 ────────────────────────────────────────────────
  // 世界随机树在庄园轮廓 +12m 缓冲内被排除（world.js），院子／墙内这几排
  // 由处自己种。落点先过 estateBlocked（建筑、院墙、井、棚架、长椅、果树），
  // 免得树干戳进墙体；不出庄园轮廓，所以天然避开道路。
  function buildEstateTrees() {
    // 2026-11-22 重排后的落点：墙根一圈 + 草坪边缘零星，全部避开
    // 广场/游乐场/狗舍跑场/藤架与路带（estateBlocked 兜底，撞了就丢）。
    const spots = [
      [4, 4], [106, 4], [4, 36], [106, 36], [20, 36], [104, 44],
      [4, 46], [30, 46], [74, 52], [4, 90], [104, 68],
      [14, 82], [62, 124], [4, 100], [104, 92],
      [4, 150], [106, 150], [30, 150], [80, 150],
      [30, 66],
    ];
    for (const [x, y] of spots) {
      const p = siteToWorld(x, y);
      if (estateBlocked(p.x, p.z)) continue;
      const gy = groundAtSite(x, y);
      const s = erng.range(0.85, 1.25);
      H.setClass(CLS.wood);
      H.cyl(B, 0.25 * s, 0.4 * s, 3.4 * s, 6, x, gy + 1.7 * s, y, P.bark);
      H.setClass(CLS.foliage);
      for (let i = 0; i < 3; i++) {
        const a = erng.range(0, TAU);
        const rr = erng.range(0.5, 1.3) * s;
        H.addGeo(B, SPHERE, H.xf(x + Math.cos(a) * rr, gy + 3.8 * s + erng.range(0, 1.2) * s,
          y + Math.sin(a) * rr, 0, 0, 0, erng.range(1.6, 2.3) * s),
        [P.leafA, P.leafB, P.leafC, P.leafD][erng.int(0, 3)]);
      }
    }
    H.setClass(CLS.stone);
  }

  // ── 门匾：每栋建筑门洞上方挂一块木匾 ─────────────────────
  // 牌板进顶点色批次；字面是独立 plane（批次几何吃不到贴图），canvas
  // 写楷体字。字体走系统楷体栈，缺楷体的平台回退 serif——匾额不值得
  // 为它挂 webfont。坐标全是 site 坐标 + ESTATE_Y 上的标高，与批次一致。
  // 挂点按 BUILDING_OPENINGS 的门洞算：**洞顶 + 檐口带/门楣之上**。
  // 洞顶 = 墙底 + op.h：主宅 0.8+4.0=4.8、琴房/游戏厅 0.6+3.2=3.8、
  // 工坊 0.6+3.4=4.0。匾板高 0.6，中心取「洞顶 +0.7」刚好整块浮在洞口上，
  // 主宅再让过 0.4 高的门楣带（5.0~5.4）。改门洞高度时这里必须跟着动，
  // 否则匾下沿会横在门洞空腔里（7ac07da 抬高门洞后就是这么埋进去 0.5m 的）。
  const PLAQUES = [
    { text: '主宅', x: 55, z: 5.94, y: 5.75, ry: Math.PI },         // 前门朝南
    { text: '琴房', x: 26.06, z: 59, y: 4.5, ry: Math.PI / 2 },     // 东门朝东
    { text: '游戏厅', x: 79.94, z: 58, y: 4.5, ry: -Math.PI / 2 },  // 西门朝西
    // 木工房：南门洞（墙外沿 82，匾浮在洞口上方 y=4.55；ry=0 法线朝南）
    { text: '木工房', x: 31, z: 133.94, y: 4.55, ry: Math.PI },     // 北门朝农道
    // 车棚没有门洞、矮墙只有 1.2m，挂匾会悬空——不挂。
  ];
  function buildPlaques() {
    for (const q of PLAQUES) {
      const bw = 0.62 * q.text.length + 0.5;
      H.setClass(CLS.wood);
      // 牌板必须跟字面一起转 ry：boxL 把 ry 写死成 0，板厚永远落在 Z 轴上。
      // 南向的三块（ry=π）看不出问题，但朝东/朝西的琴房与游戏厅就成了
      // 一片 0.09m 的垂直薄刃插在字面正中——正对看是一根挡住字的黑柱。
      H.box(B, bw, 0.6, 0.09, q.x, ESTATE_Y + q.y, q.z, q.ry, 0x54402e);
      const scale = 110;                          // px / m
      const cv = document.createElement('canvas');
      cv.width = Math.round(bw * scale);
      cv.height = Math.round(0.6 * scale);
      const g = cv.getContext('2d');
      g.fillStyle = '#54402e';
      g.fillRect(0, 0, cv.width, cv.height);
      g.fillStyle = 'rgba(0,0,0,0.18)';           // 下沿压暗，牌有厚度感
      g.fillRect(0, cv.height * 0.72, cv.width, cv.height * 0.28);
      const rim = Math.max(2, scale * 0.025);
      g.strokeStyle = '#c9a04e';
      g.lineWidth = rim;
      g.strokeRect(rim * 0.9, rim * 0.9,
        cv.width - rim * 1.8, cv.height - rim * 1.8);
      g.fillStyle = '#f2e4c8';
      g.font = `${Math.round(0.34 * scale)}px "Kaiti SC","STKaiti","KaiTi","BiauKai","Noto Serif SC",serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.shadowColor = 'rgba(0,0,0,0.5)';
      g.shadowBlur = 2;
      g.shadowOffsetY = 1;
      g.fillText(q.text, cv.width / 2, cv.height / 2 + 1);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(bw - 0.08, 0.52),
        new THREE.MeshBasicMaterial({ map: tex }),
      );
      // 字面沿法线浮出牌面 0.056（半厚 0.045 + 缝 0.011），ry 即法线朝向
      mesh.position.set(
        q.x + Math.sin(q.ry) * 0.056,
        ESTATE_Y + q.y,
        q.z + Math.cos(q.ry) * 0.056,
      );
      mesh.rotation.y = q.ry;
      root.add(mesh);
    }
  }

  // 泰迪狗的每帧动画入口与根节点（调机位读朝向用），buildDoghouseCorner 里赋值
  let poodleTickRef = null;
  let poodleRootRef = null;
  let poodleRef = null;

  // ── 客舍 + 狗舍跑场（2026-11-22 重排进院，三轮轮换）───────────
  // 原「东墙外裙边的狗舍角」一拆为二：乡村小屋当客舍搬东南服务角原水塔
  // 位（rotY=-π/2，正面朝西），木狗屋 + 泰迪狗 + 雏菊进中带草坪的围栏
  // 跑场（容器沿用狗舍角那套局部坐标，rotY=-π/2 狗屋正面朝西望着门洞）。
  // CanvasTexture 构件原样保留——不进顶点色批次，随机全走模块级固定
  // seed 的 doghouseRng，erng 一次不抽，主世界布局一根汗毛不动。位置/
  // 碰撞/净空数据都在 estate-data 的 GUEST_COTTAGE / DOG_RUN 里，这里
  // 只读不改。
  // 围栏与绿荫树是批次几何：木桩 + 双横杆，西侧留 4m 门洞（无门扇）。
  function buildDoghouseCorner() {
    {
      const base = ESTATE_Y;
      const f = DOG_RUN.fence;
      H.setClass(CLS.wood);
      const seg = (ax, ay, bx, by) => {
        const len = Math.hypot(bx - ax, by - ay);
        const n = Math.max(1, Math.round(len / 1.8));
        for (let i = 0; i <= n; i++) {
          boxL(0.18, 1.15, 0.18, ax + (bx - ax) * (i / n), base + 0.575,
            ay + (by - ay) * (i / n), P.barkDark);
        }
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        for (const h of [0.5, 0.92]) {
          if (Math.abs(bx - ax) < 0.01) boxL(0.09, 0.1, len, ax, base + h, my, P.bark);
          else boxL(len, 0.1, 0.09, mx, base + h, my, P.bark);
        }
      };
      seg(f.x0, f.y0, f.x1, f.y0);
      seg(f.x1, f.y0, f.x1, f.y1);
      seg(f.x0, f.y1, f.x1, f.y1);
      seg(f.x0, f.y0, f.x0, f.gateY0);
      seg(f.x0, f.gateY1, f.x0, f.y1);
      for (const gy of [f.gateY0, f.gateY1]) {
        boxL(0.24, 1.3, 0.24, f.x0, base + 0.65, gy, P.barkDark);
      }
      // 绿荫树（跑场西南）：树干挡人与 FRUIT_TREES 同口径，冠在头顶
      const tr = DOG_RUN.tree;
      const tgy = groundAtSite(tr.x, tr.y);
      H.cyl(B, 0.3, 0.5, 3.6, 7, tr.x, tgy + 1.8, tr.y, P.bark);
      H.setClass(CLS.foliage);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        H.addGeo(B, SPHERE, H.xf(tr.x + Math.cos(a) * 1.3, tgy + 4.4 + (i % 2) * 0.9,
          tr.y + Math.sin(a) * 1.3, 0, 0, 0, 1.9 + (i % 2) * 0.5),
        [P.leafB, P.leafC, P.leafA, P.leafD][i]);
      }
      H.setClass(CLS.stone);
    }

    // 跑场容器：沿用狗舍角那套局部坐标（rotY=-π/2，狗屋正面朝西望着门洞）
    const runContainer = new THREE.Group();
    runContainer.position.set(
      DOG_RUN.cx, groundAtSite(DOG_RUN.cx, DOG_RUN.cy), DOG_RUN.cy,
    );
    runContainer.rotation.y = -Math.PI / 2;

    // 木狗屋：水平木板墙、瓦片人字顶、拱形门洞、山墙爪印、门前踏石
    {
      const group = new THREE.Group();
      const woodMat = new THREE.MeshStandardMaterial({ map: dogWoodPlankTexture(512), roughness: 0.85 });
      const darkWoodMat = new THREE.MeshStandardMaterial({ color: '#7a5434', roughness: 0.88 });
      const roofMat = new THREE.MeshStandardMaterial({ map: dogShingleTexture(256), roughness: 0.82 });
      const voidMat = new THREE.MeshStandardMaterial({ color: '#241810', roughness: 0.98 });

      const body = new THREE.Mesh(new THREE.BoxGeometry(2.55, 2.0, 2.8), woodMat);
      body.position.y = 1.0;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      const gableShape = new THREE.Shape();
      gableShape.moveTo(-1.28, 0);
      gableShape.lineTo(1.28, 0);
      gableShape.lineTo(0, 1.18);
      gableShape.closePath();
      const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 2.8, bevelEnabled: false });
      gableGeo.translate(0, 0, -1.4);
      const gable = new THREE.Mesh(gableGeo, woodMat);
      gable.position.y = 2.0;
      gable.castShadow = true;
      group.add(gable);

      const roofSlopeGeo = new THREE.BoxGeometry(1.98, 0.14, 3.35);
      const roofL = new THREE.Mesh(roofSlopeGeo, roofMat);
      roofL.position.set(-0.76, 2.58, 0);
      roofL.rotation.z = 0.72;
      roofL.castShadow = true;
      group.add(roofL);

      const roofR = new THREE.Mesh(roofSlopeGeo, roofMat);
      roofR.position.set(0.76, 2.58, 0);
      roofR.rotation.z = -0.72;
      roofR.castShadow = true;
      group.add(roofR);

      const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 3.4), darkWoodMat);
      ridge.position.set(0, 3.24, 0);
      group.add(ridge);

      const archShape = new THREE.Shape();
      archShape.moveTo(-0.56, 0);
      archShape.lineTo(-0.56, 0.92);
      archShape.absarc(0, 0.92, 0.56, Math.PI, 0, true);
      archShape.lineTo(0.56, 0);
      archShape.closePath();
      const archDoor = new THREE.Mesh(new THREE.ShapeGeometry(archShape, 20), voidMat);
      archDoor.position.set(0, 0.04, 1.415);
      group.add(archDoor);

      const frameMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.56, 0.67, 20, 1, 0, Math.PI), darkWoodMat);
      frameMesh.position.set(0, 0.96, 1.425);
      group.add(frameMesh);

      const pawPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.52, 0.52),
        new THREE.MeshBasicMaterial({ map: dogPawPrintTexture(256), transparent: true, depthWrite: false }),
      );
      pawPlane.position.set(0, 2.18, 1.425);
      group.add(pawPlane);

      const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(0.75, 0.82, 0.1, 10),
        new THREE.MeshStandardMaterial({ color: '#c8bfb0', roughness: 0.92 }),
      );
      stone.scale.set(1.2, 1.0, 0.72);
      stone.position.set(0, 0.04, 1.88);
      stone.receiveShadow = true;
      group.add(stone);

      group.position.set(4.05, -0.05, -0.35);
      group.rotation.y = -0.45;
      runContainer.add(group);
    }

    // 乡村小屋（客舍）：灰泥墙、红陶人字顶、多格蓝窗、铁艺壁灯（几何部分）。
    // artifact 里壁灯带一盏 PointLight 供昼夜循环调亮度——本作没有昼夜，
    // 灯罩留着 emissive 微光，点光源就不挂了。
    // 客舍容器（主宅东侧，rotY=-π/2 正面朝西——朝南会怼着 6m 外的游戏厅
    // 北墙，窗户壁灯全被挡；朝西迎着轴线方向的开阔草坪）
    const cottageContainer = new THREE.Group();
    cottageContainer.position.set(
      GUEST_COTTAGE.cx, groundAtSite(GUEST_COTTAGE.cx, GUEST_COTTAGE.cy), GUEST_COTTAGE.cy,
    );
    cottageContainer.rotation.y = -Math.PI / 2;
    {
      const cottage = new THREE.Group();
      const wallMat = new THREE.MeshStandardMaterial({ map: dogStuccoTexture(512), roughness: 0.92 });
      const roofMat = new THREE.MeshStandardMaterial({ map: dogTerracottaTexture(256), roughness: 0.8 });
      const trimMat = new THREE.MeshStandardMaterial({ color: '#8f7254', roughness: 0.85 });
      const ironMat = new THREE.MeshStandardMaterial({ color: '#2b2d30', roughness: 0.5, metalness: 0.65 });

      const body = new THREE.Mesh(new THREE.BoxGeometry(9.6, 5.4, 7.2), wallMat);
      body.position.y = 2.7;
      body.castShadow = true;
      body.receiveShadow = true;
      cottage.add(body);

      const roofShape = new THREE.Shape();
      roofShape.moveTo(-5.5, 0);
      roofShape.lineTo(5.5, 0);
      roofShape.lineTo(0, 2.8);
      roofShape.closePath();
      const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 8.2, bevelEnabled: false });
      roofGeo.translate(0, 0, -4.1);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 5.3;
      roof.castShadow = true;
      cottage.add(roof);

      const windowMat = new THREE.MeshStandardMaterial({
        color: '#8abce0',
        emissive: new THREE.Color('#ffaa4a'),
        emissiveIntensity: 0.05,
        roughness: 0.16,
        metalness: 0.45,
      });
      const winGroup = new THREE.Group();
      winGroup.position.set(-0.9, 3.25, 3.63);
      winGroup.add(new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.2), windowMat));
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.74, 0.12, 0.14), trimMat);
      topBar.position.y = 1.12;
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(2.86, 0.16, 0.24), trimMat);
      botBar.position.y = -1.14;
      const leftBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.3, 0.14), trimMat);
      leftBar.position.x = -1.28;
      const rightBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.3, 0.14), trimMat);
      rightBar.position.x = 1.28;
      winGroup.add(topBar, botBar, leftBar, rightBar);
      for (const mx of [-0.42, 0.42]) {
        const mv = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.2, 0.08), trimMat);
        mv.position.x = mx;
        winGroup.add(mv);
      }
      for (const my of [-0.36, 0.36]) {
        const mh = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.06, 0.08), trimMat);
        mh.position.y = my;
        winGroup.add(mh);
      }
      cottage.add(winGroup);

      const lantern = new THREE.Group();
      lantern.position.set(1.45, 3.95, 3.66);
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.35), ironMat);
      bracket.position.set(0, 0.15, 0.14);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.22, 6), ironMat);
      cap.position.set(0, 0.24, 0.32);
      const lampGlass = new THREE.MeshStandardMaterial({
        color: '#fff6d8',
        emissive: new THREE.Color('#ffae42'),
        emissiveIntensity: 0.15,
        roughness: 0.25,
      });
      const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.36, 6), lampGlass);
      lampBody.position.set(0, -0.02, 0.32);
      lantern.add(bracket, cap, lampBody);
      cottage.add(lantern);

      cottage.position.set(0, -0.15, 0);
      cottage.rotation.y = 0;
      cottageContainer.add(cottage);
      root.add(cottageContainer);
    }

    // 狗屋门前一撮雏菊（绿荫树挪去了批次几何——跑场西南 DOG_RUN.tree）。
    {
      const rand = doghouseRng(4099);

      // 雏菊：六瓣圆片 + 黄芯 + 茎，只撒狗屋门前那一撮（第二批散瓣不带——
      // 它们在 artifact 里铺的是整片草坪，这里墙根有院墙的铺装语言）。
      const daisyGroup = new THREE.Group();
      const petalGeo = new THREE.CircleGeometry(0.065, 6);
      const centerGeo = new THREE.SphereGeometry(0.028, 8, 6);
      const whiteMat = new THREE.MeshStandardMaterial({ color: '#fffdf7', side: THREE.DoubleSide, roughness: 0.65 });
      const stemMat = new THREE.MeshStandardMaterial({ color: '#5c9436', roughness: 0.85 });
      const centerMat = new THREE.MeshStandardMaterial({ color: '#f5b82e', roughness: 0.7 });
      for (let i = 0; i < 20; i++) {
        const fx = 2.15 + rand() * 1.45;
        const fz = 0.1 + rand() * 1.65;
        const scale = 1.05 + rand() * 0.5;
        const fl = new THREE.Group();
        const h = (0.14 + rand() * 0.14) * scale;
        fl.position.set(fx, 0, fz);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, h, 5), stemMat);
        stem.position.y = h * 0.5;
        fl.add(stem);
        const head = new THREE.Group();
        head.position.y = h;
        head.rotation.set(0.35 + (rand() - 0.5) * 0.3, rand() * Math.PI * 2, 0);
        for (let p = 0; p < 6; p++) {
          const ang = (p / 6) * Math.PI * 2;
          const pet = new THREE.Mesh(petalGeo, whiteMat);
          pet.scale.set(0.55 * scale, 1.15 * scale, 1);
          pet.position.set(Math.cos(ang) * 0.055 * scale, Math.sin(ang) * 0.055 * scale, 0);
          pet.rotation.z = ang - Math.PI * 0.5;
          head.add(pet);
        }
        const ctr = new THREE.Mesh(centerGeo, centerMat);
        ctr.scale.setScalar(scale);
        head.add(ctr);
        fl.add(head);
        daisyGroup.add(fl);
      }
      runContainer.add(daisyGroup);
    }

    // 泰迪狗：狗屋门前空地上站着看门（estate-dog.js，Shell Fur + 毛片）。
    // 朝向/行走/吃喝全由狗的状态机接管——这里只摆容器位置和缩放，facing
    // 作为初始朝向传入。tick 与交互入口存到闭包，buildEstate 返回对象经
    // poodleTick（每帧）/ poodlePick（点击 raycast）暴露给 main.js。
    const poodle = buildPoodle({
      facing: DOG_RUN.poodle.facing,
      home: { x: DOG_RUN.poodle.x, z: DOG_RUN.poodle.z },
      bowls: DOG_RUN.poodle.bowls,
    });
    poodle.root.position.set(DOG_RUN.poodle.x, 0, DOG_RUN.poodle.z);
    poodle.root.scale.setScalar(DOG_RUN.poodle.s);
    runContainer.add(poodle.root);
    runContainer.add(poodle.bowls);
    poodleTickRef = poodle.tick;
    poodleRootRef = poodle.root;
    poodleRef = poodle;

    root.add(runContainer);
  }

  buildPlatforms();
  buildRetainingWalls();
  buildGates();
  buildRoads();
  buildApproach();
  buildMainHouse();
  buildOutbuildings();
  buildCourtyard();
  buildPlayground();
  buildEstateTrees();
  buildPlaques();
  buildDoghouseCorner();

  H.setClass(CLS.stone);
  const mesh = H.finish(B, MAT.v, 1.0015, outlineMat);
  // finish 的描边壳按 batch 局部原点缩放。这个 batch 的 y 是绝对标高
  // （ESTATE_Y-4.5 起算的绝对标高），1.0015 会把朝上的壳面抬高约 0.19m，正好盖住 0.12/0.14m
  // 的路板与院铺——整片院子读成墨蓝。把几何压到基准标高再抬回 mesh，
  // 同一处偏移量就只剩 1cm 量级。
  const BASE_Y = ESTATE_Y - 4.5;
  mesh.geometry.translate(0, -BASE_Y, 0);
  mesh.geometry.computeBoundingSphere();
  mesh.position.y = BASE_Y;
  root.add(mesh);

  return {
    group: root,
    siteToWorld,
    worldToSite,
    contains: estateContains,
    blocked: estateBlocked,
    slideAlongWalls,
    roomAt: estateRoomAt,
    floorAt: estateFloorAt,
    topAt: (x, z) => {
      const p = worldToSite(x, z);
      return estateTopAtSite(p.x, p.y);
    },
    buildings: BUILDINGS,
    doors: DOORS,
    roads: ROADS,
    groundY: ESTATE_Y,
    poodleRoot: poodleRootRef,
    poodleTick: (t, dt) => { if (poodleTickRef) poodleTickRef(t, dt); },
    // 调试/探针口：读狗状态机当前状态（idle|walk|eat|water|trick）
    poodleState: () => poodleRef?.getState?.() ?? null,
    // 点击狗/碗的判定入口：main.js 把射线递进来，命中狗触发把戏、命中
    // 碗触发走去吃/喝；返回 true 表示吃掉了这次点击（不再判点鸟）。
    poodlePick: (ray) => {
      if (!poodleRef) return false;
      const hitDog = ray.intersectObject(poodleRootRef, true);
      if (hitDog.length) {
        poodleRef.click();
        return true;
      }
      const hitBowl = ray.intersectObject(poodleRef.bowls, true);
      if (hitBowl.length) {
        poodleRef.feedAt(hitBowl[0].object.userData.bowl === 'food' ? 'food' : 'water');
        return true;
      }
      return false;
    },
  };
}
