// EPUB の検品（W3C の epubcheck）。本体はプロジェクトの中の .tools/ に取る（ユーザーの置き場を汚さない）。
//   取る：  node scripts/epubcheck.mjs --get
//   掛ける：node scripts/epubcheck.mjs [EPUB …]   （EPUB を渡さなければ out/<本>/*.epub をみな）
// 動かすには Java（11 以上）が要る。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';

const VERSION = '5.4.0';
const root = resolve(import.meta.dirname, '..');
const toolsDir = join(root, '.tools');
const jar = join(toolsDir, `epubcheck-${VERSION}`, 'epubcheck.jar');

async function get() {
  if (existsSync(jar)) {
    console.log(`もうあります: ${relative(root, jar)}`);
    return;
  }
  mkdirSync(toolsDir, { recursive: true });
  const url = `https://github.com/w3c/epubcheck/releases/download/v${VERSION}/epubcheck-${VERSION}.zip`;
  console.log(`取っています: ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`取れません（${res.status}）`);
  const zip = join(toolsDir, `epubcheck-${VERSION}.zip`);
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  // Windows 10 以降の tar は zip も開ける。Git Bash の tar（GNU）は「C:」を機械の名前と読むので、Windows の物を名指しする
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const r = spawnSync(tar, ['-xf', zip, '-C', toolsDir], { stdio: 'inherit' });
  rmSync(zip, { force: true });
  if (r.status !== 0 || !existsSync(jar)) throw new Error('zip を開けませんでした');
  console.log(`置きました: ${relative(root, jar)}`);
}

function epubsInOut() {
  const out = join(root, 'out');
  if (!existsSync(out)) return [];
  const found = [];
  for (const d of readdirSync(out, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of readdirSync(join(out, d.name))) if (f.endsWith('.epub')) found.push(join(out, d.name, f));
  }
  return found;
}

function check(files) {
  if (!existsSync(jar)) {
    console.error('epubcheck がまだありません。先に npm run epubcheck:get');
    process.exit(2);
  }
  if (!files.length) {
    console.error('EPUB がありません（out/<本>/ に組んでから、または道筋を渡して）');
    process.exit(2);
  }
  let bad = 0;
  for (const f of files) {
    console.log(`\n== ${relative(root, f) || f}`);
    // Java の既定は窓の文字コード（日本語の Windows では Shift-JIS）なので、UTF-8 で書かせて Node から出す
    const r = spawnSync('java', ['-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-jar', jar, f], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.error) {
      console.error(`Java を呼べません: ${r.error.message}`);
      process.exit(2);
    }
    process.stdout.write(r.stdout);
    process.stderr.write(r.stderr);
    if (r.status !== 0) bad++;
  }
  console.log(`\n${files.length} 冊のうち、通らなかった物 ${bad} 冊`);
  process.exit(bad ? 1 : 0);
}

const args = process.argv.slice(2);
if (args.includes('--get')) {
  get().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
} else {
  check(args.length ? args.map((a) => resolve(a)) : epubsInOut());
}
