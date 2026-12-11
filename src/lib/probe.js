// 技能纪律 5：先探测后构建。WebGL2 → 浮点缓冲完整性逐项探测，失败给品牌化文案，永不白屏。
import { t } from './i18n.js?v=20261201a';

export function probeWebGL() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) {
    return { ok: false, reason: t('这台设备/浏览器没有 WebGL2。') };
  }

  const halfFloat = !!gl.getExtension('EXT_color_buffer_float');
  const floatLinear = !!gl.getExtension('OES_texture_float_linear');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';

  // 真正跑到一次 half-float render target 的完整性检查，比只看扩展可靠
  let hdrOk = false;
  if (halfFloat) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    hdrOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(tex);
  }

  const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
  const out = {
    ok: true,
    gpu,
    halfFloat,
    floatLinear,
    hdrOk,
    maxSamples,
    maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
  };
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return out;
}

export function showFallback(reason) {
  const el = document.createElement('div');
  el.className = 'fallback';
  el.innerHTML = `
    <div class="fallback-inner">
      <div class="fallback-mark">10</div>
      <h2>${t('这台设备暂时跑不动这个场景')}</h2>
      <p class="fallback-reason"></p>
      <a href="./index.html">${t('← 刷新重试')}</a>
    </div>`;
  el.querySelector('.fallback-reason').textContent =
    reason || t('需要支持 WebGL2 与浮点渲染目标的浏览器。');
  document.body.appendChild(el);
  return el;
}
