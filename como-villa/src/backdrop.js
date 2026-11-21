// 远景山环：接续近场地形，把湖对岸压成「霾里的一条线」
// 关键比例（按参考图反解）：对岸低丘 0.9–2 km、高 60–200 m；
// 西北粉灰岩峰 2.5–4.5 km；再远只剩霾——不能把山放近，放进画面就是一道墙
import * as THREE from 'three';
import { fbm, ridge as ridgeNoise } from './rng.js';
import { heightAt } from './terrain.js';
import { smoothstep, clamp } from './layout.js';
import { FOG_COLOR } from './sky.js';

const SEED = 771119;

// ---- 左上受光崖壁山体（参考图真正的左上主角）----
// 机位反解（v33 探针+投影几何实锤）：参考崖壁从水线直起到画顶——山脚
// h≈0 @1432 m（v≈0.115，仰角 −2.36°）、山顶 133 m 顶出画上缘，占画面
// v 0-0.115。旧墙 105-190 m 悬在 shore 丘之上（墙脚仰角 +1.8°），只占
// v<0.025 的窄条，v 0.03-0.10 露出 shore 前丘的灰紫霾——墙必须落水
function wallGate(x, z, r) {
  const theta = Math.atan2(-x, -z); // 北偏西弧度（西正）
  // 上坡道 (0.13,0.22) 就是渐隐带：崖壁主体在画面 x 0-0.15（theta 0.22-0.31，
  // 贴画左缘）全开，x 0.15-0.28 渐隐霾（v30/v31 实锤：下坡道放到画面内
  // 会盖掉参考的霾蓝底；砍上坡道大端则砍掉受光主体）。band 压窄 1100-1600：
  // 山脚 ~30 m @1120（v≈0.10）、山顶 133 m 顶出画；旧下坡 2450 让墙后拖着
  // 1 km 的余坡，把渐隐带整个占掉
  const azW = smoothstep(0.13, 0.22, theta) * (1 - smoothstep(0.30, 0.42, theta));
  const band = smoothstep(1100, 1150, r) * (1 - smoothstep(1380, 1600, r));
  return azW * band;
}
// 崖壁前坡门：r 850-1150 的 shore 前丘压掉（参考崖壁脚下直接是水线暗基座，
// 前丘会挡在崖壁前面读成第二层灰山）
function preWallGate(x, z, r) {
  const theta = Math.atan2(-x, -z);
  // 方位门下探到 0.04：参考 x 0.15-0.40 / v 0.064-0.085 是湖面+霾，
  // theta 0.06-0.10 的 shore 前丘全高时把水雾带读成灰 (180,184,187)
  // vs 参考雾蓝 (153,200,225)（v37 实锤）
  const azW = smoothstep(0.04, 0.16, theta) * (1 - smoothstep(0.32, 0.44, theta));
  return azW * smoothstep(850, 1000, r) * (1 - smoothstep(1150, 1250, r));
}
// 脊线左高右低：左缘顶出画（taper 1.0），右缘降到 ~0.62 没进霾（参考
// 右侧仍是一座剪影山，只是霾更重——不能把右半边高度砍没了）
function wallTaper(theta) {
  return 0.62 + 0.38 * smoothstep(0.15, 0.32, theta);
}

function farHeight(x, z) {
  const r = Math.hypot(x, z) || 1;
  const n = fbm(x * 0.0016, z * 0.0016, SEED, 4) * 0.5 + 0.5;
  const n2 = ridgeNoise(x * 0.0009, z * 0.0009, SEED + 5, 3);

  // 湖对岸：一圈低丘，0.8–2 km 那段就是参考图顶部的霾岸线（低，不能成墙）
  // 高度受地平线约束：俯角 20° 时画面顶部只留 ~2°。
  // 1.2–3 km 的对岸只能给到 40–150 m，再高就整个顶出画外（看不到）
  const shore = smoothstep(900, 1300, r) * (1 - smoothstep(2400, 3400, r));
  // 东侧（+X）由 terrain 的密林坡接管，背景环在那半边必须压下去，
  // 否则会从山坡后面露出一条灰带
  const eastGate = 1 - smoothstep(0.15, 0.62, x / r);
  // 岸线剪影必须有 100–200 m 级的起伏，否则就是一条平顶灰色板子
  const shoreN = fbm(x * 0.0055, z * 0.0055, SEED + 13, 4) * 0.5 + 0.5;
  // 崖壁前坡的 shore 前丘压掉：参考崖壁脚下直接是水线，前丘挡在崖壁
  // 前面读成第二层灰山（v33 探针实锤：左带 v 0.03-0.10 的 wg 0.4-0.79
  // 就是前丘顶点稀释了墙色）
  const pre = preWallGate(x, z, r);
  // 崖壁方位段（theta 0.02-0.31）的 shore 主体（r 900-2800）压掉 72%：
  // 参考同段只有渐隐崖壁剪影与水面，连绵前丘横贯 x 0.1-0.55 / v 0.02-0.10
  // 是水雾带「对一切改动免疫的灰」的真身（v41 染色探针：水雾带 = 墙 52%
  // + shore 绿山 44%，前丘 preWall 门只盖到 r 1250，shore 主体原封未动）。
  // 中央 theta<0.02 的远岸线不受影响（wallDir=0）
  const thetaS = Math.atan2(-x, -z);
  const wallDir = smoothstep(0.02, 0.10, thetaS) * (1 - smoothstep(0.28, 0.36, thetaS));
  const shoreDip = wallDir * smoothstep(900, 1200, r) * (1 - smoothstep(3000, 3600, r));
  let h = shore * eastGate * (8 + shoreN * 118 + Math.max(0, n2) * 26)
    * (1 - pre * 0.85) * (1 - shoreDip * 0.72);

  // 近距崖壁山体：从水线立起（山脚 ~30 m），两层 ridge 叠出 4-5 条竖脊
  const wg = wallGate(x, z, r);
  if (wg > 0.001) {
    const w1 = Math.max(0, ridgeNoise(x * 0.006, z * 0.006, SEED + 31, 4));
    const w2 = Math.max(0, ridgeNoise(x * 0.013, z * 0.013, SEED + 37, 3));
    // 高度预算：山脚 30 m @1120 → v≈0.10（参考水线 v≈0.115）；峰值
    // 30+60+45=135 m @1380 顶出画上缘。旧地板 105 让墙脚悬在 +1.8°、
    // 只占 v<0.025 的窄条，墙下露出 shore 前丘灰紫带（v33 实锤）
    h += wg * wallTaper(Math.atan2(-x, -z)) * (30 + (w1 * 0.6 + w2 * 0.4) * 60 + n * 45);
  }

  // 西北更远的高峰项砍掉：nw 权重在 theta 0.06-0.21（画面 x 0.15-0.37 的
  // 霾蓝底）也有 0.85-0.95，r 4-5 km 处被 0.92 顶格霾读成灰山伸进画顶，
  // 右带被拉成中性灰 (188,190,192) vs 参考霾蓝 (162,198,220)（v34 实锤）。
  // 崖壁已由 massif 项承担，画面内不再需要第二层远山


  // 东侧近坡由 terrain 的 hillHeight 负责，背景不再叠（叠了就是一道绿墙）。
  // 钳 -14 会把水下占位面抬到 -14（颜色循环的 under 满霾判定 h<-18 就
  // 永远不命中，v37-v39 水雾带三轮无反应的根因）——钳深一点让占位面
  // 真正沉到判定线以下
  return Math.max(h, -24);
}

export function buildBackdrop(scene) {
  const R0 = 320, R1 = 6400, NA = 300, NR = 80;
  const verts = [], idx = [], cols = [];
  const c = new THREE.Color();
  const haze = new THREE.Color();
  // 崖壁受光粉白 / 背光灰紫 / 暗斑（崖面植被簇）——参考实测三档：
  // 受光 (208,188,196)、渐隐霾 (152,196,218)、暗斑 (98,158,190)
  const wall = new THREE.Color();
  // 暗斑 = 霾里的植被剪影：比雾暗一档但保持雾的蓝色相（参考实测 98,158,190，
  // b>r——旧值 (0.22,0.40,0.52) 经雾 lerp 后读成中性深灰 86,92,97，蓝相丢了）
  const darkSpot = new THREE.Color().setRGB(0.30, 0.46, 0.58, THREE.SRGBColorSpace);

  for (let j = 0; j <= NR; j++) {
    const t = j / NR;
    const r = R0 + (R1 - R0) * (t * t);
    for (let i = 0; i <= NA; i++) {
      const a = (i / NA) * Math.PI * 2;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      const far = farHeight(x, z);
      const near = r < 460 ? heightAt(x, z) : -22;
      const blend = smoothstep(300, 760, r);
      const h = near * (1 - blend) + far * blend;
      verts.push(x, h, z);

      // 颜色：对岸低丘=霾里的深林，远处高峰=受光粉灰石灰岩（参考图左上角那一面）
      const n = fbm(x * 0.004, z * 0.004, SEED + 9, 3) * 0.5 + 0.5;
      const n3 = fbm(x * 0.011, z * 0.011, SEED + 21, 3) * 0.5 + 0.5;
      const alpine = smoothstep(150, 330, h);
      // 低丘：深青灰绿
      c.setRGB(0.10 + n * 0.07, 0.135 + n * 0.07, 0.105 + n * 0.055, THREE.SRGBColorSpace);
      // 高峰：背光面灰紫，受光面暖粉
      const lit = clamp(n3 * 1.35 - 0.15, 0, 1);
      const pk = new THREE.Color().setRGB(
        0.40 + lit * 0.44,
        0.36 + lit * 0.34,
        0.42 + lit * 0.26,
        THREE.SRGBColorSpace,
      );
      c.lerp(pk, alpine);

      // ---- 近距崖壁山体：受光/背光 + 暗斑，霾给到能看清崖壁结构的档 ----
      const wg = wallGate(x, z, r);
      let wallLit = 0;
      if (wg > 0.001) {
        const thetaW = Math.atan2(-x, -z);
        // 受光按方位渐变：太阳在画面外正西，参考图左缘（theta 大）是受光粉、
        // 向右渐隐霾。坡向梯度 dhx 实测只有 ±0.3（ridge 噪声坡缓），
        // clamp(dhx*0.55) 让 wallLit≤0.16、整面墙读成背光灰被霾吞掉（v29 实锤）
        // ——方位主导 + 坡向只做 ±22% 起伏
        const dhx = (farHeight(x + 30, z) - farHeight(x - 30, z)) / 60;
        const face = clamp(0.5 + dhx * 1.4, 0, 1);
        wallLit = (0.28 + 0.72 * smoothstep(0.10, 0.26, thetaW)) * (0.70 + 0.30 * face);
        const nSpot = fbm(x * 0.02, z * 0.02, SEED + 41, 3) * 0.5 + 0.5;
        // 可见剪影主要是远坡高顶点（hz 0.6-0.8）——本体色必须「强粉高亮」
        // 才能在重霾后剩得出受光粉 (208,188,196)；温和的薰衣草粉被霾吃平
        // （probeC 纯红可见 vs K=1.55 柔粉不可见，实锤）。受光端 r:g≈1.36。
        // wallLit 均值 0.74 时受光粉中位卡在 174-181（v29-v32 三轮实测），
        // ref 207——渐变下限/坡向权重/霾减免三处一起抬才够
        wall.setRGB(
          0.55 + wallLit * 0.48,
          0.52 + wallLit * 0.35,
          0.58 + wallLit * 0.31,
          THREE.SRGBColorSpace,
        );
        const alpW = smoothstep(0, 18, h);
        c.lerp(wall, wg * alpW);
        // 暗斑只进受光主体带（theta>0.14）：渐隐带（theta<0.22→霾里）的
        // 参考剪影是均匀蓝灰，暗斑把过渡带 g/b 拉低 16/28（v46 实锤）
        c.lerp(darkSpot, wg * alpW * smoothstep(0.55, 0.82, nSpot) * 0.50
          * smoothstep(0.14, 0.22, thetaW));
      }

      // 大气透视：湖面在 1.3 km 处已被雾吃掉 96%（≈雾色 185,203,219），
      // 对岸只霾 0.42 时和湖面接出一条硬边。对岸必须跟着湖面一起发白；
      // 崖壁山体单独减霾（参考受光面 ~0.45、右缘渐回全霾），否则山读不出来
      // 崖壁霾减免随方位渐变：左缘（受光粉）减得最深；渐隐带（theta<0.22）
      // 不吃减免——参考同带是「雾里隐约的蓝灰剪影+水面」，而减免后的墙坡
      // (wall 背光端线性≈0.26,0.23,0.29) 会把水雾带读成中性灰 (177,180,183)
      // vs 参考雾蓝 (153,200,225)（v36 反推实锤：水雾带视线 0-1° 俯角打在
      // r 1150-1200 的墙坡上）。
      // 水下占位面（h<-15，water 网格半径 3200 之外由它顶替「超远水面」，
      // 视线 v 0.075 落在 r≈6500）直接给满霾：低丘色混 8% 会把远水拉灰
      const under = h < -15;
      const hz = under ? 0.97 : Math.max(0, Math.min(0.92, 0.30 + Math.pow(r / 2200, 1.15) * 0.70)
        - wg * (0.42 + 0.35 * smoothstep(0.08, 0.30, Math.atan2(-x, -z)))
        * smoothstep(0.16, 0.26, Math.atan2(-x, -z)));
      haze.setRGB(hz, hz, hz);
      c.lerp(FOG_COLOR, haze.r);
      cols.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j < NR; j++) {
    for (let i = 0; i < NA; i++) {
      const a = j * (NA + 1) + i, b = a + NA + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // 雾已按距离烘进顶点色；再叠一层 scene.fog 会双重消光，
  // 2.2 km 外的粉灰岩峰被直接抹平（参考图里它是能看见的）
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
