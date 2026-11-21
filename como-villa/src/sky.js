// 霾天解析天空：供 dome / 水面反射 / 雾色同源采样（「光是同一个场」）
// 参考图几乎看不到天：画面顶部全被湖水+远山+霾占满。天空只负责环境光与反射基色
import * as THREE from 'three';

// 太阳：西北偏西、高度 29°（指向太阳的单位向量）。
// 参考图里阴影一律落在物体的右下（东南），南立面全部处在阴影里只靠室内暖光——
// 这是「光线从画面左上打下来」的唯一解；原来放在西南，阴影全甩到相机身后看不见
export const SUN_DIR = new THREE.Vector3(-0.84, 0.52, 0.02).normalize();

export const ZENITH = new THREE.Color('#8aa8c4');
// 地平霾色 = 参考顶带实测 (161,204,227) 反推 grade 前值：参考图几乎看不到
// 天，顶部 v 0-0.10 全是「水面雾蓝」，亮白地平 (#cdd9e3) 会把天带读成
// (209,209,206) 亮灰（v35 实锤）。乘因子的路走不通（ACES 高位压缩+
// 山剪影稀释，因子 +16% 只换输出 +2.6%），直接烘进常量
export const HORIZON = new THREE.Color('#93c4de');
export const FOG_COLOR = new THREE.Color('#b9cbdb');

// 共享 GLSL：解析天空（不含太阳盘）；返回线性 HDR
export const GLSL_SKYFN = /* glsl */`
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
vec3 srgb2lin(vec3 c){ return pow(c, vec3(2.2)); }
vec3 skyBase(vec3 d){
  float t = clamp(d.y, 0.0, 1.0);
  // uZenith/uHorizon 传进来的已是线性值（THREE.Color 完成 sRGB→Linear），别再转一次
  vec3 zen = uZenith;
  vec3 hor = uHorizon;
  // 霾天：低仰角大面积发白，天顶只比地平深一点。
  // 地平增益 0.30→0.06：旧值把地平带推到 hor*1.3 亮白（v35 实锤三带 b-r≈0）
  vec3 col = mix(hor, zen, pow(t, 0.55));
  col += hor * (1.0 - smoothstep(0.0, 0.55, t)) * 0.06;
  // 太阳侧暖晕（霾把太阳糊成一大片）
  float s = max(dot(normalize(d), uSunDir), 0.0);
  vec3 sunTint = vec3(1.0, 0.90, 0.76);
  col += sunTint * pow(s, 5.0) * hor * 0.30;
  col += sunTint * pow(s, 30.0) * 0.10;
  return col;
}
`;

export function buildSky(scene) {
  const uniforms = {
    uSunDir: { value: SUN_DIR.clone() },
    uZenith: { value: new THREE.Vector3(ZENITH.r, ZENITH.g, ZENITH.b) },
    uHorizon: { value: new THREE.Vector3(HORIZON.r, HORIZON.g, HORIZON.b) },
    uFog: { value: new THREE.Vector3(FOG_COLOR.r, FOG_COLOR.g, FOG_COLOR.b) },
    // 地平以下的「超远水面」目标色：远水合成 ≈ 0.83·FOG·1.05 + 0.17·
    // 掠射反射(水面 Fresnel 拉蓝)，b-r≈50——直接用 FOG(b-r=34)会把
    // 水雾带读成 (191,200,202) 亮灰 vs 参考雾蓝 (153,200,225)
    uFarWater: { value: new THREE.Vector3(0.20, 0.626, 0.85) },
    uTime: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main(){
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      uniform float uTime;
      uniform vec3 uFog;
      uniform vec3 uFarWater;
      ${GLSL_SKYFN}
      // 极淡的高层霾纹（几乎看不出结构，只防天空出台阶）
      float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float vn(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f);
        return mix(mix(h1(i),h1(i+vec2(1,0)),u.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),u.x),u.y)*2.0-1.0; }
      float fbm2(vec2 p){ float s=0.0,a=0.5,n=0.0; for(int i=0;i<4;i++){ s+=vn(p)*a;n+=a;a*=0.5;p*=2.1; } return s/n; }
      void main(){
        vec3 d = normalize(vDir);
        vec3 col = skyBase(d);
        float band = smoothstep(0.02, 0.30, d.y);
        float hz = fbm2(d.xz / max(d.y, 0.08) * 1.6 + uTime * 0.002);
        col *= 1.0 + hz * 0.035 * band;
        // 地平以下 = 水天相接的超远水面，直接给雾色：水面网格半径 3200，
        // 视线俯角 0-1° 落在 r 3300-6800——water 和 backdrop 占位面都在
        // 视线下方，第一个击中的是 dome；旧 hor*0.94 亮白把「水雾带」
        // 读成 (181,185,188) 中性灰 vs 参考雾蓝 (153,200,225)（v36-v40
        // 四轮实锤：该带对 backdrop/sky 低仰角改动全部免疫，几何复核
        // 才发现它是 dome）
        col = mix(col, uFarWater, smoothstep(0.012, -0.01, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const dome = new THREE.Mesh(new THREE.SphereGeometry(6000, 48, 24), mat);
  dome.frustumCulled = false;
  scene.add(dome);
  return { uniforms, mesh: dome };
}
