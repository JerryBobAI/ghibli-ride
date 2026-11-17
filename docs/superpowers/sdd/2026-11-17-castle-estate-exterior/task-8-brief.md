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

