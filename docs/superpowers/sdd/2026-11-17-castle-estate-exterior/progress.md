# SDD ledger — plan: docs/superpowers/plans/2026-11-17-castle-estate-exterior.md

> **存档副本**：worktree 与分支已于 2026-11-17 合并进 `main` 后清理，
> 本目录是从 `.superpowers/sdd/` 原样搬进来的记录，路径引用保留当时的原貌。

Worktree: `.claude/worktrees/castle-estate` (branch `feat/castle-estate`)
Branch base: `0496591` — docs baseline commit `18a642f`
Spec: `docs/superpowers/specs/2026-11-17-castle-estate-design.md` (read)

## Pre-flight scan

### Cross-task pairs (shared file or interface)

| Tasks | Shared | Produces → Consumes | Finding |
|---|---|---|---|
| 1 → 2 | estate-data.js | `estateGroundAt/estateAt/estatePathAt(x,z)` → heightAt / forestAt / farmAt | ok |
| 1 → 3 | estate-data.js | 19 个符号（SITE…estateBlocked）→ estate.js import | ok, 逐个核对存在 |
| 2 ↔ 3 | world.js | T2 改 heightAt/forestAt/farmAt；T3 加 import + buildEstate 调用 + return estate | 插入点不重叠，ok |
| 2 → 7/8/9 | world.js import | T2 建立的 `estate-data` import 行被 T7/9 扩展 | ok |
| 3 → 4/5/6 | estate.js | boxL/plate/groundAtSite/B/erng/P/CLS 与调用顺序（buildApproach → main → outbuildings → courtyard/trees → finish） | ok |
| 3 → 7 | estate.js | buildApproach 追加坡道，用 groundAtSite/H.box/jit | ok |
| 3 → 10 | world.js return | `estate.group/.blocked/.topAt` → perf eval 用 `w.estate.group.visible` | ok |
| 7 → 9 | world.js | T7 重写 castleTopAt，末尾 `return top;` → T9 替换该行 | ok（形状一致） |
| 9 → 10 | main.js | walkBlocked / `__estate` 与构建号 bump 不同区域 | ok |
| 1–9 → 10 | 构建号 | 全部用 `j`；T10 从 `i` bump 到 `j` | ok |

### Per-task self-consistency

| Task | Check | Finding |
|---|---|---|
| 1 | 导出与测试断言；入口台阶 130.2/128.5/8 级；主宅顶 143.4 = 烟囱帽 | ok |
| 2 | 浏览器预期 JSON 与 ENTRY_STAIR（129.35）一致 | ok |
| 3 | edgeWall 先定义后使用；门洞 gaps [52,58]/[126,132]/[126,131] 与 buildGates 门墩位置一致 | ok |
| 4 | 主宅顶 143.4 ↔ Task 1 数据 ↔ Task 9 预期 | ok |
| 5 | 五栋顶 134.6/131.6/124.0/122.7/128.5 ↔ Task 1 数据 | ok |
| 6 | 院子 base 124.5 vs Task 3 铺装面 124.56：家具底埋 6cm，可接受 | ok |
| 7 | 环形体积 `gate:{a,half}` ↔ castleTopAt 读取 `v.gate` | ok |
| 8 | 排除前先消费 RNG，再跳过几何 | ok |
| 9 | state 预期值（主宅 143.4 / 院子 124.5 / 台阶 126.5）与数据一致 | ok |
| 10 | grep 预期与 j 一致；不改 boot/climate/pipeline/perf/yardGrass | ok |

结论：无冲突，无需裁决。

## Tasks

- [x] Task 1: estate-data.js 纯数据与单元测试
- [x] Task 2: heightAt 台地混合与农田/林地掩码
- [x] Task 3: estate.js 骨架、台地平台、挡土墙、院墙与道路
- [x] Task 4: 主宅外景
- [x] Task 5: 琴房、游戏厅、服务建筑与下层院子
- [x] Task 6: 院子、井、棚架、长椅、果树与庄园树（合并后补做，build `v`）
- [x] ~~Task 7: 210° 城门、仪式步道、环镇路内收、203° 服务道~~（用户裁决「不建第二个门」，整体取消）
- [x] Task 8: 镇子/树/田块排除与 RNG 回归
- [x] Task 9: castleTopAt 合并、步行碰撞与 QA 把手（build `w`）
- [x] Task 10: 构建号 bump、截图矩阵与性能验收（build `x`）

## Log
- Task 1: implementer DONE (`3b39543 feat(estate): 庄园总平面数据与纯数学层`; 10/10 estate tests, npm test 33/33) — dispatched to task review
- Task 1: complete (commits 18a642f..3b39543, review clean)
  - Task 1: minor (deferred): TERRACES 与 terraceHeightAt/ENTRY_STAIR 重复写 128.5/124.5/118，缺交叉断言
  - Task 1: minor (deferred): estate-data.js:94 `if (d === 0) return 1` 死分支
  - Task 1: minor (deferred): PERGOLA.posts / FRUIT_TREES 内层数组未冻结
  - Task 1: minor (deferred): margin/buffer 可选参数只在默认值下测过
  - Task 1: minor (deferred): 测试里 `const c = siteToWorld(...)` 遮蔽模块级 c helper
  - Task 1: minor (deferred): ROADS.lower-axis 穿过 carwash 开敞雨棚、court-cross 与井重叠、forecourt 比主门洞宽——意图未记录
  - Task 1: minor (deferred): GATES 由 OPENINGS 映射，含 stair-1/stair-2，语义不纯（暂无 import）
  - Task 1: minor (deferred): 入口台阶 8 级/11m 更像素坡，Task 7 渲染时留意
  - Task 1: verified ⚠️: 提交正文含 Co-Authored-By 行（git log -1 --format=%B）
- Ruling: 本 worktree 的预览/截图服务器用 `node tools/serve.mjs 8901`，所有 `tools/shot.mjs` 调用加 `SHOT_BASE=http://localhost:8901` — 8900 服务的是主工作区，打过去看到的是旧分支 — 代价：若忘了带变量，截图会静默展示旧代码，需在每张图确认里警惕
- Task 2: dispatched (BASE 3b39543)
- Task 2: implementer DONE (`8affd45`, npm test 33/33, 采样 7 项全中) — task review dispatched
- Note: worktree 缺 vendor/three/build（gitignore），已建未跟踪符号链接；提交时勿 `git add -A`
- Task 2: complete (commits 3b39543..8affd45, review clean)
  - Task 2: minor (deferred): world.js:90 注释「庄园外（返回 null）」未覆盖入口台阶走廊
  - Task 2: minor (deferred): forestAt/farmAt 守卫表达式逐字重复（farmAt→forestAt 双查）
  - Task 2: minor (deferred): heightAt 早退与掩码无单测，"庄园外逐位一致"靠人工比对
  - Task 2: verified ⚠️: 提交正文含 Co-Authored-By（随 Task 3 起每任务开头核对）
- Task 3: dispatched (BASE 8affd45)
- Task 3: implementer DONE_WITH_CONCERNS (`1230d0d feat(estate): 台地平台、挡土墙、院墙与入口大台阶`) — 4 个缺陷已由控制器用浏览器 eval 复现确认：
  - 墙基悬空 6.8~10.6m：`groundAtSite` 走 `H.heightAt`，轮廓内一律返回台地标高，贴边采样读不到自然地面
  - 道路/铺装/踏步整片墨蓝：描边壳 `1.0015` 以 batch 原点（y=0）缩放，绝对标高 118~143 把朝上壳面抬高 0.19m，盖过 0.12/0.14m 薄板
  - 院内绿色地形楔形穿出台板：地形网格取高 = `heightAt`，宫内与台板顶面共面且坡道段高出下方台板 3~4m
  - 主门洞被 `archGeo` 整块 D 形板封死（本仓惯例是「封死的窗」，不能当门洞用）
- Ruling: 墙基改在**轮廓外 2m**采样自然地面（按边外法向偏移），不用 1.5m —— 代价：外侧 2m 若落在入口台阶坡道会读到坡道高，入口本就是人工坡，可接受
- Ruling: 庄园 batch 几何整体下移 118、`mesh.position.y = 118`、重算包围球 —— 已用浏览器 eval 平移验证：铺装恢复、轮廓描边仍在 —— 代价：描边偏移随高度线性 1~4cm（本方案最高 143.4m），以后加超高层构建物需重新核
- Ruling: 宫内地形网格压到「覆盖该点的台板顶面」下 0.5m（`terraceHeightAt(siteY) - 0.5`，楼梯走廊因此落到下方台板内 6cm），**不改 `heightAt`**（骑手走台板面）—— 代价：地形与台板间留 0.5m 空腔，台板不是实心盒（0.6m 厚板）但四周挡墙盖住，外部看不见 —— 否决「跳过宫内三角形」备选：会留 6.5m 未覆盖带并继续 z-fighting
- Ruling: 踏步改实心箱体（底到下方台面 -0.4），地形压低后薄板会悬空
- Ruling: 主门拱券改 9 块楔形石拼环（`rz = am + π/2`，spring 129.9 / span 6.4 / crown 133.1 与门墩压顶齐平），删两块 `archGeo` 封板；服务门改木过梁平口，不做拱（侧向平面拼环要绕 y 转，收益不抵复杂度）
- Defer: 入口台阶与环镇路 2m 缺口 → Task 7（环镇路内收）
- Defer: 宫内世界树 → Task 8（种树排除）
- Task 3: fix round 1/5 dispatched
- Task 3: fix round 1 DONE_WITH_CONCERNS (`7611b94` 墙基/地形/踏步/描边壳/门洞五项) — npm test 33/33；court/aerial/overview 截图复核：铺装米黄、墙脚落地、台阶实心、门洞透空
  - fix1 minor (deferred→Task 8): 世界散布（林树/树篱/灌木/草垛）侵入庄园，庄园侧管不着
  - fix1 minor (fixed by controller): `tools/estate-cam.js` 的 `pose=gate` 原机位 (55,-95) 落进山脚镇子视线全挡 → 改 (55,-52)/h149/fov58；该文件由控制器单独提交
  - fix1 defect: 主门只放拱石环，拱肩三角区透天空 → 控制器裁决为缺陷，派 fix round 2
- Task 3: fix round 2 dispatched（补拱肩填充；同时复核 tools 机位）
- fix1 minor (deferred→Task 10 打磨): 外墙按 8m 分段跟随地形，相邻段之间的描边壳在墙面上画出一圈圈竖向墨线，近看像拼接墙板；顶部压顶连续，只在近景可见
- Task 3: fix round 2 DONE (`cf4945a` 主门补拱肩石带，拱洞仍透空) — npm test 33/33
- Task 3: controller commit `8d0a219` (estate-cam gate 机位 y=-16/h139) + `c25ed66` (计划文档补 SHOT_BASE 与四条裁决)
- Task 3: review package `review-8affd45..c25ed66.diff`（5 commits / 34KB）— task reviewer dispatched
- Task 3: task review — Needs fixes（2 Important + 6 Minor，无 Critical）
  - Important 1（成立，控制器复算一致）: 地形逐顶点 `terraceHeightAt` 只保证顶点在台板下，ly=42/97 的硬台阶被 ~6.7m 格距摊成斜坡，低侧台板上鼓出 2.9/4.4m 绿坡；fix1 的「only-*」截图隐藏了世界 mesh，证据无效
  - Important 2（成立）: `edgeWall` 段顶按段中点取高，跨台地边界的段在 ly 94.5~97 / 39.4~42 处墙顶比地面低 4.3m / 1.8m，侧墙豁口
  - Minor 已并入 fix round 3: 拱肩带顶天窗、注释数值不符（1.1m→1.5m、4m→6m）、主门切口侵入拱洞 0.2m
- Ruling: 共面路带 z-fighting（court-cross 与院铺同为 124.56；下层三条路同为 118.06）延后到 Task 6 院子铺装收口时统一错层 —— 代价：Task 3~5 期间近看可能闪面，但不影响几何正确性
- Ruling: Task 3 未使用的 import（WELL/PERGOLA/BENCHES/FRUIT_TREES/WATER_TOWER/TAU）保留给 Task 4~6 —— 代价：静态检查会报未使用，无运行时影响
- Task 3: fix round 3 dispatched（A 地形提前降阶 / B 台地交界切段 / C 拱肩带顶 / D 注释与切口 / E 显示地形的验收图）
- Task 3: fix round 3 DONE (`bceb78d`) + scoped re-review **Approved**（两条 Important 几何复算通过：8m 预降带宽覆盖 6.4~6.7m 格距；42/97 只进 z 向侧墙，分格后 mid 全落单台地）
  - re-review 残留: `estate.js:99` 注释「6m」→ 已由控制器改成 6.4m（单独提交）
  - re-review ⚠️: 构建号未 bump，普通浏览器缓存可能吃旧 `world.js`/`estate.js` —— Task 10 统一 bump 入口链，worktree 预览走 no-cache 不受影响
  - re-review 提示: ly=97 角落格距 6.7m 对 8m 带宽只剩 1.3m 余量；日后调稀网格或外扩 SITE 需重算
- Task 3: **complete**（commits 8affd45..HEAD，Task 3 范围含 fix1/2/3 三个修复轮）
- Task 4: dispatched (BASE 78100fe) — 授权给 `tools/estate-cam.js` 加 `house`/`patio` 两个机位并随任务提交；brief 现成代码逐字用
- Task 4: implementer DONE_WITH_CONCERNS (`1d1088e feat(estate): 主宅外景体量、屋顶、门廊与阳台`) — npm test 33/33
  - 偏离（已授权按截图裁决）：老虎窗坡板 `rx` −0.25 → +0.25；`house`/`patio` eye 129.6/131 → 135/133（台阶栏板横穿画面）
  - 顾虑：山墙两端无三角山墙（brief 未要求，未补）；院内 world 散布树遮挡主宅（Task 8）；二层阳台纯悬挑
  - review package `review-78100fe..1d1088e.diff` — task reviewer dispatched
- 用户追加需求（旁路，不属计划）：FPS 角标加调试入口，点标题打开后可选「环·主宅 / 环·庭院 / 环·庄园」三个盘旋圈
  - 实现 `faf7804`：`perf.js` 数字行与按钮行拆分 + `setOrbitHandler/setOrbitActive`；`main.js` `DEBUG_ORBITS` + `startDebugOrbit` + 相机/景深首个分支覆盖；同圈再点退出
  - 取值：主宅 r52/y176/看133、庭院 r46/y172/看128、庄园 r140/y215/看126；小圈机位压到世界树冠之上（树顶≈155），Task 8 排除院内散布后可再压低
  - Ruling: 构建号本次用 `20261130k`（`index.html` 入口 + `boot.js→perf.js`）—— Task 10 的 i→j 只覆盖 `main.js→world.js` 链，`index.html` 已是 k，最终以 k 为准即可
  - 验证：headless live 模式（9334/独立 profile，`?nosplash&perf=1`）三圈截图 + 开关 toggle（aria-pressed true→false，无 console error）
- Task 4: task review — Needs fixes（1 Important + 7 Minor，无 Critical）
  - Important（plan-mandated，成立）: 主宅两端 site x=33/77 无三角山墙，侧面可看穿阁楼 —— brief 代码自带缺口
  - Minor 记录: Step 3 gate 截图缺失/`--t` 用 6；报告把新增 house/patio 机位说成 brief 要求（归因失实，机位本身可接受）；1F 净高 2.8m vs spec 3.6m（Phase 2 室内风险）；第二级石阶与门廊板重合；主门中心 x=54 偏轴线 1m；spec §6.1 识别件未实现（留分支评审）；后廊/阳台不在 walkBlocked 数据里（Task 9 风险）
  - Ruling: 山墙按控制器给的三角棱柱代码在 Task 4 fix round 1 补齐（代价：主宅 batch +2 个几何，无新增 draw call）
- Task 4: fix round 1/5 dispatched（resume 原实现者）
- Task 4: fix round 1 DONE (`e32fa9f fix(estate): 主宅两端补三角山墙，阁楼不再透空`) — npm test 33/33，截 east/west/overview 三张；scoped re-review dispatched
- Ruling: **Task 8 提前到 Task 5~7 之前执行**（BASE e32fa9f）—— 用户实测调试盘旋时庄园轮廓内长满世界散布的小镇民居/林树，主宅被挡且「不如旁边小红房子大」，不先清院子无法判断盘旋机位；代价：计划顺序变更，Task 8 只动 world.js，与 5~7 无文件冲突
- 用户反馈（盘旋 1）：当前小圈太近、主宅在画面里比例偏小 —— 待 Task 8 清场后重调机位（当前候选：主宅 r52/y150、庭院 r46/y146、庄园 r140/y200）
- Task 8: implementer DONE_WITH_CONCERNS (`3c07188 perf/world: 世界散布避开庄园轮廓`) — 守卫落在镇子（1652）、putTree（2157）、田块边树行（2190），npm test 33/33；庄园外 overview 截图与基线逐字节一致
  - 顾虑（成立，控制器已定位）：§10 田埂矮树篱（~1731，`fieldCell` 循环）与 §10.6 山坡杂景（~1916，520 灌木/石头 + 34 草垛）无 estate 守卫，仍撒进庄园
- Ruling: Task 8 范围扩展包含 §10 树篱与 §10.6 杂景（计划 Task 8 意图是「庄园轮廓 +12m 缓冲带内无随机散布物」）—— 代价：多改两处，但 vrng 抽取顺序保持，庄园外仍逐字节一致
- Task 8: fix round 1/5 dispatched（resume 原实现者 a95a85b）：树篱改「cell 中心 + 逐采样点断开」双守卫，杂景/草垛把 vrng 参数全部提到守卫之前
- Task 8: fix round 1 DONE_WITH_CONCERNS (`b461c62` 树篱/灌木/石头/草垛补守卫) — npm test 33/33，院内杂物清空
  - 顾虑：额外加的「田块中心在庄园内就整块跳过」连带删掉少量墙外树篱段，庄园外像素不再逐字节一致
- Ruling: 采用实现者已自测的「只逐点裁剪」变体，去掉按田块中心的整块跳过 —— 庄园外逐字节一致是硬约束，逐点裁剪已能清空院内 —— 代价：树篱在院墙处整齐断口（可接受）→ fix round 2
- Task 8: fix round 2 DONE (`a058e8a` 只保留逐点裁剪) — npm test 33/33，院内干净、庄园外与基线逐字节一致；review package `review-e32fa9f..a058e8a.diff` — task reviewer dispatched
- 控制器侧：盘旋机位按清场后的庄园重调并提交 `4c98f3f`（构建号统一 bump 到 l）
  - house r62/y172/ry135；court r52/y152/ry126；estate 圆心(55,70)、看点(55,55)、r120/y205/ry126
  - 实测：门侧 168m 仍有近处树冠入画，172m 干净；院侧/侧向构图正常；estate 圈把主宅完整留在画面内
  - 验证：live 模式 5 张机位截图（`/tmp/estate-qa/final-*.png`、`orbit4-h-gate`、`orbit6-*`）+ 开关 toggle（on→off，y=172，无 console error）
  - 备注：8900 端口服务的是主仓库（v=m），本 worktree 预览在 8901
- Task 8: task review — **Spec ✅ / Quality Approved**（无 Critical / Important）
  - Minor（parked）: ①树篱行格子守卫是 RNG 敏感点（本次已加注释并单独提交 `5165076`）②逐点裁剪的亚米级边界残差（<1.2m，仅贴边带）③所有排除按锚点中心判断，灌木/石头半径可达 4.4m，理论上可压到步道 8m 路面边缘 ④修复后缺走廊截图（已补 `/tmp/estate-qa/task8-fix-aerial.png`）
  - 评审独立复算：外部像素零变化、205 候选格 0 触发、npm test 33/33
- Task 8: **complete**（commits 3c07188..5165076，含 fix1/fix2 + 注释）
- Task 5: dispatched (BASE 5165076) — 琴房/游戏厅/工坊/洗车间/水塔/木料棚，brief 现成代码逐字用；只改 estate.js，构建号留 Task 10
- 用户反馈（2026-11-17，三条）：
  ① 院子铺装持续闪烁（court-cross 与院铺同为 124.56 的共面 z-fighting，此前 Ruling 延后到 Task 6，现已到期）
  ② 主宅比例仍偏小，比墙外小白红房子小，「后续人都坐不进去」
  ③ 三级台地楼梯式太土，要求做成一整块大平地，好走路
  ④ 追加一个「环绕整个大房子周边」的盘旋圈
- Ruling: **庄园压平为单标高 128.5**（保留主宅、主门、入口大台阶不动；中/下层填方 4.5/10.5m，下边界挡墙增到约 19m）—— 代价：下边界挡墙偏高，必要时后期加扶壁/草坡
- Ruling: **主宅放大到 52×28，檐口 9.3m、脊 14.5m（base 相对），1F 净高约 3.8m、2F 约 3.4m**，烟囱顶 145.4 → BUILDINGS.top 改 145.7；同时把主门/后门对齐轴线（x=55）—— 代价：buildMainHouse 全部窗/门/烟囱坐标重排，DOORS 数据改两处
- Ruling: 其余建筑整体抬到 128.5（琴房/游戏厅 +4m，工坊/洗车间/水塔 +10.5m），BUILDINGS.top 同步
- Ruling: z-fighting 用「地面 128.52 < 院铺 128.60 < 道路 128.72」三级错层解决
- Task 5: 实现者已暂停在验证中途，未提交（`estate.js` 未提交改动保留），其 base 常量随压平一起改
- v2 控制器直改（未派子代理；用户三条反馈即需求裁决）— 内容：
  - `estate-data.js`：TERRACES 单块 flat(0..155 @128.5)、TERRACE_STAIRS 空、terraceHeightAt 恒 128.5、主宅 52×28/墙高9.3/脊5.2/top145.7、琴房+4、游戏厅+4、工坊/洗车间+10.5、水塔 top139.0、OPENINGS 去 stair-1/2、WALL_BANDS 只留外圈 4 段；主宅后门锚点改到轴线（main-rear atLocal[26,28] / outsideSite[55,35]）
  - `estate.js`：拆掉院内挡土墙与两处台地大台阶；平台板 128.52、院铺 128.60、道路 128.72 三级错层治闪；`buildMainHouse` 全量重写（52×28，1F 4.1m、2F 3.7m、檐口 9.3、脊 14.5、烟囱 145.4，正面 4+6 窗、背面 4+6 窗+三扇暖玻璃门、两侧 3×2 窗、16m 门廊、12×4 后廊、12×3 阳台、三扇老虎窗）；附属建筑 base 全部 128.5；左右服务门/车行口门柱从 118/119.9 抬到 130.4/130.5（原数值已埋进新地面 10m）；下边界高填方墙加逐段色差 + 每 12m 扶壁；`BASE_Y` 124
  - `world.js`：院内地形从「台地标高 − 8m 降坡缓冲」简化为 `terraceHeightAt() − 0.5`（=128.0），worldToSite import 移除
  - `main.js` / `perf.js`：三个盘旋圈抬高看点（house r84/y174/ry140、court r64/y172/ry135、estate r125/y212/ry135），新增第四圈 `wide`（环·周边，圆心 site[55,77.5]、r175/y240/ry135）与对应 HUD 按钮
  - Ruling: 后门/后廊居中到 x=55（原 47）—— 代价：Phase 2 室内 `dining` 侧门锚点按新值布置
  - Ruling: Task 5 未提交的 `buildOutbuildings` 并入本次提交；Task 5 的 review 直接看本提交的 diff
  - 验证：`npm test` 34/34；截图 `/tmp/estate-qa/v2b-court|service|aerial|paving.png`、`v2-house/gate/overview.png`、`v2-ring0|1|2.png`、`v2-wide.png`（live 模式点 HUD 按钮，四个圈均生效，无 console error）
  - 构建号：入口链 bump 到 `20261130m`
- 用户反馈（2026-11-17，三张截图）：现落位不好，指定风车前那块平地（截图 #6/#7/#8，「这块空地」），要求不压原区域的植物和小房子
- Ruling: **庄园从 210°/485.5m 搬到 252°/1030m（风车前空地）**，平台标高 128.5 → **62m**（实测 59–65m，取中值，两侧填挖 3–5m）—— 代价：庄园不再与城堡 210° 门同轴，仪式步道改为纯城堡门前步道，进场道路留给 Task 7
- Ruling: **风车（252.1°/880m，实测地形 ≈58m）留在顶墙外 72m**，正在主门轴线上——按用户截图「风车在空地边上」保留为地标，不挪
- Ruling: **新增 `ESTATE_Y = 62` 作为唯一绝对标高源**：TERRACES / terraceHeightAt / BUILDINGS.top / WATER_TOWER.top / estate.js 门楼·院墙·路面·BASE_Y 全部由它推导，以后再挪场地只改一个数
- Ruling: `CEREMONIAL_PATH` 从 `SITE.angle` 解耦，固定回城堡 210° 门（r154–397）；否则搬到 252° 后城堡那段路会指向没有门的城墙
- v3 控制器直改（未派子代理；用户截图即需求裁决）：
  - `estate-data.js`：ESTATE_Y=62；SITE angle 252°、centerR 1030、topR 952.5、bottomR 1107.5；AXIS_X 162°、AXIS_Y 252°、ROT_Y −162°；ENTRY_STAIR 改为 59.5→62（上坡，8 级不变）；BUILDINGS.top 改 ESTATE_Y+相对高（主宅 79.2 / 琴房 72.1 / 游戏厅 69.1 / 工坊 68.0 / 洗车间 66.7）、水塔 72.5
  - `estate.js`：import ESTATE_Y；院墙顶 +3.7/+2.2/+1.5、门楼 +2.3/+4.7/+1.4/+1.9/+3.95/+2.5/+2.0/+2.3、路面 +0.22、院铺 +0.10、BASE_Y=ESTATE_Y−4.5；返回对象加 `groundY`
  - `main.js`：四个盘旋圈高度按平台相对值改（house y107.5/ry73.5、court 105.5/68.5、estate 145.5/68.5、wide 173.5/65.5）
  - `tools/estate-cam.js`：机位高度改用 `w.estate.groundY + 偏移`；gate 机位退到 y=−28（空地无遮挡）
  - `tools/estate.test.mjs`：全部期望值改 ESTATE_Y 相对；新增「252°/1030m/62m + 风车在顶墙外」断言
  - 构建号：bump 到 `20261130n`（index.html / main.js×2 / world.js×2 / estate.js / boot.js）
  - 验证：`npm test` 35/35；截图 `/tmp/estate-qa/move-overview|aerial|gate|court|house|paving.png`（庄园完整落在空地，城堡在山上，风车在顶墙外，院内无大树；门外近处只有风车叶片与树冠，无民居）
- 用户反馈（2026-11-17，截图 #9）：庄园侵占土路，要求「往左下角挪」
- Ruling: **落位再调一档：256° / centerR 1050（topR 972.5、bottomR 1127.5）**。`world.js §10.5` 田间断头路 CUTS[1]（r820/a4.4 → r1300/a4.15）与场地矩形最近点从 **0m → 38.7m**，风车仍在墙外约 95m —— 代价：离城堡再远 20m，构图不变
- 用户补充（2026-11-17）：坡度大时要垫地基，地基高出草地，草坪不能陷进院子
- Ruling: **平台标高 66 → 70m**（墙外一圈实测 59.6–68.2m），全周地基露出草地 1.8–10.4m；入口台阶 h0 改 `ESTATE_Y−2.2`（墙外自然地面 67.8）
- Ruling: **院墙沿草面加 2.2m 高、外凸 0.2m 的 stoneWarm 基脚**（露草约 1.2m），墙身保持 stoneDeep —— 代价：每段墙多一个 box，顶点数可忽略
- 同步：调试四圈 +8m（house 115.5/81.5、court 113.5/76.5、estate 153.5/76.5、wide 181.5/73.5）；estate-cam fallback 70
- 验证：`npm test` 35/35；截图 `/tmp/estate-qa/topmap2.png`（墙到土路约 60m）、`move3-overview|aerial|gate|foundation.png`
- 构建号：bump 到 `20261130q`
- 用户裁决（2026-11-17）：「不建第二个门」→ **Task 7 整体取消**
- Ruling: **城堡 210° 不建第二座城门**，`CEREMONIAL_PATH` + `estatePathAt` 从 `estate-data.js` 删除，`world.js` 9 处排除判断只保留 `estateAt`（import 同步）—— 代价：210° 径向植被回填，该侧恢复为整面实墙；日后要恢复需重建走廊
- 删除内容：`estate-data.js` 的 `CEREMONIAL_PATH`/`estatePathAt`；`world.js` 的 import 与 forestAt/farmAt/民居/树篱/灌木/石头/草垛/putTree/树篱行 9 处判断；`tools/estate.test.mjs` 的「仪式步道走廊」测试（35 → 34 项）
- RNG：树篱行守卫在原布局 205 个候选格实测 0 命中，删除后 `vrng` 序列不变；其余 8 处守卫都在随机抽取之后，只影响是否写入几何
- 验证：`npm test` **34/34**；截图 `/tmp/estate-qa/path210-after.png`（210° 方向植被正常回填，无空白带、树不进城堡）
- 构建号：bump 到 `20261130r`（index.html / main.js×2 / world.js×2 / estate.js / boot.js）
- 待决（已报告用户）：**城堡 45° 主门没有可见门洞** —— 城墙门楼是 34×40×22 实心盒子（r≈139–161），`archGeo(14,22,1.4)` 深色拱面板摆在 r≈149.25，整个埋在实心体内。属基础世界既有问题，不在本计划范围，未改动
- 用户反馈（2026-11-17）：「门都没门洞」→ **城堡 45° 主门挖真门洞**
- 实现：新增 `archHolePath` / `gateHouseGeo` / `archFrameGeo` 三个几何助手；门楼从 `box(34,40,22)` 换 成带 14×24 拱形穿透洞的 `ExtrudeGeometry`，外立面加 18 宽石材拱边，洞内 4m 处一块木门扇 + 两道铁箍，门口补门槛石
- 关键坑①：城墙石层循环（§7 的 96 跨）原本不避让城门，墙芯会正好堵在拱洞里；新增 `CASTLE_GATE_A` / `nearGate()`，跳过 ±0.13rad 的三跨
- 关键坑②：`finish(..., 1.005, outlineMat)` 的描边壳按 mesh 局部原点放大，这批几何在世界坐标里、离原点 150m，1.005 就是 0.75m 位移，放大后的壳把拱洞整片糊成墨蓝；把几何压到门楼中心、再抬回 `mesh.position`（`estate.js` 同款手法）后解决
- 验证：`npm test` 34/34；截图 `/tmp/estate-qa/gate-hole-close.png`（拱洞通透、木门带铁箍）、`gate-hole-wide.png`（3/4 全景）
- 庄园正门复查：`/tmp/estate-qa/estate-gate-close.png`、`estate-gate-wide.png`——6.4m 门洞是真的通的，拱券 + 石墩 + 半开木门都在，无需改动
- 构建号：bump 到 `20261130t`
- 分支合并后补做（在主工作区，不在本 worktree）：Task 6 院子内容（build `v`）、Task 9 `castleTopAt` 合并与步行碰撞（build `w`）、Task 10 打磨与验收（build `x`）
- Task 10: 处理 `fix1 minor (deferred→Task 10 打磨)` 的墙面接缝 —— 根因是描边壳按**每个盒子**放大 1.0015 倍（`finish()` 里 `o.scale.setScalar(lineScale)`，绕批次原点），相邻两段墙的壳各越界 1.2cm，交界面上就是一列竖向墨线
- Ruling: 墙身与压顶**按段合并**成一条 box（顶面等高才合并，`topFn` 若随位置变化自动退回逐段），基脚与扶壁仍逐段 —— 代价：合并后整面墙只有一个 `jit` 色差，节奏感改由扶壁/基脚承担；`erng` 抽取次数变化，后续构件颜色微差整体换了种子位（纯视觉抖动，无功能影响）
- 验证：`npm test` 34/34；8905 端口起改动前副本同机位对比，`tools/estate-cam.js` 新增 `wall` / `wallGraze` / `wallClose` 三个贴墙机位，`wallClose` 放大 2 倍后旧版墙面有一列竖向短墨线、新版干净；庄园仍 **2 个 mesh**，三角 31,528 → 28,696
- 验收：截图矩阵 `overview/gate/court/service/aerial × golden` + `overview/court × afternoon` → `/tmp/estate-qa/final-*.png`；两次 `?t=4` overview SHA-1 相同（`c212e7ff…`）；固定机位整场读数 overview 326 calls / 5.45M 三角、court 439 / 5.54M、wallClose 202 / 3.18M；console 异常 0（唯一 404 是 `favicon.ico`）
- 构建号：bump 到 `20261130x`（index.html / main.js / world.js / estate.js）
- 主工作区续做（计划外，用户新需求）：外墙外围填方裙边（build `y`）—— `estateSkirtAt` 径向权重（墙外 26m 平带到 `ESTATE_Y−1.2`，再 60m 平滑回落，只填不挖），入口台阶改 5m/4 级；平带宽度由极坐标网格 9.4m 格元定，窄了采不到样；`npm test` 35/35
- 调试角标：选环按钮改序为「自动 / 大圈 / 城堡圈 / 湖圈」并与「自动」互斥高亮；盘旋入口只留庭院圈；`RING_SPECS` 索引不动
- 降落点选择（build `z`）：新增 `buildEstateLandRoute()`（环绕庄园中心 r=190 / 安全高度 +200 / 沿院中轴俯冲 / 落点 site (55,56) 面朝主宅），落地复用「就地落脚」的 `groundFree` 地面逻辑；点「降落」弹两行选择面板，L 键仍直接落城堡
- 验证：`npm test` 35/35；CDP 全流程（面板开合、城堡降落回归、庭院降落 + 行走 + 起飞）零异常
- 降落相机归属 + 调试面板整理（build `za`）：`endDebugOrbit()` 抽出，`setFollow(on)` 与 `enterFree()` 入口统一先退盘旋（原先降落时相机仍被整屏盘旋接管，实测 `dCamBird` 1355m）；`perf.js` 删除被同名函数遮蔽的旧 `setOrbitHandler`/`setOrbitActive`（引用未定义 `dbgEl`），两组按钮之间加「盘旋」分隔标签
- 验证：`npm test` 35/35；CDP 复跑 `dCamBird` 1355 → 44m
- 上鸟 / 下鸟（build `zb`）：F 键 + 右下角「下鸟 / 上鸟」按钮（仅 `ground` 相位显示）。复用落地走路积分，把每帧结果从 `bird` 换投到 `walker`；相机引入 `_camFocus`（空中恒等 `bird.position`），地面按人手尺度缩挂距 ×0.36 并加半径 5.5m 的鸟体圆柱避让；`setRiderPose(stand)` 手臂 −1.02 → −2.75（本地 +Y 是手的朝向）、腿 0.40 → 0.07；围巾挂在鸟局部坐标里，下鸟只能隐藏
- 关键坑：鸟的 `position`/`quaternion` 每帧被飞行块写回航线点，下鸟后不钉住就瞬移 776m —— 用 `birdPark`/`birdParkQ` 每帧钉回；`remount` 后 `groundWalkInit` 必须置 `true`，否则下一次按键按「第一次走路」重取起点
- 验收：`npm test` 35/35；CDP 全流程（落地 → 下鸟走 12m → 走回 → 上鸟 → 走远点起飞被拒 → 走回点起飞进 `ascend`、`mounted` 自动恢复）零 JS 异常
- 上下鸟过场 + 人形尺度（build `zd`）：`MOUNT_DUR 1.05s` 的 `mountPath` 弧线 + `updateMountTween`，不再瞬移；`WALK_SCALE 0.45`（人形 1.74m）修「落地人是巨人」；站姿改髋关节组驱动，走路上肢反相摆臂（`groundStride` 相位｜`standDir` slerp 让马尾顺行走方向）
- 房间可进入（build `zf`）：建筑由整块实心盒改成四片 `WALL_T=0.6` 墙 + 门洞 + 过梁（`wallShell`），五栋门扇全部改成垂直墙面的敞开状态；`estateBlocked` 分带（室内/门洞可走、墙带阻挡）；`estateFloorAt` 给室内地坪，走路高度改走 `walkGroundAt`（否则 `groundAt` 在建筑轮廓内返回屋顶）
- 相机：室内用线段出界参数把机位收到室内矩形（离墙 0.3m）与吊顶 −0.35m 以下，`roomW` λ=7 渐入渐出；室外把落进建筑轮廓的机位二分拉回轮廓边
- 室内铺装（计划外，用户示意不着急）：木地板／暖色吊顶／顶梁／主厅柱列与地毯 + 一盏跟随的暖色 `PointLight`，室内不再是冷灰雾
- 验收：`npm test` 36/36；CDP 闭环走路穿后门进屋（`room='main'`、机位 camD 3.8→8.7）、室内截图 `/tmp/ghibli-room2-*.png`、走出门回院子，零 JS 异常
- 用户反馈（2026-11-17，四项）：①人体姿势不对、走路没有摆臂 ②楼层不够高、进屋压抑 ③进屋后走不动、两个门都出不去 ④点上鸟应先自动走到鸟旁再上鸟
- 主宅加高（build `20261133a`）：1F 净高 4.1 → 6.1m（墙 `+0.8..+6.9`、层间带 `+7.05`、2F 墙 `+9.05`、檐口 `+11.1`、脊 `+16.5`、檐帽 `+18.75`），门廊柱/2F 窗台/阳台/老虎窗/烟囱同步；`estate-data.js` 主宅 `wallH 11.3`、`top = ESTATE_Y+19.2`，`estate.test.mjs` 期望值同步；其余四栋出屋未加高（若仍显矮再议）
- 进屋/出屋（build `20261133a`）：根因是相机 `okAt` 用 `groundAt`（建筑轮廓内返回**屋顶**），地面上人却在室内地坪，三态高度判据互相打架；改成 `personNow`/`okAt` 一律走 `walkGroundAt`，室内再按 `roomAt` 夹 `floor+1.0..ceil-0.35`。CDP 轨迹复测：w9.0 进屋 y=70.89、w15–16.8 沿内墙东滑、w18.0 从前门出屋 y=70.03，fwd 全程稳定
- 自动上鸟（build `20261133a`）：点了「上鸟」但站得远时写入 `autoMountTarget`，地面走路积分接管方向朝鸟走，进 `MOUNT_REACH×0.85` 自动 `remount()`；玩家推方向键 >0.35s 交还控制权并 toast「已取消上鸟」
- 关键坑：`remount()` 里判距读的是 `bird.position`——但 ground 相里飞行积分每帧**先**把 `bird.position` 写到巡航航线点（1.7km 外），走路代码之后才钉回 `birdPark`，于是目标被改写，人扭头往世界尽头走（探针实测 9.72 → 1771.78m）。改用 `birdPark`（下鸟时钉住的站位）作 `home` 后，21.8m → t=3.0 触发 → t=4.0 `mounted`
- 摆臂（build `20261133a`）：三层原因叠加——`armX=-2.78` 叠 ±0.92 时一端到 −1.86rad（≈106°）水平前伸透视压扁；站姿只改旋转不改挂点（手仍挂在 z=−0.74 胸前）；躯干底半径 0.84，手臂挂 x=0.52 时整根（半径 0.17）埋在毛衣里。修法：轴心 `armX -3.05 ± 0.42`、挂点 `ARM_RIDE{x:0.58,z:-0.74} ↔ ARM_STAND{x:0.76,z:-0.10}` lerp、走路叠躯干侧倾 `rotation.z = sw*0.04`
- 验收：`npm test` 36/36；CDP 连拍裁剪放大确认双臂可见、反相摆动、躯干侧倾；全流程 `w` 轨迹进屋→沿墙滑→出前门；`/tmp` 下 597 个调试目录移入 `~/.Trash/ghibli-tmp-2026-11-17T2143`，574 个单文件删除，旧对照服务（8896/8898/8899/8903/8904）已停
- 降落面板「选庭院→取消→再按默认城堡」（build `20261134a`）：复现成功，根因是**取消降落后的爬升段**（`restPhase='ascend'`、`ascendOrigin='descend'`）按钮文字仍是「降落」，但按钮点击走 `restPhase !== 'air'` 分支 → `toggleRest → reverseRest → beginLanding('降落')` 不传 target，默认 `'castle'`，面板没机会出现；玩家在这个 4–18 秒窗口里再按一次，就一路落回城堡
- 修法：新增 `asksWhere()`（`air`，或「取消降落」的爬升段）——按钮点击与面板选项都改走它；真鼠标事件 CDP 复测两条路径都是 `onEstate: true / y=71.6`。L 键与画布点击仍是「直接落城堡」的快捷键（原设计），不弹面板
- 验收：`npm test` 36/36；CDP 全流程（巡航选庭院→落地庄园→起飞→再选庭院→爬升中按降落重弹面板→再选庭院→落庄园）零异常
- 走路姿态（build `20261134b`，用户「脖子太靠前、手没有自然前后挥动」）：①收颈——头组整体后移 0.20m，躯干骑姿 0.20rad → 站姿 0.05rad 按 `k` 有号插值；②摆臂幅度 0.42 → 0.72rad；③手臂胶囊**以肩为轴**重做（原几何以自身中点为轴，站姿转到 ~175° 时另一半从肩后翘到脑后，近景是一根插在后脑的黑棍）；④站姿外张改乘 `-sgn`（Rz 正角把 +Y 倒向 −X，同号是两手都向内，站姿会并进裙子），`setRiderPose` 里有号插值防过场跳变
- 验收：`npm test` 36/36；冻结 update 后按相位定帧截图 `/tmp/ghibli-rig-side-a0..a3.png`、`front-a1/a3.png`、`back-a0.png`——棍子消失、两手垂在体侧（hand x≈1.02 > 裙半径 0.90）、前后摆臂反相
- 自动上鸟自然路线（build `20261134b`）：新增 `buildWalkPath(sx,sz,tx,tz)`——以庄园道路端点/中点、门外点为节点（每点 8 邻向 2m 采样 `walkBlocked`），Dijkstra 求视线可连边；点「上鸟」时若不在鸟旁，沿 waypoint 走（<1.4m 切下一个），比原来直线走撞墙/切楼的路径自然
- 验收：CDP 真实事件——庭院降落 → 下鸟 → 走 24.8m 进屋 → 按 F → 沿 waypoint 绕行回鸟 → `MOUNTED`；`/tmp/ghibli-automount-{landed,far,after}.png`
- 放开近山边界（build `20261134d`，用户「山的这头也应该可以飞过去」）：根因是 `TUNING.radius` 默认 2900 挡在近山脚（近山环 3000–3700）之前，不是净空问题
- 地形外圈：地形盘原来到 `ISLE=3800` 直接断成水面，边界一放开「翻过山脊往下看」就是草地被一刀切——`world.js` 在近山环外补 40 圈等距环到 5000（内圈幂次分布一个顶点不动），填平近山与远山之间的谷底
- 参数：`radius` 默认 2900 → **4000**、滑杆上限 3800 → 4600；`freeMaxR`（自由机位最远）3400 → **4500**、上限 3800 → 4800，跟飞行边界同量级，飞过山脊后自由视野也跟得出去
- 验收（真实按键，W+Shift 巡航 + 每 3s 点按 D 0.9s，日志 `/tmp/ghibli-cross2.log`）：r 从 1200 涨到 **4025**，途中近山读数 140→351→113m、鸟 y 335→375（被净空托过山脊，未穿模），r=4000 处才出现「到头了 · 前面是群山」并开始边界转向；截图 `/tmp/ghibli-cross2-final.png`
- 外圈地形目检：`/tmp/ghibli-outer-e-from-outside.png`（草地铺到近山脚，断口消失）、`b-pass.png`、`c-trench.png`、`d-aerial.png` 均无空洞/断崖；`ghibli-outer` 探针唯一 404 是 `favicon.ico`（页面只声明了 apple-touch-icon），无害
- 参数快检：`radius 4000 / ridgeClear 45 / freeMaxR 4500 / freeMaxY 2600 / main.js?v=20261134d`
- 航线俯视图与手改口径（build `20261134e`，用户「用带场景内容的俯视图画给我看，想手动定制」）：新增 `tools/rings-map.js`（`shot.mjs --evalFile` 注入）——透视相机直接改写成正交（**逆投影阵同步写**，否则管线按逆阵还原视深，景深会发疯）、`fog.near=1e9` 去雾、隐藏 `material.fog===false`（远景云带/光柱/日月）与 `userData.rim`（云），DOM 覆盖层画四圈航线 + 每圈 4 个方向箭头 + 控制点白点编号 + 1km 网格 + 比例尺 + 指北 + 地标；机位 y=2900 压在天空球半径 3000 以内；交付图 `docs/diagrams/flight-rings-overview.png`
- QA 把手：`controller.rings` / `controller.ringSpecs`（前者是等弧长采样 pos/tan，后者是原始控制点 `pts`），后续按「X 圈第 N 点改到 (x,z)」直接改 `RING_SPECS`
- 已知差异：同一套标注逻辑走 `tools/shot.mjs`（`?shot&t=4`）出图会多出半透明白色扇状团块，`?nosplash` 直连探针版干净（`hidden: 61`，剩余高处 mesh 仅城堡塔 6 个）→ 团块不是漏网的云 mesh；交付图用直连探针版
- 边界「自动往左拐」根因（真实按键复测，build `20261134f` 前，日志 `/tmp/ghibli-edge-before.log`）：r≤3960 时 `driveYaw` 恒定；一过 4000 每 0.22s `driveYaw` 变 −0.064，世界航向 ~1 rad/s 扫过 90°。旧代码「越界即每帧灌 ±0.55rad/s」按 `out1<out0` 选边，头朝山笔直飞时左右对称 → 永远倒向同一侧；松手回正（~0.13 rad/s）不是主因。旧越界实测峰值 r=4194
- 三段式软边界（build `20261134j`）：①软区 `edgeSoft`（默认 450m）内 `_offV` 逐米削到只剩 `edgeDrag`（0.85）余量 + toast「前面是群山 · 开始减速」；②r>radius 连续回推（`back=min(over,(6+over)dt)`）不抢转向键；③无转向键时 1.2s 渐入 `edgeTurn`（0.3rad/s）沿边带开，按下 A/D 立刻交还。滑杆三件套在「范围」组
- 复测（`/tmp/ghibli-edge.log`，W+Shift 直冲群山）：软区 r 速率 322→281→241→162→107→97 m/s 逐米下降；越界峰值 **4109**（旧 4194）；过界后 4s 内 `yaw` 以 **0.29 rad/s** 被带开、`out` 0.38→−0.2 沿边滑飞；两级 toast 各弹一次；`npm test` 36/36、零 JS 异常
- 关键坑（作用域）：`kYaw` 原本是驾驶分支里的 `const`，边界块在分支外 → 读它直接 `ReferenceError`。症状极具迷惑性：越界帧 update 在边界块处中断，推回只做一半、toast 不弹、导流不生效，机头被「松手回正」缓慢拉到 aim 上限 −0.300，r 一路飘到 5682。修法：`let kYaw` 提到 `update()` 函数级，原处改赋值
- 关键坑（拖速不生效）：`_offV` 只含「偏离航线」的速度，航线时钟那 140m/s 不经过它，单靠乘法实测软区曲线几乎不变（最多 15%）。补一项沿外指方向的逆风：`vTanOut = max(0, t̂·n)·vDrv`，从 `_offV` 里按 `kEdge·edgeDrag` 反推；只顶外飞分量，沿边飞/掉头不受影响
- 世界总览俯视图（build `20261134j`）：`tools/rings-map.js` 视野半高 2700 → **5800**（含近山 3.0–3.7 / 远山 4.2–5.6km 环带），2400×2400；新增 1km 网格外的「飞行边界 r=4.0km」红虚线、群山环带、海色底（借 `fog.color` 构造器取 `THREE.Color`，世界几何只铺到 r≈5km，外面是空海不是渲染黑）；交付图换成 `docs/diagrams/flight-rings-overview.png`（2400×2400）
- 关键坑（正交投影被覆盖）：主循环每帧按相机高度算 `farWant = max(4200, camY*2+1200)`，y=2900 → 7000 ≠ 默认 far 4200 → 触发 `camera.updateProjectionMatrix()`，把写好的正交阵重建回透视。表现为「图看着正常但只有 ~2.7km 视野、群山全在画外」。静态俯视图里写完后把 `camera.updateProjectionMatrix` 直接置空
- 之前记的「shot.mjs 出图有白色扇状团块」本轮没再出现（同一脚本 `?nosplash` + 关 DOF 出图干净），交付图改由 `shot.mjs` 产出，直连探针脚本只作对照
- 五条巡航环（build `20261134m`，用户「湖圈、庭院圈变成图中红圈，加个超大圈，自动在圈里随机游走」）：用 PIL + `scipy.ndimage.label` 按 `r>140 & g<95 & b<95` 抠出示意图上的三个红圈，按角度 36 桶取中位半径 + 循环平滑，抽 12 个控制点成 CatmullRom 环；`RING_SPECS` 索引固定 castle=0 / lake=1 / outer=2 / estate=3 / huge=4 —— 0/1/2 不能动（`capture-routes.js` 的精选路线写死 ring 0/1/2，`tools/capture-routes.test.mjs` 断言 ring ∈ [0,2]）
- 口径：城堡圈与大圈**原样不动**，湖圈 7.3km、庭院圈 3.5km 按红圈重塑，新增超大圈 16.0km；自动模式在五条环之间**随机**游走（`pickRingByRadius` 按最近点距离 `exp(-(d-dmin)/260)` 加权，`pickOtherRing` 在其余四条里均匀随机），换圈仍是最近相位对齐 + 两环间距/40 秒
- 关键坑（绕向）：`startRingMorph` 的相位对齐假定两环最近点切线同向，抠出来的红圈有两段与原环反向 → 换圈时对飞/顿住；三条新环的点表统一反成与城堡圈一致（有向面积为负）
- 参数：`ROUTE_MORPH_MAX` 30 → **45** 秒（最远一对 huge→lake 3.1km，30s 封顶等于 100m/s 横漂；45s 峰值约 105m/s）；HUD 按钮顺序 `[4, 2, 0, 1, 3]`（自动 / 超大圈 / 大圈 / 城堡圈 / 湖圈 / 庭院圈）
- 关键坑（按钮重名）：`perf.js` 的调试盘旋按钮原来也叫「庭院圈」，与新航线按钮撞名（用户读成同一个）→ 改名「环绕宅院」并级联升版 `perf.js → boot.js → main.js → index.html`
- 关键坑（地图标签叠成一摞）：五环的「离城堡最远点」都在西南，湖圈/大圈标签重叠 → 改按 `LABEL_DIR` 方向锚点取采样点外引标注
- 五环静态体检（探针 `/tmp/ghibli-rings-check.mjs`）：绕向全负、无建筑切割（`castleTopAt` 全 −1e9）、最小地形净空 68m（庭院圈）、最大半径 2755m < 边界 4000m，零异常；换圈实测 castle→lake 37.1s / lake→estate 47.1s / estate→huge 46.1s 全部落地，1s 采样最大位移 254m/s（≈超大圈巡航速度），零 JS 异常
- 验收：`npm test` 36/36；移动端 390px 按钮无右溢出；总览图 `/tmp/flight-rings-v3.png` → `docs/diagrams/flight-rings-overview.png`（五环 + 7 项图例 + 标签分离）
- 湖圈两条精选路线重定（build `20261134n`）：湖圈从 3.6km 变成 7.3km 后，`lake-low`（u 0.52 / yaw 0.872）只剩湖岸与村庄、城堡出框，`lake-golden`（u 0.19 / yaw 2.247）只剩黄昏田野 —— 两条都按新环重定 u / yaw
- 定机位的方法：`shot.mjs` 总会用 `--t` 覆盖 URL 的 `t`，先踩了这个坑；改用 `?shot&route=…&u=…&vy=<度>&vp=<度>` 扫机位（`main.js` 在 `viewFor` 之后叠加 `vy`/`vp`，不用改文件），再用探针 `/tmp/ghibli-cam.mjs` 读 `camera` 世界朝向 + 城堡方位角解出 `vy`，比目测省一半轮次
- `lake-low`：u 0.52 → **0.85**（湖西侧开阔水面），yaw 0.872 → **1.884**（左转 58° 把主堡拉回左上地平线、河道斜穿右半），竖屏 yaw 1.301 → 2.313；hero 5.4s 正飞在湖心上方，水面占画面下半
- `lake-golden`：u 0.19 → **0.90**，yaw 2.247 → **1.671**（西岸北飞、回头 33°），竖屏 yaw 2.533 → 1.957；英雄帧主堡落左三分之一、秋林压中景、湖光从前景铺到右侧河口
- 验收：四条终稿图 `/tmp/final-ll2.png`（横）/`/tmp/final-ll2-p.png`（竖）/`/tmp/final-lg.png`/`/tmp/final-lg-p.png`；`node --check`、`npm test` 36/36
- 选环快档 + 焦点框（build `20261134p`，用户「点完有蓝框 / 选圈太慢不知道生效没有」）：①`perf.js` 的调试按钮补 `outline:none` + `-webkit-tap-highlight-color:transparent`，另注入一条 `#perf-hud button:focus-visible` 描边给键盘焦点；②`startRingMorph(to, fast)` 新增快档，横向速度按 130m/s（`sum/8/130`，夹 3.5~12s），随机游走仍走慢档 14~45s
- 反馈：点按钮立刻 toast「飞往 X · 约 Ns」，过渡中再点另一条入队并提示「这一段换完就转」，落地 toast「已接入 X」，点当前所在环提示「已在 X 上」
- 实测（CDP 真实鼠标点击角标按钮）：城堡圈出发 → 湖圈 11s / 大圈 10s / 庭院圈 12s / 超大圈 12s；换圈中途 `dCamBird` 稳定 43~44m（相机没被甩开）；`document.activeElement` 的 `outline-style` 为 `none`；零 JS 异常
- 换圈「横向飞」修正（build `20261134q`，用户「城堡圈切到大圈出现横向飞正常吗」）：先量清楚再改——逐帧探针 `/tmp/ghibli-bank.mjs` 读机身世界矩阵，`wingVsVel` 全程 89~92°、`backVsVel` 179~180°，**机头始终对着真实位移方向**，倒飞/横着平移的老毛病没复发；真正的异常是**坡度**：整段换圈 `roll` 恒在 −22.9°（`bankPath` 饱和值）不动，而真实航向先右摆 −35°→−84° 再回摆 50° —— 坡向和真实转向对不上，读起来就是平翼侧滑
- 根因：`bankPath = clamp(turn*34)` 只取 `_t0`/`_t1`（环切线），换圈时位移有一半是 `ẇ·(pB−pA)` 的横向漂移，切线里没有这一项
- 修法：换圈中另算真实航向变化率（`_noseYaw`，从 `_fwd` 的 `atan2(x,z)` 取，0.25s 低通削 ±10°/帧的抖动）→ `bankNose = clamp(_noseYaw*1.6, ±0.60)`；两者按**侧滑角**（机头与切线的水平夹角，4°起 18°满）加权，沿轨飞时切线坡完全成立、换圈时自动让位，不依赖 `routeMorphT`，起止处无跳变
- 又一处坑：目标坡会在换圈起步 1s 内从 +23° 翻到 −34°，直接跟就是「身子甩一下」→ 航线坡度这一路加 1.6rad/s（92°/s）滚转角速度限幅（0.64s 滚完 59°），手动 steer / 点翼的 `bankNow` 不受限保持即时响应
- 实测：起步 0.5s 内平滑滚 46°（正卡在限速上），中段路径拉直时自动回平（±3°），末段回接大圈 −23° 巡航坡；换圈 338 帧平均 |坡度| 22.4° → 15.2°、最大 34.3°；截图 `/tmp/bank-1.15s.png`（34° 压坡）/`/tmp/bank-2.4s.png`（拉直回平）/`/tmp/bank-5s.png`（回接巡航坡）目检自然；`npm test` 36/36，零 JS 异常
- 换圈相位判据重做（build `20261134ab`，用户「换圈应该尽量沿前方汇合，而不是随机需要横向走位」）：判据从「最近点」改成「整圈扫相位 × 精确速度模型，取夹角最小」的两候选（最近点兜底，只有严格更优才替换）
- 关键 bug（相对相位差算错）：`routePointAt` 里源环取 `u+routePhaseOff`、目标环取 `u+morphToOff`，两环的**相对**相位差是 `d − routePhaseOff`。判据和最近点搜索都按 `d` 算，评估的是一条不会发生的航线——起始页 `routePhaseOff=0` 恰好对得上，换过几次圈后它逐段累积（实测到 0.9 圈），判据彻底失明，落地后出现 15m/s 倒飞、切线侧滑 180°。修法：判据内加 `bOff = -routePhaseOff`。反解验证（`/tmp/fit-phase.mjs` 用逐帧位置反解首末相位）：五段链残差 ≤4m
- 关键坑（归一化基准失明）：`vRef = min(speedA, speedB)` 当统一速度基准，从慢环切到快环（庭院 50m/s → 城堡 112m/s）时终点速度本身就等于 2.2×vRef，整段被判超速，所有候选被同一项顶平。改成逐点 `vExp = (1−w)·speedA + w·speedB`，速度项只惩罚「相对自己该有的速度」的偏离
- 判据构成（17 抽头）：夹角 + 掉速罚（`180·max(0, 0.6−spd/vExp)`）+ 冲速罚（`150·max(0, spd/vExp−1.8)`，不加时峰值到 5 倍像弹射）+ 甩头罚（`2·max(0, rate−30)`，度/秒）
- 时长律是「横不横」的总杠杆：漂移速度 ≈ 1.5×间距/时长，而时长 ∝ 间距，除数直接决定漂移速度。快档 `gap/130` 把漂移钉在 ~195m/s（1.6×巡航，航向被顶出 58°）→ 改 `gap/95`、上限 12→**18**s；离线扫描（`/tmp/ghibli-sweep2.mjs`）参考代价 1.11→0.81、横移 p90 193→148、速度比上限 3.38→2.56、甩头上限 108→60。再降到 80 收益递减且明显变拖
- 实测五段链（`/tmp/ghibli-crab.mjs`）：castle→outer 17.5s / outer→lake 17.1s / lake→huge 17.5s / huge→estate 17.5s / estate→castle 17.5s，机头侧滑 1.2~1.6°、机头偏航 20~44°/s、地速 38~311m/s；慢档 castle→lake 40.2s、地速 99~165 全程稳定
- 关键坑（探针伪尖峰）：2 帧差分（33ms）偶发单帧 469m/s，同一帧 4 帧差分只有 238，与解析模型（密采样 4000 点）峰值 238 **完全一致** → 峰值口径统一改 4 帧差分
- 关键坑（探针默认值）：`process.argv[3] || '2,1'` 把空串当缺省，所谓「自动游走」测试其实一直在跑手动快档；改 `??` + `'-'` 哨兵后才跑到真正的慢档
- 验收：`npm test` 36/36、零 JS 异常；临时文件 `main.old.js` / `index-old.html` / `outer`（早期重定向垃圾）已清
- 快档过渡提速 ×2（build `20261134ac`，用户「从 debug 窗口切到某个圈应该在路上自动 ×2 让切换更快」）：自动游走（慢档）不动，只给点环那条路加 `MORPH_FAST_SPEED_K = 2`
- 做法是「几何不变、只压缩墙钟」：`durFor()` 同除 `speedK`、判据里 `speedA/speedB` 与 `du` 同乘 `speedK`，所以挑出来的相位、弧长、漂移量、侧滑角全部逐位不变；运行期由 `routeMorphSpeedK` 乘进 `flightT` 增量与 `vDrv`，过渡一结束（`routeMorphT >= 1`）立刻复位为 1
- 关键纪律：`routeClockK`（判据用的基础倍率，`dtw/dt`）**不能**含这一项，否则判据里 `speedK` 被算两次
- 实测（`/tmp/ghibli-crab.mjs`）：castle→outer 8.7s / outer→lake 8.6s / lake→huge 8.8s（改前 17.5s / 17.1s / 17.5s），机头侧滑 1.3~1.8°、机头偏航 30~49°/s 与改前一致（几何没变）；地速峰值 522 / 705 / 606m/s（×2 后的真实值，仍在机头护栏 900m/s 内）
- 慢档回归：`AUTO=1` 自动游走 castle→lake 30.9s、地速 111~152m/s，与改前同档（未被 ×2 波及）
- 验收：`node --check` 通过、`npm test` 36/36、零 JS 异常；本机与局域网 `index.html` 均 200
- 通用净空前瞻（build `20261134ae`，用户「默认开始点庭院圈直接穿模穿过城堡，穿模都不允许，通用修改」）：伤前净空只有「脚下一列」，抬升斜坡 λ2.6（95% 要 ~1.2s）跟不上快档 600m/s 的地速——实测 castle→estate 过渡进入城堡轮廓 26 帧、**最低净空 −34m**（从主堡正中间穿过），`terrLift` 只到 ~12
- 修法（通用，非城堡特判）：净空需求抽成 `needAt(x,z)`（山体 / 地形 / 建筑三层同口径），按**本帧实际航向** `_dirV` × `speedMps` 前瞻 0.3/0.6/0.9/1.2s 共 4 点取最大；再加硬兜底——真低于净空就直接托住（宁可这一帧被气流顶一下，也不许穿过去）
- 关键坑（作用域）：`vDrv` 是驾驶段 `if (dt > 0)` 块里的局部量，净空段在外层函数体——直接引用会 `ReferenceError: vDrv is not defined`，每帧 600+ 异常而画面看着还在飞（异常只中断后续逻辑）。改用外层的 `speedMps`（本帧已写完）
- 实测：castle→estate 最低净空 **+35.6m**（原 −34.2），零 JS 异常；estate→castle / huge→estate / estate→huge / lake→estate 四条都 0 帧进入城堡轮廓；`npm test` 36/36
- 飞天（build `20261134b0`/`b1`，用户「盘旋加个飞天，极速拉升到最高空俯视全地图（地图中央），取消后回到原位」）：`SKY = { cx:0, cz:100, y:2800, upSec:2.6, fov:92, camUp:80 }`，按 `skyRide = { phase:'up'|'hold'|'down', t, from }` 三段状态机接管鸟的位置——升 2.6s（smoothstep）、悬停冻结 `flightT`、收天原路滑回 `from`（起飞前一帧的位置逐位相同）
- 高度为什么是 2800：天空球半径 3000，相机必须留在球内否则整屏空色；相机在 2880 + fov 92 → 俯视半径 ≈ tan46°×2880 ≈ 3.0km，正好装下五环（最外 `huge` r≈2650）与环绕群山
- 关键坑（正下看必须写 rotation 不能用 lookAt）：视线与默认 up 平行会退化。改 `camera.rotation.set(-Math.PI/2, 0, 0, 'YXZ')`，屏幕上方 = −Z（北），与 `tools/rings-map.js` 总览俯视图同口径
- 关键坑（鸟挡城堡）：第一版相机在鸟正上方 80m，鸟占画面中心正好压住主堡。改 hold 段 `bird.visible = false` + 相机钉在地图中心上空；up/down 两段按 `k` 在「中心上空」与「鸟上方」间插值，`endSkyRide` 先记 `downFrom` 避免收天首帧瞬移
- 光柱收尾：光柱是**远景**现象，从正上方俯视变成满屏斜白条把地图切成几块 → hold 段整组 `shaftMeshes` 隐藏，离开 hold（down/结束/切取景）立刻恢复（`shaftsHidden` 单布尔防每帧遍历）
- 配套让位：`flightT` 冻结、`speedMps = 0`、偏航/抬升输入全部短路（`!skyRide`）、fov 用 `skyZoom` 指数混合到 92（离场平滑回落）、景深 `setFocus(camera.position.y)` + 光圈 ×0.12
- UI：`ORBIT_BTNS` 加 `['sky','飞天']`，与「环绕宅院」同一单选组；再点一次 = 收天并取消高亮；收天途中再点 = 反向回升
- 实测（`/tmp/ghibli-sky.mjs`）：y 341→2800（2.6s）、相机 2880、fov 92、hold 稳定、aria-pressed true→false、收天 y 回 341、零 JS 异常；截图 `/tmp/sky-hold.png` 确认群山/河流/湖/农田/中央城堡全在框内且无光柱
- 验收：`node --check`、`npm test` 36/36
- 飞天二轮（build `20261134b5`，用户「最高处看不到人和大鸟 / 恢复降落太快，镜头要尽量跟上」）：三个改动，全部走同一条「相机与鸟解耦」的思路
- 鸟常显 + 机位侧移：hold 不再 `bird.visible=false`。正下看时屏幕上方 = −Z（北），机位相对鸟往北 46m，鸟就落在画心下方约 19%（≈140px）——地图正中的城堡露出来、人和鸟全程在画面里；机位高度 150→110m（鸟从 7% 画高放大到 10%，约 60px）。侧移用 `skyOffK` 在 up 结束后的 1s 内渐入，上升段仍是鸟在画心
- 降落分档：`SKY.downSec = 7`（原与 up 共用 2.6s，等于 946m/s 直坠）。up 保持「极速」2.6s，down 7s（≈350m/s）
- **相机全程同距跟随**：三阶段统一「鸟正上方 camUp」，hold 时鸟钉在中心所以等价于钉中心。原来 up 跟鸟、hold 钉中心、down 用 `1−t` 而鸟用 smoothstep，半路相机落后鸟 160m——鸟会被甩出画心
- 收天交接（`skyOut`）：down 走完把位置交还航线那一帧，巡航机位在鸟背后 40m、俯视机位在鸟上方 110m，直接切换是一帧砸下来。现在用 2.2/s 指数混合相机位置 + 视线落点（俯视时约等于正下 900m），fov 用同一条慢斜坡从 92 回 50
- 光柱改为飞天全段（含 down）收起，回落瞬间恢复
- 实测（`/tmp/ghibli-sky2.mjs`）：up 2.57s / down 6.98s；三段 camDist 恒定 110（hold/down 119.2 含侧移）、鸟全程 visible；交接段 dist 115.2→43.1 平滑、帧间最大跳变 4.2m、fov 92→50.1；零 JS 异常；`npm test` 36/36
- 截图：`/tmp/sky2-hold-a.png`（悬停：鸟在画心下方、城堡在正中）、`/tmp/sky2-down.png`（下降途中）、`/tmp/sky2-rest.png`（收天完成回巡航视角）
- 飞天三轮（build `20261134b9`，用户「飞天要有仰头冲天、恢复要有低头俯冲；飞天后人与鸟离镜头过远」）：
- 姿态：`pitch = ±tiltMax·sin(πe)`（up 46° 仰角 / down 36° 低头）——中段最大、两端归零，起手不突然抬头、顶点与触地前已回平，和 hold 平飞、交还航线后的巡航姿态都连续。收天时机头从「朝地图中心」平滑转到「朝落点」（`downYaw`，`w=1−t` 的 smoothstep），否则是倒着落下去
- 相机分两档（这是关键：正下看只能看到鸟背，仰头/俯冲全被压扁成轮廓）：升/降段挂在鸟侧后方 `back 48m / 高 10m`，到顶/起降时才滑到正上方俯视。up 用 `k=e³`——前 2/3 保持平视（鸟仰头 + 背景整片天空才叫「冲天」），末段才拉到俯视位；down 用 `k=e`（先看全图，再随俯冲跟下来）
- 视线用 `rotation.set(asin(dirY), atan2(-dx,-dz), 0, 'YXZ')` 而不是 lookAt：正下看时 lookAt 与默认 up 平行会退化，且这套欧拉写死的「画面上 = 北」全段一致，从俯视切斜视再切巡航不会翻 180°
- 悬停拉近：`camUp 110→78`、侧移 `46→32`（距鸟 84m，鸟从约 60px 放大到约 100px）。侧移方向从北改**南**——只有相机在鸟南侧时「天空朝上」与「画面上 = 北」才同时成立，倾斜转场才不翻面
- 交接两处平滑：①`camAzSnap`——收天时鸟刚转身朝落点、交还后机头又回航线切线，方位差近 180°，按 149°/s 平滑过去镜头会绕鸟扫半圈、中途贴到 14m，改交接帧直接对齐；②`enterRel`——进飞天第一帧从「巡航后侧 43m」跳到「侧后 49m」（实测 24.3m/帧），up 前 35% 从实际偏移滑入，降到 2.05m/帧
- 实测（`/tmp/ghibli-sky3.mjs`）：up 2.58s 机头 Y 0→0.72→0（46°仰角）、down 6.98s 0→−0.58→0（35°低头）；hold camDist 84.3m；各段帧间相机相对偏移最大跳变 2.05/0.05/0.45m，交接段 77.2→43.2 单调无回弹；零 JS 异常；`npm test` 36/36
- 截图：`/tmp/sky3-up.png`（冲天：鸟仰头 + 天空背景）、`/tmp/sky3-hold.png`（悬停：鸟在画心上方、城堡居中）、`/tmp/sky3-down.png`（俯冲：低头扎向地面）、`/tmp/sky3-rest.png`（回巡航）
