import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-default-export-names", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("a function with a namespace, and an overload in another file", async () => {
    const files = {
      "c.ts":
        "export default function f(): 2;\nexport default function f(a?: any): any { return 1; }\nnamespace f { export const n = 1; }\nexport { f };\nf();\nexport const q: number = f.n;\n",
      "a.ts": 'import "./c";\ndeclare module "./c" { function f(): 5; }\n',
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });

  test("an error at a member of its namespace", async () => {
    const files = {
      "c.ts":
        "export default function f(): 2;\nexport default function f(a?: any): any { return 1; }\nnamespace f { export const n = 1; }\nexport { f };\nf();\nexport const q: string = f.n;\n",
      "a.ts": 'import "./c";\ndeclare module "./c" { function f(): 5; }\n',
    };
    const errors = ["c.ts:6:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("an interface in another file", async () => {
    const files = {
      "c.ts":
        "export default function f(a?: any): 1 { return 1; }\nnamespace f { export const n = 1; }\nexport { f };\nf();\nexport const q: string = f.n;\n",
      "a.ts": 'import "./c";\ndeclare module "./c" { interface f { z: 1 } }\n',
    };
    const errors = ["c.ts:4:1 TS2349", "c.ts:5:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a type query of a member", async () => {
    const files = {
      "c.ts":
        "export default function f(a?: any): 1 { return 1; }\nnamespace f { export const n = 1; }\nexport { f };\nexport const r: typeof f.n = '';\n",
      "a.ts": 'import "./c";\ndeclare module "./c" { interface f { z: 1 } }\n',
    };
    const errors = ["c.ts:4:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a namespace without values, imported in another file", async () => {
    const files = {
      "c.ts":
        "export default function f(): 2;\nexport default function f(a?: any): any { return 1; }\nnamespace f { }\nexport { f };\n",
      "a.ts":
        'import "./c";\ndeclare module "./c" { interface f { z: 1 } }\nimport { f as g } from "./c";\nexport const x: 2 = g();\n',
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });

  test("a type of its namespace, imported in another file", async () => {
    const files = {
      "c.ts":
        "export default function f(a?: any): 1 { return 1; }\nnamespace f { export const n = 1; export type T = string; }\nexport { f };\n",
      "a.ts": 'import "./c";\ndeclare module "./c" { namespace f { const m: 1; } }\n',
      "b.ts": 'import { f } from "./c";\ndeclare const t: f.T;\nexport const b: boolean = t;\n',
    };
    const errors = ["b.ts:3:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
