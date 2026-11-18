// walker-overlay.js — 把走路的人单独再画一遍，叠在 CSS3D 挂画之上。
//
// 为什么需要：琴房那个 2D 钢琴是 CSS3D（DOM + iframe），层级压在 WebGL
// 画布之上、又不参与深度测试 —— 人走到画前面，头会被画「吃掉」，看起来
// 像被嵌进画里。把走路的人用第二个渲染器、只画这一层，盖到 CSS3D 之上，
// 透视关系就回来了。
//
// 只在「挂画可见、人在地上站着」时才画，第二个 WebGL 上下文按需创建；
// 画布 pointer-events:none，不影响 iframe 里的点击演奏。
import * as THREE from 'three';

const LAYER = 7;               // 随便挑一层：主相机只开 0，不会重画

export function createWalkerOverlay({ scene, camera, renderer, walker, visible }) {
  let r = null;
  let cam = null;
  let canvas = null;
  let lightsMarked = false;    // 灯有没有带上这一层
  let drawn = false;           // 上一帧画布上有没有东西要清
  let w = 0;
  let h = 0;
  let dpr = 0;

  function ensure() {
    if (r) return;
    canvas = document.createElement('canvas');
    canvas.id = 'walker-overlay';
    Object.assign(canvas.style, {
      position: 'fixed', inset: '0', width: '100%', height: '100%',
      // 压在 #css3d(10) 之上、HUD(40+) 之下
      zIndex: '11', pointerEvents: 'none',
    });
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    r.setClearColor(0x000000, 0);
    r.toneMapping = THREE.NoToneMapping;
    // 主管线在最后一段手动 sRGB encode，所以最终贴屏的是 sRGB 值；
    // 这里让 three 在材质里做同一段转换，两边颜色才对得上。
    r.outputColorSpace = THREE.SRGBColorSpace;
    cam = camera.clone();
    cam.layers.set(LAYER);
    w = window.innerWidth;
    h = window.innerHeight;
    dpr = renderer.getPixelRatio();
    r.setPixelRatio(dpr);
    r.setSize(w, h, false);
  }

  function clear() {
    if (!r || !drawn) return;
    r.clear();
    drawn = false;
  }

  function render() {
    const on = walker.visible && visible();
    if (!on) {
      clear();
      lightsMarked = false;
      return;
    }
    ensure();
    // 人可能刚被挂进 walker（下鸟补间结束才 add），每帧标一遍：几十个节点，便宜
    walker.traverse((o) => o.layers.enable(LAYER));
    // 灯也得进这一层：overlay 相机只认 LAYER，灯不带上就照不亮人。
    // 灯光数量少，每次「开始可见」扫一遍，比每帧扫整棵树便宜。
    if (!lightsMarked) {
      scene.traverse((o) => { if (o.isLight) o.layers.enable(LAYER); });
      lightsMarked = true;
    }

    if (w !== window.innerWidth || h !== window.innerHeight) {
      w = window.innerWidth;
      h = window.innerHeight;
      r.setSize(w, h, false);
    }
    if (dpr !== renderer.getPixelRatio()) {
      dpr = renderer.getPixelRatio();
      r.setPixelRatio(dpr);
      r.setSize(w, h, false);
    }

    cam.position.copy(camera.position);
    cam.quaternion.copy(camera.quaternion);
    cam.fov = camera.fov;
    cam.aspect = camera.aspect;
    cam.near = camera.near;
    cam.far = camera.far;
    cam.updateProjectionMatrix();

    // 星空盒是 scene.background，不认相机层；不摘掉的话它会把整块画布涂满。
    const bg = scene.background;
    scene.background = null;
    r.render(scene, cam);
    scene.background = bg;
    drawn = true;
  }

  return { render, get canvas() { return canvas; } };
}
