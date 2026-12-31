import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test("a missing `override` names the base type without its alias", async () => {
  using dir = tempDir("check-override-of-aliased-base-types", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [], noImplicitOverride: true },
    }),
    "a.ts": [
      "interface Component { $x: number; self(): this }",
      "type Extended<D> = D & Component;",
      "declare const Base: new () => Extended<{ d: string }>;",
      "export class A extends Base { d = ''; override e = ''; }",
      "interface Box<T> { value: T; self(): this }",
      "type Alias<T> = Box<T>;",
      "declare const Other: new () => Alias<string>;",
      "export class B extends Other { value = ''; override vale = ''; }",
      "type Plain = { p: string };",
      "declare const Third: new () => Plain;",
      "export class C extends Third { p = ''; }",
      "",
    ].join("\n"),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([
    "a.ts(4,31): error TS4114: This member must have an 'override' modifier because it overrides a member in the base class '{ d: string; } & Component'.",
    "a.ts(4,48): error TS4113: This member cannot have an 'override' modifier because it is not declared in the base class '{ d: string; } & Component'.",
    "a.ts(8,32): error TS4114: This member must have an 'override' modifier because it overrides a member in the base class 'Box<string>'.",
    "a.ts(8,53): error TS4117: This member cannot have an 'override' modifier because it is not declared in the base class 'Box<string>'. Did you mean 'value'?",
    "a.ts(11,32): error TS4114: This member must have an 'override' modifier because it overrides a member in the base class 'Plain'.",
  ]);
});
