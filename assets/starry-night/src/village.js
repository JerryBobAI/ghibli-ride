// 村庄：低多边形体量 + 程序化油画贴图。尺度锚：教堂尖塔顶 26 m。
import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { clamp, lerp, fbm } from './field.js';
import { heightAt, paintTexture } from './terrain.js';

function makeRoofGeo(w, d, h) {
  // 屋脊沿 x；截面在 z-y 平面。
  // 两个必须按面拆顶点的理由：
  // 1) 坡面和山墙要的 UV 不一样，共用顶点只能带一套 UV——原来的 512×256 瓦片贴图
  //    就被压进一个角，整个屋顶读成一块平色板；
  // 2) 原来的 -z 坡绕序是反的（法线朝下），从上方看整面被背面剔除，
  //    一栋坡屋顶就只剩朝相机的半坡，远看像一块斜插的板。
  const hw = w / 2, hd = d / 2;
  const pos = [
    // -z 坡：0=檐左 1=檐右 2=脊右 3=脊左
    -hw, -hd, 0, hw, -hd, 0, hw, 0, h, -hw, 0, h,
    // +z 坡
    -hw, hd, 0, hw, hd, 0, hw, 0, h, -hw, 0, h,
    // 后端山墙（-x）
    -hw, -hd, 0, -hw, 0, h, -hw, hd, 0,
    // 前端山墙（+x）
    hw, -hd, 0, hw, 0, h, hw, hd, 0,
  ];
  const uv = [
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 0.5, 1, 1, 0,
    0, 0, 0.5, 1, 1, 0,
  ];
  const idx = [
    0, 2, 1, 0, 3, 2, // -z 坡
    4, 6, 5, 4, 7, 6, // +z 坡
    8, 9, 10,         // 后端山墙
    11, 13, 12,       // 前端山墙
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function wallTexture(seed, warm, c = 0.10) {
  return paintTexture({
    w: 512, h: 512, seed,
    colorAt: (u, v, r) => {
      const n = fbm(u * 5, v * 5, 3, seed);
      const base = warm
        ? [lerp(78, 112, n), lerp(70, 102, n), lerp(62, 92, n)]
        : [lerp(62, 96, n), lerp(70, 106, n), lerp(88, 128, n)];
      // 反差不能压太死：0.96+0.08 的逐笔跳动在 5 m 见方的墙面上确实不做花岗岩斑点了，
      // 但也把笔触一起抹平——近看墙就是一块干净的浅灰板。0.90+0.20 留一道竖笔的明暗
      const k = (1 - c) + r.f() * (2 * c);
      return base.map((c) => clamp(c * k, 0, 255));
    },
    dirAt: (u, v, r) => [0, 1 + (r.f() - 0.5) * 0.4],
    count: 900, lenRange: [50, 130], widthRange: [7, 16], alpha: 0.55,
  }).canvas;
}

function roofTexture(seed, tile = 'slate') {
  return paintTexture({
    w: 512, h: 256, seed,
    colorAt: (u, v, r) => {
      // v 现在是「檐口 → 屋脊」，整条坡面就一步 UV。46 道瓦垄落在一段 3 m 的坡上
      // 是 6 cm 一格，只会糊成一层 moiré；11 道才是画里看得出来的那几排
      const band = 0.5 + 0.5 * Math.sin(v * 11 + fbm(u * 6, v * 6, 2, seed) * 4);
      // 参考画的村庄不是一色蓝顶：大部分石板蓝，夹着几栋暖红瓦
      const base = tile === 'red'
        ? [lerp(52, 84, band), lerp(36, 54, band), lerp(32, 46, band)]
        : [lerp(30, 58, band), lerp(42, 78, band), lerp(72, 118, band)];
      const k = 0.86 + r.f() * 0.30;
      return base.map((c) => clamp(c * k, 0, 255));
    },
    // 一笔 20-40 cm（512 px 铺 5 m 的坡面）：3-8 px 的细笔在 60 m 外只剩一层噪点
    dirAt: (u, v, r) => [1, (r.f() - 0.5) * 0.18],
    count: 700, lenRange: [50, 120], widthRange: [18, 40], alpha: 0.85,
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
  const c = new THREE.Color(1.0, 0.66, 0.26).multiplyScalar(3.4 * intensity);
  return new THREE.MeshBasicMaterial({ color: c });
}

export function buildVillage(scene, spec) {
  const rng = RNG(0xA11CE);
  const group = new THREE.Group();
  const wallTex = [wallTexture(31, false), wallTexture(37, true)];
  const roofTex = [roofTexture(41), roofTexture(43), roofTexture(47, 'red')];
  // 夜景下 PBR 只拿到一点月光，实拍参考的墙顶却是有本色的（p90 #647b9c）。
  // 用 emissiveMap 复读同一张手绘贴图：既保留绘画本色，又还能吃到一点月光方向感。
  const litPaint = (canvas, rx, ry = 1) => {
    const t = tex(canvas, rx, ry);
    return new THREE.MeshStandardMaterial({
      map: t, roughness: 0.95, metalness: 0,
      emissiveMap: t, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.26,
    });
  };
  const wallMats = wallTex.map((c) => litPaint(c, 1));
  const roofMats = roofTex.map((c) => litPaint(c, 1.2));
  const winMats = [windowMat(1), windowMat(1.4), windowMat(0.6)];
  const darkWin = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.07, 0.14) });

  const houseGeo = new THREE.BoxGeometry(1, 1, 1);
  // 画里的窗是几个像素的黄点，不是亮方块（原先 0.85×1.25 m 在 70 m 外仍是 20×35 px）
  const winGeo = new THREE.PlaneGeometry(0.46, 0.66);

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
    const w = lerp(3.4, 6.2, rng.f());
    const d = lerp(3.1, 5.3, rng.f());
    if (!tryPlace(x, z, w, d)) continue;

    const wallH = lerp(2.4, 3.2, rng.f());
    const roofH = lerp(1.7, 2.6, rng.f());
    const y = heightAt(x, z);
    const rot = (rng.f() - 0.5) * 0.5;

    const body = new THREE.Mesh(houseGeo, wallMats[rng.int(wallMats.length)]);
    body.scale.set(w, wallH, d);
    body.position.set(x, y + wallH / 2, z);
    body.rotation.y = rot;
    group.add(body);

    // 石板蓝为主，约 1/5 是暖红瓦（参考画里就这么几栋挑出来）
    // 参考画的屋顶几乎全是暗板岩蓝，暖赭色只是零星几块；20% 的红屋顶在画面里
    // 已经是「一片橙点」，压到 12%
    const roofMat = rng.f() < 0.12 ? roofMats[2] : roofMats[rng.int(2)];
    const roof = new THREE.Mesh(makeRoofGeo(w * 1.08, d * 1.12, roofH), roofMat);
    roof.position.set(x, y + wallH, z);
    roof.rotation.y = rot;
    group.add(roof);

    // 窗户：朝相机（+Z）的一面，大多亮着暖光（参考画里村庄有零星光点）
    const nWin = 1 + rng.int(2);
    for (let wI = 0; wI < nWin; wI++) {
      const lx = lerp(-w * 0.3, w * 0.3, nWin === 1 ? 0.5 : wI / (nWin - 1));
      const lit = rng.f() < 0.55;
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
    const churchCanvas = wallTexture(53, false, 0.24);
    const paleMat = litPaint(churchCanvas, 1);
    paleMat.color = new THREE.Color(0xdfe8f4);
    paleMat.emissiveIntensity = 0.70;   // 教堂是画面里最亮的一块「颜料」
    // 塔身 3.6×15.6×3.6：一张 512² 的墙贴图拉满 15.6 m，竖笔被拉成一条条纵贯塔身的
    // 灰条，塔就读成一块没有笔触的浅灰板。单独一份纵向 repeat 3 的材质，
    // 笔的宽度才和下面的房子同尺度
    const towerMat = litPaint(churchCanvas, 1, 3);
    towerMat.color = new THREE.Color(0xdfe8f4);
    towerMat.emissiveIntensity = 0.70;
    const spireMat = litPaint(churchCanvas, 1, 2);
    spireMat.color = new THREE.Color(0xdfe8f4);
    spireMat.emissiveIntensity = 0.70;

    const body = new THREE.Mesh(houseGeo, paleMat);
    body.scale.set(7.6, 5.4, 9.8);
    body.position.set(church.x, y + 2.7, church.z);
    group.add(body);
    const roof = new THREE.Mesh(makeRoofGeo(8.4, 10.8, 2.7), roofMats[0]);
    roof.position.set(church.x, y + 5.4, church.z);
    group.add(roof);

    const tower = new THREE.Mesh(houseGeo, towerMat);
    tower.scale.set(2.6, 15.6, 2.6);
    tower.position.set(church.x, y + 7.8, church.z + 5.4);
    group.add(tower);

    const spire = new THREE.Mesh(
      new THREE.ConeGeometry(1.9, church.spireHeight - 15.6 - 0.0, 8),
      spireMat,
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

  // —— 卫星农舍：漫游放开到 x±760 / z −58..440 后，出村就是一片空地。
  // 远处几座零星农舍给外野一个可以走过去的目标，也让地平线不是一条空线。
  // 单条 RNG 流：这段接在主村之后，不动前面的布点和屋顶配色
  for (const hm of (spec.layout.hamlets || [])) {
    const n = hm.rows || 7;
    const done = [];
    for (let i = 0; i < n * 14 && done.length < n; i++) {
      const a = rng.f() * Math.PI * 2;
      const rr = Math.sqrt(rng.f()) * hm.radius;
      const x = hm.x + Math.cos(a) * rr;
      const z = hm.z + Math.sin(a) * rr * 0.8;
      const w = lerp(3.2, 5.6, rng.f());
      const d = lerp(3.0, 5.0, rng.f());
      let ok = true;
      for (const p of done) {
        if (Math.abs(p.x - x) < (p.w + w) * 0.62 && Math.abs(p.z - z) < (p.d + d) * 0.72) { ok = false; break; }
      }
      if (!ok) continue;
      done.push({ x, z, w, d });

      const wallH = lerp(2.3, 3.0, rng.f());
      const roofH = lerp(1.6, 2.4, rng.f());
      const y = heightAt(x, z);
      const rot = (rng.f() - 0.5) * 0.5;

      const body = new THREE.Mesh(houseGeo, wallMats[rng.int(wallMats.length)]);
      body.scale.set(w, wallH, d);
      body.position.set(x, y + wallH / 2, z);
      body.rotation.y = rot;
      group.add(body);

      const roof = new THREE.Mesh(makeRoofGeo(w * 1.08, d * 1.12, roofH), roofMats[rng.f() < 0.14 ? 2 : rng.int(2)]);
      roof.position.set(x, y + wallH, z);
      roof.rotation.y = rot;
      group.add(roof);

      // 远处农舍只零星点灯：整片亮起来会变成第二条商业街
      const nWin = 1 + rng.int(2);
      for (let wI = 0; wI < nWin; wI++) {
        const lx = lerp(-w * 0.3, w * 0.3, nWin === 1 ? 0.5 : wI / (nWin - 1));
        const lit = rng.f() < 0.32;
        const plane = new THREE.Mesh(winGeo, lit ? winMats[rng.int(winMats.length)] : darkWin);
        plane.position.set(
          x + Math.cos(rot) * lx + Math.sin(rot) * (d / 2 + 0.02),
          y + wallH * lerp(0.35, 0.62, rng.f()),
          z - Math.sin(rot) * lx + Math.cos(rot) * (d / 2 + 0.02),
        );
        plane.rotation.y = rot;
        group.add(plane);
      }
    }
  }

  scene.add(group);
  return group;
}
