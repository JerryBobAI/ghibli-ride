// 城堡庄园外景构建器：三级台地、主宅、独立建筑、院子、院墙、道路。
// 所有几何进一个顶点色批次；随机只走 erng，不碰 world.js 的 vrng。
import * as THREE from 'three';
import {
  SITE, ROT_Y, siteToWorld, worldToSite, BUILDINGS, DOORS, ROADS,
  TERRACES, TERRACE_STAIRS, ENTRY_STAIR, COURTYARD, WELL, PERGOLA, BENCHES,
  FRUIT_TREES, WATER_TOWER, estateBlocked,
  estateTopAtSite, estateContains, terraceHeightAt,
} from './estate-data.js?v=20261130j';

const TAU = Math.PI * 2;
const SPHERE = new THREE.SphereGeometry(1, 7, 5);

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
    // 台地之间的内切墙：上下都是人工台地，高度固定。
    const wallX = (y, base, top, gap0, gap1) => {
      const segs = gap1 > gap0 ? [[-0.7, gap0], [gap1, SITE.w + 0.7]] : [[-0.7, SITE.w + 0.7]];
      for (const [a, b] of segs) {
        if (b - a < 0.5) continue;
        boxL(b - a, top - base, 1.4, (a + b) / 2, (base + top) / 2, y, P.stoneDeep);
        boxL(b - a + 0.4, 0.35, 1.8, (a + b) / 2, top + 0.17, y, P.trim);
      }
    };
    wallX(42, 124.0, 128.9, 51, 59);       // 4m 台地墙
    wallX(97, 117.4, 124.9, 51, 59);       // 6.5m 台地墙

    // 外边界挡墙。这一圈是**填方**台地：实测左边界自然地面比台面低 8~12m，
    // 右边界低 1~11m，墙脚必须逐段下到 groundAtSite 以下，否则外侧会露出
    // 悬空的台板。门洞按 cuts 精确切开，不靠「整段跳过」。
    const edgeWall = (axis, fixed, from, to, topFn, gaps = []) => {
      const cuts = [from, to, ...(axis === 'z' ? [42, 97] : [])];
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
        const n = Math.max(1, Math.ceil((cb - ca) / 8));
        for (let i = 0; i < n; i++) {
          const s0 = ca + (cb - ca) * (i / n);
          const s1 = ca + (cb - ca) * ((i + 1) / n);
          const mid = (s0 + s1) / 2;
          const mx = axis === 'x' ? mid : fixed;
          const my = axis === 'x' ? fixed : mid;
          const top = topFn(mid);
          // 墙基要读**轮廓外**的自然地面：轮廓内 heightAt 一律返回台地标高，
          // 贴边采样会把 8~12m 的填方高差读成 0，整圈外墙悬空。
          const nx = axis === 'x' ? mx : (fixed === 0 ? -2 : SITE.w + 2);
          const ny = axis === 'x' ? (fixed === 0 ? -2 : SITE.d + 2) : my;
          const gy = groundAtSite(nx, ny) - 1.0;
          const h = Math.max(1.2, top - gy);
          const run = (s1 - s0) + 0.1;
          if (axis === 'x') {
            boxL(run, h, 1.4, mx, gy + h / 2, my, P.stoneDeep);
            boxL(run + 0.4, 0.3, 1.8, mx, top + 0.15, my, P.trim);
          } else {
            boxL(1.4, h, run, mx, gy + h / 2, my, P.stoneDeep);
            boxL(1.8, 0.3, run + 0.4, mx, top + 0.15, my, P.trim);
          }
        }
      }
    };
    // 上边界：4m 挡土墙兼院墙，中间切 6.4m 主门洞（净宽同拱券 51.8..58.2）。
    edgeWall('x', 0, 0, SITE.w, () => 132.2, [[51.8, 58.2]]);
    // 左右侧墙：台面以上 2.2m，墙脚贴地形下探；下层留服务门 / 车行口。
    edgeWall('z', 0, 0, SITE.d, (y) => terraceHeightAt(y) + 2.2, [[126, 132]]);
    edgeWall('z', SITE.w, 0, SITE.d, (y) => terraceHeightAt(y) + 2.2, [[126, 131]]);
    // 下边界：填方最深（约 12m），顶上加 1.5m 矮墙，院子仍能看出去。
    edgeWall('x', SITE.d, 0, SITE.w, () => 119.5);
  }

  // 两级院内大台阶：terrain 已经切成坡道，这里铺踏步把「坡」读成「台阶」。
  function buildTerraceStairs() {
    H.setClass(CLS.stone);
    for (const s of TERRACE_STAIRS) {
      const steps = Math.round((s.h0 - s.h1) / 0.22);
      const dy = (s.y1 - s.y0) / steps;
      for (let i = 0; i < steps; i++) {
        const t = (i + 1) / steps;
        const top = s.h0 + (s.h1 - s.h0) * t;
        // 踏步从 y0（高侧）向 y1（低侧）铺，高度与位置同向下坡。
        // 踏步做成实心箱体：宫内地形已压到台板以下，0.5m 薄板会悬空。
        const bot = s.h1 - 0.4;
        boxL(s.x1 - s.x0, top - bot, dy + 0.04,
          (s.x0 + s.x1) / 2, (top + bot) / 2, s.y0 + dy * (i + 0.5), P.stoneCool);
      }
      const drop = s.h0 - s.h1;
      const rx = Math.atan2(drop, s.y1 - s.y0);
      for (const x of [s.x0 - 0.3, s.x1 + 0.3]) {
        // 栏板跟着坡度转，否则下坡那端会悬半空。
        boxL(0.6, 1.0, Math.hypot(s.y1 - s.y0, drop) + 0.4, x,
          (s.h0 + s.h1) / 2 + 0.5, (s.y0 + s.y1) / 2, P.stoneDeep, rx);
      }
    }
  }

  function buildGates() {
    H.setClass(CLS.stone);
    // 主门：6m 洞口 + 石拱 + 敞开的木门扇
    for (const x of [51, 59]) {
      boxL(1.6, 4.6, 1.6, x, 130.8, 0, P.stoneWarm);
      boxL(2.0, 0.35, 2.0, x, 133.2, 0, P.trim);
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
    archRing(55, 129.9, 6.4, 0.45, 1.0, -0.15, P.trim, 9);
    // 只放拱石环会在拱肩三角区露出天空。按环外缘（半径 3.65）逐层填实，
    // 从起拱线 129.9 填到门墩压顶 133.3。
    const SPRING = 129.9;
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
    boxL(0.2, 2.8, 2.6, 53.2, 129.9, -0.8, P.barkDark);
    boxL(0.2, 2.8, 2.6, 56.8, 129.9, -0.8, P.barkDark);

    // 左服务门：6m 切口、净宽 4.6m（下层台地 118m）
    for (const y of [126, 132]) {
      boxL(1.4, 3.8, 1.4, 0, 119.9, y, P.stoneWarm);
      boxL(1.8, 0.3, 1.8, 0, 122.0, y, P.trim);
    }
    H.setClass(CLS.wood);
    boxL(1.2, 0.45, 5.6, 0, 120.5, 129, P.barkDark);
    H.setClass(CLS.stone);

    // 右车行口：5m 洞口 + 木梁
    for (const y of [126, 131]) {
      boxL(1.4, 4.0, 1.4, SITE.w, 118.2, y, P.stoneWarm);
    }
    H.setClass(CLS.wood);
    boxL(1.2, 0.5, 6.2, SITE.w, 120.5, 128.5, P.barkDark);
    H.setClass(CLS.stone);
  }

  function buildRoads() {
    H.setClass(CLS.ground);
    for (const r of ROADS) {
      const base = terraceHeightAt((r.y0 + r.y1) / 2) + 0.06;
      const c = r.kind === 'stone' ? P.road : P.roadEdge;
      plate(r.x1 - r.x0, r.y1 - r.y0, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2,
        base, 0.12, jit(c, 0.05));
    }
    // 院子铺装
    const cy = COURTYARD;
    plate(cy.w, cy.d, cy.x + cy.w / 2, cy.y + cy.d / 2, 124.56, 0.14,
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
    const base = 128.5;

    // 基座 + 墙 + 层间石带 + 檐口
    H.setClass(CLS.stone);
    boxL(w + 0.8, 0.8, d + 0.8, cx, base + 0.4, cy, P.stoneDeep);
    const wallC = jit(P.stoneWarm, 0.05);
    boxL(w, 6.1, d, cx, base + 3.85, cy, wallC);
    boxL(w + 0.3, 0.22, d + 0.3, cx, base + 3.6, cy, P.trim);
    boxL(w + 0.6, 0.35, d + 0.6, cx, base + 6.9, cy, P.trim);

    // 山墙：两坡之间的三角端墙。三棱柱，厚 0.4，只建两个三角端面
    // （斜面与底面被屋顶和墙体遮住）。各三角面用独立顶点，computeVertexNormals
    // 得到平法线；外端顶点按 -x 绕序、内端按 +x 绕序，正面朝外。
    const gable = (x, zc, halfZ, yEave, yRidge, thick, color) => {
      const x0 = x - thick / 2;
      const x1 = x + thick / 2;
      const z0 = zc - halfZ;
      const z1 = zc + halfZ;
      const p = [
        x0, yEave, z0, x0, yEave, z1, x0, yRidge, zc,
        x1, yEave, z0, x1, yRidge, zc, x1, yEave, z1,
      ];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.computeVertexNormals();
      H.setClass(CLS.stone);
      H.addGeo(B, g, new THREE.Matrix4(), color);
    };

    // 双坡屋顶：脊沿 x，脊高 base+11.4，檐口 base+6.9
    H.setClass(CLS.roof);
    const half = 11.8;
    const rise = 4.5;
    const slabL = Math.hypot(half, rise);
    const tilt = Math.atan2(rise, half);
    for (const s of [-1, 1]) {
      boxL(w + 1.6, 0.35, slabL, cx, base + 6.9 + rise / 2, cy + s * half / 2,
        P.roofSlate, s * tilt);
    }
    boxL(w + 1.8, 0.6, 1.2, cx, base + 11.55, cy,
      new THREE.Color(P.roofSlate).multiplyScalar(0.84).getHex());

    // 两端山墙：底边落在檐口，顶点到屋脊，与墙同色
    for (const gx of [x0, x0 + w]) {
      gable(gx, cy, half, base + 6.9, base + 11.4, 0.4, wallC);
    }

    // 两座烟囱
    H.setClass(CLS.stone);
    for (const x of [40, 70]) {
      boxL(1.6, 4.6, 1.6, x, base + 12.2, cy, P.stoneDeep);
      boxL(2.1, 0.35, 2.1, x, base + 14.6, cy, P.trim);
    }

    // 院子侧三扇老虎窗
    for (const x of [44, 55, 66]) {
      const z = 26.4;
      const roofY = base + 11.4 - (z - cy) / half * rise;
      H.setClass(CLS.stone);
      boxL(3.2, 2.0, 2.2, x, roofY + 0.6, z, P.stoneWarm);
      H.setClass(CLS.accent);
      boxL(1.4, 1.2, 0.16, x, roofY + 0.9, z + 1.12, P.winDark);
      H.setClass(CLS.roof);
      boxL(3.8, 0.22, 2.8, x, roofY + 1.75, z, P.roofSlate, 0.25);
    }

    // 窗：正面（城堡侧）、背面（院子侧）、两侧
    const winX = (x, y, ww, hh, sill, color) => {
      H.setClass(CLS.accent);
      boxL(ww, hh, 0.16, x, base + sill + hh / 2, y, color);
      boxL(0.06, hh, 0.2, x, base + sill + hh / 2, y, P.trim);
      H.setClass(CLS.stone);
      boxL(ww + 0.34, 0.16, 0.24, x, base + sill + hh + 0.08, y, P.trim);
      boxL(ww + 0.34, 0.16, 0.24, x, base + sill - 0.08, y, P.trim);
    };
    const winY = (x, y, ww, hh, sill, color) => {
      H.setClass(CLS.accent);
      boxL(0.16, hh, ww, x, base + sill + hh / 2, y, color);
      boxL(0.2, hh, 0.06, x, base + sill + hh / 2, y, P.trim);
      H.setClass(CLS.stone);
      boxL(0.24, 0.16, ww + 0.34, x, base + sill + hh + 0.08, y, P.trim);
      boxL(0.24, 0.16, ww + 0.34, x, base + sill - 0.08, y, P.trim);
    };

    for (const x of [38, 44, 64, 70]) winX(x, y0 - 0.06, 1.6, 1.6, 0.9, P.winDark);
    for (const x of [38, 44, 60, 67, 73]) winX(x, y0 - 0.06, 1.5, 1.4, 4.4, P.winDark);
    for (const x of [40, 52, 58, 66, 72]) winX(x, y0 + d + 0.06, 1.5, 1.5, 0.9,
      x === 52 ? P.winWarm : P.winDark);
    for (const x of [52, 60, 68, 74]) winX(x, y0 + d + 0.06, 1.4, 1.3, 4.4, P.winDark);
    for (const y of [14, 20, 26]) {
      winY(x0 - 0.06, y, 1.4, 1.5, 0.9, P.winDark);
      winY(x0 + w + 0.06, y, 1.4, 1.5, 0.9, P.winDark);
    }

    // 主入口：2m 双开门 + 门廊 + 两级石阶
    H.setClass(CLS.stone);
    boxL(14, 0.35, 2.2, 55, base + 0.18, 6.9, P.stoneCool);
    for (const x of [49, 61]) {
      boxL(0.7, 4.0, 0.7, x, base + 2.0, 6.2, P.trim);
      boxL(0.9, 0.3, 0.9, x, base + 4.05, 6.2, P.trim);
    }
    boxL(15, 0.3, 3.0, 55, base + 4.2, 7.0, P.roofSlate);
    H.setClass(CLS.wood);
    boxL(2.2, 2.9, 0.22, 54, base + 1.45, 7.92, P.barkDark);
    H.setClass(CLS.accent);
    boxL(0.14, 0.14, 0.1, 54.7, base + 1.45, 7.78, P.gold);
    H.setClass(CLS.stone);
    for (let i = 0; i < 2; i++) {
      boxL(7.2, 0.18, 0.6, 55, base + 0.09 + i * 0.18, 5.5 + i * 0.55, P.stoneCool);
    }

    // 后廊/露台：14×4m 木 deck + 矮栏 + 玻璃门
    H.setClass(CLS.wood);
    boxL(14, 0.25, 4, 52, base + 0.22, 32, P.bark);
    for (const x of [45, 59]) {
      boxL(0.18, 0.9, 0.18, x, base + 0.7, 34, P.barkDark);
    }
    boxL(14, 0.12, 0.14, 52, base + 1.05, 34, P.barkDark);
    H.setClass(CLS.accent);
    boxL(2.4, 2.6, 0.2, 47.5, base + 1.3, 30.04, P.winWarm);
    boxL(1.0, 2.6, 0.2, 45.7, base + 1.3, 30.04, P.winWarm);
    boxL(1.0, 2.6, 0.2, 49.3, base + 1.3, 30.04, P.winWarm);
    H.setClass(CLS.stone);
    boxL(14.4, 0.22, 0.3, 52, base + 2.75, 30.1, P.trim);

    // 2F 阳台：10×3m，位于主宅左后角（site x=35..45, y=30..33）
    H.setClass(CLS.wood);
    boxL(10, 0.25, 3, 40, base + 3.75, 31.5, P.bark);
    for (const x of [35.2, 44.8]) {
      boxL(0.18, 0.9, 0.18, x, base + 4.25, 33, P.barkDark);
    }
    boxL(10, 0.12, 0.14, 40, base + 4.6, 33, P.barkDark);
    H.setClass(CLS.accent);
    boxL(2.0, 2.2, 0.2, 37.5, base + 4.8, 30.04, P.winWarm);
    H.setClass(CLS.stone);
  }

  buildPlatforms();
  buildRetainingWalls();
  buildTerraceStairs();
  buildGates();
  buildRoads();
  buildApproach();
  buildMainHouse();

  H.setClass(CLS.stone);
  const mesh = H.finish(B, MAT.v, 1.0015, outlineMat);
  // finish 的描边壳按 batch 局部原点缩放。这个 batch 的 y 是绝对标高
  // （118~143），1.0015 会把朝上的壳面抬高约 0.19m，正好盖住 0.12/0.14m
  // 的路板与院铺——整片院子读成墨蓝。把几何压到基准标高再抬回 mesh，
  // 同一处偏移量就只剩 1cm 量级。
  const BASE_Y = 118;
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
    topAt: (x, z) => {
      const p = worldToSite(x, z);
      return estateTopAtSite(p.x, p.y);
    },
    buildings: BUILDINGS,
    doors: DOORS,
  };
}
