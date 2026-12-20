// After type argument inference, the contextual type of `x => x` is an intersection of its own type and another function type. Combining their signatures
// led back to the `this` parameter or the type parameters of `x => x`, without end.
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
const circularConstraint = "error TS2313: Type parameter 'F' has a circular constraint.";

test.concurrent.each([
  [
    "in one file",
    {
      "m.ts": `export function a<F extends Extract<T, any>>() { return b(x => x); }
export function b<F extends T>(f: F & ((x: any) => void)) { }
export type T = typeof a extends () => infer R ? R : any;
`,
    },
    [
      "m.ts(1,17): error TS7023: 'a' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      `m.ts(1,29): ${circularConstraint}`,
      `m.ts(2,29): ${circularConstraint}`,
      "m.ts(3,13): error TS2456: Type alias 'T' circularly references itself.",
    ],
  ],
  [
    "in two files",
    {
      "m.ts": `import { T } from "./n";
export function a<F extends Extract<T | string, {}>>() { return () => b(x => x); }
export function b<F extends T extends typeof a ? void : {}>(f: F & ((x: any) => void)) { return f; }
`,
      "n.ts": `import { a } from "./m";
export type T = typeof a extends (...a: infer P) => infer R ? R : any;
`,
    },
    [
      `m.ts(2,29): ${circularConstraint}`,
      "m.ts(2,65): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      `m.ts(3,29): ${circularConstraint}`,
    ],
  ],
] as const)("%s", async (_, files, expected) => {
  using dir = tempDir("check-own-contextual-type", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["m.ts"] }),
    ...files,
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const errors = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    const ranOutOfStack = stderr.includes("ran out of stack");
    expect({ errors, ranOutOfStack }).toEqual({ errors: [...expected], ranOutOfStack: false });
  }
});
