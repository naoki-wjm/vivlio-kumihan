// 見本の心臓部（鯖をブラウザで動かす束ね）を作る。
//   npx vite build --config src/demo/server-bundle/vite.config.mjs   → out/demo/kh-server.js（IIFE 一つ）
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const require = createRequire(import.meta.url);
const shim = (f) => path.join(HERE, f);

// node の口 → 見本の差し替え
const NODE = {
  fs: shim('shim-fs.js'),
  'fs/promises': shim('mod-empty.js'),
  path: shim('shim-path.js'),
  http: shim('mod-http.js'),
  url: shim('mod-url.js'),
  module: shim('mod-module.js'),
  child_process: shim('mod-child.js'),
  crypto: shim('mod-crypto.js'),
  os: shim('mod-empty.js'),
  tty: shim('mod-empty.js'),
  util: shim('mod-empty.js'),
  stream: shim('mod-empty.js'),
  events: require.resolve('events/'),
  buffer: require.resolve('buffer/'),
  process: shim('globals.js'),
};
const alias = [];
for (const [k, v] of Object.entries(NODE)) {
  alias.push({ find: new RegExp(`^node:${k.replace('/', '\\/')}$`), replacement: v });
  alias.push({ find: new RegExp(`^${k.replace('/', '\\/')}$`), replacement: v });
}

/** src/ の import.meta.url を、仮の本棚の中の道筋（file:///repo/…）にする（ROOT が /repo になるように） */
function metaUrl() {
  return {
    name: 'kh-meta-url',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0].replace(/\\/g, '/');
      const root = ROOT.replace(/\\/g, '/');
      if (!file.toLowerCase().startsWith(`${root}/src/`.toLowerCase()) || !code.includes('import.meta.url')) return null;
      const rel = file.slice(root.length + 1);
      return { code: code.replaceAll('import.meta.url', JSON.stringify(`file:///repo/${rel}`)), map: null };
    },
  };
}

export default defineConfig({
  root: ROOT,
  logLevel: 'warn',
  plugins: [metaUrl()],
  resolve: { alias, conditions: ['browser', 'import', 'module', 'default'] },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: path.join(ROOT, 'out', 'demo'),
    emptyOutDir: false,
    minify: true,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: shim('entry.js'),
      formats: ['iife'],
      name: 'KhDemoServerBundle',
      fileName: () => 'kh-server.js',
    },
  },
});
