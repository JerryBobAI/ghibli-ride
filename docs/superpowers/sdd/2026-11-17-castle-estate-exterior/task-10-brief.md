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
node tools/shot.mjs 'index.html?pose=aerial&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task10-perf.png --t=0 \
  --eval='(()=>{const d=window.__demo;const w=window.__world;d.controller.update=()=>{};if(d.controller.bird)d.controller.bird.visible=false;d.pipeline.render(0);const full={calls:d.renderer.info.render.calls,tris:d.renderer.info.render.triangles};w.estate.group.visible=false;d.pipeline.render(0);const base={calls:d.renderer.info.render.calls,tris:d.renderer.info.render.triangles};w.estate.group.visible=true;return {full,base,estate:{calls:full.calls-base.calls,tris:full.tris-base.tris}}})()'
```

- 目标：`estate.calls` ≤ 40、`estate.tris` ≤ 120000。
- 若超：先合批（同一几何 + 变换），再删细碎件（窗棂、花箱、栏杆柱）；不要为了预算砍主宅/台地。

- [ ] **Step 5: 确定性复验**

```bash
node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/det-a.png --t=4 --evalFile=tools/estate-cam.js
node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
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
