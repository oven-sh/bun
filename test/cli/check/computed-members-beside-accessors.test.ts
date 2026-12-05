import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number, options = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-computed-members", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["abstract [key]: {};", "get [key](): {}", "", []],
    ["abstract [key]: {};", "set [key](v: {})", "", ["c.ts:3:14 TS2515"]],
    ["abstract [key]: {};", "get [key](): {}", "[key] = {};", ["c.ts:3:28 TS2610"]],
    ["abstract [Symbol.iterator]: {};", "get [Symbol.iterator](): {}", "[Symbol.iterator] = {};", ["c.ts:3:28 TS2610"]],
    ["private [key]: any;", "get [key](): any", "[key]() {}", ["c.ts:3:28 TS2426"]],
  ])("a class with `%s`, `%s` in another file, and a derived class with `%s`", async (member, added, own, errors) => {
    const files = {
      "a.ts": `export const key = "key";\nexport abstract class B { ${member} }\n`,
      "b.ts": `import { key } from "./a";\ndeclare module "./a" { interface B { ${added} } }\n`,
      "c.ts": `import { B, key } from "./a";\nexport const k = key;\nexport class D extends B { ${own} }\n`,
    };
    expect(await check(files, threads)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  });

  test.each([
    ["get [key]() { return 1; } private set [key](v) {}", "", ["a.ts:2:56 TS6133"]],
    ["private set [key](v: any) {}", "get [key](): any", ["a.ts:2:30 TS6133"]],
    ["private set x(v: any) {}", "get x(): any", ["a.ts:2:30 TS6133"]],
    ["get x() { return 1; } private set x(v) {}", "", []],
  ])("a private setter that isn't used: `%s` and `%s` in another file", async (members, added, errors) => {
    const files = {
      "a.ts": `export const key = "key";\nexport class B { ${members} }\n`,
      "b.ts": `import { key } from "./a";\nexport const k = key;\ndeclare module "./a" { interface B { ${added} } }\n`,
    };
    expect(await check(files, threads, { noUnusedLocals: true })).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  });
});
