// See static_tier/races.h. With --check, each pattern gets clues and an automaton right away, and a search that differs from backtracking ends the program.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier, targetsASAN } from "./tier";

const MODES = {
  closed: [],
  open: ["--without", "closed"],
  parts: ["--without", "inference"],
  sealed: ["--without", "inference", "--sealed"],
};
const TIMEOUT = 600_000;

/** Passes on a function that compares a run with Bun's, and returns its statistics. */
async function withProgram(
  name: string,
  flags: string[],
  use: (compare: (...args: string[]) => Promise<Record<string, number>>, exe: string) => Promise<void>,
  variables = {},
) {
  using directory = scratch();
  const [source, exe] = [join(import.meta.dir, "automata", name), directory.file("exe")];
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags];
  expect(await run(command, variables, 600)).toMatchObject({ code: 0 });
  await use(async (...args) => {
    const [actual, expected] = await Promise.all([
      run([exe, ...args], { BUN_STATIC_STATS: "patterns" }, 600),
      run([process.execPath, source, ...args], {}, 600),
    ]);
    expect(expected).toMatchObject({ errors: "", code: 0 });
    expect(actual).toMatchObject({ out: expected.out, code: 0 });
    const [, automata = 0, clues = 0, shortened = 0] =
      /^automata: (\d+)\nclues: (\d+)\nshortened: (\d+)$/m.exec(actual.errors) ?? [];
    return { automata: +automata, clues: +clues, shortened: +shortened };
  }, exe);
}

describe.skipIf(!hasTier).concurrent.each(Object.entries(MODES))("%s", (_, flags) => {
  test(
    "random patterns match as in Bun",
    () =>
      withProgram("random.js", [...flags, "--check"], async compare => {
        const { automata, clues } = await compare(process.env.SEED ?? String(1 + flags.join().length), "1500");
        expect(automata).toBeGreaterThan(1200);
        expect(clues).toBeGreaterThan(20);
      }),
    TIMEOUT,
  );

  test.each([[[]], [["--check"]]] as string[][][])(
    "busy patterns get automata and clues %j",
    check =>
      withProgram("busy.js", [...flags, ...check], async compare => {
        const rounds = check.length ? "4" : "150";
        expect((await compare("ambiguous", rounds)).automata).toBeGreaterThan(0);
        expect((await compare("rules", rounds)).clues).toBeGreaterThan(0);
        // The automaton leaves the file to backtracking. With --check or under stress, there are no races.
        const { shortened } = await compare("mixed", rounds);
        if (!check.length && !process.env.BUN_STATIC_STRESS) expect(shortened).toBeGreaterThan(0);
        for (const name of ["passing", "crowded", "states", "nested", "long", "ropes"]) await compare(name, rounds);
      }),
    TIMEOUT,
  );
});

// AddressSanitizer has its shadow where the heap would go on, and needs mappings of its own.
describe.skipIf(!hasTier || isASAN || targetsASAN).concurrent.each(["closed", "parts"] as const)("%s", mode => {
  test.each([
    { BUN_STATIC_UPPER_HEAP: "always" },
    { BUN_STATIC_UPPER_HEAP: "soon", BUN_STATIC_ACT_LARGE: "1" },
    { BUN_STATIC_LOWER_HEAP: "16" },
  ])(
    "patterns and texts may be above 4 GB %j",
    variables =>
      withProgram(
        "busy.js",
        MODES[mode],
        async compare => {
          expect((await compare("growing", "150")).automata).toBeGreaterThan(0);
          expect((await compare("rules", "150")).clues).toBeGreaterThan(0);
          for (const name of ["ambiguous", "passing"]) await compare(name, "50");
        },
        variables,
      ),
    TIMEOUT,
  );

  test.each([
    ["a high bound counts in a long text", "bounds"],
    ["a search goes from an automaton to backtracking and on to Yarr", "origin"],
  ])(
    "%s",
    (_, name) =>
      withProgram("limits.mjs", [...MODES[mode], "--check"], async compare =>
        expect((await compare(name)).automata).toBeGreaterThan(0),
      ),
    TIMEOUT,
  );

  test.skipIf(!Bun.which("prlimit"))(
    "a search does without an automaton for which there is no room",
    () =>
      withProgram("limits.mjs", MODES[mode], async (_, exe) => {
        await using child = Bun.spawn([exe, "addresses"], { stdin: "pipe" });
        const reader = child.stdout.getReader();
        await reader.read();
        const kilobytes = +/VmSize:\s*(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))![1];
        const limit = ["prlimit", `--pid=${child.pid}`, `--as=${1024 * (kilobytes + 1024)}`];
        expect(await run(limit)).toMatchObject({ code: 0 });
        await child.stdin.end();
        expect([new TextDecoder().decode((await reader.read()).value), await child.exited]).toEqual(["200\n", 0]);
      }),
    TIMEOUT,
  );
});

test.skipIf(!hasTier).concurrent.each(["automata", "inference,automata"])(
  "--without %s",
  names =>
    withProgram("busy.js", ["--without", names], async compare => {
      for (const name of ["ambiguous", "rules"])
        expect(await compare(name, "50")).toEqual({ automata: 0, clues: 0, shortened: 0 });
    }),
  TIMEOUT,
);
