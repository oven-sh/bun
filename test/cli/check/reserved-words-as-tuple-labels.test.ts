// A tuple element starts where a type can start, so most reserved words can't be a label without `...` before them. The errors below are TypeScript's.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

/** The errors of `export type T = [word: 1];`: the column and the code of each. */
const errorsOfLabel: Record<string, string> = {
  break: "18 TS1110, 23 TS1003, 26 TS1005",
  case: "18 TS1110, 22 TS1110",
  catch: "18 TS1110, 23 TS1005, 26 TS1005",
  class: "18 TS1110, 23 TS1005, 26 TS1005",
  const: "18 TS1110, 23 TS1134, 25 TS1134, 26 TS1005",
  continue: "18 TS1110, 26 TS1003, 29 TS1005",
  debugger: "18 TS1110, 26 TS1005, 29 TS1005",
  default: "18 TS1110, 25 TS1110",
  delete: "18 TS1110, 24 TS1109, 27 TS1005",
  do: "18 TS1110, 20 TS1109, 23 TS1005",
  else: "18 TS1110, 22 TS1110",
  enum: "18 TS1110, 22 TS1003, 25 TS1005",
  export: "18 TS1110, 24 TS1110",
  extends: "18 TS1110, 25 TS1110",
  finally: "18 TS1110, 25 TS1005, 28 TS1005",
  for: "18 TS1110, 21 TS1005, 24 TS1005",
  if: "18 TS1110, 20 TS1005, 23 TS1005",
  in: "18 TS1110, 20 TS1109, 23 TS1005",
  instanceof: "18 TS1110, 28 TS1109, 31 TS1005",
  return: "18 TS1110, 24 TS1109, 27 TS1005",
  super: "18 TS1110, 23 TS1034, 26 TS1005",
  switch: "18 TS1110, 24 TS1005, 26 TS1130, 27 TS1005",
  throw: "18 TS1110, 23 TS1109, 26 TS1005",
  try: "18 TS1110, 21 TS1005, 24 TS1005",
  var: "18 TS1110, 21 TS1134, 23 TS1134, 24 TS1005",
  while: "18 TS1110, 23 TS1005, 26 TS1005",
  with: "18 TS1110, 22 TS1005, 25 TS1005",
};

const errorsOfIn: Record<string, string> = {
  "[in?: 1]": "18 TS1110, 20 TS1109, 21 TS1109, 24 TS1005",
  "[a: 1, in: 1]": "24 TS1110, 26 TS1109, 29 TS1005",
  "[in: 1, 2]": "18 TS1110, 20 TS1109, 26 TS1005",
};

const allowed = [
  ...Object.keys(errorsOfLabel).map(word => `[...${word}: 1[]]`),
  ...Object.keys(errorsOfLabel).map(word => `[a: 1, ...${word}: 1[]]`),
  "[function: 1, import: 2, new: 3, null: 4, this: 5]",
  "[true?: 1, false?: 2, typeof?: 3, void?: 4]",
  "[let: 1, static: 2, yield: 3, await: 4, async: 5, of: 6, type: 7, interface: 8]",
];

async function check(types: Record<string, string>, threads: number) {
  const files = Object.fromEntries(
    Object.entries(types).map(([name, type]) => [name + ".ts", `export type T = ${type};\n`]),
  );
  using dir = tempDir("check-tuple-labels", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors: Record<string, string[]> = {};
  for (const [, name, column, code] of (stdout + stderr).matchAll(/^(\w+)\.ts\(1,(\d+)\): error (TS\d+)/gm)) {
    (errors[name] ??= []).push(`${column} ${code}`);
  }
  const byColumn = (a: string, b: string) => parseInt(a) - parseInt(b);
  const lines = Object.entries(errors).map(([name, found]) => [name, found.sort(byColumn).join(", ")]);
  return { errors: Object.fromEntries(lines), exitCode };
}

test.concurrent.each([1, 8])("with %d threads", async threads => {
  const labels = Object.keys(errorsOfLabel).map(word => [word, `[${word}: 1]`]);
  expect(await check(Object.fromEntries(labels), threads)).toEqual({ errors: errorsOfLabel, exitCode: 1 });

  const ofIn = Object.entries(errorsOfIn).map(([type, errors], i) => ({ name: "t" + i, type, errors }));
  expect(await check(Object.fromEntries(ofIn.map(it => [it.name, it.type])), threads)).toEqual({
    errors: Object.fromEntries(ofIn.map(it => [it.name, it.errors])),
    exitCode: 1,
  });

  const named = allowed.map((type, i) => ["t" + i, type]);
  expect(await check(Object.fromEntries(named), threads)).toEqual({ errors: {}, exitCode: 0 });
});
