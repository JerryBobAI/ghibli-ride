// 礁石：位移二十面体实例。岬尖的主岩体决定剪影，岸线碎石负责「脏边」
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, fbm } from './rng.js';
import { heightAt } from './terrain.js';
import {
  ridgeCenterX, ridgeHalfWidthW, ridgeHalfWidthE, smoothstep, clamp,
} from './layout.js';

const SEED = 661219;

// 单块岩石几何：二十面体细分后按方向噪声位移，底面压平（沉在水里/岩缝里）
function boulderGeometry(detail, seed, jag = 0.34) {
  const rng = mulberry32(seed);
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const n = p.count;
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, y, z) || 1;
    const dx = x / r, dy = y / r, dz = z / r;
    // 三层噪声叠位移：大碎块 + 棱面 + 细裂
    const d1 = fbm(dx * 1.9 + seed * 0.01, dz * 1.9 - dy * 1.3, seed + 1, 3);
    const d2 = fbm(dx * 5.0, dy * 4.2 + dz * 3.1, seed + 2, 2);
    const d3 = fbm(dx * 13.0 + dz * 9.0, dy * 11.0, seed + 3, 2);
    // 高频权重加大：低频位移出的是光滑圆馒头，参考礁石是棱角碎块
    // （0.32→0.42 / 0.13→0.22，轮廓的锯齿感全靠这两层）
    const k = 1 + d1 * jag + d2 * jag * 0.42 + d3 * jag * 0.22;
    p.setXYZ(i, x * k, y * k * 0.82, z * k);
  }
  // 底切：y<-0.45 收成平底（避免球形底露出水面像浮冰）
  for (let i = 0; i < n; i++) {
    const y = p.getY(i);
    if (y < -0.42) p.setY(i, -0.42 - (y + 0.42) * 0.15);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function buildRocks(scene) {
  const rng = mulberry32(SEED);
  // 细分必须够密：flatShading 下每个三角面就是一块平面，detail=2 在 6 m 巨石上
  // 是 1.5 m 的大平板（一眼低模）；detail 3/4 把面压到 0.2–0.4 m 才像风化石灰岩
  const geos = [0, 1, 2, 3].map((i) => boulderGeometry(3, SEED + i * 97, 0.30 + i * 0.035));
  const heroGeos = [0, 1, 2].map((i) => boulderGeometry(4, SEED + 500 + i * 131, 0.32 + i * 0.05));

  // 实例色走 instanceColor；几何没有 color 属性，不能开 vertexColors
  // （开着会让缺失属性读成 0 → 全黑石头）
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.93, metalness: 0.0, flatShading: true,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRW = (modelMatrix * vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRW;
        float rhash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float rvn(vec2 p){
          vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
          return mix(mix(rhash(i), rhash(i+vec2(1,0)), u.x),
                     mix(rhash(i+vec2(0,1)), rhash(i+vec2(1,1)), u.x), u.y)*2.0-1.0;
        }
        float rfbm(vec2 p){ float s=0.0,a=0.5,n=0.0; for(int i=0;i<4;i++){ s+=rvn(p)*a; n+=a; a*=0.5; p*=2.1; } return s/n; }`)
      .replace('#include <dithering_fragment>', `
        {
          float n = rfbm(vRW.xz * 0.9 + vRW.y * 0.4);
          float n2 = rfbm(vRW.xz * 3.4 + 7.0);
          float crack = smoothstep(0.42, 0.72, abs(n));
          gl_FragColor.rgb *= 0.80 + 0.20 * smoothstep(-0.6, 0.8, n) - crack * 0.10;
          gl_FragColor.rgb *= 0.94 + 0.10 * n2;
          // 水线湿带 + 水下偏暗青（岩石没入水里的部分）
          float wet = smoothstep(2.0, 0.1, vRW.y);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(0.42, 0.46, 0.44), wet * 0.75);
        }
        #include <dithering_fragment>`);
  };

  const items = []; // {x,y,z, sx,sy,sz, ry, tint, hero}
  const push = (x, z, y, s, hero = 0) => {
    items.push({
      x, y, z,
      // 扁板岩而不是卵石：厚度只有宽度的三成，才叠得出「一层压一层」的层理；
      // 之前 sy 0.55–0.90 让整片岬尖读成一堆球状巨石（一眼 CG）
      sy: s * (0.28 + rng() * 0.20),
      sx: s * (0.86 + rng() * 0.65),
      sz: s * (0.86 + rng() * 0.65),
      ry: rng() * Math.PI * 2,
      tint: 0.84 + rng() * 0.32,
      // 苔痕必须极少、且只在小碎石上：大块长苔会变成一块绿毯子压在岬尖上
      moss: rng() < 0.07 && s < 2.0,   // rng 先摇，短路会让后面的布点整体错位
      hero,
    });
  };

  // 1) 岬尖：光靠 heightfield 出不来「碎板岩」——铺一层半埋的中等岩块，
  // 顶面才不是一块光滑的面团（参考图那片礁石是层层叠叠的板块）
  // s 上限 3.4→2.2：南段窄柱（tipTaper 后全宽 ~10 m）上 4 m 巨岩比柱子
  // 还宽，读成一排馒头（v48 目检）；profile 压低后 z>50 岩块自动被
  // y<-4 门控砍掉
  for (let i = 0; i < 118; i++) {
    const z = 38 + rng() * 44;
    const w = (ridgeHalfWidthW(z) + ridgeHalfWidthE(z)) / 2;
    const x = ridgeCenterX(z) + (rng() * 2 - 1) * w * 1.15;
    const y = heightAt(x, z);
    if (y < -4) continue;
    // 崖壁面 (z>43 的低处) 不铺块：第 1 组原来从崖顶一路铺到水线，扁岩块
    // 湿带暗化后在崖壁下段叠出横纹锯齿带，投在画底 v 0.88-0.92（v53 掩膜
    // 8.3% 真身，采样像素 v=0.888 湿带暗褐吻合；参考崖壁是干净层理面
    // 竖落入水）——只留崖顶缓台 (y≥8)
    if (z > 43 && y < 8.0) continue;
    // 落水段/纯水带不出碎块：z>46.5(崖顶) 以南只留高处
    if (z > 46.5 && y < 1.5) continue;
    const s = 1.3 + rng() * rng() * 2.2;
    push(x, z, y - s * 0.24, s, s > 3.0 ? 1 : 0);
  }
  // 2) 主岩体：几块决定剪影的巨岩（池台正下方与左右）。
  // z=56/59 两块挪进崖壁区（44-46.5）：profile 压低后它们原来蹲的
  // z 52-59 已是水下（画底 v0.90+ 是参考的纯水带），巨岩贴水线会
  // 在画底缘复现「岩摊到边」（v48 目检）。改坐标不动项数——rng 序列不变
  const heroSpots = [
    [-8, 42, 3.4], [2, 46, 3.9], [9, 46, 3.2], [14, 43, 2.8],
    [-3, 46, 2.9], [6, 44, 2.4], [-11, 43, 2.6],
  ];
  for (const [x, z, s] of heroSpots) {
    const y = Math.max(heightAt(x, z), -2);
    push(x + (rng() - 0.5) * 1.5, z + (rng() - 0.5) * 1.5, y - s * 0.30, s * (0.9 + rng() * 0.3), 1);
  }
  // 3) 岸线碎石带（岬两侧 + 根部）
  // z>43.5 清掉：碎石沿脊线两侧排成两列，在崖壁落水段 (44-50) 叠出水线
  // 锯齿横纹带，投在画底 v 0.88-0.92（v54 掩膜 9.3% 真身；v53 已清第 1 组
  // 但这组 y>-6 门拦不住贴崖壁的碎块）。参考崖壁脚水线干净，只有窄白沫线
  for (let i = 0; i < 220; i++) {
    const z = -95 + rng() * 165;
    if (z > 43.5) continue;
    const side = rng() < 0.5 ? -1 : 1;
    const w = side < 0 ? ridgeHalfWidthW(z) : ridgeHalfWidthE(z);
    const x = ridgeCenterX(z) + side * w * (0.78 + rng() * 0.55);
    const y = heightAt(x, z);
    if (y < -6 || Math.abs(x) > 240) continue;
    // 贴水线才留：旧门让圆扁碎石悬在崖壁半腰（用户截图实锤，参考低翼
    // 下方崖壁是干净层理面+贴水窄礁）——|y|>1.5 的半腰石堆清掉
    if (Math.abs(y) > 1.5) continue;
    const s = 0.5 + rng() * rng() * 2.8;
    push(x, z, y - s * 0.30, s);
  }
  // 4) 水下礁石（浅滩里露出来的暗斑，水 shader 之外的第二层证据）
  for (let i = 0; i < 90; i++) {
    const z = 40 + rng() * 44;
    const w = (ridgeHalfWidthW(z) + ridgeHalfWidthE(z)) / 2;
    const x = ridgeCenterX(z) + (rng() * 2 - 1) * w * 1.75;
    const y = heightAt(x, z);
    if (y < -9 || y > -0.4) continue;
    const s = 0.5 + rng() * 1.9;
    push(x, z, y - s * 0.25, s);
  }
  // 5) 东侧崖脚（画面右的岩壁）
  for (let i = 0; i < 70; i++) {
    const z = 6 + rng() * 62;
    const x = 26 + rng() * 26;
    const y = heightAt(x, z);
    if (y < -3) continue;
    const s = 1.2 + rng() * rng() * 4.5;
    push(x, z, y - s * 0.28, s, s > 4 ? 1 : 0);
  }

  // ---- 实例化：普通 / 主岩两桶 ----
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();

  const normal = items.filter((it) => !it.hero);
  const hero = items.filter((it) => it.hero);
  const buckets = geos.map(() => []);
  normal.forEach((it, i) => buckets[i % geos.length].push(it));
  const heroBuckets = heroGeos.map(() => []);
  hero.forEach((it, i) => heroBuckets[i % heroGeos.length].push(it));

  const place = (geo, list) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      e.set((rng() - 0.5) * 0.35, it.ry, (rng() - 0.5) * 0.22);
      q.setFromEuler(e);
      v.set(it.x, it.y, it.z);
      s.set(it.sx, it.sy, it.sz);
      m.compose(v, q, s);
      mesh.setMatrixAt(i, m);
      // 石灰岩暖米色（与 terrain rockA 同色相 r:g≈1.2，两套成分才连成一片岩体；
      // 上一版 [0.78,0.69,0.57] 偏土黄，叠在灰白 terrain 上读成「灰底撒黄饼干」）
      const base = it.moss ? [0.42, 0.46, 0.33] : [0.80, 0.66, 0.52];
      c.setRGB(
        base[0] * it.tint, base[1] * it.tint, base[2] * it.tint,
        THREE.SRGBColorSpace,
      );
      mesh.setColorAt(i, c);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  buckets.forEach((list, i) => place(geos[i], list));
  heroBuckets.forEach((list, i) => place(heroGeos[i], list));
}
