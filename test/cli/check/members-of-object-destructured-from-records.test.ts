// A name in a pattern that destructures a type with only a string index signature is first looked up in `Object`, like `record.toString`. It was looked up
// like `record["toString"]`, which has the type of the index signature.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  [
    "in a declaration",
    "const { toString, size } = record;\nexport const text: string = toString(), length: number = size;",
    [],
  ],
  ["under another name", "const { ['toString']: method } = record;\nexport const text: string = method();", []],
  ["in a parameter", "export const create = ({ constructor }: typeof record) => constructor('a');", []],
  [
    "in a callback",
    "declare function each(run: (row: typeof record) => void): void;\neach(({ valueOf }) => valueOf());",
    [],
  ],
  ["in a loop", "for (const { hasOwnProperty } of [record]) hasOwnProperty('a');", []],
  ["in an assignment", "let method: () => string;\n({ toString: method } = record);\nmethod();", []],
  ["assigned to a number", "let size: number;\n({ toString: size } = record);", ["3,14 TS2322"]],
  [
    "by a computed name",
    "const key = 'toString' as const;\nconst { [key]: method } = record;\nmethod();",
    ["4,1 TS2349"],
  ],
  ["as an element", "record['toString']();", ["2,1 TS2349"]],
] as [string, string, string[]][])("a member of Object from a record, %s", async (_, statements, expected) => {
  using dir = tempDir("check-destructured-record", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": `declare const record: Record<string, number>;\n${statements}\nexport {};\n`,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
});
