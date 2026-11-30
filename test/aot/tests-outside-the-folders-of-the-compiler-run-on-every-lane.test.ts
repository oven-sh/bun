// scripts/runner.node.ts splits the tests of the ahead-of-time compiler across the lanes of CI: no lane runs them all. Every
// other test runs on every lane, as it did before.
import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const tests = join(import.meta.dir, "..");
const runner = readFileSync(join(tests, "..", "scripts", "runner.node.ts"), "utf8");

test("only what lies under test/aot and test/bundler/trim-by-use is split across the lanes", () => {
  const gate = /^const isSplitAcrossLanes = \/(.+)\/;$/m.exec(runner)?.[1];
  expect(gate).toBeString();
  expect(runner).toContain("if (!isSplitAcrossLanes.test(path)) return true;");
  const split = readdirSync(tests, { recursive: true, encoding: "utf8" })
    .map(path => path.replaceAll("\\", "/"))
    .filter(path => new RegExp(gate!).test(path));
  expect(split.length).toBeGreaterThan(1000);
  expect(split.filter(path => !/^(?:aot|bundler\/trim-by-use)\//.test(path))).toEqual([]);
});

// A program that says `// Grows:` is judged by a count of instructions, and its driver passes it half judged where no counter opens. That is so on Ubuntu, which
// runs all of test/aot/parallel. Alpine on x64 counts, and of that folder it runs only what the runner lists by name.
test("every program that says how it grows runs on the lane that counts", () => {
  const list = /^const aotTestsThatAskForACount = \[\n([^\]]*)\];$/m.exec(runner)?.[1];
  expect(list).toBeString();
  const listed = Array.from(list!.matchAll(/"([^"]+)"/g), ([, beginning]) => beginning);
  expect(runner).toContain("(isMusl && isX64 && beginsWithOneOf(aotTestsThatAskForACount))");
  const programs = join(tests, "aot", "parallel");
  const saysHowItGrows = Array.from(new Glob("**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}").scanSync(programs))
    .filter(name => !/(?:^|[\\/])node_modules[\\/]/.test(name))
    .filter(name => /^\/\/ Grows:/m.test(readFileSync(join(programs, name), "utf8")))
    .map(name => "aot/parallel/" + name.replaceAll("\\", "/"));
  expect(saysHowItGrows.length).toBeGreaterThan(100);
  expect(saysHowItGrows.filter(path => !listed.some(beginning => path.startsWith(beginning)))).toEqual([]);
});
