// --compile --aot --trim: what an executable that only runs code that was compiled into it keeps, removes and says.
// What it says without --trim: ../aot/cli/admitted-code.test.ts.
import { describe, expect, test } from "bun:test";
import { bunEnv, isWindows, normalizeBunSnapshot } from "harness";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { run } from "../aot/harness/run";
import { inTurn, sharedBuilds, sizeOf, type Build } from "../aot/harness/shared-builds";
import { readRemovedFeatures } from "../aot/trimmed-against-whole/removed-features";
import {
  canTrim,
  describeBytesRemovedWith,
  featureOf,
  model,
  saysFeatureWasRemoved,
  withoutFeatures,
} from "./compile-trim-features";

const callsLate = (call: string) => `
    {
      const a = { run: () => ${call} };
      const b = { run: () => a.run() };
      const c = { run: () => b.run() };
      const d = { run: () => c.run() };
      const e = { run: () => d.run() };
      const f = { run: () => e.run() };
      const g = { run: () => f.run() };
      const h = { run: () => g.run() };
      setTimeout(() => queueMicrotask(() => Promise.resolve().then(() => console.log(h.run()))), 0);
    }
`;

const shared = sharedBuilds("compile-trim-runtime-compiled-code", {
  "tsconfig.json": `{ "compilerOptions": { "types": ["bun"] } }`,
  "hello.ts": `
    console.log("hello world");
    if (process.argv[2] === "options") console.log(JSON.stringify(process.execArgv));
  `,
  "reads-the-constructor-of-a-function.ts": `
    function made(): string {
      try {
        return "made " + (function () {}).constructor("return 1 + 1")();
      } catch (error) {
        return (error as { code?: string }).code + ": " + (error as Error).message;
      }
    }
    console.log(made());
    console.log(JSON.stringify(process.execArgv));
  `,
  "names-eval.ts": `
    console.log((0, eval)("1 + 1"), (function () {}).constructor("return 1 + 1")());
    console.log(JSON.stringify(process.execArgv));
  `,
  "calls-built-ins-late.ts": `
    const globals = globalThis as unknown as Record<string, unknown>;
    globals[process.argv[2] ?? "nothing"] = JSON.parse(process.argv[3] ?? "0");
    globals.held = Bun.escapeHTML;
    console.log(new Function("return typeof held")());
    ${callsLate(`Bun.escapeHTML("<late>")`)}
    globals.heldToo = Bun.deepEquals;
    const areEqual = Bun.deepEquals;
    const { stringWidth } = Bun;
    globals.alsoHeld = stringWidth;
    ${callsLate(`String(areEqual([1], [1])) + stringWidth("four")`)}
  `,
  "preloaded.js": `console.log("preloaded");`,
  "names-html-rewriter.ts": `
    const rewriter = new HTMLRewriter().on("p", {
      element(element: { setAttribute(name: string, value: string): unknown }) {
        element.setAttribute("class", "seen");
      },
    });
    console.log(await rewriter.transform(new Response("<p>hello</p>")).text());
  `,
  "catches-removed-features.ts": `
    for (const use of [() => Bun.color("red", "hex"), () => encodeURI("a b")]) {
      try {
        console.log(use());
      } catch (error) {
        console.log((error as { code?: string }).code + ": " + (error as Error).message);
      }
    }
    const name = process.argv[2];
    for (const load of [() => require(name), () => import(name)]) {
      try {
        console.log(typeof (await load()));
      } catch (error) {
        console.log((error as { code?: string }).code);
      }
    }
  `,
  "evaluates-and-requires.ts": `
    for (const evaluate of [() => new Function(""), () => eval("")]) {
      try {
        console.log(typeof evaluate());
      } catch (error) {
        console.log((error as Error).name);
      }
    }
    if (process.argv[2]) console.log(typeof require(process.argv[2]));
  `,
  "own.toml": `preload = ["./preloaded.js"]\n`,
  "preloads/bunfig.toml": `preload = ["./preloaded.js"]\n`,
  "preloads/preloaded.js": `console.log("preloaded");`,
  "installs/bunfig.toml": `[install]\nauto = "force"\n`,
});
const { folder } = shared;
const saysHello = { stdout: "hello world\n", stderr: "", exitCode: 0 };

/** `bun build --compile --aot <flags> <entry>`. The build says how much it trimmed, and only with --trim. */
async function build(entry: string, ...flags: string[]) {
  const built = await shared.build(entry, "--aot", ...flags);
  expect({ stdout: built.stdout, saysHowMuchItTrimmed: /\(\d+\.\d MB trimmed\)/.test(built.stdout) }).toEqual({
    stdout: built.stdout,
    saysHowMuchItTrimmed: flags.includes("--trim"),
  });
  return built;
}

/** A command as `run` takes it: its words, its folder, its environment. */
type Start = Parameters<typeof run>;

/**
 * Starts the commands side by side and gives what each says, in their order. They take turns like the builds: one child for each core at most.
 * macOS looks at a new executable when it first starts, one executable at a time. So the first start of an executable ends before its other
 * starts begin: it stands in that line once.
 * When `run` throws for one of the commands, the test has failed: none of the others begins after that.
 */
function started(...starts: Start[]) {
  const firstStarts = new Map<string, Promise<unknown>>();
  const failures: unknown[] = [];
  const startUnlessOneFailed = async (start: Start) => {
    if (failures.length) throw failures[0];
    try {
      return await run(...start);
    } catch (error) {
      failures.push(error);
      throw error;
    }
  };
  return Promise.all(
    starts.map(start => {
      const [executable] = start[0];
      const first = firstStarts.get(executable);
      const said = (first ?? Promise.resolve()).then(() => inTurn(() => startUnlessOneFailed(start)));
      if (!first) firstStarts.set(executable, said);
      return said;
    }),
  );
}

function removedFeaturesOf(executable: Build) {
  const removed = readRemovedFeatures(executable.file);
  if (removed === undefined) throw new Error(`${executable.name} has no list of removed features`);
  return model.features.filter(feature => removed.includes(feature.index)).map(feature => feature.name);
}

(canTrim && !unsupported ? describe.concurrent : describe.skip)(
  "--compile --aot: a program that never calls eval() or new Function() and loads no code at run time",
  () => {
    const cantBeUsed = "can't be used with this executable";
    const runsOnlyCompiledCode = `${cantBeUsed} because it only runs code that was compiled into it. Rebuild it with --compile-inspector to load other code`;
    const withoutEvaluation = "--disallow-code-generation-from-strings";

    test("a program that reads the constructor of a function can still run code from strings; with the interpreter forced out, the error says why", async () => {
      const [byUse, forced] = await Promise.all([
        build("reads-the-constructor-of-a-function.ts", "--trim"),
        build("reads-the-constructor-of-a-function.ts", "--trim", ...withoutFeatures(["Interpreter"])),
      ]);
      expect(await started([[byUse.executable], folder], [[forced.executable], folder])).toEqual([
        { stdout: "made 2\n[]\n", stderr: "", exitCode: 0 },
        {
          stdout:
            'ERR_FEATURE_REMOVED: Function was removed by --trim because your code never uses it by name. A name known only at run time, as in object[key]() or eval(text), does not count. To keep it, add "interpreter" to compile.trim.allow in Bun.build().\n' +
            "[]\n",
          stderr: "",
          exitCode: 0,
        },
      ]);
    });

    test.each([
      ["BUN_JSC_functionOverrides", isWindows ? "NUL" : "/dev/null"],
      ["BUN_JSC_validateBytecode", "true"],
    ])("without the interpreter, %s in the environment changes nothing", async (name, value) => {
      const [whole, trimmed] = await Promise.all([
        build("hello.ts", withoutEvaluation),
        build("hello.ts", withoutEvaluation, "--trim"),
      ]);
      expect(removedFeaturesOf(trimmed)).toContain("Interpreter");
      const env = { ...bunEnv, [name]: value };
      const saysItsOptions = { ...saysHello, stdout: `hello world\n["${withoutEvaluation}"]\n` };
      expect(
        await started([[whole.executable, "options"], folder, env], [[trimmed.executable, "options"], folder, env]),
      ).toEqual([saysItsOptions, saysItsOptions]);
    });

    test("--preload and --inspect in BUN_OPTIONS fail at startup, and BUN_INSPECT is ignored: all need --compile-inspector", async () => {
      const { executable } = await build("hello.ts", "--trim");
      const inAnEditor = {
        ...bunEnv,
        BUN_INSPECT: "ws://127.0.0.1:0/own",
        BUN_INSPECT_CONNECT_TO: "unix:///nowhere.sock",
      };
      expect(
        await started(
          [[executable], folder, { ...bunEnv, BUN_OPTIONS: "--preload ./preloaded.js" }],
          [[executable], folder, { ...bunEnv, BUN_OPTIONS: "--inspect=127.0.0.1:0" }],
          [[executable, "options"], folder, inAnEditor],
        ),
      ).toEqual([
        { stdout: "", stderr: `error: --preload ${runsOnlyCompiledCode}\n`, exitCode: 1 },
        { stdout: "", stderr: `error: --inspect ${cantBeUsed}. Rebuild it with --compile-inspector\n`, exitCode: 1 },
        { ...saysHello, stdout: "hello world\n[]\n" },
      ]);
    });

    test("built with --disallow-code-generation-from-strings, it starts no debugger either", async () => {
      const { executable } = await build("hello.ts", withoutEvaluation, "--trim");
      expect(
        await started(
          [[executable], folder, { ...bunEnv, BUN_INSPECT: "ws://127.0.0.1:0/trimmed" }],
          [[executable], folder, { ...bunEnv, BUN_INSPECT_CONNECT_TO: "unix:///nowhere.sock" }],
        ),
      ).toEqual([saysHello, saysHello]);
    });

    // Every option in each of its forms: compile-trim-bun-options.test.ts.
    test.each([
      ["--preload", "-r ./preloaded.js"],
      ["--eval", "--eval 1"],
      ["--import", "--smol --title=-r --import ./preloaded.js"],
    ])(
      "%s in %j fails at startup in BUN_OPTIONS and fails the build in --compile-exec-argv; as arguments it belongs to the program",
      async (option, options) => {
        const [hello, refused] = await Promise.all([
          build("hello.ts", "--trim"),
          shared.tryBuild("hello.ts", "--aot", "--trim", "--compile-exec-argv=" + options),
        ]);
        expect({
          stdout: refused.stdout,
          stderr: refused.stderr,
          exitCode: refused.exitCode,
          wroteAnExecutable: existsSync(refused.file),
        }).toEqual({
          stdout: "",
          stderr: `error: --aot does not support ${option} in --compile-exec-argv because the executable only runs code that was compiled into it\n`,
          exitCode: 1,
          wroteAnExecutable: false,
        });
        expect(
          await started(
            [[hello.executable], folder, { ...bunEnv, BUN_OPTIONS: options }],
            [[hello.executable, ...options.split(" ")], folder],
          ),
        ).toEqual([{ stdout: "", stderr: `error: ${option} ${runsOnlyCompiledCode}\n`, exitCode: 1 }, saysHello]);
      },
    );

    test("in a bunfig.toml that the executable was built to read, preload is ignored and install.auto fails at startup", async () => {
      const [readsIt, hello] = await Promise.all([
        build("hello.ts", "--trim", "--compile-autoload-bunfig"),
        build("hello.ts", "--trim"),
      ]);
      const [preloads, installs] = [join(folder, "preloads"), join(folder, "installs")];
      expect(
        await started(
          // The file may be there for `bun run`.
          [[readsIt.executable], preloads],
          [[readsIt.executable], installs],
          [[hello.executable], preloads],
          [[hello.executable], installs],
        ),
      ).toEqual([
        saysHello,
        {
          stdout: "",
          stderr: `error: "install.auto" in bunfig.toml ${cantBeUsed} because it doesn't include the Bun command line. Run bun instead\n`,
          exitCode: 1,
        },
        saysHello,
        saysHello,
      ]);
    });

    test("BUN_INSPECT_PRELOAD fails at startup, and a preload in the file that --config points to is ignored", async () => {
      const { executable } = await build("hello.ts", "--trim");
      const withEnv = (env: Record<string, string>): Start => [[executable], folder, { ...bunEnv, ...env }];
      expect(
        await started(
          withEnv({ BUN_OPTIONS: "--smol", BUN_INSPECT_PRELOAD: "./preloaded.js" }),
          withEnv({ BUN_OPTIONS: "--config=own.toml" }),
          withEnv({ BUN_INSPECT_PRELOAD: "./preloaded.js" }),
        ),
      ).toEqual([
        { stdout: "", stderr: `error: BUN_INSPECT_PRELOAD ${runsOnlyCompiledCode}\n`, exitCode: 1 },
        {
          ...saysHello,
          stderr: `warn: "preload" in own.toml is ignored by this executable because it only runs code that was compiled into it. Rebuild it with --compile-inspector to load other code\n`,
        },
        saysHello,
      ]);
    });

    test("a program that calls eval() can still run code from strings, and fails the same options: eval() runs text that the program made, not files that the compiler never saw", async () => {
      const { executable } = await build("names-eval.ts", "--trim");
      const refused = [
        ["--preload", "--preload ./preloaded.js"],
        ["--require", "--require ./preloaded.js"],
        ["--import", "--import ./preloaded.js"],
        ["--eval", "-e 1"],
        ["--print", "-p 1"],
      ];
      expect(
        await started(
          [[executable], folder],
          ...refused.map(([, options]): Start => [[executable], folder, { ...bunEnv, BUN_OPTIONS: options }]),
        ),
      ).toEqual([
        { stdout: "2 2\n[]\n", stderr: "", exitCode: 0 },
        ...refused.map(([option]) => ({
          stdout: "",
          stderr: `error: ${option} ${runsOnlyCompiledCode}\n`,
          exitCode: 1,
        })),
      ]);
    });

    test("a feature is kept when the program uses it and removed when it doesn't", async () => {
      const [trimmed, takenAway, hello] = await Promise.all([
        build("names-html-rewriter.ts", "--trim"),
        build("names-html-rewriter.ts", "--trim", ...withoutFeatures([featureOf("HTMLRewriter")])),
        build("hello.ts", "--trim"),
      ]);
      expect(removedFeaturesOf(trimmed)).not.toContain(featureOf("HTMLRewriter"));
      expect(removedFeaturesOf(hello)).toContain(featureOf("HTMLRewriter"));
      const saved = sizeOf(trimmed) - sizeOf(takenAway);
      // No machine that runs one of these lanes can be asked afterwards.
      if (saved < 65536) {
        const removed = readRemovedFeatures(takenAway.file) ?? [];
        console.error(`${saved} bytes saved\n${describeBytesRemovedWith(featureOf("HTMLRewriter"), removed)}`);
      }
      expect(saved).toBeGreaterThanOrEqual(65536);

      const [kept, asked, neverUsed] = await started(
        [[trimmed.executable], folder],
        [[takenAway.executable], folder],
        [[hello.executable], folder],
      );
      expect(kept).toEqual({ stdout: '<p class="seen">hello</p>\n', stderr: "", exitCode: 0 });
      expect({
        stderr: asked.stderr,
        saysSo: saysFeatureWasRemoved(asked.stderr, featureOf("HTMLRewriter")),
      }).toEqual({ stderr: asked.stderr, saysSo: true });
      expect(asked.stdout).toBe("");
      expect([70, 1]).toContain(asked.exitCode);
      expect(neverUsed).toEqual(saysHello);
    });

    test("the error for a removed feature says how to keep it: by compile.trim.allow if the feature has a public name, by using it otherwise; loading a removed built-in module fails like a package that is not installed", async () => {
      const catches = await build(
        "catches-removed-features.ts",
        "--trim",
        ...withoutFeatures([featureOf("Bun.color"), "URICoding", featureOf("bun:sqlite")]),
      );
      // The build follows a name that the program puts together out of constants, so the name comes from outside.
      expect(await run([catches.executable, "bun:sqlite"], folder)).toEqual({
        stdout:
          'ERR_FEATURE_REMOVED: Bun.color was removed by --trim because your code never uses it by name. A name known only at run time, as in object[key]() or eval(text), does not count. To keep it, add "color" to compile.trim.allow in Bun.build().\n' +
          "ERR_FEATURE_REMOVED: encodeURI was removed by --trim because your code never uses it by name. A name known only at run time, as in object[key]() or eval(text), does not count. To keep it, use it by name somewhere in your code.\n" +
          "MODULE_NOT_FOUND\nERR_MODULE_NOT_FOUND\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("a built-in that the program calls by name stays, also where any global may have been replaced and evaluated text holds the built-in long before the compiler comes to the call; so does one that the program reads by name into a variable and calls from another function", async () => {
      const { executable } = await build("calls-built-ins-late.ts", "--trim");
      expect(await run([executable], folder)).toEqual({
        stdout: "function\n&lt;late&gt;\ntrue4\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("with --disallow-code-generation-from-strings, calls to Function and eval and a dynamic require keep no unused feature, and the require of a built-in module that the program never imports fails like a package that is not installed", async () => {
      const evaluates = await build("evaluates-and-requires.ts", "--trim", withoutEvaluation);
      expect(removedFeaturesOf(evaluates)).toContain(featureOf("bun:sqlite"));
      const [alone, asked] = await started(
        [[evaluates.executable], folder],
        [[evaluates.executable, "bun:sqlite"], folder],
      );
      expect(alone).toEqual({ stdout: "EvalError\nEvalError\n", stderr: "", exitCode: 0 });
      expect(normalizeBunSnapshot(asked.stderr)).toMatchInlineSnapshot(`
        "error: Cannot load 'bun:sqlite': it isn't in this executable. Import it by name somewhere in your program to keep it. (bun compile differs from bun run here: https://bun.com/docs/compiler/compatibility)
         code: "MODULE_NOT_FOUND"
            at <anonymous> (file:NN:NN)

        Bun v<bun-version>"
      `);
      expect({ stdout: asked.stdout, exitCode: asked.exitCode }).toEqual({
        stdout: "EvalError\nEvalError\n",
        exitCode: 1,
      });
    });
  },
);
