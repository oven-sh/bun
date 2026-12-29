// Patterns with a back reference that are made when the program runs, in instructions.
// `searches`: every attempt captures another text. They may take a few times the instructions of a group of fixed length.
// `repetitions`: they make the same searches over and over, and must not take time that doubles with every letter.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { join } from "path";
import { measureCommand } from "../analysis-scaling/measure-check";
import { without } from "../harness/capabilities";
import { built, spawned, withoutDebugInformation } from "../harness/commands";
import { beforeAll, describe, test } from "../supported";

const root = join(import.meta.dir, "patterns-with-back-references");
const main = join(root, "main.js");

/** Pattern, flags, kind of text, and how many times the instructions of the first one it may take. Every attempt captures another text, so no search is made twice. */
const searches: Record<string, [pattern: string, flags: string, text: string, times: number]> = {
  "a word of four letters": [String.raw`\b(\w{4})\b[\s\S]*?\b\1\b`, "g", "words", 1],
  "a word of any length": [String.raw`\b(\w+)\b[\s\S]*?\b\1\b`, "g", "words", 2],
  "a word of any length, from the end": [String.raw`\b(\w+)\b[\s\S]*\b\1\b`, "g", "words", 2],
  "a word of any length, ahead": [String.raw`\b(\w+)\b(?=[\s\S]*\b\1\b)`, "g", "words", 2],
  "a tag": [String.raw`<(\w+)[^>]*>[\s\S]*?</\1>`, "gi", "tags", 12],
  "a tag and what it holds": [String.raw`<([a-z][a-z0-9]*)\b[^>]*>(.*?)</\1>`, "gi", "tags", 3],
};
const baseline = "a word of four letters";
const [few, many] = [300, 900];

/** These make the same searches over and over. Without the table each takes time that doubles with every letter. */
const repetitions: Record<string, [pattern: string, flags: string, text: string]> = {
  "a group of runs": [String.raw`(\w+)+\1!`, "g", "letters"],
  "two alternatives that are alike": [String.raw`(a|a)*\1!`, "g", "letters"],
  "alternatives of one and two letters": [String.raw`(a|aa)+\1!`, "g", "letters"],
  "words and spaces": [String.raw`(\w+\s?)*\1!`, "g", "pairs"],
  "from the start": [String.raw`^(a+)+\1!`, "", "letters"],
  "a group in a group": [String.raw`((a+)b?)+\2!`, "g", "letters"],
  "a word, then words": [String.raw`\b(\w+)\b(?:\s?\w+)*\1!`, "g", "pairs"],
  "a group that may be empty": [String.raw`(a*)*\1!`, "g", "letters"],
  "two groups, one repeated": [String.raw`(\w+)(\w+)+\1!`, "g", "letters"],
  "words and spaces, ahead": [String.raw`(\w+)(?=(\w+\s?)*\1!)`, "g", "pairs"],
  "a word, then spaced words": [String.raw`\b(\w+)\b(\s\w+)*\s\1!`, "g", "pairs"],
  "words at their boundaries": [String.raw`(?:\b(\w+)\b\s?)*\1!`, "g", "pairs"],
};
const [short, long] = [4, 40];
const mostInstructions = 5_000_000;
const patterns = JSON.stringify({ ...searches, ...repetitions });

// A debug or ASAN build counts other instructions.
const isSlowBuild = isDebug || isASAN;

describe("compile/aot/perf/patterns-with-back-references", () => {
  const folder = String(tempDir("aot-patterns-with-back-references", {}));
  const executable = join(folder, "main");

  beforeAll(async () => {
    built(
      await spawned(
        [bunExe(), "build", "--compile", "--aot", ...withoutDebugInformation(), main, "--outfile", executable],
        root,
        bunEnv,
      ),
    );
  }, 300_000);

  test("what the patterns match is what plain Bun matches", async () => {
    const compiled = await spawned([executable, patterns], root, bunEnv);
    const plain = await spawned([bunExe(), "run", main, patterns], root, bunEnv);
    expect(compiled.stdout).toBe(plain.stdout);
  }, 300_000);

  async function costOf(name: string, less: number, more: number) {
    const one = await measureCommand(root, [executable, patterns, name, String(less)], 300_000, bunEnv);
    const other = await measureCommand(root, [executable, patterns, name, String(more)], 300_000, bunEnv);
    if (one.instructions === undefined || other.instructions === undefined) return undefined;
    return other.instructions - one.instructions;
  }

  describe.skipIf(isSlowBuild || !!without("instruction counter"))("instructions", () => {
    for (const [name, [, , , times]] of Object.entries(searches)) {
      if (name === baseline) continue;
      test(`${name}: at most ${times} times ${baseline}`, async () => {
        const expected = await costOf(baseline, few, many);
        const measured = await costOf(name, few, many);
        if (expected === undefined || measured === undefined)
          return void console.error(`SKIPPED: ${name}: instructions cannot be counted here`);
        console.error(`PATTERNS WITH BACK REFERENCES ${baseline}\t${expected}\t| ${name}\t${measured}`);
        expect({ name, measured, isWithinAllowance: measured <= expected * times }).toEqual({
          name,
          measured,
          isWithinAllowance: true,
        });
      }, 900_000);
    }

    for (const name in repetitions) {
      test(`${name}: does not double with every letter`, async () => {
        const measured = await costOf(name, short, long);
        if (measured === undefined) return void console.error(`SKIPPED: ${name}: instructions cannot be counted here`);
        expect({ name, measured, isWithinAllowance: measured <= mostInstructions }).toEqual({
          name,
          measured,
          isWithinAllowance: true,
        });
      }, 900_000);
    }
  });
});
