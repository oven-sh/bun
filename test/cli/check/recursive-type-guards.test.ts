import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.each([
  "export function f(list: any[]) { return Boolean(list.every(f)); }",
  "export const f = (list: any[]) => Boolean(list.filter(f));",
  "export class C { f(list: any[]) { return Boolean(list.find(this.f)); } }",
  "declare function g<T>(x: T): boolean; export function f(list: any[]) { return g(list.every(f)); }",
])("a function that passes itself as a type guard: %s", async text => {
  using dir = tempDir("check-recursive-type-guards", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": text + "\n",
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  expect(stdout).not.toContain("error TS");
});
