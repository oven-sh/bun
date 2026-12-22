import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, allowJs: true, checkJs: true, types: [] };
  using dir = tempDir("check-type-for-name", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const errors = (stdout + stderr).split("\n").filter(line => /error TS|panic/.test(line));
  return { errors: errors.sort(), exitCode };
}

const unused = (type: string, name: string) =>
  `error TS2842: '${type}' is an unused renaming of '${name}'. Did you intend to use it as a type annotation?`;
const untyped = (type: string) => `error TS7031: Binding element '${type}' implicitly has an 'any' type.`;

const list = (callback: string) =>
  `export const list = [1].map((x: number, i: number, all: number[], callback?: ${callback}) => x);\n`;

describe.concurrent.each([1, 16])("--threads=%d", threads => {
  test.each([
    {
      where: "an arrow function",
      text: "export const save = (user: string, then: ({ id: number }) => void) => user.length;\n",
      use: 'save("a", () => {})',
      at: [49, "number", "id"] as const,
    },
    {
      where: "the argument of a call",
      text: "export const save = [1].map((x: number, i: number, all: number[], done?: ({ name: string }) => void) => x);\n",
      use: "save[0]",
      at: [83, "string", "name"] as const,
    },
  ])("a type where a name belongs, in $where", async ({ text, use, at: [column, type, name] }) => {
    const importer = `import { save } from "./save";\nexport const result = ${use};\n`;
    const importers = Array.from({ length: 8 }, (_, i) => [`importer${i}.ts`, importer]);
    expect(await check({ "save.ts": text, ...Object.fromEntries(importers) }, threads)).toEqual({
      errors: [`save.ts(1,${column}): ${unused(type, name)}`, `save.ts(1,${column}): ${untyped(type)}`],
      exitCode: 1,
    });
  });

  test("a renaming that isn't used is an error of the file it is in", async () => {
    const callback = "({ a: string }: { a: number }) => void";
    const importer = `import { list } from "./list";
import { f } from "./function";
export function first({ a: b, c: d }: { a: number; c: number }) {}
export const second = list[0];
f(() => {});
`;
    const files = {
      "list.ts": list(callback),
      "function.js": `/** @param {${callback}} callback */\nexport const f = function (callback) {};\n`,
      ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`importer${i}.ts`, importer])),
    };
    expect(await check(files, threads)).toEqual({
      errors: [`function.js(1,19): ${unused("string", "a")}`, `list.ts(1,84): ${unused("string", "a")}`],
      exitCode: 1,
    });
  });

  test.each([
    "({ a: b }: { a: number }) => typeof b",
    "({ a: b }: { a: number }, c: typeof b) => void",
    '({ ["a"]: b }: { a: number }) => typeof b',
  ])("%s has no error", async callback => {
    const files = {
      "list.ts": list(callback),
      "importer.ts": `import { list } from "./list";\nexport const first: number = list[0];\n`,
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });
});
