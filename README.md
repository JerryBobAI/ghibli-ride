# ghibli-ride · 骑着大鸟飞过城堡

吉卜力式卡通渲染的飞行小品：程序化建模的城堡 + 关卡镇 + 拼布农田，驾驶一只大鸟
沿 9km 航线巡航，可以俯冲、降落院子（压到最低净空也能就地落脚）、自由机位，也可以随时换季 / 换天气 / 换光照。

- 免构建：three.js 已 vendor 在 `vendor/three`，一个静态服务就能跑
- 状态是 `t` 的纯函数：`?shot&t=N` 冻结到第 N 秒，同一帧永远可复现

## 跑起来

```bash
cd ~/Workspace/Creation/ghibli-ride
python3 -m http.server 8893 --bind 0.0.0.0
# 打开 http://127.0.0.1:8893/index.html
```

`--bind 0.0.0.0` 不能省：绑 127.0.0.1 时局域网地址一律连不上（手机上看不了）。

## 操作

| 键 | 作用 |
|---|---|
| `WASD` / 方向键 | 驾驶（`⌘`+双指四向手势同效） |
| `Q` / `E` | 升降 |
| 空格 | 俯冲 |
| `1-4` | 春 / 夏 / 秋 / 冬 |
| `5` / `6` | 循环天气 / 循环光照 |
| `L` / `T` | 降落 / 起飞（压到最低净空时 `L` 就地落脚） |
| `I` / `O` / `R` | 大鸟视角 / 自由视角 / 回正视角 |
| `⌥` + 拖拽 / 双指 | 自由视角里前后走 · 左右横移（`⌥`+滚轮同效） |
| `M` | 配乐开关 |
| `P` / `P P` | 截图 / 录屏开始·结束（PNG · MP4，存到下载目录） |
| `,` | 设置（声音 / 手感 / 视角三页：开关、音量、全部手感参数、镜头模式与机位预设） |

右上角还有气候胶囊：季节 × 天气 × 光照共 20 套合法组合，切换 2.5s 平滑过渡。
右下角是「降落/起飞」与 `i` 图标：悬停或点击展开分组多行的完整键位表。

## 结构

```
index.html      页面、HUD、importmap
main.js         驾驶 / 机位 / 起降 / 俯冲 / 避让 / 气候落盘
world.js        程序化世界（合批后十几次 draw call）
climate.js      气候数据表 + 插值驱动（不依赖 three，可单测）
weather-fx.js   雨雪粒子（闭式位置，截图可复现）
src/            站点样式 + boot / 渲染管线 / 质量治理
vendor/three/   three.js 本体（r187，含 addons）
tools/          CDP 截图、气候单测
docs/           迭代规格、气候实现计划、技术教训
PROJECT_BACKGROUND.md  决策记录（为什么这么定）
PROJECT_STATUS.md      状态事实源（哪一版、验证过什么、还缺什么）
GAME.md                游戏化草案（定位、美术先行清单、必备改动；未实施）
ART.md                 美术基线与待修清单（8 帧基线、问题、修复顺序）
```

## 测试与截图

```bash
node --test tools/climate.test.mjs          # 气候数据层，10 项
node tools/shot.mjs index.html out.png --t=4 --season=winter --weather=snow
```

## 来历

从 `~/Workspace/Creation/threejs-photo-10-demos`（three.js 照片级十景合集）的
第 11 景 `demos/11-ghibli-ride` 摘出，基线 `1b4aed4`、构建 `20261120a`。
合集里那份仍然保留，两边各自演进。
