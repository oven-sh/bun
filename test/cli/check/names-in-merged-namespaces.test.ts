import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number, options: object = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-merged-namespaces", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const augmentation = (text: string) => `import "./a";\ndeclare module "./a" { ${text} }\n`;
const noErrors = { errors: [], exitCode: 0 };

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["a const", "export const q = 1;"],
    ["a const that isn't exported", "const q = 1;"],
    ["a let without an initializer", "let q: number;"],
    ["a function", "function q() {}"],
    ["a class", "class q {}"],
    ["an enum", "enum q { a }"],
  ])("a namespace reads the name an augmentation adds before %s of the file", async (_, declaration) => {
    const a = `${declaration}\nexport namespace N { export const r: string = q; export let s = { q }.q; s = "s"; }\n`;
    expect(await check({ "a.ts": a, "b.ts": augmentation("namespace N { let q: string; }") }, threads)).toEqual(
      noErrors,
    );
  });

  test("the value has the type the augmentation declares", async () => {
    const a = "export const q = 1;\nexport namespace N { export const r: number = q; q = 's'; }\n";
    expect(await check({ "a.ts": a, "b.ts": augmentation("namespace N { let q: string; }") }, threads)).toEqual({
      errors: ["a.ts:2:35 TS2322"],
      exitCode: 1,
    });
  });

  test("in a nested namespace, and in a namespace in a merged one", async () => {
    const a = `export const q = 1;
export namespace M.N { export const r: string = q; }
export namespace M { export namespace O { export const r: string = q; } }
`;
    expect(await check({ "a.ts": a, "b.ts": augmentation("namespace M { let q: string; }") }, threads)).toEqual(
      noErrors,
    );
  });

  test("merged with a class, an enum and a function", async () => {
    const a = `export const q = 1;
export class C { p: number = q; }
export namespace C { export const r: string = q; }
export enum E { b }
export namespace E { export const r: string = q; }
export function f(): number { return q; }
export namespace f { export const r: string = q; }
`;
    const b = augmentation(
      "namespace C { let q: string; } namespace E { let q: string; } namespace f { let q: string; }",
    );
    expect(await check({ "a.ts": a, "b.ts": b }, threads)).toEqual(noErrors);
  });

  test("an enum reads the member an augmentation adds", async () => {
    const a = "export const q = 1;\nexport enum E { b = q }\nexport const z: 5 = E.b;\n";
    expect(await check({ "a.ts": a, "b.ts": augmentation("enum E { q = 5 }") }, threads)).toEqual({
      errors: [],
      exitCode: 0,
    });
  });

  test("a namespace of two scripts", async () => {
    const a = "const q = 1;\nnamespace N { export const r: string = q; }\n";
    expect(await check({ "a.ts": a, "b.ts": "namespace N { export let q: string; }\n" }, threads)).toEqual(noErrors);
    expect(await check({ "a.ts": a, "b.ts": "namespace N { let q: string; }\n" }, threads)).toEqual({
      errors: ["a.ts:2:28 TS2322"],
      exitCode: 1,
    });
  });

  test("an augmentation of the file that it's in", async () => {
    const a = `export const q = 1;
export namespace N { export const r: string = q; }
import "./a";
declare module "./a" { namespace N { let q: string; } }
`;
    expect(await check({ "a.ts": a }, threads)).toEqual(noErrors);
  });

  test("a later declaration of the file is neither used before it nor used", async () => {
    const a = "export namespace N { export const r: string = q; }\nconst q = 1;\n";
    const files = { "a.ts": a, "b.ts": augmentation("namespace N { let q: string; }") };
    expect(await check(files, threads)).toEqual(noErrors);
    expect(await check(files, threads, { noUnusedLocals: true })).toEqual({
      errors: ["a.ts:2:7 TS6133"],
      exitCode: 1,
    });
  });
});
