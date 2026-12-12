import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-circular-re-exports", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const augmentation = (file: string, text: string) => `import "./${file}";\ndeclare module "./${file}" { ${text} }\n`;
const added = "interface A { a: 1 }";

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["an interface", "interface A { a: 1 }"],
    ["a function", "function A(): 1;"],
    ["a namespace", "namespace A { const a: 1; }"],
  ])("a file that re-exports an import of itself, and %s in another file", async (_, text) => {
    const c = 'import { A as Q } from "./c";\nexport { Q as A };\n';
    expect(await check({ "c.ts": c, "e.ts": augmentation("c", text) }, threads)).toEqual({
      errors: ["c.ts:1:10 TS2303", "c.ts:2:10 TS2303"],
      exitCode: 1,
    });
  });

  test("a file that re-exports from itself", async () => {
    const c = 'export { A } from "./c";\n';
    expect(await check({ "c.ts": c, "e.ts": augmentation("c", added) }, threads)).toEqual({
      errors: ["c.ts:1:10 TS2303"],
      exitCode: 1,
    });
  });

  test("two files that re-export from each other", async () => {
    const files = {
      "c.ts": 'export { A } from "./d";\n',
      "d.ts": 'export { A } from "./c";\n',
      "e.ts": augmentation("c", added),
    };
    expect(await check(files, threads)).toEqual({ errors: ["c.ts:1:10 TS2303", "d.ts:1:10 TS2303"], exitCode: 1 });
  });

  test("two files that import from each other and export", async () => {
    const files = {
      "c.ts": 'import { A } from "./d";\nexport { A };\n',
      "d.ts": 'import { A } from "./c";\nexport { A };\n',
      "e.ts": augmentation("c", added),
    };
    expect(await check(files, threads)).toEqual({
      errors: ["c.ts:1:10 TS2303", "c.ts:2:10 TS2303", "d.ts:1:10 TS2303", "d.ts:2:10 TS2303"],
      exitCode: 1,
    });
  });

  test("a re-export through export * of a file that exports the name", async () => {
    const files = {
      "a.ts": "export class A { }\n",
      "b.ts": 'export * from "./a";\nexport * from "./b";\nexport { A } from "./b";\n',
      "e.ts": augmentation("b", added),
    };
    expect(await check(files, threads)).toEqual({ errors: ["b.ts:3:10 TS2303"], exitCode: 1 });
  });

  test("a re-export of a file that exports everything of the re-exporting file", async () => {
    const files = {
      "a.ts": 'export { A } from "./d";\n',
      "b.ts": augmentation("d", added),
      "d.ts": 'export * from "./a";\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:10 TS2303"], exitCode: 1 });
  });

  test("an import that is exported to a file that exports everything", async () => {
    const files = {
      "a.ts": 'import { A } from "./d";\nexport { A };\n',
      "b.ts": augmentation("d", added),
      "d.ts": 'export * from "./a";\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:10 TS2303", "a.ts:2:10 TS2303"], exitCode: 1 });
  });

  test("a value use of a type-only re-export of a file that exports everything", async () => {
    const files = {
      "a.ts": 'export type { A } from "./d";\n',
      "b.ts": augmentation("d", added),
      "d.ts": 'export * from "./a";\n',
      "u.ts": 'import { A } from "./a";\nexport const v = A;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:15 TS2303", "u.ts:2:18 TS1362"], exitCode: 1 });
  });

  test("a circular re-export that collides with a class", async () => {
    const files = {
      "a.ts": 'export { A } from "./d";\n',
      "b.ts": augmentation("d", added),
      "c.ts": "export class A { }\n",
      "d.ts": 'export * from "./c";\nexport * from "./a";\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:10 TS2303", "d.ts:2:1 TS2308"], exitCode: 1 });
  });

  test("a re-export through export * that isn't circular", async () => {
    const files = {
      "a.ts": 'export { A } from "./c";\n',
      "b.ts": augmentation("d", added),
      "c.ts": "export class A { }\n",
      "d.ts": 'export * from "./c";\nexport * from "./a";\n',
      "u.ts": 'import { A } from "./d";\nexport const x: 1 = new A().a;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });

  test("a re-export that isn't circular", async () => {
    const files = {
      "a.ts": "export class A { }\n",
      "b.ts": 'export { A } from "./a";\n',
      "e.ts": augmentation("b", added),
      "u.ts": 'import { A } from "./b";\nexport const x: 1 = new A().a;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });
});
