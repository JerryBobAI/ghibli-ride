# Task 3 fix round 1 — 墙基、描边壳、地形穿模、门洞封死

工作区：本 worktree（`.claude/worktrees/castle-estate`，分支 `feat/castle-estate`，HEAD `1230d0d`）。
上一轮实现者报的 4 个缺陷已由控制器复现确认，下面 5 处改动逐条照做（数值是裁决值，不要自行改）。

## 改动 A — `estate.js` `buildRetainingWalls` 的 `edgeWall`：墙基读轮廓外自然地面

现状：
```js
          const top = topFn(mid);
          const gy = groundAtSite(mx, my) - 1.0;
```
改为：
```js
          const top = topFn(mid);
          // 墙基要读**轮廓外**的自然地面：轮廓内 heightAt 一律返回台地标高，
          // 贴边采样会把 8~12m 的填方高差读成 0，整圈外墙悬空。
          const nx = axis === 'x' ? mx : (fixed === 0 ? -2 : SITE.w + 2);
          const ny = axis === 'x' ? (fixed === 0 ? -2 : SITE.d + 2) : my;
          const gy = groundAtSite(nx, ny) - 1.0;
```

## 改动 B — `world.js` 地形网格：宫内取高压到台板以下

1. 第 11 行的 import 补三个符号：
```js
import {
  estateGroundAt, estateAt, estatePathAt,
  estateContains, worldToSite, terraceHeightAt,
} from './estate-data.js?v=20261130j';
```
2. 地形顶点循环（`const RINGS = 420, SEG = 700;` 那段）里，把
```js
        pos.push(x, heightAt(x, z), z);
```
改成：
```js
        // 宫内地形的取高不能跟台板面持平：heightAt 在宫内返回台地/坡道标高，
        // 与 0.6m 台板顶面共面会逐面 z-fighting，楼梯坡道段还会从下方台板里
        // 穿出来（实测高出 3~4m，截图上是横穿院子的绿色楔形）。地形网格压到
        // 「覆盖该点的台板顶面」以下 0.5m，正好躺在 0.6m 台板厚度里；
        // heightAt 本身不变（骑手走的是台板面）。
        let y = heightAt(x, z);
        if (estateContains(x, z)) y = terraceHeightAt(worldToSite(x, z).y) - 0.5;
        pos.push(x, y, z);
```
注意：`terraceHeightAt` 收的是**站点坐标 y**，楼梯走廊（y 42~48 / 97~104）因此取到下方台面高度，落在下方台板厚度内。

## 改动 C — `estate.js` `buildTerraceStairs`：踏步改实心箱体

改动 B 之后踏步底下会露空。现状：
```js
        boxL(s.x1 - s.x0, 0.5, dy + 0.04,
          (s.x0 + s.x1) / 2, top - 0.25, s.y0 + dy * (i + 0.5), P.stoneCool);
```
改为：
```js
        // 踏步做成实心箱体：宫内地形已压到台板以下，0.5m 薄板会悬空。
        const bot = s.h1 - 0.4;
        boxL(s.x1 - s.x0, top - bot, dy + 0.04,
          (s.x0 + s.x1) / 2, (top + bot) / 2, s.y0 + dy * (i + 0.5), P.stoneCool);
```

## 改动 D — `estate.js` 收尾：batch 几何下移到基准标高 118

现状：
```js
  H.setClass(CLS.stone);
  const mesh = H.finish(B, MAT.v, 1.0015, outlineMat);
  root.add(mesh);
```
改为：
```js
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
```

## 改动 E — `estate.js` `buildGates`：门洞不许封死

`archGeo` 在本仓的惯例是「封死的窗/门」，整块 D 形板用在洞口上会读成一面墙 + 一条深色 D。

1. 主门：删掉这两行
```js
    H.addGeo(B, H.archGeo(5.2, 3.4, 0.9), H.xf(55, 128.5, -0.3, 0, 0), P.winDark);
    H.addGeo(B, H.archGeo(6.0, 3.8, 0.8), H.xf(55, 128.5, -0.2, 0, 0), P.trim);
```
换成拱石环（放在门墩循环后面、木门扇前面）：
```js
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
```
（spring 129.9 + 半径 3.2 = 拱顶 133.1，与门墩压顶 `133.2` 齐平。）

2. 左服务门：删掉
```js
    H.addGeo(B, H.archGeo(4.2, 3.0, 0.8), H.xf(0.4, 118.2, 129, 0, Math.PI / 2), P.winDark);
```
换成木过梁（平口门，不做拱——侧向平面拼环要绕 y 转，收益不抵复杂度）：
```js
    H.setClass(CLS.wood);
    boxL(1.2, 0.45, 5.6, 0, 120.5, 129, P.barkDark);
    H.setClass(CLS.stone);
```

3. 右车行口不动。

## 验收

1. `npm test` 全绿（33/33，含 10 个 estate 单测）。
2. 截图（服务已在 8901 跑着；**必须带 `SHOT_BASE`**，8900 是主工作区的旧分支）：
```bash
SHOT_BASE=http://localhost:8901 node tools/shot.mjs "index.html?shot=1&pose=court" /tmp/estate-qa/fix1-court.png --t=6 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs "index.html?shot=1&pose=overview" /tmp/estate-qa/fix1-overview.png --t=6 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs "index.html?shot=1&pose=gate" /tmp/estate-qa/fix1-gate.png --t=6 --evalFile=tools/estate-cam.js
SHOT_BASE=http://localhost:8901 node tools/shot.mjs "index.html?shot=1&pose=service" /tmp/estate-qa/fix1-service.png --t=6 --evalFile=tools/estate-cam.js
```
逐张确认：
- court：院铺是米黄（不是墨蓝），院内**没有**绿色地形楔形，院内大台阶不与地形打架
- overview / aerial：四周外墙墙脚全部落到地面，没有任何一段悬空
- gate：主门洞**透空**，能看见里面的院子与木门扇，拱石环与门墩齐平；左服务门是木过梁平口
- service：下层院子铺装正常、车行口通透

## 提交

只 add 自己改的文件（`world.js` `estate.js`），**禁止 `git add -A`**（工作区有未跟踪的 vendor 符号链接）。
提交信息用中文，正文末尾加：
```
Co-Authored-By: Claude Code <noreply@anthropic.com>
```

## 报告

写到 `.superpowers/sdd/2026-11-17-castle-estate-exterior/task-3-fix1-report.md`：改了哪几处、每张截图看到什么、有没有新发现的问题。回复只要状态（DONE / DONE_WITH_CONCERNS / BLOCKED）、commit hash、一行测试结论、顾虑列表。

不要派子代理；不要改本 brief 之外的代码；构建号保持 `20261130j` 不动。
