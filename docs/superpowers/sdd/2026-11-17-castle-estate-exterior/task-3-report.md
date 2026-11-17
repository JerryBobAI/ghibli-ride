# Task 3 报告：`estate.js` 骨架、台地平台、挡土墙、院墙与道路

## 结论

按 brief 逐字实现并提交（`1230d0d`），`npm test` 33/33。几何全部建成、无运行时报错。
但按 brief 的验收清单实测，**西侧/下沿的挡土墙悬空**，且**道路与台地台阶被描边壳染成墨蓝**。这两处不是实现偏差，而是 brief 里的公式/参数与现有 `heightAt`、`finish` 语义冲突，详见「实测与根因」。状态：DONE_WITH_CONCERNS。

## 实现内容（与 brief 逐字一致）

- 新建 `estate.js`：`buildEstate({ H, MAT, outlineMat, rng })`，`erng = rng.fork(12021)`；
  - `buildPlatforms`：三级台地板（110 宽、0.6 厚、顶 = 台面 +0.02）；
  - `buildRetainingWalls`：台地内切墙（y=42 / y=97，各留 8m 台阶洞）+ 四条外边界挡墙（主门 6m、左服务门 6m、右车行口 5m 精确切口）；
  - `buildTerraceStairs`：两处院内大台阶（踏步 + 随坡栏板）；
  - `buildGates`：主门墩/石拱/木门扇、左服务门墩/拱、右车行口墩/木梁；
  - `buildRoads`：7 条路带 + 院子铺装；
  - `buildApproach`：入口 8 级大台阶 + 两侧栏板 + 12 盏路旁灯；
  - 只经 `H.box/addGeo/cyl/xf/finish` 写几何，未直接触碰 `B.pos`。
- `world.js`：顶部 import；`buildWorld` 末尾（湖边小屋之后、`castleTopAt` 之前）插入 `H` 上下文 + `buildEstate` + `group.add`；`return` 增加 `estate`。
- 新建 `tools/estate-cam.js`（brief 原文）。
- 几何量：estate group 1 个主 mesh（11,664 顶点）+ 1 个描边子 mesh，共 2 draw call；`group.name='estate'`、`visible=true`。

## 截图与实际看到的东西

官方两张（命令均带 `SHOT_BASE=http://localhost:8901`）：

| 路径 | 看到什么 |
|---|---|
| `/tmp/estate-qa/task3-overview.png` | 从南侧看庄园全貌：三级台地、两级内切挡土墙（台阶洞清楚）、主门拱、下沿矮墙都在；城堡在山顶背景。**所有道路/院子/踏步呈墨蓝紫色**；台地上长着世界树（Task 8 才排除）；下沿墙的墙脚看起来是一排悬空的墙垛。 |
| `/tmp/estate-qa/task3-aerial.png` | 从西南侧高空：外圈院墙连续、三个门洞和两处大台阶位置正确，入口大台阶在顶边中线；内切墙与台阶清晰。同样**道路是墨蓝色**；左/下外边墙的墙脚比台面只深约 1m，下方直接是草坡。 |

诊断图（临时机位 `/tmp/estate-qa/cam2.js`，非交付物）：

| 路径 | 用途 / 看到什么 |
|---|---|
| `/tmp/estate-qa/diag-bottom.png` | 站在下沿外侧平视：**下沿挡土墙整段悬空**，墙底与草坡之间能直接看到地面，落差约 8–10m。 |
| `/tmp/estate-qa/diag-west3.png` | 西侧外侧：左外边墙同样只落到台面下 ~1m，院墙"漂"在填方坡上方。 |
| `/tmp/estate-qa/diag-court.png` | 院子机位：前景整片院子铺装为墨蓝；y=97 大台阶的踏步也是墨蓝，台阶两侧有绿色地形三角穿插出来。 |
| `/tmp/estate-qa/diag-court-nooutline.png` | 对照：仅隐藏 estate 的描边子 mesh，墨蓝全部消失，露出石材/道路本色 → 证明墨蓝来自描边壳，不是顶点色。 |
| `/tmp/estate-qa/diag-entry3.png` | 主门正视：门墩、白石拱、入口台阶都在；但 6m 洞口被 `archGeo` 的实心深色拱板填满，读作"深色门板"而非可看穿的洞口。 |

## 实测数据（浏览器内 `SHOT_BASE=8901` 采样）

沿外边界取墙基（brief 公式 `groundAtSite − 1`）与墙外 2m 的自然地面：

| 位置 | 墙基 | 自然地面 | 结果 |
|---|---|---|---|
| left y=80 | 123.50 | 115.04 | 悬空 8.5m |
| left y=110 | 117.00 | 110.20 | 悬空 6.8m |
| left y=140 | 117.00 | 107.09 | 悬空 ~10m |
| bottom y=10 | 117.00 | 106.36 | 悬空 ~10.6m |
| bottom y=55 | 117.00 | 109.26 | 悬空 7.7m |
| bottom y=105 | 117.00 | 106.57 | 悬空 ~10.4m |
| right y=80 | 121.04 | 122.11 | 略埋入，正常 |
| right y=10 | 126.19 | 127.14 | 略埋入，正常 |

## 根因（两处 brief 与现有文件冲突）

1. **墙基悬空**：`groundAtSite` 走 `H.heightAt`，而 Task 2 已让 `heightAt` 在庄园轮廓*内*返回台地标高。
   左/下边界点经 `worldToSite` 往返后落在轮廓内（误差 +3e-14 / -1e-14），于是墙基取到 `台面 − 1`（117 / 123.5），
   而不是 brief 注释里期望的"填方自然地面 − 1"。右边界因往返误差落在轮廓外，恰好取到自然地面，所以右侧正常、左侧和下沿悬空。
   建议改法（未改，遵守"逐字"约束）：墙基另外向轮廓外 1.5–2m 采样自然地面再减 1，例如
   `const gy = outerGroundAt(mx, my, axis) - 1.0;`，`outerGroundAt` 对 axis='z' 的左侧取 `x=-1.5`、右侧取 `x=111.5`，axis='x' 的上沿取 `y=-1.5`、下沿取 `y=156.5`。门洞 `gaps` 逻辑无需动。

2. **道路/踏步被描边壳盖住**：`H.finish(B, MAT.v, 1.0015, outlineMat)` 以 batch 局部原点缩放（`estate.js:225`）。
   其他世界批次局部 y 接近 0，而这个 batch 的 y 是**绝对标高** 118–133，于是描边副本整体抬高 `0.0015 × 124 ≈ 0.19m`；
   描边材质是 `BackSide`，其朝下的面在俯视时被渲染，正好盖在只高出 0.04–0.06m 的道路、院子铺装和与坡道齐平的踏步上 → 墨蓝。
   建议改法（二选一）：
   - 首选：几何按基准标高建（所有 y 减去 118，`root.position.y = 118`），保留 1.0015 的水平描边宽度（约 15cm）但竖直抬升只有 ~2cm；
   - 次选：`lineScale` 降到 ~1.00012（墨线会细到 1–2cm，远看基本消失）。

3. **地形穿台阶**（次要）：两处院内大台阶的走廊只有 8m 宽，而 r≈500 处极坐标地形格距约 6.7m（径向）×4.5m（切向），
   台阶两侧插值出绿色三角。`diag-court.png` 可见。建议加宽 `TERRACE_STAIRS` 走廊、给台阶加石质侧墙，或把踏步抬高 ~0.15m；这要动 `estate-data.js`。

4. **主门洞口**：`H.archGeo(5.2, 3.4, 0.9)` 是实心拱板，把 6m 洞口填满（`diag-entry3.png`）。数据层 `estateBlocked` 判定可通行，但视觉上读作深色门板。若要求"看穿的门洞"，需把拱做成门框（两侧门柱 + 拱圈）而不是填充板。这是 brief 的设计选择，未改。

5. **入口台阶与环镇路**：台阶脚 y=-11 → 半径 397；当前环镇路在 210° 的中心半径 ≈403.3、半宽 4 → 内缘 ≈399.3，
   两者之间还有 ~2m 的草坡（高差 ~1m）。路面标高 130.05 与台阶 h0=130.2 只差 0.15m。按计划这是 Task 7「环镇路内收」要接上的，Task 3 无法完成该视觉验收。

6. **树**：庄园内外仍是世界森林/镇子树（Task 8「镇子/树/田块排除」范围），挡住服务门/车行口机位，并穿过台地；Task 3 未处理。

## 测试

`npm test`：**33 tests / 33 pass / 0 fail**（含 estate 数据层 9 项、气候、路线）。

浏览器侧：页面 `__ready` 正常，`estate` 已挂到 `world.estate`；`estate.blocked(siteToWorld(55,0)) === false`（主门可过）、
`blocked(siteToWorld(55,60)) === false`（院中可走），与单测一致。

## 文件变更

- 新增：`estate.js`（227 行，brief 原文）
- 修改：`world.js`（+10 行：import、`H` 上下文 + `buildEstate`、`return.estate`）
- 新增：`tools/estate-cam.js`（30 行，brief 原文）
- 提交：`1230d0d feat(estate): 台地平台、挡土墙、院墙与入口大台阶`
- 未提交：`vendor/three/build` 未跟踪符号链接（环境依赖，按约定未 `git add`）

## 自审

- 几何写入全部走 `H.*`，未触碰 `B.pos/nor/col/cls`；只消费 `erng`，`rng.fork` 不改父流（`src/lib/rng.js:32` 为纯派生），世界景观 RNG 不受影响。
- 插入点在 `castleTopAt` 之前、所有世界几何之后；`CUR_CLS` 的最终值也只影响此后无几何的代码。
- import 的 `?v=20261130j` 与 brief 一致；`main.js → world.js` 与 `index.html` 仍是 `i`，按计划由 Task 10 统一 bump（本次截图走 `Network.setCacheDisabled`，不受缓存影响）。
- 注释编号：brief 给的 `══ 12. 城堡庄园` 与文件已有的 `══ 12. 风车` 重号（现有 12/13/14），按"逐字"保留，属 cosmetic。
- `TAU`、`WELL/PERGOLA/BENCHES/FRUIT_TREES/WATER_TOWER` 本任务未用，是为 Task 4–6 预留的骨架 import，符合计划接口。

## 顾虑

- 不做上述第 1、2 条修复，Task 3 的验收「平台不悬空（重点西侧与下沿）」「挡土墙落到自然地面」不成立；这是 brief 公式/参数层面的问题，建议由控制器裁决后补一个小 commit（改动很小：墙基采样 + batch 基准标高）。
- 第 3、4、5 条分别牵涉 `estate-data.js`、门拱造型和 Task 7，均不在本任务授权范围。
