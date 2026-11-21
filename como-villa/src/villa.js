// 别墅：低翼 + 主屋 + 塔楼 + 草坪台地 + 泳池平台 + 竖向水墙
// 全部尺寸读 layout.js；材质是「照片级」的主战场：深色木、石铺地、锈墙、
// 绿屋顶、暖光室内（预绘制贴图，见 SPEC.md 降级说明）
import * as THREE from 'three';
import { mulberry32, vnoise } from './rng.js';
import {
  LEVEL, WING, HOUSE, TOWER, POOL, GARDEN, STAIRS,
} from './layout.js';
import { FOG_COLOR } from './sky.js';
import { createReflector } from './reflector.js';

// ---------- 程序化贴图 ----------
function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function timberTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const rng = mulberry32(11001);
    g.fillStyle = '#2e2a27'; g.fillRect(0, 0, w, h);
    const n = 34, pw = w / n;
    for (let i = 0; i < n; i++) {
      const v = 34 + rng() * 22;
      g.fillStyle = `rgb(${v + 12},${v + 5},${v})`;
      g.fillRect(i * pw + 1, 0, pw - 2, h);
      // 木纹：细长竖条 + 少量结疤
      for (let k = 0; k < 22; k++) {
        const a = 0.05 + rng() * 0.10;
        g.fillStyle = `rgba(${rng() < 0.5 ? 0 : 90},${rng() < 0.5 ? 0 : 60},0,${a})`;
        g.fillRect(i * pw + 2 + rng() * (pw - 5), rng() * h, 1, 20 + rng() * 120);
      }
      // 板缝暗线
      g.fillStyle = 'rgba(0,0,0,.55)';
      g.fillRect(i * pw, 0, 1.4, h);
    }
  }, { repeat: [5, 2] });
}

function pavingTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const rng = mulberry32(12002);
    // 参考图池台是浅暖灰石板（受光面 ~150，背阴 ~110），原来的 #3d3a34 渲出来
    // 只有 72，整块平台读成黑色金属板
    g.fillStyle = '#565149'; g.fillRect(0, 0, w, h);
    const n = 4, s = w / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = 84 + rng() * 20;
        g.fillStyle = `rgb(${v},${v - 6},${v - 16})`;
        g.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
        for (let k = 0; k < 60; k++) {
          g.fillStyle = `rgba(${rng() < 0.5 ? 40 : 210},${rng() < 0.5 ? 36 : 200},${rng() < 0.5 ? 30 : 190},${0.03 + rng() * 0.06})`;
          g.fillRect(x * s + rng() * s, y * s + rng() * s, 1 + rng() * 5, 1 + rng() * 3);
        }
      }
    }
    g.strokeStyle = 'rgba(26,24,21,.32)';
    g.lineWidth = 1.6;
    for (let i = 0; i <= n; i++) {
      g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke();
    }
  }, { repeat: [8, 9] });
}

function cortenTex() {
  return canvasTex(512, 256, (g, w, h) => {
    const rng = mulberry32(13003);
    g.fillStyle = '#4a2c23'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 800; i++) {
      const r = 4 + rng() * 26;
      const warm = rng();
      g.fillStyle = `rgba(${64 + warm * 56},${32 + warm * 22},${22 + warm * 14},${0.10 + rng() * 0.22})`;
      g.beginPath(); g.arc(rng() * w, rng() * h, r, 0, 7); g.fill();
    }
    // 竖向水渍
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${30 + rng() * 30},${16 + rng() * 16},${12 + rng() * 10},${0.10 + rng() * 0.16})`;
      g.fillRect(rng() * w, rng() * h * 0.6, 2 + rng() * 10, 30 + rng() * 120);
    }
  }, { repeat: [3, 1] });
}

function sedumTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const rng = mulberry32(14004);
    g.fillStyle = '#5c7042'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) {
      const t = rng();
      const r = 2 + rng() * 9;
      const col = t < 0.60
        ? [58 + rng() * 40, 84 + rng() * 42, 40 + rng() * 26]
        : (t < 0.93 ? [96 + rng() * 56, 74 + rng() * 34, 34 + rng() * 22]
                    : [150 + rng() * 60, 120 + rng() * 40, 90 + rng() * 40]);
      g.fillStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${0.35 + rng() * 0.45})`;
      g.beginPath(); g.arc(rng() * w, rng() * h, r, 0, 7); g.fill();
    }
  }, { repeat: [6, 4] });
}

function lawnTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const rng = mulberry32(15005);
    // 参考图草坪是偏黄的橄榄绿（中位 106,98,61），不是纯正绿
    g.fillStyle = '#7a8a50'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const v = rng();
      g.fillStyle = `rgba(${52 + v * 60},${82 + v * 58},${38 + v * 34},${0.20 + rng() * 0.35})`;
      g.fillRect(rng() * w, rng() * h, 1 + rng() * 4, 1 + rng() * 6);
    }
    // 修剪纹带
    for (let x = 0; x < w; x += 64) {
      g.fillStyle = 'rgba(255,255,255,.04)';
      g.fillRect(x, 0, 32, h);
    }
  }, { repeat: [9, 5] });
}

// 暖光室内（预绘制）：木饰面 + 顶灯 + 家具剪影。近看穿帮，150m 航拍足够
function interiorTex(seed) {
  return canvasTex(512, 320, (g, w, h) => {
    const rng = mulberry32(seed);
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#c49458');
    grad.addColorStop(0.16, '#8a6236');
    grad.addColorStop(0.7, '#4a3420');
    grad.addColorStop(1, '#2a1d12');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    // 吊顶灯槽
    g.fillStyle = '#ffe3ae';
    g.fillRect(0, 8, w, 10);
    for (let i = 0; i < 7; i++) {
      g.fillStyle = `rgba(255,230,170,${0.5 + rng() * 0.4})`;
      g.beginPath(); g.arc(40 + i * 72, 34, 5 + rng() * 4, 0, 7); g.fill();
    }
    // 后墙木饰面竖条
    for (let x = 0; x < w; x += 18) {
      g.fillStyle = `rgba(${70 + rng() * 50},${48 + rng() * 30},${26 + rng() * 18},0.55)`;
      g.fillRect(x, 40, 16, h * 0.55);
    }
    // 家具：沙发 + 桌 + 落地灯
    g.fillStyle = '#2a2018';
    g.fillRect(w * 0.08, h * 0.62, w * 0.30, h * 0.22);
    g.fillRect(w * 0.55, h * 0.66, w * 0.20, h * 0.18);
    g.fillStyle = '#3a2c1e';
    g.fillRect(w * 0.42, h * 0.74, w * 0.10, h * 0.12);
    g.fillStyle = '#ffe6b8';
    g.beginPath(); g.arc(w * 0.78, h * 0.58, 6, 0, 7); g.fill();
    // 地面
    g.fillStyle = 'rgba(20,14,9,.75)';
    g.fillRect(0, h * 0.84, w, h * 0.16);
  }, { repeat: [1, 1] });
}

// ---------- 材质 ----------
function makeMaterials() {
  const timberMap = timberTex();
  const timber = new THREE.MeshStandardMaterial({
    color: 0x8a8078, map: timberMap, roughness: 0.78, metalness: 0.04,
    bumpMap: timberMap, bumpScale: 0.6,
  });
  const timberDark = new THREE.MeshStandardMaterial({
    color: 0x6f6862, map: timberTex(), roughness: 0.80, metalness: 0.05,
    bumpMap: timberMap, bumpScale: 0.5,
  });
  const paving = new THREE.MeshStandardMaterial({
    map: pavingTex(), roughness: 0.88, metalness: 0.0,
  });
  const corten = new THREE.MeshStandardMaterial({
    map: cortenTex(), roughness: 0.86, metalness: 0.12,
  });
  const sedum = new THREE.MeshStandardMaterial({
    map: sedumTex(), roughness: 1.0, metalness: 0.0,
  });
  const lawn = new THREE.MeshStandardMaterial({
    map: lawnTex(), roughness: 1.0, metalness: 0.0,
  });
  // 草坪远看是均匀地毯：贴图 repeat 高频噪声在屏幕上平均成纯色。
  // 叠一路世界坐标低频噪声（8-15 m 明暗斑 + 干斑），打破平涂
  lawn.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLawnP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLawnP = (modelMatrix * vec4(position, 1.0)).xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vLawnP;
        float lhash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float lvn(vec2 p){
          vec2 i = floor(p), f = fract(p);
          vec2 u = f*f*(3.0-2.0*f);
          return mix(mix(lhash(i), lhash(i+vec2(1,0)), u.x),
                     mix(lhash(i+vec2(0,1)), lhash(i+vec2(1,1)), u.x), u.y);
        }
        float lfbm(vec2 p){
          float s=0.0,a=0.5,n=0.0;
          for(int i=0;i<4;i++){ s+=lvn(p)*a; n+=a; a*=0.5; p*=2.13; }
          return s/n;
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float patch = lfbm(vLawnP * 0.09);                 // 8-15 m 明暗斑
          float dry = smoothstep(0.62, 0.90, lfbm(vLawnP * 0.023 + 31.0));
          diffuseColor.rgb *= 0.84 + 0.34 * patch;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.06, 0.72), dry * 0.45);
        }`);
  };
  const concrete = new THREE.MeshStandardMaterial({
    color: 0x4a4741, roughness: 0.92, metalness: 0.0,
  });
  const darkStone = new THREE.MeshStandardMaterial({
    color: 0x2f2c29, roughness: 0.55, metalness: 0.10,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: 0x2b2a28, roughness: 0.45, metalness: 0.75,
  });
  // 玻璃：金属度 1 让 env 反射保持强度，低不透明度把室内透出来
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x0a1012, roughness: 0.06, metalness: 1.0,
    transparent: true, opacity: 0.30, envMapIntensity: 1.5,
    depthWrite: false,
  });
  const glassDark = new THREE.MeshPhysicalMaterial({
    color: 0x0a0e10, roughness: 0.03, metalness: 1.0,
    transparent: true, opacity: 0.55, envMapIntensity: 1.8,
    depthWrite: false,
  });
  // 水墙是一整块抛光深色石材，不是玻璃：原来用 glassDark（opacity 0.55）时
  // 背后的草地直接透过来，12 m 高的碑被读成一片半透明膜
  const bladeStone = new THREE.MeshStandardMaterial({
    color: 0x0d1012, roughness: 0.13, metalness: 0.28, envMapIntensity: 1.15,
  });
  const glow = (seed) => new THREE.MeshStandardMaterial({
    map: interiorTex(seed), emissive: 0xffffff, emissiveMap: interiorTex(seed),
    emissiveIntensity: 0.55, roughness: 0.9, metalness: 0.0,
  });
  return { timber, timberDark, paving, corten, sedum, lawn, concrete, darkStone, metal, glass, glassDark, bladeStone, glow };
}

function box(x0, x1, y0, y1, z0, z1, mat, { cast = true, receive = true } = {}) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  const m = new THREE.Mesh(g, mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function plane(w, h, mat, x, y, z, ry = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  return m;
}

export function buildVilla(scene, renderer) {
  const M = makeMaterials();
  const group = new THREE.Group();
  scene.add(group);
  const lights = [];

  // ---------- 低翼 ----------
  group.add(box(WING.x0 - 0.3, WING.x1 + 0.3, WING.y0 - 0.25, WING.y0, WING.z0 - 0.4, WING.z1 + 0.4, M.darkStone));
  group.add(box(WING.x0, WING.x1, WING.y0, WING.y0 + WING.h, WING.z0, WING.z1, M.timber));
  // 屋顶绿植 + 金属檐口
  group.add(box(WING.x0 - 0.5, WING.x1 + 0.5, WING.y0 + WING.h, WING.y0 + WING.h + 0.22, WING.z0 - 0.5, WING.z1 + 0.5, M.sedum));
  group.add(box(WING.x0 - 0.55, WING.x1 + 0.55, WING.y0 + WING.h - 0.16, WING.y0 + WING.h + 0.02, WING.z0 - 0.55, WING.z0 - 0.1, M.metal));
  group.add(box(WING.x0 - 0.55, WING.x1 + 0.55, WING.y0 + WING.h - 0.16, WING.y0 + WING.h + 0.02, WING.z1 + 0.1, WING.z1 + 0.55, M.metal));
  // 南立面大玻璃：室内发光面 + 玻璃
  const gi = WING.glass;
  group.add(plane(gi.x1 - gi.x0, gi.y1 - gi.y0, M.glow(2101), (gi.x0 + gi.x1) / 2, (gi.y0 + gi.y1) / 2, WING.z1 + 0.02));
  group.add(plane(gi.x1 - gi.x0 - 0.2, gi.y1 - gi.y0 - 0.15, M.glass, (gi.x0 + gi.x1) / 2, (gi.y0 + gi.y1) / 2, WING.z1 + 0.14));
  // 窗框
  group.add(box(gi.x0 - 0.25, gi.x1 + 0.25, gi.y1 - 0.02, gi.y1 + 0.14, WING.z1 + 0.02, WING.z1 + 0.18, M.metal));
  group.add(box(gi.x0 - 0.25, gi.x1 + 0.25, gi.y0 - 0.12, gi.y0 + 0.02, WING.z1 + 0.02, WING.z1 + 0.18, M.metal));
  // 竖框
  for (let x = gi.x0; x <= gi.x1; x += (gi.x1 - gi.x0) / 3) {
    group.add(box(x - 0.04, x + 0.04, gi.y0, gi.y1, WING.z1 + 0.03, WING.z1 + 0.16, M.metal, { cast: false }));
  }
  // 窗下暗石基座带
  group.add(box(gi.x0 - 0.2, gi.x1 + 0.2, WING.y0, gi.y0 - 0.10, WING.z1 + 0.0, WING.z1 + 0.16, M.darkStone));

  // 西端悬挑：短粗蘑菇头柱直接入水（参考局部图实锤：盒底只有几根柱子
  // 扎进湖里，柱脚带扩大的蘑菇头，没有下层平台、没有岩台——旧 lowerDeck
  // 黑板按旧理解建的，用户对照参考原图裁决删除 2026-11-20）
  for (const c of WING.columns) {
    // 参考柱是暖棕红（锈色），不是黑金属——与草坪锈墙同 corten
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, WING.y0 + 0.5, 10), M.corten);
    col.position.set(c.x, WING.y0 - (WING.y0 + 0.5) / 2, c.z);
    col.castShadow = true;
    group.add(col);
    // 蘑菇头：柱脚扩大 2.4 倍，贴在水面/礁脚上（参考图柱头半浸水）
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.34, 18), M.corten);
    foot.position.set(c.x, 0.28, c.z);
    group.add(foot);
  }
  // 室内暖光溢出
  const pl = new THREE.PointLight(0xffb877, 12, 26, 2);
  pl.position.set(-10.5, 15.2, 14.0);
  scene.add(pl); lights.push(pl);

  // ---------- 上层草坪台地 ----------
  const G = GARDEN;
  group.add(box(G.x0, G.x1, LEVEL.plateau - 0.4, G.y - 0.08, G.z0, G.z1, M.corten));
  group.add(box(G.x0, G.x1, G.y - 0.10, G.y, G.z0, G.z1, M.lawn));
  // 西侧锈墙（参考图草坪左边那道锈色挡墙）
  group.add(box(G.x0 - 0.35, G.x0, G.y - 2.6, G.y + 0.55, G.z0, G.z1, M.corten));
  // 南缘压顶
  group.add(box(G.x0, G.x1, G.y, G.y + 0.12, G.z1 - 0.30, G.z1 + 0.05, M.darkStone));

  // ---------- 东侧主屋 ----------
  const H = HOUSE;
  // 平台（石铺面 + 锈墙收边）
  group.add(box(8.0, 31.0, LEVEL.garden - 0.2, LEVEL.houseTerrace - 0.06, -20.0, 2.2, M.corten));
  group.add(box(8.0, 31.0, LEVEL.houseTerrace - 0.08, LEVEL.houseTerrace, -20.0, 2.2, M.paving));
  // 主体
  group.add(box(H.x0, H.x1, H.y0, H.y0 + H.h, H.z0, H.z1, M.timberDark));
  // 绿屋顶 + 檐口
  group.add(box(H.x0 - 0.45, H.x1 + 0.45, H.y0 + H.h, H.y0 + H.h + 0.26, H.z0 - 0.45, H.z1 + 0.45, M.sedum));
  group.add(box(H.x0 - 0.5, H.x1 + 0.5, H.y0 + H.h - 0.18, H.y0 + H.h + 0.02, H.z0 - 0.5, H.z1 + 0.5, M.metal));
  // 南面大窗
  const w = H.window;
  group.add(plane(w.x1 - w.x0, w.y1 - w.y0, M.glow(2102), (w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2, H.z1 + 0.02));
  group.add(plane(w.x1 - w.x0 - 0.2, w.y1 - w.y0 - 0.15, M.glass, (w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2, H.z1 + 0.14));
  group.add(box(w.x0 - 0.22, w.x1 + 0.22, w.y0 - 0.10, w.y0 + 0.04, H.z1, H.z1 + 0.18, M.metal));
  group.add(box(w.x0 - 0.22, w.x1 + 0.22, w.y1 - 0.02, w.y1 + 0.12, H.z1, H.z1 + 0.18, M.metal));
  // 西面转角玻璃
  const cg = H.cornerGlass;
  group.add(plane(cg.z1 - cg.z0, cg.y1 - cg.y0, M.glow(2103), H.x0 - 0.02, (cg.y0 + cg.y1) / 2, (cg.z0 + cg.z1) / 2, Math.PI / 2));
  group.add(plane(cg.z1 - cg.z0 - 0.2, cg.y1 - cg.y0 - 0.12, M.glass, H.x0 - 0.14, (cg.y0 + cg.y1) / 2, (cg.z0 + cg.z1) / 2, Math.PI / 2));
  // 屋顶设备盒
  group.add(box(H.roofBox.x0, H.roofBox.x1, H.roofBox.y0, H.roofBox.y1, H.roofBox.z0, H.roofBox.z1, M.metal));
  // 主屋暖光
  const pl2 = new THREE.PointLight(0xffb271, 16, 30, 2);
  pl2.position.set(20.0, 22.5, 3.2);
  scene.add(pl2); lights.push(pl2);

  // ---------- 塔楼 ----------
  const T = TOWER;
  group.add(box(T.x0, T.x1, T.y0, T.y1, T.z0, T.z1, M.timberDark));
  group.add(box(T.x0 - 0.25, T.x1 + 0.25, T.y1, T.y1 + 0.35, T.z0 - 0.25, T.z1 + 0.25, M.metal));
  // 竖向黑鳍
  group.add(box(T.fin.x0, T.fin.x1, T.y1, T.fin.y1, T.fin.z0, T.fin.z1, M.metal));
  // 塔楼正面窄窗（暖光）
  group.add(plane(1.5, 5.0, M.glow(2104), (T.x0 + T.x1) / 2 - 2.0, 26.5, T.z1 + 0.03));
  group.add(plane(1.4, 4.9, M.glassDark, (T.x0 + T.x1) / 2 - 2.0, 26.5, T.z1 + 0.10));

  // ---------- 泳池平台 ----------
  const P = POOL;
  const D = P.deck;
  // 平台必须在池盆处开口：四面板围出池洞，否则整块板盖住水面
  const B = P.basin;
  const wallT = 0.35;
  const hole = { x0: B.x0 - wallT, x1: B.x1 + wallT, z0: B.z0 - wallT, z1: B.z1 + wallT };
  const slab = (x0, x1, z0, z1) => {
    group.add(box(x0, x1, D.y - D.th, D.y, z0, z1, M.concrete)); // 板底
    group.add(box(x0, x1, D.y - 0.02, D.y + 0.02, z0, z1, M.paving)); // 铺面
  };
  slab(D.x0, D.x1, D.z0, hole.z0);          // 前（近相机）
  slab(D.x0, D.x1, hole.z1, D.z1);          // 后
  slab(D.x0, hole.x0, hole.z0, hole.z1);    // 西
  slab(hole.x1, D.x1, hole.z0, hole.z1);    // 东
  // 西缘矮墙
  group.add(box(D.x0 - 0.35, D.x0, D.y, D.y + 0.62, D.z0, D.z1, M.darkStone));
  // 南缘倒边（悬挑，压在礁石上）
  group.add(box(D.x0, D.x1, D.y - 0.10, D.y + 0.06, D.z1 - 0.25, D.z1 + 0.25, M.darkStone));

  // 池盆：四壁 + 池底
  group.add(box(B.x0 - wallT, B.x1 + wallT, D.y - B.depth, D.y - B.depth + 0.06, B.z0 - wallT, B.z1 + wallT, M.darkStone)); // 底
  group.add(box(B.x0 - wallT, B.x0, D.y - B.depth, D.y + 0.10, B.z0, B.z1, M.darkStone));
  group.add(box(B.x1, B.x1 + wallT, D.y - B.depth, D.y + 0.10, B.z0, B.z1, M.darkStone));
  group.add(box(B.x0, B.x1, D.y - B.depth, D.y + 0.10, B.z0 - wallT, B.z0, M.darkStone));
  group.add(box(B.x0, B.x1, D.y - B.depth, D.y + 0.10, B.z1, B.z1 + wallT, M.darkStone));

  // 池水：近黑镜面
  const poolRefl = createReflector(renderer, scene, LEVEL.poolWater, { scale: 0.5, res: 512 });
  const poolMat = new THREE.ShaderMaterial({
    uniforms: {
      uRefl: { value: poolRefl.rt.texture },
      uReflM: { value: poolRefl.texMatrix },
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uFogColor: { value: FOG_COLOR.clone() },
    },
    vertexShader: /* glsl */`
      varying vec3 vWPos; varying vec4 vR;
      uniform mat4 uReflM;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz; vR = uReflM * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vWPos; varying vec4 vR;
      uniform sampler2D uRefl; uniform float uTime; uniform vec3 uCamPos, uFogColor;
      float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float vn(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f);
        return mix(mix(h1(i),h1(i+vec2(1,0)),u.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),u.x),u.y)*2.0-1.0; }
      float fb(vec2 p){ float s=0.0,a=0.5,n=0.0; for(int i=0;i<4;i++){ s+=vn(p)*a;n+=a;a*=0.5;p*=2.1; } return s/n; }
      void main(){
        vec3 V = normalize(uCamPos - vWPos);
        float rip = fb(vWPos.xz * 2.2 + vec2(uTime*0.25, -uTime*0.18)) * 0.5;
        vec3 N = normalize(vec3(rip*0.06, 1.0, rip*0.05));
        float F = 0.04 + 0.96 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
        vec2 uv = vR.xy / max(vR.w, 1e-4) + vec2(rip * 0.004);
        vec3 refl = texture2D(uRefl, clamp(uv, vec2(0.002), vec2(0.998))).rgb;
        // 参考图池面是近黑镜：俯视 40° 时菲涅尔只有 3–5%，全按物理算就是一块死黑，
        // 得给一个 0.16 的反射底数，池面才有一层可见的镜面（池边/水墙的影子）
        vec3 deep = pow(vec3(0.085, 0.120, 0.112), vec3(2.2)) * 1.9;
        vec3 col = mix(deep, refl * 0.92, min(0.26 + F * 0.90, 0.68));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const poolMesh = new THREE.Mesh(new THREE.PlaneGeometry(B.x1 - B.x0, B.z1 - B.z0), poolMat);
  poolMesh.rotation.x = -Math.PI / 2;
  poolMesh.position.set((B.x0 + B.x1) / 2, LEVEL.poolWater, (B.z0 + B.z1) / 2);
  scene.add(poolMesh);
  poolRefl.hide(poolMesh);

  // 竖向水墙（深色镜面巨石）
  const BL = P.blade;
  group.add(box(BL.x0, BL.x1, BL.y0, BL.y1, BL.z - 0.22, BL.z + 0.22, M.bladeStone));
  group.add(box(BL.x0 - 0.08, BL.x1 + 0.08, BL.y1, BL.y1 + 0.16, BL.z - 0.30, BL.z + 0.30, M.metal));
  // 水墙脚下溢水槽
  group.add(box(BL.x0 - 0.35, BL.x1 + 0.35, LEVEL.poolWater - 0.02, LEVEL.poolWater + 0.06, BL.z + 0.22, BL.z + 0.75, M.darkStone));

  // ---------- 楼梯 ----------
  for (const st of STAIRS) {
    const n = st.steps;
    const dz = (st.zBot - st.zTop) / n;
    const dy = (st.yTop - st.yBot) / n;
    for (let i = 0; i < n; i++) {
      const z0 = st.zTop + dz * i;
      const y0 = st.yBot + dy * i;
      group.add(box(st.x0, st.x1, y0 - 0.25, y0 + dy + 0.02, Math.min(z0, z0 + dz), Math.max(z0, z0 + dz), M.paving));
    }
    // 侧壁
    group.add(box(st.x0 - 0.25, st.x0, st.yBot + 0.6, st.yTop, Math.min(st.zTop, st.zBot), Math.max(st.zTop, st.zBot), M.darkStone));
  }

  // ---------- 草坪球灌木（修剪黄杨）----
  // 光滑正球会读成「道具绿球」：黄杨球是云剪出来的团块——低频瓣状起伏
  // （方向相干的 4-6 瓣）叠细碎皱（顶点微抖），再铺叶斑贴图 + 每球明度差
  const topiaryTex = canvasTex(128, 128, (g, w, h) => {
    const tr = mulberry32(21021);
    g.fillStyle = '#41583a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {
      const v = tr();
      // 叶斑：暗叶/亮叶/少许黄叶，色相全部锁在黄杨带内
      const c = v < 0.45 ? [44 + tr() * 18, 66 + tr() * 22, 40 + tr() * 14]
        : v < 0.85 ? [78 + tr() * 26, 106 + tr() * 26, 58 + tr() * 16]
          : [100 + tr() * 20, 118 + tr() * 16, 60 + tr() * 12];
      g.fillStyle = `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${0.5 + tr() * 0.5})`;
      g.beginPath();
      g.ellipse(tr() * w, tr() * h, 1.5 + tr() * 3.5, 1 + tr() * 2.5, tr() * 3.14, 0, 6.3);
      g.fill();
    }
  }, { repeat: [2, 1] });
  const topiaryMats = [
    new THREE.MeshStandardMaterial({ map: topiaryTex, color: 0xd9dfcc, roughness: 0.97, metalness: 0.0 }),
    new THREE.MeshStandardMaterial({ map: topiaryTex, color: 0xf4f6ea, roughness: 0.97, metalness: 0.0 }),
    new THREE.MeshStandardMaterial({ map: topiaryTex, color: 0xffffff, roughness: 0.97, metalness: 0.0 }),
  ];
  const rng = mulberry32(21019);
  // 参考图里这批修剪黄杨是园子最显眼的体块：直径 3–5 m 的圆球，
  // 一列压在草坪南缘、另一列压着池台北挡墙。做小了整片园子就退成贴图
  const balls = [
    // 草坪南缘一列
    [-15.8, 1.5, 2.05], [-11.6, 2.4, 1.80], [-7.2, 1.7, 2.30], [-2.6, 2.5, 1.90],
    [1.8, 1.4, 2.20], [6.4, 2.2, 1.75],
    // 池台北挡墙上沿一列
    [-4.2, 21.6, 2.40], [0.8, 22.4, 2.05], [5.6, 21.2, 2.20], [10.0, 22.0, 1.80],
    // 草坪中部
    [-9.4, -5.2, 1.50], [-1.6, -6.4, 1.35], [5.0, -4.8, 1.60],
  ];
  for (const [x, z, r] of balls) {
    const g = new THREE.SphereGeometry(1, 24, 18);
    const p = g.attributes.position;
    const lobes = 3 + Math.floor(rng() * 3);           // 每球瓣数不同
    const ph1 = rng() * 6.28, ph2 = rng() * 6.28;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const il = 1 / Math.hypot(vx, vy, vz);
      const nx = vx * il, ny = vy * il, nz = vz * il;  // 单位方向
      // 低频瓣：方向相干的起伏（云剪团块），叠原顶点微抖当细皱
      const lobe = 1
        + Math.sin(Math.atan2(nz, nx) * lobes + ph1) * 0.045
        + Math.sin(Math.asin(Math.max(-1, Math.min(1, ny))) * 5.0 + ph2) * 0.030
        + (vnoise(nx * 2.3 + 7, ny * 2.3 + nz * 1.7, 21025) * 0.5) * 0.10;
      const k = lobe + (rng() - 0.5) * 0.045;
      p.setXYZ(i, vx * k, vy * k * 0.92, vz * k);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, topiaryMats[Math.floor(rng() * topiaryMats.length)]);
    m.scale.setScalar(r);
    // 草坪以南是 11 m 的平台面，球要坐在平台上而不是悬在草坪高度
    const base = z > GARDEN.z1 ? LEVEL.plateau : GARDEN.y;
    m.position.set(x + (rng() - 0.5) * 0.5, base + r * 0.74, z + (rng() - 0.5) * 0.4);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  }
  // 草坪上两丛深色小灌
  for (const [x, z, r] of [[-18.0, -3.0, 0.9], [9.0, -1.0, 0.8]]) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), topiaryMats[2]);
    m.position.set(x, GARDEN.y + r * 0.7, z);
    m.castShadow = true;
    group.add(m);
  }

  return {
    group,
    pool: { mesh: poolMesh, uniforms: poolMat.uniforms, refl: poolRefl, setSize: (w, h) => poolRefl.setSize(w, h) },
    lights,
    update(camera) {
      poolMat.uniforms.uCamPos.value.copy(camera.position);
      poolRefl.update(camera);
    },
  };
}
