// A generator function that nobody has asked for its `prototype` has none, and its generators are made without one. The first question that needs the object,
// `it instanceof Other` is enough, gives every such generator of the function its prototype, so they have to be found. They lie by themselves on the heap, so
// that costs what the generators cost and not what the heap holds.
// Each way is measured as the instructions from a filled heap to the answer, over few objects and over many. Nothing is pinned.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { join } from "path";
import { measureBetweenLines } from "../analysis-scaling/measure-check";
import { without } from "../harness/capabilities";
import { built, spawned, told, withoutDebugInformation } from "../harness/commands";
import { beforeAll, describe, test } from "../supported";

const name = "generator-first-question";
const root = join(import.meta.dir, name);
const [few, many] = [100_000, 3_000_000];
/** A walk over the heap takes some ten instructions an object: thirty million more over `many`. */
const mostInstructionsMore = 3_000_000;

// A debug or ASAN build counts other instructions.
const isSlowBuild = isDebug || isASAN;

describe.skipIf(isSlowBuild || !!without("instruction counter"))(`compile/aot/perf/${name}`, () => {
  const folder = String(tempDir("aot-first-question-to-a-generator", {}));
  const executable = join(folder, "main");

  beforeAll(async () => {
    built(
      await spawned(
        [
          bunExe(),
          "build",
          "--compile",
          "--aot",
          ...withoutDebugInformation(),
          join(root, "main.js"),
          "--outfile",
          executable,
        ],
        root,
        bunEnv,
      ),
    );
  }, 300_000);

  const costOf = (way: string, objects: number) =>
    measureBetweenLines(root, [executable, String(objects), way], 300_000);

  test.each(["instanceof", "getPrototypeOf", "inspect"])(
    "%s",
    async way => {
      const compiled = await spawned([executable, "10", way], root, bunEnv);
      const plain = await spawned([bunExe(), "run", join(root, "main.js"), "10", way], root, bunEnv);
      expect(told(compiled)).toEqual({ ...told(plain), exitCode: 0 });
      const [overFew, overMany] = [await costOf(way, few), await costOf(way, many)];
      const more = overMany - overFew;
      console.error(
        `THE FIRST QUESTION TO A GENERATOR ${way}\tover ${few} objects\t${overFew}\t| over ${many}\t${overMany}`,
      );
      expect({ way, more, isWithinAllowance: more <= mostInstructionsMore }).toEqual({
        way,
        more,
        isWithinAllowance: true,
      });
    },
    900_000,
  );
});
