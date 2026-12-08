import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-added-optional-properties", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const mixin = `type Constructor = new (...a: any[]) => B;
function mix<X extends Constructor>(Base: X) { class M extends Base {} return M; }
class D extends mix(B) {}
declare const d: D;
export const b: B = d;
export const x: number = d.x;
`;

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["x: number = 1;", "x?: number", ["a.ts:1:18 TS2687", "b.ts:2:38 TS2687", "b.ts:2:38 TS2717"]],
    ["get x(): number { return 1; }", "x?: number", ["b.ts:2:38 TS2687", "b.ts:2:38 TS2717"]],
    ["constructor(public x: number) {}", "x?: number", ["a.ts:1:37 TS2687", "b.ts:2:38 TS2687", "b.ts:2:38 TS2717"]],
    ["x?: number;", "x: number", ["a.ts:1:18 TS2687", "a.ts:7:14 TS2322", "b.ts:2:38 TS2687", "b.ts:2:38 TS2717"]],
  ])("a mixin of a class with `%s` and `%s`", async (member, added, errors) => {
    const b = `export {};\ndeclare module "./a" { interface B { ${added} } }\n`;
    expect(await check({ "a.ts": `export class B { ${member} }\n${mixin}`, "b.ts": b }, threads)).toEqual({
      errors,
      exitCode: 1,
    });
  });

  test("a union of two classes", async () => {
    const a =
      "export class B { x: number = 1; }\nexport class E { x: number = 1; }\nexport const f = (v: B | E): number => v.x;\n";
    const b = `export {};\ndeclare module "./a" { interface B { x?: number } }\n`;
    expect(await check({ "a.ts": a, "b.ts": b }, threads)).toEqual({
      errors: ["a.ts:1:18 TS2687", "b.ts:2:38 TS2687", "b.ts:2:38 TS2717"],
      exitCode: 1,
    });
  });
});
