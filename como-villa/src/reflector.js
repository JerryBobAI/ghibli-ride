// 平面反射：镜像相机 + 斜近裁剪面（three Reflector 同款数学，MIT）
// 用途：湖面 y=0、泳池 y=11.05 各一枚
import * as THREE from 'three';

export function createReflector(renderer, scene, planeY, { scale = 0.5, res = 1024 } = {}) {
  const rt = new THREE.WebGLRenderTarget(res, Math.round(res * 0.6), {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  const cam = new THREE.PerspectiveCamera();
  const texMatrix = new THREE.Matrix4();
  const bias = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0,
  );
  const plane = new THREE.Plane();
  const normal = new THREE.Vector3(0, 1, 0);
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const q = new THREE.Vector4();
  const _dir = new THREE.Vector3();

  // 镜像里要隐藏的水面自身（否则看到自己的背面）
  const hidden = [];

  function hide(mesh) { if (mesh) hidden.push(mesh); }

  function update(camera) {
    const camPos = camera.position;
    // 镜像相机位置：关于 y=planeY 翻转
    cam.position.set(camPos.x, 2 * planeY - camPos.y, camPos.z);
    camera.getWorldDirection(_dir);
    target.set(camPos.x + _dir.x, 2 * planeY - (camPos.y + _dir.y), camPos.z + _dir.z);
    cam.up.set(0, 1, 0);
    cam.up.copy(camera.up);
    cam.up.y *= -1;
    cam.lookAt(target);
    cam.fov = camera.fov;
    cam.aspect = camera.aspect;
    cam.near = camera.near;
    cam.far = camera.far;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    // 纹理矩阵（投影采样）
    texMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    texMatrix.premultiply(bias);

    // 斜近裁剪面（three Reflector 原式）：把水面以下的几何裁掉，
    // 否则镜像相机会看到水下的地形/岩石，倒影里出现天空里不该有的暗块
    view.copy(camPos);
    view.y = planeY;
    plane.setFromNormalAndCoplanarPoint(normal, view);
    plane.applyMatrix4(cam.matrixWorldInverse);
    const e = cam.projectionMatrix.elements;
    q.x = (Math.sign(plane.normal.x) + e[8]) / e[0];
    q.y = (Math.sign(plane.normal.y) + e[9]) / e[5];
    q.z = -1.0;
    q.w = (1.0 + e[10]) / e[14];
    const cp = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    cp.multiplyScalar(2.0 / cp.dot(q));
    e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1.0 - 0.003; e[14] = cp.w;

    // 渲染
    renderer.getDrawingBufferSize(new THREE.Vector2());
    hidden.forEach((m) => { m.visible = false; });
    const prevRT = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(prevRT);
    renderer.xr.enabled = prevXr;
    hidden.forEach((m) => { m.visible = true; });
  }

  function setSize(w, h) {
    rt.setSize(Math.max(2, Math.round(w * scale)), Math.max(2, Math.round(h * scale)));
  }

  return { rt, texMatrix, update, hide, setSize, cam };
}
