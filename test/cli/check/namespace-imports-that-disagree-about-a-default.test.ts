import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

const count = 24;
const base = "export const a = 1;\nexport default { y: 2 };\n";
const use = (specifier: string) =>
  `import * as n from "${specifier}";\nexport const p: symbol = null! as { [k in keyof typeof n]: 1 };\n`;

function project(module: string, moduleResolution: string, type: string, main: string, files: Record<string, string>) {
  const options = { strict: true, noEmit: true, target: "esnext", types: [], module, moduleResolution };
  return {
    ...files,
    "package.json": JSON.stringify({ name: "app", type }),
    "tsconfig.json": JSON.stringify({ compilerOptions: options, files: [main] }),
  };
}

function handedOn(baseFirst: boolean) {
  const files: Record<string, string> = { "b.ts": base, "h.ts": 'import m = require("./b");\nexport = m;\n' };
  let main = "";
  for (let i = 0; i < count; i++) {
    files[`u${i}.ts`] = use((i % 2 === 0) === baseFirst ? "./b" : "./h");
    main += `import "./u${i}";\n`;
  }
  return project("esnext", "bundler", "module", "main.ts", { ...files, "main.ts": main });
}

function twoFormats(moduleFirst: boolean) {
  const files: Record<string, string> = { "b.ts": base };
  let main = "";
  for (let i = 0; i < count; i++) {
    const kind = (i % 2 === 0) === moduleFirst ? "m" : "c";
    files[`u${i}.${kind}ts`] = use("./b.js");
    main += `import "./u${i}.${kind}js";\n`;
  }
  return project("nodenext", "nodenext", "commonjs", "main.mts", { ...files, "main.mts": main });
}

function twoFormatsOfExportEquals(moduleFirst: boolean) {
  const files: Record<string, string> = {
    "b.d.ts": "declare const b: { (): void; __esModule: true; a: number };\nexport = b;\n",
  };
  let main = "";
  for (let i = 0; i < count; i++) {
    const kind = (i % 2 === 0) === moduleFirst ? "m" : "c";
    files[`u${i}.${kind}ts`] = use("./b.js");
    main += `import "./u${i}.${kind}js";\n`;
  }
  return project("node16", "node16", "commonjs", "main.mts", { ...files, "main.mts": main });
}

const own = "{ readonly a: 1; default: 1; }";
const synthetic = "{ a: 1; default: 1; }";

describe.concurrent("the first namespace import decides whether a module's type has a synthetic default", () => {
  for (const [name, files, type] of [
    ["of a module that another module exports with `export =`", handedOn(true), own],
    ["of a module with an `export =` before the module it exports", handedOn(false), synthetic],
    ["of a CommonJS module in an ECMAScript module", twoFormats(true), synthetic],
    ["of a CommonJS module in a CommonJS module", twoFormats(false), own],
    [
      "in an ECMAScript module, of a value whose type has `__esModule`",
      twoFormatsOfExportEquals(true),
      "{ __esModule: 1; a: 1; default: 1; }",
    ],
    [
      "in a CommonJS module, of a value whose type has `__esModule`",
      twoFormatsOfExportEquals(false),
      "{ __esModule: 1; a: 1; }",
    ],
  ] as const) {
    for (const threads of [1, 2, 4, 8, 32]) {
      test(`${name}, on ${threads} threads`, async () => {
        using dir = tempDir("namespace-imports", files);
        await using proc = Bun.spawn({
          cmd: [bunExe(), "check", "--no-pretty", "--threads", String(threads)],
          env: { ...bunEnv, NO_COLOR: "1" },
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        const types = [...(stdout + stderr).matchAll(/Type '(\{[^']*\})' is not assignable/g)].map(it => it[1]);
        expect(types).toEqual(Array(count).fill(type));
        expect(exitCode).toBe(1);
      });
    }
  }
});
