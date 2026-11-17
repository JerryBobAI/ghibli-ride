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

