# 水下世界融合技术评估（threejs-underwater → ghibli-ride）

> 2026-11-18 · 评估范围：把 `~/Workspace/Creation/threejs-underwater` 的浅海珊瑚礁
> 接进 ghibli-ride，替换 worktree 分支 `worktree-underwater-lake` 里那份效果不达标的
> 湖底世界。本文只做评估，不改代码。

## 结论

**可行，但只能「搬模块」，不能「合仓库」。**

两边的世界尺度、坐标系、渲染外壳完全不同（5km 飞行世界 vs 50m 礁盘，单文件 vs
14 模块），不存在把两个世界放进同一个 `THREE.Scene` 的可能。可行形态是**同一个页面
里两个世界切换**——这个骨架 worktree 分支已经搭好，接线方式可以复用，6886 行的
`underwater.js` 本身可以整体弃用。

三处必须重写，不能搬：

| 组件 | 原因 |
|---|---|
| **外壳**（renderer / splash / 帧循环） | threejs-underwater 自建一套；ghibli-ride 的 `boot.js` 已有探测、降档、录制钩子 |
| **输入与相机** | 事件监听挂在 `window` 上且无解绑，切回飞行会双重响应 |
| **内存策略** | 33M 顶点 / 1.7GB 外部内存，与飞行世界并存是主要风险 |

## 一、资产对照

| | ghibli-ride 主线 | worktree `underwater-lake` | `threejs-underwater` |
|---|---|---|---|
| 代码形态 | `main.js` + `world.js`（136KB） | `underwater.js` **6886 行单文件** | `src/` **13 模块 7896 行** |
| 世界尺度 | 5km 飞行世界 | 湖底（嵌在吉卜力地形里） | 约 50m 礁盘，水面 `y=8.4` |
| 渲染外壳 | `src/lib/pipeline.js`（Uchimura filmic） | 复用 ghibli pipeline，切 `RenderPass` | 自建 `post.js`（ACES + bloom + grain） |
| 相机 | 飞行跟随 + 自由视野 | 自建，借鉴三js工作流 | 轨道 + pan 偏移，WASD 沿视线走 |
| 构建耗时 | 启动约 8.5s（含草叶） | — | 3.1s（优化后） |
| 内存 | 22.5 万实例 / 29MB 顶点 | 小（湖底规模） | **33M 顶点 / 1.7GB 外部内存** |

## 二、模块清单（`threejs-underwater/src/`）

| 文件 | 行数 | 处理 | 说明 |
|---|---|---|---|
| `rng.js` | 45 | 原样搬 | `mulberry32` / `fbm` / `hash21`，与 ghibli 的 RNG 完全独立 |
| `water.js` | 278 | 原样搬 | **核心**：`MEDIA` 逐通道消光 + 解析单次散射 + `farFog`；`shared` 是模块级 uniforms |
| `seabed.js` | 164 | 原样搬 | 自带 `heightAt`，**不依赖** ghibli 的 `world.heightAt` |
| `reefLayout.js` | 445 | 原样搬 | 布点单一事实源，四条程序化段各用独立 RNG 流 |
| `reef.js` | 601 | 原样搬 | `buildReef(scene)`，四档 LOD、顶点游标 `vOff` |
| `bommies.js` | 238 | 原样搬 | `buildBommies(scene, layout)` |
| `corals.js` | 342 | 原样搬 | `buildCorals(scene)` |
| `debris.js` | 399 | 原样搬 | `buildDebris(scene, layout)` |
| `fish.js` | 340 | 原样搬 | `buildFish(scene)` → `{ update(t) }` |
| `lightshafts.js` | 262 | 原样搬 | 光柱 / 粒子 / 太阳光晕，光柱需每帧跟随相机 xz |
| `watersurface.js` | 221 | 原样搬 | 水面 + 背景球，`SURFACE_Y` 与 `MEDIA.farFog` 必须同式 |
| `post.js` | 157 | **改造** | 加 `dispose()`；`setSize` 接 `renderer.getPixelRatio()` |
| `main.js` | 456 | **拆掉重写** | splash / renderer / 相机 / 输入 / 循环全部进适配层 |

`main.js` 里可搬运的纯逻辑：相机轨道模型（约 120 行）、输入映射（约 180 行）、
碰撞钳制（`colonyTopAt`，约 60 行）。splash 与 boot 丢弃。

## 三、适配层设计

新文件建议 `underwater/index.js`（与 `world.js` 平级），对外一个入口：

```js
export function createSeaWorld({ renderer, pipeline, onEnter, onExit }) {
  // 自建 scene + camera（fov 74, near 0.05, far 500）
  // 首次进入时才构建场景（懒建，2.6s），退出时释放
  return {
    get active() {...},
    enter(),            // 过场 + 切渲染路径 + 接管输入
    exit(),             // 交还输入 + 释放 GPU 资源
    update(t, dt),      // shared.uTime / uCamPos / fish / 光柱跟随
    resize(w, h),
    dispose(),          // 页面销毁
  };
}
```

### 渲染路径：两个选项

**选项 1（推荐，第一版）：自建 post**
- 沿用 threejs-underwater 的 `post.js`，保真度最高，参数（exposure 0.95、
  bloom 0.36、sat 1.10、contrast 1.10）是照参考图逐轮标定出来的
- 切换时用 `dive-fade` 的 0.42s 青绿过场遮住色调断层
- 代价：两套 RT 并存（水下 6 个 HalfFloat RT），内存略高；但退出即可释放

**选项 2：接 ghibli pipeline**
- 复用 worktree 的做法：`renderPass.scene / camera` 指向水下场景，
  关闭 DOF，切 bloom 参数
- 优点：一条胶片链，进出水观感连续
- **代价：三维世界的颜色必须重新标定**。`water.js` 的 `MEDIA` 是给 ACES +
  固定 exposure/sat/contrast 调的，换到 Uchimura 曲线下，天空、沙底、珊瑚的
  色值全部漂移，前面 69 个提交的调色成果作废
- 结论：第一版不走这条；若将来要统一外壳，单独开一轮标定

### 世界坐标

水下世界用**独立 scene 的局部坐标**，不塞进 ghibli 的湖心：
- 尺度差两个数量级（50m vs 5km），塞进去反而要处理单位换算
- `seabed.heightAt` 是自足的，不需要 `world.heightAt` / `world.lake`
- worktree 的湖心方案（`lake.x/z` 局部原点）是在地形里挖 24m 坑，代价是
  「从天上能看到坑」；独立 scene 没有这个约束

## 四、内存与销毁清单

**已知量级**（来自 threejs-underwater 实测）：

- 顶点：礁 30M + 杂物 3M ≈ 33M
- 外部内存：1.7GB；JS 堆 8MB
- 构建：2.5s（`?dive` 直达路径 3.1s 总启动）
- GPU 资源：6 个 HalfFloat RenderTarget + 全部 ShaderMaterial

**策略：懒构建 + 退出即释放。**

- 不点「潜入」不占内存
- 退出后飞行世界帧率立刻恢复；再次进入需重建 2.6s（可接受，配过场进度条）
- **禁止**与飞行世界同时常驻：1.7GB + 飞行世界的显存，iOS Safari 必崩

**dispose 必须覆盖**：

```
scene.traverse → geometry.dispose()
                → material.dispose()（ShaderMaterial 无贴图）
post.sceneRT / bloomLevels[0..3] / scratch → dispose()
事件监听 → 全部 removeEventListener（见风险 3）
shared.uTime / uCamPos → 复位（模块级单例，重进不能带旧值）
```

**低端设备降级**（可选，M3）：读取 `renderer.capabilities` 或 governor 档位，
低于阈值时把远景 LOD 砍一档（`addColony` 的 `nBase` 保留、只砍 `levels`），
或直接禁用潜水入口并提示。

## 五、UI 与交互衔接

**可直接复用 worktree 的接线**（5 个文件、约 200 行改动）：

- `index.html`：`#dive-btn` 按钮 + 帮助面板「水下」分组 + `.dive-fade` 遮罩
- `src/site.css`：`.hud-dive` / `body.is-underwater` 淡出规则 / `.dive-fade` 过场
- `main.js`：`if (underwater.active) { underwater.update(t, dt); return; }` 冻结飞行
- 生命周期钩子：`dispose()` / `resize(w, h)`

**必须新增**：

1. **事件解绑**：threejs-underwater 的 `main.js` 往 `window` 挂了 8 个持久监听
   （`pointermove` / `pointerup` / `keydown` / `keyup` / `blur` / …）。不存引用
   解绑的话，浮出水面后 WASD 同时改水下 pan 和飞行速度。
2. **相机状态冻结**：worktree 的做法是飞行位置/朝向/弹簧一个不动；水下相机
   独立维护。浮出时不需要恢复逻辑——只要没被改过。
3. **时间源统一**：ghibli 的 `storyTime` 支持暂停/录制/`?t=` 冻结；水下必须用
   同一个时钟，否则录制与截图工具（`?t=N`）在水下失效。
4. **焦点/性能**：水下用 `pipeline.setFocus` 无意义（自建 post）；若走选项 2
   要显式关 DOF（worktree 已有 `dofPass.enabled = false`）。

## 六、实施阶段

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| **M1 骨架**（4–6h） | 搬 13 个模块到 `underwater/`；`createSeaWorld` 最小版：能构建、能 WASD 走、能渲染 | headless 截图 4 张（默认 / 俯视 / 近景 / 水面仰拍），JS 零异常 |
| **M2 接入**（3–4h） | 按钮 + 过场 + 飞行冻结 + dispose/resize + 事件解绑 | 进出水各 3 轮，`renderer.info.memory` 回到基线；浮出后 WASD 只影响飞行 |
| **M3 打磨**（2–4h） | 启动进度、光柱跟随、governor 联动、真机测试 | iOS Safari 进出 3 轮不崩；帧率不低于飞行世界的 80% |

总计约 **1–1.5 个工作日**，不含调色返工。

## 七、风险清单

| # | 风险 | 严重度 | 对策 |
|---|---|---|---|
| 1 | 两套 tonemap 的观感差异 | 高 | 第一版用自建 post（选项 1），过场遮断；统一管线是另一轮标定 |
| 2 | 33M 顶点内存（iOS） | 高 | 懒建 + 退出释放；低端设备降 LOD 或禁入 |
| 3 | 输入监听泄漏 | 中 | 所有 `addEventListener` 存引用，`exit()` 里逐个解绑 |
| 4 | 时间源分叉 | 中 | 统一吃 `storyTime`，`?t=` 冻结语义保持一致 |
| 5 | 双重 resize / pixelRatio | 中 | 只由 `boot.js` 的 resize 分发，水下 `post.setSize` 用 `renderer.getPixelRatio()` |
| 6 | 截图/录制钩子失效 | 中 | `?t=` / `?cam=photo` / `afterRender` 钩子要接进适配层 |
| 7 | 旧 worktree 的 69 提交处置 | 低 | 分支保留不动；只 cherry-pick UI 那 5 个文件 |

## 八、需要裁决的点

1. **post 路线**：自建（保真，推荐）vs 统一 ghibli pipeline（一致但需重标定）
2. **内存策略**：退出即释放（推荐）vs 常驻（秒切但 iOS 危险）
3. **旧 worktree**：已定「先保留，验收后再说」

## 附：旧 worktree 里值得保留的东西

- `underwater.js` 6886 行：**不搬**（新的 src/ 覆盖同样的内容且质量更高）
- `index.html` 的按钮/帮助/过场：**搬**
- `src/site.css` 的水下样式：**搬**
- `main.js` 的 41 行接线：**重写**（接口换成 `createSeaWorld`）
- `world.js` 的 `skipGrass` 与 `lake` 导出：**不搬**（独立 scene 不需要）
