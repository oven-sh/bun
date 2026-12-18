// Options at startup and --trim. With --aot, every option in each of its forms: compile-trim-bun-options.test.ts.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { unsupported } from "../aot/harness/compiler";
import { run } from "../aot/harness/run";
import { inTurn, sharedBuilds, type Build } from "../aot/harness/shared-builds";
import { readRemovedFeatures } from "../aot/trimmed-against-whole/removed-features";
import { canTrim, featureOf, model } from "./compile-trim-features";

const { folder, build, buildWith } = sharedBuilds("compile-trim-runtime-options", {
  "tsconfig.json": `{ "compilerOptions": { "types": ["bun"] } }`,
  "hello.ts": `
    console.log("hello world");
    if (process.argv[2] === "options") console.log(JSON.stringify(process.execArgv));
  `,
  "names-eval.ts": `console.log((0, eval)("1 + 1"));`,
  "calls-fetch.ts": `console.log(typeof fetch);\nif (process.argv.length > 9) await fetch(process.argv[9]);`,
  "api.ts": `
    for (const execArgv of JSON.parse(process.argv[2])) {
      try {
        const { success, logs } = await Bun.build({ entrypoints: ["hello.ts"], compile: { outfile: "built-by-api", trim: true, execArgv } });
        console.log(JSON.stringify({ execArgv, success, logs: logs.map(String) }));
      } catch (error) {
        console.log((error as Error).name + ": " + (error as Error).message);
      }
    }
  `,
});

const wasRemoved = "can't be used with this executable because --trim removed the feature it needs";
const hasNoCommandLine =
  "can't be used with this executable because it doesn't include the Bun command line. Run bun instead";
const needNothing = [
  ["--stack-trace-limit", "--stack-trace-limit=3"],
  ["--stack-trace-limit", "--stack-trace-limit 3"],
  ["--stack-trace-limited", "--stack-trace-limited"],
  ["--trace-env-native-stack", "--trace-env-native-stack"],
];
const needEveryRuntimeFeature = [
  ["--trace-env", "--trace-env"],
  ["--trace-env-js-stack", "--trace-env-js-stack"],
  ["--trace-exit", "--trace-exit"],
  ["--trace-exits", "--trace-exits=1"],
  ["--trace-events-enabled", "--trace-events-enabled"],
  ["--trace-event-categories", "--trace-event-categories=node"],
  ["--trace-event-categories", "--trace-event-categories node"],
  ["--trace-event-file-pattern", "--trace-event-file-pattern=trace.log"],
  ["--sql-preconnect", "--sql-preconnect"],
];
const needTheCli = [
  ["--help", "--help"],
  ["--help", "-h"],
  ["--help", "-bh"],
  ["--aot-allow-code-from-disk", "--aot-allow-code-from-disk"],
  ["--aot-allow-code-from-disk", "--aot --aot-allow-code-from-disk"],
  ["--install", "--install=disable --install=force"],
  ["--help", "--smol --title=-h --help"],
];
const needAFeature = [...needEveryRuntimeFeature, ...needTheCli];
const optionsOf = (rows: string[][]) => rows.map(([, options]) => options);
// Nothing has to listen there: an executable prints the same whether the connection is made or refused.
const preconnectsFetch = "--fetch-preconnect=http://127.0.0.1:9";
const packageChosenAtRandom = /^( +(?:x|add|remove|update|info|why|create) +)\S+ +/gm;
const saysHello = { stdout: "hello world\n", stderr: "", exitCode: 0 };
/** In its turn, as a build: a test asks for all of its starts at once. */
const started = (cmd: string[], env: Record<string, string | undefined> = bunEnv) =>
  inTurn(() => run(cmd, folder, env));
const startedWith = async (executable: Build, options: string) => ({
  options,
  ...(await started([executable.executable], { ...bunEnv, BUN_OPTIONS: options })),
});
const startedWithEach = (executable: Build, all: string[]) =>
  Promise.all(all.map(options => startedWith(executable, options)));

function removedFeaturesOf(executable: Build) {
  const removed = readRemovedFeatures(executable.file);
  if (removed === undefined) throw new Error(`${executable.name} has no list of removed features`);
  return model.features.filter(feature => removed.includes(feature.index)).map(feature => feature.name);
}

(canTrim ? describe.concurrent : describe.skip)("--trim keeps what an option in --compile-exec-argv needs", () => {
  async function behavesLikeUntrimmed(command: string[], options: string) {
    const [untrimmed, trimmed] = await Promise.all([
      buildWith(command, "hello.ts", "--compile-exec-argv=" + options),
      buildWith(command, "hello.ts", "--compile-exec-argv=" + options, "--trim"),
    ]);
    const said = async ({ executable }: Build) => {
      const { stdout, ...rest } = await started([executable, "options"]);
      return { stdout: stdout.replace(packageChosenAtRandom, "$1<package> "), ...rest };
    };
    const [saidUntrimmed, saidTrimmed] = await Promise.all([said(untrimmed), said(trimmed)]);
    expect(saidTrimmed).toEqual(saidUntrimmed);
    return saidUntrimmed;
  }
  // hello.ts prints the words of --compile-exec-argv, one each.
  const runsTheProgram = (options: string) => ({
    stdout: `hello world\n${JSON.stringify(options.split(" "))}\n`,
    exitCode: 0,
  });
  const printsTheHelp = () => ({ stdout: expect.stringContaining("Usage:"), exitCode: 0 });

  // One for each thing that an option can need. The build reads the words as an executable reads BUN_OPTIONS, where every form is tried.
  // The last column is what the untrimmed executable has to do. A Bun without the compiler is not held to what it makes of the compiler's options.
  test.each([
    ["nothing", "--stack-trace-limit=3", runsTheProgram],
    ["every runtime feature", "--trace-exit", runsTheProgram],
    ["a client", "--sql-preconnect", runsTheProgram],
    ["nothing that an executable has", "--check --aot --install=disable", unsupported ? undefined : runsTheProgram],
    ["the compiler", "--debug-aot", unsupported ? undefined : runsTheProgram],
    ["the command line", "--smol --title=-h --help", printsTheHelp],
  ])("it needs %s: %j: the executable behaves like the untrimmed one", async (_, options, does) => {
    const said = await behavesLikeUntrimmed(["build", "--compile"], options);
    if (does) expect(said).toMatchObject(does(options));
  });

  test.skipIf(!!unsupported)("bun compile --trim keeps it too", async () => {
    const options = "--sql-preconnect";
    expect(await behavesLikeUntrimmed(["compile"], options)).toMatchObject(runsTheProgram(options));
  });

  test("Bun.build accepts the same options", async () => {
    const lists = [["--sql-preconnect"], ["--smol", "--title=-h", "--help"]];
    expect(await inTurn(() => run([bunExe(), "api.ts", JSON.stringify(lists)], folder))).toEqual({
      stdout: lists.map(execArgv => JSON.stringify({ execArgv, success: true, logs: [] }) + "\n").join(""),
      stderr: "",
      exitCode: 0,
    });
  });
});

(canTrim && !unsupported ? describe.concurrent : describe.skip)(
  "--trim keeps the client that a preconnect option in --compile-exec-argv needs, even if the program never uses it",
  () => {
    test.each([
      [preconnectsFetch, "fetch"],
      ["--smol --redis-preconnect", "Bun.RedisClient"],
    ])("%s", async (options, builtin) => {
      const [withoutOption, withOption] = await Promise.all([
        build("hello.ts", "--aot", "--trim"),
        build("hello.ts", "--aot", "--trim", "--compile-exec-argv=" + options),
      ]);
      expect(removedFeaturesOf(withoutOption)).toContain(featureOf(builtin));
      expect(removedFeaturesOf(withOption)).not.toContain(featureOf(builtin));
    });

    test("an executable built with --fetch-preconnect in --compile-exec-argv runs", async () => {
      const said = await Promise.all(
        [[], ["--aot"]].map(async flags => {
          const hello = await build("hello.ts", ...flags, "--trim", "--compile-exec-argv=" + preconnectsFetch);
          return await started([hello.executable]);
        }),
      );
      expect(said).toEqual([saysHello, saysHello]);
    });
  },
);

(canTrim ? describe.concurrent : describe.skip)("an executable built with --trim", () => {
  for (const flags of [[], ["--aot"]]) {
    const how = ["--compile", ...flags].join(" ");
    const isAot = flags.length > 0;
    const ignored = isAot ? needEveryRuntimeFeature.filter(([option]) => option.startsWith("--trace-")) : [];
    const rejected = isAot ? needAFeature.filter(row => !ignored.includes(row)) : needTheCli;

    test.skipIf(isAot && !!unsupported)(
      `${how}: rejects options in BUN_OPTIONS that need a removed feature`,
      async () => {
        const [hello, namesEval] = await Promise.all([
          build("hello.ts", ...flags, "--trim"),
          build("names-eval.ts", ...flags, "--trim"),
        ]);
        const accepted = [
          ...optionsOf(needNothing),
          "--check",
          "--aot",
          "--install=disable",
          "--install disable",
          "--install=auto",
          "--title=--help",
          "--title --help",
          "--title -h",
          "--trace-warnings",
          "--trace-deprecation",
          "--sql-preconnecting",
          "positional --help",
        ];
        const [rejectedByHello, rejectedByNamesEval, ignoredByHello, acceptedByHello, givenAsArguments] =
          await Promise.all([
            startedWithEach(hello, optionsOf(rejected)),
            startedWithEach(namesEval, optionsOf(rejected)),
            startedWithEach(hello, optionsOf(ignored)),
            startedWithEach(hello, accepted),
            started([hello.executable, ...needAFeature.flatMap(([, options]) => options.split(" "))]),
          ]);
        const refused = rejected.map(([option, options]) => {
          const reason = needTheCli.some(([, theirs]) => theirs === options) ? hasNoCommandLine : wasRemoved;
          return { options, stdout: "", stderr: `error: ${option} ${reason}\n`, exitCode: 1 };
        });
        expect(rejectedByHello).toEqual(refused);
        expect(rejectedByNamesEval).toEqual(refused);
        expect(ignoredByHello).toEqual(
          ignored.map(([option, options]) => {
            const stderr = `warn: ${option} is ignored by this executable because it only runs code that was compiled into it. Rebuild it with --compile-inspector to load other code\n`;
            return { options, ...saysHello, stderr };
          }),
        );
        expect(acceptedByHello).toEqual(accepted.map(options => ({ options, ...saysHello })));
        expect(givenAsArguments).toEqual(saysHello);
      },
    );

    if (!isAot)
      test(`${how}: keeps every runtime feature, so options in BUN_OPTIONS that need them work like in the untrimmed executable`, async () => {
        const all = optionsOf(needEveryRuntimeFeature);
        const [untrimmed, trimmed] = await Promise.all([build("hello.ts"), build("hello.ts", "--trim")]);
        const [saidUntrimmed, saidTrimmed] = await Promise.all([
          startedWithEach(untrimmed, all),
          startedWithEach(trimmed, all),
        ]);
        // What an option traces goes to stderr, and the trimmed executable has to trace the same.
        expect(saidUntrimmed).toMatchObject(all.map(options => ({ options, stdout: "hello world\n", exitCode: 0 })));
        expect(saidTrimmed).toEqual(saidUntrimmed);
      });

    test.skipIf(isAot && !!unsupported)(
      `${how}: accepts --fetch-preconnect if fetch was kept, and rejects it if fetch was removed`,
      async () => {
        const programs = [
          ["hello", "hello world\n"],
          ["names-eval", "2\n"],
          ["calls-fetch", "function\n"],
        ];
        const said = await Promise.all(
          programs.map(async ([program]) => ({
            program,
            ...(await startedWith(await build(`${program}.ts`, ...flags, "--trim"), preconnectsFetch)),
          })),
        );
        expect(said).toEqual(
          programs.map(([program, prints]) => {
            const removesFetch = program !== "calls-fetch" && isAot;
            return {
              program,
              options: preconnectsFetch,
              ...(removesFetch
                ? { stdout: "", stderr: `error: --fetch-preconnect ${wasRemoved}\n`, exitCode: 1 }
                : { stdout: prints, stderr: "", exitCode: 0 }),
            };
          }),
        );
      },
    );

    test.skipIf(isAot && !!unsupported)(
      `${how}: reports an unknown option in BUN_OPTIONS without printing the CLI help`,
      async () => {
        const unknown = [
          ["-Z", "error: Invalid Argument '-Z'\n"],
          ["--title", "error: The argument '--title' requires a value but none was supplied.\n"],
          ["--smol=1", "error: The argument '--smol' does not take a value.\n"],
          ["--help=1", "error: The argument '--help' does not take a value.\n"],
          ["-bZ", "error: Invalid Argument '-Z'\n"],
        ];
        const all = unknown.map(([options]) => options);
        const [whole, trimmed] = await Promise.all([
          build("hello.ts", ...flags),
          build("hello.ts", ...flags, "--trim"),
        ]);
        const [saidWhole, saidTrimmed] = await Promise.all([
          startedWithEach(whole, all),
          startedWithEach(trimmed, all),
        ]);
        expect(saidWhole).toEqual(
          unknown.map(([options, stderr]) => ({
            options,
            stdout: isAot ? "" : expect.stringContaining("Usage:"),
            stderr,
            exitCode: 1,
          })),
        );
        expect(saidTrimmed).toEqual(saidWhole.map(said => ({ ...said, stdout: "" })));
      },
    );
  }
});
