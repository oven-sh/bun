// TypeScript doesn't resolve the return type of a function type, a constructor type, a call signature or a construct signature where it's declared. If
// nothing else needs the return type, it's never found to be circular.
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
const circular = "error TS2577: Return type annotation circularly references itself.";

test.concurrent.each([
  ["a function type", "export type F = () => (F extends () => infer R ? R : 1);\n", []],
  ["a function type with a parameter", "export type F = (x: 1) => (F extends (x: 1) => infer R ? R : 1);\n", []],
  ["a generic function type", "export type F = <T>(x: T) => (F extends <U>(x: U) => infer R ? R : 1);\n", []],
  ["an array in a function type", "export type F = () => (F extends () => infer R ? R : 1)[];\n", []],
  ["the type of a variable", "export declare const f: () => typeof f extends () => infer R ? R : 1;\n", []],
  ["a constructor type", "export type F = new () => (F extends new () => infer R ? R : 1);\n", []],
  ["a call signature of a type literal", "export type F = { (): F extends () => infer R ? R : 1 };\n", []],
  ["a call signature of an interface", "export interface F { (): F extends () => infer R ? R : 1 }\n", []],
  ["a construct signature", "export interface F { new (): F extends new () => infer R ? R : 1 }\n", []],
  ["a method", "export interface F { m(): F extends { m(): infer R } ? R : 1 }\n", [`m.ts(1,27): ${circular}`]],
  ["a function", "export declare function f(): typeof f extends () => infer R ? R : 1;\n", [`m.ts(1,30): ${circular}`]],
  ["a type reference", "export type F = () => ReturnType<F>;\n", [`m.ts(1,23): ${circular}`]],
  [
    "a call",
    "export type F = () => (F extends () => infer R ? R : 1);\ndeclare const f: F;\nexport const v = f();\n",
    [`m.ts(1,23): ${circular}`],
  ],
] as const)("%s", async (_, text, expected) => {
  using dir = tempDir("check-unrequested-return-types", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["m.ts"] }),
    "m.ts": text,
  });
  for (const threads of [1, 2, 8, 64]) {
    const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([...expected]);
  }
});
