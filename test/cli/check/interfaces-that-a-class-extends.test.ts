import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "preserve",
    types: [],
    noUnusedLocals: true,
  };
  using dir = tempDir("check-extended-interfaces", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

function expected(errors: string[]) {
  return { errors: [...errors].sort(), exitCode: errors.length ? 1 : 0 };
}

const others = {
  "b.ts":
    "export interface I { k: 1 }\nexport interface G<T> { k: T }\nexport namespace M { export interface J { k: 1 } }\nexport type T = { k: 1 };\nexport class C {}\n",
  "c.ts": "import './b';\ndeclare module './b' { interface P { k: 1 } }\n",
};

describe("with `noUnusedLocals`, an interface that a class extends is used", () => {
  test.each([
    ["import { I } from './b';\nexport class D extends I {}\n", ["a.ts:2:24 TS2689"]],
    ["import type { I } from './b';\nexport class D extends I {}\n", ["a.ts:2:24 TS2689"]],
    ["import { I } from './b';\nexport const e = class extends I {};\n", ["a.ts:2:32 TS2689"]],
    ["import { G } from './b';\nexport class D extends G<1> {}\n", ["a.ts:2:24 TS2689"]],
    ["import { M } from './b';\nexport class D extends M.J {}\n", ["a.ts:2:24 TS2689"]],
    ["interface L { k: 1 }\nexport class D extends L {}\n", ["a.ts:2:24 TS2689"]],
    ["import { I } from './b';\nexport class D extends (I) {}\n", ["a.ts:1:10 TS6133", "a.ts:2:25 TS2693"]],
    ["import { I, G } from './b';\nexport class D extends I {}\n", ["a.ts:1:13 TS6133", "a.ts:2:24 TS2689"]],
    ["import { T } from './b';\nexport class D extends T {}\n", ["a.ts:1:10 TS6133", "a.ts:2:24 TS2693"]],
    ["import { C } from './b';\nexport class D extends C {}\n", []],
    ["import { P } from './b';\nexport class D extends P {}\n", ["a.ts:2:24 TS2689"]],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": text, ...others })).toEqual(expected(errors));
  });
});
