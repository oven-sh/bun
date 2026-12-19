import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.each([
  ["function m() { g(), f(); }", ["2,21 TS18048", "2,21 TS2722"]],
  ["const m = () => { g(), f(); };", ["2,24 TS18048", "2,24 TS2722"]],
  ["class C { f?: () => void; m() { g(), this.f(); } }", ["2,38 TS2532", "2,38 TS2722"]],
  ["function m(): void { g(), f(); }", ["2,27 TS2722"]],
  ["function m() { g(); f(); }", ["2,21 TS2722"]],
  ["const m = () => { g(), m.name.x(); };", ["2,31 TS2339"]],
  ["const m = () => { g(), m.x(); };", ["2,26 TS2339"]],
  ["const o = { m() { g(), this.x.y(); } };", ["2,29 TS2339"]],
])("a call after a comma: %s", async (text, errors) => {
  using dir = tempDir("check-calls-after-commas", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": `declare let f: (() => void) | undefined, g: () => void;\n${text}\n`,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const found = Array.from(stdout.matchAll(/a\.ts\((\d+,\d+)\): error (TS\d+)/g), m => `${m[1]} ${m[2]}`);
  expect(found.sort()).toEqual(errors);
});
