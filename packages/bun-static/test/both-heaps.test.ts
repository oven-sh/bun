// Under a limit, the program's heap and the engine's take from the same addresses. See addresses.h.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { inShort } from "./shortage";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], variables = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...variables } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(flag: string) {
  const cwd = tempDir("bun-static-both-heaps", {});
  const [cli, entry] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "both-heaps/turns.cjs")];
  expect(await run(cwd, [bunExe(), cli, entry, "-o", "main", flag])).toMatchObject({ exitCode: 0 });
  return cwd;
}
/** Takes the megabytes for the two heaps. The executable and the stacks need addresses on top of those. */
function within(cwd: string, limit: string, megabytes: number, name: string, variables = {}) {
  if (limit === "-v") megabytes += 200 + (Bun.file(`${cwd}/main`).size >> 20);
  return run(cwd, ["sh", "-c", `ulimit ${limit} ${megabytes << 10}; ulimit -t 200; exec ./main ${name}`], variables);
}
const prints = (...results: unknown[]) => ({ stdout: results.join() + "\n", stderr: "", exitCode: 0 });

describe.skipIf(!hasTier || isASAN).each(["--without=inference", "--without=parts"])("%s", flag => {
  let cwd: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => void (cwd = await build(flag)));
  afterAll(() => cwd[Symbol.dispose]());

  describe("a twin", () => {
    const withTwins = (name: string) => within(cwd, "-v", 1200, name, { BUN_STATIC_MEMORY_MB: "3000" });
    test("needs no addresses for a third copy", async () => {
      expect(await withTwins("textFitsTwice")).toEqual(prints(96));
    });
    test("nor when it ends", async () => {
      expect(await withTwins("textOutlivesTwin")).toEqual(prints(1, 96, false, true));
    });
  });

  describe("with hardly more room than the engine starts with", () => {
    async function check(name: string, megabytes: number, results: unknown[]) {
      const { stdout } = await within(cwd, "-d", 250, "megabytesAtStart");
      const outcome = await within(cwd, "-d", +stdout + megabytes, name);
      expect(outcome, inShort(outcome)).toEqual(prints(...results));
    }
    test("a collection starts no threads", () => check("threadsForRefusal", 16, ["RangeError", true]));
  });

  describe.each(["-v", "-d"])("under ulimit %s", limit => {
    const check = (title: string, name: string, results: unknown[], megabytes = 1075) =>
      test(title, async () => {
        const outcome = await within(cwd, limit, megabytes, name);
        expect(outcome, inShort(outcome)).toEqual(prints(...results));
      });

    check("strings stay in the heap if they cannot be evicted", "shelved", [0, 1]);
    check("the threads for a collection take little room", "threads", [true]);
    check("the engine gets what the program has dropped", "engineAfterProgram", [600, 0, 600]);
    check("a long string gets what the engine has dropped", "programAfterEngine", [600, 0, 1]);
    check("and so do small cells", "objectsAfterEngine", [600, 0, true]);
    check("also where that was in arenas", "arenas", [2000, 0, 3], 3200);
    check("dead strings of the engine do not keep cells", "sharedCells", [0, 1]);
    check("the engine's garbage does not take the last room", "garbage", [22328, 0, 0]);
    check("either goes on after it has asked for too much", "tooMuch", [
      ...["RangeError", 0, 1, 1, "RangeError", 0, 2, 1],
      ...["RangeError", 0, 1, 2, "RangeError", 0, 2, 1],
    ]);
    check("a copy that is still in use is not made again", "sameSlice", [31457279900096]);
    check("nothing is collected amid a message of the engine", "views", [0, -1], 400);
    check("the first long text in a small heap is only copied once", "sameText", [true]);
    check("short-lived texts need few full collections of a full heap", "youngTexts", [true]);
    check("nor of one with a few free pieces", "youngTextsWithRoom", [true]);
    check("a heap that has been filled leaves room for the engine", "engineAfterError", [18]);
    check("a slice crosses although its copy would not fit", "sliceFitsOnce", [96]);
    check("and so does a sum", "sumFitsOnce", [96]);
    check("a sum that does not even fit once throws", "tooManySums", ["RangeError"]);
    check("a sum of the program crosses although it cannot be flattened", "ownSum", [600 << 20, "ab"]);
    check("what is dropped after an error goes before the next call", "callAfterError", [0, 20]);
    check("also where that was in large cells", "callAfterLists", [0, 20]);
    check("the first collection may come when the engine has taken all", "firstCollection", ["RangeError"]);
    check("also where the spare room is less than its stack", "firstCollection", ["RangeError"], 290);
    if (flag === "--without=inference" && limit === "-d")
      for (const when of ["between", "amid"])
        check(`it waits while the engine keeps all, ${when} jobs`, `dueWhileFull ${when}`, ["RangeError", 0], 250);
    check("what the engine drops after an error goes within the same call", "withinCall", [3e7]);
    check("to refuse a size takes no full collection each time", "refusedSizes", [300, true]);
    check("nor if both heaps refuse in turn", "refusedByBoth", [600, true], 520);
    for (const name of ["tooManyLists", "tooManyBytes", "tooManyTexts"])
      check(`both go on after the engine has run out, ${name}`, name, ["RangeError", true, "RangeError", true]);
    check("and again, beside many cells that stay", "textsBesideCells", Array(6).fill(["RangeError", true]), 700);
    check("also if only the program goes on", "programBesideCells", [0, 3], 500);
    for (const kind of ["list", "map", "weak"])
      check(`and beside too many to mark, ${kind}`, `textsBesideWide ${kind}`, ["RangeError", "RangeError", 1], 500);
    // Under the other limit, malloc runs out at the same time.
    if (limit === "-v") check("and once no small cell fits", "tooManyCells", Array(4).fill(["RangeError", true]), 300);
    if (limit === "-v")
      check("also if a turn ends before it is told", "tooManyCellsInTurns", ["RangeError", true], 300);
  });
});
