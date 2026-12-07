import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-symbol-keys", {
    "key.ts": "export const key = Symbol();\n",
    "a.ts": `import { key } from './key';\n${text}`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  return await Promise.all(
    [1, 2, 4, 8, 64].map(async threads => {
      const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
      const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
      const errors = Array.from(
        (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
        m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
      );
      return { threads, errors: errors.sort(), exitCode };
    }),
  );
}

function expected(errors: string[]) {
  return [1, 2, 4, 8, 64].map(threads => ({ threads, errors, exitCode: 1 }));
}

describe("a symbol key of an interface declared with and without export", () => {
  test.concurrent.each<[string, string, string[]]>([
    [
      "local first",
      "interface A { [key]: 1 }\nexport interface A { [key]: 2 }\n",
      ["a.ts:2:11 TS2395", "a.ts:3:18 TS2395", "a.ts:3:22 TS2717"],
    ],
    [
      "local first, then two exported",
      "interface A { [key]: 1 }\nexport interface A { [key]: 2 }\nexport interface A { [key]: string }\n",
      ["a.ts:2:11 TS2395", "a.ts:3:18 TS2395", "a.ts:3:22 TS2717", "a.ts:4:18 TS2395", "a.ts:4:22 TS2717"],
    ],
    [
      "local, exported, local",
      "interface A { [key]: 1 }\nexport interface A { [key]: 2 }\ninterface A { [key]: string }\n",
      ["a.ts:2:11 TS2395", "a.ts:3:18 TS2395", "a.ts:3:22 TS2717", "a.ts:4:11 TS2395", "a.ts:4:15 TS2717"],
    ],
    [
      "a local class first",
      "declare class A { [key]: 1 }\nexport interface A { [key]: 2 }\n",
      ["a.ts:2:15 TS2395", "a.ts:3:18 TS2395", "a.ts:3:22 TS2717"],
    ],
    [
      "an exported class second",
      "interface A { [key]: 1 }\nexport declare class A { [key]: 2 }\n",
      ["a.ts:2:11 TS2395", "a.ts:3:22 TS2395", "a.ts:3:26 TS2717"],
    ],
    [
      "exported first",
      "export interface A { [key]: 1 }\ninterface A { [key]: 2 }\n",
      ["a.ts:2:18 TS2395", "a.ts:3:11 TS2395"],
    ],
    [
      "exported first, then two local",
      "export interface A { [key]: 1 }\ninterface A { [key]: 2 }\ninterface A { [key]: string }\n",
      ["a.ts:2:18 TS2395", "a.ts:3:11 TS2395", "a.ts:4:11 TS2395", "a.ts:4:15 TS2717"],
    ],
    [
      "an exported class first",
      "export declare class A { [key]: 1 }\ninterface A { [key]: 2 }\n",
      ["a.ts:2:22 TS2395", "a.ts:3:11 TS2395"],
    ],
    [
      "in a namespace",
      "namespace N {\n  interface A { [key]: 1 }\n  export interface A { [key]: 2 }\n}\nexport { N };\n",
      ["a.ts:3:13 TS2395", "a.ts:4:20 TS2395", "a.ts:4:24 TS2717"],
    ],
    [
      "named earlier, local first",
      "export function f(a: A) { return a[key]; }\ninterface A { [key]: 1 }\nexport interface A { [key]: 2 }\n",
      ["a.ts:3:11 TS2395", "a.ts:4:18 TS2395", "a.ts:4:22 TS2717"],
    ],
    [
      "the type of an earlier variable",
      "export let x: A;\nexport interface A { [key]: 1 }\ninterface A { [key]: 2 }\n",
      ["a.ts:3:18 TS2395", "a.ts:4:11 TS2395"],
    ],
    [
      "an earlier type parameter with that name",
      "export function f<A>(a: A) { return a; }\nexport interface A { [key]: 1 }\ninterface A { [key]: 2 }\n",
      ["a.ts:3:18 TS2395", "a.ts:4:11 TS2395"],
    ],
    [
      "an earlier interface with that name in a namespace",
      "namespace N {\n  interface A { a: 1 }\n  export let x: A;\n}\nexport interface A { [key]: 1 }\ninterface A { [key]: 2 }\n",
      ["a.ts:6:18 TS2395", "a.ts:7:11 TS2395"],
    ],
  ])("%s", async (_, text, errors) => {
    expect(await check(text)).toEqual(expected(errors));
  });
});

describe("other keys", () => {
  test.concurrent.each<[string, string, string[]]>([
    ["only local", "interface A { [key]: 1 }\ninterface A { [key]: 2 }\nexport {};\n", ["a.ts:3:15 TS2717"]],
    ["only exported", "export interface A { [key]: 1 }\nexport interface A { [key]: 2 }\n", ["a.ts:3:22 TS2717"]],
    [
      "the same type, local first",
      "interface A { [key]: 1 }\nexport interface A { [key]: 1 }\n",
      ["a.ts:2:11 TS2395", "a.ts:3:18 TS2395"],
    ],
    [
      "the same type, exported first",
      "export interface A { [key]: 1 }\ninterface A { [key]: 1 }\n",
      ["a.ts:2:18 TS2395", "a.ts:3:11 TS2395"],
    ],
    [
      "named before the first declaration",
      "export function f(a: A) { return a[key]; }\nexport interface A { [key]: 1 }\ninterface A { [key]: 2 }\n",
      ["a.ts:3:18 TS2395", "a.ts:4:11 TS2395", "a.ts:4:15 TS2717"],
    ],
    [
      "exported by an earlier block of the namespace",
      "namespace N {\n  export interface A { [key]: 1 }\n}\nnamespace N {\n  interface A { [key]: 2 }\n  export interface A { [key]: string }\n}\nexport { N };\n",
      ["a.ts:6:13 TS2395", "a.ts:7:20 TS2395", "a.ts:7:24 TS2717"],
    ],
    [
      "named by an earlier block of the namespace",
      "namespace N {\n  export function f(a: A) { return a[key]; }\n}\nnamespace N {\n  interface A { get [key](): string }\n  export interface A { [key]: boolean }\n}\nexport { N };\n",
      ["a.ts:6:13 TS2395", "a.ts:7:20 TS2395"],
    ],
    [
      "with setters",
      "interface A { set [key](value: number) }\nexport interface A { [key]: number }\nexport interface A { set [key](value: 2) }\n",
      [
        "a.ts:2:11 TS2395",
        "a.ts:2:19 TS2300",
        "a.ts:3:18 TS2395",
        "a.ts:3:22 TS2300",
        "a.ts:4:18 TS2395",
        "a.ts:4:26 TS2300",
      ],
    ],
    [
      "names that aren't computed",
      "interface A { a: 1 }\nexport interface A { a: 2 }\n",
      ["a.ts:2:11 TS2395", "a.ts:3:18 TS2395"],
    ],
  ])("%s", async (_, text, errors) => {
    expect(await check(text)).toEqual(expected(errors));
  });
});
