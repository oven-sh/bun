// dlopen, linkSymbols and CFunction of bun:ffi hand what they load no napi_env and no napi_value. For such a library --trim keeps what addons link against and
// regular expressions, and no locale: not what evaluated text could name, which it keeps for a native addon.
// A library can find the engine by itself all the same: Bun exports the symbols of V8 to native addons, and v8::Isolate::GetCurrent() asks for no handle.
// ./ffi-libraries/finds-the-engine.c does that. What it calls there is refused with an error that the program catches, and a locale that was removed ends the process.
// `allow: ["native-addons"]` takes the library for a native addon, and the build keeps for it what it keeps for one.
// ./ffi-libraries/runs-on-the-loop.c uses the libuv symbols that Bun exports to addons. They stay in every program that uses bun:ffi.
import { expect } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import { join, resolve } from "path";
import { canTrim, tempDirForAotBuilds } from "../bundler/compile-trim-features";
import { built, slot, spawned } from "./harness/commands";
import { afterAll } from "./harness/default-timeout";
import { run } from "./harness/run";
import { beforeAll, describe, test } from "./supported";

const systemCC = process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
const sources = join(import.meta.dir, "ffi-libraries");

const asksTheLibrary = `// @ts-nocheck
import { dlopen } from "bun:ffi";
const library = dlopen("./finds-the-engine.so", { call_global: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "i32" } });
const encoder = new TextEncoder();
const text = value => (value === undefined ? null : encoder.encode(value + "\\0"));
function ask(path, receiver, first, second) {
  let outcome;
  try {
    const answer = library.symbols.call_global(text(path), text(receiver), text(first), text(second));
    outcome = answer === 1 ? "returned" : "answered " + answer;
  } catch (error) {
    outcome = "threw " + error.name + (error.code ? " " + error.code : "");
  }
  console.log(path + ": " + outcome);
}
`;
const callsTheEngine = `${asksTheLibrary}
ask("eval", undefined, "globalThis.ran = 1");
ask("Function", undefined, "globalThis.ran = 1");
ask("JSON.parse", undefined, "[1]");
ask("encodeURIComponent", undefined, "a b");
ask("String.prototype.normalize", "abc");
ask("RegExp", undefined, "a+");
ask("String.prototype.match", "abc", "b");
console.log("ran: " + globalThis.ran);
`;
const asksForAnotherLocale = `${asksTheLibrary}
console.log("a".localeCompare("b", "en"));
ask("String.prototype.localeCompare", "a", "b", "en");
ask("String.prototype.localeCompare", "a", "b", "de");
`;
const runsOnTheLoop = `// @ts-nocheck
import { dlopen } from "bun:ffi";
const library = dlopen("./runs-on-the-loop.so", {
  start: { args: [], returns: "i32" },
  timers_fired: { args: [], returns: "i32" },
  wakes_seen: { args: [], returns: "i32" },
});
console.log("start: " + library.symbols.start());
const waiting = setInterval(() => {
  if (!library.symbols.timers_fired() || !library.symbols.wakes_seen()) return;
  clearInterval(waiting);
  console.log("timers: " + library.symbols.timers_fired() + ", wakes: " + library.symbols.wakes_seen());
}, 1);
`;

describe("what the build keeps for a library that bun:ffi loads", () => {
  test("is regular expressions, no locale, and nothing that only evaluated text could name", async () => {
    using dir = tempDir("aot-ffi-libraries-report", { "main.ts": callsTheEngine });
    const command = [bunExe(), "check", "--aot", "--no-pretty", "--trim", "--explain=trim", "main.ts"];
    const { stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const prefix = "aot: trim: ";
    const lines = stderr
      .split("\n")
      .filter(line => line.startsWith(prefix))
      .map(line => line.slice(prefix.length));
    const said = (start: string) => lines.filter(line => line.startsWith(start));
    expect({
      blockers: said("blocked by "),
      locales: said("locales: "),
      keptForTheLibrary: said("kept ").filter(line => line.includes("code loaded at run time could use it")),
      interpreter: said("removed eval, new Function and the JavaScript interpreter"),
      parser: said("removed JSON.parse"),
    }).toEqual({
      blockers: ["blocked by shared-library: the program loads a shared library with bun:ffi (bun:ffi.dlopen)"],
      locales: ["locales: none"],
      keptForTheLibrary: ["kept regular expressions: code loaded at run time could use it (shared-library)"],
      interpreter: ["removed eval, new Function and the JavaScript interpreter (interpreter): unused"],
      parser: ["removed JSON.parse: unused"],
    });
  });
});

if (!systemCC)
  console.error("SKIPPED: test/aot/ffi-libraries.test.ts: there is no C compiler: not in $CC, no cc, gcc or clang");

// The library declares the symbols of V8 as Linux spells them.
describe.concurrent.skipIf(!canTrim || !systemCC || !isLinux)(
  "a library that bun:ffi loads, in a trimmed executable",
  () => {
    let dir: ReturnType<typeof tempDirForAotBuilds> | undefined;
    afterAll(() => dir?.[Symbol.dispose]());
    const folder = () => String(dir);

    const buildScript = `const [entry, outfile, trim] = process.argv.slice(2);
const result = await Bun.build({ entrypoints: [entry], compile: { outfile, aot: true, trim: JSON.parse(trim) } });
console.log(result.success ? "built" : "failed");`;
    const build = (entry: string, outfile: string, trim: unknown) =>
      slot(async () => {
        const command = [bunExe(), "build.mjs", `./${entry}`, join(folder(), outfile), JSON.stringify(trim)];
        const result = await spawned(command, folder(), bunEnv);
        built(result);
        expect(result.stdout).toBe("built\n");
      });
    const ranBy = (command: string[]) => spawned(command, folder(), bunEnv);

    beforeAll(async () => {
      dir = tempDirForAotBuilds("aot-ffi-libraries", {
        "build.mjs": buildScript,
        "calls-the-engine.ts": callsTheEngine,
        "asks-for-another-locale.ts": asksForAnotherLocale,
        "runs-on-the-loop.ts": runsOnTheLoop,
      });
      for (const library of ["finds-the-engine", "runs-on-the-loop"]) {
        const compile = await spawned(
          [
            systemCC!,
            "-shared",
            "-fPIC",
            "-I" + resolve(import.meta.dir, "../../src/jsc/bindings/libuv"),
            join(sources, `${library}.c`),
            "-o",
            join(folder(), `${library}.so`),
          ],
          sources,
          bunEnv,
        );
        expect({ stderr: compile.stderr, exitCode: compile.exitCode }).toEqual({
          stderr: expect.not.stringContaining("error"),
          exitCode: 0,
        });
      }
    });

    const everyCallReturned = [
      "eval: returned",
      "Function: returned",
      "JSON.parse: returned",
      "encodeURIComponent: returned",
      "String.prototype.normalize: returned",
      "RegExp: returned",
      "String.prototype.match: returned",
      "ran: 1",
      "",
    ].join("\n");
    // An executable with a compiled program evaluates no text, whatever it keeps.
    const textIsRefused = ["eval: threw EvalError", "Function: threw EvalError"];

    test("what the library calls is refused with an error, and a regular expression answers", async () => {
      await build("calls-the-engine.ts", "trimmed", true);
      expect(await ranBy([bunExe(), "calls-the-engine.ts"])).toEqual({
        stdout: everyCallReturned,
        stderr: "",
        exitCode: 0,
        signal: null,
      });
      expect(await ranBy([join(folder(), "trimmed")])).toEqual({
        stdout: [
          ...textIsRefused,
          "JSON.parse: threw Error ERR_FEATURE_REMOVED",
          "encodeURIComponent: threw Error ERR_FEATURE_REMOVED",
          "String.prototype.normalize: threw Error ERR_FEATURE_REMOVED",
          "RegExp: threw Error ERR_FEATURE_REMOVED",
          "String.prototype.match: returned",
          "ran: undefined",
          "",
        ].join("\n"),
        stderr: "",
        exitCode: 0,
        signal: null,
      });
    });

    test("where native addons are allowed, the library is taken for one and its calls answer", async () => {
      await build("calls-the-engine.ts", "allowed", { allow: ["native-addons"] });
      expect(await ranBy([join(folder(), "allowed")])).toEqual({
        stdout: [...textIsRefused, ...everyCallReturned.split("\n").slice(2, -2), "ran: undefined", ""].join("\n"),
        stderr: "",
        exitCode: 0,
        signal: null,
      });
    });

    test("a locale that the program does not name ends the process, and is kept where native addons are allowed", async () => {
      await build("asks-for-another-locale.ts", "one-locale", true);
      await build("asks-for-another-locale.ts", "every-locale", { allow: ["native-addons"] });
      const inEnglish = ["-1", "String.prototype.localeCompare: returned"];
      expect(await ranBy([join(folder(), "one-locale")])).toEqual({
        stdout: [...inEnglish, ""].join("\n"),
        stderr:
          "error: the locale data this program needs was removed by --trim. Add the locale to compile.trim.locales to keep it.\n",
        exitCode: 70,
        signal: null,
      });
      expect(await ranBy([join(folder(), "every-locale")])).toEqual({
        stdout: [...inEnglish, "String.prototype.localeCompare: returned", ""].join("\n"),
        stderr: "",
        exitCode: 0,
        signal: null,
      });
    });

    test("a library that uses the libuv symbols runs its timer and its wakeup", async () => {
      await build("runs-on-the-loop.ts", "on-the-loop", true);
      expect(await ranBy([join(folder(), "on-the-loop")])).toEqual({
        stdout: "start: 0\ntimers: 1, wakes: 1\n",
        stderr: "",
        exitCode: 0,
        signal: null,
      });
    });
  },
);
