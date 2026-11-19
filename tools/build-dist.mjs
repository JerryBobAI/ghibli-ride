#!/usr/bin/env node
/**
 * 组装发布产物 dist/ —— 给品牌站 scripts/sync-projects.sh 用。
 *
 *   node tools/build-dist.mjs            # → ./dist
 *   node tools/build-dist.mjs --out /tmp/x
 *   node tools/build-dist.mjs --force    # dist 里没有本脚本的标记时也允许覆盖
 *
 * 装两样东西：
 *   1. 本项目运行时文件（整个仓库减去开发用的东西）
 *   2. popup-books 书房的成品子集
 *
 * 为什么 popup-books 不整目录拷：源工作区 4.7GB，其中两本书的渲染中间件就
 * 占 4.1GB，真正上线要的只有书架页 + 每本书一个自包含 HTML（实测合计
 * 49.7MB，gzip 后约 36MB）。它在本仓是被 .gitignore 排除的符号链接，
 * 所以拷贝必须跟链接走（dereference），否则产物里留一条指向本机绝对路径
 * 的死链——线上就是一片黑。
 *
 * 书单**不硬编码**：从 popup-books/index.html 的 BOOKS 数组里解析 file 字段。
 * 那边加一本书，这里自动跟上；反过来如果哪天书页开始引用同目录的图片，
 * 下面会报出来（现在的书页是自包含的，只引 CDN 字体）。
 */
import { cp, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = '.build-dist.json';
const argv = process.argv.slice(2);
const argOf = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
};
const OUT = path.resolve(ROOT, argOf('--out') ?? 'dist');
const FORCE = argv.includes('--force');

// 开发用的东西不发布。顶层目录按名字排除，散落的文件按后缀/文件名排除。
const SKIP_TOP = new Set(['.git', '.claude', '.gstack', 'certs', 'node_modules', 'docs', 'tools', 'dist', 'popup-books']);
const skipFile = (name) =>
  name === '.DS_Store' || name.endsWith('.md') || name === 'package.json' || name === 'package-lock.json';

const human = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)} MB` : `${(n / 1e3).toFixed(1)} KB`;

async function dirSize(p) {
  let total = 0;
  let files = 0;
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) await walk(f);
      else if (e.isFile()) { total += (await stat(f)).size; files++; }
    }
  };
  await walk(p);
  return { total, files };
}

// ── 1. 清空目标：只删自己生成过的目录，别的一律拒绝 ────────────────
if (existsSync(OUT)) {
  const marked = existsSync(path.join(OUT, MARKER));
  if (!marked && !FORCE) {
    console.error(`✗ ${path.relative(ROOT, OUT)}/ 已存在，但不是本脚本生成的（没有 ${MARKER}）。`);
    console.error('  确认可以覆盖的话加 --force。');
    process.exit(1);
  }
  await rm(OUT, { recursive: true, force: true });
}
await mkdir(OUT, { recursive: true });

// ── 2. 本项目运行时文件 ──────────────────────────────────────────
// 先卡一道 three：``vendor/three/build/`` 被全局 `.gitignore` 的 `build/`
// 规则排除，**仓库里没有它**。新机器 / worktree / CI 上直接跑本脚本，
// 产物会缺 three.module.js、importmap 404、整站全黑——而且不报错。
const THREE_ENTRY = path.join(ROOT, 'vendor/three/build/three.module.js');
if (!existsSync(THREE_ENTRY)) {
  console.error('✗ 找不到 vendor/three/build/three.module.js。');
  console.error('  该目录在本机被全局 .gitignore 的 build/ 规则排除，不在仓库里：');
  console.error('    npm i three   # 或从发布包解出，放到 vendor/three/build/');
  process.exit(1);
}
// 逐个顶层条目拷，不整体拷 ROOT：dist 就在 ROOT 里面，fs.cp 拒绝把目录拷进
// 自己的子目录。逐条拷顺带把顶层排除写在一处。
const entries = await readdir(ROOT, { withFileTypes: true });
for (const e of entries) {
  if (SKIP_TOP.has(e.name) || skipFile(e.name)) continue;
  await cp(path.join(ROOT, e.name), path.join(OUT, e.name), {
    recursive: true,
    dereference: true,        // popup-books 这类被 .gitignore 排除的链接要跟进去
    filter: (src) => !skipFile(path.basename(src)),
  });
}

// ── 3. popup-books 书房：按 BOOKS 表取成品 ────────────────────────
const booksLink = path.join(ROOT, 'popup-books');
if (!existsSync(booksLink)) {
  console.error('✗ 找不到 popup-books/。');
  console.error('  它在本仓是被 .gitignore 排除的符号链接，worktree / 新机器上不会自动存在：');
  console.error(`    ln -s ~/Projects/popup-books ${booksLink}`);
  process.exit(1);
}
const BOOKS_SRC = await realpath(booksLink);
const shelfHtml = path.join(BOOKS_SRC, 'index.html');
if (!existsSync(shelfHtml)) {
  console.error(`✗ ${shelfHtml} 不存在——popup-books 目录不像书房的样子。`);
  process.exit(1);
}
const shelfSrc = await readFile(shelfHtml, 'utf8');
const BOOK_RE = /file\s*:\s*(['"])([^'"]+)\1/g;
const bookFiles = [...shelfSrc.matchAll(BOOK_RE)].map((m) => m[2]);
if (bookFiles.length === 0) {
  console.error('✗ 没能从 popup-books/index.html 里解析出书单（BOOKS 数组的 file 字段）。');
  console.error('  书单结构改过了？同步更新 tools/build-dist.mjs 的正则。');
  process.exit(1);
}

const booksOut = path.join(OUT, 'popup-books');
await cp(shelfHtml, path.join(booksOut, 'index.html'));

// 书单是从 HTML 里解析出来的字符串，不能直接拼进路径：`..`、绝对路径、盘符
// 都会让 cp 读写到书房目录之外。这里只接受落在 popup-books 里的相对路径。
const within = (base, p) => p === base || p.startsWith(base + path.sep);
const resolveBookPath = async (rel) => {
  const norm = rel.replace(/\\/g, '/');
  const segs = norm.split('/');
  if (!norm || path.isAbsolute(rel) || /^[A-Za-z]:/.test(norm)
      || segs.some((s) => s === '..' || s === '')) {
    throw new Error(`书单里有不安全的路径：${rel}`);
  }
  const from = path.resolve(BOOKS_SRC, rel);
  const to = path.resolve(booksOut, rel);
  if (!within(path.resolve(BOOKS_SRC), from) || !within(path.resolve(booksOut), to)) {
    throw new Error(`书单里有越界路径：${rel}`);
  }
  // 磁盘上再看一层：源文件若是指向书房外的符号链接，cp 会跟着读出去
  if (existsSync(from) && !within(BOOKS_SRC, await realpath(from))) {
    throw new Error(`书页是指向书房之外的符号链接：${rel}`);
  }
  return { from, to };
};

const missing = [];
const copied = [];
for (const rel of bookFiles) {
  const { from, to } = await resolveBookPath(rel);
  if (!existsSync(from)) { missing.push(rel); continue; }
  await mkdir(path.dirname(to), { recursive: true });
  await cp(from, to);
  const { size } = await stat(to);
  copied.push({ rel, size });

  // 书页理应自包含（只引 CDN 字体）。哪天开始引同目录文件了，这里会喊出来，
  // 免得线上少素材还看不出来——书架封面是死图，缺哪本都照样能点进去。
  // 只扫真 HTML：书页里 `location.href='../'` 这类 JS 字符串不是资源引用。
  const html = (await readFile(from, 'utf8')).replace(/<script[\s\S]*?<\/script>/gi, '');
  const localRefs = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)]
    .map((m) => m[1])
    .filter((u) => !/^(?:data:|blob:|https?:|#|mailto:)/.test(u))
    .filter((u) => !/(?:^|\/)\.{0,2}\/?$/.test(u));   // ../ 这种页面跳转不算
  if (localRefs.length) {
    console.warn(`  ! ${rel} 引用了 ${localRefs.length} 个本地资源，本脚本只拷了 HTML 本体：`);
    for (const u of new Set(localRefs)) console.warn(`      ${u}`);
  }
}
if (missing.length) {
  console.error('✗ 书单里有文件不存在：');
  for (const rel of missing) console.error(`    ${rel}`);
  console.error('  书架能点进去但会 404 —— 先修 popup-books 那边。');
  process.exit(1);
}

// ── 4. 标记 + 报告 ───────────────────────────────────────────────
let popupRev = null;
try {
  popupRev = execFileSync('git', ['-C', BOOKS_SRC, 'rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
} catch { /* popup-books 不是 git 仓就算了，不阻塞发布 */ }

const builtAt = new Date().toISOString();
await writeFile(path.join(OUT, MARKER), JSON.stringify({
  builtAt, popupBooksRev: popupRev, books: bookFiles,
}, null, 2) + '\n');

const total = await dirSize(OUT);
const bookTotal = copied.reduce((s, b) => s + b.size, 0);
console.log(`✓ 产物 ${path.relative(ROOT, OUT)}/  ${total.files} 个文件，${human(total.total)}`);
console.log(`  书房书架页  ${human((await stat(path.join(booksOut, 'index.html'))).size)}`);
for (const b of copied) console.log(`  · ${b.rel}  ${human(b.size)}`);
console.log(`  popup-books 合计 ${human(bookTotal)}${popupRev ? ` @ ${popupRev}` : ''}`);
