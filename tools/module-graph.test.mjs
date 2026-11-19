// 模块图守卫：同一个文件在浏览器里只能有一个 URL 键。
//
// ESM 的模块表按「解析后的完整 URL」做键，`./water.js` 和 `./water.js?v=…` 是
// **两个模块实例**：模块级状态各一份，谁改了另一个也看不见。水下世界就因此
// 冻过整整一段时间——index.js 每帧写 `shared.uTime`，但 35 个材质是用裸路径
// import 的 water.js 建的，读到的是另一个实例里永远为 0 的 uTime（焦散不动、
// 相机位置恒为原点）。这类 bug 不报错、不白屏，只是「效果不对」，只能靠
// 静态检查兜住。
//
// 检查从 index.html 的模块入口出发，跟随 import 把整张图走一遍；同一个物理
// 文件被两种查询串引用即失败。Node 侧的脚本（tools/）不在浏览器图里，不扫。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 静态 `from './x.js'`、副作用 `import './x.js'`、动态 `import('./x.js')`
const SPEC_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]((?:\.{1,2}\/)[^'"]+)['"]/g;

function read(p) { return fs.readFileSync(p, 'utf8'); }

function entryFromHtml() {
  const html = read(path.join(ROOT, 'index.html'));
  const m = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/);
  assert.ok(m, 'index.html 里找不到 <script type="module" src>');
  return m[1];
}

test('同一模块只能有一个 URL 键（裸路径 / ?v= 不能混用）', () => {
  const entry = entryFromHtml();
  const keys = new Map();       // 物理路径 -> Set(查询串)
  const seenUrl = new Set();    // 已展开过的完整 URL
  const queue = [path.posix.join(ROOT, entry)];

  const note = (file, query, from) => {
    const abs = path.resolve(file);
    if (!keys.has(abs)) keys.set(abs, new Map());
    const q = query || '';
    const per = keys.get(abs);
    if (!per.has(q)) per.set(q, []);
    if (from) per.get(q).push(from);
  };

  while (queue.length) {
    const url = queue.pop();
    const [file, query = ''] = url.split('?');
    if (seenUrl.has(url)) continue;
    seenUrl.add(url);
    note(file, query, null);

    let src;
    try { src = read(file); } catch { continue; }     // 资源类（非 JS）直接跳过
    if (!file.endsWith('.js')) continue;

    for (const m of src.matchAll(SPEC_RE)) {
      const spec = m[1];
      const [rel, q = ''] = spec.split('?');
      const target = path.resolve(path.dirname(file), rel);
      note(target, q, `${path.relative(ROOT, file)} -> ${spec}`);
      queue.push(`${target}?${q}`);
    }
  }

  const offenders = [];
  for (const [file, per] of keys) {
    if (per.size > 1) {
      const lines = [...per].map(([q, from]) =>
        `  ${q || '(裸路径)'}${from.length ? '  ←  ' + from.join(' ; ') : ''}`);
      offenders.push(`${path.relative(ROOT, file)}\n${lines.join('\n')}`);
    }
  }
  assert.deepEqual(offenders, [],
    '以下模块被两种 URL 引用，会产生两个互不相通的实例：\n' + offenders.join('\n'));
});
