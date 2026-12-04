// One parser reads BUN_OPTIONS and --compile-exec-argv, and compile-trim-bun-options.test.ts takes every form of every option through it.
// Here is what the build alone does: it reads --compile-exec-argv, keeps what each option needs, and refuses what no executable can do.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import "../aot/harness/real-executables";
import { inTurn } from "../aot/harness/shared-builds";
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

type Build = Awaited<ReturnType<typeof built>>;
type Start = Awaited<ReturnType<typeof started>>;

/** What an executable says that prints `stdout` and ends by itself. */
const prints = (stdout: string): Start => ({ stdout, stderr: "", exitCode: 0 });
const hello = prints("hello world\n");

/** What a build warns of, in words, and how it ends. */
const endOf = ({ stderr, exitCode }: Build) => ({ warns: stderr.trim().split(/\s+/).join(" "), exitCode });
/** The end of a build that wrote its executable. */
const succeeded = (warns = "") => ({ warns, exitCode: 0 });
// An executable with the inspector runs code that no build has seen. --trim keeps for it what the program never calls, and says so.
const keptForCodeLoadedAtRunTime =
  "trim kept APIs your code doesn't call: a build option lets the executable load code at run time";

const sizeOfProgramIn = (folder: string) => statSync(join(folder, isWindows ? "program.exe" : "program")).size;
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
});

(!canTrim || unsupported ? describe.skip : describe.concurrent)("--compile-exec-argv with --trim", () => {
  /**
   * The folder of one test. It goes when the test ends, and its executables with it: 26 to 128 MB each, 39 in this file.
   * Kept to the end of the file they are 2.7 GB that no disk has written yet. On a CI lane the disk takes 125 MB a
   * second, and once a gigabyte waits for it, every build waits too. An executable that is gone after a second or two
   * is never written.
   */
  function ownFolder() {
    const dir = tempDir("compile-trim-exec-argv", {});
    return { root: realpathSync(String(dir)), [Symbol.asyncDispose]: () => dir[Symbol.asyncDispose]() };
  }

  async function builtWith(root: string, side: Side, form: string, program?: string) {
    const folder = laidOut(root, side);
    return { folder, build: await built(folder, side, form ? ["--compile-exec-argv=" + form] : [], program) };
  }
  const builtBothWaysWith = (root: string, form: string, program?: string) =>
    Promise.all([builtWith(root, "whole", form, program), builtWith(root, "trimmed", form, program)]);
  /**
   * Starts the executable of `folder` and waits for its end. `started` takes the name of the option as well: two seconds
   * after its first words it ends an executable whose option waits for a server. No executable of this file waits. Since
   * #49197 one with --redis-preconnect tries once to connect and ends whatever comes of it, and a start that is only
   * slow to end must not be taken for one that waits.
   */
  const startedToItsEnd = (folder: string) => started(folder, "");
  /** What the Bun under test prints for `option`, read as `started` reads what an executable prints. */
  const printedByBun = (option: string, folder: string) =>
    inTurn(() => spawned([bunExe(), option], folder, { ...bunEnv, BUN_OPTIONS: undefined }, 60_000));

  /**
   * What the untrimmed executable does: what it prints, and what it leaves in its folder. The trimmed one does the same.
   * CI lets only a few tests of this file run side by side (`--max-concurrency` in scripts/runner.node.ts), and a test
   * keeps its place while it waits. So its two builds run at the same time, and then its two executables.
   */
  async function worksLikeInTheUntrimmedExecutable(root: string, name: string, form: string, program?: string) {
    const [whole, trimmed] = await builtBothWaysWith(root, form, program);
    const keepsWhatNoProgramCalls = name === optionThatNeeds.Inspector;
    expect([endOf(whole.build), endOf(trimmed.build)]).toEqual([
      succeeded(),
      succeeded(keepsWhatNoProgramCalls ? keptForCodeLoadedAtRunTime : ""),
    ]);
    // Two executables that are both whole would pass every comparison below.
    if (!keepsWhatNoProgramCalls) expect(sizeOfProgramIn(trimmed.folder)).toBeLessThan(sizeOfProgramIn(whole.folder));
    const [inWhole, inTrimmed] = await Promise.all([startedToItsEnd(whole.folder), startedToItsEnd(trimmed.folder)]);
    expect(inWhole.stderr).not.toMatch(wasLeftOut);
    const [ofWhole, ofTrimmed] = [
      { ran: inWhole, left: leftIn(whole.folder) },
      { ran: inTrimmed, left: leftIn(trimmed.folder) },
    ];
    expect(ofTrimmed).toEqual(ofWhole);
    return ofWhole;
  }

  test("the options that change nothing in what a program prints work together", async () => {
    const forms = formsOf(obeyed);
    let quiet: typeof forms;
    {
      await using own = ownFolder();
      const plain = await builtWith(own.root, "whole", "");
      expect(endOf(plain.build)).toEqual(succeeded());
      const ran = await Promise.all(forms.map(([name, form]) => started(plain.folder, name, form)));
      quiet = forms.filter((_, index) => Bun.deepEquals(ran[index], hello));
    }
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
    // One list after the other: the test holds the two executables of one list at a time.
    for (const list of lists) {
      await using own = ownFolder();
      const { ran } = await worksLikeInTheUntrimmedExecutable(own.root, "", list.join(" "));
      expect({ list, ...ran }).toEqual({ list, ...hello });
    }
  });

  const needed = Object.values(optionThatNeeds);
  test.each(
    firstOfEachName([obeyed, needRemovedFeatures, needTheBunCommandLine].flatMap(formsOf)).filter(([name]) =>
      needed.includes(name),
    ),
  )("%s works, because the build keeps what it needs: %s", async (name, form) => {
    await using own = ownFolder();
    expect(await worksLikeInTheUntrimmedExecutable(own.root, name, form)).toEqual({
      // The Bun command line is one of these parts: with --help the executable prints what Bun prints.
      ran: name === "--help" ? await printedByBun(name, own.root) : hello,
      // The profiler is another: with --cpu-prof the executable writes the profile that the option names.
      left: name === "--cpu-prof" ? ["profiles", "profiles/a.cpuprofile"] : [],
    });
  });

  test.each(firstOfEachName(formsByUse))(
    "%s works even if the program never uses the client, because the build keeps it: %s",
    async (name, form) => {
      await using own = ownFolder();
      expect(await worksLikeInTheUntrimmedExecutable(own.root, name, form)).toEqual({ ran: hello, left: [] });
    },
  );

  test.each(firstOfEachName(formsByUse))(
    "%s works where the program uses that client: %s, %s",
    async (name, form, program) => {
      await using own = ownFolder();
      expect(await worksLikeInTheUntrimmedExecutable(own.root, name, form, program)).toEqual({
        ran: prints("hello world function\n"),
        left: [],
      });
    },
  );

  test.each(firstOfEachName(formsByAllowing))(
    "%s works, because the build keeps what it needs: %s",
    async (name, form) => {
      await using own = ownFolder();
      expect(await worksLikeInTheUntrimmedExecutable(own.root, name, form)).toEqual({ ran: hello, left: [] });
    },
  );

  test.each(firstOfEachName(formsByAllowing))(
    "%s works where compile.trim.allow lists that feature: %s, %s",
    async (_name, form, allow) => {
      await using own = ownFolder();
      const folder = laidOut(own.root, "trimmed");
      // Bun.build() rejects where a build fails. One that ends has only this left to show: it warned of nothing.
      expect((await builtAllowing(folder, allow, [form])).logs).toEqual([]);
      // What the untrimmed executable of this option prints: the test above builds and starts it.
      expect({ ran: await startedToItsEnd(folder), left: leftIn(folder) }).toEqual({ ran: hello, left: [] });
    },
  );

  test.each(formsOf(nameTheExecutable))(
    "%s prints what the build of that executable printed: %s",
    async (_name, form) => {
      await using own = ownFolder();
      const [whole, trimmed] = await builtBothWaysWith(own.root, form);
      expect([endOf(whole.build), endOf(trimmed.build)]).toEqual([succeeded(), succeeded()]);
      const printed = await Promise.all([startedToItsEnd(whole.folder), startedToItsEnd(trimmed.folder)]);
      expect(printed).toEqual([printsTheIdOf(whole.build), printsTheIdOf(trimmed.build)]);
      // Each build has an id of its own.
      expect(printed[1].stdout).not.toBe(printed[0].stdout);
    },
  );

  test.each(firstOfEachName([ignoredWithAWarning, loadCode].flatMap(formsOf)))(
    "%s fails the build, with and without --trim, because the executable only runs code that was compiled into it: %s",
    async (name, form) => {
      await using own = ownFolder();
      const [whole, trimmed] = await builtBothWaysWith(own.root, form);
      const failure = {
        stdout: "",
        stderr: `error: --aot does not support ${longNames[name] ?? name} in --compile-exec-argv because the executable only runs code that was compiled into it\n`,
        exitCode: 1,
      };
      expect([whole.build, trimmed.build]).toEqual([failure, failure]);
    },
  );
});
