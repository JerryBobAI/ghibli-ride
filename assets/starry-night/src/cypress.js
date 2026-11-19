// 柏树：参考画里的火焰形。用旋转体 + 角向「棱」调制做竖向隆起，
// 表面贴竖向油画笔触。
// 实测参考（2026-11-18 python 采样树体）：主体 p25 #111813 / p50 #1c221d 近黑绿，
// 高光 p95 #71879e 是**冷蓝灰**（天光反射），只有极少量暖褐笔触——别再刷暖棕。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { fbm, clamp, lerp, smoothstep } from './field.js';
import { heightAt, paintTexture } from './terrain.js';
import { heightToNormal } from './painter.js';

function cypressTexture(seed) {
  const { canvas, height } = paintTexture({
    w: 512, h: 1024, seed,
    colorAt: (u, v, r) => {
      const n = fbm(u * 7, v * 5, 4, seed);          // 大块明暗结构
      const fine = fbm(u * 26, v * 9, 3, seed + 5);  // 沿树身的细碎变化
      // 高光必须**按笔**随机：前几轮用平滑正弦脊线做受光，
      // 绕树一周只有 6 个 2.7m 宽的光带，整棵树读成抛光的石头。
      // 参考画是一根根亮蓝灰短笔，所以这里让约 1/4 的笔随机变亮。
      const isHi = r.f() < 0.30 + (n - 0.5) * 0.22;
      // 提亮不能用天光蓝：整株树会变成结霜的白斑。参考树的亮部是**深橄榄绿**，
      // 冷蓝灰只留给极少数边缘受光
      const coolHi = [72, 90, 84];
      const warmHi = [92, 64, 38];                   // 少量暖褐
      const hi = r.f() < 0.15 ? warmHi : coolHi;
      // 底色抬一档：原来是 6..24 的近黑，整棵树读成一块抛光黑曜石。
      // 参考树体 p50 #1c221d 是**带绿的深色**，不是纯黑
      // 底色再抬一档：实测树体下部 p50 (19,26,31)，参考 (55,70,73)，整棵树读成
      // 一块没有笔触的黑片。顶点色平均还要再乘 ~0.75，所以贴图端要更高
      // 绿偏要收：核心原来是 G 比 B 高 4 级、比 R 高 12 级，整株树在满屏钴蓝里
      // 读成一块橄榄绿苔藓。参考柏树实测 p50 (23,28,24) 是三通道几乎相等、
      // 压在 village 暗部以下的近黑；我们的 (28,44,40) 高了 1.6 倍
      const core = [18 + 32 * fine, 24 + 40 * fine, 22 + 38 * fine];
      const base = isHi
        ? core.map((c, i) => lerp(c, hi[i], 0.55 + 0.45 * fine))
        : core;
      const k = (0.88 + r.f() * 0.24) * (1 - 0.22 * smoothstep(0.55, 1.0, v));
      return base.map((c) => clamp(c * k, 0, 255));
    },
    // 长竖笔：笔触跨度要占贴图高度 10-25%，短笔在 1024 高的贴图上会糊成斑块
    dirAt: (u, v, r) => [Math.sin(v * 6 + u * 8) * 0.30 + (r.f() - 0.5) * 0.18, 1],
    // 短一点、粗一点、密一点：原来的长细笔在树身上排成一列竖向亮条，
    // 看上去像高光反射；参考画是一根根短促的火焰笔
    count: 7400, lenRange: [38, 118], widthRange: [3, 9], alpha: 0.88,
  });
  return { canvas, normal: heightToNormal(height, 2.0) };
}

function columnGeometry({ rings = 60, seg = 48, height = 26, radius = 3.4, seed = 5, lean = 0 }) {
  const rng = RNG(seed);
  const ph = rng.f() * 20;
  const verts = [], uvs = [], idx = [];
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    // 火焰形：底宽 → 中上迅速收窄 → 顶收成尖。参考画的树身极细长（宽/高 ≈ 0.16）
    const prof = (0.66 + 0.34 * Math.pow(1 - t, 0.55)) * Math.pow(1 - t, 0.55);
    const lump = 0.78 + 0.36 * fbm(t * 4.2 + ph, 0.5, 3, seed);
    // 轮廓不能是光滑曲线：加两层高频让边缘碎成火苗的锯齿
    const rad = radius * prof * lump
      * (1 + 0.13 * Math.sin(t * 8.2 + ph) + 0.09 * Math.sin(t * 21.7 + ph * 1.7));
    const y = t * height;
    const swayX = Math.sin(t * 6.4 + ph) * 0.55 * Math.pow(t, 1.6) + lean * t * t;
    const swayZ = Math.cos(t * 5.1 + ph) * 0.35 * Math.pow(t, 1.4);
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2 + t * 2.1;   // 轻微扭转
      const ridge = 1 + 0.44 * Math.sin(th * 5.0 + t * 5.5 + 2.2 * Math.sin(th * 2.0 + ph))
        + 0.13 * Math.sin(th * 11.0 - t * 3.0);
      const r = rad * ridge;
      verts.push(Math.cos(th) * r + swayX, y, Math.sin(th) * r + swayZ);
      uvs.push(j / seg, t);
      if (i < rings - 1) {
        const a = i * seg + j;
        const b = i * seg + ((j + 1) % seg);
        const c = (i + 1) * seg + j;
        const d = (i + 1) * seg + ((j + 1) % seg);
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();

  // 顶点色 = 「朝月亮那面受光」。只用贴图条纹做高光会像抛光石头：
  // 体积感必须来自几何朝向，贴图只负责笔触。灯在右上方（moonDir +x/-z）。
  const moon = new THREE.Vector3(0.38, 0.46, -0.8).normalize();
  const nrm = g.attributes.normal;
  const cols = new Float32Array(nrm.count * 3);
  const pos = g.attributes.position;
  for (let i = 0; i < nrm.count; i++) {
    const d = nrm.getX(i) * moon.x + nrm.getY(i) * moon.y + nrm.getZ(i) * moon.z;
    // 受光是一整片平滑渐变时，树身读成一把抛光的刀——表面必须有成片的明暗团块。
    // 用顶点位置上的低频噪声把受光带打碎成一块块（这就是「一簇簇叶子」的体积感）
    const patch = fbm(pos.getX(i) * 0.42 + 3.7, (pos.getY(i) + pos.getZ(i)) * 0.30, 3, 0x27);
    const k = (0.60 + 0.55 * Math.max(0, d)) * (0.80 + 0.45 * patch);
    cols[i * 3] = k; cols[i * 3 + 1] = k; cols[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

export function buildCypress(scene, spec) {
  const cfg = spec.layout.cypress;
  const seed = 0xC47;
  const { canvas, normal } = cypressTexture(seed);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const nMap = new THREE.CanvasTexture(normal);
  nMap.wrapS = nMap.wrapT = THREE.RepeatWrapping;

  // 柏树也按「颜料」画：无光照贴图（避免夜里被压成纯黑），
  // 体积感由顶点色烘的「朝月亮一侧受光」提供
  const mat = new THREE.MeshBasicMaterial({ map, vertexColors: true });

  // 组挂在树根处：几何全在本地坐标，整组旋转 = 绕根部摆
  const group = new THREE.Group();
  const y0 = heightAt(cfg.x, cfg.z);
  group.position.set(cfg.x, y0, cfg.z);

  const main = new THREE.Mesh(columnGeometry({
    rings: 64, seg: 52, height: cfg.height, radius: cfg.baseRadius, seed: 5,
  }), mat);
  group.add(main);

  // 两侧的「火舌」。参考画是可辨的两个尖：主尖到顶、左侧次尖约 60%，
  // 其余只做底部裙摆。火舌必须和主干大面积重叠，否则看起来是几片独立刀片。
  // 数量控制在 4 根：多了会在树身外缘拼出一圈细碎刀锋，反而比主干本身更抢眼。
  const tongues = [
    { h: cfg.height * 0.60, r: cfg.baseRadius * 0.62, dx: -1.15, dz: 0.45, lean: -1.30, seed: 11 },
    { h: cfg.height * 0.36, r: cfg.baseRadius * 0.56, dx: 1.20, dz: -0.50, lean: 1.00, seed: 13 },
    { h: cfg.height * 0.26, r: cfg.baseRadius * 0.70, dx: 0.70, dz: 1.20, lean: 0.70, seed: 17 },
    { h: cfg.height * 0.22, r: cfg.baseRadius * 0.76, dx: -1.35, dz: 0.85, lean: -1.00, seed: 37 },
  ];
  // 外缘再插 12 根短火舌：单根旋转体的轮廓永远是光滑的，加粗噪声只会让它
  // 肿成一串土豆。参考画的树缘是一簇簇小尖——靠一圈彼此重叠的短锥体才破得开
  {
    const rngT = RNG(0x7A11);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rngT.f() * 0.45;
      const dist = cfg.baseRadius * (0.25 + rngT.f() * 0.60);
      tongues.push({
        h: cfg.height * (0.18 + rngT.f() ** 1.1 * 0.66),
        r: cfg.baseRadius * (0.30 + rngT.f() * 0.36),
        dx: Math.cos(a) * dist,
        dz: Math.sin(a) * dist,
        lean: (rngT.f() - 0.5) * 1.8,
        seed: 101 + i * 7,
      });
    }
  }
  for (const t of tongues) {
    const m = new THREE.Mesh(columnGeometry({
      rings: 40, seg: 34, height: t.h, radius: t.r, seed: t.seed, lean: t.lean,
    }), mat);
    m.position.set(t.dx, 0, t.dz);
    group.add(m);
  }

  group.userData.update = (time) => {
    group.rotation.z = Math.sin(time * 0.53) * 0.006;
    group.rotation.x = Math.sin(time * 0.41 + 1.1) * 0.004;
  };

  scene.add(group);
  return group;
}
