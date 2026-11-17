### Task 6: 院子、井、棚架、长椅、果树与庄园树

**Files:**
- Modify: `estate.js`（加 `buildCourtyard` / `buildEstateTrees`，并在 `buildOutbuildings` 后调用）

**Interfaces:**
- Consumes: `COURTYARD`、`WELL`、`PERGOLA`、`BENCHES`、`FRUIT_TREES`、`SPHERE`、`erng`。
- Produces: 可读的院子层次与外围树；不挡主轴线、琴房高窗、游戏厅外廊、2F 阳台视线。

- [ ] **Step 1: 加 `buildCourtyard()`**

```js
  function buildCourtyard() {
    const base = 124.5;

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

