### Task 7: 210° 城门、仪式步道、环镇路内收、203° 服务道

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
node tools/shot.mjs 'index.html?pose=gate&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task7-gate.png --t=0 --evalFile=tools/estate-cam.js
node tools/shot.mjs 'index.html?pose=service&light=afternoon&season=summer&weather=clear' \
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

