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

  buildPlatforms();
  buildRetainingWalls();
  buildTerraceStairs();
  buildGates();
  buildRoads();
  buildApproach();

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
