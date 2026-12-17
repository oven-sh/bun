// Runs ../answers and ../from-source: tests of the engine that hold a program and no records.
// A file of ../answers has the head of an IR test of the engine and a small program that tells its answers. A file of ../from-source is an IR test
// of which only the comments are kept: they hold its program, between `# -- source:` and `# -- end of source`, and its check lines.
// The records are made with the front end of the Bun under test (../tools/answers-test-from-source.ts, ../tools/update-ir-tests.ts).
// Then `testaot run` does what the head says: it holds what `walk`, `link` or `plan` print against the check lines; it builds a program that tells
// its answers, runs it in the shell, has the shell run the text itself, and compares answer by answer.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bunOfScripts } from "../harness/bun-of-scripts";
import { slot } from "../harness/commands";
import { test } from "../harness/default-timeout";
import { expectEveryTestPasses, jsc, skipOrFail, testaot, whyNoShell } from "./testaot";

// `--mechanisms=none`, say: then only the run in the shell runs, on code that no mechanism has touched.
const moreFlags = (process.env.AOT_ANSWERS_FLAGS ?? "").split(" ").filter(Boolean);

export const answersTests = (part: number, parts: number) =>
  testsMadeOf(
    "answers",
    // It erases types with the transpiler of the Bun that runs it.
    [bunExe(), "answers-test-from-source.ts", "--stored"],
    /\.(ts|js|mjs)$/,
    "programs that tell their answers",
    part,
    parts,
  );

export const fromSourceTests = (part: number, parts: number) =>
  testsMadeOf(
    "from-source",
    [bunOfScripts, "update-ir-tests.ts", "--print-anew"],
    /\.ir$/,
    "tests that hold their source",
    part,
    parts,
  );

/** `from-source-58.test.ts` holds `fromSourceTests(58, 64);`. What each file of this folder with such a name holds, in the order of the numbers. */
const partsThatHaveAFile = (folderName: string) =>
  readdirSync(import.meta.dir)
    .filter(name => new RegExp(`^${folderName}-\\d+\\.test\\.ts$`).test(name))
    .sort((one, other) => parseInt(one.slice(folderName.length + 1)) - parseInt(other.slice(folderName.length + 1)))
    .map(name => `${name}: ${/Tests\((\d+, \d+)\);/.exec(readFileSync(join(import.meta.dir, name), "utf8"))?.[1]}`);

// A line of a head: a RUN line, a check line, a sentence. In a file of ../answers it is written behind `// `.
const lineOfAHead = /^(?:\/\/ )?#/gm;
const runLine = /^# RUN[(:]/gm;

// `testaot run` gives each sixteen neighbouring files to a process of their own, which runs them in turn.
const filesOfAProcess = 16;

/**
 * The order in which `testaot run` gets the tests. A text that holds much of the library takes as long as fifty that hold none. Where two such texts
 * are neighbours in the order of the names, one waits for the other, and the processes beside theirs are done long before. So each test goes, the
 * costliest first, to the process that has the least so far. The last process has the fewest files: it gets the costliest test.
 */
function inTheOrderOfTheirProcesses(tests: { path: string; cost: number }[]) {
  const processes = Array.from({ length: Math.ceil(tests.length / filesOfAProcess) }, (_, at) => ({
    room: Math.min(filesOfAProcess, tests.length - at * filesOfAProcess),
    cost: 0,
    paths: [] as string[],
  }));
  for (const { path, cost } of tests.toSorted((one, other) => other.cost - one.cost)) {
    const withRoom = processes.filter(({ paths, room }) => paths.length < room);
    const least = withRoom.reduce((least, next) => (next.cost <= least.cost ? next : least));
    least.paths.push(path);
    least.cost += cost;
  }
  return processes.flatMap(({ paths }) => paths);
}

/** Every `parts`-th file of the folder, from the `part`-th on. A new file needs no list: it is in one of the parts. */
function testsMadeOf(folderName: string, tool: string[], isTest: RegExp, title: string, part: number, parts: number) {
  if (whyNoShell) return void skipOrFail(whyNoShell);
  const folder = join(import.meta.dir, "..", folderName);
  const mine = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter(name => isTest.test(name))
    .map(name => name.replaceAll("\\", "/"))
    .sort()
    .filter((_, index) => index % parts === part - 1);
  // A part that no file runs is a share of the folder that nobody tests, and the other parts pass all the same.
  test(`each of the ${parts} parts of ${folderName} has a file that runs it`, () => {
    expect(partsThatHaveAFile(folderName)).toEqual(
      Array.from({ length: parts }, (_, at) => `${folderName}-${at + 1}.test.ts: ${at + 1}, ${parts}`),
    );
  });
  test(`${mine.length} ${title}`, async () => {
    using made = tempDir("aot-tests-made", {});
    const notMade: string[] = [];
    const withoutALineOfItsHead: string[] = [];
    const tests = await Promise.all(
      mine.map(name =>
        slot(async () => {
          await using child = Bun.spawn({
            cmd: [tool[0], join(import.meta.dir, "..", "tools", tool[1]), tool[2], join(folder, name)],
            // What is not named, ../shell/tools looks for in and beside the Bun that runs the tool.
            env: { ...bunEnv, FRONT_END: bunExe(), TESTAOT: testaot, JSC: jsc },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          });
          const [text, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
          // The head of a test stands in front of its records, and the first record of a program is a module.
          const head = text.slice(0, text.indexOf("\nmodule ") + 1);
          if (exitCode !== 0 || !head) {
            notMade.push(`${name}: ended with ${child.signalCode ?? exitCode}: ${stderr.slice(-600)}`);
            return [];
          }
          const written = readFileSync(join(folder, name), "utf8").match(lineOfAHead)?.length ?? 0;
          const kept = head.match(lineOfAHead)?.length ?? 0;
          if (kept !== written)
            withoutALineOfItsHead.push(`${name}: its head has ${written} lines, and the head of its test has ${kept}`);
          const path = name.replace(/\.\w+$/, ".ir");
          mkdirSync(dirname(join(String(made), path)), { recursive: true });
          writeFileSync(join(String(made), path), text);
          // For each RUN line `testaot run` goes over the whole text, and a few times more to see that no table of Link hangs on an order.
          // What a RUN line starts, a shell for one, costs as much again as half a million characters.
          const runs = head.match(runLine)?.length ?? 0;
          return [{ path, cost: (runs + 3) * (text.length + 500_000) }];
        }),
      ),
    );
    // A file of which no test could be made has not been tested. Neither has a RUN line or a check line that its test lacks: in a file
    // of ../answers the first line of the program ends the head, and what stands below it is a comment of the program.
    expect({ notMade, withoutALineOfItsHead }).toEqual({ notMade: [], withoutALineOfItsHead: [] });
    const ran = await expectEveryTestPasses(
      ["run", ...moreFlags, ...inTheOrderOfTheirProcesses(tests.flat())],
      String(made),
    );
    expect(ran).toBe(mine.length);
  }, 600_000);
}
