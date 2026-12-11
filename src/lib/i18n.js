// ?lang=en 英文界面：集中字典 + 读取器（2026-12-11）。
//
// 约定与como-villa/index.html 的 data-en 扫描器、starry-night 的 UI 字典同一族：
// - 中文是默认态：无 ?lang 时 t(k) 原样返回 k（键即中文原文），渲染逐字节零变化；
// - 英文模式查 UI 表，没登记的键兜底返回中文原文（宁可露中文，不露 undefined）；
// - 模板占位用 {name}，t(k, vars) 双语都会替换——中文键里带 {n} 的条目替换后
//   与原拼接结果完全一致；
// - 本文件只有常量与纯函数、无副作用，被 Node 单测（module-graph / journal）
//   间接 import 也安全：location 不存在时 IS_EN 恒 false。
//
// 字典名用 UI 不用 L：main.js 等处已有局部 const L（函数内，作用上不冲突），
// 但沿用 starry-night 先例统一叫 UI，免得后人撞名。

export const IS_EN = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('lang') === 'en';

// key = 中文原文（即无参时的渲染结果），value = [中文(冗余自校验), 英文]。
const UI = {
  // ── boot.js / probe.js：回退页（设备跑不动的品牌化文案） ──────────
  '浮点渲染目标不可用（需要 EXT_color_buffer_float），无法启用 HDR 管线。':
    ['浮点渲染目标不可用（需要 EXT_color_buffer_float），无法启用 HDR 管线。',
      'Floating-point render targets unavailable (EXT_color_buffer_float missing) — the HDR pipeline cannot start.'],
  '场景构建失败：{m}': ['场景构建失败：{m}', 'Scene build failed: {m}'],
  '未知错误': ['未知错误', 'unknown error'],
  '这台设备/浏览器没有 WebGL2。':
    ['这台设备/浏览器没有 WebGL2。', 'This device or browser does not support WebGL2.'],
  '这台设备暂时跑不动这个场景':
    ['这台设备暂时跑不动这个场景', 'This device can\'t quite run this scene yet'],
  '← 刷新重试': ['← 刷新重试', '← Reload to retry'],
  '需要支持 WebGL2 与浮点渲染目标的浏览器。':
    ['需要支持 WebGL2 与浮点渲染目标的浏览器。',
      'Needs a browser with WebGL2 and floating-point render targets.'],

  // ── intro.js：首次引导三行 + 开场卡二级页标题 ────────────────────
  'W A S D / 方向键 驾驶 · Q E 升降 · 空格俯冲':
    ['W A S D / 方向键 驾驶 · Q E 升降 · 空格俯冲',
      'W A S D / arrows to fly · Q E up & down · Space to dive'],
  '点 / 按住身子加速 · 点翼转弯 · 拖动转视野':
    ['点 / 按住身子加速 · 点翼转弯 · 拖动转视野',
      'Tap / hold the body to speed up · tap a wing to turn · drag to look'],
  'L 降落 · T 起飞 · Esc 暂停 · i 操作说明':
    ['L 降落 · T 起飞 · Esc 暂停 · i 操作说明',
      'L land · T take off · Esc pause · i controls'],
  '左指拖 升降 / 转弯 · 右指拖 转视野':
    ['左指拖 升降 / 转弯 · 右指拖 转视野',
      'Left finger: climb / dive / bank · right finger: look around'],
  '右指长按加速 · 双击收翅减速':
    ['右指长按加速 · 双击收翅减速',
      'Right finger hold: flap for speed · double-tap: fold wings to slow'],
  '点「降落」落地 · 落地后左指拖走路':
    ['点「降落」落地 · 落地后左指拖走路',
      'Tap “Land” to set down · left finger drag to walk'],
  '选一条航线，从它的机位起手':
    ['选一条航线，从它的机位起手', 'Pick a route — you start from its camera'],
  '落在那附近，镜头正对它':
    ['落在那附近，镜头正对它', 'Land nearby — the camera frames it for you'],

  // ── journal.js：邮戳 / 分组 / 时长单位 ───────────────────────────
  '城堡': ['城堡', 'Castle'],
  '庄园': ['庄园', 'Manor'],
  '湖畔': ['湖畔', 'Lakeside'],
  '风车田': ['风车田', 'Windmill fields'],
  '云端': ['云端', 'Above the clouds'],
  '飞到 500m 以上': ['飞到 500m 以上', 'Climb above 500 m'],
  '春': ['春', 'Spring'],
  '夏': ['夏', 'Summer'],
  '秋': ['秋', 'Autumn'],
  '冬': ['冬', 'Winter'],
  '雨': ['雨', 'Rain'],
  '雪': ['雪', 'Snow'],
  '黄金时刻': ['黄金时刻', 'Golden hour'],
  '切到黄金时刻': ['切到黄金时刻', 'Switch to golden hour'],
  '地点': ['地点', 'Places'],
  '高度': ['高度', 'Altitude'],
  '季节': ['季节', 'Seasons'],
  '天气': ['天气', 'Weather'],
  '光照': ['光照', 'Light'],
  '{h} 小时 {m} 分': ['{h} 小时 {m} 分', '{h} h {m} min'],
  '{m} 分 {r} 秒': ['{m} 分 {r} 秒', '{m} min {r} s'],
  '{r} 秒': ['{r} 秒', '{r} s'],
  '{m} 分': ['{m} 分', '{m} min'],
  '{s} 秒': ['{s} 秒', '{s} s'],

  // ── journal-ui.js：结算卡 / 今日流水 / 护照 ──────────────────────
  '去过：{n}': ['去过：{n}', 'Visited: {n}'],
  '新邮戳：{n}': ['新邮戳：{n}', 'New stamps: {n}'],
  '{date} · {count} 趟 · {dist} · {dur} · 点一趟看结算卡':
    ['{date} · {count} 趟 · {dist} · {dur} · 点一趟看结算卡',
      '{date} · {count} flights · {dist} · {dur} · tap one for its card'],
  '{date} · 今天还没有飞行': ['{date} · 今天还没有飞行', '{date} · no flights yet today'],
  '看这一趟的结算卡：{t}': ['看这一趟的结算卡：{t}', 'Open this flight\'s card: {t}'],
  '{d} · {s} · 最高 {a} m': ['{d} · {s} · 最高 {a} m', '{d} · {s} · top {a} m'],
  '还没点亮': ['还没点亮', 'Not yet earned'],
  '总里程': ['总里程', 'Total distance'],
  '总时长': ['总时长', 'Total time'],
  '飞行': ['飞行', 'Flights'],
  '首飞': ['首飞', 'First flight'],
  '{c} 趟': ['{c} 趟', '{c} flights'],

  // ── pause.js：暂停面板 ──────────────────────────────────────────
  '已暂停': ['已暂停', 'Paused'],
  '继续飞行': ['继续飞行', 'Resume flight'],
  '点击画面继续': ['点击画面继续', 'Tap anywhere to continue'],

  // ── underwater/transition.js：深潜转场（潜入 / 上浮 / 湖庄入口共用）──
  '潜入珊瑚海': ['潜入珊瑚海', 'Into the Coral Sea'],
  '光会先到，回声随后': ['光会先到，回声随后', 'Light arrives first, the echoes follow'],
  '正在下潜': ['正在下潜', 'Diving'],
  '浮出水面': ['浮出水面', 'Surfacing'],
  '风还在，云也没散': ['风还在，云也没散', 'The wind still blows, the clouds never left'],
  '正在上浮': ['正在上浮', 'Surfacing'],
  '轻触继续': ['轻触继续', 'Tap to continue'],

  // ── underwater/index.js：海底构建分段（转场页进度文案） ──────────
  '正在铺开海床': ['正在铺开海床', 'Laying the seabed'],
  '正在堆叠礁丘': ['正在堆叠礁丘', 'Raising the reef knolls'],
  '正在长出珊瑚': ['正在长出珊瑚', 'Growing the coral'],
  '正在撒下碎石与贝壳': ['正在撒下碎石与贝壳', 'Scattering rubble and shells'],
  '正在注入天光': ['正在注入天光', 'Pouring in the daylight'],

  // ── main.js：上下文丢失 / 转场遮罩 ──────────────────────────────
  '画面被系统回收': ['画面被系统回收', 'Canvas reclaimed by the system'],
  '轻触重新下潜': ['轻触重新下潜', 'Tap to dive back in'],
  '画面没有画出来': ['画面没有画出来', 'The picture stopped drawing'],
  '珊瑚海已就绪': ['珊瑚海已就绪', 'The coral sea is ready'],
  '轻触重新进入': ['轻触重新进入', 'Tap to re-enter'],
  '正在浮出水面': ['正在浮出水面', 'Surfacing'],
  '走进湖庄': ['走进湖庄', 'A Stroll to the Villa'],
  '崖上有宅，宅前有湖': ['崖上有宅，宅前有湖', 'A house on the cliff, a lake before it'],
  '正在走过': ['正在走过', 'On the way'],

  // ── main.js：手感页（TUNE_SPEC 标签 / 分组 / 说明） ──────────────
  '操控': ['操控', 'Controls'],
  '速度与落地': ['速度与落地', 'Speed & landing'],
  '镜头与范围': ['镜头与范围', 'Camera & range'],
  '速度': ['速度', 'Speed'],
  '转向': ['转向', 'Turning'],
  '俯冲': ['俯冲', 'Diving'],
  '起降': ['起降', 'Land & takeoff'],
  '走路': ['走路', 'Walking'],
  '镜头': ['镜头', 'Camera'],
  '范围': ['范围', 'Range'],
  '飞升上限': ['飞升上限', 'Climb ceiling'],
  '相对航线还能往上爬多少（E / ⌘+双指上滑）。航线本身在 330~450m，往上 700m 就越过云顶（520m）；想真的钻到云海上面可以一直拉到 2000':
    ['相对航线还能往上爬多少（E / ⌘+双指上滑）。航线本身在 330~450m，往上 700m 就越过云顶（520m）；想真的钻到云海上面可以一直拉到 2000',
      'How much higher you can climb above the route (E / ⌘ + two-finger up). The route itself sits at 330–450 m; 700 m more clears the cloud tops (520 m). Pull all the way to 2000 to float above the cloud sea.'],
  '离地净空': ['离地净空', 'Ground clearance'],
  '下降时至少离地多高；调小就能贴着谷底飞':
    ['下降时至少离地多高；调小就能贴着谷底飞',
      'Minimum height above ground when descending; lower it to hug the valley floor.'],
  '城堡上空': ['城堡上空', 'Over the keep'],
  '飞到城堡正上方时，额外允许多爬多少（不让鸟撞进塔尖）':
    ['飞到城堡正上方时，额外允许多爬多少（不让鸟撞进塔尖）',
      'Extra climb allowed right over the castle (keeps the bird off the spire).'],
  '油门上限': ['油门上限', 'Throttle max'],
  '按住 ↑ / W 能到几倍速；巡航速度记为 1×':
    ['按住 ↑ / W 能到几倍速；巡航速度记为 1×',
      'How many × you reach holding ↑ / W; cruise speed counts as 1×.'],
  '到顶用时': ['到顶用时', 'Spool-up'],
  '油门从 1× 涨满到上限要按多久':
    ['油门从 1× 涨满到上限要按多久', 'How long you hold for the throttle to grow from 1× to its max.'],
  '松油回落': ['松油回落', 'Throttle decay'],
  '松开油门后掉速的快慢。读数＝超出巡航的那部分速度减半要几秒：调大 = 滑翔更久（缓缓减速），调小 = 一松手就回到巡航':
    ['松开油门后掉速的快慢。读数＝超出巡航的那部分速度减半要几秒：调大 = 滑翔更久（缓缓减速），调小 = 一松手就回到巡航',
      'How fast speed falls after release. The readout = seconds for the speed above cruise to halve: higher = a longer glide, lower = back to cruise the moment you let go.'],
  '滑翔最低': ['滑翔最低', 'Glide floor'],
  '右手双击「收翅」的最低倍率；中间还有两档，三档从巡航均分到这个值（默认 0.85 / 0.70 / 0.55）。双击逐档减速，最低档再双击一次就展翅回到巡航':
    ['右手双击「收翅」的最低倍率；中间还有两档，三档从巡航均分到这个值（默认 0.85 / 0.70 / 0.55）。双击逐档减速，最低档再双击一次就展翅回到巡航',
      'The lowest ratio for the right-hand double-tap “fold wings”; two more gears in between, evenly spread from cruise down to it (default 0.85 / 0.70 / 0.55). Each double-tap slows one gear; one more at the last unfolds back to cruise.'],
  '点鸟加速': ['点鸟加速', 'Tap boost'],
  '点一下 / 按住鸟身那阵子的临时加速幅度':
    ['点一下 / 按住鸟身那阵子的临时加速幅度',
      'The temporary boost while tapping / holding the bird\'s body.'],
  '航线速度': ['航线速度', 'Route speed'],
  '各环一起缩放，长环仍快；改完立刻生效':
    ['各环一起缩放，长环仍快；改完立刻生效',
      'Scales every ring together — long rings still fly faster; takes effect right away.'],
  '转向坡度': ['转向坡度', 'Bank angle'],
  '满舵时鸟身侧倾多少；倾得越多，转弯越像滑翔':
    ['满舵时鸟身侧倾多少；倾得越多，转弯越像滑翔',
      'How far the bird leans at full rudder; the more lean, the more the turn feels like gliding.'],
  '转向速率': ['转向速率', 'Turn rate'],
  '满舵时每秒转多少。1.15 ≈ 5.5 秒转一整圈':
    ['满舵时每秒转多少。1.15 ≈ 5.5 秒转一整圈',
      'How much it turns per second at full rudder. 1.15 ≈ a full circle in 5.5 s.'],
  '松手保持': ['松手保持', 'Hold on release'],
  '松手后航向原样保持多久；0 = 立刻开始回正（会有磁吸感）':
    ['松手后航向原样保持多久；0 = 立刻开始回正（会有磁吸感）',
      'How long the heading keeps as-is after release; 0 = recentering starts at once (a magnetic feel).'],
  '回正强度': ['回正强度', 'Recenter'],
  '松手 2.5s 后，机头往航线拐回来的力度（只拐机头、不搬位置）。读数＝偏航到 900m 时把偏航拉回一半要几秒，往右拉更快；350m 以内几乎不动（固定 11.6s 半衰）':
    ['松手 2.5s 后，机头往航线拐回来的力度（只拐机头、不搬位置）。读数＝偏航到 900m 时把偏航拉回一半要几秒，往右拉更快；350m 以内几乎不动（固定 11.6s 半衰）',
      'How strongly the nose curves back to the route 2.5 s after release (nose only — position untouched). Readout = seconds to halve an offset yaw of 900 m; faster to the right; under 350 m it barely moves (fixed 11.6 s half-life).'],
  '点翼转弯': ['点翼转弯', 'Wing-tap turn'],
  '点一下翅膀那一次侧移的幅度；26m 以下巡航上就读不出来了':
    ['点一下翅膀那一次侧移的幅度；26m 以下巡航上就读不出来了',
      'How far one wing tap sidesteps; below 26 m it\'s unreadable at cruise speed.'],
  '盘旋半径': ['盘旋半径', 'Circle radius'],
  '触屏「双手各点两下」自动绕一圈的半径：圆心在机头右侧，绕满 360° 回到航线。半径越大圈越大、也绕得越久；速度沿用当前空速':
    ['触屏「双手各点两下」自动绕一圈的半径：圆心在机头右侧，绕满 360° 回到航线。半径越大圈越大、也绕得越久；速度沿用当前空速',
      'Radius of the touch “double-tap with each hand” auto-circle: centered on the nose\'s right, a full 360° back to the route. Bigger radius = a bigger, longer circle; speed follows the current airspeed.'],
  '俯冲角度': ['俯冲角度', 'Dive angle'],
  '机头压下去多少度，航迹就按这个角往下扎（两者是同一个数，不再各说各的）。掉高不单独设——它由角度和时长算出来':
    ['机头压下去多少度，航迹就按这个角往下扎（两者是同一个数，不再各说各的）。掉高不单独设——它由角度和时长算出来',
      'How many degrees the nose pitches down — the flight path dives at the same angle (one number, not two). Drop height isn\'t set separately; it follows from angle and duration.'],
  '俯冲时长': ['俯冲时长', 'Dive duration'],
  '一次俯冲的真实秒数：前一半扎下去、后一半拉回来。角度不变，拉得越长掉得越深、冲得越远':
    ['一次俯冲的真实秒数：前一半扎下去、后一半拉回来。角度不变，拉得越长掉得越深、冲得越远',
      'Real seconds of one dive: first half down, second half pulling out. Same angle; a longer pull = deeper drop, farther reach.'],
  '俯冲提速': ['俯冲提速', 'Dive surge'],
  '俯冲最深那一刻最多再快几倍。它同时管「视野张开」和「前冲距离」，是速度感的读数':
    ['俯冲最深那一刻最多再快几倍。它同时管「视野张开」和「前冲距离」，是速度感的读数',
      'How many more × at the deepest point of the dive. It drives both the “FOV opening” and the reach — the readout of speed feel.'],
  '降落速度': ['降落速度', 'Approach speed'],
  '进场航线按这个速度折算时长：调小 = 慢慢绕过去（镜头更长），调大 = 一头扎下来':
    ['进场航线按这个速度折算时长：调小 = 慢慢绕过去（镜头更长），调大 = 一头扎下来',
      'The approach route is timed at this speed: lower = slow loops in (longer shot), higher = dive straight in.'],
  '起飞速度': ['起飞速度', 'Takeoff speed'],
  '起飞时长 ≈ 航程 ÷ (0.4 × 这个值)：默认 80 约 10 秒缓缓爬回航线，调大 = 蹿上去，调小 = 更慢':
    ['起飞时长 ≈ 航程 ÷ (0.4 × 这个值)：默认 80 约 10 秒缓缓爬回航线，调大 = 蹿上去，调小 = 更慢',
      'Takeoff time ≈ distance ÷ (0.4 × this): default 80 is about 10 s easing back to the route; higher = bolt up, lower = slower.'],
  '走路速度': ['走路速度', 'Walk speed'],
  '落地后左指拖走多快（拖得越远越快，右手长按再 ×2）；起飞后不起作用。5 以下像散步，10 以上是快步跑':
    ['落地后左指拖走多快（拖得越远越快，右手长按再 ×2）；起飞后不起作用。5 以下像散步，10 以上是快步跑',
      'How fast left-finger drag walks after landing (farther drag = faster; right-hand hold ×2); it does nothing after takeoff. Under 5 is a stroll, over 10 a brisk run.'],
  '落地后按方向键走多快（⇧ 快走 ×2）；起飞后不起作用。5 以下像散步，10 以上是快步跑':
    ['落地后按方向键走多快（⇧ 快走 ×2）；起飞后不起作用。5 以下像散步，10 以上是快步跑',
      'How fast the arrow keys walk after landing (⇧ to hurry ×2); it does nothing after takeoff. Under 5 is a stroll, over 10 a brisk run.'],
  '草地可走': ['草地可走', 'Walk range'],
  '就地落脚后，以落点为圆心能走多远；走路速度调高时把它一起放大才跑得开。落在台面上走的是城堡院子里的环形空地（不受这一项管）':
    ['就地落脚后，以落点为圆心能走多远；走路速度调高时把它一起放大才跑得开。落在台面上走的是城堡院子里的环形空地（不受这一项管）',
      'How far you can walk from the landing spot after touching down; raise it along with walk speed to really roam. Land on the platform and you walk the castle courtyard ring instead (not governed by this).'],
  '最近变焦': ['最近变焦', 'Closest zoom'],
  '双指捏合能拉到多近；数值是视角，越小越近':
    ['双指捏合能拉到多近；数值是视角，越小越近',
      'How close a two-finger pinch can pull in; the value is the FOV — smaller is closer.'],
  '捏合 / 滚轮能拉到多近；数值是视角，越小越近':
    ['捏合 / 滚轮能拉到多近；数值是视角，越小越近',
      'How close a pinch / scroll can pull in; the value is the FOV — smaller is closer.'],
  '最广视角': ['最广视角', 'Widest view'],
  '捏合 / 滚轮平时能撑到多广；加速时的额外张角见下一行':
    ['捏合 / 滚轮平时能撑到多广；加速时的额外张角见下一行',
      'How wide pinch / scroll can open in normal flight; the extra angle while speeding is the next row.'],
  '加速张角': ['加速张角', 'Speed FOV'],
  '满油门 / 点鸟加速时视野在基准上再张开多少，这是速度感的主要来源；0 = 不张开':
    ['满油门 / 点鸟加速时视野在基准上再张开多少，这是速度感的主要来源；0 = 不张开',
      'How much the view opens beyond its base at full throttle / tap boost — the main source of speed feel; 0 = no opening.'],
  '第一视角广角': ['第一视角广角', 'POV wide angle'],
  '第一视角骑乘时的视野角度，和上面「最广视角」互不干扰。越大鸟头越小、世界越铺开；110° 以上画面边缘开始有鱼眼拉伸':
    ['第一视角骑乘时的视野角度，和上面「最广视角」互不干扰。越大鸟头越小、世界越铺开；110° 以上画面边缘开始有鱼眼拉伸',
      'The FOV while riding first-person, independent of “Widest view” above. Bigger = smaller bird head, wider world; past 110° the frame edges start to stretch fisheye-style.'],
  '第一视角高度': ['第一视角高度', 'POV eye rise'],
  '眼位在骑手头顶再抬高多少。抬高后鸟背和双翼更进画，鸟头往下移':
    ['眼位在骑手头顶再抬高多少。抬高后鸟背和双翼更进画，鸟头往下移',
      'How much higher the eye sits above the rider\'s head. Higher puts the bird\'s back and wings more in frame; the head moves down.'],
  '第一视角后撤': ['第一视角后撤', 'POV eye setback'],
  '眼位沿鸟背往后撤多少。撤得越远鸟头越小、越像「骑具在下方」；鞍垫在第一视角里本来就不画，撤多远都不会露出坐垫':
    ['眼位沿鸟背往后撤多少。撤得越远鸟头越小、越像「骑具在下方」；鞍垫在第一视角里本来就不画，撤多远都不会露出坐垫',
      'How far the eye slides back along the bird\'s back. Farther = smaller head, more “tack below you”; the saddle pad isn\'t drawn in first-person anyway, so it never peeks out.'],
  '虚化光圈': ['虚化光圈', 'Blur aperture'],
  '跟随大鸟时背景虚化的强度，按光圈读数走：f/1 最虚（只剩鸟是实的），f/22 基本全清晰；默认 f/2.8。自由视野不受影响':
    ['跟随大鸟时背景虚化的强度，按光圈读数走：f/1 最虚（只剩鸟是实的），f/22 基本全清晰；默认 f/2.8。自由视野不受影响',
      'Background blur while following the bird, in f-stop reading: f/1 blurriest (only the bird is sharp), f/22 nearly all sharp; default f/2.8. Free camera is unaffected.'],
  '环顾归位': ['环顾归位', 'Look-back delay'],
  '拖动 / 双指环顾后停手多久，镜头开始自动转回设置页选的那个机位；0 = 不自动归位，只按 R 回正':
    ['拖动 / 双指环顾后停手多久，镜头开始自动转回设置页选的那个机位；0 = 不自动归位，只按 R 回正',
      'How long after you stop looking around the camera starts easing back to the preset chosen in Settings; 0 = never auto-returns, only R recenters.'],
  '归位时长': ['归位时长', 'Recenter duration'],
  '自动归位这段转场要花多久（按走到 95% 算）：调长像自然回眸，调短像松手弹回去。归位开关在上面那行':
    ['自动归位这段转场要花多久（按走到 95% 算）：调长像自然回眸，调短像松手弹回去。归位开关在上面那行',
      'How long that return transition takes (to 95%): longer like a natural glance back, shorter like a snap. The switch is the row above.'],
  '飞行边界': ['飞行边界', 'Flight boundary'],
  '离世界中心最远能飞多远。近山脚约 2600，默认 4000 可以翻过近山脊进山外的谷地；飞得进山体时鸟会被山托高，不会穿石头':
    ['离世界中心最远能飞多远。近山脚约 2600，默认 4000 可以翻过近山脊进山外的谷地；飞得进山体时鸟会被山托高，不会穿石头',
      'How far from the world center you can fly. The near foothills sit around 2600; the default 4000 crosses the near ridge into the valley beyond. Fly into a mountain and the bird is lifted over it — never through stone.'],
  '山体净空': ['山体净空', 'Ridge clearance'],
  '贴近近山时，鸟至少比山面高出多少米；调小能贴山脊飞，调大则更早被托起来':
    ['贴近近山时，鸟至少比山面高出多少米；调小能贴山脊飞，调大则更早被托起来',
      'Over near mountains, how many meters above the rock face the bird keeps at least; lower to ride the ridgeline, higher to be lifted sooner.'],
  '建筑净空': ['建筑净空', 'Building clearance'],
  '飞过城堡（主堡/角塔/城墙）时至少留多高；压到 4m 就是贴着塔尖掠过（鸟不会穿模，只是贴得近）':
    ['飞过城堡（主堡/角塔/城墙）时至少留多高；压到 4m 就是贴着塔尖掠过（鸟不会穿模，只是贴得近）',
      'Minimum height kept flying over the castle (keep / turrets / walls); at 4 m you graze the spire tip (no clipping, just close).'],
  '机位最高': ['机位最高', 'Camera max height'],
  '切到自由视野后，自由相机能升到多高。高空看云海时可以拉到几千；太大不会自动用，得自己推':
    ['切到自由视野后，自由相机能升到多高。高空看云海时可以拉到几千；太大不会自动用，得自己推',
      'How high the free camera can rise in free view. Pull into the thousands for the cloud sea; a bigger value won\'t be used by itself — push it there.'],
  '机位最远': ['机位最远', 'Camera max range'],
  '切到自由视野后，自由相机能离世界中心多远。默认跟飞行边界同量级，飞过山脊后也能跟出去看谷地':
    ['切到自由视野后，自由相机能离世界中心多远。默认跟飞行边界同量级，飞过山脊后也能跟出去看谷地',
      'How far from the world center the free camera may go. By default it matches the flight boundary; past the ridge it can follow you out to see the valley.'],
  '软边界': ['软边界', 'Soft edge'],
  '离飞行边界还有多远开始减速。往外飞的速度逐米变慢，是「空气变稠」的提示；左右转向和沿边飞不受影响':
    ['离飞行边界还有多远开始减速。往外飞的速度逐米变慢，是「空气变稠」的提示；左右转向和沿边飞不受影响',
      'How far from the boundary the slowdown begins. Outward speed falls meter by meter — the hint that “the air thickens”; side slips and flying along the edge are unaffected.'],
  '边界减速': ['边界减速', 'Edge slowdown'],
  '顶到软边界最外圈时，往外飞的速度被削掉多少（0.85 = 只剩 15%）。只削外飞方向，横向不受影响':
    ['顶到软边界最外圈时，往外飞的速度被削掉多少（0.85 = 只剩 15%）。只削外飞方向，横向不受影响',
      'At the outermost soft edge, how much outward speed is shaved (0.85 = only 15% left). Only the outward direction; sideways unaffected.'],
  '边界导流': ['边界导流', 'Edge steering'],
  '真顶到边界、且没按转向键时，沿山边带开的转向速度（1.2s 内渐入）。按着 A/D 时完全不接管':
    ['真顶到边界、且没按转向键时，沿山边带开的转向速度（1.2s 内渐入）。按着 A/D 时完全不接管',
      'When truly at the boundary and no turn key is held, the steering speed that eases the nose along the edge (fades in over 1.2 s). Holding A/D hands off completely.'],
  '这一段：下扎 {a}° · 掉 {d}m · 前冲约 {f}m':
    ['这一段：下扎 {a}° · 掉 {d}m · 前冲约 {f}m',
      'This dive: {a}° down · {d} m drop · about {f} m forward'],
  '手感分类': ['手感分类', 'Feel sections'],
  '拖动任意滑杆，这里说明它在管什么':
    ['拖动任意滑杆，这里说明它在管什么', 'Drag any slider — this explains what it drives'],
  '重置默认': ['重置默认', 'Reset defaults'],
  '手感已重置': ['手感已重置', 'Feel settings reset'],
  '复制参数': ['复制参数', 'Copy parameters'],
  '参数已复制': ['参数已复制', 'Parameters copied'],
  '复制失败，参数已打印到控制台': ['复制失败，参数已打印到控制台', 'Copy failed — parameters printed to the console'],

  // ── main.js：上下鸟 ─────────────────────────────────────────────
  '下鸟': ['下鸟', 'Dismount'],
  '上鸟': ['上鸟', 'Mount'],
  '从大鸟背上下来': ['从大鸟背上下来', 'Climb off the bird'],
  '回到大鸟背上': ['回到大鸟背上', 'Climb back onto the bird'],
  '上鸟 · 起飞吧': ['上鸟 · 起飞吧', 'Aboard — let\'s take off'],
  '下鸟 · 方向键走走 · F 上鸟': ['下鸟 · 方向键走走 · F 上鸟', 'Off the bird · arrows to walk · F to mount'],
  '先落地才能下鸟': ['先落地才能下鸟', 'Land first before dismounting'],
  '先落地才能上鸟': ['先落地才能上鸟', 'Land first before mounting'],
  '走过去上鸟 · {d}m': ['走过去上鸟 · {d}m', 'Walking over to mount · {d} m'],

  // ── main.js：起降 / 降落点面板 ──────────────────────────────────
  '起飞': ['起飞', 'Take off'],
  '降落': ['降落', 'Land'],
  '{label} · 环绕庄园进场': ['{label} · 环绕庄园进场', '{label} · circling in over the manor'],
  '这座世界没有庄园 · 落回起降架': ['这座世界没有庄园 · 落回起降架', 'No manor in this world · back to the perch'],
  '{label} · 就地落脚（离地 {c}m）': ['{label} · 就地落脚（离地 {c}m）', '{label} · setting down here ({c} m up)'],
  '{label} · 环绕城堡进场': ['{label} · 环绕城堡进场', '{label} · circling in over the castle'],
  '取消降落 · 拉起回巡航': ['取消降落 · 拉起回巡航', 'Landing cancelled · climbing back to cruise'],
  '取消起飞 · 落回台面': ['取消起飞 · 落回台面', 'Takeoff cancelled · back to the perch'],
  '回到原位': ['回到原位', 'Back to my spot'],
  '落回起飞前的那块地面，肯定不会错':
    ['落回起飞前的那块地面，肯定不会错', 'Return to the exact patch you left — you can\'t miss'],
  '回这条航线': ['回这条航线', 'Back to this route'],
  '起飞并汇入巡游航线': ['起飞并汇入巡游航线', 'Take off and rejoin the cruise line'],
  '升空俯瞰': ['升空俯瞰', 'Rise for the overview'],
  '起飞后拉到最高空悬停，随时接管': ['起飞后拉到最高空悬停，随时接管', 'Climb to a top-of-sky hover after takeoff — take over anytime'],
  '起飞到': ['起飞到', 'Fly to'],
  '降落到': ['降落到', 'Land at'],
  '收天': ['收天', 'Leaving the sky'],

  // ── main.js：书房占位 ──────────────────────────────────────────
  '正在翻开书…': ['正在翻开书…', 'Opening the book…'],
  '书房加载较慢，请稍候…': ['书房加载较慢，请稍候…', 'The study is loading slowly — one moment…'],

  // ── main.js：截图 / 录屏 / 成片 ─────────────────────────────────
  '截图已保存 · {n}': ['截图已保存 · {n}', 'Screenshot saved · {n}'],
  '截图失败': ['截图失败', 'Screenshot failed'],
  '这台设备不支持录屏': ['这台设备不支持录屏', 'Screen recording isn\'t supported on this device'],
  '录屏不可用': ['录屏不可用', 'Screen recording unavailable'],
  '{name} · 成片已保存 · {wh} · {fps}fps': ['{name} · 成片已保存 · {wh} · {fps}fps', '{name} · clip saved · {wh} · {fps}fps'],
  '录屏已保存 · {n} · {wh} · {fps}fps': ['录屏已保存 · {n} · {wh} · {fps}fps', 'Recording saved · {n} · {wh} · {fps}fps'],
  '录屏为空': ['录屏为空', 'The recording came back empty'],
  '录屏保存失败': ['录屏保存失败', 'Saving the recording failed'],
  '{name} · 录制中 {wh} · {dur} 秒后自动结束': ['{name} · 录制中 {wh} · {dur} 秒后自动结束', '{name} · recording {wh} · auto-stops in {dur} s'],
  '录屏开始 {wh} · {fmt}{audio} · 点右上红方块结束': ['录屏开始 {wh} · {fmt}{audio} · 点右上红方块结束', 'Recording started {wh} · {fmt}{audio} · tap the red square to stop'],
  ' · 含声音': [' · 含声音', ' · with sound'],
  '{d} 秒成片 · 准备中': ['{d} 秒成片 · 准备中', '{d} s clip · getting ready'],
  '{name} · 成片已保存': ['{name} · 成片已保存', '{name} · clip saved'],
  '录屏已保存': ['录屏已保存', 'Recording saved'],
  '含海报帧': ['含海报帧', 'poster frame included'],
  '视频已存到下载目录：{n} · 海报帧点「保存海报帧」另存':
    ['视频已存到下载目录：{n} · 海报帧点「保存海报帧」另存',
      'Video saved to Downloads: {n} · use “Save poster frame” for the still'],
  '视频已存到下载目录：{n} · 未拍到海报帧（提前结束）':
    ['视频已存到下载目录：{n} · 未拍到海报帧（提前结束）',
      'Video saved to Downloads: {n} · no poster frame (ended early)'],
  '这个浏览器没有文件分享面板，成片已另存为 {n}':
    ['这个浏览器没有文件分享面板，成片已另存为 {n}', 'No share sheet in this browser — clip saved as {n}'],
  '成片已在下载目录': ['成片已在下载目录', 'The clip is in Downloads'],
  '还没有可分享的成片': ['还没有可分享的成片', 'No clip to share yet'],
  '已取消路线录制': ['已取消路线录制', 'Route recording cancelled'],
  '正在录制，先等这一段结束': ['正在录制，先等这一段结束', 'Already recording — let this one finish'],
  '这台设备不支持录屏，无法录制路线': ['这台设备不支持录屏，无法录制路线', 'This device can\'t record the screen — route clips unavailable'],
  '页面不在前台，先切回来再录': ['页面不在前台，先切回来再录', 'The page is in the background — come back before recording'],
  '这一段没有海报帧（提前结束了）': ['这一段没有海报帧（提前结束了）', 'No poster frame for this one (ended early)'],
  '海报帧已保存 · {n}': ['海报帧已保存 · {n}', 'Poster frame saved · {n}'],
  '海报帧保存失败': ['海报帧保存失败', 'Saving the poster frame failed'],
  '页面切到后台，路线录制已取消': ['页面切到后台，路线录制已取消', 'The page went to the background — route recording cancelled'],
  '停止录屏': ['停止录屏', 'Stop recording'],
  '开始录屏': ['开始录屏', 'Start recording'],
  '录制路线：{name}。{blurb}': ['录制路线：{name}。{blurb}', 'Record route: {name}. {blurb}'],

  // ── main.js：视角 / 飞行状态提示 ────────────────────────────────
  '跟随镜头 · 大鸟视角': ['跟随镜头 · 大鸟视角', 'Follow cam · riding the bird'],
  '视角复位 · 基准变焦': ['视角复位 · 基准变焦', 'View reset · base zoom'],
  '视角：跟随大鸟（点按切到第一视角）': ['视角：跟随大鸟（点按切到第一视角）', 'View: follow the bird (tap for first-person)'],
  '视角：第一视角（点按切到自由视野）': ['视角：第一视角（点按切到自由视野）', 'View: first-person (tap for free camera)'],
  '视角：自由视野（点按回到跟随）': ['视角：自由视野（点按回到跟随）', 'View: free camera (tap to return to follow)'],
  '第一视角': ['第一视角', 'First-person'],
  '跟随': ['跟随', 'Follow'],
  '自由': ['自由', 'Free'],
  '第一视角 · 拖拽环顾 · 左手拖转向': ['第一视角 · 拖拽环顾 · 左手拖转向', 'First-person · drag to look · left hand steers'],
  '第一视角 · 拖拽环顾 · A/D 转向': ['第一视角 · 拖拽环顾 · A/D 转向', 'First-person · drag to look · A/D steers'],
  '自由视野 · 拖拽环顾': ['自由视野 · 拖拽环顾', 'Free camera · drag to look'],
  '自由视野 · 拖拽环顾 · WASD 前后左右 · QE 升降 · I 回大鸟':
    ['自由视野 · 拖拽环顾 · WASD 前后左右 · QE 升降 · I 回大鸟',
      'Free camera · drag to look · WASD move · Q/E rise & sink · I back to the bird'],
  '收翅滑翔 · 第 {g} 档（×{k}）': ['收翅滑翔 · 第 {g} 档（×{k}）', 'Wings folded · gear {g} (×{k})'],
  '展翅巡航 · ×1.00': ['展翅巡航 · ×1.00', 'Wings out · cruising ×1.00'],
  '飞天 · 拉升到最高空': ['飞天 · 拉升到最高空', 'Sky ride · climbing to the top'],
  '收天 · 回到原位': ['收天 · 回到原位', 'Sky ride over · back to my spot'],
  '盘旋一周 · 半径 {r}m': ['盘旋一周 · 半径 {r}m', 'One full circle · radius {r} m'],
  '盘旋结束 · 回到航线': ['盘旋结束 · 回到航线', 'Circle done · back on the route'],
  '加速降落': ['加速降落', 'Speeding the descent'],
  '加速起飞': ['加速起飞', 'Speeding the climb'],
  '快走': ['快走', 'Speed walk'],
  '鼓翼加速': ['鼓翼加速', 'Flapping for speed'],
  '油门到顶 · ×{k}': ['油门到顶 · ×{k}', 'Throttle at max · ×{k}'],
  '休息中 · 左指拖走路 · 点它叫它起飞': ['休息中 · 左指拖走路 · 点它叫它起飞', 'Resting · left-drag to walk · tap it to take off'],
  '休息中 · 方向键走路 · 点它叫它起飞': ['休息中 · 方向键走路 · 点它叫它起飞', 'Resting · arrows to walk · tap it to take off'],
  '已取消上鸟': ['已取消上鸟', 'Mounting cancelled'],

  // ── main.js：边界 / 翻山提示 ────────────────────────────────────
  '谷外是更高的山 · 开始减速': ['谷外是更高的山 · 开始减速', 'Higher ridges beyond the valley · easing off'],
  '前面是群山 · 开始减速': ['前面是群山 · 开始减速', 'Mountains ahead · easing off'],
  '到头了 · 秋谷外是更高的山': ['到头了 · 秋谷外是更高的山', 'That\'s the edge · higher mountains beyond the autumn vale'],
  '到头了 · 湖庄外是更高的山': ['到头了 · 湖庄外是更高的山', 'That\'s the edge · higher mountains beyond the villa'],
  '到头了 · 谷外是更高的山': ['到头了 · 谷外是更高的山', 'That\'s the edge · higher mountains beyond the vale'],
  '到头了 · 前面是群山': ['到头了 · 前面是群山', 'That\'s the edge · mountains ahead'],
  '翻过山脊 · 东湖村': ['翻过山脊 · 东湖村', 'Over the ridge · Eastvale'],
  '翻过山脊 · 茜色谷的白城堡': ['翻过山脊 · 茜色谷的白城堡', 'Over the ridge · the white castle of Westglow'],
  '翻过山脊 · 北汀湖庄': ['翻过山脊 · 北汀湖庄', 'Over the ridge · Northlake Villa'],

  // ── main.js：设置页动态文案 ─────────────────────────────────────
  '自动记住': ['自动记住', 'Auto-saved'],
  '自动记住 · {v}': ['自动记住 · {v}', 'Auto-saved · {v}'],
  '主人翁': ['主人翁', 'Rider'],
  '主人翁形象': ['主人翁形象', 'Rider looks'],
  '丸子': ['丸子', 'Bun'],
  '背带': ['背带', 'Dungarees'],
  '马尾': ['马尾', 'Ponytail'],
  '院子草：开（贴地才看得见）': ['院子草：开（贴地才看得见）', 'Yard grass: on (visible down low)'],
  '院子草：关': ['院子草：关', 'Yard grass: off'],
  '已复制 {c} 组设置到剪贴板': ['已复制 {c} 组设置到剪贴板', 'Copied {c} setting groups to the clipboard'],
  '配置已复制': ['配置已复制', 'Settings copied'],
  '复制失败（这个环境不给剪贴板），配置已打印到控制台':
    ['复制失败（这个环境不给剪贴板），配置已打印到控制台', 'Copy failed (no clipboard here) — settings printed to the console'],
  '已导出 ghibli-ride-settings-{s}.json': ['已导出 ghibli-ride-settings-{s}.json', 'Exported ghibli-ride-settings-{s}.json'],
  '配置已导出': ['配置已导出', 'Settings exported'],
  '这个文件不是 JSON，没有改动任何设置': ['这个文件不是 JSON，没有改动任何设置', 'That file isn\'t JSON — nothing was changed'],
  '文件里没有可识别的设置': ['文件里没有可识别的设置', 'No recognizable settings in that file'],
  '文件里没有这个游戏的设置项（字段名对不上）':
    ['文件里没有这个游戏的设置项（字段名对不上）', 'No settings for this game in that file (field names don\'t match)'],
  '声音': ['声音', 'Sound'],
  '视角': ['视角', 'View'],
  '手感': ['手感', 'Feel'],
  '页签': ['页签', 'Tabs'],
  '画面': ['画面', 'Graphics'],
  '已导入 {n}，正在刷新…': ['已导入 {n}，正在刷新…', 'Imported {n} — refreshing…'],
  '设置已导入': ['设置已导入', 'Settings imported'],

  // ── main.js：声音状态提示 ──────────────────────────────────────
  '声音 · 开': ['声音 · 开', 'Sound · on'],
  '声音 · 全关': ['声音 · 全关', 'Sound · all off'],
  '配乐 · 关 · 环境音仍在': ['配乐 · 关 · 环境音仍在', 'Music off · ambience still on'],
  '环境音 · 开': ['环境音 · 开', 'Ambience · on'],
  '环境音 · 关 · 配乐仍在': ['环境音 · 关 · 配乐仍在', 'Ambience off · music still on'],
  '环境音 · 关': ['环境音 · 关', 'Ambience · off'],
  '界面音效 · 开': ['界面音效 · 开', 'UI sounds · on'],
  '界面音效 · 关': ['界面音效 · 关', 'UI sounds · off'],
  '配乐：开': ['配乐：开', 'Music: on'],
  '配乐：还没放行，点一下播放': ['配乐：还没放行，点一下播放', 'Music: waiting for a tap to play'],
  '配乐：关': ['配乐：关', 'Music: off'],
  '配乐': ['配乐', 'Music'],
  '配乐不可用': ['配乐不可用', 'Music unavailable'],
  '无配乐': ['无配乐', 'No music'],
  '配乐 · 开': ['配乐 · 开', 'Music · on'],
  '浏览器没放行 · 再点一下试试': ['浏览器没放行 · 再点一下试试', 'The browser didn\'t allow it · tap once more'],
  '配乐 · 关': ['配乐 · 关', 'Music · off'],
  '性能角标': ['性能角标', 'Perf badge'],

  // ── capture-routes.js：八条首发路线 + 气候标签 ────────────────────
  '晨光绕堡': ['晨光绕堡', 'Morning Circuit'],
  '贴着城堡草地圈东侧滑过，主堡和远山一起入画':
    ['贴着城堡草地圈东侧滑过，主堡和远山一起入画',
      'Skim past the east side of the castle meadow ring, keep and far ridges in frame'],
  '远堡湖光': ['远堡湖光', 'Castle Across the Lake'],
  '大圈南段回望远堡，湖面与草甸一路铺到天边':
    ['大圈南段回望远堡，湖面与草甸一路铺到天边',
      'The grand ring\'s south arc looks back at the keep; lake and meadow run to the horizon'],
  '云隙光抬头': ['云隙光抬头', 'Crepuscular Rays'],
  '镜头抬向太阳，主堡守在左侧，光扇铺满上半屏':
    ['镜头抬向太阳，主堡守在左侧，光扇铺满上半屏',
      'The lens tilts to the sun; the keep holds the left while shafts of light flood the top of frame'],
  '湖面低飞': ['湖面低飞', 'Lake Skim'],
  '压着湖面低飞，水光从机腹下掠过，城堡在左前方地平线上':
    ['压着湖面低飞，水光从机腹下掠过，城堡在左前方地平线上',
      'Hug the lake low; glittering water slides beneath, the castle on the horizon ahead-left'],
  '雪原绕堡': ['雪原绕堡', 'Snowfield Circuit'],
  '冬季绕城堡草地圈，雪原一路铺到山脚':
    ['冬季绕城堡草地圈，雪原一路铺到山脚',
      'A winter lap of the castle meadow, snowfield rolling down to the foothills'],
  '金湖回望': ['金湖回望', 'Golden Look-back'],
  '黄昏里越过秋林回望主堡，湖光在右侧铺开':
    ['黄昏里越过秋林回望主堡，湖光在右侧铺开',
      'At dusk, over autumn woods, a look back at the keep with lake light spreading to the right'],
  '春雨绕堡': ['春雨绕堡', 'Spring Rain Circuit'],
  '雨幕里贴着城堡滑过，屋檐、村道和远湖一起入画':
    ['雨幕里贴着城堡滑过，屋檐、村道和远湖一起入画',
      'Slide past the castle in the rain — eaves, village lanes and the far lake in one frame'],
  '湖湾远山': ['湖湾远山', 'Bay and Ridges'],
  '大圈北段掠过湖湾，草甸一路铺到城堡脚下':
    ['大圈北段掠过湖湾，草甸一路铺到城堡脚下',
      'The grand ring\'s north arc sweeps over the bay; meadow runs down to the castle\'s feet'],
  '晴': ['晴', 'Clear'],
  '阴': ['阴', 'Overcast'],
  '午后': ['午后', 'Afternoon'],

  // ── places.js：地标 label / blurb ───────────────────────────────
  '绕回塔尖，看晨光落在石墙上': ['绕回塔尖，看晨光落在石墙上', 'Around the spire as morning light lands on the stone walls'],
  '贴着院墙转一圈，看新修的石造庭院': ['贴着院墙转一圈，看新修的石造庭院', 'Skim the garden walls for a look at the new stone courtyard'],
  '压到水面上方，水线就在翅膀底下': ['压到水面上方，水线就在翅膀底下', 'Drop to just above the water — the shoreline glides under your wings'],
  '顺着田埂数风车，叶片一直在转': ['顺着田埂数风车，叶片一直在转', 'Follow the field ridges and count the turning windmills'],
  '白城堡': ['白城堡', 'White Castle'],
  '落在丘前草坡，仰看塔楼浮在林线上方': ['落在丘前草坡，仰看塔楼浮在林线上方', 'Settle on the hillside meadow; the towers float above the treeline'],
  '东湖村': ['东湖村', 'Eastvale'],
  '翻进谷地，落在村口的田埂上看小镇': ['翻进谷地，落在村口的田埂上看小镇', 'Cross into the valley and settle on the village paths overlooking the town'],
  '茜色谷': ['茜色谷', 'Westglow Vale'],
  '落在丘前草坡上，仰看白城堡的正面': ['落在丘前草坡上，仰看白城堡的正面', 'Settle on the meadow below the hill and face the white castle head-on'],
  '北汀湖庄': ['北汀湖庄', 'Northlake Villa'],
  '绕湖一圈，别墅群与白城堡同框': ['绕湖一圈，别墅群与白城堡同框', 'Circle the lake — the villas and the white castle in one frame'],
};

// t(k, vars)：无 ?lang 原样返回 k（零变化）；?lang=en 查 UI[k][1]，缺键兜底返回 k。
// vars 里 {name} 占位在两种语言下都会替换——中文键本身带 {n} 的条目替换后
// 与原拼接结果逐字节一致。
export const t = (k, vars) => {
  let s = IS_EN ? (UI[k]?.[1] ?? k) : k;
  if (vars) {
    for (const [n, v] of Object.entries(vars)) s = s.split(`{${n}}`).join(String(v));
  }
  return s;
};
