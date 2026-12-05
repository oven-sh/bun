import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-accessor-pairs", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const get = "get x(): number;";
const set = "set x(v: number);";

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    [`export abstract class C { abstract ${get} }\n`, set, ["a.ts:1:40 TS2676", "b.ts:2:42 TS2676"]],
    [`export abstract class C { abstract ${set} }\n`, get, ["a.ts:1:40 TS2676", "b.ts:2:42 TS2676"]],
    ["export class C { private get x() { return 1; } }\n", set, ["a.ts:1:30 TS2808", "b.ts:2:42 TS2808"]],
    ["export class C { protected get x() { return 1; } }\n", set, ["a.ts:1:32 TS2808", "b.ts:2:42 TS2808"]],
    ["export class C { get x() { return 1; } }\n", set, []],
    ["export class C { private set x(v: number) {} }\n", get, []],
    [`export interface C { ${get} }\n`, set, []],
  ])("%j and %j in another file", async (text, added, errors) => {
    const files = { "a.ts": text, "b.ts": `export {};\ndeclare module "./a" { interface C { ${added} } }\n` };
    expect(await check(files, threads)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  });

  test("a script's class and an interface of another script", async () => {
    const files = { "a.ts": `declare abstract class C { abstract ${get} }\n`, "b.ts": `interface C { ${set} }\n` };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:41 TS2676", "b.ts:1:19 TS2676"], exitCode: 1 });
  });
});
