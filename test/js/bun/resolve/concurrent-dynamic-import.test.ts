import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// Two dynamic imports of the same specifier issued before the first async
// transpile/fetch settles must both resolve. They wait for the same fetch.
test("concurrent dynamic imports of the same module both resolve", async () => {
  using dir = tempDir("concurrent-dyn-import", {
    "shared.ts": `export const heavy = "H";`,
    "modules.ts": `import { heavy } from "./shared";\nexport const lazy = heavy + "-lazy";`,
    "entry.mjs": `
      const first = import("./modules.ts");
      const second = import("./modules.ts");
      const [a, b] = await Promise.all([first, second]);
      if (a.lazy !== "H-lazy" || b.lazy !== "H-lazy") throw new Error("wrong value");
      console.log("ok");
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("ok");
  expect(exitCode).toBe(0);
});

// Each case: the files, and what main.mjs or the test prints.
const cases: [string, Record<string, string>, string][] = [
  [
    "import() calls of an ES module are answered in order",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        const order = [];
        await Promise.all([import("./s.mjs").then(() => order.push(0)), import("./s.mjs").then(() => order.push(1)), import("./s.mjs").then(() => order.push(2)), import("./s.mjs").then(() => order.push(3)), import("./s.mjs").then(() => order.push(4)), import("./s.mjs").then(() => order.push(5)), import("./s.mjs").then(() => order.push(6)), import("./s.mjs").then(() => order.push(7))]);
        console.log(order.join(' '));
      `,
    },
    "run\n0 1 2 3 4 5 6 7\n",
  ],
  [
    "import() calls of a CommonJS file are answered in order",
    {
      "s.cjs": `
        console.log('run');
        exports.v = 1;
      `,
      "main.mjs": `
        const order = [];
        await Promise.all([import("./s.cjs").then(() => order.push(0)), import("./s.cjs").then(() => order.push(1)), import("./s.cjs").then(() => order.push(2)), import("./s.cjs").then(() => order.push(3)), import("./s.cjs").then(() => order.push(4)), import("./s.cjs").then(() => order.push(5)), import("./s.cjs").then(() => order.push(6)), import("./s.cjs").then(() => order.push(7))]);
        console.log(order.join(' '));
      `,
    },
    "run\n0 1 2 3 4 5 6 7\n",
  ],
  [
    "import() calls from jobs and ticks are answered in order",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        const order = [];
        const { promise, resolve } = Promise.withResolvers();
        const calls = [];
        const ask = i => {
          calls.push(i);
          import('./s.mjs').then(() => order.push(i) === 4 && resolve());
        };
        ask(0);
        queueMicrotask(() => ask(1));
        queueMicrotask(() => queueMicrotask(() => ask(2)));
        process.nextTick(() => ask(3));
        await promise;
        console.log(order.join(' ') === calls.join(' '));
      `,
    },
    "run\ntrue\n",
  ],
  [
    "import() calls share what onLoad() returns",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        let asked = 0;
        Bun.plugin({ setup(build) { build.onLoad({ filter: /s\\.mjs$/ }, async () => { asked++; await 0; return { contents: 'export const v = 2;', loader: 'js' }; }); } });
        const all = await Promise.all([1, 2, 3, 4].map(() => import('./s.mjs')));
        console.log(asked, all.every(module => module === all[0] && module.v === 2));
      `,
    },
    "1 true\n",
  ],
  [
    "import() calls ask an onLoad() that declines once",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        let asked = 0;
        Bun.plugin({ setup(build) { build.onLoad({ filter: /s\\.mjs$/ }, () => { asked++; }); } });
        await Promise.all([1, 2, 3, 4].map(() => import('./s.mjs')));
        console.log(asked);
      `,
    },
    "run\n1\n",
  ],
  [
    "import() calls whose onLoad() fails each time ask it in order",
    {
      "s.mjs": "export const v = 1;",
      "main.mjs": `
        let asked = 0;
        Bun.plugin({ setup(build) { build.onLoad({ filter: /s\\.mjs$/ }, async () => { await 0; throw new Error(++asked); }); } });
        const errors = [];
        await Promise.all(Array.from({ length: 500 }, () => import('./s.mjs').catch(error => errors.push(error.message))));
        console.log(asked, errors.every((message, i) => message === String(i + 1)));
      `,
    },
    "500 true\n",
  ],
  [
    "import() reads a file again that had a syntax error",
    {
      "s.mjs": "export const v = ;",
      "main.mjs": `
        import { writeFileSync } from 'node:fs';
        const errors = await Promise.all([1, 2, 3].map(() => import('./s.mjs').catch(error => error.name)));
        writeFileSync(new URL('./s.mjs', import.meta.url), 'export const v = "read again";');
        console.log(errors.join(' '), (await import('./s.mjs')).v);
      `,
    },
    "BuildMessage BuildMessage BuildMessage read again\n",
  ],
  [
    "import() finds a file that was missing before",
    {
      "main.mjs": `
        import { writeFileSync } from 'node:fs';
        const path = new URL('./late.mjs', import.meta.url);
        const codes = await Promise.all([1, 2].map(() => import(path.href).catch(error => error.code)));
        writeFileSync(path, 'export const v = "there";');
        console.log(codes.join(' '), (await import(path.href)).v);
      `,
    },
    "ERR_MODULE_NOT_FOUND ERR_MODULE_NOT_FOUND there\n",
  ],
  [
    "an import() that waits for an onLoad() that fails asks it again",
    {
      "s.mjs": "",
      "main.mjs": `
        let asked = 0;
        Bun.plugin({ setup(build) { build.onLoad({ filter: /s\\.mjs$/ }, async () => { const n = ++asked; await 0; if (n === 1) throw new Error('once'); return { contents: 'export const v = ' + n, loader: 'js' }; }); } });
        const all = await Promise.all([1, 2, 3, 4].map(() => import('./s.mjs').then(module => module.v, error => error.message)));
        console.log(all.join(' '), '-', asked);
      `,
    },
    "once 2 2 2 - 2\n",
  ],
  [
    "require() runs a CommonJS file again that import() calls have run and that threw",
    {
      "s.cjs": `
        globalThis.runs = (globalThis.runs ?? 0) + 1;
        if (globalThis.runs === 1) throw new Error('once');
        exports.v = globalThis.runs;
      `,
      "main.mjs": `
        import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        const errors = await Promise.all([1, 2].map(() => import('./s.cjs').catch(error => error.message)));
        console.log(errors.join(' '), require('./s.cjs').v);
      `,
    },
    "once once 2\n",
  ],
  [
    "an import statement reads a file again that import() has failed to read",
    {
      "s.mjs": "export const v = ;",
      "user.mjs": "export { v } from './s.mjs';",
      "main.mjs": `
        import { writeFileSync } from 'node:fs';
        const errors = await Promise.all([1, 2].map(() => import('./s.mjs').catch(error => error.name)));
        writeFileSync(new URL('./s.mjs', import.meta.url), 'export const v = "read again";');
        console.log(errors.join(' '), (await import('./user.mjs')).v);
      `,
    },
    "BuildMessage BuildMessage read again\n",
  ],
  [
    "import() calls with another type or query load another module",
    {
      "d.json": '{"v": 1}',
      "s.mjs": "globalThis.runs = (globalThis.runs ?? 0) + 1;",
      "main.mjs": `
        const [text, json] = await Promise.all([import('./d.json', { with: { type: 'text' } }), import('./d.json')]);
        console.log(typeof text.default, typeof json.default);
        const [a, b, c] = await Promise.all([import('./s.mjs?a'), import('./s.mjs?b'), import('./s.mjs?a')]);
        console.log(a === b, a === c, globalThis.runs);
      `,
    },
    "string object\nfalse true 2\n",
  ],
  [
    "require() of a file that import() is reading",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        const loading = [import('./s.mjs'), import('./s.mjs')];
        const required = require('./s.mjs');
        const [a, b] = await Promise.all(loading);
        console.log(required.v, a === b, a.v);
      `,
    },
    "run\n1 true 1\n",
  ],
  [
    "a plugin that is registered between two import() calls answers the second",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        const first = import('./s.mjs');
        Bun.plugin({ setup(build) { build.onLoad({ filter: /s\\.mjs$/ }, () => ({ contents: 'export const v = 2;', loader: 'js' })); } });
        const second = import('./s.mjs');
        console.log((await second).v);
      `,
    },
    "2\n",
  ],
  [
    "mock.module() between two import() calls",
    {
      "s.mjs": "export const v = 'real';",
      "a.test.mjs": `
        import { mock, test } from 'bun:test';
        test('a', async () => {
          const first = import('./s.mjs');
          mock.module('./s.mjs', () => ({ v: 'mock' }));
          const second = import('./s.mjs');
          console.log((await first).v, (await second).v);
        });
      `,
    },
    "mock mock\n",
  ],
  [
    "vi.doUnmock() between two import() calls",
    {
      "s.mjs": "export const v = 'real';",
      "a.test.mjs": `
        import { test, vi } from 'bun:test';
        test('a', async () => {
          vi.doMock('./s.mjs', async () => { await 0; return { v: 'mock' }; });
          const first = import('./s.mjs');
          vi.doUnmock('./s.mjs');
          const second = import('./s.mjs');
          console.log((await first).v, (await second).v);
        });
      `,
    },
    "real real\n",
  ],
  [
    "vi.resetModules() between two import() calls",
    {
      "s.mjs": `
        globalThis.runs = (globalThis.runs ?? 0) + 1;
        export const v = globalThis.runs;
      `,
      "a.test.mjs": `
        import { test, vi } from 'bun:test';
        test('a', async () => {
          const first = import('./s.mjs');
          vi.resetModules();
          const second = import('./s.mjs');
          console.log((await first).v, (await second).v, (await import('./s.mjs')).v);
        });
      `,
    },
    "1 1 1\n",
  ],
  [
    "each Bun.ModuleGraph loads the file itself",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        const graphs = [new Bun.ModuleGraph(), new Bun.ModuleGraph()];
        const path = new URL('./s.mjs', import.meta.url).pathname;
        const all = await Promise.all(graphs.flatMap(graph => [graph.import(path), graph.import(path)]));
        console.log(all[0] === all[1], all[0] === all[2], all[2] === all[3]);
      `,
    },
    "run\nrun\ntrue false true\n",
  ],
  [
    "dispose() rejects the import() calls that wait",
    {
      "s.mjs": `
        console.log('run');
        export const v = 1;
      `,
      "main.mjs": `
        const graph = new Bun.ModuleGraph();
        const path = new URL('./s.mjs', import.meta.url).pathname;
        const loading = [graph.import(path), graph.import(path)];
        graph.dispose();
        const results = await Promise.race([Promise.allSettled(loading), new Promise(resolve => setTimeout(resolve, 500, []))]);
        console.log(results.map(result => result.status + ' ' + (result.reason?.code ?? '')).join(', ') || 'never settle');
      `,
    },
    "rejected ERR_INVALID_STATE, rejected ERR_INVALID_STATE\n",
  ],
];

test.concurrent.each(cases)("%s", async (_, files, expected) => {
  using dir = tempDir("concurrent-dyn-import", files);
  const isTest = "a.test.mjs" in files;
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...(isTest ? ["test", "a.test.mjs"] : ["main.mjs"])],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({
    stdout: isTest ? stdout.replace(/^bun test .*\n/, "").trimStart() : stdout,
    stderr: exitCode ? stderr : "",
    exitCode,
  }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
});

test("import() calls read a file again that has changed under --hot", async () => {
  using dir = tempDir("concurrent-dyn-import-hot", {
    "s.mjs": "export const v = 1;",
    "main.mjs": `
      import { writeFileSync } from 'node:fs';
      const all = await Promise.all([1, 2, 3].map(() => import('./s.mjs')));
      const values = all.map(module => module.v).join(' ');
      if (values === '1 1 1') {
        setInterval(() => {}, 1000);
        console.log(values);
        writeFileSync(new URL('./s.mjs', import.meta.url), 'export const v = 2;');
      } else if (values === '2 2 2') {
        console.log(values);
        process.exit(0);
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--hot", "--no-clear-screen", "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr: exitCode ? stderr : "", exitCode }).toEqual({
    stdout: "1 1 1\n2 2 2\n",
    stderr: "",
    exitCode: 0,
  });
});
