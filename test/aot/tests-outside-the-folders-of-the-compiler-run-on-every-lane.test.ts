// scripts/runner.node.ts splits the tests of the ahead-of-time compiler across the lanes of CI: no lane runs them all. Every
// other test runs on every lane, as it did before.
import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { imports } from "./harness/tests-that-start-tools-of-the-engine";

const tests = join(import.meta.dir, "..");
const runner = readFileSync(join(tests, "..", "scripts", "runner.node.ts"), "utf8");
/** The beginnings of paths that a list of the runner names. */
function listOf(name: string) {
  const list = new RegExp(`^const ${name} = \\[\\n([^]*?)\\n\\];$`, "m").exec(runner)?.[1];
  if (list === undefined) throw new Error(`scripts/runner.node.ts has no list ${name}`);
  return Array.from(list.matchAll(/^ *"([^"]+)",$/gm), ([, beginning]) => beginning);
}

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

// Alpine on x64 is the lane of CI on which a counter of instructions opens, and of test/aot it runs what the lists of the runner name. What is judged by a
// count on no such lane passes unjudged and says nothing of it: a program that says `// Grows: linear`, and a test file that opens a counter.
// The programs that say `// Grows: the build` are held to no list: the runner says why.
test("a program that says how it grows with its data runs on the lane that counts", () => {
  const listed = listOf("aotTestsThatAskForACount");
  const clause = runner.split("\n").find(line => line.includes("beginsWithOneOf(aotTestsThatAskForACount)"));
  expect(clause?.trim()).toBe("(isMusl && isX64 && beginsWithOneOf(aotTestsThatAskForACount))");
  const programs = join(tests, "aot", "parallel");
  const growWithTheirData = Array.from(new Glob("**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}").scanSync(programs))
    .filter(name => !/(?:^|[\\/])node_modules[\\/]/.test(name))
    .filter(name => /^\/\/ Grows:[ \t]+linear[ \t]*$/m.test(readFileSync(join(programs, name), "utf8")))
    .map(name => "aot/parallel/" + name.replaceAll("\\", "/"));
  expect(growWithTheirData.length).toBeGreaterThan(100);
  expect(growWithTheirData.filter(path => !listed.some(beginning => path.startsWith(beginning)))).toEqual([]);
});

test("a test file that opens a counter of instructions runs on the lane that counts", () => {
  const listed = ["aotTestsThatAskTheSystem", "aotTestsThatAskAlpine", "aotTestsThatAskForACount"].flatMap(listOf);
  const counter = join(tests, "aot", "analysis-scaling", "measure-here.ts");
  const open = Array.from(new Glob("**/*.test.{ts,tsx,js,mjs,cjs}").scanSync(join(tests, "aot")))
    .map(name => "aot/" + name.replaceAll("\\", "/"))
    .filter(path => !path.includes("node_modules") && imports(path, counter))
    .sort();
  expect(open.length).toBeGreaterThan(20);
  // The one that is on no list reads what a command holds, and no count.
  expect(open.filter(path => !listed.some(beginning => path.startsWith(beginning)))).toEqual([
    "aot/carrier-with-much-behind-the-payload.test.ts",
  ]);
});
