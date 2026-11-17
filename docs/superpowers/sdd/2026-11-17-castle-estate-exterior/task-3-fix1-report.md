# Task 3 fix round 1 — 报告

HEAD 起点 `1230d0d`，分支 `feat/castle-estate`。按 brief 逐条改了 5 处，数值未改。

## 改动清单

- **A（estate.js `buildRetainingWalls` / `edgeWall`）**：墙基采样点从轮廓边线 `(mx,my)` 改为轮廓外 2m 的 `(nx,ny)`（左 `x=-2`、右 `x=SITE.w+2`、上 `y=-2`、下 `y=SITE.d+2`），再减 1.0。四处外墙因此能读到填方外侧的真实地面。
- **B（world.js 地形网格）**：import 补 `estateContains, worldToSite, terraceHeightAt`；极坐标顶点循环里 `heightAt` 之后，若 `estateContains(x,z)` 则压到 `terraceHeightAt(worldToSite(x,z).y) - 0.5`。`heightAt` 本身未改。
- **C（estate.js `buildTerraceStairs`）**：踏步由 0.5m 薄板改为从 `s.h1 - 0.4` 到踏步顶的实心箱体。
- **D（estate.js 收尾）**：`H.finish` 之后把 batch 几何 `translate(0,-118,0)`、重算包围球、`mesh.position.y = 118`，消除描边壳按绝对标高缩放产生的约 0.19m 上抬。
- **E（estate.js `buildGates`）**：主门删掉两块 `archGeo`，改为 `archRing(55, 129.9, 6.4, 0.45, 1.0, -0.15, P.trim, 9)` 楔形拱石环，洞口通透；左服务门删掉 `archGeo`，改为木过梁 `boxL(1.2,0.45,5.6,0,120.5,129,P.barkDark)`（平口门）；右车行口未动。

构建号保持 `20261130j`。仅提交 `estate.js`、`world.js`。

## 测试

`npm test`：**33/33 pass**（含 10 个 estate 单测）。

## 截图核对（全部实跑，`SHOT_BASE=http://localhost:8901`）

brief 指定的四张在 `/tmp/estate-qa/`：

- `fix1-court.png`：前景院铺是米黄/象牙色，不再是墨蓝，D 生效。视图被院内一棵世界树树冠挡住大半；可见到的院面与挡土墙、台阶没有绿色地形穿出。
- `fix1-overview.png`：远眺庄园，四周外墙的米黄墙面一直落到坡面草地，没有悬空段。
- `fix1-gate.png`：**这张 pose 实际框不住主门**——相机在庄园北侧 95m、下方是镇子的房屋和树，庄园顶墙只在画面中部露出一线，主门不可辨。已用近景补拍验证（见下）。
- `fix1-service.png`：下层院子铺装/砾石路是米黄，正常；近景外墙墙面落地。该 pose 朝北看 x≈55，右侧 x=110 的车行口不在框内，车行口另拍验证。

补充近景 / 诊断截图（同一服务，临时 eval 文件 `/tmp/estate-qa/diag-cam.js`）：

- `/tmp/estate-qa/diag-gateOut.png`、`diag-gateOutLow.png`：主门洞完全透空，能透过拱看到里面的台地和木门扇；拱石环楔块清晰，拱顶与门墩压顶齐平，侧面对得上。
- `/tmp/estate-qa/only-gateOut.png`、`only-gateClose.png`（只显示庄园、隐藏世界其他 mesh）：主门是自由站立的拱环，洞口透空，两侧木门扇为开启状态（侧看是两根门板边），拱环与门墩、压顶齐平。
- `/tmp/estate-qa/only-serviceDoor.png`：左服务门是木过梁平口门，洞内能看到砾石路一直通往上层台阶，无封死板。
- `/tmp/estate-qa/only-vehicleGate.png`：右车行口木梁 + 通透洞口。
- `/tmp/estate-qa/only-court.png`、`only-stairsA.png`、`only-stairsB.png`：院铺米黄；上下两级台阶都是实心踏步，侧面可见连续实体，底下无悬空、无绿色地形楔形穿出；地形完全压在台板以下。
- `/tmp/estate-qa/diag-northOutside.png`、`westOutsideMid.png`、`eastOutsideMid.png`、`southOutsideMid.png`：四面外墙逐面看，墙脚都被地形草坡遮住/落地，没有可见缝隙。
- `/tmp/estate-qa/fix1-aerial.png` + `aerial-crop.png`：斜俯视下边界墙，墙面直落草地，墙脚接地。

## 新发现的问题（未改，超出 brief 范围）

1. **世界侧散布物侵入庄园内部**（pre-existing，非本轮改动引入）：`world.js` 里林树的 `putTree`、田边树篱（`hedge` 的 wall）、坡面灌木/草垛散布都只用了林地噪声/半径判据，没有 `estateAt`/`estateContains` 排除。截图里能看到：
   - 绿篱（深绿长条 + 描边）横穿中、下层院子甚至压过砾石路；用 `hideEstate=1` 隐藏庄园后这些绿条仍在（`/tmp/estate-qa/diag-service-noestate.png`），确认是世界几何不是地形。
   - 林树直接长在院内（中庭、台阶旁），`diag-stairsA.png` 里一棵树冠挡住半边台阶；`diag-topdown-noestate.png` 同样证明隐藏庄园后树还在。
   - 草垛（棕色锥体）立在台阶边（`diag-stairsA.png`）。
   这些会明显影响庄园观感。按 brief「只改点名代码」未动 world.js 的散布逻辑。
2. **brief 里的 `pose=gate` 不可用**：视线上全是山下镇子的房屋和树，主门几乎不可见，建议换 pose 或加近景 gate 视角做验收。
3. 主门改成拱环后，拱肩（拱环与两侧墙顶之间的三角区）是透空的，能看到天空。这是「只放环、不补拱肩」的直接结果，brief 没要求补，视觉上可读成独立拱门；仅记录，未改。（修复轮 2 已按控制器要求补实，见下节。）

## 修复轮 2

按控制器给的代码原样在 `buildGates` 的 `archRing(...)` 之后、木门扇之前插入拱肩填充：以环外缘 `R_OUT = 3.65` 为边界，从 `SPRING = 129.9` 起分 4 条 0.85m 高的石带填到 133.35，左右两肩各一块 `P.stoneWarm` 箱体（`z = -0.15`，与拱环同平面）。数值未改动。

- `npm test`：33/33 pass。
- `SHOT_BASE=http://localhost:8901 node tools/shot.mjs "index.html?shot=1&pose=gate" /tmp/estate-qa/fix2-gate.png --t=6 --evalFile=tools/estate-cam.js`：**新 gate 机位仍然被挡**——相机 `(55,-52) h=149` 正好落在一栋镇屋的红色屋顶里，整帧几乎全是屋顶，看不到主门（eval 返回 `pose: "gate"`，确认用的是新机位）。该文件是控制器改的，未 add。
- 自定近景补拍（`/tmp/estate-qa/diag-cam.js`，同样 8901）：
  - `fix2-gateOut.png`（院外 `(55,-22) h=131` 看向 `(55,8) h=130`）：拱石环两侧到门墩压顶之间已是实心石面，左右拱肩均无天空透出；拱洞仍透空，能看到里面的院面/草坡与木门扇。
  - `fix2-only-gateOut.png` / `fix2-gate-crop.png`（只显示庄园，隐藏世界其他 mesh，便于排除遮挡）：拱肩填充与环外缘贴合，逐条石带边界可见轻微台阶状，但不露天空；拱环与两侧门墩、压顶齐平。
  - `fix2-only-gateClose.png`（院内 `(55,18) h=133` 往外看）：从院里看拱肩同样是实的，拱洞透空可见外侧台阶与天空，木门扇立在洞口两侧。
- 结论：拱肩补实、拱洞保持通透的目标达到；控制器的新 `pose=gate` 机位不可用这个问题仍存在。

## 修复轮 3

两处公式错误 + 三处小修，均按控制器给的值/写法：

- **A（world.js 地形网格）**：`estateContains` 分支里，先按 `terraceHeightAt(sy)` 取台地标高，再把边界上方 8m（约一格径距）内的顶点提前压到低一级台地：`sy∈(34,42)` 压到 124.5、`sy∈(89,97)` 压到 118，最后统一 `-0.5`。这样跨格插值的 3~4m 斜坡只发生在台板盖住的范围内，低侧台板上不再有地形鼓包。`heightAt` 语义未动。
- **B（estate.js `edgeWall`）**：`cuts` 增加 `...(axis === 'z' ? [42, 97] : [])`，让左右侧墙在两级台地分界处断开；分格后加 `if (cb - ca < 0.5) continue;` 防止台地分界与门洞边重合时产生零长墙段。
- **C（estate.js 主门拱肩）**：`half` 由 `(yc - SPRING)` 改为 `(b1 - SPRING)`，按石带顶边取环外缘半宽。原先按带中心取宽，带顶两侧各留一条三角天空缝。
- **D（注释/数值）**：下边界矮墙注释 1.1m→1.5m；左服务门注释「4m 洞口」→「6m 切口、净宽 4.6m」；主门洞 `[[52,58]]`→`[[51.8,58.2]]`，与拱肩填充起点 51.8 / 58.2 对齐。

### 测试

`npm test`：**33/33 pass**。

### 截图核对（世界地形可见，`SHOT_BASE=http://localhost:8901`）

- `/tmp/estate-qa/fix3-wall97b.png`（下层台地 `(30,114) h=120.5` 看向 ly=97 墙）：墙基直接坐在平整台板上，台板与墙面之间没有绿色斜坡；墙顶压顶石连续。
- `/tmp/estate-qa/fix3-wall97a.png`（`(78,116) h=120.5`）：同一面墙另一段，墙基与草地是水平的，无鼓包。
- `/tmp/estate-qa/fix3-wall97wide.png`（75° 广角）：整条 6.5m 挡土墙横向贯通，上下层高差清晰，无绿色楔形穿出。
- `/tmp/estate-qa/fix3-wall42b.png`（中层台地 `(28,58) h=126.5` 看向 ly=42 墙）：4m 墙墙基落在平地上，上方是城堡，同样没有斜坡穿台。
- `/tmp/estate-qa/fix3-leftWallLow.png` / `fix3-rightWallLow.png`：左右侧墙在 ly=97 分界处是干净的垂直错台，墙顶标高随台地跳变，无缺口、无悬空段。
- `/tmp/estate-qa/fix3-leftWallHigh.png`：左侧墙在 ly=42 分界处同样连续，上下两段接得上。
- `/tmp/estate-qa/fix3-overview.png`（`?pose=overview`）：整体看两侧院墙沿台地逐级下降，约 ly 39–47、94–102 处没有断口。
- `/tmp/estate-qa/fix3-service.png`（`?pose=service`）：从中层院子朝下看，ly=97 挡土墙与侧墙交接处连续；该机位下方仍有世界树冠遮挡（见下）。
- `/tmp/estate-qa/fix3-gateOut.png`（院外 `(55,-22) h=131`）：拱肩石带现在从起拱线一直填到门墩压顶，环两侧不再有三角天空缝；拱洞本身仍透空，能看见里面。
- 未能取到可用画面的机位：`wall42a`、`wall42wide`、`rightWallHigh`（相机落进树冠/镇屋，画面被挡），已用镜像侧 `wall42b`、`leftWallHigh`、`wall97b` 覆盖同一面墙。

### 遗留

- 控制器的新 `?pose=gate`（`(55,-52) h=149`）仍然落在镇屋屋顶里，主门不可见；本次主门验收改用自定近景机位。
- world 侧林树/绿篱/草垛侵入庄园内部的问题仍在（pre-existing，超出 brief）。
