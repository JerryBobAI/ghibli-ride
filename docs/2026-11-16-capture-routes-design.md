# 精选路线 10 秒成片 · 设计文档

日期：2026-11-16  
状态：已实现，构图与录音链路已验收；成片时长、真机音轨与锁屏恢复需真机复核（见「边界与已知限制」）

## 目标

在设置面板里提供最多 10 条精选巡航路线。点击任意一条后：

1. 用 3 秒倒计时做准备；
2. 自动瞬移到路线起点前 3 秒，让录制从设计好的弧段第一帧开始；
3. 录制固定的 10 秒视频；
4. 在路线预设的高光时刻抓一张海报帧；
5. 视频与海报帧一起保存，并可通过系统分享面板发到社交平台。

录制期间锁定驾驶与视角输入，保证成片可复现。

## 已确认的产品决策

| 决策 | 选择 |
|---|---|
| 画幅 | 跟随当前屏幕比例，不临时改渲染尺寸 |
| 录制期间操控 | 锁定；只保留取消 / 提前结束 |
| 分享方式 | 系统分享面板 + 保留下载（分享不可用时退回下载提示） |
| 海报帧 | 每条路线预设一个高光时间点，确定性抓取 |

## 路线数据

新增 `src/lib/capture-routes.js`，纯数据模块，不依赖 THREE 或页面状态。

```js
{
  id: 'castle-lift',
  name: '云隙光抬头',
  blurb: '镜头抬向太阳，光扇和云隙铺满上半屏',
  ring: 0,          // 0 城堡草地圈 / 1 湖圈 / 2 大圈
  u: 0.808,         // 录制起点，环上的等弧长比例
  hero: 5.0,        // 海报帧：录制开始后第 5.0 秒
  yaw: -0.197,      // 跟随机位预设角（与设置「视角」页同一套）
  climate: { season: 'autumn', weather: 'clear', light: 'golden' },
}
```

首发八条（`u / yaw / hero` 已按 headless 截图逐条微调）：

| id | 名称 | ring | u | yaw | hero | 气候 |
|---|---|---:|---:|---:|---:|---|
| `castle-lift` | 云隙光抬头 | 0 | 0.808 | -0.197 | 5.0 | 秋 · 晴 · 黄金时刻 |
| `castle-morning` | 晨光绕堡 | 0 | 0.965 | 0 | 4.8 | 夏 · 晴 · 午后 |
| `lake-low` | 湖面低飞 | 1 | 0.52 | 0 | 5.2 | 夏 · 晴 · 午后 |
| `lake-golden` | 金湖回望 | 1 | 0.19 | 1.374 | 4.6 | 秋 · 晴 · 黄金时刻 |
| `castle-rain` | 春雨绕堡 | 0 | 0.95 | 0 | 4.4 | 春 · 雨 · 午后 |
| `outer-ridge` | 湖湾远山 | 2 | 0.06 | 0 | 5.0 | 夏 · 阴 · 午后 |
| `outer-castle` | 远堡湖光 | 2 | 0.44 | 1.374 | 5.4 | 夏 · 晴 · 午后 |
| `winter-loop` | 雪原绕堡 | 0 | 0.25 | 1.374 | 4.8 | 冬 · 晴 · 午后 |

命名以实际画面为准：`outer-ridge` / `outer-castle` 两条大圈航线在高空看湖湾与远堡，不贴着山脚，也不在云海之上，因此用「湖湾远山 / 远堡湖光」而不是最初估计的「山脚穿行 / 云海远堡」。

雨天那条原来是湖圈的 `lake-rain`（春雨掠过），10 秒里整段都在开阔水面上，只有远景缓慢平移，实拍观感太静。改成城堡圈 `castle-rain`（春雨绕堡）：地速从 56 m/s 提到 123 m/s，近处城堡、村道、远湖依次扫过画框，运动感和信息量都上来了。天气与季节不变。

第二轮按帧间像素差 + 逐帧目检又调了两条：

- `lake-golden` 起点 0.14 → 0.19：原起点前 6 秒基本是正后方机位（只看得到尾羽），海报帧 4.6 秒也落在这一段。后移约 3.2 秒后，开场很快转到侧身，4.6 秒的 hero 是「侧身掠过湖岸 + 左侧金色林地」，末帧仍是侧身看湖。
- `winter-loop` 起点 0.34 → 0.25：原末帧镜头翻过雪坡，下半屏被一整块无细节的白雪占满，城堡缩成远处小点。前移约 6 秒后，10 秒结束在雪坡边缘，城堡与雪原仍是主体；开场城堡正对镜头，hero 帧也换成侧身掠过雪林。

其余六条的运动量与构图逐帧确认无需调整；`castle-rain` 的像素差最低是因为雨幕和远景本身变化温和，但城堡由背景推到近景、末帧露出远湖，推进感成立。

约束：

- 最多 10 条，首发 8 条；
- `ring ∈ [0, 2]`，`u ∈ [0, 1)`，`hero ∈ (0, 10)`，`yaw ∈ [-π, π]`；
- `climate` 必须是 `climate.js` 认可的合法组合；
- `id` 唯一，只含小写字母、数字和连字符。

`u`、`yaw`、`hero` 用 headless 截图逐条验收后微调，不靠估计。

## 瞬移

飞行位置是 `flightT` 的纯函数：

```
u = ((flightT / LAP + PHASE) % 1 + 1) % 1
```

所以瞬移只需要：

1. 把 `routeRing` / `routeTarget` 设为路线所在环，清掉换圈过渡（`routeW = 0`、`routeMorphing = false`）；
2. 令 `flightT = ((u0 - PHASE) % 1 + 1) % 1 * LAP`；
3. 把 `routeLegEnd` 推到很远的未来，禁止录制期间自动换圈；
4. 清空驾驶偏移、压坡、升降、收翅、俯冲、盘旋与起降相位，强制回到 `air`；
5. 清掉地形抬升 `terrLift`，避免上一段飞行的净空修正带进新起点；
6. 套用路线的机位预设角与气候（瞬时切换，不播 2.5 秒过渡）。

机位预设只写内存中的 `viewYaw`，**不落盘**；点击路线时会同时快照当前 `viewYaw`、跟随/自由视角状态（相机位置、朝向、变焦）与气候组合，录制结束或取消后瞬时恢复，避免用户回到主界面时发现季节 / 光照 / 相机被上一次成片改掉了。录制本身强制切回跟随视角，自由视野的机位在结束时原样还回。

录制期间 `routeLegEnd` 被推到很远的未来以禁止自动换圈；结束时按正常节奏重新武装，否则这一整场会话里鸟都不会再换环。

## 预滚与倒计时

录制起点 `u0` 是成片第一帧的位置。点击路线时先瞬移到：

```
u_pre = u0 - PRE_ROLL / LAP     // PRE_ROLL = 3 秒
```

3 秒倒计时期间鸟已经沿航线朝起点飞，但画面不会录入。倒计时归零时：

- 把 `flightT` 精确校正到 `u0`（消除掉帧造成的累计误差）；
- 启动 MediaRecorder；
- 10 秒后自动停止。

倒计时覆盖层与结果卡都是 DOM，不进 WebGL 画布，所以不会出现在成片里。

## 录制与锁定

新增 `cineLock`：

- 倒计时开始到录制结束为 `true`；
- 键盘输入在捕获阶段被吞掉（`Cmd/Ctrl/Alt` 组合键放行，浏览器快捷键仍可用）；
- 画布 `pointer-events: none`，触摸手势与点击加速全部失效；
- 自动换圈、盘旋、降落不响应；
- 只保留 `Esc`（取消 / 提前结束）和右上红方块。

复用现有录屏管线：`canvas.captureStream(60)` + `MediaRecorder`，优先 MP4（H.264 + AAC），WebM 兜底，画幅与当前渲染缓冲一致。

声音来源：

- 环境音（风 / 雨雪 / 水声）由 `window.__ambience.captureStream()` 提供一个带音轨的 `MediaStream`；
- BGM 与起降 cue 是 `<audio>` 元素：桌面用 `HTMLMediaElement.captureStream()` 各自复制，iOS / Safari 没有这条 API，改走 `createMediaElementSource` 接进 WebAudio 总线再进录制目的地。

拿到音轨后**新建** `MediaStream([...videoTracks, ...audioTracks])` 交给 `MediaRecorder`，而不是往 `canvas.captureStream()` 的流上事后 `addTrack`——后者在 Safari 上不稳定，可能录成无声。合并失败才退回 `addTrack`。

mime 顺序在有音轨时把**裸 `'video/mp4'`** 排在带 codec 的组合之后：Safari 只接受不带 codecs 的 `video/mp4`，并自带 H.264 + AAC；如果先命中「只有视频编码」的 `avc1` 组合，会录出无声成片。同时显式给 `audioBitsPerSecond: 128000`。

headless 验收（模拟 iOS 删掉 `HTMLMediaElement.prototype.captureStream`）：`MediaRecorder` 收到 `["audio","video"]` 两轨，选中 `video/mp4;codecs=avc1.640028,mp4a.40.2`。

## 海报帧

录制开始后第 `hero` 秒，在 `afterRender` 里同步执行一次 `canvas.toDataURL('image/png')`。这与现有 `P` 截图走同一条路径，能保证抓到的是刚渲染完、尚未被清空的帧。

提前结束且尚未到 `hero` 时不补抓，结果卡注明「未拍到海报帧」。

## 文件与分享

文件名：

```
ghibli-ride-<YYYYMMDD-HHMMSS>-<route-id>.mp4
ghibli-ride-<YYYYMMDD-HHMMSS>-<route-id>.png
```

停止后：

1. **只自动保存视频**；
2. 弹出结果卡，包含路线名、尺寸、体积、`分享`（能力支持时才出现）/ `保存海报帧` / `关闭`。

**海报帧不自动下载**：一次录屏连开两个下载会被 Chrome 的「同一站点多次自动下载」保护当成异动，第二个静默丢弃（macOS Chrome 实测：视频落了盘，PNG 没有，用户以为按钮坏了）。海报帧改为结果卡里的按钮主动保存：

- 有 File System Access API（Chrome 桌面、https 或 localhost）→ 弹系统保存框，一定有结果；
- 没有（Safari、局域网 http）→ 退回 `a[download]` 普通下载。

`分享` 只在 `navigator.canShare({ files })` 为真时显示。**桌面 Chrome / Firefox 没有文件分享面板**（`navigator.share` 存在，但带 `files` 会抛 `NotSupportedError`），这种环境直接不显示按钮，避免「点了没反应」。移动端 Safari / Chrome 支持文件分享，正常显示。

文件名后缀规则：

| 场景 | 文件名 |
|---|---|
| 录制结束自动保存视频 | `<base>.mp4` / `<base>.webm` |
| `保存海报帧` | `<base>-hero.png`，再点依次 `-hero2.png`、`-hero3.png` |
| 分享在真机上抛错时兜底重存 | `<base>-share.mp4`，再点依次 `-share2.mp4` |

结果卡备注写明「视频已存到下载目录：… · 海报帧点『保存海报帧』另存」。

## UI

设置面板「截图」页改名为「录制」，分两组：

- **手动**：现有的「截一张图 / 开始录屏」；
- **精选路线 · 10 秒成片**：路线卡片列表，每张显示名称、亮点说明、气候标签与 `10s` 角标。

点击路线卡后自动收起设置面板。倒计时覆盖层显示路线名、亮点说明、剩余秒数与「取消」。

## 实现位置

| 文件 | 内容 |
|---|---|
| `src/lib/capture-routes.js` | 路线常量、`routeById`、`climateLabel`；冻结只读，不依赖 THREE |
| `tools/capture-routes.test.mjs` | 7 项数据层测试 |
| `main.js` | 瞬移 `enterAirAt`、机位 / 气候快照恢复、倒计时、录制锁定、海报帧、结果卡、系统分享、`__capture.route()` QA 把手 |
| `index.html` | 「录制」页签、路线卡容器、倒计时覆盖层、结果卡、`body.is-cine` 样式 |
| `README.md` | 功能入口与测试命令 |

## 验收

1. **单元测试** `tools/capture-routes.test.mjs`：路线数量、字段合法、id 唯一、气候组合合法、原型链键不误判。`npm test` 17 项全过。
2. **构图验收**：`?route=<id>&t=<秒>` 调试参数，用 `tools/shot.mjs` 对每条路线截 `0s / 5s / 9.9s`（共 24 张），逐条检查并微调 `u / yaw / hero`。八条路线均已在 headless 1280×800 下确认起、中、末三帧构图。
3. **录制验收**：headless 里 `window.__capture.route('castle-lift')` 触发完整流程，确认：
   - 3 秒倒计时结束后才进入 `recording`；
   - 录制期间 `locked === true`，`routeState.phase === 'recording'`；
   - 结束时自动落盘 `.mp4`，文件名带路线 id；结果卡显示尺寸 / 体积，`保存海报帧` 按钮可另存 `.png`；
   - 海报帧是第 5 秒的太阳光扇帧；
   - 结束后视角与气候恢复为录制前的值；
   - 倒计时与录制期间按 `1-4`（季节）、`W`/`Q`（驾驶）均无效果，气候停在路线预设；
   - `Esc` 在倒计时阶段取消、解锁并恢复气候（`summer/clear/afternoon → autumn/clear/golden → summer/clear/afternoon`）；
   - 倒计时期间点透明 HUD 的位置（右下角降落按钮中心）命中 `cine-overlay`，不会触发降落 / 打开面板；
   - 自由视野（`O`）中录制，结束后回到自由机位（`follow-btn.aria-pressed` 仍为 `false`）；
   - 录制中模拟切后台：`lastRoute` 为 `null`、下载目录无新文件、`locked === false`、结果卡不出现。
4. **音频验收**（headless，`--autoplay-policy=no-user-gesture-required`）：BGM 正常起播；`MediaRecorder` 收到 `["audio","video"]` 两轨；暂停 BGM 模拟锁屏后，`pointerdown` 与录制结束事件都能把播放接回来。
5. **回归**：`P` / `P P` 手动截图录屏路径仍可用；设置其他页不受影响。

## 边界与已知限制

- 设备不支持 `captureStream` / `MediaRecorder`：点击路线前提示，不瞬移。
- 录制中切后台：自动取消，避免录出黑帧；取消走 `discard` 分支，**不落盘、不弹结果卡**，界面立即解锁（否则会出现「提示已取消、下载目录里却多一个半截文件」）。
- 取消倒计时不会退回点击前的位置，鸟会停在路线起点前；这是「取消录制」而非「撤销瞬移」。
- 分享面板不可用（桌面 Chrome / Firefox）：`分享` 按钮直接隐藏，只剩 `保存海报帧` 与 `关闭`，不制造死按钮。
- 海报帧需要用户点按钮保存：不再自动下载第二个文件，避免被浏览器的多次自动下载保护静默拦掉。
- 画幅跟随窗口，桌面录出来是横屏；需要竖屏成片时请在手机竖屏下录制。
- **iOS / Safari 没有 `HTMLMediaElement.captureStream`**：BGM 和起降 cue 这两个 `<audio>` 元素无法直接捕获。改为 `createMediaElementSource` 把它们接进 WebAudio 的一条独立总线（同时连扬声器和录制目的地），听到什么就录到什么；不受环境音开关牵连。副作用是元素输出从此走 WebAudio，页面切后台时跟着 AudioContext 一起挂起（原本也会暂停）。
- **手机录完 / 锁屏回来 BGM 会消失**：MediaRecorder 起停、锁屏、切后台都会打断 iOS 的音频会话，`<audio>` 被系统按了暂停，界面却还显示「开」。现在：
  1. `resumeIfInterrupted()` 先恢复 `AudioContext`，BGM 元素被暂停就补 `play()`；不再要求 `live` 为真才动作（之前 `live` 被误置 `false` 后，触摸兜底也随之失效，用户只能手动关开一次）；
  2. 监听 `ride:capture`（录制结束）260ms 后补播一次；
  3. 常驻 `pointerdown` 捕获阶段兜底——切回来第一次触摸就恢复。

  `visibilitychange` 回前台 `play()` 失败时**不再** `setLive(false)`，避免打断「界面显示开、实际已暂停」的自愈链路。headless 已验证：暂停后再派发 `pointerdown` 或 `ride:capture`，元素均恢复播放。
- **headless 录制时长不可作为真机依据**：headless Chrome 的 canvas 合成器约 9.5 fps 出帧，而 MediaRecorder 仍按 1/60 秒逐帧打时间戳，导致 10 秒墙钟录出来只有约 1.5 秒媒体时长。同一现象在手动录屏路径也存在，属于无头合成器的限制，不是路线逻辑问题。真机（有硬件编码、60 fps 合成）需要复核成片时长与音轨；本机 QA 只能验证「计时器在 10 秒停止、产物生成、海报帧正确」。
