# 番外 11 · 季节 / 天气 / 光照预设 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 `demos/11-ghibli-ride` 加一套可切换的四季 × 天气 × 两档光照预设（20 套合法组合），切换 2.5s 平滑过渡，`?shot&t=N` 可复现。

**Architecture:** 纯数据层 `climate.js`（不依赖 three）负责三张表、组合与插值；`world.js` 给每个顶点打材质类别，共用 shader 按类别做季节分级、积雪、冻湖；`main.js` 每帧把合成参数写进天空/光照/雾/云/世界 uniform；`weather-fx.js` 用闭式解粒子表现雨雪。所有状态都是时间 `t` 的纯函数。

**Tech Stack:** three.js（仓库内 `vendor/three`）、原生 ES module、Node 26 内置测试（`node --test`）、headless Chrome 截图（`tools/shot.mjs`）。

**Spec:** `docs/superpowers/specs/2026-11-15-ghibli-seasons-weather-design.md`

## Global Constraints

- **不改飞行手感与航线**：`main.js` 的 drive / camera 逻辑一行不动。
- **所有状态是 `t` 的纯函数**：`?shot&t=N` 下 `dt = 0`，过渡必须瞬时完成；粒子位置必须闭式。
- **颜色在线性空间**：十六进制经 sRGB→linear 后再进 shader。
- **不新增运行时依赖**：只用仓库内 three 与 Node 内置模块。
- **缓存版本号**：改 `main.js` 必递增 `index.html` 里 `main.js?v=`；改 `world.js` 必递增 `main.js` 里 `world.js?v=`；改 `climate.js` 必递增两处 `climate.js?v=`。
- **每个任务独立验收、独立提交**；提交信息沿用仓库的中文 conventional commit 风格。
- **注释写「为什么」**，与现有代码密度一致。

## 验收环境

```bash
# worktree 根目录，后台常驻（本会话已在跑）
python3 -m http.server 8895 --bind 127.0.0.1

# 截图（示例）
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/shot.png --t=8 --w=1600 --h=1000
```

基线图：`/tmp/ghibli-baseline.png`（改造前 `t=8`）。

---

### Task 1: `climate.js` 数据模型 + 插值 + 测试

**Files:**
- Create: `demos/11-ghibli-ride/climate.js`
- Create: `tools/climate.test.mjs`
- Create: `package.json`

**Interfaces:**
- Consumes: 无（纯 JS，不 import three）
- Produces:
  - `CLS = { ground:0, foliage:1, stone:2, roof:3, wood:4, mountain:5, accent:6 }`
  - `SEASONS` / `WEATHER` / `LIGHT` 三张表
  - `ALLOWED_WEATHER: { [season]: string[] }`、`ALLOWED_LIGHT: { [weather]: string[] }`
  - `sanitize({ season, weather, light }) → { season, weather, light }`
  - `compose(season, weather, light) → params`（扁平对象，颜色为 `[r,g,b]` 线性数组）
  - `lerpParams(a, b, k) → params`
  - `class ClimateDriver { constructor(combo), combo, params, set(dim, name, {instant}), update(dt) }`

- [ ] **Step 1: 写失败的测试**

Create `tools/climate.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compose, sanitize, ClimateDriver,
  ALLOWED_WEATHER, ALLOWED_LIGHT, SEASONS,
} from '../demos/11-ghibli-ride/climate.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('summer / clear / afternoon 等于改造前基线', () => {
  const p = compose('summer', 'clear', 'afternoon');
  near(p.sunIntensity, 3.35);
  near(p.fogNear, 1100);
  near(p.fogFar, 6200);
  near(p.leafMix, 0);
  near(p.groundMix, 0);
  near(p.groundSnow, 0);
  near(p.ice, 0);
  near(p.rain, 0);
  near(p.snowfall, 0);
  near(p.wet, 0);
  near(p.sunDir[1], 0.34 / Math.hypot(0.52, 0.34, 0.78));
});

test('winter / snow 有积雪、结冰、飘雪', () => {
  const p = compose('winter', 'snow', 'afternoon');
  near(p.groundSnow, 1);
  near(p.ice, 1);
  near(p.snowfall, 1);
  near(p.sunIntensity, 3.35 * 0.55);
});

test('非法组合回退', () => {
  assert.deepEqual(sanitize({ season: 'winter', weather: 'rain', light: 'afternoon' }),
    { season: 'winter', weather: 'clear', light: 'afternoon' });
  assert.deepEqual(sanitize({ season: 'autumn', weather: 'rain', light: 'golden' }),
    { season: 'autumn', weather: 'rain', light: 'afternoon' });
  assert.deepEqual(sanitize({ season: 'spring', weather: 'overcast', light: 'golden' }),
    { season: 'spring', weather: 'overcast', light: 'golden' });
});

test('合法预设恰好 20 套', () => {
  let n = 0;
  for (const s of Object.keys(SEASONS))
    for (const w of ALLOWED_WEATHER[s])
      for (const l of ALLOWED_LIGHT[w]) n++;
  assert.equal(n, 20);
});

test('driver 过渡与瞬时设置', () => {
  const d = new ClimateDriver({ season: 'summer', weather: 'clear', light: 'afternoon' });
  d.set('season', 'winter');
  near(d.params.groundSnow, 0);
  d.update(1.25);
  assert.ok(d.params.groundSnow > 0 && d.params.groundSnow < 1);
  d.update(1.25);
  near(d.params.groundSnow, 1);
  d.set('weather', 'snow', { instant: true });
  near(d.params.snowfall, 1);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tools/climate.test.mjs`
Expected: FAIL —— `Cannot find module .../climate.js`。

- [ ] **Step 3: 写 `package.json`（让 Node 把 `.js` 当 ESM）**

Create `package.json` 于仓库根：

```json
{
  "name": "threejs-photo-10-demos",
  "private": true,
  "type": "module"
}
```

- [ ] **Step 4: 实现 `climate.js`**

Create `demos/11-ghibli-ride/climate.js`（完整代码）：

```js
// 季节 / 天气 / 光照的纯数据与插值。
// 不 import three：这里只回答「这一帧参数应该是多少」，应用交给 main.js。
// 颜色统一转成线性空间的 [r,g,b]——shader 里的顶点色本来就是线性的。

export const CLS = Object.freeze({
  ground: 0, foliage: 1, stone: 2, roof: 3, wood: 4, mountain: 5, accent: 6,
});

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
// three 的 Color 读 hex 时会把 sRGB 转到线性；这里手算同一公式，
// 保证与原 new THREE.Color(0x...) 数值一致——基线回归靠这一条。
const hex = (s) => {
  const n = parseInt(s.slice(1), 16);
  return [s2l(((n >> 16) & 255) / 255), s2l(((n >> 8) & 255) / 255), s2l((n & 255) / 255)];
};
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mix3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const towardGrey = (c, k) => { const g = luma(c); return mix3(c, [g, g, g], k); };

export const SEASONS = {
  spring: { leafColor: hex('#a9d46e'), leafMix: 0.55, dullMix: 0, groundColor: hex('#b5cf72'),
    groundMix: 0.45, groundSnow: 0, ice: 0, snowLine: 4000, sunElDelta: 2 },
  summer: { leafColor: hex('#74b25f'), leafMix: 0, dullMix: 0, groundColor: hex('#8fbd6a'),
    groundMix: 0, groundSnow: 0, ice: 0, snowLine: 4000, sunElDelta: 0 },
  autumn: { leafColor: hex('#d4742e'), leafMix: 0.78, dullMix: 0.15, groundColor: hex('#c9a24a'),
    groundMix: 0.62, groundSnow: 0, ice: 0, snowLine: 4000, sunElDelta: -4 },
  winter: { leafColor: hex('#5f6f63'), leafMix: 0.55, dullMix: 0.55, groundColor: hex('#dfe6ee'),
    groundMix: 0.20, groundSnow: 1, ice: 1, snowLine: 900, sunElDelta: -10 },
};

export const WEATHER = {
  clear:    { cloudGrey: 0,    skyGrey: 0,    sunDim: 1.00, fogNearMul: 1.00, fogFarMul: 1.00, wet: 0,   wind: 1.0, rain: 0, snowfall: 0 },
  overcast: { cloudGrey: 0.55, skyGrey: 0.40, sunDim: 0.55, fogNearMul: 0.85, fogFarMul: 0.80, wet: 0,   wind: 1.4, rain: 0, snowfall: 0 },
  rain:     { cloudGrey: 0.75, skyGrey: 0.60, sunDim: 0.30, fogNearMul: 0.75, fogFarMul: 0.55, wet: 0.8, wind: 2.0, rain: 1, snowfall: 0 },
  snow:     { cloudGrey: 0.50, skyGrey: 0.35, sunDim: 0.55, fogNearMul: 0.70, fogFarMul: 0.55, wet: 0,   wind: 1.2, rain: 0, snowfall: 1 },
};

export const LIGHT = {
  afternoon: {
    sunDir: [-0.52, 0.34, -0.78],
    sunColor: hex('#ffe4ab'), sunHalo: [3.2, 2.35, 1.45], sunIntensity: 3.35, sunK: 1.0,
    zenith: [0.022, 0.105, 0.46], horizon: [0.44, 0.66, 0.87], below: [0.60, 0.73, 0.85],
    hemiSky: hex('#a8d4ff'), hemiGround: hex('#6d7cab'), hemiIntensity: 0.88,
    fillColor: hex('#9fd0ff'), fillIntensity: 0.75,
    fogColor: hex('#a6c6e6'), fogNear: 1100, fogFar: 6200,
    waterSkyLow: [0.72, 0.83, 0.94], waterSkyHigh: [0.36, 0.58, 0.84],
    cloudTint: [1.0, 1.0, 1.0],
  },
  golden: {
    sunDir: [-0.86, 0.16, -0.42],
    sunColor: hex('#ffb066'), sunHalo: [3.4, 1.60, 0.75], sunIntensity: 2.90, sunK: 0.9,
    zenith: [0.06, 0.09, 0.30], horizon: [0.95, 0.60, 0.36], below: [0.72, 0.62, 0.58],
    hemiSky: hex('#ffc7a0'), hemiGround: hex('#5a5470'), hemiIntensity: 0.70,
    fillColor: hex('#ffb37a'), fillIntensity: 0.45,
    fogColor: hex('#d9a888'), fogNear: 900, fogFar: 5200,
    waterSkyLow: [0.98, 0.72, 0.48], waterSkyHigh: [0.42, 0.44, 0.62],
    cloudTint: [1.12, 0.86, 0.70],
  },
};

// UI 只给合法组合；URL 不拦，便于美术阶段试验。
export const ALLOWED_WEATHER = {
  spring: ['clear', 'overcast', 'rain'],
  summer: ['clear', 'overcast', 'rain'],
  autumn: ['clear', 'overcast', 'rain'],
  winter: ['clear', 'overcast', 'snow'],
};
export const ALLOWED_LIGHT = {
  clear: ['afternoon', 'golden'],
  overcast: ['afternoon', 'golden'],
  rain: ['afternoon'],
  snow: ['afternoon'],
};

export function sanitize({ season = 'summer', weather = 'clear', light = 'afternoon' } = {}) {
  const s = SEASONS[season] ? season : 'summer';
  const w = ALLOWED_WEATHER[s].includes(weather) ? weather : 'clear';
  const l = ALLOWED_LIGHT[w].includes(light) ? light : 'afternoon';
  return { season: s, weather: w, light: l };
}

export function compose(season, weather, light) {
  const S = SEASONS[season], W = WEATHER[weather], L = LIGHT[light];
  // 季节只改太阳高度，方位不动：sin(el) 加 delta，再按原方位重建单位向量。
  const len = Math.hypot(L.sunDir[0], L.sunDir[1], L.sunDir[2]);
  const el = Math.asin(L.sunDir[1] / len) + (S.sunElDelta * Math.PI) / 180;
  const az = Math.atan2(L.sunDir[0], L.sunDir[2]);
  const flat = Math.cos(el);
  const sunDir = [Math.sin(az) * flat, Math.sin(el), Math.cos(az) * flat];

  return {
    season, weather, light,
    // 天空与光照
    sunDir,
    sunColor: [...L.sunColor],
    sunHalo: [...L.sunHalo],
    sunIntensity: L.sunIntensity * W.sunDim,
    sunK: L.sunK * (1 - W.skyGrey * 0.5),
    zenith: towardGrey(L.zenith, W.skyGrey),
    horizon: towardGrey(L.horizon, W.skyGrey),
    below: towardGrey(L.below, W.skyGrey),
    hemiSky: [...L.hemiSky],
    hemiGround: [...L.hemiGround],
    hemiIntensity: L.hemiIntensity * (1 + W.skyGrey * 0.15),
    fillColor: [...L.fillColor],
    fillIntensity: L.fillIntensity,
    fogColor: towardGrey(L.fogColor, W.skyGrey * 0.6),
    fogNear: L.fogNear * W.fogNearMul,
    fogFar: L.fogFar * W.fogFarMul,
    // 季节
    leafColor: [...S.leafColor],
    leafMix: S.leafMix,
    dullMix: S.dullMix,
    groundColor: [...S.groundColor],
    groundMix: S.groundMix,
    groundSnow: S.groundSnow,
    ice: S.ice,
    snowUp: 0.35,
    snowLine: S.snowLine,
    // 天气
    cloudTint: [...L.cloudTint],
    cloudGrey: W.cloudGrey,
    overcast: W.skyGrey,
    wet: W.wet,
    wind: W.wind,
    rain: W.rain,
    snowfall: W.snowfall,
    // 水面反射的天空色（替换旧代码里写死的两组常量）
    waterSkyLow: [...L.waterSkyLow],
    waterSkyHigh: [...L.waterSkyHigh],
  };
}

export function lerpParams(a, b, k) {
  const out = {};
  for (const key of Object.keys(b)) {
    const av = a[key], bv = b[key];
    if (typeof bv === 'number') out[key] = av + (bv - av) * k;
    else if (Array.isArray(bv)) out[key] = bv.map((v, i) => av[i] + (v - av[i]) * k);
    else out[key] = bv;
  }
  return out;
}

export class ClimateDriver {
  constructor(combo = {}) {
    this.combo = sanitize(combo);
    this.params = compose(this.combo.season, this.combo.weather, this.combo.light);
    this.from = this.params;
    this.to = this.params;
    this.dur = 2.5;
    this.clock = 0;
    this.k = 1;
  }

  set(dim, name, { instant = false } = {}) {
    this.combo = sanitize({ ...this.combo, [dim]: name });
    const target = compose(this.combo.season, this.combo.weather, this.combo.light);
    if (instant) {
      this.params = target;
      this.from = target;
      this.to = target;
      this.clock = 0;
      this.k = 1;
      return this.params;
    }
    this.from = this.params;
    this.to = target;
    this.clock = 0;
    this.k = 0;
    return this.params;
  }

  update(dt) {
    if (this.k >= 1) return this.params;
    this.clock += dt;
    this.k = Math.min(1, this.clock / this.dur);
    const e = this.k * this.k * (3 - 2 * this.k);
    this.params = lerpParams(this.from, this.to, e);
    return this.params;
  }
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `node --test tools/climate.test.mjs`
Expected: PASS，5 tests。

- [ ] **Step 6: 提交**

```bash
git add package.json demos/11-ghibli-ride/climate.js tools/climate.test.mjs
git commit -m "feat(11-ghibli-ride): 气候数据模型与插值驱动"
```

---

### Task 2: 截图工具支持 query 合并

**Files:**
- Modify: `tools/shot.mjs:123-125`

**Interfaces:**
- Consumes: 无
- Produces: `shot.mjs` 支持路径自带 query，并仍追加 `shot` / `t` / `cb`。

- [ ] **Step 1: 复现失败**

Run:

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=summer" /tmp/q.png --t=8
```

Expected: FAIL —— 页面未就绪（拼成 `?season=summer?shot&t=8`，`shot` 不再是独立参数）。

- [ ] **Step 2: 改 URL 拼接**

把 `tools/shot.mjs` 里这三行：

```js
  const url = new URL(relPath, BASE.endsWith('/') ? BASE : `${BASE}/`).toString()
    + (String(T) !== 'none' ? `?shot&t=${T}` : '?shot')
    + `&cb=${Date.now()}`;
```

替换为：

```js
  const u = new URL(relPath, BASE.endsWith('/') ? BASE : `${BASE}/`);
  u.searchParams.set('shot', '');
  if (String(T) !== 'none') u.searchParams.set('t', T);
  u.searchParams.set('cb', String(Date.now()));
  const url = u.toString();
```

- [ ] **Step 3: 跑同一条命令确认通过**

Run: 同 Step 1。
Expected: `[shot] saved /tmp/q.png`。

- [ ] **Step 4: 回归现有调用（不带 query）**

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/shot-regress.png --t=8
```

Expected: saved，画面与 `/tmp/ghibli-baseline.png` 一致。

- [ ] **Step 5: 提交**

```bash
git add tools/shot.mjs
git commit -m "chore(tools): shot 支持路径自带 query，避免双问号"
```

---

### Task 3: `world.js` 顶点类别 + 调试着色

**Files:**
- Modify: `demos/11-ghibli-ride/world.js`
  - 顶部 import
  - `newBatch` / `addGeo` / `addGeoVC` / `finish` / `template`（196-378 行）
  - §1 地形 592、§2 水面 693、§3 山脉 734、§4 `addTiledRoof` 843、§5 `addTower` 866、§6 `addHouse` 914
  - §7 城堡 951、§7b 城墙 1031、§8 城门 1160、§9 镇子 1200、§10 树篱 1239、§10.5 土路 1354
  - §10.6 杂景 1482、§11 森林 1531、§12 风车 1819、§14 湖边小屋 1871
  - `WU` 409、`WORLD_HEAD` 425、`patchWorld` 447
- Modify: `demos/11-ghibli-ride/main.js`（调试开关、暴露 `window.__world`）
- Modify: `demos/11-ghibli-ride/index.html`（版本号）

**Interfaces:**
- Consumes: `CLS` from `climate.js`
- Produces:
  - 每份世界几何带 `aCls`（1 分量浮点）
  - `world.uniforms.uDebugClass`（0/1）— 1 时按类别着色
  - `window.__world = world`

- [ ] **Step 1: import 与当前类别**

在 `world.js` 的 `import * as THREE ...` 之后加：

```js
import { CLS } from './climate.js?v=20261119a';

// 当前建造段的材质类别。批次按段推进，所以用模块级「当前类别」比给
// 每个 addGeo 多传一个参数更不容易漏标。
let CUR_CLS = CLS.ground;
function setClass(c) { CUR_CLS = c; }
```

- [ ] **Step 2: 批次四列 + 三个写入点**

`newBatch`（196 行）改为：

```js
function newBatch() {
  return { pos: [], nor: [], col: [], cls: [] };
}
```

`addGeo`（205 行）循环末尾加两行：

```js
    if (useVC) B.col.push(srcCol.getX(i), srcCol.getY(i), srcCol.getZ(i));
    else B.col.push(_c2.r, _c2.g, _c2.b);
    const ac = geo.attributes.aCls;
    B.cls.push(ac ? ac.getX(i) : CUR_CLS);
```

`addGeoVC`（226 行）循环末尾加：

```js
    B.col.push(col.getX(i) * tr, col.getY(i) * tg, col.getZ(i) * tb);
    const ac = geo.attributes.aCls;
    B.cls.push(ac ? ac.getX(i) : CUR_CLS);
```

`finish`（293 行）在 `color` 之后加：

```js
  g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  g.setAttribute('aCls', new THREE.Float32BufferAttribute(B.cls, 1));
```

- [ ] **Step 3: `template()` 传播类别**

把 `template`（354-378 行）整体替换为：

```js
// 把带颜色的零件合成一个模板几何（树、民居都靠它批量复制）。
// aCls 跟着一起合：树冠和树干在同一个模板里，靠它才能分别换季。
function template(parts) {
  const pos = [], nor = [], col = [], cls = [];
  for (const { geo, color, m, cls: partCls } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const gp = g.attributes.position, gn = g.attributes.normal, gc = g.attributes.color;
    const gcl = g.attributes.aCls;
    const useVC = color === undefined && !!gc;
    _m3.getNormalMatrix(m || _m4.identity());
    if (!useVC) _c2.set(color);
    for (let i = 0; i < gp.count; i++) {
      _v.fromBufferAttribute(gp, i);
      _n.fromBufferAttribute(gn, i);
      if (m) { _v.applyMatrix4(m); _n.applyMatrix3(_m3).normalize(); }
      pos.push(_v.x, _v.y, _v.z);
      nor.push(_n.x, _n.y, _n.z);
      if (useVC) col.push(gc.getX(i), gc.getY(i), gc.getZ(i));
      else col.push(_c2.r, _c2.g, _c2.b);
      cls.push(gcl ? gcl.getX(i) : (partCls ?? CUR_CLS));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aCls', new THREE.Float32BufferAttribute(cls, 1));
  g.computeBoundingSphere();
  return g;
}
```

- [ ] **Step 4: 直接建几何的两段补 `aCls`**

§1 地形（`g.computeVertexNormals()` 之后）与 §2 水面（`g.computeVertexNormals()` 之后、`setAttribute('color')` 之前）各加：

```js
    g.setAttribute('aCls', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
```

默认 0 就是 `CLS.ground`，不需要逐顶点赋值。

- [ ] **Step 5: 按段打类别**

`CUR_CLS` 初值是 `ground`；非地面段在块首 `setClass(...)`、块尾 `setClass(CLS.ground)` 恢复。

| 段 | 做法 |
|----|------|
| §3 山脉 734 | 块首 `setClass(CLS.mountain);` 块尾恢复 ground |
| §4 `addTiledRoof` | 函数首 `const prev = CUR_CLS; setClass(CLS.roof);`，两处 `addGeo` 之后 `CUR_CLS = prev;` |
| §5 `addTower` | 函数首 `const prev = CUR_CLS; setClass(CLS.stone);`；屋顶由 `addTiledRoof` 自行覆盖；金球/金杆两处 `addGeo` 前 `setClass(CLS.accent)` 后恢复 stone；函数尾 `CUR_CLS = prev;` |
| §6 `addHouse` | 函数首 `const prev = CUR_CLS;`。墙、勒脚、烟囱 → stone；两块坡板与脊瓦 → roof；两扇窗 → accent。函数尾恢复 |
| §7 城堡 951 / §7b 城墙 1031 | 块首 `setClass(CLS.stone);` 块尾恢复 |
| §8 城门 1160 | 块首 `setClass(CLS.stone);`；`const roadB = newBatch();` 前 `setClass(CLS.ground);`；块尾恢复 |
| §9 镇子 1200 | 全部走 `addHouse`，函数内部已分类，无需外层设置 |
| §10 树篱 | `tri` 的 `for (const p of [a, b, c2])` 循环里加 `B.cls.push(CLS.foliage);` |
| §10.5 土路 | `tri` 的 `for (const p of [a, b, c])` 循环里加 `B.cls.push(CLS.ground);` |
| §10.6 杂景 1482 | 灌木 `addGeo` 前 `setClass(CLS.foliage)`；石头前 `setClass(CLS.stone)`；草垛两处前 `setClass(CLS.ground)`；块尾恢复 |
| §11 森林 1531 | `crownParts.push({ geo: crownGeo(...), cls: CLS.foliage, m: xf(...) })`；`parts.push({ geo: taperTube(...), cls: CLS.wood })`；`parts.push({ geo: shadeCrown(template(crownParts)), cls: CLS.foliage })`；`treeGeosNear` 同样处理 |
| §11 城堡大树 1815 | `addGeo(treeB, taperTube(...), xf(0,0,0), null)` 前 `setClass(CLS.wood)`；`addGeo(treeB, shadeCrown(...), ...)` 前 `setClass(CLS.foliage)`；`finish` 前恢复 |
| §12 风车 1819 | 块首 `setClass(CLS.stone);` 块尾恢复；叶片是独立 `Mesh` + 独立材质，不参与 |
| §14 湖边小屋 1871 | 全部走 `addHouse`，无需外层设置 |

`shadeCrown` 只改 `color`，不重建几何，`aCls` 自然保留。

- [ ] **Step 6: shader 读类别 + 调试着色**

`WU`（409 行）加：

```js
  uDebugClass: { value: 0 },
```

`patchWorld`（447 行）里，顶点着色器前缀与 `begin_vertex` 替换改为：

```js
      const wN = mode === 'solid' ? 'varying vec3 vWNrm;\n' : '';
      sh.vertexShader =
        'attribute float aCls;\nvarying float vCls;\nvarying vec3 vWPos;\nvarying float vWDist;\n' + wN +
        sh.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vWDist = -(modelViewMatrix * vec4(transformed, 1.0)).z;
          vCls = aCls;` +
            (mode === 'solid' ? '\n          vWNrm = normalize(mat3(modelMatrix) * normal);' : ''),
        );
```

`head` 里加声明（`let head = WORLD_HEAD + 'uniform float uCloud;\n';` 之后）：

```js
      head += 'varying float vCls;\nuniform float uDebugClass;\n';
```

`sh.uniforms` 挂载：

```js
      sh.uniforms.uDebugClass = WU.uDebugClass;
```

在 `let body = '';` 之前定义调试前缀：

```js
      // 类别调试：七类各一色，用来肉眼找漏标。默认 0，不改变正式画面。
      const DBG = /* glsl */ `
          if (uDebugClass > 0.5) {
            vec3 dbg = vec3(1.0, 0.9, 0.1);
            if (vCls < 0.5) dbg = vec3(0.13, 0.55, 0.13);
            else if (vCls < 1.5) dbg = vec3(1.0, 0.45, 0.05);
            else if (vCls < 2.5) dbg = vec3(0.55);
            else if (vCls < 3.5) dbg = vec3(0.85, 0.10, 0.10);
            else if (vCls < 4.5) dbg = vec3(0.45, 0.28, 0.10);
            else if (vCls < 5.5) dbg = vec3(0.45, 0.15, 0.75);
            diffuseColor.rgb = dbg;
          } else {`;
      const DBG_END = '}';
```

三个分支组装完 `body` 之后、`sh.fragmentShader = ...` 之前统一包一层：

```js
      body = DBG + body + DBG_END;
```

- [ ] **Step 7: main.js 每帧写调试开关 + 暴露 world**

`update` 里 `world.uniforms.uTime.value = t;`（2253 行）之后加：

```js
      world.uniforms.uDebugClass.value = window.__climateDebug === 'class' ? 1 : 0;
```

`return { update, dispose, ... }` 之前（2760 行）加：

```js
    window.__world = world;
```

- [ ] **Step 8: 版本号**

`index.html`：`main.js?v=20261118p` → `main.js?v=20261119a`。
`main.js`：`world.js?v=20261116b` → `world.js?v=20261119a`。

- [ ] **Step 9: 验收**

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/class-normal.png --t=8
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/class-debug.png --t=8 \
  --eval="window.__climateDebug='class'"
```

Expected:
- `class-normal.png` 与基线肉眼一致。
- `class-debug.png`：地面绿、树冠橙、石墙灰、屋顶红、树干棕、远山紫、旗帜黄。混色（树冠橙里混棕、屋顶红里混灰）就是漏标。

- [ ] **Step 10: 提交**

```bash
git add demos/11-ghibli-ride/world.js demos/11-ghibli-ride/main.js demos/11-ghibli-ride/index.html
git commit -m "feat(11-ghibli-ride): 世界几何按材质类别打顶点属性 + 调试着色"
```

---

### Task 4: 世界 shader 季节分级 + 积雪 + 冻湖

**Files:**
- Modify: `demos/11-ghibli-ride/world.js`（`WU` 409、`patchWorld` 447-575）
- Modify: `demos/11-ghibli-ride/main.js`（暴露 `window.__worldUniforms`）
- Modify: `demos/11-ghibli-ride/index.html`（版本号）

**Interfaces:**
- Consumes: Task 3 的 `vCls` / `vWNrm`
- Produces: `WU` 新增 `uLeafMix/uLeafColor/uDullMix/uGroundMix/uGroundColor/uSnow/uSnowUp/uSnowLine/uWet/uIce/uSkyLow/uSkyHigh`，均为 `{ value }` uniform 对象

- [ ] **Step 1: `WU` 扩字段**

```js
    uLeafMix: { value: 0 },
    uLeafColor: { value: new THREE.Vector3(0.2, 0.45, 0.15) },
    uDullMix: { value: 0 },
    uGroundMix: { value: 0 },
    uGroundColor: { value: new THREE.Vector3(0.3, 0.5, 0.15) },
    uSnow: { value: 0 },
    uSnowUp: { value: 0.35 },
    uSnowLine: { value: 4000 },
    uWet: { value: 0 },
    uIce: { value: 0 },
    uSkyLow: { value: new THREE.Vector3(0.72, 0.83, 0.94) },
    uSkyHigh: { value: new THREE.Vector3(0.36, 0.58, 0.84) },
```

- [ ] **Step 2: 地形也输出世界法线**

`patchWorld` 里把 `mode === 'solid'` 的两个判断都改成 `mode !== 'water'`：

```js
      const wN = mode !== 'water' ? 'varying vec3 vWNrm;\n' : '';
      // begin_vertex 里：
      (mode !== 'water' ? '\n          vWNrm = normalize(mat3(modelMatrix) * normal);' : '')
      // head 里：
      if (mode !== 'water') head += 'varying vec3 vWNrm;\n';
```

- [ ] **Step 3: 季节分级 GLSL**

在 `let body = '';` 之前定义共用的 `GRADE`：

```js
      // 季节分级：树叶/地面按类别换色，积雪按「法线朝上 × 类别权重」，
      // 湿表面按类别压暗。全部在片元做，几何一份就够。
      const GRADE = /* glsl */ `
          float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          bool isLeaf = vCls > 0.5 && vCls < 1.5;
          if (isLeaf) {
            diffuseColor.rgb = mix(diffuseColor.rgb, luma * uLeafColor, uLeafMix);
            diffuseColor.rgb = mix(diffuseColor.rgb, luma * vec3(0.62, 0.68, 0.64), uDullMix);
          }
          if (vCls < 0.5) {
            diffuseColor.rgb = mix(diffuseColor.rgb, luma * uGroundColor, uGroundMix);
          }
          float snowClass = vCls < 0.5 ? 1.0
                          : isLeaf ? 0.55
                          : vCls < 3.5 ? 1.0
                          : vCls < 4.5 ? 0.8
                          : vCls < 5.5 ? 1.0 : 0.0;
          float up = smoothstep(uSnowUp - 0.15, uSnowUp + 0.10, vWNrm.y);
          float snowW = uSnow * up * snowClass;
          if (vCls > 4.5 && vCls < 5.5) {
            snowW *= smoothstep(uSnowLine - 60.0, uSnowLine, vWPos.y);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.96), snowW);
          float wetClass = vCls < 0.5 ? 1.0
                         : isLeaf ? 0.2
                         : vCls < 3.5 ? 0.8
                         : vCls < 4.5 ? 0.6
                         : vCls < 5.5 ? 0.5 : 0.0;
          diffuseColor.rgb *= mix(1.0, 0.82, uWet * wetClass);`;
```

`terrain` 与 `solid` 两个分支的 body 前面都拼上 `GRADE`：

```js
      if (mode === 'terrain') {
        body = GRADE + `
          float fade = 1.0 - smoothstep(700.0, 2400.0, vWDist);`;
      } else if (mode === 'water') {
        body = `diffuseColor.rgb *= mix(1.0, uCloud, cloudShadow(vWPos.xz, vWDist));`;
      } else {
        body = GRADE + `
          diffuseColor.rgb *= mix(1.0, uCloud, cloudShadow(vWPos.xz, vWDist));`;
      }
```

（`GRADE` 用了 `vWNrm`，只拼到非 water 分支。）

`head` 加声明：

```js
      if (mode !== 'water') {
        head += 'uniform float uLeafMix, uDullMix, uGroundMix, uSnow, uSnowUp, uSnowLine, uWet;\n';
        head += 'uniform vec3 uLeafColor, uGroundColor;\n';
      }
```

`sh.uniforms` 挂载：

```js
      if (mode !== 'water') {
        sh.uniforms.uLeafMix = WU.uLeafMix;
        sh.uniforms.uLeafColor = WU.uLeafColor;
        sh.uniforms.uDullMix = WU.uDullMix;
        sh.uniforms.uGroundMix = WU.uGroundMix;
        sh.uniforms.uGroundColor = WU.uGroundColor;
        sh.uniforms.uSnow = WU.uSnow;
        sh.uniforms.uSnowUp = WU.uSnowUp;
        sh.uniforms.uSnowLine = WU.uSnowLine;
        sh.uniforms.uWet = WU.uWet;
      }
```

- [ ] **Step 4: 水面换天空色 + 结冰**

`head` 里 `if (mode === 'water')` 那行补：

```js
      if (mode === 'water') head += 'uniform vec3 uSunDir;\nuniform vec3 uSkyLow, uSkyHigh;\nuniform float uIce;\n';
```

第 554 行写死的反射色：

```glsl
            vec3 skyR = mix(vec3(0.72, 0.83, 0.94), vec3(0.36, 0.58, 0.84), smoothstep(0.0, 0.6, R.y));
```

换成：

```glsl
            vec3 skyR = mix(uSkyLow, uSkyHigh, smoothstep(0.0, 0.6, R.y));
```

涟漪斜率（547-548 行）之后加：

```glsl
            sx *= 1.0 - 0.92 * uIce;
            sz *= 1.0 - 0.92 * uIce;
```

菲涅耳（553 行）之后加：

```glsl
            fres *= 1.0 - 0.70 * uIce;
```

碎光（568-569 行）改成：

```glsl
            gl *= (0.45 + 1.15 * smoothstep(0.30, 0.78, glit)) * (1.0 - uIce);
            outgoingLight += vec3(1.0, 0.95, 0.82) * gl * 0.95 * nf;
```

在 `outgoingLight += ...` 之后加水：

```glsl
            // 冰面：压掉反射与碎光之后，用一道低频「裂纹」叠白蓝色。
            // 不做几何替换——冻湖是这一帧的颜色，不是新的网格。
            float crack = 1.0 - smoothstep(0.0, 0.012, abs(vn2(vWPos.xz * 0.085 + 11.0) - 0.5));
            vec3 iceCol = mix(vec3(0.74, 0.84, 0.90), vec3(0.90, 0.94, 0.97),
                              clamp(dot(Nw, uSunDir), 0.0, 1.0));
            outgoingLight = mix(outgoingLight, iceCol * (1.0 - 0.35 * crack), uIce);
```

water 分支的 `sh.uniforms`：

```js
      if (mode === 'water') {
        sh.uniforms.uSkyLow = WU.uSkyLow;
        sh.uniforms.uSkyHigh = WU.uSkyHigh;
        sh.uniforms.uIce = WU.uIce;
      }
```

- [ ] **Step 5: `uSunDir` 去 clone**

`WU`（411 行）：`uSunDir: { value: sunDir.clone() }` → `{ value: sunDir }`。
`main.js` 光柱处同名的 `sunDir.clone()` 一并改成共享引用（`grep -n "sunDir.clone()" demos/11-ghibli-ride` 确认清零）。

- [ ] **Step 6: main.js 暴露 world uniforms**

`return` 前加：

```js
    window.__worldUniforms = world.uniforms;
```

`index.html` → `main.js?v=20261119b`；`main.js` → `world.js?v=20261119b`。

- [ ] **Step 7: 验收（eval 直接推 uniform）**

```bash
# 秋叶
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/grade-autumn.png --t=8 \
  --eval="const u=window.__worldUniforms;u.uLeafMix.value=0.78;u.uDullMix.value=0.15;u.uLeafColor.value.set(0.66,0.16,0.03);u.uGroundMix.value=0.62;u.uGroundColor.value.set(0.58,0.36,0.07)"
# 冬雪
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/grade-winter.png --t=8 \
  --eval="const u=window.__worldUniforms;u.uSnow.value=1;u.uSnowLine.value=900;u.uIce.value=1;u.uLeafMix.value=0.55;u.uDullMix.value=0.55;u.uLeafColor.value.set(0.11,0.16,0.13)"
```

Expected:
- `grade-autumn.png`：树冠橙红、农田金黄，石墙/屋顶不变。
- `grade-winter.png`：屋顶与朝上的石面覆雪、树冠变暗带薄雪、湖面白蓝结冰、树干不变白。

- [ ] **Step 8: 提交**

```bash
git add demos/11-ghibli-ride/world.js demos/11-ghibli-ride/main.js demos/11-ghibli-ride/index.html
git commit -m "feat(11-ghibli-ride): 世界 shader 季节分级、积雪与冻湖"
```

---

### Task 5: 天空 / 光照 / 雾 / 云接入气候参数

**Files:**
- Modify: `demos/11-ghibli-ride/main.js`
  - import（4-6 行）、天空（106-193）、雾（204）、半球光（284）、云（576-623）、`update`（2137）
- Modify: `demos/11-ghibli-ride/index.html`（版本号）

**Interfaces:**
- Consumes: `ClimateDriver` from `climate.js`；`isCapture` from `boot.js`
- Produces: `window.__climate = { driver, params }`；URL 参数 `season/weather/light`

- [ ] **Step 1: import 与驱动实例**

第 4 行改成：

```js
import { boot, isCapture } from '../../src/lib/boot.js';
```

第 6 行之后加：

```js
import { ClimateDriver, ALLOWED_WEATHER, ALLOWED_LIGHT } from './climate.js?v=20261119a';
```

在 `const flags = world.flags;`（315 行）之后加：

```js
    // 预设是「整帧的参数」，不是逐材质的开关：URL 决定初值，之后由驱动插值。
    const qp = new URLSearchParams(location.search);
    const climate = new ClimateDriver({
      season: qp.get('season') || 'summer',
      weather: qp.get('weather') || 'clear',
      light: qp.get('light') || 'afternoon',
    });
```

- [ ] **Step 2: 半球光存引用**

第 284 行改成：

```js
    const hemi = new THREE.HemisphereLight(0xa8d4ff, 0x6d7cab, 0.88);
    scene.add(hemi);
```

- [ ] **Step 3: 天空 shader 加 `uTime / uSunK / uOvercast`**

uniforms（110-116 行）加：

```js
        uTime: { value: 0 },
        uSunK: { value: 1 },
        uOvercast: { value: 0 },
```

片元声明（130-132 行）：

```glsl
        uniform vec3 uZenith, uHorizon, uBelow, uSunColor, uSunDir;
        uniform float uRay, uTime, uSunK, uOvercast;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
                     mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
        }
```

五处太阳项（146-150 行）全部乘 `uSunK`：

```glsl
          col += vec3(1.0, 0.97, 0.89) * disc * 6.0 * uSunK;
          col += uSunColor * pow(sd, 380.0) * 2.4 * uSunK;
          col += uSunColor * pow(sd, 40.0) * 0.45 * uSunK;
          col += uSunColor * pow(sd, 5.0) * 0.095 * uSunK;
          col += uSunColor * pow(sd, 18.0) * exp(-abs(h) * 6.0) * 0.45 * uSunK;
```

在色温分侧（161 行）之后、云隙光（163 行）之前加低云层：

```glsl
          // 阴雨天：一整层随高度变亮的云底盖住太阳。日盘已被 uSunK 压掉，
          // 这一层负责把「天」本身变成灰的，而不是只把阳光调暗。
          if (uOvercast > 0.02) {
            vec2 q = d.xz / max(0.12, d.y + 0.25) * 2.2 + vec2(uTime * 0.004, 0.0);
            float n = vn(q * 1.7) * 0.60 + vn(q * 4.3 + 7.0) * 0.40;
            float deck = smoothstep(0.35, 0.75, n) * smoothstep(-0.02, 0.18, h) * uOvercast;
            vec3 deckCol = mix(vec3(0.55, 0.58, 0.64), vec3(0.82, 0.84, 0.88),
                               smoothstep(0.2, 0.9, h));
            col = mix(col, deckCol, deck * 0.75);
          }
```

天空的「去饱和、向灰蓝混合」不在这里做：它已经由 `compose()` 对
`zenith/horizon/below` 调 `towardGrey(…, skyGrey)` 完成。shader 只负责
sun 压暗 + 这层低云，避免同一个天气效果写两遍、调两次。

- [ ] **Step 4: 云加色调 uniform**

在 `cloudRim`（587-590 行）之后加：

```js
    const cloudGrade = {
      uCloudTint: { value: new THREE.Vector3(1, 1, 1) },
      uCloudGrey: { value: 0 },
    };
    cloudMat.userData.grade = cloudGrade;
```

`cloudMat.onBeforeCompile` 里 `Object.assign(shader.uniforms, cloudRim);` 改成：

```js
      Object.assign(shader.uniforms, cloudRim, cloudGrade);
```

片元声明（`uniform vec3 uRimColor;` 之后）补：

```glsl
          uniform vec3 uCloudTint;
          uniform float uCloudGrey;
```

在 `.replace('#include <envmap_fragment>', ...)` 之前插一段：

```js
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= uCloudTint;
          float cl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(cl) * vec3(0.82, 0.84, 0.90), uCloudGrey);`)
```

- [ ] **Step 5: `applyClimate(params)`**

在 `cloudMat.onBeforeCompile` 那段收尾（623 行 `};`）之后、`const path = ...`（636 行）之前加：

```js
    // 一帧的气候参数全部落到具体 uniform / 灯光上。每帧都写，代价是一串
    // 赋值——内部不要 new 任何对象，否则每帧都给 GC 添活。
    function applyClimate(p) {
      // 共享同一个 Vector3：天空、光柱、逆光边、云边光、世界云影全都读它，
      // 谁也不用 clone——换光照方向才不可能不同步。
      sunDir.fromArray(p.sunDir).normalize();
      skyMat.uniforms.uSunColor.value.fromArray(p.sunHalo);
      skyMat.uniforms.uZenith.value.fromArray(p.zenith);
      skyMat.uniforms.uHorizon.value.fromArray(p.horizon);
      skyMat.uniforms.uBelow.value.fromArray(p.below);
      skyMat.uniforms.uSunK.value = p.sunK;
      skyMat.uniforms.uOvercast.value = p.overcast;

      sun.color.fromArray(p.sunColor);
      sun.intensity = p.sunIntensity;
      sun.position.copy(sunDir).multiplyScalar(900);
      hemi.color.fromArray(p.hemiSky);
      hemi.groundColor.fromArray(p.hemiGround);
      hemi.intensity = p.hemiIntensity;
      fill.color.fromArray(p.fillColor);
      fill.intensity = p.fillIntensity;

      scene.fog.color.fromArray(p.fogColor);
      scene.fog.near = p.fogNear;
      scene.fog.far = p.fogFar;

      cloudGrade.uCloudTint.value.fromArray(p.cloudTint);
      cloudGrade.uCloudGrey.value = p.cloudGrey;

      world.uniforms.uLeafMix.value = p.leafMix;
      world.uniforms.uLeafColor.value.fromArray(p.leafColor);
      world.uniforms.uDullMix.value = p.dullMix;
      world.uniforms.uGroundMix.value = p.groundMix;
      world.uniforms.uGroundColor.value.fromArray(p.groundColor);
      world.uniforms.uSnow.value = p.groundSnow;
      world.uniforms.uSnowUp.value = p.snowUp;
      world.uniforms.uSnowLine.value = p.snowLine;
      world.uniforms.uWet.value = p.wet;
      world.uniforms.uIce.value = p.ice;
      world.uniforms.uSkyLow.value.fromArray(p.waterSkyLow);
      world.uniforms.uSkyHigh.value.fromArray(p.waterSkyHigh);
    }
    applyClimate(climate.params);   // 首帧不能等 update：截图路径只跑几帧
```

- [ ] **Step 6: 每帧推进**

`update(t, dt = 0)`（2137 行）里 `world.uniforms.uTime.value = t;`（2253 行）之后加：

```js
      applyClimate(climate.update(dt));
      skyMat.uniforms.uTime.value = t;
```

- [ ] **Step 7: 调试句柄**

`return` 前加：

```js
    window.__climate = { driver: climate, get params() { return climate.params; } };
```

（Task 7 会在这个对象上补 `set`。）

- [ ] **Step 8: 版本号**

`index.html` → `main.js?v=20261119c`（`world.js?v=20261119b` 保持不变）。

- [ ] **Step 9: 验收**

```bash
shot() { SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=$1&weather=$2&light=$3" \
  "/tmp/c-$1-$2-$3.png" --t=8; }
shot summer clear afternoon
shot autumn clear afternoon
shot winter snow afternoon
shot autumn clear golden
```

Expected:
- `c-summer-clear-afternoon.png` 与 `/tmp/ghibli-baseline.png` 肉眼一致。
- `c-autumn-clear-afternoon.png`：金色地表、橙红树冠、天空偏暖。
- `c-winter-snow-afternoon.png`：积雪、暗树冠、湖面结冰、太阳更低、云偏灰。
- `c-autumn-clear-golden.png`：太阳低、天空橙、湖面暖反射、阴影拉长。

- [ ] **Step 10: 提交**

```bash
git add demos/11-ghibli-ride/main.js demos/11-ghibli-ride/index.html
git commit -m "feat(11-ghibli-ride): 天空/光照/雾/云接入气候预设"
```

---

### Task 6: 雨雪粒子 `weather-fx.js`

**Files:**
- Create: `demos/11-ghibli-ride/weather-fx.js`
- Modify: `demos/11-ghibli-ride/main.js`（import、创建、每帧、dispose）
- Modify: `demos/11-ghibli-ride/index.html`（版本号）

**Interfaces:**
- Consumes: `scene` / `camera`；`RNG` from `src/lib/rng.js`
- Produces: `createWeatherFX({ scene, camera }, { seed }) → { update(t, params), dispose() }`

- [ ] **Step 1: 实现 `weather-fx.js`（完整文件）**

```js
// 雨与雪：两套实例化粒子，各一次 draw call。
// 位置全部是 (seed, index, t) 的闭式解，CPU 不累积状态——
// ?shot&t=N 才能逐帧复现，掉帧也不会改变粒子分布。
import * as THREE from 'three';
import { RNG } from '../../src/lib/rng.js';

const RAIN_N = 6000;
const SNOW_N = 4000;
const BOX = new THREE.Vector3(260, 180, 260);

const WRAP = /* glsl */ `
  vec3 wrapBox(vec3 base, vec3 cam, vec3 box) {
    return mod(base - cam + box * 0.5, box) - box * 0.5 + cam;
  }
`;

export function createWeatherFX({ scene, camera }, { seed = 991 } = {}) {
  const rng = RNG(seed);
  const uTime = { value: 0 };
  const uWind = { value: 1 };
  const uCam = { value: new THREE.Vector3() };
  const uBox = { value: BOX };

  // ── 雨：实例化四边形，沿下落方向拉长 ──────────────────────────
  const rainSeed = new Float32Array(RAIN_N * 3);
  for (let i = 0; i < rainSeed.length; i++) rainSeed[i] = rng.range(0, 1);
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
  ], 3));
  rainGeo.setIndex([0, 1, 2, 0, 2, 3]);
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(rainSeed, 3));
  rainGeo.instanceCount = RAIN_N;

  const rainMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime, uWind, uCam, uBox, uIntensity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime, uIntensity, uWind;
      uniform vec3 uCam, uBox;
      varying float vA;
      ${WRAP}
      void main() {
        float speed = 55.0 + aSeed.z * 25.0;
        vec3 base = aSeed * uBox;
        base.y -= uTime * speed;
        base.x += uTime * 12.0 * uWind;
        vec3 p = wrapBox(base, uCam, uBox);
        float d = length(p - uCam);
        // 密度阈值 + 距离淡出；两层都乘 uIntensity，过渡时整场一起淡
        float on = step(aSeed.x, uIntensity);
        vA = on * uIntensity * (1.0 - smoothstep(70.0, 150.0, d));
        vec3 up = normalize(vec3(-uWind * 0.18, 1.0, 0.0));
        vec3 toCam = normalize(uCam - p);
        vec3 right = normalize(cross(up, toCam));
        vec3 wp = p + right * position.x * 0.07 + up * (position.y - 0.5) * 2.6;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        if (vA <= 0.002) discard;
        gl_FragColor = vec4(0.74, 0.82, 0.92, vA * 0.52);
      }
    `,
  });
  const rain = new THREE.Mesh(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.renderOrder = 10;
  scene.add(rain);

  // ── 雪：点精灵，慢落 + 横向漂移 ──────────────────────────────
  const snowPos = new Float32Array(SNOW_N * 3);
  const snowSeed = new Float32Array(SNOW_N);
  for (let i = 0; i < SNOW_N; i++) {
    snowPos[i * 3] = rng.range(0, BOX.x);
    snowPos[i * 3 + 1] = rng.range(0, BOX.y);
    snowPos[i * 3 + 2] = rng.range(0, BOX.z);
    snowSeed[i] = rng.range(0, 1);
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(snowPos, 3));
  snowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(snowSeed, 1));

  const snowMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime, uWind, uCam, uBox, uIntensity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime, uIntensity, uWind;
      uniform vec3 uCam, uBox;
      varying float vA;
      ${WRAP}
      void main() {
        float speed = 4.0 + aSeed * 3.0;
        vec3 base = position;
        base.y -= uTime * speed;
        base.x += sin(uTime * 0.7 + aSeed * 20.0) * 1.5 + uTime * 2.0 * uWind;
        vec3 p = wrapBox(base, uCam, uBox);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = length(p - uCam);
        float on = step(aSeed, uIntensity);
        vA = on * uIntensity * (1.0 - smoothstep(80.0, 150.0, d));
        gl_PointSize = clamp(220.0 / max(1.0, -mv.z), 1.0, 7.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        if (vA <= 0.002) discard;
        vec2 c = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.30, length(c));
        if (a <= 0.01) discard;
        gl_FragColor = vec4(0.97, 0.98, 1.0, vA * a * 0.9);
      }
    `,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  snow.renderOrder = 10;
  scene.add(snow);

  return {
    update(t, p) {
      uTime.value = t;
      uWind.value = p.wind;
      uCam.value.copy(camera.position);
      rainMat.uniforms.uIntensity.value = p.rain;
      snowMat.uniforms.uIntensity.value = p.snowfall;
      rain.visible = p.rain > 0.002;
      snow.visible = p.snowfall > 0.002;
    },
    dispose() {
      scene.remove(rain); scene.remove(snow);
      rainGeo.dispose(); rainMat.dispose();
      snowGeo.dispose(); snowMat.dispose();
    },
  };
}
```

- [ ] **Step 2: main.js 创建与更新**

顶部加：

```js
import { createWeatherFX } from './weather-fx.js?v=20261119a';
```

`const flags = world.flags;`（315 行）之后、`const climate = ...` 之前：

```js
    const fx = createWeatherFX({ scene, camera }, { seed: 991 });
```

`update` 里 `applyClimate(climate.update(dt));` 之后：

```js
      fx.update(t, climate.params);
```

`dispose` 里 `skyMat.dispose();`（2755 行）附近加：

```js
      fx.dispose();
```

`index.html` → `main.js?v=20261119d`。

- [ ] **Step 3: 验收**

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=summer&weather=rain&light=afternoon" /tmp/w-rain.png --t=8
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=winter&weather=snow&light=afternoon" /tmp/w-snow.png --t=8
```

Expected:
- `w-rain.png`：可见斜向雨丝，地面压暗，天空灰，湖面仍有涟漪。
- `w-snow.png`：白色雪花缓慢下落、分布均匀，没有明显的盒子边界。

- [ ] **Step 4: 确定性检查**

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=winter&weather=snow&light=afternoon" /tmp/w-snow2.png --t=8
shasum -a 256 /tmp/w-snow.png /tmp/w-snow2.png
```

Expected: 两个哈希一致。

- [ ] **Step 5: 提交**

```bash
git add demos/11-ghibli-ride/weather-fx.js demos/11-ghibli-ride/main.js demos/11-ghibli-ride/index.html
git commit -m "feat(11-ghibli-ride): 雨雪粒子，闭式位置保证截图可复现"
```

---

### Task 7: HUD 气候面板 + 键盘 + 自动回落

**Files:**
- Modify: `demos/11-ghibli-ride/index.html`（DOM + CSS + 版本号）
- Modify: `demos/11-ghibli-ride/main.js`（接线，插在 `toast` 定义之后）

**Interfaces:**
- Consumes: `climate`（Task 5）、`isCapture`、`ALLOWED_WEATHER/ALLOWED_LIGHT`、`toast`
- Produces: 点击 / 数字键切换；非法组合自动回落并提示

- [ ] **Step 1: DOM**

在 `hud-follow` 按钮（第 35 行）之后加：

```html
<button class="hud hud-climate" id="climate-btn" type="button" aria-expanded="false">
  <span id="climate-label">☀ 夏 · 晴 · 午后</span>
</button>
<div class="hud climate-panel" id="climate-panel" hidden>
  <div class="cli-row"><span class="cli-k">季节</span>
    <button data-dim="season" data-value="spring">春</button>
    <button data-dim="season" data-value="summer">夏</button>
    <button data-dim="season" data-value="autumn">秋</button>
    <button data-dim="season" data-value="winter">冬</button>
  </div>
  <div class="cli-row"><span class="cli-k">天气</span>
    <button data-dim="weather" data-value="clear">晴</button>
    <button data-dim="weather" data-value="overcast">阴</button>
    <button data-dim="weather" data-value="rain">雨</button>
    <button data-dim="weather" data-value="snow">雪</button>
  </div>
  <div class="cli-row"><span class="cli-k">光照</span>
    <button data-dim="light" data-value="afternoon">午后</button>
    <button data-dim="light" data-value="golden">黄金时刻</button>
  </div>
</div>
```

- [ ] **Step 2: CSS（追加到页面内 `<style>` 末尾）**

```css
/* 气候：胶囊接在「跟回」下面（118 + 48 = 166），面板往下展开。
   不碰左下角标题，也不压右下角说明。 */
.hud-climate {
  top: 166px;
  right: 24px;
  padding: 8px 14px;
  border: 1px solid rgba(216,201,166,0.45);
  border-radius: 999px;
  background: rgba(10,11,14,0.42);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  letter-spacing: 0.04em;
  cursor: pointer;
  pointer-events: auto;
  transition: background 0.25s, border-color 0.25s;
}
.hud-climate:hover { background: rgba(24,26,32,0.7); border-color: rgba(255,255,255,0.4); }
.climate-panel {
  top: 208px;
  right: 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid rgba(255,255,255,0.16);
  border-radius: 16px;
  background: rgba(10,11,14,0.62);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  pointer-events: auto;
}
.climate-panel[hidden] { display: none; }
.cli-row { display: flex; align-items: center; gap: 6px; }
.cli-k { width: 32px; font-family: var(--mono); font-size: 10px; color: rgba(233,230,223,0.55); }
.cli-row button {
  padding: 4px 10px;
  border: 1px solid rgba(255,255,255,0.18);
  border-radius: 999px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.cli-row button[aria-pressed="true"] {
  border-color: rgba(216,201,166,0.75);
  background: rgba(216,201,166,0.14);
}
.cli-row button[hidden] { display: none; }
```

- [ ] **Step 3: main.js 接线（插在 `toast` 定义之后，约 1973 行）**

```js
    // ── 气候面板 ────────────────────────────────────────────────
    const SEASON_LABEL = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
    const WEATHER_LABEL = { clear: '晴', overcast: '阴', rain: '雨', snow: '雪' };
    const LIGHT_LABEL = { afternoon: '午后', golden: '黄金时刻' };
    const WEATHER_ICON = { clear: '☀', overcast: '☁', rain: '☂', snow: '❄' };

    const cliBtn = document.getElementById('climate-btn');
    const cliPanel = document.getElementById('climate-panel');
    const cliLabel = document.getElementById('climate-label');

    function refreshClimateUI() {
      const c = climate.combo;
      cliLabel.textContent = `${WEATHER_ICON[c.weather]} ${SEASON_LABEL[c.season]} · `
        + `${WEATHER_LABEL[c.weather]} · ${LIGHT_LABEL[c.light]}`;
      for (const b of cliPanel.querySelectorAll('button[data-dim]')) {
        const dim = b.dataset.dim, v = b.dataset.value;
        // 隐藏而不是禁用：雨雪下「黄金时刻」不成立，点不到比点下去无效更诚实
        const allowed = dim === 'season' ? true
          : dim === 'weather' ? ALLOWED_WEATHER[c.season].includes(v)
            : ALLOWED_LIGHT[c.weather].includes(v);
        b.hidden = !allowed;
        b.setAttribute('aria-pressed', String(c[dim] === v));
      }
    }

    function setClimate(dim, value) {
      const before = { ...climate.combo };
      climate.set(dim, value, { instant: isCapture });
      refreshClimateUI();
      const after = climate.combo;
      if (before.season !== after.season || before.weather !== after.weather
          || before.light !== after.light) {
        toast(`${SEASON_LABEL[after.season]} · ${WEATHER_LABEL[after.weather]} · ${LIGHT_LABEL[after.light]}`);
      }
    }

    cliBtn?.addEventListener('click', () => {
      const open = cliPanel.hidden;
      cliPanel.hidden = !open;
      cliBtn.setAttribute('aria-expanded', String(open));
    });
    cliPanel?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dim]');
      if (b) setClimate(b.dataset.dim, b.dataset.value);
    });
    refreshClimateUI();

    // 数字键：1-4 换季，5 循环天气，6 循环光照。和驾驶键完全分开，
    // 不进主键盘表——那张表是飞行手感，不该被预设污染。
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Digit1') setClimate('season', 'spring');
      else if (e.code === 'Digit2') setClimate('season', 'summer');
      else if (e.code === 'Digit3') setClimate('season', 'autumn');
      else if (e.code === 'Digit4') setClimate('season', 'winter');
      else if (e.code === 'Digit5') {
        const list = ALLOWED_WEATHER[climate.combo.season];
        const i = list.indexOf(climate.combo.weather);
        setClimate('weather', list[(i + 1) % list.length]);
      } else if (e.code === 'Digit6') {
        const list = ALLOWED_LIGHT[climate.combo.weather];
        const i = list.indexOf(climate.combo.light);
        setClimate('light', list[(i + 1) % list.length]);
      }
    });

    if (window.__climate) window.__climate.set = setClimate;
```

- [ ] **Step 4: 提示文字补数字键**

`index.html` 第 33 行 `.hud-hint` 末尾加：` · 1-4 换季 · 5 天气 · 6 光照`。

- [ ] **Step 5: 验收**

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/hud.png --t=8
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  demos/11-ghibli-ride/index.html /tmp/hud-winter.png --t=8 \
  --eval="window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit4'}))"
```

Expected:
- `hud.png`：右上出现「☀ 夏 · 晴 · 午后」胶囊。
- `hud-winter.png`：胶囊文字变冬，画面同步转冬（截图路径 `instant`，无过渡）。

- [ ] **Step 6: 非法组合回落验收**

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=winter&weather=rain" /tmp/fallback.png --t=8 \
  --eval="JSON.stringify(window.__climate.params)"
```

Expected: eval 输出里 `"weather":"clear"`（冬·雨非法，直接落晴）。

反向再验一次：秋·晴·黄金时刻下切到雨，光照应自动回「午后」：

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=autumn&weather=clear&light=golden" /tmp/fallback2.png --t=8 \
  --eval="window.__climate.driver.set('weather','rain'); JSON.stringify(window.__climate.params)"
```

Expected: `"light":"afternoon"`。

- [ ] **Step 7: 提交**

```bash
git add demos/11-ghibli-ride/index.html demos/11-ghibli-ride/main.js
git commit -m "feat(11-ghibli-ride): 气候面板、数字键切换与非法组合回落"
```

---

### Task 8: 验收矩阵 + 文档

**Files:**
- Create: `/tmp/climate-matrix/*.png`（不进仓库）
- Modify: `docs/09-toon-ride.md`（末尾新增第 13 章）
- Modify: `demos/11-ghibli-ride/index.html`（最终版本号）

**Interfaces:**
- Consumes: 前面全部任务
- Produces: 10 张验收截图 + 文档章节

- [ ] **Step 1: 跑截图矩阵**

```bash
mkdir -p /tmp/climate-matrix
shot() { SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=$1&weather=$2&light=$3" \
  "/tmp/climate-matrix/$1-$2-$3.png" --t=8; }
shot summer clear afternoon
shot spring clear afternoon
shot autumn clear afternoon
shot winter clear afternoon
shot winter snow afternoon
shot summer rain afternoon
shot spring overcast afternoon
shot spring clear golden
shot autumn clear golden
shot winter overcast golden
```

Expected: 10 张；逐张用 Read 看图，按 spec §9.2 的检查点核对。

- [ ] **Step 2: 回归与确定性**

- `summer-clear-afternoon.png` 与 `/tmp/ghibli-baseline.png` 对比：天空、雾、地表色调不得改变。
- 控制台无 shader 编译错误（黑屏即编译失败）。
- 再抽一张雨景连跑两次，`shasum -a 256` 一致。
- draw call 增量只为 2：雨、雪各一个 `Mesh` / `Points`，天空与水面都没有新增绘制。
  用 `window.__demo.renderer.info.render.calls` 实测（同一 `t`、同一机位）：

```bash
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=summer&weather=clear" /tmp/dc-clear.png --t=8 \
  --eval="window.__demo.renderer.info.render.calls"
SHOT_BASE=http://127.0.0.1:8895 node tools/shot.mjs \
  "demos/11-ghibli-ride/index.html?season=summer&weather=rain" /tmp/dc-rain.png --t=8 \
  --eval="window.__demo.renderer.info.render.calls"
```

Expected: 两者差值 ≤ 1（雨只多一次绘制；雪同理）。
- `applyClimate` 与 `fx.update` 里没有 `new` / 字面量对象 / 数组，只有 uniform 与材质字段赋值
  （`grep -n "new " demos/11-ghibli-ride/weather-fx.js` 只应命中模块顶层的几何与材质构造）。

- [ ] **Step 3: 文档章节**

在 `docs/09-toon-ride.md` 末尾追加第 13 章：

````markdown
## 13. 季节、天气与光照：给同一座城堡换 20 种天气

### 13.1 为什么不做 4×4×2 全组合

（20 套合法组合的筛选标准；砍掉的春雪/夏雪/秋雪/冬雨；
黄金时刻只配晴/阴的理由：雨雪时 sunDim 已把日盘吃掉）

### 13.2 顶点类别：给烘焙色补一条「这是什么」的通道

（`aCls` 七类；`template()` 如何把树干与树冠分开；
为什么用「当前类别」而不是给 31 个 addGeo 调用点逐个加参数）

### 13.3 季节分级公式

（树叶用亮度换成季节色以保留明暗；积雪按法线朝上 × 类别权重；
为什么不能在材质层换色：全部共用 MAT.v）

### 13.4 水面：天空色必须变成 uniform

（旧代码写死 skyR；不换会在冬天下出「夏天的湖」；
冻湖：停涟漪、压菲涅耳、灭碎光、叠裂纹）

### 13.5 雨雪：闭式解粒子

（实例化四边形 vs 点精灵；绕相机包围盒取模；CPU 不累积状态与 ?shot&t=N；
密度阈值 + 距离淡出）

### 13.6 确定性清单

（t 驱动、过渡瞬时、URL 合并、版本号）

### 13.7 参数表

（搬 spec §4.5 三张表，注明「实现值以 climate.js 为准」）
````

- [ ] **Step 4: 最终版本号**

`index.html` → `main.js?v=20261119e`；`main.js` 里 `world.js?v=20261119b`、`climate.js?v=20261119a`、`weather-fx.js?v=20261119a`（后续有改动再递增）。

- [ ] **Step 5: 提交**

```bash
git add docs/09-toon-ride.md demos/11-ghibli-ride/index.html demos/11-ghibli-ride/main.js
git commit -m "docs(11-ghibli-ride): 季节天气章节与验收记录"
```

---

## 自检清单（每个任务完成后）

- [ ] `node --test tools/climate.test.mjs` 全绿。
- [ ] `?season=summer&weather=clear&light=afternoon&shot&t=8` 与基线一致。
- [ ] 控制台无 shader 编译错误、无 404。
- [ ] `main.js?v=` / `world.js?v=` / `climate.js?v=` 已随改动递增。
- [ ] 提交未夹带无关文件（尤其不要提交 `vendor/three/build` 软链）。
