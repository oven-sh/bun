// TEMPORARY, for one CI run. It times each step of compile-trim-exec-argv.test.ts on the lanes where that file is slow: every build, every
// start, and a few single steps by themselves. CI prints what a file says only where the file fails. So on macOS and Windows the first
// attempt prints the numbers and fails on purpose, and every later attempt skips everything. The next commit removes this file.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isCI, isMacOS, isPosix, isWindows } from "harness";
import { chmodSync, copyFileSync, existsSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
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
  spawned,
  started,
  wasLeftOut,
} from "./compile-trim-options";

// The first attempt leaves this file behind before it does anything else. Whatever becomes of that attempt, the next one skips.
// The harness takes every BUILDKITE variable out of the environment, so the file has one name, and counts for two hours.
const marker = join(import.meta.dir, ".compile-trim-exec-argv-probe.attempted");
const wants = process.env.PROBE_FAILS_ONCE !== undefined || (isCI && (isMacOS || isWindows));
const isLaterAttempt = wants && existsSync(marker) && Date.now() - statSync(marker).mtimeMs < 2 * 60 * 60 * 1000;
let failsOnce = false;
if (wants && !isLaterAttempt) {
  try {
    writeFileSync(marker, "");
    failsOnce = true;
  } catch {}
}
// A file has three minutes for each file beside it. On the Intel Macs the cases of one block have taken five.
const runsEveryBlock = !(isMacOS && process.arch === "x64");

const began = performance.now();
const now = () => Math.round(performance.now() - began);
type Child = { kind: string; cwd: string; at: number; wall: number; cpu: number; megabytes: number };
const children: Child[] = [];

const spawn = Bun.spawn;
// @ts-ignore
Bun.spawn = function (this: unknown, ...operands: any[]) {
  const options = Array.isArray(operands[0]) ? { cmd: operands[0], ...operands[1] } : operands[0];
  const row: Child = {
    kind: options.cmd[0] !== bunExe() ? "start" : options.cmd.includes("build") ? "build" : "bun",
    cwd: String(options.cwd ?? ""),
    at: now(),
    wall: -1,
    cpu: 0,
    megabytes: 0,
  };
  children.push(row);
  const child = spawn.apply(this, operands as any);
  child.exited.then(exitCode => {
    row.wall = now() - row.at;
    const used = child.resourceUsage();
    row.cpu = Math.round(Number(used?.cpuTime.total ?? 0) / 1000);
    if (row.kind === "build" && exitCode === 0 && existsSync(programIn(row.cwd)))
      row.megabytes = Math.round(statSync(programIn(row.cwd)).size / 1e6);
  });
  return child;
};
const build = Bun.build;
// @ts-ignore
Bun.build = async function (this: unknown, config: any) {
  const row: Child = { kind: "build", cwd: dirname(config.compile.outfile), at: now(), wall: -1, cpu: 0, megabytes: 0 };
  children.push(row);
  const result = await build.call(this, config);
  row.wall = now() - row.at;
  if (existsSync(programIn(row.cwd))) row.megabytes = Math.round(statSync(programIn(row.cwd)).size / 1e6);
  return result;
};

type Root = { block: string; test: string; root: string; entered: number; left: number };
const roots: Root[] = [];
const blocks: Record<string, { from: number; to: number }> = {};
function timedRoot<T>(block: string, work: (root: string) => Promise<T>): Promise<T> {
  return inFolderOfItsOwn("compile-trim-exec-argv", async root => {
    const row: Root = {
      block,
      test: (expect as any).getState?.().currentTestName ?? "",
      root,
      entered: now(),
      left: -1,
    };
    roots.push(row);
    try {
      return await work(root);
    } finally {
      row.left = now();
    }
  });
}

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

function after(block: string) {
  beforeAll(() => void (blocks[block] = { from: now(), to: -1 }));
  afterAll(() => void (blocks[block].to = now()));
  const inRoot = <T>(work: (root: string) => Promise<T>) => timedRoot(block, work);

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
}

function before(block: string) {
  beforeAll(() => void (blocks[block] = { from: now(), to: -1 }));
  afterAll(() => void (blocks[block].to = now()));
  const inRoot = <T>(work: (root: string) => Promise<T>) => timedRoot(block, work);

  async function builtWith(root: string, side: Side, form: string, program?: string) {
    const folder = laidOut(root, side);
    return { folder, build: await built(folder, side, form ? ["--compile-exec-argv=" + form] : [], program) };
  }
  const builtBothWaysWith = (root: string, form: string, program?: string) =>
    Promise.all([builtWith(root, "whole", form, program), builtWith(root, "trimmed", form, program)]);

  const worksLikeInTheUntrimmedExecutable = (name: string, form: string, program?: string) =>
    inRoot(async root => {
      const [whole, trimmed] = await builtBothWaysWith(root, form, program);
      expect([whole.build, trimmed.build]).toMatchObject([{ exitCode: 0 }, { exitCode: 0 }]);
      const [ran, ranTrimmed] = await Promise.all([started(whole.folder, name), started(trimmed.folder, name)]);
      expect(ran.stderr).not.toMatch(wasLeftOut);
      expect(ranTrimmed).toEqual(ran);
      return ran;
    });

  test("the options that change nothing in what a program prints work together", async () => {
    const quiet: (readonly [string, string])[] = [];
    await inRoot(async root => {
      const plain = await builtWith(root, "whole", "");
      expect(plain.build).toMatchObject({ exitCode: 0 });
      await Promise.all(
        formsOf(obeyed).map(async ([name, form]) => {
          if (Bun.deepEquals(await started(plain.folder, name, form), hello)) quiet.push([name, form]);
        }),
      );
    });
    expect(quiet.length).toBeGreaterThan(80);
    // An option is written once in a list, and so is one of several that exclude each other: the second goes into the second list.
    const lists: string[][] = [];
    const seen = new Map<string, number>();
    for (const [option, form] of formsOf(obeyed).filter(([, form]) => quiet.some(([, other]) => other === form))) {
      const name = /^--use-\w+-ca$/.test(option) ? "--use-*-ca" : (/^--tls-m(in|ax)-/.exec(option)?.[0] ?? option);
      const list = seen.get(name) ?? 0;
      seen.set(name, list + 1);
      (lists[list] ??= []).push(form);
    }
    const ran = await Promise.allSettled(lists.map(list => worksLikeInTheUntrimmedExecutable("", list.join(" "))));
    expect(ran.map((result, index) => ({ list: lists[index], ...result }))).toEqual(
      lists.map(list => ({ list, status: "fulfilled", value: hello })),
    );
  });

  const needed = Object.values(optionThatNeeds);
  test.each(
    firstOfEachName([obeyed, needRemovedFeatures, needTheBunCommandLine].flatMap(formsOf)).filter(([name]) =>
      needed.includes(name),
    ),
  )(
    "%s works, because the build keeps what it needs: %s",
    async (name, form) => void (await worksLikeInTheUntrimmedExecutable(name, form)),
  );

  test.each(firstOfEachName(formsByUse))(
    "%s works even if the program never uses the client, because the build keeps it: %s",
    async (name, form) => {
      await worksLikeInTheUntrimmedExecutable(name, form);
    },
  );

  test.each(firstOfEachName(formsByUse))(
    "%s works where the program uses that client: %s, %s",
    async (name, form, program) => {
      await worksLikeInTheUntrimmedExecutable(name, form, program);
    },
  );

  test.each(firstOfEachName(formsByAllowing))(
    "%s works, because the build keeps what it needs: %s",
    async (name, form) => {
      await worksLikeInTheUntrimmedExecutable(name, form);
    },
  );

  test.each(firstOfEachName(formsByAllowing))(
    "%s works where compile.trim.allow lists that feature: %s, %s",
    (name, form, allow) =>
      inRoot(async root => {
        const whole = await builtWith(root, "whole", form);
        expect(whole.build).toMatchObject({ exitCode: 0 });
        const folder = laidOut(root, "trimmed");
        await builtAllowing(folder, allow, [form]);
        expect(await started(folder, name)).toEqual(await started(whole.folder, name));
      }),
  );

  test.each(formsOf(nameTheExecutable))("%s prints what the build of that executable printed: %s", (name, form) =>
    inRoot(async root => {
      const [whole, trimmed] = await builtBothWaysWith(root, form);
      expect([whole.build, trimmed.build]).toMatchObject([{ exitCode: 0 }, { exitCode: 0 }]);
      expect([await started(whole.folder, name), await started(trimmed.folder, name)]).toEqual([
        printsTheIdOf(whole.build),
        printsTheIdOf(trimmed.build),
      ]);
    }),
  );

  test.each(firstOfEachName([ignoredWithAWarning, loadCode].flatMap(formsOf)))(
    "%s fails the build, with and without --trim, because the executable only runs code that was compiled into it: %s",
    (name, form) =>
      inRoot(async root => {
        const [whole, trimmed] = await builtBothWaysWith(root, form);
        const failure = {
          stderr: expect.stringContaining(
            `error: --aot does not support ${longNames[name] ?? name} in --compile-exec-argv because the executable only runs code that was compiled into it`,
          ),
          exitCode: 1,
        };
        expect([whole.build, trimmed.build]).toMatchObject([failure, failure]);
      }),
  );
}

// Nothing to find out on the other lanes: there the whole file is skipped.
const skips = !canTrim || !!unsupported || isLaterAttempt || !wants;
const block = skips ? describe.skip : describe;
block("after, first", () => after("after 1"));
if (runsEveryBlock) {
  block("before", () => before("before"));
  block("after, second", () => after("after 2"));
}

const single: string[] = [];
const timed = async (work: () => unknown) => {
  const from = performance.now();
  await work();
  return Math.round(performance.now() - from);
};
const several = async (count: number, work: () => unknown) => {
  const each: number[] = [];
  for (let index = 0; index < count; index++) each.push(await timed(work));
  return each.join(" ");
};
const said = (cmd: string[]) => {
  try {
    const { stdout, stderr } = Bun.spawnSync({ cmd, stdout: "pipe", stderr: "pipe" });
    return (stdout.toString() + stderr.toString()).trim().split(/\r?\n/).slice(0, 2).join(" / ") || "nothing";
  } catch (error) {
    return String(error).slice(0, 80);
  }
};
/** Seconds of processor time that the processes of the machine have used, by name. */
function processorTimeByName() {
  const byName = new Map<string, number>();
  const add = (name: string, seconds: number) => void byName.set(name, (byName.get(name) ?? 0) + seconds);
  try {
    if (isWindows) {
      const list = "Get-Process | ForEach-Object { $_.Name + '|' + $_.CPU }";
      const { stdout } = Bun.spawnSync({
        cmd: ["powershell", "-NoProfile", "-Command", list],
        stdout: "pipe",
        stderr: "ignore",
      });
      for (const line of stdout.toString().split(/\r?\n/)) {
        const [name, cpu] = line.split("|");
        if (name && cpu) add(name, Number(cpu.replace(",", ".")) || 0);
      }
    } else {
      const { stdout } = Bun.spawnSync({ cmd: ["ps", "-Axo", "time=,comm="], stdout: "pipe", stderr: "ignore" });
      for (const line of stdout.toString().split("\n")) {
        const [, days, hours, minutes, seconds, name] =
          /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(.*)$/.exec(line) ?? [];
        if (name) add(basename(name), (+(days ?? 0) * 24 + +(hours ?? 0)) * 3600 + +minutes * 60 + +seconds);
      }
    }
  } catch {}
  return byName;
}

block("single steps", () => {
  test("one at a time, with nothing else of this file under way", () =>
    inFolderOfItsOwn("compile-trim-exec-argv-probe", async root => {
      const [folder, copy] = [laidOut(root, "whole"), laidOut(root, "trimmed")];
      const plain = children.length;
      expect(await built(folder, "whole")).toMatchObject({ exitCode: 0 });
      const { wall, cpu, megabytes } = children[plain];
      single.push(`build of hello.ts without --trim: ${wall} ms, ${cpu} ms of processor time, ${megabytes} MB`);
      single.push(
        `its first start: ${await timed(() => started(folder, ""))} ms. 5 more: ${await several(5, () => started(folder, ""))}`,
      );
      const copied = await timed(() => copyFileSync(programIn(folder), programIn(copy)));
      single.push(
        `a copy of it (${copied} ms to copy): first start ${await timed(() => started(copy, ""))} ms. 3 more: ${await several(3, () => started(copy, ""))}`,
      );
      const version = () => inTurn(() => spawned([bunExe(), "--version"], folder, bunEnv, 60_000));
      single.push(`bun --version, 5 times: ${await several(5, version)}`);
      const refused = () => built(folder, "whole", ["--compile-exec-argv=--watch"]);
      single.push(`a build that is refused, 5 times: ${await several(5, refused)}`);
      if (isPosix) {
        writeFileSync(join(folder, "script.sh"), "#!/bin/sh\necho hi\n");
        chmodSync(join(folder, "script.sh"), 0o755);
        const script = () => inTurn(() => spawned([join(folder, "script.sh")], folder, bunEnv, 60_000));
        single.push(`a new shell script of two lines, 3 times: ${await several(3, script)}`);
      }
      const large = join(folder, "large");
      const bytes = Buffer.alloc(100 * 1024 * 1024, 1);
      single.push(
        `100 MB written to a new file that is no executable: ${await timed(() => Bun.write(large, bytes))} ms`,
      );
      rmSync(large);
      const trimmed = children.length;
      expect(await built(copy, "trimmed")).toMatchObject({ exitCode: 0 });
      const small = children[trimmed];
      single.push(
        `build of hello.ts with --trim: ${small.wall} ms, ${small.cpu} ms of processor time, ${small.megabytes} MB. Its first start: ${await timed(() => started(copy, ""))} ms. 3 more: ${await several(3, () => started(copy, ""))}`,
      );

      // Who works while a new executable starts for the first time: six more, one after the other.
      const usedBefore = processorTimeByName();
      const [builds, starts]: number[][] = [[], []];
      for (let index = 0; index < 6; index++) {
        const more = laidOut(join(root, String(index)), "whole");
        builds.push(await timed(() => built(more, "whole")));
        starts.push(await timed(() => started(more, "")));
      }
      const usedAfter = processorTimeByName();
      const grew = [...usedAfter]
        .map(([name, seconds]) => [name, seconds - (usedBefore.get(name) ?? 0)] as const)
        .filter(
          ([name, seconds]) => seconds >= 0.05 && !/^(bun|bun-profile|program|node|ps|powershell)(\.exe)?$/i.test(name),
        )
        .sort(([, one], [, other]) => other - one)
        .slice(0, 10);
      single.push(
        `6 more builds without --trim, one after the other: ${builds.join(" ")} ms. The first start of each: ${starts.join(" ")} ms`,
      );
      single.push(
        `processor time of other processes of the machine meanwhile, in seconds: ${grew.map(([name, seconds]) => `${name} ${seconds.toFixed(2)}`).join(", ") || "none above 0.05"}`,
      );
      if (isMacOS) {
        single.push(
          `macOS ${said(["sw_vers", "-productVersion"])}, ${said(["sysctl", "-n", "hw.model"])}, ${said(["sysctl", "-n", "machdep.cpu.brand_string"])}`,
        );
        single.push(
          `spctl --status: ${said(["spctl", "--status"])}. csrutil status: ${said(["csrutil", "status"])}. DevToolsSecurity -status: ${said(["DevToolsSecurity", "-status"])}`,
        );
        single.push(
          `codesign -dv of an executable that was built here: ${said(["codesign", "-dv", programIn(folder)]).replaceAll(root, "<root>")}`,
        );
      }
      if (isWindows) {
        const status =
          "$s = Get-MpComputerStatus; 'RealTimeProtectionEnabled=' + $s.RealTimeProtectionEnabled + ' AntivirusEnabled=' + $s.AntivirusEnabled";
        single.push(`Windows Defender: ${said(["powershell", "-NoProfile", "-Command", status])}`);
      }
    }));
});

function report() {
  const lines = [
    `PROBE ${process.platform} ${process.arch}, ${availableParallelism()} processors, ${hostname()}, bun ${Bun.revision.slice(0, 9)}, the whole file so far: ${now()} ms`,
    "blocks: " +
      Object.entries(blocks)
        .map(([name, { from, to }]) => `${name} ${to - from} ms`)
        .join(", "),
  ];
  const of = (root: Root) => children.filter(child => child.cwd.startsWith(root.root));
  const spread = (values: number[]) => {
    const sorted = values.toSorted((one, other) => one - other);
    return `${sorted[0]}/${sorted[sorted.length >> 1]}/${sorted[Math.floor(sorted.length * 0.9)]}/${sorted.at(-1)}`;
  };
  const short = (name: string) =>
    name
      .replace(/^(after, first|before|after, second) /, "")
      .replace(/, because .*?(:|$)/, "$1")
      .slice(0, 64);
  const isRefused = (root: Root) =>
    of(root).length > 0 && of(root).every(child => child.kind === "build" && child.megabytes === 0);
  for (const name of Object.keys(blocks)) {
    const ofBlock = roots.filter(root => root.block === name);
    const refused = ofBlock.filter(isRefused);
    const others = ofBlock.filter(root => !refused.includes(root));
    if (name !== "after 1") {
      lines.push(`${name}, each case in ms: ` + others.map(root => root.left - root.entered).join(" "));
    } else {
      for (const root of others) {
        const parts = [`${root.left - root.entered} ms`];
        const mine = of(root);
        for (const child of mine.filter(child => child.kind === "build"))
          parts.push(`build ${basename(child.cwd)} ${child.wall} ms (${child.cpu} cpu) ${child.megabytes} MB`);
        const starts = mine.filter(child => child.kind === "start");
        if (starts.length <= 4) for (const child of starts) parts.push(`start ${basename(child.cwd)} ${child.wall} ms`);
        else {
          const to = Math.max(...starts.map(child => child.at + child.wall));
          parts.push(
            `${starts.length} starts in ${to - starts[0].at} ms, each min/median/p90/max ${spread(starts.map(child => child.wall))} ms, first ${starts[0].wall} ms, ${starts.reduce((sum, child) => sum + child.cpu, 0)} cpu`,
          );
        }
        for (const child of mine.filter(child => child.kind === "bun")) parts.push(`bun ${child.wall} ms`);
        lines.push(`${short(root.test)} | ${parts.join(" | ")}`);
      }
    }
    if (refused.length) {
      const builds = refused.flatMap(of);
      lines.push(
        `${name}, ${refused.length} refused cases: ${Math.max(...refused.map(root => root.left)) - Math.min(...refused.map(root => root.entered))} ms in all, each build min/median/p90/max ${spread(builds.map(child => child.wall))} ms`,
      );
    }
  }
  return [...lines, ...single.map(line => "single: " + line)].join("\n");
}

test.skipIf(skips)("the numbers", () => {
  console.error(report());
  if (failsOnce)
    throw new Error(
      "The numbers are above. The first attempt of this probe fails on purpose: CI prints nothing of a file that passes.",
    );
});
