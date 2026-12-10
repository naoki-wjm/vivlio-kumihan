// 見本の束ねの頭で、node の大域（Buffer・process）を置く。ほかのどの部品より先に読む
import { Buffer } from 'buffer';

globalThis.Buffer ??= Buffer;
globalThis.process ??= {
  env: {},
  platform: 'linux',
  argv: [],
  versions: {},
  execPath: 'node',
  cwd: () => '/repo',
  stdout: { write() { return true; } },
  stderr: { write() { return true; } },
  nextTick: (f, ...a) => queueMicrotask(() => f(...a)),
  on() { return this; },
  emitWarning() {},
};
globalThis.process.env ??= {};
