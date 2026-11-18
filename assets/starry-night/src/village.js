// 村庄：低多边形体量 + 程序化油画贴图。尺度锚：教堂尖塔顶 26 m。
import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { clamp, lerp, fbm } from './field.js';
import { heightAt, paintTexture } from './terrain.js';

function makeRoofGeo(w, d, h) {
  // 屋脊沿 x；截面在 z-y 平面
  const hw = w / 2, hd = d / 2;
  const v = [
    -hw, -hd, 0, -hw, hd, 0, -hw, 0, h,   // 后端
    hw, -hd, 0, hw, hd, 0, hw, 0, h,      // 前端
  ];
  const idx = [
    0, 2, 1, 3, 4, 5,        // 两端山墙
    0, 3, 5, 0, 5, 2,        // -z 坡
    1, 2, 5, 1, 5, 4,        // +z 坡
  ];
  const uv = [0, 0, 0, 1, 0.5, 1, 0, 0, 0, 1, 0.5, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function wallTexture(seed, warm) {
  return paintTexture({
    w: 512, h: 512, seed,
    colorAt: (u, v, r) => {
      const n = fbm(u * 5, v * 5, 3, seed);
      const base = warm
        ? [lerp(112, 158, n), lerp(108, 152, n), lerp(96, 134, n)]
        : [lerp(102, 146, n), lerp(112, 156, n), lerp(132, 176, n)];
      const k = 0.93 + r.f() * 0.16;
      return base.map((c) => clamp(c * k, 0, 255));
    },
    dirAt: (u, v, r) => [0, 1 + (r.f() - 0.5) * 0.4],
    count: 1400, lenRange: [22, 60], widthRange: [4, 10], alpha: 0.7,
  }).canvas;
}

function roofTexture(seed, tile = 'slate') {
  return paintTexture({
    w: 512, h: 256, seed,
    colorAt: (u, v, r) => {
      const band = 0.5 + 0.5 * Math.sin(v * 46 + fbm(u * 6, v * 6, 2, seed) * 4);
      // 参考画的村庄不是一色蓝顶：大部分石板蓝，夹着几栋暖红瓦
      const base = tile === 'red'
        ? [lerp(88, 132, band), lerp(60, 88, band), lerp(52, 74, band)]
        : [lerp(40, 78, band), lerp(56, 104, band), lerp(96, 156, band)];
      const k = 0.92 + r.f() * 0.16;
      return base.map((c) => clamp(c * k, 0, 255));
    },
    dirAt: (u, v, r) => [1, (r.f() - 0.5) * 0.18],
    count: 1600, lenRange: [26, 70], widthRange: [3, 8], alpha: 0.85,
  }).canvas;
}

function tex(canvas, rx = 1, ry = 1, srgb = true) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  return t;
}

function windowMat(intensity = 1) {
  const c = new THREE.Color(1.0, 0.66, 0.26).multiplyScalar(2.4 * intensity);
  return new THREE.MeshBasicMaterial({ color: c });
}

export function buildVillage(scene, spec) {
  const rng = RNG(0xA11CE);
  const group = new THREE.Group();
  const wallTex = [wallTexture(31, false), wallTexture(37, true)];
  const roofTex = [roofTexture(41), roofTexture(43), roofTexture(47, 'red')];
  // 夜景下 PBR 只拿到一点月光，实拍参考的墙顶却是有本色的（p90 #647b9c）。
  // 用 emissiveMap 复读同一张手绘贴图：既保留绘画本色，又还能吃到一点月光方向感。
  const litPaint = (canvas, rx) => {
    const t = tex(canvas, rx, 1);
    return new THREE.MeshStandardMaterial({
      map: t, roughness: 0.95, metalness: 0,
      emissiveMap: t, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.42,
    });
  };
  const wallMats = wallTex.map((c) => litPaint(c, 1));
  const roofMats = roofTex.map((c) => litPaint(c, 1.2));
  const winMats = [windowMat(1), windowMat(1.4), windowMat(0.6)];
  const darkWin = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.07, 0.14) });

  const houseGeo = new THREE.BoxGeometry(1, 1, 1);
  const winGeo = new THREE.PlaneGeometry(0.85, 1.25);

  const { x: xr, z: zr } = spec.layout.village;
  const church = spec.layout.church;
  const placed = [];

  function tryPlace(x, z, w, d) {
    if (Math.hypot(x - church.x, z - church.z) < 9) return false;
    for (const p of placed) {
      if (Math.abs(p.x - x) < (p.w + w) * 0.62 && Math.abs(p.z - z) < (p.d + d) * 0.72) return false;
    }
    placed.push({ x, z, w, d });
    return true;
  }

  for (let i = 0; i < 120 && placed.length < spec.layout.village.rows; i++) {
    const z = lerp(zr[1], zr[0], Math.pow(rng.f(), 0.8));
    const x = lerp(xr[0] + 8, xr[1], rng.f());
    const w = lerp(4.6, 8.6, rng.f());
    const d = lerp(4.2, 7.2, rng.f());
    if (!tryPlace(x, z, w, d)) continue;

    const wallH = lerp(2.9, 4.0, rng.f());
    const roofH = lerp(2.0, 3.2, rng.f());
    const y = heightAt(x, z);
    const rot = (rng.f() - 0.5) * 0.5;

    const body = new THREE.Mesh(houseGeo, wallMats[rng.int(wallMats.length)]);
    body.scale.set(w, wallH, d);
    body.position.set(x, y + wallH / 2, z);
    body.rotation.y = rot;
    group.add(body);

    // 石板蓝为主，约 1/5 是暖红瓦（参考画里就这么几栋挑出来）
    const roofMat = rng.f() < 0.2 ? roofMats[2] : roofMats[rng.int(2)];
    const roof = new THREE.Mesh(makeRoofGeo(w * 1.08, d * 1.12, roofH), roofMat);
    roof.position.set(x, y + wallH, z);
    roof.rotation.y = rot;
    group.add(roof);

    // 窗户：朝相机（+Z）的一面，大多亮着暖光（参考画里村庄有零星光点）
    const nWin = 1 + rng.int(3);
    for (let wI = 0; wI < nWin; wI++) {
      const lx = lerp(-w * 0.3, w * 0.3, nWin === 1 ? 0.5 : wI / (nWin - 1));
      const lit = rng.f() < 0.72;
      const plane = new THREE.Mesh(winGeo, lit ? winMats[rng.int(winMats.length)] : darkWin);
      plane.position.set(
        x + Math.cos(rot) * lx + Math.sin(rot) * (d / 2 + 0.02),
        y + wallH * lerp(0.35, 0.62, rng.f()),
        z - Math.sin(rot) * lx + Math.cos(rot) * (d / 2 + 0.02),
      );
      plane.rotation.y = rot;
      group.add(plane);
    }

    // 烟囱
    if (rng.f() < 0.45) {
      const ch = new THREE.Mesh(houseGeo, wallMats[0]);
      ch.scale.set(0.55, 1.5, 0.55);
      ch.position.set(x + (rng.f() - 0.5) * w * 0.5, y + wallH + roofH * 0.55, z + (rng.f() - 0.5) * d * 0.4);
      group.add(ch);
    }
  }

  // —— 教堂：体量 + 塔楼 + 尖顶（尺度锚） ——
  {
    const y = heightAt(church.x, church.z);
    const paleMat = litPaint(wallTexture(53, false), 1);
    paleMat.color = new THREE.Color(0xdfe8f4);
    paleMat.emissiveIntensity = 0.85;   // 教堂是画面里最亮的一块「颜料」

    const body = new THREE.Mesh(houseGeo, paleMat);
    body.scale.set(9.5, 6.4, 12.5);
    body.position.set(church.x, y + 3.2, church.z);
    group.add(body);
    const roof = new THREE.Mesh(makeRoofGeo(10.4, 13.6, 3.1), roofMats[0]);
    roof.position.set(church.x, y + 6.4, church.z);
    group.add(roof);

    const tower = new THREE.Mesh(houseGeo, paleMat);
    tower.scale.set(4.4, 15.6, 4.4);
    tower.position.set(church.x, y + 7.8, church.z + 5.4);
    group.add(tower);

    const spire = new THREE.Mesh(
      new THREE.ConeGeometry(3.0, church.spireHeight - 15.6 - 0.0, 8),
      paleMat,
    );
    spire.position.set(church.x, y + 15.6 + (church.spireHeight - 15.6) / 2, church.z + 5.4);
    group.add(spire);

    // 塔楼高位的小窗（暖光，村庄的视觉焦点之一）
    const tw = new THREE.Mesh(winGeo, winMats[1]);
    tw.scale.set(1.2, 1.6, 1);
    tw.position.set(church.x, y + 13.4, church.z + 5.4 + 2.21);
    group.add(tw);

    // 教堂门（暗）
    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 2.6), darkWin);
    door.position.set(church.x, y + 1.3, church.z + 6.27);
    group.add(door);
  }

  scene.add(group);
  return group;
}
