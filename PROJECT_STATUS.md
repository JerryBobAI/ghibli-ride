# 项目状态

更新时间：2026-11-16（build `20261125h`）

## 当前阶段：美术打磨 + 精选路线成片（build `20261125h`）

下一阶段顺序见 `GAME.md` §6：美术 → 触屏 + 暂停 + 存档 → 一局状态机 → 收集结算 → 发布。
美术基线与待修清单见 `ART.md`（8 帧基线、6 项问题、修复顺序：树影 → 远山 → 云）。

## 本轮（build `20261125h`）：路线推荐序 + 竖屏机位

用户两个问题：①路线卡是不是按「最好看」排的（不是，之前按环/季节）②竖屏要不要单独一套。
裁决：**按推荐序重排**，**每条路线补竖屏机位覆盖**（不做第二套路线）。

| 项 | 位置 | 状态 |
|---|---|---|
| 数组顺序改成推荐序：晨光绕堡 → 远堡湖光 → 云隙光抬头 → 湖面低飞 → 雪原绕堡 → 金湖回望 → 春雨绕堡 → 湖湾远山（按 hero 帧构图强度，城堡 + 湖 + 远山俱全的在前） | `src/lib/capture-routes.js` | ✅ 面板实测卡片顺序与角标一致 |
| 竖屏覆盖 `portrait: { yaw, pitch, fov, u }` + 纯函数 `viewFor(entry, aspect)`：宽高比 < 0.92 才生效，逐字段回落横屏值 | 同上 | ✅ 单测 23/23（含边界：aspect 缺失/0/NaN/1、无 portrait 时回落）|
| 标定方法：竖屏 390×844 下测「城堡（世界原点塔顶）投影 NDC x 对 yaw 的斜率」，反解到目标 NDC −0.32（左三分之一）。实测 +12° 让 NDC x 变化 +0.89 → 城堡掉出左边的三条右转 22°、远堡湖光左转 21° | `?shot&route=&vy=`（QA 专用，不落盘） | ✅ 八条 hero 帧竖屏重拍全部成立 |
| 竖屏专属微调：湖面低飞压低 8°（横屏那条水平岸线在竖屏里下半屏空成一片水，压低后河道斜穿画面、两岸入框） | `capture-routes.js` | ✅ 前后对比成立 |
| 录制链路：`applyRouteLook` / `startRouteCapture` / `beginRouteRecording` 都走 `viewFor`；起手环位 `u0` 在点击时锁定（倒计时里转屏幕不会换一套 u） | `main.js` | ✅ 竖屏录制实测 780×1688 / 9.94 s，城堡在框内且构图与定格一致 |
| 横屏回归 | — | ✅ 横屏定格构图与改前逐帧一致（`viewFor` 回落）；单测 23/23 |

## 上轮（build `20261124l`）：成片时长与速度节奏改按路线各自设计

用户三点裁决：①成片时长**每条路线各自定**（不再一刀切 10 秒）②速度节奏**每条路线单独
设计曲线**（该快的地方快、该压的地方压）③录制时**航线速度钉死 1×**（滑杆只影响自由飞行，
同一条路线必须永远录出同一段构图）。

| 项 | 位置 | 状态 |
|---|---|---|
| 路线数据新增 `dur`（8~16 秒，默认 10）、`pace`（相对该环巡航地速的整体倍率）、`speed`（归一化形状 keyframes `[[t01,k],…]`，段内 smoothstep，关键帧处导数为零不「顿」）；新增纯函数 `speedAt` / `shapeAt` / `shapeMean` / `flightSecAt`（定积分）| `src/lib/capture-routes.js` | ✅ 单测 10/10（含 `speedAt` 端点连续、整段均值 == `pace`、`flightSecAt` 单调且整段 == `pace×dur`）|
| 实际节奏（1× 地速下）：城堡圈 381 / 442 / 420 / 398 km/h、湖圈 242 / 234 km/h（平均，湖面压慢且有起伏）、大圈 564 / 593 km/h；一程弧长 = `pace × dur / 64` 圈（12.5%~28.7%）| 同上 | ✅ 录制实测湖面 13 s、244→342 km/h；大圈 10 s、605→661 km/h，起手值与 `speedAt(0)` 逐位吻合 |
| 时钟接线：`cineK = speedAt(route, (now − recT0)/1000)` **只乘航线时钟与地速**，世界时钟 `elapsed` 仍走真实秒（云影/镜头缓动/羽翼不跟着片子快慢变）| `main.js` `update` | ✅ 录制中 `speedMps` 与 `state().speed` 同源，无跳变 |
| 钉死 1×：进片场前记下用户的 `lapSec`，切回 `LAP_BASE` 并按比例重标 `flightT`/`qaRouteOffset`（u 不变）；收工（正常结束 / 取消 / 切后台）都还原 | `main.js` `pinLapForCine` / `unclipLapAfterCine` | ✅ 倍率 2× 与 0.5× 下录制全程 `lapSec=64`，收工后分别回到 32 / 128，相位连续 |
| 录制时长、toast、路线卡角标、倒计时卡标题全部改读 `routeDur(route)` | `main.js` / `index.html` | ✅ |
| `?shot&route=` 定格路径改走 `flightSecAt` 积分，QA 截图与实际录制的同一秒落在同一位置 | `main.js` | ✅ 八条路线 hero 帧截图复核构图全部成立 |

## 上轮（build `20261124j`）：航线速度总倍率

用户反馈「三条环的时速想自己调」。前提更正：上一轮两条 worktree 合并**没有改地速**——
环长 7.87 / 3.60 / 12.54 km 与 64 秒一圈都没动，三条环仍是 442 / 202 / 705 km/h
（早先汇报里「合并后时速变了」是把换圈过渡期的速度摆动读成了巡航速度，已作废）。

| 项 | 位置 | 状态 |
|---|---|---|
| `LAP` 常量改成可变的 `lapSec`（基准 `LAP_BASE = 64`）：一圈秒数 = 64 ÷ 倍率，18 处 `flightT / LAP` 引用全部换名；`LAP_SPEED` 变成函数 `lapSpeedBase()`，俯冲读数与落地速度一起跟着缩放 | `main.js` | ✅ |
| 设置·速度新增「航线速度」滑杆 0.5×~2×（默认 1×，读 `×1.30`）；改倍率时 `flightT` 按比例重标（`u` 不变、鸟不跳位），`qaRouteOffset` 同步缩放；说明行实时给三条环现时速 | `main.js` `TUNE_SPEC` / `applyTune` / `lapInfo` | ✅ 实测 0.5× = 221/102/352、1× = 443/203/706、2× = 885/406/1409 km/h；改倍率位移 0.000m |
| 回归 | — | ✅ `npm test` 19/19；100 秒步进倒飞 0 帧（1× / 2× / 0.5× 各跑，min dot 0.995~1.0，单帧机头最大转角 ≤2.5°）；刷新后倍率仍生效 |

### 同类修复：院子草毯垫面的 shader 编译失败

| 项 | 位置 | 状态 |
|---|---|---|
| 垫面材质（`makeGrassMaterial`）的片元着色器用了 `uShadowMatrix` 和 `unpackDepth`，两个都没声明 → 编译必失败（`'uShadowMatrix' : undeclared identifier`），整块垫面不渲染。来自 `courtyard-grass` 分支，与航线速度无关。补 `uniform mat4 uShadowMatrix;` + 本地 `unpackDepth`（和草叶那份同一份解包式）| `yardGrass.js` | ✅ 34 个 program 无 diagnostics、控制台无错误；近距机位看到草毯垫面铺在草叶下并接住城堡/树影 |

## 上轮（build `20261121o`）：山体色带 + 山腰云带 + 雪帽地形化 + 河岸草带

| 项 | 位置 | 状态 |
|---|---|---|
| 山体 shader 高度色带：山脚绿（顶点色林线不动）→ 山腰碎石灰（暖棕灰+冲沟扇纹，窗 200~440）→ 雪白硬边（y≈500+噪声扰动，过渡 18m≈3px）；`patchWorld` 新增 `mountain` 模式只打 `MAT.mountain`，丘陵/城堡山不受影响；雪线固定世界高，近山约一半峰戴帽 | `world.js` `patchWorld` / §3 | ✅ 封面近山三段读出「背景画层次」；冬季 `GRADE` 雪接管后色带自然退场，无冲突 |
| 碎石带两轮修正：①色从浅灰改暖棕（岩体冷灰蓝 vs 碎石暖棕，冷暖拉开矮山才有中段层次）②窗 340~540 压到 200~440（极近肩峰露出段 y<340 整段罩不到，读成灰板） | 同上 | ✅ |
| 雪帽地形化（v2 收敛后参数）：雪线 = 500 − 低频起伏（167m 波长 ±45m）− 冲沟条纹（33m 波长 ±12m），雪帽边界读作锯齿状且各峰形状不同；陡壁（`vWNrm.y`<0.42 起算）断雪 75%、碎石渗入增强 0.32（v1 的 ±18m 细锯齿读作碎渣、陡壁残雪 0.82 读作裂纹，均收敛） | 同上 | ✅ 「雪挂在地形上」读感成立：左坡雪下探、右脊断开的不对称雪帽 |
| 山腰云带（cloudItems 新 ly=4 层）：apex 最大的 6 座近山各一朵横扁云卡在山腰坡面；长轴沿等高线对齐（rotY=−(a+π/2)±0.18）；材质 clone 关雾（3km 雾会把 SDF 扁云压成蓝紫胶囊，白云要比雾亮）；四季常驻、雨天更浓 | `main.js` 云段 / `CLOUD_PROFILE` / `CLOUD_WX` | ✅ 「积云横在山腰」读感成立；封面右上角一朵横云 |
| 山腰云不参与 `pathGap` 航线过滤（keep 标记）：近山 3km 外不占航线 | `main.js` | ✅ |
| 河岸草**整体移除**（用户裁决：河岸坡陡难降落，草没有落地玩法价值；14m/28m 两版都试过，飞行中距离读不出或读成碎屑）：`traceShoreline` 删河段追踪，岸带只剩湖岸 14m×5.5 撮/m²，草叶 161.5 万（湖+河）→ 95.5 万（湖岸-only）| `yardGrass.js` / `world.js` §7.5 | ✅ 封面 60.7fps 顶格；测试 10/10 |
| 服务器端口冲突排查：8893 上遗留另一 worktree（capture-routes）的 python http.server（bind 127.0.0.1），本 worktree 的 serve.mjs（IPv6 wildcard）被抢流量——`127.0.0.1` 打旧分支、`localhost` 打新分支，「改了没生效」第二个坑；`shot.mjs` 默认 BASE 改 localhost；`serve.mjs` 默认端口对齐 8900 并显式绑 127.0.0.1（`HOST=0.0.0.0` 可放开） | `tools/shot.mjs` / `tools/serve.mjs` | ✅ |
| 合并前深度审查修复（build `20261121q`）：① beltMat 在 onBeforeCompile 赋值前 clone，three 的 `Material.copy` 不拷 onBeforeCompile → 山腰云无声丢 rim/天气色；补丁抽 `patchCloud` 双挂 ② `uHeroTrail` shader 声明但材质 uniforms 未绑定（GLSL 未绑定默认 0）→ 拨草拖尾恒 0；world.js 透传 + yardGrass uniforms 接通 ③ 机械清理：死参数 6 个、死常量 `WIND`、垫面重复 onBeforeRender 块、texel 从 mapSize 派生、yard 撒点容量兜底、过时注释 | `main.js` / `world.js` / `yardGrass.js` / `tools/serve.mjs` | ✅ 探针复验：belt 双补丁在、blade uniforms 含 uHeroTrail、无 console 错误 |

## 上轮（build `20261121g`）：院子草坪三轮打磨 + 湖岸带草

草坪在 worktree `courtyard-grass` 上迭代了三轮（提交 `8c7ddd3`~`fa00bf0`），本轮把同一套
草推广到湖岸 + 河谷两岸。山体色带分层排下一轮。

| 项 | 位置 | 状态 |
|---|---|---|
| 草坪三轮（已提交）：麦浪去海水感（倒伏 1.45→0.75，动明暗+浅倒伏不动地面）、拨草 uHero 径向倒伏+12 点拖尾、影子层次/草缘羽化/俯瞰团块、主角不吃 shadowmap 自阴影（63cm/texel 糊满身）、站立呼吸 bob 换平滑正弦（abs(sin) 过零速度不连续） | `yardGrass.js` / `main.js` | ✅ `98d660e` `1e0ea81` 等 14 提交 |
| 草材质公共化：`makeGrassMaterial` + `feedShadowMap` 从 `buildYardGrass` 抽出，岸带与院子共享同一材质实例（一次编译）；`buildYardGrass` 改返回 `{ group, mat }` | `yardGrass.js` | ✅ |
| 岸线追踪：`marchShore` 射线步进+二分找 `heightAt≥0.45` 上穿点；`traceShoreline` 湖 2048 方向 + 河折线两侧法向（湖盆段 distLake<1200 跳过避免与湖岸重复） | `yardGrass.js` | ✅ 湖岸主带距湖心 600~1500（湖盆噪声扭曲大，东北岸 ~1500） |
| 岸带撒草 `buildShoreGrass`：BAND=14m 贴水带，湖 5.5 / 河 2.2 撮/m²，撮高 26~60cm，外缘 6→14m 羽化，subarray 截断省显存，共用院子材质 | `yardGrass.js` / `world.js` §7.5 | ✅ 撒出 161.5 万根（~27 万撮）；湖岸掠视/河谷/飞行中景三机位读出「水边草坡」 |
| 验证 | — | ✅ 飞行中景 60.8fps（vsync 顶格）；封面 t0/t4 构图不变（t4 湖对岸多一圈暗绿包边）；`npm test` 10/10 |
## 上轮（build `20261121g`）：触屏 V3——拇指手势全链路

用户裁决 V3：只用拇指、不做同手多指。左手管「飞」（升降 + 侧翼），右手管「看 + 加减速」，
双手组合项只保留俯冲和盘旋彩蛋；右手双击是**逐档**收翅，不是一口气掉速。

| 项 | 位置 | 状态 |
|---|---|---|
| 左手单指拖动：竖 = 升降、横 = 侧翼，模拟量（死区 12px、90px 满舵），松手高度停住、坡度回平；和键盘共用 `kYaw` / `kLift` 通道 | `main.js` `handleTouchDown/Move/Up` + `update` | ✅ 竖拖 0.6s：`driveLift 0→23.9→87.4`，松手保持 117.9；横拖：`bankNow -0.72`、`driveYaw 0→1.09` |
| 右手单指拖动 = 转视野（跟随/自由两套）；长按不动 350ms = 鼓翼加速（`boostHold`），一挪就取消、变成转视野 | 同上 | ✅ 长按 600ms：`boost 1`；松手衰减到 0.91 |
| 右手双击 = 收翅逐档减速：巡航 → 三档 → 展翅回巡航，档位间 0.6s 缓动；最低档由设置「滑翔最低」决定（默认 0.55，三档 0.85 / 0.70 / 0.55） | `main.js` `setGlideGear` / `glideGears` / `TUNE_SPEC` | ✅ 连点四下：`gear 1→2→3→0`，`glideK 0.854 / 0.704 / 0.554 / 0.989`，速度随档下降 |
| 双手各点一下 = 俯冲：单击先等 260ms 判定窗口，双手凑对后 220ms 仲裁再触发；紧接第二组双手单击 = 盘旋，撤回还没触发的俯冲 | `main.js` `commitTap` | ✅ 双手单击后 120ms `diveK 0`（仲裁中），620ms `diveK 0.49` |
| 双手各点两下 = 盘旋彩蛋：以当前机头为切线、圆心在右侧，固定 35° 压坡绕满 360°；半径读设置「盘旋半径」（120–1500m，默认 300），速度沿用当前空速；任意新触碰/降落退出，退出时把世界位置反解回「航线 + 驾驶偏移」，不跳帧 | `main.js` `startOrbit/endOrbit` + 设置项 `orbitRadius` | ✅ 触发后 `orbit.R=300`、`a 0.64→1.47`（2.2s，w≈0.38rad/s）；半径 300m、空速 114m/s → 约 16s 一圈；点一下退出后 `orbit null`，`driveYaw` 从 -0.29 接回 0.65 |
| 双指捏合 = 变焦（`touch-action:none` 下自己算两指距离，单帧比例钳 0.9–1.1） | `main.js` `pinchState` | ✅ 和滚轮/触控板同一 `fovTarget` 通道 |
| 说明卡补触屏行（左指拖 / 右指拖 / 右指长按 / 右指双击 / 双手各点 / 双指捏合），桌面键盘行照旧只在细指针显示 | `index.html` `.help-touch` | ✅ 390×844 触屏行显示、`.help-kb` 隐藏；桌面相反 |
| 运行时异常 | — | ✅ 无（仅 favicon 404 与无手势环境下的 AudioContext 警告，均旧有） |

## 上轮（build `20261121f`）：设置首点无声、HUD 按钮「文字 + 高亮」统一

用户反馈：设置 icon 点了没声音；除设置外其他图标按钮点开后没有文字描述，
`i` 应显示「操作」+ 图标，降落应显示「降落」+ 图标（降落中高亮），落地后换起飞图标、
点起飞显示「起飞」+ 图标；气候胶囊的高亮同样要覆盖到 `i`。

| 项 | 位置 | 状态 |
|---|---|---|
| 设置首点无声：`ui()` 在 `ctx.state !== 'running'` 时只 `resume()` 就 `return`，第一记被吞。手机从启动页进入后 ctx 仍是 suspended，第一个手势恰好常是点设置 → 「设置点了没声音」。改为 `resume()` 成功后补播这一记 | `main.js` `ui()` / `playUi()` | ✅ 手机首点设置：`uis 0→1`、`ctx suspended→running`，后续开关正常 |
| 高亮判据统一成 `aria-expanded`：设置、说明、气候三颗按钮都自己维护它，展开即实心暖色；起降没有面板，用 `.is-busy` 表示「降落/起飞中」 | `index.html` `.hud-btn` / `.hud-climate` 状态样式 | ✅ 三颗按钮展开时背景 `rgb(241,226,193)`、文字转深色；关闭回 `rgba(10,11,14,0.42)` |
| 说明按钮加「操作」label：触屏展开时显示 `i 操作`，桌面照旧常显 | `index.html` `#help-btn`；粗指针媒体块 | ✅ 展开：label `操作` display block、按钮宽 36→63；关闭恢复 36 |
| 起降按钮：`descend/ascend` 期间 `.is-busy` → 实心高亮 + 露出「降落」/「起飞」；落地后只留向上箭头；**修** `ascend` 期间 `up` 只认 `ground` 导致文字/图标退回「降落」 | `main.js` `setRest`；`index.html` 粗指针媒体块 | ✅ 降落中：`busy=true`、文字「降落」、宽 35→62；落地：`takeoff=true`、无文字；起飞中：`busy=true`、文字「起飞」、向上箭头；回到空中恢复降落图标 |
| 运行时异常 | — | ✅ 无 |

## 上轮（build `20261121e`）：启动页（动画 + 声音）、触屏说明精简、禁双击缩放、界面音效开关

用户三批反馈：启动页全黑；手机 `i` 卡右上角提示多余、双击按钮/文字会缩放页面；
设置要能开关界面音效并调音量，页面操作尽量都有提示音。

| 项 | 位置 | 状态 |
|---|---|---|
| 启动页从「黑底 26px 转圈」换成全屏 CSS/SVG 黎明插画：渐变天光 + 呼吸太阳 + 三层山剪影 + 城堡暖窗 + 扑翼大鸟 + 星/云/萤火 + 标题逐字浮现 + 进度扫描线；纯代码，无图片请求 | `index.html` `#splash`；`src/site.css` `.splash*` | ✅ 1280×800 / 390×844 均首帧即出图（`/tmp/ghibli-qa/splash-desktop.png`、`splash-mobile.png`） |
| 启动页兼做音频解锁：点「轻触起飞」后在同一次手势里起风（棕噪带通）、D 大调五声琶音（三角波 + 八度正弦）、D2/A2 低频垫；场景首帧（`body.ready`）后放过场（镜头轻推 + 鸟内层冲天 + whoosh）再淡出 | `index.html` 内联启动脚本 | ✅ 点击后 `tapped=true`、`ready=true`、AudioContext running、BGM 起播（volume 0.5）；1.6s 后 `splash` 移除、`body.started`、HUD 淡入 |
| 等待语义：场景先好就显示「山谷已就绪 · 轻触起飞」，点击后才入场；12s 未就绪改文案但按钮仍可用；WebGL 回退页出现时自动撤掉启动页；`?shot` / `?nosplash` 直接跳过 | 同上 | ✅ `?shot&t=4` 截图无启动页、无 HUD（`/tmp/ghibli-qa/shot-mode.png`） |
| 手机说明卡右上「点击 i 固定 · Esc 关闭」隐藏（粗指针下 `display:none`）；桌面保留 | `index.html` `@media (hover:none) and (pointer:coarse)` | ✅ 390×844：文本仍在 DOM，计算显示 none、宽 0 |
| 禁双击缩放：`html, body { touch-action: manipulation }`，按钮/链接/面板显式同值；滑杆保持自己的 `touch-action:none` | `index.html` 顶部样式 | ✅ 手机双击页面：`visualViewport.scale` 1 → 1 |
| 设置「声音」页新增「界面音效」开关与「界面音量」滑杆（默认开 / 70%，落盘 `ui`、`uiVol`）；总开关一票否决，环境音/配乐开关不牵连 | `index.html` 声音页；`main.js` 声音设置块 | ✅ 关→开→调 40% 全程写回 localStorage；UI 开关切换 `uis` 计数递增 |
| 界面提示音覆盖到所有控件：全局委托 `pointerdown`（开关 = 上/下行两音，页签 = 单音，`aria-expanded` = 开合滑音，按钮/链接 = 木琴「嗒」，滑杆 = 五声 tick）；键盘动作（`1-6`/`L`/`T`/`I`/`O`/`R`/`M`/`P`/`,`/`Enter`/`Tab`、`Esc` 仅在面板打开时）也有轻提示，WASD/升降/俯冲等持续驾驶键不出声 | `main.js` `__ambience.ui` / `cueFor` / `KEY_CUES` | ✅ 真实点击/触摸下 `uis` 逐次递增；滑杆 input 触发 `ticks`；无异常 |
| 运行时异常 | — | ✅ 无（启动、入场、手机说明卡、设置页全程） |

## 上轮（build `20261121d`）：触屏体验一批——说明卡不闪退、禁长按放大器、滑杆热区与步长、滑杆音、标题贴顶、图标态

用户手机端反馈六条（+ 中途追加的图标文字态）。

| 项 | 位置 | 状态 |
|---|---|---|
| 右下 `i` 点开后很快消失：触屏抬起手指会补发 `pointerleave`，先排了 220ms 关闭计时，随后的 `click` 把 pinned 置真却没清计时。改为「只有鼠标（hover+fine）才挂悬停」，触屏只认点击；`click` 里 `clearTimeout`，计时回调查 `pinned` | `main.js` 说明面板块 | ✅ 触屏点开后 1.8s 仍在；点卡片外关闭且不切视角 |
| 长按文字放大器的来源就是整页可选文字：全页 `-webkit-touch-callout:none`、`user-select:none`、`tap-highlight` 透明；输入控件单独放开选择 | `index.html` 顶部 `<style>` | ✅ 计算样式 body `user-select: none`，`input` 为 `text` |
| 滑杆难点：热区 2px → 24px（轨道改 `::-webkit-slider-runnable-track` 3px，拇指 11→16px）；拖动/聚焦时拇指一圈同色光晕、整行高亮（`:has(input:active/focus-visible)`） | `index.html` 滑杆样式 | ✅ 按住第一根滑杆：`:active=true`，行背景 `rgba(216,201,166,0.08)`（`/tmp/gh-touch-slider.png`） |
| 步长按设置项重定：飞升上限 10→50、城堡上空 10→20、油门上限 0.1→0.2、松油回落 0.1→0.5（min 0.5）、松手保持 0.1→0.5、俯冲时长 0.2→0.5（min 0.7）、草地可走 10→25、虚化光圈 0.1→0.6、归位时长 0.2→0.5（min 0.5）、飞行边界/机位最远 50→100 | `main.js` `TUNE_SPEC` | ✅ 30 根滑杆默认值全部落在 `min + n×step` 上（程序校验 align 全真） |
| 滑杆动效音：五声音阶（A5 B5 D6 E6 G6）三角波 + 正弦泛音，75ms 衰减，最小间隔 50ms；走独立 `uiGain` 直连 destination（不被「环境音」开关静音），总声音开关仍然否决 | `main.js` `__ambience.tick` | ✅ 触发 input 后 `ticks` 0→1→2，ctx running |
| 触屏左上标题贴顶：`top 70 → 14px`，宽度扣掉右侧按钮行；英文小字 9px / 字距 0.08em | `index.html` 窄屏样式 | ✅ 390×844：标题 `[16,14]`，跟随按钮 left=299，无重叠 |
| 触屏按钮默认只留图标，展开自己面板时才带文字（`aria-expanded=true`）；桌面不受影响 | `index.html` `@media (hover:none) and (pointer:coarse)` | ✅ 触屏：跟随/设置/降落 `.lbl` 全 none，设置打开后设置文字显示；桌面三颗文字均 block，悬停开卡、点击固定照旧 |
| 气候面板点外面收起（之前只能再点胶囊），落在画布上的那一下吞掉 | `main.js` 气候面板块 | ✅ 点开 → 点画布空白 → 收起 |
| 说明卡点外关闭时同样吞掉画布那一下 | `main.js` 说明面板块 | ✅ |
| 运行时异常 | — | ✅ 无 |

## 上轮（build `20261121b`/`20261121c`）：气候胶囊挪左下 + 视角切换常驻按钮 + 点图面不再切视角 + 图标随模式切换

用户三条（手机截图反馈）：天气放到左下角；大鸟视野跟随不允许单击图面切换；
设置左边加一个「自由 / 跟随」按钮。

| 项 | 位置 | 状态 |
|---|---|---|
| 气候胶囊从右上动作行移到左下角独立 `.hud-climatebar`（left 20 / bottom 18，与右下角起降条同高）；面板改为从胶囊上方展开（left 20 / bottom 64） | `index.html` `.hud-climatebar` / `.climate-panel` | ✅ 390×844：胶囊 `[16,795]`、面板 `[16,661,218,123]`；1280×800：胶囊 `[20,747]`、面板 `[20,613,218,123]` |
| 窄屏面板的 left/bottom 写进了基类 `.climate-panel` **之前**的同优先级规则，源顺序被后面基类整个盖掉（宽屏 20px 吃掉窄屏 16px）——把窄屏块挪到基类之后 | `index.html` 末尾 @media | ✅ 面板 left 由 20 回到 16 |
| 单击图面不再切换视角：点空白不再 `enterFree()`；点鸟不再 `setFollow(true)`（自由视野里点鸟直接忽略；跟随中保留点身体加速 / 点翼转弯） | `main.js` `pointerup` | ✅ 点画布空白后 `followCam` 仍为 true |
| 右上常驻「跟随 / 自由」按钮（替换原来只在自由视野出现的「跟回大鸟」），文字标当前模式，`aria-pressed` 同步；点按切换，`I` / `O` / `R` / 设置页视角入口行为不变 | `index.html` `#follow-btn`；`main.js` `syncFollowBtn` | ✅ 点按钮 `followCam` true→false→true，文字「跟随」→「自由」→「跟随」 |
| 视角按钮图标随模式换：跟随 = 锁定准星，自由 = 四向移动（文字同时变）。隐藏侧必须用 `.hud-follow:not(.is-free) .ico-free`（3 个类）：`.hud-btn .ico` 在后面、同为 2 类，2 类的隐藏规则会被它盖掉 | `index.html` `.ico-follow` / `.ico-free`；`main.js` `syncFollowBtn` | ✅ 跟随：follow flex / free none；自由：follow none / free flex（`/tmp/gh-ico-follow.png`、`/tmp/gh-ico-free.png`） |
| 帮助卡：删「点空白 = 自由视野」，加「右上跟随/自由」；「右上胶囊」改「左下胶囊」 | `index.html` help-panel | ✅ |
| 运行时异常 | — | ✅ 无（仅 favicon 404，旧有） |

## 上轮（build `20261121a`）：三圈航线（城堡草地圈 / 湖圈 / 大圈）

用户报告「老喜欢自动往回走、被限制在小范围」，批准的方案是三条闭合环线之间随机游走，
手动飞远松手后按位置接最近的环，不要被硬拉回去。

| 项 | 位置 | 状态 |
|---|---|---|
| 三条闭合 `CatmullRomCurve3` 环（统一顺时针）：城堡草地圈 12 点（离城 632–1904m）、湖圈 8 点（996–2072m）、大圈 15 点（1476–2307m），两两间隙 ≥200m；环高 = `max(base, 地面+150, 山脊+60) + 正弦微起伏`，base 330/340/430 | `main.js` `RING_SPECS` | ✅ 三环加载无异常；周长 7.87 / 3.61 / 12.53 km |
| 每环烘等弧长采样表（`RING_N=512`，位置 + 单位切线），`u` = 弧长比例；换圈时同一 `u` 逐点 lerp，端点退化为单环精确采样 | `main.js` `rings` / `ringSample` / `routePointAt` / `routeTangentAt` / `routeLength` | ✅ 115s 采样 ring 0→1→2→0 全走通，位置最大帧间位移无 >120m 跳变 |
| 换圈状态：`routeRing/routeTarget/routeW(0→1 smoothstep)/routeMorphT/routeMorphing/routeMorphSec(14–30s)/routePending`；过渡中又该换圈的请求延后到落地再执行 | `main.js` `stepRoute` | ✅ 变形中 w≈0.44 截图构图正常（`/tmp/gh-morph-1.png`） |
| 定时换圈：每条 leg 结束（14–30s 随机）在另外两条里均匀随机；转向时记「已手动接管」，松手后按位置重新选环 | `main.js` `pickOtherRing` / `routePickArmed` | ✅ 见下 |
| 松手接环：按「同一 u 上鸟到各环点的水平距离」做 min-shift 指数加权随机 `exp(-(d-dmin)/260)`（直接用平方项在 3km 边界外会下溢、永远选 0 号环） | `main.js` `pickRingByRadius` | ✅ KeyD 25s 后松手：gap `[3202, 2249, 3240]` → 接湖圈（最小），非硬拉回城堡圈；KeyA 同理 |
| 一圈固定 64s → 地速随环长变：城堡 122.9 / 湖 56.4 / 大 195.7 m/s；`LAP_SPEED` 与高度逐帧仍走 `lapSpeed()` | `main.js` `LAP_SPEED` / `lapSpeed` | ✅ `?ring=0/1/2` 三种开场各跑 3s，速度/标签正确 |
| 云避让改为遍历全部三条环（原来只查一条 path） | `main.js` `pathGap` | ✅ |
| 开场环 `?ring=N`（夹到 0–2），默认 0 = 城堡草地圈（三圈封面里构图最好：鸟居中、城堡左、湖右、远山） | `main.js` 状态块 | ✅ 三张封面 `/tmp/gh-ring-cover-castle.png` / `-lake.png` / `-outer.png` |
| 截图确定性 | — | ✅ `?shot&t=6` 两次 sha1 一致（`d70ecc6e9fe6…`） |
| 起降流程 | — | ✅ 降落到院子（104,155,−14）→ 起飞 → 回城堡环继续飞 |
| 运行时异常 | — | ✅ 无（仅 favicon 404，旧有） |
| 已知取舍 | — | 三环离城最近 ≥632m，**巡航段不再掠过主堡塔尖**（旧 path 在 r=76 飞越）；降落/起飞航线仍在院子/台面。要保留飞掠需在城堡圈加一段内凹，属改已批准航线，待裁决 |

> 环境备注：8893 被未合并的 `.claude/worktrees/courtyard-grass` 服务占用（旧代码），
> 主工作区这轮用 8894 验收。

## 上轮（build `20261120z`）：走路范围放宽 + 贴墙机位 + 连录没声音 + 飞升上限

用户反馈三条：有些地方只能走很小一圈；飞升上限为什么不能更高；第一段录屏有声音、
第二三段没有。

| 项 | 位置 | 状态 |
|---|---|---|
| 连录第二段起没声音：`recorder.onstop` 对**整条流**调 `stop()`，其中音轨是 `__ambience` 那张 WebAudio 图里常驻的 `MediaStreamAudioDestinationNode` 轨道——所有录制共用、第一段停了就 ended，后面塞进 MediaRecorder 是死轨。改成只停画轨 | `main.js` `onstop` | ✅ 连录三段：都是 h264+aac，mean −25.7 / −25.1 / −26.0dB |
| 草地可走默认 40 → 160（滑杆 10–600，步长 10）；旧存档里存着 40 的当「没选过」迁到新默认（只改 TUNE_DEF 对老用户不生效） | `main.js` `TUNE_DEF` / `tuningLoad` | ✅ 新档读 160；塞 `{walkRange:40}` 重载后读 160 且回写；实测走了 128m 未撞圈 |
| 台面落地院子环带外圈 114 → 130：原来 114 是机位挂距定的（鸟外侧 24m 会顶进墙） | `main.js` `YARD_WALK_OUT` | ✅ 走到 r=130 夹住（旧 114） |
| 地面机位贴墙扫描：理想机位不合法（在墙带 r≈[139,161] 里、或低于脚下实体）时，保持挂距、绕鸟的圆左右各扫 2.5°（最多 ±150°）找第一个合法角；院内要 r≤137、墙外要 r≥178（角塔占位到 174）。理想位置合法时一个像素不动 | `main.js` 相机段 | ✅ 院子贴外圈：机位全程 r≤137、挂距 29.8~30.5m（旧版会收进 8.4m 特写 → 修正前更坏的一版直接缩到鸟身上）；落地外墙边沿：机位 r=196、无墨紫 |
| 机位「不许埋进实体」二分起点 0.12 → 0：墙贴鸟背后时整个二分都落在实体里，最后收在 0.12 的鸟身上（整屏鸟自己的描边墨紫） | 同上 | ✅ 见上：不再塌机位 |
| 飞升上限滑杆 700 → 2000（默认仍 230）：航线 330~450m，+700 就越过云顶 520m；天空球跟着相机（syncSky），拉高不会出球 | `main.js` `TUNE_SPEC.liftUp` | ✅ 拉到 2000 按 E：12s 爬到 lift=1617m / y≈1986（旧上限 700），松手停在当前高度 |
| 运行时异常 | — | ✅ 无 |

## 本轮（build `20261120w`）：录屏带声音 + 地面镜头追尾 + 脚步声 + 升空加速

用户反馈四条：录屏没声音；自由机位设 6800 仍升不到；地面走路拐弯时镜头不跟着转；走路没有脚步声。

| 项 | 位置 | 状态 |
|---|---|---|
| 录屏带声音：canvas.captureStream 只有画面；环境音本来就在 WebAudio 图里，挂 `MediaStreamAudioDestinationNode` 当副本；BGM/起降 cue 三个 `<audio>` 各自 captureStream 后接进同一张图混成一条音轨（跨来源的流并不成一条轨） | `main.js` `__ambience.captureStream`、`startRec` | ✅ headless 录 4s：MP4 含 AAC 音轨（h264 + aac），mean −19.9dB / max −5.2dB |
| 元素捕获拿到的是**音量之前**的信号：实测 BGM volume 归零、仍录到 −20.4dB。每个元素过一道 GainNode，10Hz 跟着 `el.volume` 同步 | `main.js` `capGains` | ✅ 静音场景复测 mean −91dB（几乎无声）；正常场景 −25.9dB |
| 带头轨时优先 AAC 封装（`video/mp4;codecs=avc1.640028,mp4a.40.2`）——MP4 里的 Opus 在 QuickTime / iOS 相册打不开；声明失败逐条降级，最后才 webm | `main.js` `startRec` mime 列表 | ✅ 实际产物 codec = h264 + aac |
| 自由机位升空到不了设定高度（用户 6800）：恒定 55m/s 要按近两分钟，读起来就是「到顶了」。改为同方向按住 2.5s 内平滑抬到 8 倍（440m/s），Shift 再 ×3.2；松开/换方向复位 | `main.js` 自由机位 update 支 | ✅ 机位最高 6800：16s 到顶并夹住（采样 451→6800） |
| 地面走路镜头追尾：原来落地机位锁在固定方位 azG（鸟自己转圈时不晕），但玩家一走路机头就拐、镜头不动。改为走路时（`groundStrideW>0.05`）方位追 `groundWalkYaw`，限速 1.4rad/s，差角 >100°（按 S 倒退）不追；停下停在当前方位不弹回 | `main.js` 相机段 `groundCamAz` | ✅ W 直线不再转（131°→122° 收敛后静止）；W+A 走出弧（~79°/s）；松开后 0.9s 内停住 |
| 追尾目标要减去侧挂偏角：机位横挂 16m、挂距 24m，视线中轴比机位方位偏 atan(16/24)≈34°；不减的话按 W 也在原地打转（首版实测 1.2s 转了 72°） | 同上 `azSide` | ✅ |
| 走路脚步声：低频「咚」（正弦 104/132Hz 下滑）+ 一小撮带通噪声，<0.2s，每步新建节点自然停；左右脚 ±5% 音高差、力度跟步速、木板 1.5kHz 更亮 / 草地 850Hz 更闷 | `main.js` `__ambience.step`；地面走路块 | ✅ 6m/s 3s 四步、20m/s 2.5s 八步、停走不响、顶着墙推不动也不响 |
| 运行时异常 | — | ✅ 无 |

## 本轮（build `20261120u`）：录屏常驻条 + 设置页截图/录屏入口

| 项 | 位置 | 状态 |
|---|---|---|
| 录屏常驻条：开录后右上动作行里挂「● 录屏中 0:12 [■]」，红点在呼吸（只动透明度）；红色方块 = 停止。键盘 P P 与按钮共用 `stopRec` | `index.html` `.rec-bar`；`main.js` `recSync/recTick` | ✅ headless 实测：开录后 `barHidden=false`、时钟 0:02、点方块后 1.2s 内停、MP4 7.6MB 落盘 |
| 条放在动作行里而不是面板下面：设置面板从 top 70 展开，会盖住挂在下面的条；放进 `.hud-actions` 后任何面板都盖不住 | `index.html` `.hud-actions` | ✅ 面板开着时条仍在（`/tmp/gh-rec-bar.png`） |
| 设置页新增「截图」页（触屏入口）：截一张图 / 开始·停止录屏。状态只认 `window.__capture.recording`，按钮文字跟 `ride:capture` 事件改 | `index.html` `#set-pane-cap`；`main.js` `syncCap` | ✅ 四页 tab 不挤（288px 面板）；`cap` 页点开始 → 文字变「停止录屏」 |
| 说明面板补「右上红方块 = 录屏中随时结束」 | `index.html` help-panel | ✅ |
| 飞行边界与升空高度无耦合（用户提问）：`TUNING.radius` 只推水平位置、掰机头，高度由 `driveLift` 夹在 `TUNING.liftUp`（60–700m，默认 230） | `main.js` 边界块 3771、空速块 3516 | ✅ 改 `radius` 不动高度 |
| 运行时异常 | — | ✅ 无 |

## 上轮（build `20261120s`）：走路的可用性 + 归位时长 + 机位上限

用户的三个反馈：走路拉到 20m/s 像没走动、环顾归位要有「归位时长」、机位上限 4000 太低。

| 项 | 位置 | 状态 |
|---|---|---|
| 走路首帧读错起点（根因）：飞行积分每帧先把鸟写到航线点，`ground` 分支初始化走路时才读 `bird.position`，读到的是几百米外的航线位置；旧版靠台面 7.4m 硬钳把它拉回台面所以没暴露 | `main.js` ground 分支走路初始化 | ✅ 改为按解析式取上一帧站位（台面小椭圆 / 草坡落点），首帧位移不再跳 |
| 台面可走 → 院子环形跑道：落地后走出木板就下到院子草地，可走范围 = 城堡基座到城墙之间（r 76–114，一圈约 600m）；超界只夹半径不动角度，贴墙推着走会沿墙滑行 | `main.js` `YARD_WALK_IN/OUT`、`walkBlocked` | ✅ 20 m/s 实测 5.0m / 0.25s；外墙按机位挂距收到 114（136 时相机顶到墙体、被迫收到 18m） |
| 台面判定改方板：原内切圆 r=7.4，剩 3m 人还压在板上却按草地高度算，鸟会陷进木板 | `main.js` `PAD_DECK_HALF` | ✅ 20.8m 方板；上下台有 1.35m 落差，按 λ=12 指数过渡读成「跨一步」 |
| 挡路物分轴滑动：井 / 马厩 / 草垛 / 塔楼墩 / 水里，整步回退会钉住 | `main.js` 两个边界分支；`world.js` 导出 `yardBlocks` | ✅ 贴塔楼墩推 S 会停（正对着墙，合理），按 A/D 能沿墙走 |
| 归位时长 `lookBackDur`：0.4–8s，默认 2s；λ = 3/时长（95% 到位 ≈ 3τ） | `main.js` 机位衰减块、`TUNE_SPEC` | ✅ 1s 档 30% 用 608ms、4s 档 1820ms；2s 档 ≈ 原 λ1.6 |
| 机位最高 4000 → 10000，同时按相机高度放宽远裁剪面（4200 → 最高 30000） | `main.js` `TUNE_SPEC.freeMaxY`、机位块 | ✅ 不带裁剪面时 4000 以上地面被裁出圆形硬边；天空球本来就随相机走 |
| 运行时异常 | — | ✅ 无（仅 `favicon.ico` 404，旧有） |

## 上轮（build `20261120o`）：四季云型 + 岸线泡沫贴岸 + 环顾自动归位

| 项 | 位置 | 状态 |
|---|---|---|
| 四季云型：启动时建一次的 34 团云按层（近景/中景/谷低/高空）缩放与显隐；夏 `sy≈1.35` 塔状积云、冬 `sy≈0.55` 压扁层云；保留比例按每团云的固定黄金比 hash 抽，不消耗建云随机数 | `main.js` `CLOUD_PROFILE` / `CLOUD_WX` / `cloudTargets` / `updateClouds` | ✅ 夏 34 团全显、冬 25 团（谷低 8 团全收），2.5s 缓动；`?shot` 首帧 snap 到目标 |
| 天气乘数：下雪/阴雨把谷低云收到 5%/20%，中景压到 55%/70%——天空已有阴云底，低空不再挂晴天的白云 | 同上 | ✅ 冬+雪截图低空无白云（`/tmp/gh-winter-snow.png`） |
| 岸线泡沫重做：深度 0 处最强的「贴水线细边」+ 5m 内 2~8m 碎噪声薄沫；白度上限 0.68 → 0.42、色偏蓝 | `world.js` water `color_fragment` | ✅ 同机位 `uFoam=1/0` 像素差只剩沿岸线一圈（4,727 px，bbox y 175–297），不再是一团团白块 |
| 环顾自动归位：拖拽/双指停手 `lookBack`（默认 2s）后，`viewYawOff/viewPitch` 以 λ=1.6 转回预设；拖拽中不衰减；`R` 仍立即回正 | `main.js` `lastLookMs`、机位块、`TUNE_SPEC.lookBack`（镜头范围 0–6s，0 = 关） | ✅ 0.572 rad → 1s 0.572 → 3.5s 0.043 → 5s 0.004；预设高亮不再和画面对不上 |
| 截图确定性 | — | ✅ 冬+雪 `?shot&t=6` 两次 sha256 一致（`426398bce5ce…`） |
| 运行时异常 | — | ✅ 无（仅 `favicon.ico` 404，旧有） |

## 上轮（build `20261120n`）：水面参考 03-ocean（岸线泡沫 + 天空同源反射 + 太阳光路）

参考 `threejs-photo-10-demos/demos/03-ocean` 后只取三件事：倒影与天空同源、
太阳光路的多波瓣、岸线泡沫；Gerstner 几何波与全强度物理菲涅耳明确不搬（toon 风格与
4600m 半径的湖不相容，见下）。

| 项 | 位置 | 状态 |
|---|---|---|
| 岸线泡沫：建水时把 `WATER_Y - heightAt` 存成 `aLakeDepth`，片元按 1.5–12m 水深带画白沫线，两层高频噪声打断，远处换成 160m 慢噪声（避免绕湖一圈白漆） | `world.js` 水面几何 + `patchWorld` water 分支；`uFoam` 可 A/B 关闭 | ✅ `uFoam=1/0` 同机位像素差 >6 的 4,191 px 全在岸线；关掉即回原样 |
| 水面反射补方位色温：抄天空本体 warm/cool 同一套公式，落日时向阳那半边湖面偏暖 | `world.js` 水面 `outgoingLight` 分支 | ✅ 系数与 `main.js:209-210` 完全一致；`uSunDir` 复用，零新 uniform |
| 太阳光路补宽波瓣 `pow 18 × 0.05`：锐碎光之外有一圈连通的柔光 | 同上 | ✅ golden 帧太阳方向读作「一条路」，不再是等距白点 |
| 水面网格 46×220 → 64×320：岸线色带与泡沫线不再读出折线 | `world.js` 水面 `RINGS/SEG` | ✅ 20,240 → 40,960 三角，仍单 draw call（全场 3.19M 三角 / 37 mesh） |
| 不搬：14 路 Gerstner 几何波、物理菲涅耳、反射里的日盘 | — | 几何波在这个机位/色阶下不可见且会切碎大块色；菲涅耳会破卡通；日盘与现有 `glint` 重复计 |

验证（headless CDP，1280×800 / 1400×800 专用验收页，`?v=20261120n`）：

| 检查 | 结果 |
|---|---|
| 岸线泡沫 | 湖南岸近景：断续白沫带；`uFoam=0` 对照消失；冬季 `uIce` 压掉泡沫、冰面接管 |
| 反射一致性 | golden：湖面暖色落在太阳方位一侧，与天空同向；afternoon 无异常偏色 |
| 网格加密 | 水面三角 40,960（原 20,240），`aLakeDepth` 在位，单 draw call |
| 确定性 | `?shot&t=6` 两次 sha256 一致（`ae71b3cdd8ed…`） |
| 无运行时异常 | ✅ 无 shader 编译/运行错误（仅 `favicon.ico` 404，旧有） |

## 上上轮（build `20261120m`）：手感面板分组 + 走路速度 + 松油回落

| 项 | 位置 | 状态 |
|---|---|---|
| 手感页拆三个二级页：空中操控（高度/速度/转向/俯冲 15 行）、起降走路（走路/起降 3 行）、镜头范围（镜头/范围 9 行）；选中的子页落盘 | `main.js` `TUNE_CATS` / `TUNE_CAT_OF` / `buildTuneInto`，`index.html` `.tune-cat*` | ✅ 三个 body 行数 15 / 3 / 9；切换后 `ghibli-ride.tune.cat` 记住 |
| 一级 tab 顺序改为 声音 / 视角 / 手感（常用在前） | `index.html` `.set-tabs` | ✅ DOM 顺序 `['声音','视角','手感']` |
| 环境音从手感页移除（声音页「环境音量」本来就在改同一个数 `ambience`） | `TUNE_SPEC` 删 `ambience` 行 | ✅ 手感页无「环境音」行，声音页仍可用 |
| 走路速度进设置：`walkSpeed` 1.5–20 m/s，默认 4 → **6**，`⇧` 仍 ×2 | `main.js` `TUNE_SPEC` / ground 分支，原 `GROUND_WALK_SPEED` 常量删除 | ✅ 实测 6.00 / 12.00 m/s（按钳制 dt 计），⇧ 快走 ≈ ×2 |
| 新增「松油回落」：松开油门后的掉速半衰期，默认 1.0s（旧版写死 0.22s） | `main.js` `throttleDrop`、`thrLam` | ✅ 满油 ×2.19 松手后：0.5s ×1.83、1s ×1.59、3s ×1.15；调到 0.2s 时 1s ×1.04 |

验证（headless CDP，1280×800，`?v=20261120m`）：

| 检查 | 结果 |
|---|---|
| 手感子页 | air 15 行（高度 3 / 速度 4 / 转向 5 / 俯冲 3）、ground 3 行（走路 1 / 起降 2）、lens 9 行（镜头 4 / 范围 5） |
| 走路速度 | `walkSpeed=6` → 6.00 m/s；`12` → 12.00 m/s；`⇧` 快走 9.47 m/s（受台面边界截断） |
| 松油回落 | 默认档 1s ×1.586、3s ×1.147；0.2s 档 1s ×1.035（与旧版急刹一致） |
| 标题/构建号 | 标题无 build 号；`main.js?v=20261120m` |
| 无运行时异常 | ✅（仅 `favicon.ico` 404，旧有） |

## 上上上轮（build `20261120l`）：机位预设落盘 + 起飞放慢 + 标题去 build 号

| 项 | 位置 | 状态 |
|---|---|---|
| 标题里不再外露 `build …`（构建号只留在 `main.js?v=` 上做缓存击穿） | `index.html` `.hud-title .idx`、删 `.build` 三条样式 | ✅ DOM 里 `.hud-title .build` 数量 0；移动端标题仍是两行（kicker 高 11px） |
| 机位角度拆两层：`viewYaw` 是设置页预设（落盘 `ghibli-ride.view.v1`），`viewYawOff` 是拖拽/双指临时偏移（不落盘） | `main.js` 机位控制器（1812 起）、`ride:view`、拖拽/双指、`R` | ✅ 选「右侧方」→ `yaw 1.374`；拖 120px 后 `yaw 1.374 / off 0.60`；`O`→`I` 后仍是 1.374；刷新后 `1.374 / 0` |
| 预设角只能从设置页改：拖拽/双指只加偏移，`R` 只清偏移和俯仰 | 同上 | ✅ 外部操作不改 `viewYaw`，也不写 localStorage；高亮按预设点亮 |
| 起飞时长改按 `restLen / (0.4 × takeoffSpeed)`，下限 5.5s（默认 80 → 约 10s） | `startTakeoff` | ✅ 实测 9.8s（旧版 3.96s），峰值垂直 35.5 m/s、平均 18.1 m/s（旧版峰值 93 m/s） |
| 起飞前 18% 弧长加 soft-in（速度从 0 拉到匀速），离地不再一帧满速直上 | `main.js` ascend 分支 `RAMP` | ✅ 前 1s 几乎不离台，之后稳步爬升 |
| 起飞挂距按**爬升高度**从 24m 拉到 40m（矮处起飞由末段进度补足），不再一半航程就退到底 | 相机 `backLift` | ✅ 挂距 29.7 → 42.7 摊在 9.8s 里；进 air 那一帧连续 |
| 起飞全程保持设置里的机位角 | `viewYaw` 合成应用 | ✅ 预设「右侧方」下起飞全程 `viewYaw` 恒为 1.374 |
| 设置页视角说明 / README 同步 | `index.html` `.sound-note`、`README.md` | ✅ 写明「刷新后仍记得 / 拖动只临时环顾」 |

验证（headless CDP，1280×800，`?v=20261120l`）：

| 检查 | 结果 |
|---|---|
| 截图确定性 | `?shot&t=6` 两次 sha1 一致（`f879ce638c`） |
| 视角记忆 | 设置选右侧方 → 拖拽 → 自由 → 跟回 → 刷新：`yaw` 始终 1.374，刷新后偏移归零 |
| 起飞手感 | 9.8s / 591 帧；峰值垂直 35.5 m/s（y≈200）、平均 18.1 m/s；挂距 29.7 → 42.7 连续 |
| 起飞构图 | 1/3/6/9s 四帧截图：机位按预设从右侧跟，无院墙穿插 |
| 标题 | 桌面与 390×844 移动端均无 build 号，kicker 单行 |
| 无运行时异常 | ✅（仅 `favicon.ico` 404，旧有） |

## 上上上上轮（build `20261120k`）：HUD 收敛 + 落地走路

| 项 | 位置 | 状态 |
|---|---|---|
| 配乐按钮从右上动作行下线（设置页「背景音乐」开关与 `M` 键保留） | `index.html` `#bgm-btn` 删除；`main.js` 配乐块改 `btn?.` 空安全 | ✅ `M` 实测开/关：`__bgmOn` true→false→true，设置开关同步 |
| 气候胶囊并进右上动作行，放在设置左边；面板从动作行下方展开 | `index.html` `.hud-actions` / `.hud-climate` / `.climate-panel` | ✅ 实测 climate x=1049、settings x=1176，同一行 y≈22 |
| 标题改两行：`GHIBLI RIDE OVER THE CASTLE` / `飞越吉卜力城堡`，删第三行说明 | `index.html` `.hud-title`、`<title>` | ✅ headless 读到 kicker 与 h1，`.hud-title p` 数量为 0 |
| 落地后方向键 = 走路：按**镜头水平方向**移动（W 进画面、D 往右），`⇧` 快走 ×2；鸟身转向走路方向、两腿交替摆 | `main.js` ground 分支 `groundManual` / `groundWalkYaw` / `groundStride` | ✅ W 1.6s 走 4.1m、D 1.2s 走 3.8m；松手 2s 漂移 0.00m |
| 走路边界：台面半径 7.4m（半宽 10.4）、草地绕落点 26m；草地高度逐帧按 `groundAt` 重取 | 同上 `PAD_WALK_R` / `GRASS_WALK_R` | ✅ 台面走不出木板；草坡随地形高高低低 |
| 起飞从站立位置蹿起（汇入点搜索改用鸟当前位置，不用落脚锚点） | `startTakeoff` | ✅ 起飞 0.3s 与站位水平差 0.80m（竖直蹿起，不瞬移） |

验证（headless CDP，1280×800）：

| 检查 | 结果 |
|---|---|
| HUD 几何 | climate `1049..1168`、settings `1176..1256`，同一行 y 22–24；`#bgm-btn` 不存在 |
| 配乐 | `M` 键：`__bgmOn` true → false → true，`window.__sound.bgm` 同步 |
| 落地走路 | `L` 后 6.5–7.0s 进 `ground`；W 4.1m / 1.6s、D 3.8m / 1.2s；松手漂移 0.00m |
| 起飞衔接 | 起飞 0.3s 水平位移 0.80m，从站立处竖直蹿起 |
| 无运行时异常 | ✅（仅 `favicon.ico` 404，旧有） |

## 上上上上上轮（build `20261120j`）：内外双环随机巡航 + 视角方向修正

| 项 | 位置 | 状态 |
|---|---|---|
| 外圈（B 环）：与 A **同方位角、同点序**的 13 个控制点，半径 ×1.2~1.35、高度 +60~70m | `main.js` `routeB` | ✅ 周长 10518m（内圈 8964m），min 净空 143.8m（地形/山体/城堡三层取高） |
| 混合环：控制点原地插值 + 弧长表重算；`w=0/1` 直接返回 `path`/`routeB` | `routeCurveAt(w)` | ✅ w=0 封面帧与原构图逐像素一致；0.5 环最小净空 44.7m（在城堡顶之上） |
| 换环：每 1~3 圈换一条（首段 0.10~0.35 圈），18s smoothstep 过渡（两端导数为零） | `stepRoute` ②③，`ROUTE_MORPH_SEC` | ✅ 两 seed 各 325 个采样点（200ms），`routeW` 单调 0→1，约 18s 走完 |
| 松手选环：按**半径**在内外环之间的位置给概率（不按弧长投影——两环弧长不同步） | `stepRoute` ① | ✅ 远处松手大概率接外圈；`driveLat` 全程 0.0m（环自己挪过来，不是拽鸟） |
| 速度随环：`lapSpeed()` = 当前环周长 / 64s（外圈 164 vs 内圈 140 m/s） | `vDrv` / `speedMps` | ✅ 过渡期随 `routeW` 连续变化，风声/张角跟着走 |
| 起飞衔接也走当前混合环（在远郊落地时不会去搜内圈） | `startTakeoff` | ✅ 最近点搜索 + 160m 汇入都用 `routeCurveAt(routeW)` |
| `?seed=N` 覆盖世界 seed（换圈节奏也由它 fork），默认 1111 | boot options | ✅ 两 seed 65s 航迹最大偏离 163m：都从内环过渡到外环，但起跳时机与相位不同 |
| 五个机位预设重算：默认 0（正后偏右 11°）、正后 -0.197、右侧 1.374、左侧 -1.768、正前 2.944 | `index.html` `data-yaw` | ✅ 实测方位角 169.5° / 189.7° / 92.0° / -91.6° / 0.2°（0=正前，+90=右侧） |
| 自由视野里驾驶键改为**开镜头**：WASD 前后左右、QE 升降、Shift ×3.2 | 机位自由分支 + `driving = air && followCam` | ✅ 相机 y +49.4（E）、W 前移 48m、D 右移 45m；鸟按自动驾驶继续飞 |
| 说明面板 / README / 视角页注释同步新键位 | `index.html` `.help-row` `.sound-note`，`README.md` | ✅ 不再提 ⌥ 必记（⌥ 拖拽仍可用） |

验证（headless CDP，1280×800）：

| 检查 | 结果 |
|---|---|
| 预设方位角 | 默认 169.5°、正后 -170.3°、右侧 92.0°、左侧 -91.6°、正前 0.2°（约定 0=正前、+90=鸟右侧） |
| 自由视野键盘 | E 抬 49.4m、Q 落回、W 前进 48m、D 右移 45m；`followCam=false` 时鸟不受键控 |
| B 环几何 | 周长 10518m；360 采样最小净空 143.8m；最大曲率 0.0217（1/m） |
| 混合环 | w=0.5 周长 9735m，最小净空 44.7m（城堡顶）——不触发 `castleClear` |
| 截图确定性 | `?shot&t=6` 两次 sha256 一致（`3aba8e5…`） |
| `routeW` 过渡 | 两 seed 各自 0→1 单调、smoothstep（~18s）；`driveLat` 全程 0.0m |
| 无 console 错误、无运行时异常 | ✅ |

## 上上上上上上轮（build `20261120i`）：设置三页 + 声音细化 + 截图录屏

> `f` 修设置按钮图标（原为太阳形 → 8 齿齿轮）。
> `g/h` 加设置第三页「视角」（跟随 / 自由 + 五个机位预设）、虚化光圈改按 f 值、
> 自由视野 ⌥ 前后走与横移、点面板外面只收面板、起播那一下点击不再切视角。

| 项 | 位置 | 状态 |
|---|---|---|
| 手感参数并进设置的「手感」页（第二个 tab），删掉右上角独立的「手感」按钮与 `P` 开关 | `index.html` `.set-tabs/.set-pane`，`main.js` `buildTuneInto` / 声音块 `setTab` | ✅ 24 根滑杆 + 说明 + 重置/复制都在页内，超过视口只滚滑杆区 |
| 去掉按钮的焦点环（鼠标点完仍有 `:focus`/`:focus-visible` 描边 = 截图里的双线） | `index.html` `.hud-btn/.sw/.set-tab/range` | ✅ 真实鼠标点击后 `outline: none` |
| 单按 `P` 截图（PNG），`P P` 开始/结束录屏（优先 MP4/H.264，最佳分辨率） | `main.js` 截图/录屏块 + `pipeline.render` 后置钩子 | ✅ 下载走浏览器默认目录；`__capture.last` 暴露产物 |
| 录屏分辨率 = canvas 绘制缓冲原尺寸（DPR × 窗口），码率按像素数 12~40 Mbps | `startRec` | ✅ headless 实测 1280×713 MP4，5.8MB |
| 水面流水声：脚下 `heightAt < -2` 且低空时淡入，带 1.6Hz 慢起伏 | `main.js` 环境音块 `waterBP/waterGain/waterBody` | ✅ 20m 高度增益 0.39，140m ≈ 0.03 |
| 风声阵性：两路互不成倍数的慢正弦相乘，低谷 0.1 | 环境音 10Hz tick `gust` | ✅ 实测 14s 采样在 0.047~0.309 之间起伏 |
| 「虚化光圈」手感项按摄影 f 值给（f/1 ~ f/22，默认 f/2.8），强度 ∝ 1/N | `TUNE_SPEC.aperture` + `fmt`，机位景深段 | ✅ f/2.8 → 3.6e-6（原标定档），f/1 → 1.0e-5，f/22 → 4.6e-7 |
| 设置第三页「视角」：跟随 / 自由模式 + 五个机位预设（默认右后、正后、左右侧、正前） | `index.html` `.set-pane-view`，`main.js` `syncView` / `ride:view` | ✅ 点预设 = 跟回 + 设 `viewYaw`，拖动环顾后自动熄灭选择 |
| 自由视野里 ⌥ + 拖拽 / ⌥ + 双指前后走、左右横移 | 机位控制器 `_panF` + pointermove / wheel 的 alt 分支 | ✅ 实测机位位移，视角不转 |
| 点设置面板外面只收面板，不漏到画布（否则顺带把镜头摘成自由视野） | 声音块 `outsideSwallow`（document 捕获阶段） | ✅ 面板收起，`followCam` 与机位不变 |
| 进页第一下点击（给配乐放行）不再切视角 | `audioWakeGate` + 画布 `wakeSwallow` | ✅ 首点后 `bgm=true`、`followCam` 仍为 true |
| 设置按钮图标：太阳形 → 8 齿齿轮 | `index.html` `#settings-btn` | ✅ 15px 描边下齿形与内孔可辨 |
| 起飞放慢：默认 `takeoffSpeed 140 → 80`、时长下限 3.4s、机位混合摊到 55% 航程 | `TUNE_DEF` / `startTakeoff` / ascend `restW` | ✅ 全程约 4s，不再「瞬间腾空 + 镜头猛拉远」 |
| 收翼姿态：由「下垂摊在地上」改成「沿体侧抬起收进背线」 | `main.js` 翅膀段 `rotation.y/z` | ✅ 落草/落台都能看见身体和腿，翅膀不再被盖住 |
| 配乐默认开：`bgm` 存储升 v2，迁移时不再继承旧的「关」（v1 把按钮临时关也持久化了） | `main.js` 声音设置块 | ✅ v1 `bgm:false` → v2 `bgm:true`，音量保留 |

验证（headless CDP，1280×800）：

| 检查 | 结果 |
|---|---|
| 设置 tab | 声音页高 283；手感页 26 行，面板 619、内滚 686→468 |
| 光圈（f 值） | f/2.8 → `3.600e-6`；f/1 → `1.008e-5`；f/22 → `4.582e-7` |
| 视角页 | 正前方 → `viewYaw 3.816` 且跟回；自由 → `followCam=false` |
| ⌥ 手势 | ⌥+双指上下/左右各 4 格：机位分别前移 768m、右移 768m；⌥+拖拽同效 |
| 外点收起 | 面板 `hidden`，`followCam` 与机位逐位不变 |
| 首点放行 | 首点后 `bgm aria-pressed=true`、`followCam=true`；第二次点空白才切自由 |
| `P` | `ghibli-ride-….png`，约 1.8MB |
| `P P` 开始/结束 | `recording=true` → `false`，产物 `ghibli-ride-….mp4`，1280×713，约 5.8MB |
| 水声 | 湖面 20m：water 0.39 / body 0.29；140m：0.03 / 0.02 |
| 阵风 | `windMid` 14 次采样 0.047~0.309，有明显起落 |
| 起飞 | `restDur 4.0s`，`restPhase` 4.1s 后回 `air` |
| 焦点环 | 鼠标点设置：`:focus=true`、`outline: none` |
| 旧存储迁移 | v1 `{bgm:false,bgmVol:0.8}` → v2 `{bgm:true,bgmVol:0.8}` |
| 无 console 错误、无运行时异常 | ✅ |

## 上一轮（build `20261120d`）：就地落脚 + 面板高亮 + 驾驶不跟回

| 项 | 位置 | 状态 |
|---|---|---|
| 手感 / 设置面板打开时图标高亮（暖色实心 + `aria-expanded`） | `index.html` `.hud-btn.is-active`，`main.js` `toggleTune` / 声音 `toggle` | ✅ 高亮统一从面板 `hidden` 推导，Esc / 点外 / 互斥收起都回写 |
| 自由视野下驾驶键不再强制跟回：Space / 方向键 / `⌘`+双指三处去掉 `setFollow` | `main.js` keydown / wheel | ✅ 驾驶门槛改为只看 `restPhase === 'air'` |
| 就地落脚：压到下降限位后按 `L`，在脚下收翅落地（不再拉出去绕 20 秒） | `main.js` `startLand` / `buildDropRoute` | ✅ 判据是「最近 1.5s 到过限位」（`floorT`），远郊 `castleLim` 限位同样算 |
| 落点前移 12~45m：垂直末段切线会让姿态基向量退化 | `buildDropRoute` | ✅ 末段倾角 60°~70°，往机头方向收翅 |
| 水面 / 城堡建筑上不落脚，回起降架走环绕进场 | `startLand` | ✅ 湖盆 `heightAt < 0`、`castleTopAt` 包围盒命中 |
| 就地站立的朝向 / 呼吸 / 机位高度闸 | `main.js` ground 分支、`groundBaseY` | ✅ 站在 `groundAnchor` 不散步（坡地会穿土） |
| 机位不许埋进实体：低于 `groundAt` 沿「鸟→机位」连线二分收回 | `main.js` 机位段 | ✅ 落在院墙根不再整屏墨紫 |
| QA 状态：`groundFree` / `clearance` / `anchor` | `state()` | ✅ |

验证（headless CDP，1280×800）：

| 检查 | 结果 |
|---|---|
| 自由视野按 `W` | 速度 140 → 198 m/s，`followCam` 保持 `false`（不再顺手跟回） |
| 按住 `Q` 压到限位（`driveLift −40` / `downLim 40`）后按 `L` | `restPhase=descend`、`groundFree=true`、时长 2.3s |
| 触地 | `restPhase=ground`、`clearance≈1.63`（= 站位离地 1.62）、鸟停在落点 |
| 按 `T` | 回到 `air`，`groundFree=false`，爬回航线 |
| 巡航帧 `t=6` 回归 | 构图与改动前一致 |
| 无 console 错误、无运行时异常 | ✅ |

## 上一轮（build `20261120c`）：HUD 收口 + 声音设置 + 自由视野手势

| 项 | 位置 | 状态 |
|---|---|---|
| 操作说明收成 i 图标，点击/悬停展开分组多行面板（驾驶/视角/起降/气候/面板） | `index.html` `.hud-helpbar` / `.help-panel`，`main.js` 末尾 | ✅ 悬停开、点击固定、Esc / 点外收 |
| 起降按钮移到右下 i 图标左边，文案缩成 2 字（降落/起飞） | `index.html` / `main.js` `setRest` | ✅ |
| 配乐按钮去掉「· 开 / · 关 / 点开配乐」后缀，状态只由图标与 `aria-pressed` 表达 | `main.js` 配乐段 `setLive` | ✅ 喇叭仍会在未出声时呼吸 |
| 右上新增「设置」齿轮：声音总开关 / 背景音乐 / 环境音 + 音乐音量 / 环境音量 | `index.html` `.sound-panel`，`main.js` 声音设置块 | ✅ 默认全开，localStorage `ghibli-ride.sound.v1` |
| 环境音与配乐解耦：各留自己的开关，总开关一票否决 | `main.js` 环境音块读 `window.__sound` | ✅ 可只留风、也可只留音乐 |
| 环境音量与手感面板的 `ambience` 同源 | `window.__tuning.set`（`applyTune`） | ✅ 两边滑杆互相同步 |
| 修复：自由视野（视角不跟大鸟）下 ⌘+双指手势按了没反应 | `main.js` wheel 的 `metaKey` 分支 | ✅ 门槛去掉 `followCam`（d 版进一步去掉「先跟回」） |
| 美术基线与待修清单 | `ART.md`（新建） | ✅ 8 帧路径 + 6 项问题 + 顺序 + 验收口径 |

验证（headless CDP，1280×800 与 390×844 两档）：

| 检查 | 结果 |
|---|---|
| 按钮文案 | `#land-btn` = 降落、`#bgm-btn` = 配乐 |
| 说明面板 | 悬停打开；点击固定、再点关闭；7 行键盘条目在触屏断点隐藏 |
| 设置面板 | 打开时收起手感/气候面板；总开关关 → 环境音 master = 0 |
| 环境音量 20% | `__sound.ambVol = 0.2`、`__tuning.ambience = 0.2`、读数 20% |
| 背景音乐开关 | `__sound.bgm = false`、按钮 `aria-pressed=false`，文案仍是「配乐」 |
| 自由视野 + ⌘ 滚轮 | `followCam` false → true，`driveLift` 0 → −80（手势真的生效） |
| 无 console 错误、无运行时异常 | ✅ |

## 历史阶段：环境音（build `20261120b`）

之前**只有 BGM 与起降 cue，没有任何环境音**——飞行时听不到风，雨雪也没有声音。

| 项 | 位置 | 状态 |
|---|---|---|
| 风声三层（中频带通 / 低频褐噪 / 高频细嘶） | `main.js` 末尾环境音块 | ✅ 音量与带通中心频率跟空速 |
| 雨声 / 雪声 | 同上，取 `climate.params.rain / snowfall` | ✅ 随气候切换 |
| 手势解锁 + 切后台挂起 | 同上，`AudioContext` 在图内合成，不新增音频文件 | ✅ 只有 `state === 'running'` 才摘监听（wheel 不算激活） |
| 总开关跟 M / 配乐按钮 | `window.__bgmOn`（getter 读 `want`，不是 `live`） | ✅ 关配乐时环境音一起停；BGM 被拦也不影响环境音 |
| 手感面板新增「声音 · 环境音」 | `main.js` `TUNE_SPEC` / `TUNE_DEF`（`ambience: 0.55`） | ✅ 0 = 只留配乐 |
| QA 把手 | `window.__ambience.{build,state,levels}`；`state().speed` | ✅ 供 headless 验增益 |

验证（headless CDP，真手势解锁 + 焦点/生命周期拉活）：

| 场景 | master | windMid | windLow | windHigh | 带通 | rain |
|---|---|---|---|---|---|---|
| 巡航 140 m/s | 0.245 | 0.454 | 0.681 | 0.139 | 472 Hz | 0 |
| 按住 W（308 m/s） | 0.247 | 0.998 | 0.999 | 0.558 | 898 Hz | 0 |
| 切雨 | 0.247 | 0.713 | 0.990 | 0.234 | 497 Hz | 0.477 |
| 关配乐 | →0 | — | — | — | — | — |

`node --check` 通过，无 console 错误、无运行时异常。

## 历史阶段：手感 + 气候系统（build `20261120a`）

- 仓库根：`/Users/baoxiehao/Workspace/Creation/ghibli-ride`（main）
- 预览：`python3 -m http.server 8893 --bind 0.0.0.0` →
  `http://127.0.0.1:8893/index.html` /
  `http://192.168.31.166:8893/index.html`
- 免构建：改 `main.js` 必须同时递增 `index.html` 里 `build …` 与 `main.js?v=…`
  （静态服务只发 Last-Modified，module 会被启发式缓存）

## 本轮（2026-11-19）改动清单

| 项 | 位置 | 状态 |
|---|---|---|
| 起飞蓝屏（画布整屏墨紫） | `main.js` 描边材质近裁 + 起飞段机位留院 | ✅ 已验证 |
| 手感参数面板（18 项，P 键） | `main.js` `TUNE_SPEC` / `buildTunePanel` | ✅ 已提交 `4ffe60b` + 本轮的说明行与俯冲提速 |
| 触控板四向手势（⌘+双指） | `main.js` wheel 分支 | ✅ 已提交 `4ffe60b` |
| 标题搬左上、场景索引入动作行 | `index.html` | ✅ 本轮 |
| 动作行图标 emoji → 描边 SVG | `index.html` | ✅ 本轮 |
| 配乐开关显式态 + 点击必有回音 | `index.html` / `main.js` 配乐段 | ✅ 本轮 |
| 右下操作说明加淡底圆角卡 | `index.html` `.hud-hint` | ✅ 本轮 |
| 配乐「关了再开没声音」（负音量中断淡变） | `main.js` `fadeTo` / `startNow` / 关闭延时 pause | ✅ 本轮，压测 12 组 |
| 长焦端转视野过灵敏 | `main.js` `panGain()` | ✅ 本轮 |
| 俯冲提速归入「俯冲」组、上限 1.5→3 | `main.js` `TUNE_SPEC` | ✅ 本轮 |
| 加速变广角做成滑杆「加速张角」`fovThr` | `main.js` `TUNE_SPEC` + fov 合成行 | ✅ 本轮，19 项 |

## 本轮（build `20261120a`）：合并 `worktree-scene-weather`（季节 / 天气 / 光照）

分支 17 个提交，新增 `climate.js`、`weather-fx.js`、20 套合法预设、`1-4/5/6`
数字键、气候胶囊面板，以及世界着色器的季节分级。冲突 3 个文件，按下面处理：

| 冲突 | 分支侧 | 主干侧 | 合并结果 |
|---|---|---|---|
| `index.html` 动作区 | 旧版单行说明 + 独立「跟回/降落」按钮 | 动作行 + 逐条键位说明 | 保留主干结构；气候胶囊单独挂在动作行下面（74px） |
| `index.html` 样式 | `.hud-climate top:166` / 面板 208 | — | 改成 74 / 118（跟着主干动作行的高 40 走）；窄屏 64 / 108 |
| `main.js` import | `world.js?v=20261119g` | `world.js?v=20261119v` | `v=20261120a`（两边的 world.js 都改过，必须升号） |
| `main.js` 天空日盘 | 大日盘 × `uSunK` | 按真太阳标定的小日盘 | **保留主干的尺寸标定**，逐项再乘 `uSunK` |
| `main.js` 世界构建后 | `climate` 驱动 + `fx` 粒子 | `ridgeAt` / `castleTopAt` / `GROUND_CLEAR` | 两块都在 |
| `docs/toon-ride-lessons.md` | 新增 §13 季节天气 | 追加的手感 / 避让教训 | 教训在前，§13 接在后面 |

另修两处合并后的接缝：

- **面板互斥**：气候面板（top 118）和手感面板（top 70）在同一角，同时开会互盖。
  开气候收手感、开手感收气候；手感面板那条用 `getElementById` 取，避免
  `toggleTune` 定义在前、`const cliPanel` 声明在后的 TDZ 风险。
- **说明行补键位**：`1-4 换季 / 5 天气 / 6 光照` 进 `.hint-kb`；触屏那串加「右上角 气候」。

验证：`node --test tools/climate.test.mjs` 10/10；页面 build `20261120a`，无运行时异常、
无 console.error；切冬→雪生效（地面积雪/冻湖/飘雪，标签 `❄ 冬 · 雪 · 午后`），
`5` 在雪天回落到晴、`6` 切黄金时刻、`2` 回夏；避让与俯冲不受影响
（占位体 (0,0)=322，俯冲 `diveK` 正常爬升）。

## 本轮（build `20261119z`）：自动避让（建筑 / 地形 / 山体）

| 项 | 位置 | 状态 |
|---|---|---|
| 城堡占位体（主堡 + 八座角塔 + 城墙环 + 基座） | `world.js` `castleVolumes` / `castleTopAt(x,z)` | ✅ 占位体读数 (0,0)=322、(70,0)=169、(150,0)=190、(0,300)=∅ |
| 飞行净空三层：山体 `ridgeClear` / 地形 15m / 建筑 `castleClear` | `main.js` 净空块 | ✅ 巡航一圈最大抬升 3.9m（只有城堡那段） |
| 俯冲/下探的地板带上建筑顶 | `main.js` `airLim` 的 `g` | ✅ 掠过主堡时 diveRoom 收成 0 |
| 面板新增「建筑净空」`castleClear`（4~60m，默认 14） | `TUNE_SPEC` 范围组 | ✅ |
| 不穿模验证 | 探针：等鸟飞进占位再按空格 | ✅ 主堡上方最小净空 **11.6m**，全程 >0 |

### 为什么不是「撞了再反弹」

整套避让和山体净空是同一套账：每帧算「脚下这一列有多高的实体」，取三层里
最高的那个 + 各自余量，把鸟**抬到它上面**（往上快 2.6/s、往下慢 0.9/s 的指数
跟随）。硬反弹会把人甩出画面、还会和航线打架；抬升读起来是「气流托着」。
地形和城堡这两层只在 `air` 相位生效——起降是编排好的航线，台面就在院内、
城墙内侧，按「地形 + 15m」抬会把降落顶回去。山体那一层照旧全程有效。

## 上一轮（build `20261119y`）改动清单

| 项 | 位置 | 状态 |
|---|---|---|
| 「俯冲时长感觉没用」：掉高改成算出来的，时长才真的改变俯冲 | `main.js` `diveAngle` / `DIVE_SPLIT` / `diveDropWanted()` | ✅ 见下 |
| 俯冲计时换真实秒（`diveAge`），不再被油门/提速放大 | `main.js` update 包络块 | ✅ 8s 档峰在 4.0s（旧版 2.4s 游戏秒 ≈ 1.2~1.9s 墙钟） |
| 俯冲姿态直接用面板角度，和航迹同一个数 | `main.js` `bird.rotateX` | ✅ 15° 截图复核 |
| ⌘+双指升降「大鸟越来越远、角度没跟上」：去掉 `wheelLiftV` 的双重驱动 | `main.js` wheel 分支 + `liftRate` | ✅ 划 25 格 25m（旧版 230m） |

### 「俯冲时长没用」：参数确实写进去了，是它管的东西不对

实测（真实拖滑杆 + 真实空格）：0.6s 档 0.2s 到峰、0.5s 归零；8s 档 1.2s 到峰、
5.1s 归零——时长**是**生效的，但两档**掉的高度一模一样（约 31m）**。
根因有两条：

1. 掉高被钉成滑杆（默认 34m），包络永远是三角、峰值都是 1，所以时长只让
   **同一个凹陷变慢**；机头又钉死在 20°，8s 档的航迹实际只有 5.7°——读起来是
   「20° 的姿势在平飞」，自然觉得这根滑杆没用。
2. 包络吃的是 `elapsed`（被油门 ×2.2、提速 ×1.55 放大），滑杆上的秒不是墙钟秒。

改法：`俯冲掉高` 换成 `俯冲角度`（4~55°，默认 15°），掉高 = `tan(角度) × 俯冲速度
× 扎下去那半程的秒数`（说明条实时显示），机头压的角度就是这同一个数；包络改成
前一半扎、后一半拉，计时换成真实秒 `diveAge`。实测：0.6s 档掉 15m、8s 档掉
130~190m（受 `diveRoom` 收），8s 档峰精确落在 4.0s。

### ⌘+双指升降：一次滑动被放大了两个数量级

旧版在 wheel 事件里同时做两件事：按增量改 `driveLift`（正确），再把
`deltaY × wheelLift × 60` 累成 `wheelLiftV`（最高 170m/s）当速度**积分回
`driveLift`**（错误，注释里写的是「只喂视线」）。实测划 25 格爬了 230m，
读起来就是「鸟蹿出去、镜头角度没跟上」。

改法：删掉 `wheelLiftV`，高度只按增量走；视线读数改成测**两帧之间的实际高度差**
（`liftRate`，平滑 70ms）。键盘那一路的 `liftRate` 实测就等于 `liftV`
（Q 按住：47/39 → 73/69），两条路这才共用同一套手感。量法必须跨帧——触控板的
增量在 wheel 事件里就写进 `driveLift` 了，在积分块内部量恒为 0。

## 上一轮（build `20261119w`）改动清单

| 项 | 位置 | 状态 |
|---|---|---|
| 聚焦环被浏览器默认蓝边染色 | `index.html` `:focus-visible` 改暖色 + `:focus:not(:focus-visible)` 清默认 | ✅ 实测 computed outline |
| 飞行边界默认 2500 → 2900 | `main.js` `TUNE_DEF.radius` | ✅ 边缘探针 |
| 山体净空「被山托起来」| `main.js` `ridgeAt`（world.js 导出解析圆锥剖面）+ `terrLift` 两本账 | ✅ 塞 520m 实测 y≈520 |
| 俯冲掉高 0~240 / 时长 0.6~8，说明条实时换算前冲距离 | `main.js` `TUNE_SPEC` + `diveInfo()` | ⚠️ 掉高已换成角度，见 build `20261119y` |
| 俯冲不钻地（`diveRoom`） | `main.js` downLim 段 | ✅ 城堡附近 room≈40m |
| 起降速度滑杆 | `TUNE_SPEC.landSpeed / takeoffSpeed`，时长 = 航程 ÷ 速度 | ✅ 70 m/s → 降落 11.7s |
| R = 视角复位（基准变焦 + yaw/pitch 归零 + 跟回） | `main.js` keydown | ✅ 探针复核 |
| M = 配乐开关（自定义事件，避一次按键两处理） | `main.js` `ride:bgm-toggle` | ✅ false→true→false |
| ⌘+双指升降补机位视线读数 `wheelLiftV` | `main.js` wheel 分支 | ⚠️ 该读数同时驱动高度（双重），已换成跨帧实测 `liftRate`，见 `20261119y` |
| P 面板说明条：鼠标离开滑杆即复位 | `main.js` `pointerleave` | ✅ 探针复核 |
| 左上角小字发脏（大模糊光晕） | `index.html` 标题区改紧凑投影 | ✅ |
| **起飞航线重写：去掉 180° 回勾** | `main.js` `TAKEOFF_JOIN_M` + `buildTakeoffRoute` | ✅ 见下 |

### 起飞航线：为什么「拐来拐去」

旧版把航线的**最近点**当汇入点，而那个点就在台面正上方（水平只差 33m），
航线经过那里是横穿院子的——切线指向台面另一侧。于是只能靠最后加一个
「沿航线反方向退 55m」的控制点去凑末端切线，航迹被钩成一个回环：
实测 t≈1.47s 航向从 −44° **一帧翻到 143°**、位置倒退 8m。

改法：汇入点沿航线**再往前 160m**（`TAKEOFF_JOIN_M`，`flightT` 同步多走
160/140 ≈ 1.14s）。台面→汇入点的方向与切线只差 12°，于是三次采样就够：
近乎竖直的蹿升（水平 1.5/4/11/30m 挂在 28/60/96/97% 高度上）→ 压机头 →
最后一段直接铺在切线上（倒数第二点 = 汇入点沿切线后退 50m）。
实测：航向 155°→160°→152°→143° 单调，2.26s 交班给 air 相位时 y/xz/朝向
逐位对齐（机位无甩动，无报错）。

## 起飞蓝屏：定位与修法（可复现）

**现象**：点「起飞」后 0.3～1.0s，画布整屏深紫（约 `rgb(29,6,65)`），伴随闪烁。

**定位**：在页面内逐帧采样画布平均色 + 沿相机六个方向做 raycast。
墨紫 = `INK 0x3a3050`，命中对象是城堡合并网格（包围盒 337×187×337）的
**背面描边壳**。相机在起飞段被「鸟 + 24~40m 外推」带进壳内部
（实测离壳面 0.57m、上方 0.61m 就是壳），六个方向全是描边 → 整屏墨色。

**修法**：
1. `outlineMat.onBeforeCompile` 注入近裁：`vFogDepth < 12.0` 的描边像素 `discard`。
   壳再厚也不会满屏墨；远看时 12m 只是壳的零头，轮廓不变。
2. 起飞段（`restPhase === 'ascend'`）把超出院子的机位半径压到 12%，
   爬到 y 240→285 再放开（`YARD_R = 128`）。机位不再贴墙。

**验证**：同一条逐帧采样脚本，修前可疑帧 26 帧 / 修后 **0 帧**；
起飞截图 `t250/t450/t700` 连续（院内 → 掠过塔顶 → 越出山谷）。

## 配乐「关了再开没声音」：真因与修法（build 20261119t）

**现象**：先把配乐关掉、再点开，按钮变「配乐 · 开」但没有声音；时好时坏。

**真因**：`fadeTo` 用 `k = (now − t0)/ms` 做线性淡变，而 rAF 回调的时间戳是**这一帧的开始
时刻**，可能早于排队时取的 `t0` → `k` 为负 → 音量算成 `−0.000025` → 赋给 `volume` 抛
`IndexSizeError`。异常在 rAF 回调里抛出，这一道淡变当场中断、不再排下一帧，元素永远停在
0 音量（再开正是一段 0 → 0.025 的淡入，第一帧就死）。所以是间歇复现，取决于帧时间戳。

**修法**：`k` 与结果都夹到 `[0,1]`；`ms<=0` 直接落值（`stopCues(0)` 会 `0/0=NaN`）；
关闭后延时 pause 的守卫加 `!want`（0.47s 内再点开会把刚 play 的元素按死）；
`startNow(fadeMs, floor)`：用户亲手点的「开」至少到 `PEAK*0.5`，不被起降 ducking 压成 0.025。

**验证**：12 组开关（120/260/480/900/2000ms 连点 × air/descend/ground/ascend）全部
`vol 0.5`（air）或 `0.25`（其余相位）、`paused=false`、无异常。

## 本轮另两项手感调整

- **长焦转视野**：拖拽 / 双指转视野的步长原来是常数，收到 fov 8° 时一次挥手等于三个屏。
  改成乘 `clamp(camera.fov / fovBase, 0.22, 1)`（只降不升，广角端不变）。实测同样横扫
  200 delta：fov 50 转 0.44rad，fov 8 转 0.097rad（0.22 倍 == 下限）。
- **参数面板**：`diveBoost` 从「速度」移进「俯冲」组并放宽到 3×；
  新增 `fovThr`「加速张角」（0~40°，默认 16°），斜率按比例缩放。实测满油门：
  16° → fov 58.4（与改前一致）、0° → 50.0、40° → 71.0。面板 19 行。

## 已验证的事实（本轮实测，非推断）

- 起飞帧率：5s 内 282 帧，>34ms 的卡顿帧 1 个（36ms），无异常日志。
- 配乐真实点击（CDP `Input.dispatchMouseEvent`，有 user activation）：
  `点开配乐 → 配乐 · 开（实心 rgb(241,226,193)，volume 0.5）→ 配乐 · 关（paused，volume 0）`。
  注：`element.click()` 无 user activation，Chrome 会拒 `play()`——这条路只能验状态机，
  不能验出声。
- 动作行布局：桌面 1180 宽 → 行宽 422（场景索引 106 / 降落 106 / 配乐 106 / 手感 80）；
  落地后按钮变「起飞」并换上向上箭头。
- 操作说明卡：`max-width: min(720px, 74vw)`，`rgba(10,11,14,0.32)`，圆角 16px。

## 已知不足 / 下一步

- 描边近裁是全局行为：贴脸时描边消失（近山飞掠时轮廓会短暂断掉），
  目前判断可接受，若用户觉得跳，再按部件尺寸给每个壳独立的近裁半径。
- 起飞段机位收在院子里是构图妥协：塔楼多的时候画面偏「贴着建筑上升」，
  若要走「一镜拉远」，需要单独设计一条导演机位，而不是现在的「鸟 + 偏移」。
- 自由机位里相机贴山仍可能穿进描边壳的厚壳段（近裁已兜底，但视觉上是「看不到轮廓」）。
- `docs/toon-ride-lessons.md` 需要继续跟随本轮补三条：描边近裁、起飞机位留院、HUD 开关态。

## SPEC 索引

| 主题 | 文档 |
|---|---|
| 场景与手感（卡通管线、驾驶、机位、避让） | `docs/toon-ride-lessons.md` |
| 季节 / 天气 / 光照（设计规格） | `docs/ITERATION_SPEC.md` |
| 季节 / 天气 / 光照（实现计划与验收） | `docs/seasons-weather-plan.md` |
| 渲染管线通用踩坑（跨场景复用） | `docs/00-render-pipeline-traps.md` |
