// 半岛地形：脊线剖面 + 侧向衰减 + 东侧山坡 + 台地压平
// heightAt 是唯一事实源（贴地布点/水深查表都读它）
import * as THREE from 'three';
import { fbm } from './rng.js';
import {
  ridgeCenterX, ridgeHalfWidthW, ridgeHalfWidthE, ridgeHeight, hillHeight,
  smoothstep, clamp, LEVEL,
} from './layout.js';

const SEED = 20261119;

// 圆角矩形遮罩：内部 1、外部 0，feather 为过渡带宽度
export function rectMask(x, z, x0, x1, z0, z1, feather = 6) {
  const dx = Math.max(x0 - x, 0, x - x1);
  const dz = Math.max(z0 - z, 0, z - z1);
  const d = Math.hypot(dx, dz);
  return 1 - smoothstep(0, feather, d);
}

export function heightAt(x, z) {
  const cx = ridgeCenterX(z);
  const w = x < cx ? ridgeHalfWidthW(z) : ridgeHalfWidthE(z);
  const d = Math.abs(x - cx) / w;

  let h;
  if (d < 1) {
    // 脊侧剖面：顶部略平、肩部陡（^0.62 让山肩更宽）
    h = ridgeHeight(z) * Math.pow(1 - d * d, 0.62);
  } else {
    // 岬脚外：浅台 6m → 快速跌入湖床
    const out = (d - 1) * w; // 离脊脚的水平米数
    // 水下浅台：前 18 m 只降到 -6（参考图里礁脚外一圈亮青绿浅水），之后才掉深
    h = -0.8 - 6 * smoothstep(0, 18, out) - 19 * smoothstep(18, 78, out);
  }

  // 东侧密林山坡 + 北侧大陆（hillHeight 在湖面为 0，直接叠；不能用 softMax，
  // 否则会把 -24 m 的湖底抬到水面以上）
  const hill = hillHeight(x + fbm(x * 0.01, z * 0.01, SEED + 3, 2) * 6, z);
  h += hill;

  // 山体细节（台地内稍后压平）
  const detail = fbm(x * 0.035, z * 0.035, SEED + 11, 4) * (1.0 + Math.max(0, h) * 0.10)
    + fbm(x * 0.11, z * 0.11, SEED + 23, 3) * 0.55
    + fbm(x * 0.42, z * 0.42, SEED + 37, 2) * 0.42;   // 半米级碎起伏，裸岩带才不平
  h += detail * (0.35 + 0.65 * smoothstep(-2, 4, h));

  // 低翼下方岩肩已删（用户对照参考局部图裁决 2026-11-20）：参考里低翼
  // 直接悬到湖面，短粗蘑菇头柱扎进水里，没有岩台。删掉后西端下方回到
  // 自然地形（heightAt(-20,12)≈0.35m 的窄礁脚），柱脚落礁脚/水里

  // 别墅台地压平（岩肩被削成平台，建筑才坐得稳）。西界收到 -16.5：
  // 低翼西端 x<-16.5 悬挑在岬脚外
  const plat = rectMask(x, z, -16.5, 32, -22, 26, 5.5);
  h = h * (1 - plat) + LEVEL.plateau * plat;

  // 岬尖裸岩带做水平层理：把高度往 1.7 m 的台阶上拉（参考图那圈「叠饼」礁石）。
  // 只在 z>28、离台地足够远的低处生效，别动到建筑与草坪
  // 层理台阶只给岬尖（x<24）：东侧林的坡面一旦也台阶化，整面崖会变成梯田
  // 落水段 (崖顶 9.2→−1.5 的竖直面, v55 起在 z 44.5-46) 必须关掉：台阶钳位
  // 把 h 拉回 1.7 m 台阶，崖脚出水锯齿投在画底（参考崖壁是干净竖落入水，
  // 锯齿叠饼是旧「宽板」结构的残留语义）
  const bare = smoothstep(28, 42, z) * (1 - smoothstep(43.8, 44.5, z))
    * (1 - plat) * (1 - smoothstep(24, 34, x))
    * smoothstep(0.2, 2.0, h);
  if (bare > 0.001) {
    const st = 1.7;
    const q = (Math.floor(h / st) + 0.5) * st;
    h = h * (1 - bare * 0.70) + q * (bare * 0.70);
  }

  // 岬尖水缝：参考礁裙不是一整块连通板，是分离岩柱、缝里见水
  // （v47 目检实锤：渲染是宽板+边缘圆钝岩团，参考两条深色水缝把岩裙
  // 切成窄柱、三面环水）。缝沿南北走向（z 向）切开岩柱，压到 -4.5 m
  // 让水面 shader 读出深水缝；布点读 heightAt，缝里的岩块/植被被
  // y<-4 / h<2 门控自然清掉
  const gapZ = smoothstep(43.5, 45.5, z) * (1 - smoothstep(64, 72, z));
  if (gapZ > 0.001) {
    const gcx = ridgeCenterX(z);
    // 主缝偏东（参考图主缝在岩裙中轴偏右），副缝更窄靠西——切出
    // 西窄柱 / 中宽柱 / 东残柱的三柱观感。崖壁落水段 (44.5-46) 缝
    // 必须切透：v56 缝在崖壁面上只读成浅色痕，参考是竖向豁口见水
    const g1 = Math.exp(-Math.pow((x - (gcx + 2.4)) / 2.4, 2));
    const g2 = Math.exp(-Math.pow((x - (gcx - 3.2)) / 1.5, 2));
    const gap = Math.min(1, g1 + g2 * 0.85) * gapZ;
    h = h * (1 - gap) + (-4.5) * gap;
  }

  return h;
}

export function terrainNormal(x, z, eps = 1.2) {
  const hL = heightAt(x - eps, z), hR = heightAt(x + eps, z);
  const hD = heightAt(x, z - eps), hU = heightAt(x, z + eps);
  return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
}

// 水深（米，正值表示水下多少米）——水面 shader 的浅滩查表用
export function waterDepth(x, z) {
  return Math.max(0, -heightAt(x, z));
}

export function buildTerrain(scene) {
  // 2 m 一格的网格在 90 m 外的岬尖就是一块块平板；620 段把近景面压到 0.55 m，
  // 层理/裂隙才立得住（单次绘制，静态，代价可接受）
  const SIZE = 760, SEG = 620;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0.0, color: 0xffffff });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNorm;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWNorm = normalize(mat3(modelMatrix) * normal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; varying vec3 vWNorm;
        float thash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float tvn(vec2 p){
          vec2 i = floor(p), f = fract(p);
          vec2 u = f*f*(3.0-2.0*f);
          return mix(mix(thash(i), thash(i+vec2(1,0)), u.x),
                     mix(thash(i+vec2(0,1)), thash(i+vec2(1,1)), u.x), u.y)*2.0-1.0;
        }
        float tfbm(vec2 p){
          float s=0.0,a=0.5,n=0.0;
          for(int i=0;i<5;i++){ s+=tvn(p)*a; n+=a; a*=0.5; p*=2.07; }
          return s/n;
        }
        float tridge(vec2 p){
          float s=0.0,a=0.5,n=0.0;
          for(int i=0;i<4;i++){
            float v = tvn(p);
            s += pow(1.0 - sqrt(v*v + 0.02), 2.0) * a; n += a; a *= 0.55; p *= 2.1;
          }
          return s/n;
        }
        vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float y = vWPos.y;
          float slope = 1.0 - clamp(vWNorm.y, 0.0, 1.0);
          vec2 q = vWPos.xz;

          // ---- 岩壁：层理 + 裂隙（参考图受光面是暖米白，背光偏灰棕）----
          float strata = sin(y * 2.2 + tfbm(q * 0.09 + 3.1) * 3.0 + q.x * 0.06);
          float layer = 0.78 + 0.22 * smoothstep(-0.7, 0.9, strata);
          float crack = smoothstep(0.55, 0.92, tridge(q * 0.45 + 11.0));
          // 水平层：按高度量化成岩层带，远看才有石灰岩的「叠饼」感
          float band = floor(y * 1.7 + tfbm(q * 0.05 + 2.0) * 2.0);
          float bandN = thash(vec2(band, 3.7));
          // 反照率要压下来：正午偏斜的太阳下 0.72 的米白会直接过曝成一片沙滩
          // 掩膜口径的参考岩中位 (138,110,78) r:g≈1.25、r:b≈1.77——比受光亮面
          // #b7a48e（r:g=1.12）暖得多。上一轮降到 1.14 后掩膜掉到 r:g=1.09
          // 变灰白（实锤：去黄方向反了）；回调到暖米白
          vec3 rockA = lin(vec3(0.84, 0.64, 0.44));
          vec3 rockB = lin(vec3(0.45, 0.33, 0.20));
          float rn = tfbm(q * 0.12 + 7.7) * 0.55 + 0.55;
          vec3 rock = mix(rockB, rockA, clamp(rn, 0.0, 1.0));
          // 中高频斑驳（2 m 级）+ 细裂隙（1.2 m 级）：远看才有岩石颗粒感
          // 暗端 0.78→0.82：近景色相已对、只欠 6% 亮度，抬 floor 不抬饱和
          rock *= 0.82 + 0.48 * (tfbm(q * 0.55 + 5.1) * 0.5 + 0.5);
          // 3–6 m 的大块明暗：这一层是「岩石」和「沙丘」的分界，缺了就整片糊成沙地
          rock *= 0.84 + 0.32 * (tfbm(q * 0.17 + 8.3) * 0.5 + 0.5);
          rock *= layer * (0.88 + 0.16 * bandN);
          rock *= 1.0 - crack * 0.42;
          // 水平层缝：每 1.9 m 一道窄暗线。1.2 m 的几何台阶在 1.22 m 的网格上
          // 直接走样成疙瘩，层理只能靠颜色画——这是岬尖从「卵石堆」变回石灰岩
          // 的关键一项。只给岬尖与东崖，建筑台地/草坪附近不能出现
          float tipW = clamp(smoothstep(26.0, 40.0, vWPos.z) + smoothstep(30.0, 42.0, vWPos.x), 0.0, 1.0);
          float seamy = fract(y * 0.52 + tfbm(q * 0.045 + 2.0) * 0.30);
          float seam = smoothstep(0.78, 0.94, seamy) * (1.0 - smoothstep(0.94, 1.0, seamy));
          rock *= 1.0 - tipW * seam * 0.42;
          // 陡壁的竖向裂隙：只有横向层缝时整面崖读成一摞饼干，加点竖纹才立得住
          float vf = smoothstep(0.30, 0.62, slope) * (0.5 + 0.5 * tfbm(vec2(q.y * 1.1, q.x * 0.25 + 3.0)));
          rock *= 1.0 - vf * 0.22;
          float crev = smoothstep(0.52, 0.90, tridge(q * 0.85 + 17.0));
          rock *= 1.0 - crev * 0.72;
          // 层理立面：陡面（台阶立壁）压暗，平顶保持亮——远看才有「叠饼」的横条
          float bareW = smoothstep(30.0, 44.0, vWPos.z) * smoothstep(0.5, 2.0, y);
          // 立面压暗只做轻微：参考图南向崖壁虽背光仍是亮米白（石灰岩反照率高，
          // 阴影里也发白）；压到 0.36 就成了暗棕土坡
          rock = mix(rock, rock * 0.62, smoothstep(0.22, 0.52, slope) * bareW);

          // ---- 地被：缓坡几乎全被灌丛/草覆盖，只有陡壁露岩 ----
          float vegN = tfbm(q * 0.14 + 19.0) * 0.5 + 0.5;
          vec3 vegA = lin(vec3(0.20, 0.275, 0.170));
          vec3 vegB = lin(vec3(0.35, 0.42, 0.275));
          vec3 veg = mix(vegA, vegB, smoothstep(0.30, 0.75, vegN));
          veg *= 0.82 + 0.36 * (tfbm(q * 1.1 + 41.0) * 0.5 + 0.5);
          // 10 m 级的大块明暗：亚米级的噪声在成片里是亚像素的，看不出来，
          // 地面因此读成一整块纯色板。这一层才是「草地有东西」的证据
          veg *= 0.76 + 0.48 * (tfbm(q * 0.09 + 27.0) * 0.5 + 0.5);
          // 枯草 / 土斑
          veg = mix(veg, lin(vec3(0.35, 0.31, 0.17)), smoothstep(0.58, 0.92, tfbm(q * 0.22 + 61.0)) * 0.42);

          float vegT = smoothstep(0.52, 0.26, slope) * smoothstep(0.6, 2.6, y);
          // 高处草地只给西侧半岛，东侧山坡一律交给下面的林相（否则山坡上部
          // 会露出一大片亮草，像滑雪道）
          vegT = max(vegT, smoothstep(0.60, 0.32, slope) * smoothstep(14.0, 20.0, y)
                          * (1.0 - smoothstep(34.0, 50.0, vWPos.x)));
          // 岬尖（z>34）是裸岩：参考图里池台前方全是米白礁石，没有草地
          vegT *= 1.0 - smoothstep(32.0, 46.0, vWPos.z) * smoothstep(0.6, 2.2, y);
          vec3 col = mix(rock, veg, vegT);

          // ---- 东侧林坡：深绿打底 + 秋色斑，按树冠尺度成片 ----
          float fa = tfbm(q * 0.052 + 31.0) * 0.5 + 0.5;   // 林相大块
          float fb = tfbm(q * 0.21 + 71.0) * 0.5 + 0.5;    // 树冠斑
          vec3 fCol = mix(lin(vec3(0.125, 0.175, 0.125)), lin(vec3(0.215, 0.270, 0.185)),
                          smoothstep(0.34, 0.78, fb));
          // 秋色斑：参考图右侧山坡大片锈橙/铜黄混在深绿里，不是纯绿林
          fCol = mix(fCol, lin(vec3(0.46, 0.26, 0.10)), smoothstep(0.52, 0.80, fa) * 0.68);
          fCol *= 0.78 + 0.48 * fb;
          // 林线从 x≈40 起：主屋东侧先露一段米白陡崖（参考图右侧那面石壁），
          // 崖顶以上才是密林
          // 陡面留岩、缓面成林：只按 x 划界会把整面崖壁涂成一条 200 m 长的
          // 米白色大方块（实锤），坡度的门控才是自然的岩林交界
          // slope 门放宽到 0.42：崖脚缓坡（<25°）也曾被画成岩色——渲染右缘
          // 稀疏感的一半来自「树长在岩色地上」，地面先成林相，树才融进去
          float forestT = smoothstep(34.0, 50.0, vWPos.x) * smoothstep(3.0, 12.0, y)
                        * smoothstep(0.92, 0.42, slope);
          col = mix(col, fCol, forestT);
          // DYE-PROBE 已撤:terrain 水下染蓝行删除

          // ---- 水线：湿石 + 藻带 ----
          float wet = smoothstep(1.6, 0.1, y) * (1.0 - smoothstep(-1.6, -0.2, y));
          col = mix(col, lin(vec3(0.24, 0.26, 0.20)) * (0.7 + 0.5 * (tfbm(q * 2.3 + 9.0) * 0.5 + 0.5)), wet * 0.75);
          float algae = smoothstep(1.2, 0.1, abs(y - 0.4)) * smoothstep(0.45, 0.8, tfbm(q * 3.4 + 61.0) * 0.5 + 0.5);
          col = mix(col, lin(vec3(0.26, 0.31, 0.18)), algae * 0.5);

          // ---- 水下：浅礁仍是米白，深处压暗转青 ----
          col = mix(col, lin(vec3(0.36, 0.42, 0.34)), smoothstep(0.0, -2.5, y) * 0.55);
          col *= 1.0 - clamp(-y / 10.0, 0.0, 1.0) * 0.35;

          diffuseColor.rgb *= col;
        }`);
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}
