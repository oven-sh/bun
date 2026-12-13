// A chain of calls that takes most of the stack is left, and its innermost call is checked from below first. The calls in
// between still compared their arguments, and kept none of the results. With types that refer to each other that took forever.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// A debug build takes too long for a chain that fills the stack.
const size = isDebug || isASAN ? 300 : 3000;
const names = Array.from({ length: 12 }, (_, i) => `Shape${i}`);
const properties = names.map(name => `${name}: ${name}<T>;`).join(" ");
const calls = Array.from(
  { length: size },
  (_, i) => `function f${i}(x: number) { return pick(f${i + 1}(x), shape); }\n`,
);

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  ["interfaces", (name: string) => `interface ${name}<T> { value: T; ${properties} }\n`],
  ["object types", (name: string) => `type ${name}<T> = { value: T; ${properties} };\n`],
])("arguments of %s that refer to each other, in a deep chain of calls", async (_, declare) => {
  using dir = tempDir("check-arguments-in-deep-chain", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "shapes.d.ts": `${names.map(declare).join("")}declare function pick<V>(value: V, to: Shape0<string>): V;
declare const shape: Shape0<any>;
`,
    "main.ts": `${calls.join("")}function f${size}(x: number) { return String(x); }
export const wrong: never = f0(1);
`,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const output = stdout + stderr;
  expect(output).not.toContain("ran out of stack");
  expect(output.split("\n").filter(line => line.includes("error TS"))).toEqual([
    `main.ts(${size + 2},14): error TS2322: Type 'string' is not assignable to type 'never'.`,
  ]);
});
