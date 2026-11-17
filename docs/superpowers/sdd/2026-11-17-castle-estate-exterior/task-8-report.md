# Task 8 Report：镇子/树/树篱排除与 RNG 回归

状态：DONE_WITH_CONCERNS
Commit：`3c07188`（只含 `world.js`，8 insertions / 4 deletions）
测试：`npm test` 33 pass / 0 fail

## 改的三处（world.js）

1. **镇子循环**（约 1648–1653 行）
   先把 `vrng.chance(0.55)`、`jit(...)`、`vrng.range(0, 3)` 三次随机全部算完，再用
   `if (estateAt(x, z) > 0 || estatePathAt(x, z)) { placed++; continue; }` 跳过几何。
   `placed++` 在跳过分支里也照常执行，循环次数和随机消耗与旧代码完全一致。

2. **`putTree`**（约 2153–2158 行）
   把原来作为 `addGeoVC` 实参的 `vrng.range(0.84, 1.12)` 提前成 `const mul`，之后才做
   `if (estateAt(x, z) > 0 || estatePathAt(x, z)) return;`。所有 `vrng` 调用顺序不变。

3. **田边树篱行**（约 2188–2190 行）
   在 `const c = fieldCell(gx, gz, tmp);` 之后加
   `if (estateAt(c.cx, c.cz) > 0 || estatePathAt(c.cx, c.cz)) continue;`。
   缩进 10 空格对应的是「田边的树篱行」块（树），不是 §10 的矮树篱几何块。

## 截图与结论

- 基线（改代码前）：`/tmp/estate-qa/task8-baseline.png`
- 改后同 URL：`/tmp/estate-qa/task8-after.png`
  URL：`index.html?shot=1&t=6&route=lake-low&ring=1&u=0.52`，`SHOT_BASE=http://localhost:8901`。
  注意 `tools/shot.mjs` 会用自身默认值覆盖路径里的 `t=6`，实际两张都是 `t=4`；两张命令完全相同，对比有效。
- `cmp` 结果：**逐字节一致（exit 0）**。这一机位看不到庄园，但画面里的湖岸树、田块、道路全部逐像素相同，说明庄园外的 RNG 序列/几何没有被扰动。
- overview 改前对照：`/tmp/estate-qa/task8-overview-before.png`（用 HEAD 版 `world.js` + 同仓库其余文件的临时目录在 8902 端口渲染，未改仓库）
- overview 改后留档：`/tmp/estate-qa/task8-overview.png`
- aerial：`/tmp/estate-qa/task8-aerial.png`
- 步道走廊俯视：`/tmp/estate-qa/task8-corridor-top.png`

看到的：

- 改前 overview 院里塞满世界散布的大树和若干小镇民居；改后这些**全部消失**，主宅、台地、院墙恢复干净。
- 改后 overview / aerial 中仅剩的大树都在院墙之外（墙外树干可见），院内没有小镇民居、没有随机林树。
- 改后院内的深绿色楔形**矮树篱仍在**，横穿草坪和台阶（见「新发现的问题」）。
- 环镇路、田块、墙外民居与庄园之间的过渡正常；庄园外 12m 缓冲带内没有房屋/树。
- 每张图都带 `SHOT_BASE=http://localhost:8901`，headless 后台运行。

## RNG 不变的验证

1. 同 URL 湖景图 `cmp` **字节一致**。
2. overview 改前/改后逐像素 diff：变化像素的 bbox 为 x 415–1488、y 170–999，全部集中在庄园及其周边；更远的树、田块、道路逐像素一致。没有全局位移。
3. 用 estate-data 的 `estateAt` / `estatePathAt` 复算树篱行循环：205 个候选格中，落在庄园 +12m 或步道走廊内的是 **0 个**，即第 3 处守卫在当前布局下不触发，不跳过任何 `putTree` 调用，RNG 没有任何偏移。镇子循环与 `putTree` 的两处守卫本身已把随机消耗保持在原顺序。

## 新发现的问题（未改，超出本 brief 的 3 处）

1. **§10「田埂与树篱」的矮树篱几何仍会画进庄园内部**（`world.js` 约 1730 行的 `fieldCell` 循环，当前没有 `estateAt` 判断）。overview/aerial 里几条横穿草坪、甚至压过台阶的深绿楔形就是它。验收项「庄园轮廓内没有树篱」因此没有完全满足。
   - 已验证一行修复：在 `const c = fieldCell(gx, gz, tmp);` 之后加
     `if (estateAt(c.cx, c.cz) > 0 || estatePathAt(c.cx, c.cz)) continue;`
   - 该块只用 `hash2` / `vnoise`，不消耗 `vrng`，加守卫**不会**改变 RNG。
   - 在临时目录（8902）打上这行补丁后重截 overview：`/tmp/estate-qa/task8-overview-probe.png`，庄园内矮树篱完全消失，其余景物不变。
2. **§10.6「山坡杂景」的灌木/石头/草垛仍会撒进庄园**（约 1916 行，520 个点位）。院里能看到零星小绿球和石头；progress 里把「灌木/草垛」也记在 Task 8 名下，但 brief 未包含。若要清掉，需同样加 `estateAt`/`estatePathAt` 判断并注意保持这三段循环的 `vrng` 消耗顺序。
3. 这两项都属于「brief 范围与验收标准不一致」，不是本次三处改动引入的回归。

## 其他

- 构建号按要求保持 `20261130j`，未 bump。
- 工作区原有未提交的 `main.js` 与未跟踪的 `vendor/three/build` 未触碰、未暂存。
- 临时对照目录 `/tmp/ghibli-before` 与 8902 端口服务器仅用于本次验证，可随时删除。

---

# 修复轮 1（§10 树篱 + §10.6 山坡杂景）

状态：DONE_WITH_CONCERNS
Commit：`b461c62`（只含 `world.js`，27 insertions / 7 deletions）
测试：`npm test` 33 pass / 0 fail

## 改了什么

### A. §10 田埂与树篱

1. 在 `cTop` / `cSide`（`jit` 已抽完）之后加整块跳过：
   `if (estateAt(c.cx, c.cz) > 0 || estatePathAt(c.cx, c.cz)) continue;`
2. 在每 8m 采样点 `x/z` 算好之后加逐点裁剪：落进庄园/步道时先 flush 已有点段再清空 `pts`，沿用相邻「偶发缺口」的 `wall(pts, 1.2, hedgeH, ...)` 写法。整块中心在庄园外、边线切进庄园的情况由此在边界处断开。

### B. §10.6 山坡杂景

- 灌木分支：`s / bx / mul / rx / ry / rz / sy` 全部先抽成局部变量，再判守卫，再 `addGeo`。抽取顺序与旧代码完全一致（旧代码的 `_c2` 乘数、`xf` 实参顺序保持不变）。
- 石头分支：`s / chance / mul / rx / ry / rz / sy / sz` 同样先抽后判。顺序一致。
- 干草垛：`rr / hh / mul` 抽出后判守卫，再两次 `addGeo`。
- 三处守卫都在该次迭代所有 `vrng` 抽完之后，`continue` 不会跳过任何随机抽取。

## 截图与观察

- `/tmp/estate-qa/task8-fix-overview.png`（`?pose=overview&light=golden`，`--t=6`，8901）：庄园内田埂矮树篱、灌木、石头、草垛全部消失，草坪、台阶、院子干净；剩余大树都在院墙外。
- `/tmp/estate-qa/task8-fix-court.png`（`?pose=court&light=golden`，`--t=6`，8901）：主宅前庭院干净，没有矮树篱穿过台阶，没有灌木/石头。
- `/tmp/estate-qa/task8-overview-afterfix.png`（afternoon）与修复前 `/tmp/estate-qa/task8-overview.png` 逐像素 diff：
  - 变化像素 69860 / 1600000，全部是「被删掉的树篱线、灌木、石头、草垛」及其阴影；树木、民居、田地、道路位置没有移动。
  - 画面顶部 0–200 行变化 0 像素。

## 确定性与「庄园外不变」

- 同 URL 湖景（`route=lake-low&ring=1&u=0.52`）重截 `/tmp/estate-qa/task8-after-fix-lake.png`，与首轮基线 `task8-baseline.png` **`cmp` 逐字节一致（exit 0）**，庄园外另一个方向的树/田/路/民居完全没动。
- **需要控制器裁决的一点**：按指令做的「整块跳过中心在庄园内的田块」会连带删掉少量贴着院墙外侧的树篱段（FCELL=132，半个田块 60~70m）。因此修复前后 overview 的 diff bbox 扩大到 x 0–1599，左右边缘各有一部分墙外树篱被删，严格按「庄园外像素无差异」验收不成立。RNG 本身没有变化，这只是整块跳过带来的几何副作用。
- 已做对照实验（未提交，临时目录 8902）：
  - 变体 = 去掉整块跳过、只保留逐点边界裁剪：`/tmp/estate-qa/task8-nocell-overview.png`
  - diff bbox 收回到 x 353–1381（基本都在院墙内），墙外左右两侧树篱保留；院内同样完全干净。
  - 差异可视化：`/tmp/estate-qa/task8-nocell-diffoverlay.png`（红=变化，全部落在院内树篱/杂物上）。
  - 两版之间相差 14624 像素，就是被整块跳过删掉的墙外树篱段。
  - 若要求「墙外逐字节不变」，建议采用该变体（删掉 A-1 的两行整块跳过，只保留 A-2 逐点裁剪）；它同样不消耗/不跳过任何 `vrng`。

## 顾虑

1. 按指令保留整块跳过时，墙外会少几段树篱（见上），与验收第 3 条冲突；替代变体已验证可满足墙外零差异，等控制器决定是否切换。
2. 逐点裁剪会让跨边界的树篱在院墙处整齐断开，属于预期行为；若希望更自然的收边（随机缺口），需要额外设计，brief 未要求。
3. `world.js` 以外的文件（`index.html` / `main.js` / `boot.js` / `perf.js`）未触碰；工作区原有未提交的 `main.js` 与未跟踪的 `vendor/three/build` 保持原样。

---

# 修复轮 2（按裁决切到「只逐点裁剪」）

状态：DONE
Commit：`a058e8a`（新 commit，未 amend；`world.js` 2 deletions）
测试：`npm test` 33 pass / 0 fail

## 改了什么

删掉 §10 树篱里按田块中心的整块跳过：

```js
// 删除
if (estateAt(c.cx, c.cz) > 0 || estatePathAt(c.cx, c.cz)) continue;
```

只保留 `pts` 采样循环里的逐点断开（`wall(pts, 1.2, hedgeH, ...)` 先 flush 再清空）。`jit(P.hedge, 0.26)` 仍在守卫之前，`vrng` 抽取顺序不变。

## 截图与观察

- `/tmp/estate-qa/task8-fix-overview.png`（`?pose=overview&light=golden`，`--t=6`，8901）：院内草坪/台阶/院子干净，无田埂树篱、灌木、石头、草垛；墙外左侧树篱线保留并正常延伸到边界。
- `/tmp/estate-qa/task8-fix-court.png`（`?pose=court&light=golden`，`--t=6`，8901）：庭院干净，没有矮树篱穿过台阶。
- `/tmp/estate-qa/task8-fix2-diffoverlay.png`：对修复前 `task8-overview.png` 的差异全部标红，红区全部贴在院墙内外，属于院内树篱/灌木/石头/草垛以及 +12m 缓冲带内被裁掉的端点。

## 确定性结果

- 同 URL 湖景 `/tmp/estate-qa/task8-after-fix-lake.png` 与首轮基线 `task8-baseline.png` **`cmp` 逐字节一致（exit 0）**。
- overview（afternoon）与修复前 `task8-overview.png` 逐像素 diff：变化 55336 px，bbox x 353–1381 / y 354–999；**画面顶部 0–200 行、左侧 0–330 列、右侧 1400–1600 列变化均为 0**。变化全部落在庄园轮廓与 +12m 缓冲带内（含贴墙树篱的断点），树木、民居、田地、道路没有任何移动。
- 整块跳过已删除，上一轮「墙外树篱被连带删除」的副作用消失。

## 取舍记录

- 上一轮 `b461c62` 已按指令提交过整块跳过；本轮 `a058e8a` 按裁决删除，只保留逐点裁剪。两 commit 都保留在分支上，未 amend。
- 逐点裁剪下，外部树篱会在庄园 +12m 缓冲边界处整齐断开；`pts.length > 2` 才生成墙段，所以边界处不会留下 1–2 点的碎片。


