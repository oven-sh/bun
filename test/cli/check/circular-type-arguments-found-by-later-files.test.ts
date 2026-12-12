// The errors of a file are the ones found by the time its check ends. `T` below refers to itself, but only the code that uses the type arguments of `T` finds
// the cycle. If that code is in a file that's checked later, there's no error. The errors below are TypeScript's.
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

const inTuple = (line: number) =>
  `a.ts(${line},17): error TS4110: Tuple type arguments circularly reference themselves.`;
const inArray = (line: number, name: string) =>
  `a.ts(${line},17): error TS4109: Type arguments for '${name}' circularly reference themselves.`;

const importsType = 'import type { T } from "./a";\n';

async function expectErrors(files: Record<string, string>, errors: string[]) {
  using dir = tempDir("check-circular-type-arguments", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
}

test.concurrent.each<[string, string, string[]]>([
  ["export type T = [keyof T];", importsType + "export type U = T['length'];", []],
  ["export type T = [T extends [] ? 1 : 2];", importsType + "export type U = T['length'];", []],
  ["export type T = (keyof T)[];", importsType + "export type U = T['length'];", []],
  ["export type T = ReadonlyArray<keyof T>;", importsType + "export type U = T['length'];", []],
  ["export type T = [keyof T];", importsType + "export function f(x: T) { return x.length; }", []],
  [
    "export type T = [keyof T];\nexport type V = T['length'];",
    importsType + "export type U = T['length'];",
    [inTuple(1)],
  ],
  ['import "./b";\nexport type T = [keyof T];', importsType + "export type U = T['length'];", [inTuple(2)]],
  ['import "./b";\nexport type T = (keyof T)[];', importsType + "export type U = T['length'];", [inArray(2, "Array")]],
  [
    'import "./b";\nexport type T = ReadonlyArray<keyof T>;',
    importsType + "export type U = T['length'];",
    [inArray(2, "ReadonlyArray")],
  ],
])("%s and %s", (a, b, errors) => expectErrors({ "a.ts": a + "\n", "b.ts": b + "\n" }, errors));

// `c.ts` is checked first, and then the type arguments of `A` are resolved, so `b.ts` finds no cycle.
test.concurrent("type arguments that an earlier file resolves", () =>
  expectErrors(
    {
      "a.ts": `import { B } from "./b";
import { C } from "./c";
export type A = [a: Partial<C>];
`,
      "b.ts": `import { A } from "./a";
import { C } from "./c";
export type B = Parameters<(...a: [A & { z: 1 }] | [1]) => 1>;
`,
      "c.ts": `import { A } from "./a";
import { B } from "./b";
export type C = [...[{ a: readonly [...([C] | [1]), ...readonly [C]] }, 1]] | (A & { z: 1 });
`,
    },
    [],
  ),
);
