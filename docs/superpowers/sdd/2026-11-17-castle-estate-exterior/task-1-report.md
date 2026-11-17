# Task 1 报告：`estate-data.js` 纯数据与单元测试

## 实现内容

- 新建 `estate-data.js`：城堡庄园（Site C，210°）的纯数据与纯数学层。严格按 brief Step 3 逐行实现，不含 three / DOM / RNG 依赖。
  - 场地映射：`SITE`、`SITE_CENTER`、`AXIS_X`、`AXIS_Y`、`ROT_Y`、`siteToWorld`、`worldToSite`。
  - 标高与范围：`TERRACES`、`TERRACE_STAIRS`、`ENTRY_STAIR`、`terraceHeightAt`、`estateGroundAt`、`estateContains`、`estateAt`。
  - 仪式步道：`CEREMONIAL_PATH`、`estatePathAt`。
  - 总平面数据表：`BUILDINGS`、`DOORS`、`ROADS`、`COURTYARD`、`WELL`、`PERGOLA`、`BENCHES`、`FRUIT_TREES`、`WATER_TOWER`、`OPENINGS`、`GATES`、`WALL_BANDS`、`OBSTACLES`。
  - 飞行净空与碰撞：`estateTopAtSite`、`estateBlocked`。
- 新建 `tools/estate.test.mjs`：brief Step 1 的 10 个测试原样落地，`g` / `a` / `c` helper 语义保留（Task 9 浏览器 eval 复用）。

## TDD 证据

### RED

命令：`npm test`

输出（节选）：

```
code: 'ERR_MODULE_NOT_FOUND',
url: 'file:///Users/baoxiehao/Workspace/Creation/ghibli-ride/.claude/worktrees/castle-estate/estate-data.js'
✖ tools/estate.test.mjs
ℹ tests 24
ℹ pass 23
ℹ fail 1
```

先因模块不存在失败，符合预期。

### GREEN

命令：`npm test`

输出（节选）：

```
✔ 场地映射：中心/上边界/下边界的半径正确
✔ siteToWorld / worldToSite 往返
✔ 台地标高与台阶坡道
✔ 庄园缓冲：内部 1、12m 外 0、边界连续
✔ 仪式步道走廊：210° 径向、8m 路面 + 缓冲
✔ 建筑都在庄园内且互不重叠
✔ 门锚点：外侧在墙外、内侧在建筑内、atLocal 在墙上
✔ 屋面高度：建筑内返回顶、院子返回 -1e9
✔ 碰撞：建筑/院墙/挡土墙挡路，门洞与台阶可过
✔ 数据表完整、尺寸与 spec 一致
ℹ tests 33
ℹ pass 33
ℹ fail 0
```

新增 10 个测试全过；原有 climate（20 个）+ capture-routes（3 个）共 23 个不回归。

指定命令 `node --test tools/estate.test.mjs` 亦单独验证：`tests 10 / pass 10 / fail 0`。

## 改动文件

- `estate-data.js`（新增，243 行）
- `tools/estate.test.mjs`（新增，153 行）

提交：`3b39543 feat(estate): 庄园总平面数据与纯数学层`

## 自审

- 导出与 brief Step 3 完全一致，无额外导出、无额外 helper；`building`、`inRect` 为 Step 3 内部私有函数。
- brief 顶部 Interfaces 列表未列 `DEG`、`CEREMONIAL_PATH`、`estatePathAt`，但 Step 1 测试显式 import 后两者，Step 3 明确导出三者；以测试与 Step 3 代码为准，属 brief 自身列表遗漏而非实现偏差。
- 数值抽查：入口台阶 (55,-5.5) 反算 129.35；中层大台阶 (55,45) 反算 126.5；下层 (55,100.5) 反算 121.25，均在 1e-6 容差内。
- 无 RNG、无 three import、无 DOM，符合确定性约束；新文件本身无 import，因此不涉及 `?v=20261130j` 构建号（该标签由后续 Task 在 import 处使用）。

## 疑虑

无。仅记录一处 brief 文档层面的小不一致（Interfaces 列表漏列 `estatePathAt` / `CEREMONIAL_PATH` / `DEG`），实现已按测试与 Step 3 覆盖，不影响后续任务。
