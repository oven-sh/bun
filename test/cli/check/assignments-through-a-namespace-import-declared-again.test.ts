import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, options: Record<string, unknown> = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-declared-again", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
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

describe("an assignment through a namespace import whose name the file declares too", () => {
  test.each([
    [
      "export declare const q: { x: number };\nq.x = true;\nq.x++;\n",
      ["a.ts:1:13 TS2395", "a.ts:1:13 TS2440", "a.ts:2:22 TS2395", "a.ts:3:3 TS2540", "a.ts:4:3 TS2540"],
    ],
    ["export function q() { return 1; }\nq.x = 1;\n", ["a.ts:1:13 TS2440", "a.ts:3:3 TS2540"]],
    [
      "export namespace q { export let x = 1; }\nq.x = 2;\n",
      ["a.ts:1:13 TS2395", "a.ts:1:13 TS2440", "a.ts:2:18 TS2395", "a.ts:3:3 TS2540"],
    ],
    [
      "export declare const q: { x: number };\nexport const r: number = q.x;\n{\n  const q = { x: 1 };\n  q.x = 2;\n}\n",
      ["a.ts:1:13 TS2395", "a.ts:1:13 TS2440", "a.ts:2:22 TS2395"],
    ],
    ["declare const q: { x: number };\nq.x = true;\n", ["a.ts:1:13 TS2440", "a.ts:3:3 TS2540"]],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": "import * as q from './b';\n" + text, "b.ts": "export const x = 1;\n" })).toEqual(
      expected(errors),
    );
  });
});

test("a named import whose name the file declares too", async () => {
  const files = {
    "a.ts": "import { q } from './b';\nexport declare const q: { x: number };\nq.x = 2;\n",
    "b.ts": "export const q = { x: 1 };\n",
  };
  expect(await check(files)).toEqual(expected(["a.ts:1:10 TS2395", "a.ts:1:10 TS2440", "a.ts:2:22 TS2395"]));
});
