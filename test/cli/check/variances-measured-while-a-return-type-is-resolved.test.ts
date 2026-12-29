import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const compilerOptions = {
  strict: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  noEmit: true,
  skipLibCheck: true,
  lib: ["esnext"],
  types: [],
};

const ring = `export interface Ant<T, U> { pair: [Bee<T>, T]; put: (x: T) => void; }
export type IsCow<X> = X extends Cow<infer V> ? { got: V } : { no: 2 };
export interface Cow<T> { call: (x: IsCow<Cow<string>>) => IsAnt<Ant<Ant<number, T>, T>>; list: Ant<Ant<T, T>, T>[]; }
export type IsAnt<X> = X extends Ant<infer V, any> ? { got: V } : { no: 2 };
export interface Bee<T> { own: T; cow?: Cow<T>; }
`;
const importOfRing = `import type { Ant, Bee, Cow } from "./ring";\n`;
const list = `${importOfRing}export const list: Bee<unknown>[] = [null! as Bee<unknown>, null! as Bee<{ a: 1; b: 2 }>];\n`;
const narrow = `export const narrow: Bee<string> = null! as Bee<unknown>;\n`;
const others = `${importOfRing}export const number: Bee<number> = null! as Bee<string>;
export const wide: Bee<number | string> = null! as Bee<string>;
`;

test.each([
  ["no error", { "list.ts": list, "main.ts": `import "./list";\n` }, null],
  [
    "an error after the list",
    { "list.ts": list + narrow, "main.ts": `import "./list";\n` },
    ["list.ts(3,14): error TS2322"],
  ],
  [
    "an error before the list",
    { "list.ts": importOfRing + narrow + list.slice(importOfRing.length), "main.ts": `import "./list";\n` },
    ["list.ts(2,14): error TS2322"],
  ],
  [
    "an error in a later file",
    { "list.ts": list, "others.ts": others, "main.ts": `import "./list";\nimport "./others";\n` },
    ["others.ts(2,14): error TS2322"],
  ],
])(
  "variances that were measured while a return type was being resolved stay: %s",
  async (_, files, errors) => {
    using dir = tempDir("bun-check-variances-return-types", {
      "tsconfig.json": JSON.stringify({ compilerOptions, files: ["main.ts"] }),
      "ring.ts": ring,
      ...files,
    });
    const check = async (threads: number) => {
      await using proc = spawn({
        cmd: [bunExe(), "check", "--threads", String(threads)],
        cwd: String(dir),
        env: {
          ...bunEnv,
          AGENT: "0",
          GITHUB_ACTIONS: undefined,
          NO_COLOR: "1",
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { threads, errors: (stdout + stderr).match(/^\w+\.ts\(\d+,\d+\): error TS\d+/gm), exitCode };
    };
    for (const threads of [1, 2, 8, 32]) {
      for (const result of await Promise.all([check(threads), check(threads), check(threads)])) {
        expect(result).toEqual({ threads, errors, exitCode: errors ? 1 : 0 });
      }
    }
  },
  longLimit,
);
