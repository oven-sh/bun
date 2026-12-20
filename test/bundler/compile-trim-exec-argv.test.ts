// One parser reads BUN_OPTIONS and --compile-exec-argv, and compile-trim-bun-options.test.ts takes every form of every option through it.
// Here is what the build alone does: it reads --compile-exec-argv, keeps what each option needs, and refuses what no executable can do.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import "../aot/harness/real-executables";
import { inFolderOfItsOwn, inTurn } from "../aot/harness/shared-builds";
import { canTrim } from "./compile-trim-features";
import {
  built,
  builtAllowing,
  files,
  formsByAllowing,
  formsByUse,
  formsOf,
  ignoredWithAWarning,
  laidOut,
  loadCode,
  longNames,
  nameTheExecutable,
  needRemovedFeatures,
  needTheBunCommandLine,
  obeyed,
  printsTheIdOf,
  type Side,
  source,
  spawned,
  started,
  wasLeftOut,
} from "./compile-trim-options";

/** For each part of Bun that an option is declared to need, an option that needs it. */
const optionThatNeeds: Record<string, string> = {
  AotCompiler: "--debug-aot",
  Bunfig: "--config",
  Fetch: "--fetch-preconnect",
  Inspector: "--inspect",
  Install: "--install",
  InternalForTesting: "--expose-internals",
  Profilers: "--cpu-prof",
  Sql: "--sql-preconnect",
  Tools: "--help",
  Valkey: "--redis-preconnect",
};
const firstOfEachName = <Form extends readonly [string, ...unknown[]]>(forms: Form[]) =>
  forms.filter(([name], index) => forms.findIndex(([other]) => other === name) === index);
const needed = Object.values(optionThatNeeds);
/** The cases below: the options that the build keeps something for, by itself, by what the program uses, and by what compile.trim.allow lists. */
const keptByTheBuild = firstOfEachName([obeyed, needRemovedFeatures, needTheBunCommandLine].flatMap(formsOf)).filter(
  ([name]) => needed.includes(name),
);
const keptByUse = firstOfEachName(formsByUse);
const keptByAllowing = firstOfEachName(formsByAllowing);

type Build = Awaited<ReturnType<typeof built>>;
type Start = Awaited<ReturnType<typeof started>>;

/** What an executable says that prints `stdout` and ends by itself. */
const prints = (stdout: string): Start => ({ stdout, stderr: "", exitCode: 0 });
const hello = prints("hello world\n");

/** How a build ended. Of a warning the words count, not the columns that the build lays them out in. */
const endOf = ({ stderr, exitCode }: Build) => ({ warned: stderr.trim().split(/\s+/).join(" "), exitCode });
/** The end of a build that wrote its executable. */
const wrote = (warned = "") => ({ warned, exitCode: 0 });
// An executable with the inspector runs code that no build has seen. --trim keeps for it what the program never calls, and says so.
const keptForCodeLoadedAtRunTime =
  "trim kept APIs your code doesn't call: a build option lets the executable load code at run time";

const programIn = (folder: string) => join(folder, isWindows ? "program.exe" : "program");
const laidOutOrBuilt = new Set([
  ...Object.keys(files).flatMap(path => [path, dirname(path)]),
  "program",
  "program.exe",
]);
/** What an executable wrote into its folder when it ran. */
const leftIn = (folder: string) =>
  readdirSync(folder, { recursive: true })
    .map(path => path.replaceAll("\\", "/"))
    .filter(path => !laidOutOrBuilt.has(path))
    .sort();

test("every part of Bun that an option is declared to need has an option here", () => {
  const declared = new Set(
    Array.from(source.matchAll(/RuntimeRequirement::Feature\(\s*Feature::(\w+)/g), ([, name]) => name),
  );
  expect(Object.keys(optionThatNeeds)).toEqual([...declared].sort());
  // An option that leaves its table would leave its part of Bun without a case.
  const haveACase = [...keptByTheBuild, ...keptByUse, ...keptByAllowing].map(([name]) => name);
  expect(needed.filter(option => !haveACase.includes(option))).toEqual([]);
});

// The cases that build executables run one after the other: each has two, and the disk of a machine may have room for few.
(!canTrim || unsupported ? describe.skip : describe)("--compile-exec-argv with --trim", () => {
  const inRoot = <T>(work: (root: string) => Promise<T>) => inFolderOfItsOwn("compile-trim-exec-argv", work);

  async function builtWith(root: string, side: Side, form: string, program?: string) {
    const folder = laidOut(root, side);
    return { folder, build: await built(folder, side, form ? ["--compile-exec-argv=" + form] : [], program) };
  }
  const builtBothWaysWith = (root: string, form: string, program?: string) =>
    Promise.all([builtWith(root, "whole", form, program), builtWith(root, "trimmed", form, program)]);

  /**
   * Starts the executable of `folder` and waits for its end. `started` also takes the name of an option, and two seconds after its first
   * words it ends an executable whose option waits for a server. No executable of this file waits: one with --redis-preconnect tries once
   * to connect and ends whatever comes of it. So none is ended here, and one that does not end by itself fails its case.
   */
  const startedToItsEnd = (folder: string) => started(folder, "");
  /** What the Bun under test prints for `option`, read as `started` reads what an executable prints. */
  const printedByBun = (option: string, folder: string) =>
    inTurn(() => spawned([bunExe(), option], folder, { ...bunEnv, BUN_OPTIONS: undefined }, 60_000));

  /** What the untrimmed executable does: what it prints, and what it leaves in its folder. The trimmed one does the same. */
  async function worksLikeInTheUntrimmedExecutable(root: string, name: string, form: string, program?: string) {
    const [whole, trimmed] = await builtBothWaysWith(root, form, program);
    const keepsWhatNoProgramCalls = name === optionThatNeeds.Inspector;
    expect([endOf(whole.build), endOf(trimmed.build)]).toEqual([
      wrote(),
      wrote(keepsWhatNoProgramCalls ? keptForCodeLoadedAtRunTime : ""),
    ]);
    // Two executables that are both whole would pass every comparison below.
    if (!keepsWhatNoProgramCalls)
      expect(statSync(programIn(trimmed.folder)).size).toBeLessThan(statSync(programIn(whole.folder)).size);
    const [inWhole, inTrimmed] = await Promise.all([startedToItsEnd(whole.folder), startedToItsEnd(trimmed.folder)]);
    expect(inWhole.stderr).not.toMatch(wasLeftOut);
    const ofWhole = { ran: inWhole, left: leftIn(whole.folder) };
    expect({ ran: inTrimmed, left: leftIn(trimmed.folder) }).toEqual(ofWhole);
    return ofWhole;
  }

  test("the options that change nothing in what a program prints work together", async () => {
    const forms = formsOf(obeyed);
    const quiet = await inRoot(async root => {
      const plain = await builtWith(root, "whole", "");
      expect(endOf(plain.build)).toEqual(wrote());
      const ran = await Promise.all(forms.map(([name, form]) => started(plain.folder, name, form)));
      return forms.filter((_, index) => Bun.deepEquals(ran[index], hello));
    });
    expect(quiet.length).toBeGreaterThan(80);
    // An option is written once in a list, and so is one of several that exclude each other: the second goes into the second list.
    const lists: string[][] = [];
    const seen = new Map<string, number>();
    for (const [option, form] of quiet) {
      const name = /^--use-\w+-ca$/.test(option) ? "--use-*-ca" : (/^--tls-m(in|ax)-/.exec(option)?.[0] ?? option);
      const list = seen.get(name) ?? 0;
      seen.set(name, list + 1);
      (lists[list] ??= []).push(form);
    }
    const ran = await Promise.allSettled(
      lists.map(list => inRoot(async root => (await worksLikeInTheUntrimmedExecutable(root, "", list.join(" "))).ran)),
    );
    expect(ran.map((result, index) => ({ list: lists[index], ...result }))).toEqual(
      lists.map(list => ({ list, status: "fulfilled", value: hello })),
    );
  });

  test.each(keptByTheBuild)("%s works, because the build keeps what it needs: %s", (name, form) =>
    inRoot(async root => {
      expect(await worksLikeInTheUntrimmedExecutable(root, name, form)).toEqual({
        // The Bun command line is one of these parts: with --help the executable prints what Bun prints.
        ran: name === optionThatNeeds.Tools ? await printedByBun(name, root) : hello,
        // The profiler is another: with --cpu-prof the executable writes the profile that the option names.
        left: name === optionThatNeeds.Profilers ? ["profiles", "profiles/a.cpuprofile"] : [],
      });
    }),
  );

  test.each(keptByUse)(
    "%s works even if the program never uses the client, because the build keeps it: %s",
    (name, form) =>
      inRoot(async root => {
        expect(await worksLikeInTheUntrimmedExecutable(root, name, form)).toEqual({ ran: hello, left: [] });
      }),
  );

  test.each(keptByUse)("%s works where the program uses that client: %s, %s", (name, form, program) =>
    inRoot(async root => {
      expect(await worksLikeInTheUntrimmedExecutable(root, name, form, program)).toEqual({
        ran: prints("hello world function\n"),
        left: [],
      });
    }),
  );

  test.each(keptByAllowing)("%s works, because the build keeps what it needs: %s", (name, form) =>
    inRoot(async root => {
      expect(await worksLikeInTheUntrimmedExecutable(root, name, form)).toEqual({ ran: hello, left: [] });
    }),
  );

  test.each(keptByAllowing)("%s works where compile.trim.allow lists that feature: %s, %s", (_name, form, allow) =>
    inRoot(async root => {
      const folder = laidOut(root, "trimmed");
      const { success, logs } = await builtAllowing(folder, allow, [form]);
      expect({ success, logs }).toEqual({ success: true, logs: [] });
      // The cases before these build the untrimmed executable of each of these options, start it, and hold it to the same words.
      expect({ ran: await startedToItsEnd(folder), left: leftIn(folder) }).toEqual({ ran: hello, left: [] });
    }),
  );

  test.each(formsOf(nameTheExecutable))("%s prints what the build of that executable printed: %s", (_name, form) =>
    inRoot(async root => {
      const [whole, trimmed] = await builtBothWaysWith(root, form);
      expect([endOf(whole.build), endOf(trimmed.build)]).toEqual([wrote(), wrote()]);
      const printed = await Promise.all([startedToItsEnd(whole.folder), startedToItsEnd(trimmed.folder)]);
      expect(printed).toEqual([printsTheIdOf(whole.build), printsTheIdOf(trimmed.build)]);
      // Each build has an id of its own.
      expect(printed[1].stdout).not.toBe(printed[0].stdout);
    }),
  );

  // A build that is refused writes no executable, so these cases run side by side.
  test.concurrent.each(firstOfEachName([ignoredWithAWarning, loadCode].flatMap(formsOf)))(
    "%s fails the build, with and without --trim, because the executable only runs code that was compiled into it: %s",
    (name, form) =>
      inRoot(async root => {
        const [whole, trimmed] = await builtBothWaysWith(root, form);
        const failure = {
          stdout: "",
          stderr: `error: --aot does not support ${longNames[name] ?? name} in --compile-exec-argv because the executable only runs code that was compiled into it\n`,
          exitCode: 1,
        };
        expect([whole.build, trimmed.build]).toEqual([failure, failure]);
        expect([whole.folder, trimmed.folder].map(folder => existsSync(programIn(folder)))).toEqual([false, false]);
      }),
  );
});
