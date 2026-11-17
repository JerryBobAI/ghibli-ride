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

