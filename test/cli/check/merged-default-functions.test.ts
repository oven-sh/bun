import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-merged-default", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const overloads = "export default function f(): 2;\nexport default function f(a?: any): any { return 1; }\n";
const augmentation = (text: string) => `import "./c";\ndeclare module "./c" { ${text} }\n`;

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["a function", "function f(): 5;"],
    ["an interface", "interface f { z: 1 }"],
    ["a namespace", "namespace f { const m: 2; }"],
  ])("a default export merged with a namespace, and %s in another file", async (_, added) => {
    const c = `${overloads}namespace f { export const n = 1; }\nexport { f };\n`;
    expect(await check({ "c.ts": c, "a.ts": augmentation(added) }, threads)).toEqual({ errors: [], exitCode: 0 });
  });

  test("a default export merged with an exported namespace", async () => {
    const c = `${overloads}export namespace f { export const n = 1; }\n`;
    expect(await check({ "c.ts": c, "a.ts": augmentation("function f(): 5;") }, threads)).toEqual({
      errors: ["c.ts:1:25 TS2652", "c.ts:2:25 TS2652", "c.ts:3:18 TS2652"],
      exitCode: 1,
    });
  });

  test("a default export merged with a namespace that no other file adds to", async () => {
    const c = `${overloads}namespace f { export const n = 1; }\nexport { f };\n`;
    expect(await check({ "c.ts": c }, threads)).toEqual({
      errors: ["c.ts:1:25 TS2652", "c.ts:2:25 TS2652", "c.ts:3:11 TS2652"],
      exitCode: 1,
    });
  });

  test("an overload and a default export that implements it", async () => {
    const c = "export function f(): 1;\nexport default function f(a: 2): any {}\n";
    expect(await check({ "c.ts": c }, threads)).toEqual({ errors: ["c.ts:1:17 TS2394"], exitCode: 1 });
  });

  test("a default export without a body, a nameless one and an enum", async () => {
    const c = "export default function f(): 1\nexport default function (): 2\nexport enum f { }\n";
    expect(await check({ "c.ts": c }, threads)).toEqual({
      errors: ["c.ts:1:25 TS2391", "c.ts:1:25 TS2652", "c.ts:2:1 TS2391", "c.ts:3:13 TS2652"],
      exitCode: 1,
    });
  });

  test("the error is at the name of an export specifier", async () => {
    const c = "export default function f(): 1;\nexport { f as default };\n";
    expect(await check({ "c.ts": c, "a.ts": augmentation("export default function (): 5;") }, threads)).toEqual({
      errors: ["c.ts:1:25 TS2391", "c.ts:2:10 TS2484", "c.ts:2:15 TS2383"],
      exitCode: 1,
    });
  });

  test("a function beside a default interface, and a function in another file", async () => {
    const c = "export default interface f { i: 1 }\nfunction f(): 1 { return 1; }\nexport { f };\n";
    const { errors } = await check({ "c.ts": c, "a.ts": augmentation("function f(): 5;") }, threads);
    expect(errors).toEqual(["a.ts:2:33 TS2394", "c.ts:1:26 TS2383"]);
  });
});
