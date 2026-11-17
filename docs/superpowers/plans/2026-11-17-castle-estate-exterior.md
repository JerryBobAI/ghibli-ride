# 城堡庄园外景（Phase 1）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 210° 山坡上建出可飞抵、可落地步行的城堡庄园外景：三级台地、主宅与独立建筑、院子、院墙、210° 城门、仪式步道和 203° 服务道；室内留到 Phase 2。

**Architecture:** 新增 `estate-data.js`（纯数据/纯数学）与 `estate.js`（Three.js 合批构建器）。`world.js` 只负责把庄园挂进世界、把台地写进 `heightAt`、把建筑顶并入 `castleTopAt`、并做镇子/树/田块排除。庄园所有随机数走 `rng.fork(12021)`，不碰既有 `vrng` 序列。碰撞与 QA 把手在 `main.js` 接线。

**Tech Stack:** Three.js（无构建步骤，`importmap`）、ES modules、Node 26 `node --test`、headless Chrome + CDP 截图。

**Spec:** `docs/superpowers/specs/2026-11-17-castle-estate-design.md`

## v2 修订（2026-11-17，依据用户实测反馈；commit 37284c5）

1. **三级台地已取消**：院子压成单一标高 **128.5**，`TERRACES` 只有一块 `flat`，`TERRACE_STAIRS` 为空数组，院内无台阶。下文 Global Constraints 里「上 128.5 / 中 124.5 / 下 118」作废。
2. **主宅放大到 52×28**（x29..81, y6..34）：檐口 9.3m、脊 14.5m、烟囱顶 145.4 → `BUILDINGS.main.top = 145.7`；1F 净高约 3.8m、2F 约 3.4m。后门/后廊居中到轴线 x=55（`DOORS.main-rear` 已同步）。
3. **其余建筑统一 base 128.5**：琴房顶 138.6、游戏厅 135.6、工坊 134.5、洗车间 133.2、水塔 139.0。
4. **地面错层治 z-fighting**：平台板 128.52 < 院铺 128.60 < 道路 128.72；`estate.js` 的 `BASE_Y = 124`。
5. Task 5 的代码已随该提交落地（`buildOutbuildings` base 全部 128.5）；Task 5 的评审直接看 37284c5 的 diff。
6. Task 6 起的所有 `const base = 124.5` 一律按 **128.5** 读。

## v3 落位（2026-11-17，用户截图指定，台账见 `docs/superpowers/sdd/2026-11-17-castle-estate-exterior/progress.md`）

1. 庄园整体搬到**风车前空地**：`SITE.angle = 256°`、`centerR = 1050`、`topR/bottomR = 972.5/1127.5`；`AXIS_X/AXIS_Y/ROT_Y = 166°/256°/−166°`。最近土路（`world.js` CUTS[1]）净距 38.7m。
2. 平台标高改为 **70m**（墙外草地 59.6–68.2m，地基全周露出草地），统一由 `ESTATE_Y` 推导；下文所有「128.5」按 `ESTATE_Y` 读，`BUILDINGS.top`/`WATER_TOWER.top` 已改成 `ESTATE_Y + 相对高`。
3. 院墙沿草面加 2.2m 石砌基脚（外凸 0.2m，露草约 1.2m）。
4. 入口大台阶改为 67.8 → 70（上坡）；`CEREMONIAL_PATH` 固定回城堡 210° 门，不再跟随 `SITE.angle`。
5. Task 6 起的 `const base = 124.5/128.5` 一律按 **`ESTATE_Y`** 读。

## v4 裁决（2026-11-17，用户指令「不建第二个门」）

**Task 7 整体取消**：城堡 210° 不建第二座城门，因此 `CEREMONIAL_PATH` 与 `estatePathAt` 一并删除，v3 第 4 条里「`CEREMONIAL_PATH` 固定回城堡 210° 门」作废。`world.js` 里 9 处排除判断只保留 `estateAt`。

删除后 210° 径向植被按常规规则回填（树篱守卫在原布局实测 0 命中，RNG 序列不变）。代价：城堡 210° 一侧恢复为整面实墙；如果以后改主意要开第二道门，需要重建这条走廊并把 9 处判断加回去。

## Global Constraints

- **构建号**：仓库现状（`0496591`）已经是 `index.html → main.js?v=20261130i`、`main.js → world.js?v=20261130i`，所以本计划统一用下一档 **`20261130j`**：新增/修改的 `estate-data.js`、`estate.js` 互相 import 用 `j`；Task 10 把 `index.html` 入口与 `main.js` 里的 `world.js` import 一起 bump 到 `j`。改 JS 不 bump = 浏览器吃旧代码。
- **确定性**：庄园几何只用 `rng.fork(12021)`；不得在 `vrng` 流里插入任何新调用。排除镇子/树时先算完随机参数，再跳过几何写入。
- **坐标系**：总平面 `x` 向右（SSW），`y` 向下（WNW）；世界角 **210°**；`siteToWorld` / `worldToSite` 是唯一换算入口。建筑在庄园根节点内用总平面坐标直接摆，根节点 `rotation.y = -120°`。
- **台地标高**：上 128.5m、中 124.5m、下 118m；台地之间挡土墙 4m / 6.5m。四周外边界是**填方**（实测最深约 12m），院墙兼作挡土墙，墙脚逐段下到 `groundAtSite − 1`，台面上再露 2.2m。
- **性能**：庄园外景 ≤ 40 draw calls、≤ 120k 三角形；所有几何按类别塞进一个顶点色批次，`finish` 只产生主体 + 描边两个 mesh。
- **预览服务器**：本 worktree 用 `node tools/serve.mjs 8901`（8900 服务的是主工作区，打过去看到的是旧分支）。所有 `tools/shot.mjs` 调用必须带 `SHOT_BASE=http://localhost:8901`——漏了会静默截到旧代码。
- **截图**：全部 headless Chrome（`tools/shot.mjs`），不弹前台窗口；QA 图只贴路径，不主动 `open`。
- **提交**：每个 Task 末尾单独 commit；不把主工作区已有的未提交改动混进庄园提交。每条提交说明末尾必须带一行 `Co-Authored-By: Claude Code <noreply@anthropic.com>`（各 Task 的提交命令已写好）。
- **语言**：代码注释、提交说明用简体中文；技术标识保留原文。

## Scope

本计划只做 **Phase 1 外景**。Phase 2（下鸟/骑手步行、主宅室内、`pipeline.setScene`）和 Phase 3（独立建筑室内、音频）各自另写计划。Phase 1 的“步行”指现有鸟落地后的地面行走，不是骑手下鸟。

---

### Task 0: 开 worktree 与基线

**Files:**
- 无代码改动；只准备隔离工作区。

**Interfaces:**
- Consumes: 当前 `main` HEAD。
- Produces: 一个干净的 `feat/castle-estate` worktree，后续所有任务在这里提交。

- [ ] **Step 1: 记录主工作区状态**

```bash
git status --short
git log -1 --oneline
git show HEAD:index.html | grep "main.js?v="
```

已知状态（2026-11-17 15:52）：

- HEAD 是 `0496591`（`perf: 顶点属性打包 + 院子草改成可选`），入口构建号 `main.js?v=20261130i`。
- 这批改动**已经提交**：`newBatch()` 从 JS 数组换成定型数组 `VBuf`（`pos`/`nor`/`col`/`cls` 都是 `{push3,push1,take}`），`finish()` 改为 `B.xxx.take()`。
- 主工作区只剩未跟踪的 `docs/superpowers/`、`docs/diagrams/`、`.claude/`。

- [ ] **Step 2: 确认基线可提交**

```bash
git status --short
```

预期：**没有任何 `M` 行**。

- 若出现 `M` 行：停下，让用户先提交或 stash；**不得**把主工作区的改动卷进 Task 1 的庄园提交。
- `.claude/` 不进版本库（本机会话目录），`docs/superpowers/` 与 `docs/diagrams/` 由 Step 4 拷进 worktree 后随文档提交。

- [ ] **Step 3: 创建 worktree**

```bash
git worktree add ../ghibli-ride-estate -b feat/castle-estate HEAD
cd ../ghibli-ride-estate
git status --short
git log -1 --oneline
```

预期：`git status` 干净（doc 目录还没拷），HEAD 与主工作区相同，分支为 `feat/castle-estate`。

- [ ] **Step 4: 复制未跟踪的 spec 与图**

若 spec/图只在主工作区：

```bash
mkdir -p docs/superpowers/specs docs/superpowers/plans docs/diagrams
cp ../ghibli-ride/docs/superpowers/specs/2026-11-17-castle-estate-design.md docs/superpowers/specs/
cp ../ghibli-ride/docs/superpowers/plans/2026-11-17-castle-estate-exterior.md docs/superpowers/plans/
cp ../ghibli-ride/docs/diagrams/estate-floorplan.svg docs/diagrams/
cp ../ghibli-ride/docs/diagrams/estate-floorplan.png docs/diagrams/
```

- [ ] **Step 5: 确认测试基线**

```bash
npm test
```

预期：现有 `tools/*.test.mjs` 全过。

---

### Task 1: `estate-data.js` 纯数据与单元测试

**Files:**
- Create: `estate-data.js`
- Create: `tools/estate.test.mjs`

**Interfaces:**
- Consumes: 无（不 import three、不读 DOM）。
- Produces:
  - `SITE`、`SITE_CENTER`、`AXIS_X`、`AXIS_Y`、`ROT_Y`
  - `siteToWorld(x, y) -> { x, z }`
  - `worldToSite(x, z) -> { x, y }`
  - `terraceHeightAt(y) -> number`
  - `estateGroundAt(x, z) -> number | null`
  - `estateAt(x, z, buffer=12) -> 0..1`
  - `estateContains(x, z, margin=0) -> boolean`
  - `estateTopAtSite(lx, ly) -> number`（`-1e9` = 无建筑）
  - `estateBlocked(x, z) -> boolean`
  - `BUILDINGS`、`DOORS`、`ROADS`、`TERRACES`、`TERRACE_STAIRS`、`ENTRY_STAIR`、`COURTYARD`、`WELL`、`PERGOLA`、`BENCHES`、`FRUIT_TREES`、`WATER_TOWER`、`GATES`、`WALL_BANDS`、`OPENINGS`、`OBSTACLES`

- [ ] **Step 1: 写失败测试 `tools/estate.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE, SITE_CENTER, siteToWorld, worldToSite,
  terraceHeightAt, estateGroundAt, estateAt, estateContains, estatePathAt,
  estateTopAtSite, estateBlocked,
  BUILDINGS, DOORS, ROADS, TERRACES, TERRACE_STAIRS, ENTRY_STAIR, CEREMONIAL_PATH,
  COURTYARD, WELL, PERGOLA, BENCHES, FRUIT_TREES, WATER_TOWER,
  GATES, WALL_BANDS, OPENINGS, OBSTACLES,
} from '../estate-data.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const g = (x, y) => { const p = siteToWorld(x, y); return estateGroundAt(p.x, p.z); };
const a = (x, y) => { const p = siteToWorld(x, y); return estateAt(p.x, p.z); };
const c = (x, y, m = 0) => { const p = siteToWorld(x, y); return estateContains(p.x, p.z, m); };
const polar = (r, deg) => {
  const t = deg * Math.PI / 180;
  return { x: Math.cos(t) * r, z: Math.sin(t) * r };
};

test('场地映射：中心/上边界/下边界的半径正确', () => {
  const c = siteToWorld(55, 77.5);
  near(c.x, SITE_CENTER.x, 1e-6);
  near(c.z, SITE_CENTER.z, 1e-6);

  for (const [y, r] of [[0, 408], [77.5, 485.5], [155, 563]]) {
    const p = siteToWorld(55, y);
    near(Math.hypot(p.x, p.z), r, 0.02);
  }
});

test('siteToWorld / worldToSite 往返', () => {
  for (const [x, y] of [[0, 0], [110, 0], [0, 155], [110, 155], [55, 77.5], [33, 8], [106, 114]]) {
    const p = siteToWorld(x, y);
    const q = worldToSite(p.x, p.z);
    near(q.x, x, 1e-9);
    near(q.y, y, 1e-9);
  }
});

test('台地标高与台阶坡道', () => {
  near(terraceHeightAt(0), 128.5);
  near(terraceHeightAt(41.9), 128.5);
  near(terraceHeightAt(42), 124.5);
  near(terraceHeightAt(96.9), 124.5);
  near(terraceHeightAt(97), 118);
  near(terraceHeightAt(155), 118);

  near(g(55, 20), 128.5);
  near(g(55, 70), 124.5);
  near(g(55, 120), 118);
  // 中层大台阶：y=42 -> 128.5，y=48 -> 124.5
  near(g(55, 45), 126.5);
  // 下层大台阶：y=97 -> 124.5，y=104 -> 118
  near(g(55, 100.5), 121.25);
  // 入口大台阶：y=-11 -> 130.2（环镇路面），y=0 -> 128.5。
  // 实测 210° 环镇路地形 129.17 + 路面抬升 1.0 ≈ 130.2，落差只有 1.7m。
  near(g(55, -5.5), 129.35);
  assert.equal(g(55, 200), null);
});

test('庄园缓冲：内部 1、12m 外 0、边界连续', () => {
  assert.equal(a(55, 77.5), 1);
  assert.equal(a(55, 77.5 + 155 + 20), 0);
  assert.equal(c(55, 77.5, 0), true);
  assert.equal(c(55, -5, 0), false);
});

test('仪式步道走廊：210° 径向、8m 路面 + 缓冲', () => {
  const p0 = polar(250, 210);
  const p1 = polar(250, 218);
  const p2 = polar(430, 210);
  assert.equal(estatePathAt(p0.x, p0.z), true);
  assert.equal(estatePathAt(p1.x, p1.z), false);
  assert.equal(estatePathAt(p2.x, p2.z), false);
  assert.equal(CEREMONIAL_PATH.r1, 397);
});

test('建筑都在庄园内且互不重叠', () => {
  for (const b of BUILDINGS) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SITE.w && b.y + b.d <= SITE.d, `${b.id} 越界`);
  }
  for (let i = 0; i < BUILDINGS.length; i++) {
    for (let j = i + 1; j < BUILDINGS.length; j++) {
      const a = BUILDINGS[i], b = BUILDINGS[j];
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.d && a.y + a.d > b.y;
      assert.equal(overlap, false, `${a.id} 与 ${b.id} 重叠`);
    }
  }
});

test('门锚点：外侧在墙外、内侧在建筑内、atLocal 在墙上', () => {
  const byId = Object.fromEntries(BUILDINGS.map((b) => [b.id, b]));
  const rect = (b) => ({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.d });
  const inside = (p, r) => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.y0 && p[1] < r.y1;
  const outside = (p, r) => p[0] < r.x0 || p[0] > r.x1 || p[1] < r.y0 || p[1] > r.y1;
  for (const d of DOORS) {
    const b = byId[d.building];
    const r = rect(b);
    assert.ok(outside(d.outsideSite, r), `${d.id} outsideSite 在建筑内`);
    assert.ok(inside(d.insideLocal.map((v, i) => [b.x, b.y][i] + v), r), `${d.id} insideLocal 在建筑外`);
    const lx = b.x + d.atLocal[0], ly = b.y + d.atLocal[1];
    const onEdge = (Math.abs(lx - r.x0) < 1e-6 || Math.abs(lx - r.x1) < 1e-6
      || Math.abs(ly - r.y0) < 1e-6 || Math.abs(ly - r.y1) < 1e-6);
    assert.ok(onEdge, `${d.id} atLocal 不在墙上`);
  }
});

test('屋面高度：建筑内返回顶、院子返回 -1e9', () => {
  // 主宅顶取烟囱帽（base 128.5 + 14.6 + 0.3），不是屋脊：飞行净空要按最高构件算。
  near(estateTopAtSite(55, 19), 143.4);
  near(estateTopAtSite(19, 59), 134.6);
  near(estateTopAtSite(93, 58), 131.6);
  near(estateTopAtSite(28, 109), 124.0);
  near(estateTopAtSite(53, 110.5), 122.7);
  near(estateTopAtSite(66, 110), 128.5);
  assert.equal(estateTopAtSite(55, 63), -1e9);
});

test('碰撞：建筑/院墙/挡土墙挡路，门洞与台阶可过', () => {
  const at = (x, y) => {
    const p = siteToWorld(x, y);
    return estateBlocked(p.x, p.z);
  };
  assert.equal(at(55, 19), true, '主宅内');
  assert.equal(at(55, 60), false, '院子中间');
  assert.equal(at(30, 0), true, '上院墙');
  assert.equal(at(55, 0), false, '主门洞');
  assert.equal(at(30, 42), true, '4m 挡土墙');
  assert.equal(at(55, 45), false, '中层大台阶');
  assert.equal(at(0, 129), false, '左服务门');
  assert.equal(at(110, 128), false, '右车行口');
  assert.equal(at(55, 155), true, '下院墙');
  assert.equal(at(WELL.x, WELL.y), true, '井');
  assert.equal(at(55, -20), false, '庄园外');
});

test('数据表完整、尺寸与 spec 一致', () => {
  assert.equal(TERRACES.length, 3);
  assert.equal(TERRACE_STAIRS.length, 2);
  assert.equal(ENTRY_STAIR.steps, 8);
  assert.equal(COURTYARD.w, 40);
  assert.equal(COURTYARD.d, 30);
  assert.equal(PERGOLA.posts.length, 4);
  assert.equal(BENCHES.length, 2);
  assert.equal(FRUIT_TREES.length, 4);
  assert.equal(WATER_TOWER.r, 3);
  assert.ok(GATES.length >= 3);
  assert.ok(WALL_BANDS.length >= 6);
  assert.ok(Object.keys(OPENINGS).length >= 5);
  assert.ok(OBSTACLES.length >= 10);
  assert.ok(ROADS.length >= 6);
});
```

注意：`g` / `a` / `c` 三个 helper 已经写在测试文件顶部，后面的 Task 9 浏览器 eval 也用同一套语义，不要改成裸 `Object.values()`。

- [ ] **Step 2: 运行测试，确认失败**

Run:

```bash
npm test
```

Expected: FAIL，`Cannot find module '../estate-data.js'` 或导出缺失。

- [ ] **Step 3: 写 `estate-data.js`**

```js
// 城堡庄园（Site C, 210°）的纯数据与纯数学。
// 不 import three、不读 DOM、不消耗 RNG；Node 测试直接 import。
export const DEG = Math.PI / 180;

export const SITE = Object.freeze({
  angle: 210 * DEG,
  centerR: 485.5,
  topR: 408,
  bottomR: 563,
  w: 110,
  d: 155,
  centerX: 55,
  centerY: 77.5,
});

export const SITE_CENTER = Object.freeze({
  x: Math.cos(SITE.angle) * SITE.centerR,
  z: Math.sin(SITE.angle) * SITE.centerR,
});

export const AXIS_X = Object.freeze({ x: Math.cos(120 * DEG), z: Math.sin(120 * DEG) });
export const AXIS_Y = Object.freeze({ x: Math.cos(210 * DEG), z: Math.sin(210 * DEG) });
export const ROT_Y = -120 * DEG;

export function siteToWorld(x, y) {
  return {
    x: SITE_CENTER.x + (x - SITE.centerX) * AXIS_X.x + (y - SITE.centerY) * AXIS_Y.x,
    z: SITE_CENTER.z + (x - SITE.centerX) * AXIS_X.z + (y - SITE.centerY) * AXIS_Y.z,
  };
}

export function worldToSite(x, z) {
  const dx = x - SITE_CENTER.x;
  const dz = z - SITE_CENTER.z;
  return {
    x: SITE.centerX + dx * AXIS_X.x + dz * AXIS_X.z,
    y: SITE.centerY + dx * AXIS_Y.x + dz * AXIS_Y.z,
  };
}

export const TERRACES = Object.freeze([
  Object.freeze({ id: 'upper', y0: 0, y1: 42, height: 128.5 }),
  Object.freeze({ id: 'middle', y0: 42, y1: 97, height: 124.5 }),
  Object.freeze({ id: 'lower', y0: 97, y1: 155, height: 118 }),
]);

export const TERRACE_STAIRS = Object.freeze([
  Object.freeze({ x0: 51, x1: 59, y0: 42, y1: 48, h0: 128.5, h1: 124.5 }),
  Object.freeze({ x0: 51, x1: 59, y0: 97, y1: 104, h0: 124.5, h1: 118 }),
]);

export const ENTRY_STAIR = Object.freeze({
  x0: 52, x1: 58, y0: -11, y1: 0, h0: 130.2, h1: 128.5, width: 6, steps: 8,
});

export function terraceHeightAt(y) {
  if (y < 42) return 128.5;
  if (y < 97) return 124.5;
  return 118;
}

export function estateGroundAt(x, z) {
  const p = worldToSite(x, z);
  const lx = p.x;
  const ly = p.y;
  // 入口大台阶：在庄园轮廓外 11m 的走廊里，把自然坡切成直跑梯的坡道。
  if (lx >= ENTRY_STAIR.x0 && lx <= ENTRY_STAIR.x1
    && ly >= ENTRY_STAIR.y0 && ly <= ENTRY_STAIR.y1) {
    const t = (ly - ENTRY_STAIR.y0) / (ENTRY_STAIR.y1 - ENTRY_STAIR.y0);
    return ENTRY_STAIR.h0 + (ENTRY_STAIR.h1 - ENTRY_STAIR.h0) * t;
  }
  if (lx < 0 || lx > SITE.w || ly < 0 || ly > SITE.d) return null;
  for (const s of TERRACE_STAIRS) {
    if (lx >= s.x0 && lx <= s.x1 && ly >= s.y0 && ly <= s.y1) {
      const t = (ly - s.y0) / (s.y1 - s.y0);
      return s.h0 + (s.h1 - s.h0) * t;
    }
  }
  return terraceHeightAt(ly);
}

export function estateContains(x, z, margin = 0) {
  const p = worldToSite(x, z);
  return p.x >= -margin && p.x <= SITE.w + margin
    && p.y >= -margin && p.y <= SITE.d + margin;
}

export function estateAt(x, z, buffer = 12) {
  const p = worldToSite(x, z);
  const dx = Math.max(0, -p.x, p.x - SITE.w);
  const dy = Math.max(0, -p.y, p.y - SITE.d);
  const d = Math.hypot(dx, dy);
  if (d >= buffer) return 0;
  if (d === 0) return 1;
  const t = 1 - d / buffer;
  return t * t * (3 - 2 * t);
}

// 城堡 210° 门到环镇路的仪式步道：8m 宽，210° 径向；排除民居/树/树篱用半宽 + 缓冲。
export const CEREMONIAL_PATH = Object.freeze({
  angle: SITE.angle, r0: 154, r1: 397, half: 6,
});

export function estatePathAt(x, z, margin = 0) {
  const r = Math.hypot(x, z);
  if (r < CEREMONIAL_PATH.r0 - margin || r > CEREMONIAL_PATH.r1 + margin) return false;
  let da = Math.atan2(z, x) - CEREMONIAL_PATH.angle;
  da = Math.atan2(Math.sin(da), Math.cos(da));
  return Math.abs(da) * r <= CEREMONIAL_PATH.half + margin;
}

const building = (id, name, x, y, w, d, wallH, roofH, roof, top) => Object.freeze({
  id, name, x, y, w, d, wallH, roofH, roof, top,
});

export const BUILDINGS = Object.freeze([
  building('main', '主宅', 33, 8, 44, 22, 6.9, 4.5, 'slate', 143.4),
  building('music', '琴房', 12, 52, 14, 14, 4.2, 5.2, 'tile', 134.6),
  building('game', '游戏厅', 80, 52, 26, 12, 4.0, 2.2, 'blue', 131.6),
  building('workshop', '工坊', 18, 104, 20, 10, 3.8, 1.8, 'shed', 124.0),
  building('carwash', '洗车间', 46, 106, 14, 9, 4.2, 0, 'canopy', 122.7),
]);

export const DOORS = Object.freeze([
  Object.freeze({
    id: 'main-entry', building: 'main', atLocal: [21, 0], outsideSite: [54, 7],
    insideLocal: [21, 1.5], interior: 'main', spawn: 'foyer',
  }),
  Object.freeze({
    id: 'main-rear', building: 'main', atLocal: [14.5, 22], outsideSite: [47.5, 31],
    insideLocal: [14.5, 20.8], interior: 'main', spawn: 'dining',
  }),
  Object.freeze({
    id: 'music-entry', building: 'music', atLocal: [14, 7], outsideSite: [27, 59],
    insideLocal: [12.5, 7], interior: 'music', spawn: 'music',
  }),
  Object.freeze({
    id: 'game-entry', building: 'game', atLocal: [0, 6], outsideSite: [79, 58],
    insideLocal: [1.5, 6], interior: 'game', spawn: 'game',
  }),
  Object.freeze({
    id: 'workshop-entry', building: 'workshop', atLocal: [10, 0], outsideSite: [28, 103],
    insideLocal: [10, 1.5], interior: 'workshop', spawn: 'workshop',
  }),
]);

export const ROADS = Object.freeze([
  Object.freeze({ id: 'forecourt', x0: 48, y0: 0, x1: 62, y1: 8, kind: 'stone' }),
  Object.freeze({ id: 'rear-path', x0: 53, y0: 34, x1: 57, y1: 42, kind: 'stone' }),
  Object.freeze({ id: 'court-axis', x0: 53, y0: 78, x1: 57, y1: 97, kind: 'stone' }),
  Object.freeze({ id: 'lower-axis', x0: 53, y0: 104, x1: 57, y1: 155, kind: 'gravel' }),
  Object.freeze({ id: 'service', x0: 0, y0: 127, x1: 110, y1: 131, kind: 'gravel' }),
  Object.freeze({ id: 'lower-cross', x0: 14, y0: 117, x1: 90, y1: 121, kind: 'gravel' }),
  Object.freeze({ id: 'court-cross', x0: 26, y0: 61, x1: 80, y1: 65, kind: 'stone' }),
]);

export const COURTYARD = Object.freeze({ x: 35, y: 48, w: 40, d: 30 });
export const WELL = Object.freeze({ x: 55, y: 65, r: 3.2 });
export const PERGOLA = Object.freeze({
  x0: 60, y0: 70, x1: 68, y1: 74,
  posts: Object.freeze([[60, 70], [68, 70], [60, 74], [68, 74]]),
});
export const BENCHES = Object.freeze([
  Object.freeze({ x: 49.5, y: 69.5 }),
  Object.freeze({ x: 57.5, y: 69.5 }),
]);
export const FRUIT_TREES = Object.freeze([
  Object.freeze([39, 74]), Object.freeze([74, 74]),
  Object.freeze([39, 51]), Object.freeze([71, 51]),
]);
export const WATER_TOWER = Object.freeze({ x: 66, y: 110, r: 3, top: 128.5 });

export const OPENINGS = Object.freeze({
  'main-gate': Object.freeze({ x0: 52, y0: -2, x1: 58, y1: 2 }),
  'service-gate': Object.freeze({ x0: -2, y0: 126, x1: 2, y1: 132 }),
  'vehicle-gate': Object.freeze({ x0: 108, y0: 126, x1: 112, y1: 131 }),
  'stair-1': Object.freeze({ x0: 51, y0: 41, x1: 59, y1: 49 }),
  'stair-2': Object.freeze({ x0: 51, y0: 96, x1: 59, y1: 105 }),
});

export const GATES = Object.freeze(Object.entries(OPENINGS).map(([id, r]) =>
  Object.freeze({ id, ...r })));

export const WALL_BANDS = Object.freeze([
  Object.freeze({ id: 'top', x0: -0.7, y0: -0.7, x1: 110.7, y1: 0.7, gate: 'main-gate' }),
  Object.freeze({ id: 'left', x0: -0.7, y0: 0, x1: 0.7, y1: 155, gate: 'service-gate' }),
  Object.freeze({ id: 'right', x0: 109.3, y0: 0, x1: 110.7, y1: 155, gate: 'vehicle-gate' }),
  Object.freeze({ id: 'bottom', x0: 0, y0: 154.3, x1: 110, y1: 155.7, gate: null }),
  Object.freeze({ id: 'terrace-1', x0: 0, y0: 41.4, x1: 110, y1: 42.6, gate: 'stair-1' }),
  Object.freeze({ id: 'terrace-2', x0: 0, y0: 96.4, x1: 110, y1: 97.6, gate: 'stair-2' }),
]);

export const OBSTACLES = Object.freeze([
  Object.freeze({ type: 'circle', x: WELL.x, y: WELL.y, r: WELL.r + 0.4 }),
  Object.freeze({ type: 'circle', x: WATER_TOWER.x, y: WATER_TOWER.y, r: WATER_TOWER.r + 0.4 }),
  ...PERGOLA.posts.map(([x, y]) => Object.freeze({ type: 'circle', x, y, r: 0.45 })),
  ...BENCHES.map((b) => Object.freeze({
    type: 'rect', x0: b.x - 1.2, y0: b.y - 0.5, x1: b.x + 1.2, y1: b.y + 0.5,
  })),
  ...FRUIT_TREES.map(([x, y]) => Object.freeze({ type: 'circle', x, y, r: 0.55 })),
]);

const inRect = (lx, ly, r) => lx >= r.x0 && lx <= r.x1 && ly >= r.y0 && ly <= r.y1;

export function estateTopAtSite(lx, ly) {
  let top = -1e9;
  for (const b of BUILDINGS) {
    if (lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.d && b.top > top) top = b.top;
  }
  const dx = lx - WATER_TOWER.x;
  const dy = ly - WATER_TOWER.y;
  const rr = WATER_TOWER.r + 0.6;
  if (dx * dx + dy * dy <= rr * rr && WATER_TOWER.top > top) top = WATER_TOWER.top;
  return top;
}

export function estateBlocked(x, z) {
  const p = worldToSite(x, z);
  const lx = p.x;
  const ly = p.y;
  if (lx < -3 || lx > SITE.w + 3 || ly < -13 || ly > SITE.d + 3) return false;

  for (const b of BUILDINGS) {
    if (lx >= b.x - 0.5 && lx <= b.x + b.w + 0.5
      && ly >= b.y - 0.5 && ly <= b.y + b.d + 0.5) return true;
  }

  for (const band of WALL_BANDS) {
    if (!inRect(lx, ly, band)) continue;
    const op = band.gate ? OPENINGS[band.gate] : null;
    if (op && inRect(lx, ly, op)) continue;
    return true;
  }

  for (const o of OBSTACLES) {
    if (o.type === 'circle') {
      const dx = lx - o.x;
      const dy = ly - o.y;
      if (dx * dx + dy * dy <= o.r * o.r) return true;
    } else if (inRect(lx, ly, o)) return true;
  }
  return false;
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run:

```bash
npm test
```

Expected: `estate.test.mjs` 全过；现有测试不回归。

- [ ] **Step 5: 提交**

```bash
git add estate-data.js tools/estate.test.mjs
git commit -m "feat(estate): 庄园总平面数据与纯数学层" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: `heightAt` 台地混合与农田/林地掩码

**Files:**
- Modify: `world.js:8-10`（import）
- Modify: `world.js:88-116`（`heightAt`）
- Modify: `world.js:157-169`（`forestAt` / `farmAt`）

**Interfaces:**
- Consumes: `estateGroundAt`、`estateAt`。
- Produces: 庄园轮廓内 `heightAt` 返回台地/坡道高度；庄园 +12m 内不再铺农田/森林。

- [ ] **Step 1: 加 import**

```js
import { estateGroundAt, estateAt, estatePathAt } from './estate-data.js?v=20261130j';
```

- [ ] **Step 2: `heightAt` 早退**

```js
export function heightAt(x, z) {
  const eg = estateGroundAt(x, z);
  if (eg !== null) return eg;
  const r = Math.hypot(x, z);
  // …以下保持原样
```

- [ ] **Step 3: `forestAt` / `farmAt` 掩码**

```js
function forestAt(x, z) {
  if (estateAt(x, z) > 0.01 || estatePathAt(x, z)) return 0;
  return clamp((fbm(x * 0.0013 + 9.4, z * 0.0013 - 3.1, 3) - 0.55) * 4.6, 0, 1);
}

function farmAt(x, z, ny, y) {
  if (estateAt(x, z) > 0.01 || estatePathAt(x, z)) return 0;
  const r = Math.hypot(x, z);
  // …以下保持原样
```

- [ ] **Step 4: 浏览器抽样验证**

启动预览服务器（若没在跑）：

```bash
node tools/serve.mjs 8900
```

另开一个 shell。Task 2 时 `world.estate` 还没建，eval 里用数据层同一套映射公式：

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview' /tmp/estate-qa/task2-height.png --t=0 \
  --eval='(()=>{const w=window.__world;const C={x:Math.cos(210*Math.PI/180)*485.5,z:Math.sin(210*Math.PI/180)*485.5};const U={x:Math.cos(120*Math.PI/180),z:Math.sin(120*Math.PI/180)};const V={x:Math.cos(210*Math.PI/180),z:Math.sin(210*Math.PI/180)};const s=(x,y)=>({x:C.x+(x-55)*U.x+(y-77.5)*V.x,z:C.z+(x-55)*U.z+(y-77.5)*V.z});const g=(x,y)=>{const p=s(x,y);return w.heightAt(p.x,p.z)};return {upper:g(55,20),middle:g(55,70),lower:g(55,120),stair1:g(55,45),stair2:g(55,100.5),entry:g(55,-5.5),outside:g(55,-20)}})()'
```

Expected（打印在 `[eval]`）：

```json
{ "upper": 128.5, "middle": 124.5, "lower": 118, "stair1": 126.5, "stair2": 121.25, "entry": 129.35, "outside": 129.3 左右 }
```

`outside` 是自然坡（实测 210° 方向 r≈388 处 129.32），与台阶顶 130.2 接近——说明入口是「从环镇路走 8 级台阶下到上平台」，不是把山坡整片削平。

- [ ] **Step 5: 提交**

```bash
git add world.js
git commit -m "feat(estate): 台地标高接入 heightAt，庄园内排除农田与林地" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: `estate.js` 骨架、台地平台、挡土墙、院墙与道路

**Files:**
- Create: `estate.js`
- Modify: `world.js`（import、`H` 上下文、调用 `buildEstate`、`return` 暴露 `estate`）
- Create: `tools/estate-cam.js`（QA 机位）

**Interfaces:**
- Consumes: `H = { newBatch, addGeo, addGeoVC, box, xf, cyl, coneGeo, archGeo, finish, setClass, CLS, P, heightAt }`、`MAT.v`、`outlineMat`、`rng`。
- Produces:
  - `buildEstate({ H, MAT, outlineMat, rng }) -> { group, siteToWorld, worldToSite, blocked, topAt, contains, buildings }`
  - `world.estate` 对象（供 `main.js` 与 QA 使用）。

- [ ] **Step 1: 写 `estate.js` 骨架**

> 批次缓冲已经是定型数组 `VBuf`（`pos/nor/col/cls` 只有 `push3`/`push1`/`take`）。庄园只用 `H.box` / `H.addGeo` / `H.addGeoVC` 写几何，**不要直接 `B.pos.push(...)`**。



```js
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
      const cuts = [from, to];
      for (const [g0, g1] of gaps) {
        if (g0 > from && g0 < to) cuts.push(g0);
        if (g1 > from && g1 < to) cuts.push(g1);
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c < cuts.length - 1; c++) {
        const ca = cuts[c];
        const cb = cuts[c + 1];
        if (gaps.some(([g0, g1]) => ca >= g0 && cb <= g1)) continue;
        const n = Math.max(1, Math.ceil((cb - ca) / 8));
        for (let i = 0; i < n; i++) {
          const s0 = ca + (cb - ca) * (i / n);
          const s1 = ca + (cb - ca) * ((i + 1) / n);
          const mid = (s0 + s1) / 2;
          const mx = axis === 'x' ? mid : fixed;
          const my = axis === 'x' ? fixed : mid;
          const top = topFn(mid);
          const gy = groundAtSite(mx, my) - 1.0;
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
    // 上边界：4m 挡土墙兼院墙，中间切 6m 主门洞。
    edgeWall('x', 0, 0, SITE.w, () => 132.2, [[52, 58]]);
    // 左右侧墙：台面以上 2.2m，墙脚贴地形下探；下层留服务门 / 车行口。
    edgeWall('z', 0, 0, SITE.d, (y) => terraceHeightAt(y) + 2.2, [[126, 132]]);
    edgeWall('z', SITE.w, 0, SITE.d, (y) => terraceHeightAt(y) + 2.2, [[126, 131]]);
    // 下边界：填方最深（约 12m），顶上加 1.1m 矮墙，院子仍能看出去。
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
        boxL(s.x1 - s.x0, 0.5, dy + 0.04,
          (s.x0 + s.x1) / 2, top - 0.25, s.y0 + dy * (i + 0.5), P.stoneCool);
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
    H.addGeo(B, H.archGeo(5.2, 3.4, 0.9), H.xf(55, 128.5, -0.3, 0, 0), P.winDark);
    H.addGeo(B, H.archGeo(6.0, 3.8, 0.8), H.xf(55, 128.5, -0.2, 0, 0), P.trim);
    H.setClass(CLS.wood);
    boxL(0.2, 2.8, 2.6, 53.2, 129.9, -0.8, P.barkDark);
    boxL(0.2, 2.8, 2.6, 56.8, 129.9, -0.8, P.barkDark);

    // 左服务门：4m 洞口（下层台地 118m）
    for (const y of [126, 132]) {
      boxL(1.4, 3.8, 1.4, 0, 119.9, y, P.stoneWarm);
      boxL(1.8, 0.3, 1.8, 0, 122.0, y, P.trim);
    }
    H.addGeo(B, H.archGeo(4.2, 3.0, 0.8), H.xf(0.4, 118.2, 129, 0, Math.PI / 2), P.winDark);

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
```

- [ ] **Step 2: 接到 `world.js`**

在 `world.js` 顶部加：

```js
import { buildEstate } from './estate.js?v=20261130j';
```

在 `buildWorld` 里、城堡/镇子/树都建完之后、`castleTopAt` 定义之前，插入：

```js
  // ══ 12. 城堡庄园（Site C, 210°）═══════════════════════════════
  const H = {
    newBatch, addGeo, addGeoVC, box, xf, cyl, coneGeo, archGeo, finish,
    setClass, CLS, P, heightAt,
  };
  const estate = buildEstate({ H, MAT, outlineMat, rng });
  group.add(estate.group);
```

在 `return` 里加：

```js
    estate,
```

- [ ] **Step 3: 加 QA 机位 `tools/estate-cam.js`**

```js
(() => {
  const d = window.__demo;
  const w = window.__world;
  if (!d || !w || !w.estate) return 'no estate';
  // __demo 上没有 bird，鸟在 controller 的返回对象里。
  if (d.controller.bird) d.controller.bird.visible = false;
  d.controller.update = () => {};

  const pose = new URLSearchParams(location.search).get('pose') || 'overview';
  const p = (x, y) => w.estate.siteToWorld(x, y);
  const poses = {
    overview: { eye: [55, 245], h: 190, look: [55, 55], lh: 122, fov: 52 },
    gate: { eye: [55, -95], h: 175, look: [55, 30], lh: 126, fov: 50 },
    court: { eye: [55, 88], h: 130.5, look: [55, 28], lh: 131, fov: 55 },
    service: { eye: [55, 178], h: 132, look: [55, 112], lh: 119, fov: 55 },
    aerial: { eye: [-35, 215], h: 210, look: [55, 55], lh: 120, fov: 50 },
  };
  const q = poses[pose] || poses.overview;
  const e = p(...q.eye);
  const t = p(...q.look);
  d.camera.fov = q.fov;
  d.camera.updateProjectionMatrix();
  d.camera.position.set(e.x, q.h, e.z);
  d.camera.lookAt(t.x, q.lh, t.z);
  return new Promise((resolve) => setTimeout(() => resolve({
    pose,
    calls: d.renderer.info.render.calls,
    tris: d.renderer.info.render.triangles,
  }), 500));
})()
```

- [ ] **Step 4: 截图检查平台/院墙**

```bash
mkdir -p /tmp/estate-qa
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task3-overview.png --t=0 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=aerial&light=afternoon&season=summer&weather=clear' \
  /tmp/estate-qa/task3-aerial.png --t=0 --evalFile=tools/estate-cam.js
```

检查：三级平台不悬空——**重点看左侧和下沿外侧**，院墙必须一路落到自然地面，不能露出台板底面；挡土墙连续；院墙三个门洞（主门/左服务门/右车行口）与两处大台阶都通；入口大台阶落在环镇路上；没有地形穿台。只贴路径，不主动 `open`。

> **实现后补充（fix round 1 裁决，2026-11-17）**：以下 4 条已成 Task 3 的一部分，后续任务在此基础上继续：
> 1. 外墙墙基必须**在轮廓外 2m** 采样自然地面（`groundAtSite` 走 `heightAt`，轮廓内返回台地标高，贴边采样会把 8~12m 填方读成 0）。
> 2. `finish` 的描边壳按 batch 原点缩放，绝对标高的 batch 会被抬高约 0.19m 盖住薄板；收尾统一 `geometry.translate(0,-118,0)` + `mesh.position.y = 118` 再进 root。
> 3. `world.js` 地形网格在庄园轮廓内取 `terraceHeightAt(siteY) - 0.5`（躺在 0.6m 台板厚度里），`heightAt` 语义不变；院内大台阶因此改实心箱体。
> 4. `archGeo` 是「封死的窗/门」惯例，门洞要用楔形块拼拱环 + 木过梁，不能整块 D 形板。


- [ ] **Step 5: 提交**

```bash
git add estate.js world.js tools/estate-cam.js
git commit -m "feat(estate): 台地平台、挡土墙、院墙与入口大台阶" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: 主宅外景

**Files:**
- Modify: `estate.js`（在 `buildApproach` 后加 `buildMainHouse`，并在 `finish` 前调用）

**Interfaces:**
- Consumes: Task 3 的 `B`、`boxL`、`plate`、`H`、`P`、`erng`。
- Produces: 主宅体量、屋顶、门廊、后廊、2F 阳台、窗、烟囱、老虎窗；`estateTopAtSite` 用烟囱帽 `143.4m` 作为飞行净空顶。

- [ ] **Step 1: 加 `buildMainHouse()`**

```js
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
    boxL(w, 6.1, d, cx, base + 3.85, cy, jit(P.stoneWarm, 0.05));
    boxL(w + 0.3, 0.22, d + 0.3, cx, base + 3.6, cy, P.trim);
    boxL(w + 0.6, 0.35, d + 0.6, cx, base + 6.9, cy, P.trim);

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
      boxL(3.8, 0.22, 2.8, x, roofY + 1.75, z, P.roofSlate, -0.25);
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
```

提示：`base + 11.4 - (z - cy) / half * rise` 里的 `cy` 是主宅中心 `y=19`；老虎窗在 `z=26.4` 时应得 `base+8.58`。若屋顶坡向算反，按截图把 `s` 或符号翻一次，不要改数据。

- [ ] **Step 2: 调用**

在 `buildApproach();` 后加：

```js
  buildMainHouse();
```

- [ ] **Step 3: 截图检查正立面与院子侧**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=gate&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task4-gate.png --t=0 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=court&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task4-court.png --t=0 --evalFile=tools/estate-cam.js
```

检查：门廊不穿屋顶、后廊接后门、阳台在卧室 B 下方、窗不落在门洞里、屋顶不反坡。

- [ ] **Step 4: 提交**

```bash
git add estate.js
git commit -m "feat(estate): 主宅外景体量、屋顶、门廊与阳台" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: 琴房、游戏厅、服务建筑与下层院子

**Files:**
- Modify: `estate.js`（加 `buildOutbuildings`，并在 `buildMainHouse` 后调用）

**Interfaces:**
- Consumes: Task 3/4 的批次与 helper。
- Produces: 琴房 `134.6m` 顶、游戏厅 `131.6m` 顶、工坊 `124.0m` 顶、洗车间 `122.7m`、水塔 `128.5m`、木料棚。

- [ ] **Step 1: 加 `buildOutbuildings()`**

```js
  function buildOutbuildings() {
    // ── 琴房：14×14，八角锥顶 ────────────────────────────────
    {
      const cx = 19, cy = 59, base = 124.5;
      H.setClass(CLS.stone);
      boxL(14.6, 0.6, 14.6, cx, base + 0.3, cy, P.stoneDeep);
      boxL(14, 4.2, 14, cx, base + 0.6 + 2.1, cy, jit(P.stoneWarm, 0.04));
      boxL(14.4, 0.3, 14.4, cx, base + 4.8, cy, P.trim);
      H.setClass(CLS.roof);
      H.addGeo(B, H.coneGeo(10.4, 5.2, 8), H.xf(cx, base + 4.8 + 2.6, cy), P.roof);
      H.setClass(CLS.accent);
      H.cyl(B, 0.06, 0.12, 2.2, 6, cx, base + 10.6, cy, P.gold);
      // 高窗：东墙（院子侧）与南墙
      for (const y of [56, 62]) {
        H.setClass(CLS.accent);
        boxL(0.16, 1.8, 2.2, 26.06, base + 2.9, y, P.winWarm);
      }
      H.setClass(CLS.accent);
      boxL(2.2, 1.8, 0.16, cx, base + 2.9, 66.06, P.winWarm);
      // 东门 + 两级石阶
      H.setClass(CLS.wood);
      boxL(0.2, 2.6, 1.4, 26.04, base + 1.3, 59, P.barkDark);
      H.setClass(CLS.stone);
      boxL(1.2, 0.18, 2.4, 26.8, base + 0.09, 59, P.stoneCool);
      boxL(1.2, 0.18, 2.4, 27.4, base + 0.27, 59, P.stoneCool);
      // 西墙隔声百叶
      H.setClass(CLS.wood);
      for (const y of [54, 64]) boxL(0.14, 1.1, 2.4, 12.06, base + 3.1, y, P.barkDark);
      // 门口长凳与花盆
      H.setClass(CLS.wood);
      boxL(0.5, 0.5, 2.0, 28.2, base + 0.25, 61.5, P.bark);
      H.setClass(CLS.foliage);
      H.addGeo(B, SPHERE, H.xf(28.2, base + 0.6, 57.2, 0, 0, 0, 0.5), P.leafB);
    }

    // ── 游戏厅：26×12，低坡蓝灰瓦 + 院子侧外廊 ─────────────
    {
      const cx = 93, cy = 58, base = 124.5;
      H.setClass(CLS.stone);
      boxL(26.6, 0.6, 12.6, cx, base + 0.3, cy, P.stoneDeep);
      boxL(26, 4.0, 12, cx, base + 0.6 + 2.0, cy, jit(P.stoneWarm, 0.04));
      boxL(26.4, 0.3, 12.4, cx, base + 4.6, cy, P.trim);
      H.setClass(CLS.roof);
      const half = 6.8, rise = 2.2;
      const slabL = Math.hypot(half, rise);
      const tilt = Math.atan2(rise, half);
      for (const s of [-1, 1]) {
        boxL(27.4, 0.3, slabL, cx, base + 4.6 + rise / 2, cy + s * half / 2,
          P.roofBlue, s * tilt);
      }
      boxL(27.6, 0.5, 1.0, cx, base + 6.85, cy,
        new THREE.Color(P.roofBlue).multiplyScalar(0.84).getHex());
      for (const x of [86, 102]) {
        H.setClass(CLS.stone);
        boxL(1.4, 3.6, 1.4, x, base + 6.2, cy, P.stoneDeep);
      }
      // 院子侧外廊：x=78..80，y=52..64
      H.setClass(CLS.wood);
      boxL(2.0, 0.3, 12, 79, base + 0.35, cy, P.bark);
      for (const y of [53, 58, 63]) {
        boxL(0.2, 2.8, 0.2, 78.2, base + 0.65 + 1.4, y, P.barkDark);
      }
      boxL(0.14, 0.12, 12, 78.2, base + 3.3, cy, P.barkDark);
      boxL(2.6, 0.2, 12.6, 79, base + 3.55, cy, P.roofBlue);
      // 三级石阶下院子
      H.setClass(CLS.stone);
      for (let i = 0; i < 3; i++) {
        boxL(1.0, 0.2, 2.4, 77.6 - i * 0.35, base + 0.1 + i * 0.1, cy, P.stoneCool);
      }
      // 门与窗
      H.setClass(CLS.wood);
      boxL(0.2, 2.6, 1.8, 80.04, base + 1.3, cy, P.barkDark);
      H.setClass(CLS.accent);
      for (const y of [54, 62]) boxL(0.16, 1.6, 2.4, 80.06, base + 1.9, y, P.winDark);
      for (const y of [56, 60]) boxL(0.16, 1.6, 2.4, 106.06, base + 1.9, y, P.winDark);
      H.setClass(CLS.stone);
    }

    // ── 工坊：20×10，单坡顶 ─────────────────────────────────
    {
      const cx = 28, cy = 109, base = 118;
      H.setClass(CLS.stone);
      boxL(20.6, 0.6, 10.6, cx, base + 0.3, cy, P.stoneDeep);
      boxL(20, 3.8, 10, cx, base + 0.6 + 1.9, cy, jit(P.stoneWarm, 0.05));
      boxL(20.4, 0.28, 10.4, cx, base + 4.4, cy, P.trim);
      H.setClass(CLS.roof);
      boxL(21, 0.3, 11, cx, base + 4.75, cy, P.roofAlt, -0.12);
      H.setClass(CLS.stone);
      boxL(1.5, 4.6, 1.5, 36, base + 5.6, 112, P.stoneDeep);
      H.setClass(CLS.wood);
      boxL(4.0, 2.8, 0.22, cx, base + 1.4, 104.06, P.barkDark);
      boxL(0.16, 2.4, 0.16, cx - 2.1, base + 1.2, 104.1, P.bark);
      boxL(0.16, 2.4, 0.16, cx + 2.1, base + 1.2, 104.1, P.bark);
      // 外部堆木
      H.setClass(CLS.wood);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3 - i; j++) {
          H.cyl(B, 0.35, 0.35, 3.2, 7, 13.2 + j * 0.75,
            base + 0.35 + i * 0.7, 105.5, P.bark);
        }
      }
      // 工具棚檐
      H.setClass(CLS.roof);
      boxL(6.0, 0.18, 1.6, 20, base + 3.0, 103.4, P.roofAlt, -0.2);
      H.setClass(CLS.wood);
      for (const x of [17.2, 22.8]) boxL(0.16, 2.8, 0.16, x, base + 1.4, 102.8, P.bark);
    }

    // ── 洗车间：14×9，三面矮墙 + 开敞雨棚 ───────────────────
    {
      const cx = 53, cy = 110.5, base = 118;
      H.setClass(CLS.ground);
      plate(14, 9, cx, cy, base + 0.12, 0.2, P.stoneDeep);
      H.setClass(CLS.stone);
      for (const [x, y] of [[47, 107], [59, 107], [47, 114], [59, 114]]) {
        boxL(0.35, 4.2, 0.35, x, base + 2.1, y, P.stoneWarm);
      }
      // 后墙与两侧 1.2m 矮墙
      boxL(14, 1.2, 0.5, cx, base + 0.6, 114.8, P.stoneDeep);
      boxL(0.5, 1.2, 8, 46.3, base + 0.6, cy, P.stoneDeep);
      boxL(0.5, 1.2, 8, 59.7, base + 0.6, cy, P.stoneDeep);
      H.setClass(CLS.roof);
      boxL(15, 0.25, 10, cx, base + 4.3, cy, P.roofBlue, 0.04);
      // 排水沟 + 卷管器 + 水罐
      H.setClass(CLS.accent);
      boxL(0.6, 0.08, 7.0, cx, base + 0.18, cy, P.winDark);
      H.setClass(CLS.wood);
      H.cyl(B, 0.35, 0.35, 0.5, 10, 48.5, base + 1.2, 107.2, P.barkDark);
      H.cyl(B, 1.0, 1.0, 2.4, 10, 61, base + 1.2, 113, P.stoneCool);
      // 晾车架
      for (const x of [50, 56]) boxL(0.12, 2.2, 0.12, x, base + 1.1, 107, P.barkDark);
      boxL(6.4, 0.12, 0.12, 53, base + 2.2, 107, P.barkDark);
      H.setClass(CLS.stone);
    }

    // ── 水塔 ────────────────────────────────────────────────
    {
      const { x: cx, y: cy } = WATER_TOWER;
      const base = 118;
      H.setClass(CLS.stone);
      H.cyl(B, WATER_TOWER.r, WATER_TOWER.r + 0.2, 2.0, 12, cx, base + 1.0, cy, P.stoneDeep);
      H.setClass(CLS.wood);
      H.cyl(B, 2.6, 2.6, 5.0, 12, cx, base + 4.5, cy, P.bark);
      H.setClass(CLS.roof);
      H.addGeo(B, H.coneGeo(3.1, 2.5, 12), H.xf(cx, base + 8.25, cy), P.roofAlt);
      H.setClass(CLS.wood);
      for (const dx of [-0.35, 0.35]) {
        boxL(0.08, 7.0, 0.08, cx - 3.2 + dx, base + 3.5, cy, P.barkDark);
      }
      for (let i = 0; i < 11; i++) {
        boxL(0.08, 0.08, 0.8, cx - 3.2, base + 0.6 + i * 0.6, cy, P.barkDark);
      }
      H.setClass(CLS.stone);
    }

    // ── 木料棚：6×4，四柱开敞 ───────────────────────────────
    {
      const cx = 75, cy = 106, base = 118;
      H.setClass(CLS.wood);
      for (const [x, y] of [[72, 104], [78, 104], [72, 108], [78, 108]]) {
        boxL(0.25, 2.8, 0.25, x, base + 1.4, y, P.bark);
      }
      H.setClass(CLS.roof);
      boxL(7, 0.2, 4.8, cx, base + 2.9, cy, P.roofAlt, -0.08);
      H.setClass(CLS.wood);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 4; j++) {
          H.cyl(B, 0.28, 0.28, 3.4, 6, 73.2 + j * 0.62,
            base + 0.3 + i * 0.56, 106, P.bark);
        }
      }
      H.setClass(CLS.stone);
    }
  }
```

- [ ] **Step 2: 调用**

在 `buildMainHouse();` 后加：

```js
  buildOutbuildings();
```

- [ ] **Step 3: 截图检查**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=court&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task5-court.png --t=0 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=service&light=afternoon&season=summer&weather=clear' \
  /tmp/estate-qa/task5-service.png --t=0 --evalFile=tools/estate-cam.js
```

检查：琴房锥顶不穿墙、游戏厅外廊朝院子、洗车间雨棚不挡水塔、工坊单坡不反坡、下层道路不被建筑切断。

- [ ] **Step 4: 提交**

```bash
git add estate.js
git commit -m "feat(estate): 琴房、游戏厅、工坊、洗车间、水塔与木料棚" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: 院子、井、棚架、长椅、果树与庄园树

**Files:**
- Modify: `estate.js`（加 `buildCourtyard` / `buildEstateTrees`，并在 `buildOutbuildings` 后调用）

**Interfaces:**
- Consumes: `COURTYARD`、`WELL`、`PERGOLA`、`BENCHES`、`FRUIT_TREES`、`SPHERE`、`erng`。
- Produces: 可读的院子层次与外围树；不挡主轴线、琴房高窗、游戏厅外廊、2F 阳台视线。

- [ ] **Step 1: 加 `buildCourtyard()`**

```js
  function buildCourtyard() {
    const base = 128.5;

    // 井：石圈 + 水面 + 木架 + 小坡顶
    H.setClass(CLS.stone);
    H.cyl(B, WELL.r, WELL.r + 0.2, 1.1, 14, WELL.x, base + 0.55, WELL.y, P.stoneDeep);
    H.setClass(CLS.accent);
    H.cyl(B, WELL.r - 0.35, WELL.r - 0.35, 0.08, 14, WELL.x, base + 1.05, WELL.y, P.water);
    H.setClass(CLS.wood);
    for (const dx of [-2.2, 2.2]) {
      boxL(0.18, 2.6, 0.18, WELL.x + dx, base + 1.8, WELL.y, P.bark);
    }
    H.setClass(CLS.roof);
    for (const s of [-1, 1]) {
      boxL(5.4, 0.18, 1.8, WELL.x, base + 3.2, WELL.y + s * 0.8, P.roofAlt, s * 0.5);
    }
    H.setClass(CLS.wood);
    boxL(0.1, 1.2, 0.1, WELL.x, base + 2.4, WELL.y, P.barkDark);

    // 棚架：4 柱 + 横梁 + 细椽
    H.setClass(CLS.wood);
    for (const [x, y] of PERGOLA.posts) {
      boxL(0.3, 2.8, 0.3, x, base + 1.4, y, P.barkDark);
    }
    for (const y of [PERGOLA.y0, PERGOLA.y1]) {
      boxL(PERGOLA.x1 - PERGOLA.x0 + 0.6, 0.22, 0.22,
        (PERGOLA.x0 + PERGOLA.x1) / 2, base + 2.9, y, P.barkDark);
    }
    for (let x = PERGOLA.x0; x <= PERGOLA.x1; x += 0.8) {
      boxL(0.1, 0.1, PERGOLA.y1 - PERGOLA.y0 + 0.6, x, base + 3.05,
        (PERGOLA.y0 + PERGOLA.y1) / 2, P.bark);
    }
    H.setClass(CLS.foliage);
    for (let i = 0; i < 14; i++) {
      const x = erng.range(PERGOLA.x0, PERGOLA.x1);
      const y = erng.range(PERGOLA.y0, PERGOLA.y1);
      H.addGeo(B, SPHERE, H.xf(x, base + 3.1, y, 0, 0, 0,
        erng.range(0.18, 0.35)), P.leafC);
    }

    // 两条长椅
    H.setClass(CLS.wood);
    for (const b of BENCHES) {
      boxL(2.4, 0.15, 0.55, b.x, base + 0.55, b.y, P.bark);
      boxL(2.4, 0.5, 0.12, b.x, base + 0.85, b.y + 0.32, P.bark);
      for (const dx of [-1.0, 1.0]) {
        boxL(0.14, 0.55, 0.5, b.x + dx, base + 0.28, b.y, P.barkDark);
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

    // 院子四周绿篱：主轴线 x=55、琴房/游戏厅入口留缺口
    H.setClass(CLS.foliage);
    const hedge = (x0, y0, x1, y1) => {
      boxL(x1 - x0, 0.9, y1 - y0, (x0 + x1) / 2, base + 0.45,
        (y0 + y1) / 2, jit(P.hedge, 0.08));
    };
    for (const x of [35, 75]) {
      hedge(x - 0.5, 50, x + 0.5, 60);
      hedge(x - 0.5, 68, x + 0.5, 76);
    }
    for (const y of [48, 78]) {
      hedge(37, y - 0.5, 51, y + 0.5);
      hedge(59, y - 0.5, 73, y + 0.5);
    }

    // 花坛
    H.setClass(CLS.foliage);
    for (const [x, y, c] of [[42, 57, P.leafE], [68, 57, P.leafC],
      [42, 72, P.leafA], [68, 72, P.leafB]]) {
      boxL(2.4, 0.25, 1.4, x, base + 0.12, y, P.soilA);
      for (let i = 0; i < 4; i++) {
        H.addGeo(B, SPHERE, H.xf(x - 0.9 + i * 0.6, base + 0.35, y, 0, 0, 0, 0.22), c);
      }
    }

    // 路灯：主轴线与院子四角
    const lamp = (x, y) => {
      const gy = groundAtSite(x, y);
      H.setClass(CLS.wood);
      H.cyl(B, 0.07, 0.11, 2.8, 6, x, gy + 1.4, y, P.barkDark);
      H.setClass(CLS.accent);
      H.addGeo(B, SPHERE, H.xf(x, gy + 2.95, y, 0, 0, 0, 0.2), P.gold);
    };
    for (const [x, y] of [[52, 48], [58, 48], [52, 78], [58, 78],
      [36, 62], [74, 62], [52, 95], [58, 95]]) lamp(x, y);
    H.setClass(CLS.stone);
  }
```

- [ ] **Step 2: 加 `buildEstateTrees()`**

```js
  function buildEstateTrees() {
    const spots = [
      [4, 4], [106, 4], [4, 36], [106, 36], [28, 36], [82, 36],
      [4, 46], [30, 46], [80, 46], [106, 46], [4, 90], [106, 90],
      [4, 100], [106, 100], [4, 150], [106, 150], [30, 150], [80, 150],
      [20, 68], [90, 68], [20, 82], [90, 82],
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
```

- [ ] **Step 3: 调用**

在 `buildOutbuildings();` 后加：

```js
  buildCourtyard();
  buildEstateTrees();
```

- [ ] **Step 4: 截图检查**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=court&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task6-court.png --t=0 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task6-overview.png --t=0 --evalFile=tools/estate-cam.js
```

检查：井/棚架/长椅不挡主轴线；绿篱留出琴房、游戏厅、后廊、2F 阳台视线；外围树不穿墙、不穿屋顶。

- [ ] **Step 5: 提交**

```bash
git add estate.js
git commit -m "feat(estate): 院子井台、棚架、绿篱、果树与外围树" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 7: ~~210° 城门、仪式步道、环镇路内收、203° 服务道~~ **已取消**

> **取消（2026-11-17，v4）**：用户裁决「不建第二个门」。以下步骤全部**不要实施**，仅作历史留档。
> `CEREMONIAL_PATH` / `estatePathAt` 已从 `estate-data.js` 删除，`world.js` 的排除判断只剩 `estateAt`；
> 已落地的那部分只剩排除走廊的删除（见 v4 段）。若日后要恢复第二道门，从这里重做。

**Files:**
- Modify: `world.js`（城堡墙段、角塔、扶壁/挂旗、城门楼、道路块）
- Modify: `estate.js`（右墙服务道坡道）

**Interfaces:**
- Consumes: `ESTATE_GATE_A = 210°`、`WALL_R = 150`、`KEEP_Y = 152`、`ribbon`。
- Produces: 210° 城门可过、8m 仪式步道连续、环镇路 202°–218° 内收 6m、右墙车行口接 203° 乡道。

- [ ] **Step 1: 城堡墙开洞**

在 `WALL_R` 常量后加：

```js
  const ESTATE_GATE_A = 210 * Math.PI / 180;
  const nearEstateGate = (a, w = 0.07) =>
    Math.abs(Math.atan2(Math.sin(a - ESTATE_GATE_A), Math.cos(a - ESTATE_GATE_A))) < w;
```

在 §7 城墙台肩 72 块循环里加（`a` 循环里已有，只加判断）：

```js
      if (nearEstateGate(a, 0.09)) continue;
```

在 §7 城墙 96 段循环里加（同样只加判断，别重复声明 `const a`）：

```js
      if (nearEstateGate(a)) continue;
```

在八座角塔循环里跳过 202.5°（i=4，并入门楼）：

```js
    for (let i = 0; i < 8; i++) {
      if (i === 4) continue; // 202.5° 角塔并进 210° 门楼
      const a = (i / 8) * TAU + Math.PI / 8;
```

把城墙环占位改成带门洞：

```js
    castleVolumes.push({
      ring: [WALL_R - 11, WALL_R + 11],
      top: KEEP_Y + WALL_H + 12,
      gate: { a: ESTATE_GATE_A, half: 0.07 },
    });
```

- [ ] **Step 2: `castleTopAt` 识别门洞**

```js
  const castleTopAt = (x, z) => {
    let top = -1e9;
    for (const v of castleVolumes) {
      if (v.ring) {
        const d = Math.hypot(x, z);
        if (d < v.ring[0] || d > v.ring[1]) continue;
        if (v.gate) {
          let da = Math.atan2(z, x) - v.gate.a;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          if (Math.abs(da) < v.gate.half) continue;
        }
        if (v.top > top) top = v.top;
      } else {
        const dx = x - v.x, dz = z - v.z;
        if (dx * dx + dz * dz <= v.r * v.r && v.top > top) top = v.top;
      }
    }
    return top;
  };
```

- [ ] **Step 3: 扶壁与挂旗避开城门**

在 §7b 扶壁循环的条件里加：

```js
      if (near(a, gateA, 0.17) || nearEstateGate(a, 0.17)) continue;
```

挂旗循环同理：

```js
      if (near(a, gateA, 0.20) || nearEstateGate(a, 0.20)) continue;
```

- [ ] **Step 4: 城门楼**

在 §8 大城门块里、`group.add(finish(B, MAT.v, 1.005, outlineMat));` 之前加：

```js
    // 210° 庄园门：202.5° 角塔并入左侧门墩，右侧补一座新塔。
    // 注意本块顶部已经声明过 gx / gz / gateA，这里一律用 egx / egz / etx / etz。
    setClass(CLS.stone);
    const GB = newBatch();
    const egx = Math.cos(ESTATE_GATE_A) * WALL_R;
    const egz = Math.sin(ESTATE_GATE_A) * WALL_R;
    const etang = -ESTATE_GATE_A + Math.PI / 2;
    const etx = -Math.sin(ESTATE_GATE_A);
    const etz = Math.cos(ESTATE_GATE_A);
    for (const s of [-1, 1]) {
      const off = s * 10;
      box(GB, 6, 34, 18, egx + etx * off, KEEP_Y + 17, egz + etz * off, etang, P.stoneWarm);
      castleVolumes.push({ x: egx + etx * off, z: egz + etz * off, r: 5, top: KEEP_Y + 34 });
      // 门墩到相邻墙段之间的翼墙：墙段跳了 3 跨，不补就是 8m 空档。
      box(GB, 12, 30, 18, egx + etx * s * 16, KEEP_Y + 15, egz + etz * s * 16, etang, P.stoneWarm);
      box(GB, 12.4, 1.4, 19, egx + etx * s * 16, KEEP_Y + 30.7, egz + etz * s * 16, etang, P.trim);
    }
    box(GB, 14, 18, 18, egx, KEEP_Y + 25, egz, etang, P.stoneWarm);
    box(GB, 16, 1.6, 20, egx, KEEP_Y + 34.8, egz, etang, P.trim);
    addGeo(GB, archGeo(13, 16, 1.2),
      xf(egx * 0.995, KEEP_Y + 0.4, egz * 0.995, 0, Math.PI / 2 - ESTATE_GATE_A), P.winDark);
    addGeo(GB, archGeo(15, 18, 1.0),
      xf(egx * 0.99, KEEP_Y + 0.2, egz * 0.99, 0, Math.PI / 2 - ESTATE_GATE_A), P.trim);
    for (let i = -6; i <= 6; i += 2) {
      box(GB, 1.8, 2.2, 1.8, egx + etx * i, KEEP_Y + 35.9, egz + etz * i, etang, P.stone);
    }
    const estGateTop = addTower(GB, egx + etx * 17, egz + etz * 17, KEEP_Y + 5, 8.5,
      [{ h: 40, shrink: 0.9 }], { roofC: P.roofAlt });
    castleVolumes.push({ x: egx + etx * 17, z: egz + etz * 17, r: 11.5, top: estGateTop });
    group.add(finish(GB, MAT.v, 1.004, outlineMat));
    setClass(CLS.stone);
```

- [ ] **Step 5: 环镇路内收**

在环镇路循环前加：

```js
    const ringDip = (a) => {
      const d = Math.atan2(Math.sin(a - ESTATE_GATE_A), Math.cos(a - ESTATE_GATE_A));
      return 6 * Math.exp(-(d * d) / (2 * 0.10 * 0.10));
    };
```

把环镇路循环改成 360 段：

```js
      for (let i = 0; i <= 360; i++) {
        const a = (i / 360) * TAU;
        const r = 392 + Math.sin(a * 3.1 + 1.2) * 26 + Math.sin(a * 7.3) * 11 - ringDip(a);
        pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
      }
      ribbon(pts, 4.0, 1.0);
```

- [ ] **Step 6: 仪式步道**

在环镇路之后、城门道之前加：

```js
    // 210° 仪式步道：从城堡门脚（r=154）沿坡接到环镇路内收处（r=397），
    // 再经入口大台阶上到庄园；8m 宽。
    {
      const pts = [];
      for (let i = 0; i <= 120; i++) {
        const t = i / 120;
        const r = 154 + t * (397 - 154);
        pts.push({
          x: Math.cos(ESTATE_GATE_A) * r,
          z: Math.sin(ESTATE_GATE_A) * r,
        });
      }
      ribbon(pts, 4.0, 1.02);
    }
```

- [ ] **Step 7: 右墙服务道坡道**

在 `estate.js` 的 `buildApproach()` 末尾加：

```js
    // 203° 服务道：从右车行口（110,129）沿墙外下坡，
    // 在 site (148,124) 接上 203° 乡道（该点世界半径 ≈540m）。
    H.setClass(CLS.ground);
    const rampPts = [[110, 129], [118, 129], [148, 124]];
    const rampEnd = groundAtSite(148, 124) + 0.85;
    const segLen = [];
    let rampLen = 0;
    for (let i = 0; i < rampPts.length - 1; i++) {
      const [x0, y0] = rampPts[i];
      const [x1, y1] = rampPts[i + 1];
      const l = Math.hypot(x1 - x0, y1 - y0);
      segLen.push(l);
      rampLen += l;
    }
    let rampRun = 0;
    for (let i = 0; i < rampPts.length - 1; i++) {
      const [x0, y0] = rampPts[i];
      const [x1, y1] = rampPts[i + 1];
      const len = segLen[i];
      const n = Math.max(2, Math.ceil(len / 3));
      for (let k = 0; k < n; k++) {
        const t0 = k / n;
        const t1 = (k + 1) / n;
        const tm = (t0 + t1) / 2;
        const x = x0 + (x1 - x0) * tm;
        const y = y0 + (y1 - y0) * tm;
        // 沿累计里程线性降坡：起点 118，终点贴到乡道路面。
        const top = 118 + (rampEnd - 118) * ((rampRun + len * tm) / rampLen);
        const ry = Math.atan2(x1 - x0, y1 - y0);
        H.box(B, 5, 0.5, len / n + 0.05, x, top - 0.25, y, ry,
          jit(P.roadEdge, 0.04));
        // 外侧挡墙：把坡道下面填实，避免悬空
        const gy = groundAtSite(x, y);
        H.setClass(CLS.stone);
        H.box(B, 1.0, Math.max(0.5, top - gy), len / n + 0.05,
          x + Math.cos(ry) * 2.8, gy + Math.max(0.5, top - gy) / 2,
          y - Math.sin(ry) * 2.8, ry, P.stoneDeep);
        H.setClass(CLS.ground);
      }
      rampRun += len;
    }
    H.setClass(CLS.stone);
```

注意：坡道末端的路面高度直接取 `groundAtSite(148,124) + 0.85`，与乡道 `ribbon` 的抬升量一致；截图后若接缝仍有台阶，微调 `rampEnd` 的 `+0.85`，不要改 `heightAt`。

- [ ] **Step 8: 截图检查**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=gate&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task7-gate.png --t=0 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=service&light=afternoon&season=summer&weather=clear' \
  /tmp/estate-qa/task7-service.png --t=0 --evalFile=tools/estate-cam.js
```

检查：门楼不叠 202.5° 角塔、门洞能过、步道不断、环镇路不断、右墙坡道不悬空、203° 乡道接得上。

- [ ] **Step 9: 提交**

```bash
git add world.js estate.js
git commit -m "feat(estate): 210°城门、仪式步道、环镇路内收与203°服务道" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 8: 镇子/树/田块排除与 RNG 回归

**Files:**
- Modify: `world.js`（镇子循环、`putTree`、树篱行）

**Interfaces:**
- Consumes: `estateAt`、`estatePathAt`。
- Produces: 庄园轮廓 +12m 内、以及仪式步道走廊内无镇子民居、无随机树、无树篱；庄园外 RNG 序列逐点不变。

- [ ] **Step 1: 镇子循环：先算随机，再跳过几何**

把原来直接调用 `addHouse` 的两行改成：

```js
      const wallC = vrng.chance(0.55) ? jit(P.trim, 0.05) : jit(P.stone, 0.07);
      const roofC = roofs[Math.floor(vrng.range(0, 3))];
      if (estateAt(x, z) > 0 || estatePathAt(x, z)) { placed++; continue; }
      addHouse(B, x, z, y - 0.9, ry, w, d, h, wallC, roofC);
      placed++;
```

顺序必须与旧代码一致：`vrng.chance` → `jit`（一次 `vrng.range`）→ `vrng.range` 屋顶。不要提前 return。

- [ ] **Step 2: `putTree`：先算完 RNG，再丢弃几何**

```js
    const putTree = (x, z, sMul = 1) => {
      const y = heightAt(x, z);
      if (y < 10) return;
      const near = x * x + z * z < 340 * 340;
      const pool = near ? treeGeosNear : treeGeos;
      const g = pool[vrng.int(0, pool.length - 1)];
      const s = vrng.range(0.8, 1.5) * sMul * (near ? 1.05 : 1);
      const m = xf(x, y - 0.8, z, 0, vrng.range(0, TAU), 0, s, s * vrng.range(0.86, 1.16), s);
      treeTint.copy(TINT_COOL).lerp(TINT_WARM, vrng.range(0, 1));
      const mul = vrng.range(0.84, 1.12);
      if (estateAt(x, z) > 0 || estatePathAt(x, z)) return;
      addGeoVC(B, g, m, mul, treeTint);
      count++;
    };
```

- [ ] **Step 3: 树篱行排除**

在田边树篱的 `fieldCell` 之后加：

```js
          if (estateAt(c.cx, c.cz) > 0 || estatePathAt(c.cx, c.cz)) continue;
```

- [ ] **Step 4: 验证庄园外没变**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview&light=afternoon&season=summer&weather=clear' \
  /tmp/estate-qa/task8-check.png --t=0 --evalFile=tools/estate-cam.js
npm test
```

再用一个远离庄园的固定机位（例如 `?route=lake-low&ring=1&u=0.52`）截一张，和 Task 2 之前的同 URL 图对比：只应看到庄园、环镇路、庄园内树的变化；湖/镇/田块位置不应漂移。若没有基线图，至少确认庄园内没有民居/随机树穿墙。

- [ ] **Step 5: 提交**

```bash
git add world.js
git commit -m "feat(estate): 镇子、随机树与树篱在庄园轮廓内排除且不改 RNG 序列" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 9: `castleTopAt` 合并、步行碰撞与 QA 把手

**Files:**
- Modify: `world.js`（`estateTopAt`、`castleTopAt` 合并、return 暴露）
- Modify: `main.js`（`walkBlocked`、`window.__estate`）

**Interfaces:**
- Consumes: `estateTopAtSite`、`estateBlocked`、`worldToSite`。
- Produces:
  - `castleTopAt` 覆盖庄园建筑顶（飞行净空/落点判断自动生效）
  - `walkBlocked` 覆盖庄园院墙/挡土墙/建筑/井/水塔
  - `window.__estate.state()` / `teleportSite(x, y, h)`

- [ ] **Step 1: `world.js` 加 `estateTopAt` 并合并**

在 `castleTopAt` 定义前加：

```js
  const estateTopAt = (x, z) => {
    const p = worldToSite(x, z);
    return estateTopAtSite(p.x, p.y);
  };
```

把 `castleTopAt` 末尾改成：

```js
    const e = estateTopAt(x, z);
    return e > top ? e : top;
```

import 补：

```js
import {
  estateGroundAt, estateAt, worldToSite, estateTopAtSite,
} from './estate-data.js?v=20261130j';
```

- [ ] **Step 2: `main.js` 步行碰撞**

`walkBlocked` 里加：

```js
      if (world.estate.blocked(x, z)) return true;
```

`groundAt` 不用改：`castleTopAt` 已合并庄园屋顶；台地高度由 `heightAt` 提供。

- [ ] **Step 3: `window.__estate`**

在 `window.__world = world;` 之后加：

```js
    window.__estate = {
      ...world.estate,
      state: () => ({
        onEstate: world.estate.contains(bird.position.x, bird.position.z, 0),
        blocked: world.estate.blocked(bird.position.x, bird.position.z),
        top: world.estate.topAt(bird.position.x, bird.position.z),
        ground: world.heightAt(bird.position.x, bird.position.z),
      }),
      teleportSite(sx, sy, h = 40) {
        const p = world.estate.siteToWorld(sx, sy);
        bird.position.set(p.x, world.heightAt(p.x, p.z) + h, p.z);
      },
    };
```

- [ ] **Step 4: headless 功能检查**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task9-state.png --t=0 \
  --eval='(()=>{const e=window.__estate;const s=(x,y)=>{const p=e.siteToWorld(x,y);return {blocked:e.blocked(p.x,p.z),top:e.topAt(p.x,p.z),ground:window.__world.heightAt(p.x,p.z)}};return {main:s(55,19),court:s(55,60),wall:s(30,42),stair:s(55,45),gate:s(55,0)}})()'
```

Expected：

```json
{
  "main": { "blocked": true, "top": 143.4, "ground": 128.5 },
  "court": { "blocked": false, "top": -1000000000, "ground": 124.5 },
  "wall": { "blocked": true, "top": -1000000000, "ground": 124.5 },
  "stair": { "blocked": false, "top": -1000000000, "ground": 126.5 },
  "gate": { "blocked": false, "top": -1000000000, "ground": 128.5 }
}
```

`top` 的 `-1e9` 在 JSON 里会显示成 `-1000000000`，正常。

- [ ] **Step 5: 提交**

```bash
git add world.js main.js
git commit -m "feat(estate): 庄园屋顶并入净空、步行碰撞与 QA 把手" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 10: 构建号 bump、截图矩阵与性能验收

**Files:**
- Modify: `index.html`（入口构建号）
- Modify: `main.js`（boot/world import 构建号）
- Modify: `world.js` / `estate.js`（estate import 构建号）

**Interfaces:**
- Consumes: 所有前序任务。
- Produces: 可复现的验收截图与性能读数。

- [ ] **Step 1: 统一 bump 到 `20261130j`**

仓库现状（`0496591`）已经是 `index.html → main.js?v=20261130i`、`main.js → world.js?v=20261130i`；本计划改了 `world.js` 和 `main.js`，两处入口都要抬到 `j`。`estate-data.js` / `estate.js` 的 import 从 Task 1 起就是 `j`。

```bash
grep -n "v=20261130" index.html main.js world.js estate.js
```

需要改成 `20261130j` 的只有两行：

```html
<script type="module" src="./main.js?v=20261130j"></script>
```

```js
import { buildWorld } from './world.js?v=20261130j';
```

不要改 `boot.js`、`climate.js`、`pipeline.js`、`perf.js`、`yardGrass.js` 的版本——它们没有改。

```bash
grep -rn "v=20261130j" index.html main.js world.js estate.js
```

预期：`index.html` 入口、`main.js` 的 world import、`world.js` 的 estate / estate-data import、`estate.js` 的 estate-data import 全是 `j`。

- [ ] **Step 2: 测试**

```bash
npm test
```

Expected: 全过（现有 + `estate.test.mjs`）。

- [ ] **Step 3: 截图矩阵**

```bash
mkdir -p /tmp/estate-qa
for pose in overview gate court service aerial; do
  node tools/shot.mjs "index.html?pose=$pose&light=golden&season=summer&weather=clear" \
    "/tmp/estate-qa/final-$pose-golden.png" --t=0 --evalFile=tools/estate-cam.js
done
for pose in overview court; do
  node tools/shot.mjs "index.html?pose=$pose&light=afternoon&season=summer&weather=clear" \
    "/tmp/estate-qa/final-$pose-afternoon.png" --t=0 --evalFile=tools/estate-cam.js
done
```

逐张检查：地形不穿台、平台不悬空（`aerial` 从西南外侧看左/下院墙是否一路落地）、道路不切房、树不穿墙、门楼不叠角塔、挡土墙连续、窗不落门洞。

- [ ] **Step 4: 性能读数**

`tools/estate-cam.js` 的 eval 返回值里带的是**整帧** `calls` / `tris`。庄园的增量要单独量：同机位渲染两次，一次隐藏庄园根节点，差值就是庄园成本。

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=aerial&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task10-perf.png --t=0 \
  --eval='(()=>{const d=window.__demo;const w=window.__world;d.controller.update=()=>{};if(d.controller.bird)d.controller.bird.visible=false;d.pipeline.render(0);const full={calls:d.renderer.info.render.calls,tris:d.renderer.info.render.triangles};w.estate.group.visible=false;d.pipeline.render(0);const base={calls:d.renderer.info.render.calls,tris:d.renderer.info.render.triangles};w.estate.group.visible=true;return {full,base,estate:{calls:full.calls-base.calls,tris:full.tris-base.tris}}})()'
```

- 目标：`estate.calls` ≤ 40、`estate.tris` ≤ 120000。
- 若超：先合批（同一几何 + 变换），再删细碎件（窗棂、花箱、栏杆柱）；不要为了预算砍主宅/台地。

- [ ] **Step 5: 确定性复验**

```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/det-a.png --t=4 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/det-b.png --t=4 --evalFile=tools/estate-cam.js
shasum /tmp/estate-qa/det-a.png /tmp/estate-qa/det-b.png
```

Expected: 两个 sha 相同。

- [ ] **Step 6: 提交**

```bash
git add index.html main.js world.js estate.js
git commit -m "chore(estate): 构建号 bump 与外景验收" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Phase 1 出口检查

- [ ] `npm test` 全过。
- [ ] 五个机位截图（golden + afternoon）都过检查项。
- [ ] `window.__estate.state()` 在主宅/院子/挡土墙/台阶/门洞返回预期值。
- [ ] 庄园新增 draw calls ≤ 40、三角形 ≤ 120k。
- [ ] 同一 URL `?shot&t=N` 两次 sha 相同。
- [ ] 庄园外镇子/树/田块位置未漂移；环镇路只 202°–218° 局部变化。
- [ ] 无控制台报错；无每帧分配；无新增实时阴影灯。

## 后续

- Phase 2：`superpowers:writing-plans` 另写「主宅室内 + 下鸟步行」计划。
- Phase 3：独立建筑室内与音频。
