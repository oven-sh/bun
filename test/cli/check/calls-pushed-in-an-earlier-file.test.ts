import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

const declarations = `export interface Item { names(): string[] }
export declare function find<T = Item>(name: string): T | null;
export declare const flag: boolean;
`;

const padding = Array.from(
  { length: 400 },
  (_, i) => `export function pad${i}(a: number): number { return a * ${i} + 1; }\n`,
).join("");

const use = `const n: number = x[0].names();
  x[0].names().map(n => n);
  return x;`;

const programs: Record<string, { list: string; errors: string[] }> = {
  "push": {
    list: `export function list() {
  const x = [];
  x.push(find("a")!);
  ${use}
}
`,
    errors: ["list.ts(5,9): error TS2322", "main.ts(2,14): error TS2322"],
  },
  "an assigned element": {
    list: `export function list() {
  const x = [];
  x[0] = find("a")!;
  ${use}
}
`,
    errors: ["list.ts(5,9): error TS2322", "main.ts(2,14): error TS2322"],
  },
  "two branches": {
    list: `export function list() {
  const x = [];
  if (flag) x.push(find("a")!);
  else x.unshift(find("b")!);
  ${use}
}
`,
    errors: ["list.ts(6,9): error TS2322", "main.ts(2,14): error TS2322"],
  },
  "a file that asks before it pushes": {
    list: `export const early = list();
export function list() {
  const x = [];
  x.push(find("a")!);
  ${use}
}
`,
    errors: ["list.ts(7,20): error TS7006"],
  },
};

async function check(cwd: string, threads: number) {
  await using proc = spawn({
    cmd: [bunExe(), "check", "--threads", String(threads)],
    cwd,
    env: {
      ...bunEnv,
      AGENT: "0",
      CLAUDECODE: undefined,
      REPL_ID: undefined,
      GITHUB_ACTIONS: undefined,
      NO_COLOR: "1",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const errors = stdout.match(/^[\w.]+\(\d+,\d+\): error TS\d+/gm) ?? [];
  return { threads, errors: errors.sort(), stderr, exitCode };
}

test.each(Object.keys(programs))("a call in an array mutation that an importer gets to first: %s", async name => {
  const { list, errors } = programs[name];
  using dir = tempDir("bun-check-pushed-call", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["main.ts"] }),
    "declarations.ts": declarations,
    "list.ts": `import { find, flag } from "./declarations";\n${list}export { flag };\n`,
    "main.ts": `import { list } from "./list";\nexport const s: string = list()[0].names();\n${padding}`,
  });
  const found = expect.stringContaining(`Found ${errors.length} error`);
  for (const threads of [1, 2, 8]) {
    for (let turn = 0; turn < 4; turn++) {
      for (const result of await Promise.all(Array.from({ length: 5 }, () => check(String(dir), threads)))) {
        expect(result).toEqual({ threads, errors, stderr: found, exitCode: 1 });
      }
    }
  }
});
