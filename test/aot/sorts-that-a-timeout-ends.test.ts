// A timeout may end sort() between two of its steps: the list holds each of its values once, as it does in plain Bun.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

const program = `
import vm from "node:vm";
const context = vm.createContext({ sort: null });
const keyOf = (list: unknown[]): string => list.map(String).sort().join();
const numbers = (shift: number): number[] => Array.from({ length: 60 }, (_, i) => ((i * 37) % 60) + shift);
const makers: Record<string, () => any[]> = {
  integers: () => [9, 3, 7, 1, 8, 2, 6, 5, 4, 0],
  doubles: () => [9.5, 3.5, 7.5, 1.5, 8.5, 2.5, 6.5, 5.5, 4.5, 0.5],
  texts: () => ["k", "c", "h", "a", "j", "b", "g", "f", "e", "d"],
};
for (const [name, make] of Object.entries(makers)) {
  let lost = 0;
  for (let turn = 0; turn < 150; turn++) {
    let list: any[] = make();
    context.sort = () => { for (;;) { list = make(); list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); } };
    try { vm.runInContext("sort()", context, { timeout: 1 }); } catch {}
    if (keyOf(list) !== keyOf(make())) lost++;
  }
  console.log(name, lost);
}
const makersOfNumbers: Record<string, () => number[]> = {
  integers: () => numbers(0),
  doubles: () => numbers(0.5),
  boxed: () => { const list: any[] = numbers(0); list.push("last"); list.pop(); return list; },
};
for (const [name, make] of Object.entries(makersOfNumbers)) {
  let lost = 0;
  for (let turn = 0; turn < 150; turn++) {
    const list = make();
    context.sort = () => { for (;;) { list.sort((a, b) => a - b); list.sort((a, b) => b - a); } };
    try { vm.runInContext("sort()", context, { timeout: 1 }); } catch {}
    if (keyOf(list) !== keyOf(make())) lost++;
  }
  console.log(name, "by difference", lost);
}
process.exit(0);
`;
const env = { ...bunEnv, NO_COLOR: "1" };
const whole = [
  "integers 0",
  "doubles 0",
  "texts 0",
  "integers by difference 0",
  "doubles by difference 0",
  "boxed by difference 0",
];

test("a list that a timeout stops sorting keeps each of its values", async () => {
  using dir = tempDir("sorts-that-a-timeout-ends", { "main.ts": program });
  expect((await run([bunExe(), "main.ts"], String(dir), env)).stdout.trim().split("\n")).toEqual(whole);
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "out"], String(dir), env);
  expect(built.exitCode).toBe(0);
  expect(
    (await run([join(String(dir), isWindows ? "out.exe" : "out")], String(dir), env)).stdout.trim().split("\n"),
  ).toEqual(whole);
});
