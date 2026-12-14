import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, tempDir } from "harness";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { describe, test } from "./supported";

raiseDefaultTimeout(120_000);

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    target: "ESNext",
    module: "Preserve",
    moduleResolution: "bundler",
    noEmit: true,
    types: [],
  },
});
const declarations = `declare const console: { log(...values: unknown[]): void };\ndeclare const process: { execArgv: string[]; argv: string[] };\n`;

async function spawned(cmd: string[], cwd: string, env: Record<string, string> = {}) {
  const { stdout, stderr, exitCode } = await run(cmd, cwd, { ...bunEnv, ...env });
  return { stdout, stderr, exitCode };
}
const bun = (cwd: string, ...args: string[]) => spawned([bunExe(), ...args], cwd, { BUN_AOT_VERBOSE: "1" });
const passed = (said: string) => [...said.matchAll(/^\(pass\) (.*?)(?: \[.*\])?$/gm)].map(match => match[1]).sort();

describe("which code runs", () => {
  const files = {
    "tsconfig.json": tsconfig,
    "main.ts": declarations + `console.log("ran", process.execArgv.join(" "));`,
  };
  test("--aot loads no compiled code, --debug-aot does", async () => {
    using dir = tempDir("aot-flag-runs-from-source", files);
    const checked = await bun(String(dir), "run", "--aot", "main.ts");
    expect({ stdout: checked.stdout, exitCode: checked.exitCode }).toEqual({ stdout: "ran --aot\n", exitCode: 0 });
    expect(checked.stderr).not.toContain("[aot] image: ");
    const compiled = await bun(String(dir), "run", "--debug-aot", "main.ts");
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({
      stdout: "ran --debug-aot\n",
      exitCode: 0,
    });
    expect(compiled.stderr).toContain("[aot] image: ");
  });
  test("--aot ends the build behind what it reports about the program, and generates no code", async () => {
    using dir = tempDir("aot-flag-runs-from-source", files);
    const stages = (said: string) => [
      ...new Set([...said.matchAll(/^AOT phase times: (\w+) \|/gm)].map(match => match[1])),
    ];
    const checked = await spawned([bunExe(), "run", "--aot", "main.ts"], String(dir), {
      BUN_JSC_logAOTPhaseTimes: "1",
    });
    expect(stages(checked.stderr)).toContain("AnalyzeFlow");
    for (const later of ["Optimize", "Select", "GenerateCode"]) expect(stages(checked.stderr)).not.toContain(later);
    expect(checked.stdout).toBe("ran --aot\n");
    const compiled = await spawned([bunExe(), "run", "--debug-aot", "main.ts"], String(dir), {
      BUN_JSC_logAOTPhaseTimes: "1",
    });
    expect(stages(compiled.stderr)).toContain("GenerateCode");
  });
  test("bun test --aot runs compiled code", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": tsconfig,
      "one.test.ts": `import { expect, test } from "bun:test";\ntest("one", () => { expect(1).toBe(1); });`,
    });
    const checked = await bun(String(dir), "test", "--aot");
    expect(passed(checked.stderr)).toEqual(["one"]);
    expect(checked.stderr).toContain("[aot] image: ");
    expect(checked.exitCode).toBe(0);
  });
});

// A run under --aot generates no code, so the limits on generated code are the build's to find.
test("a function whose stack frame is too large stops the build, and --aot runs the program", async () => {
  const held = 132_000;
  const names = Array.from({ length: held }, (_, index) => `v${index}`);
  using dir = tempDir("aot-flag-runs-from-source", {
    "main.js": `let calls = 0;
      function one() { return ++calls; }
      function take(value) { calls += value; }
      function wide() {
        ${names.map(name => `const ${name} = one();`).join("\n")}
        ${names.map(name => `take(${name});`).join("\n")}
        return calls;
      }
      console.log(wide());`,
  });
  const built = await bun(
    String(dir),
    "build",
    "--compile",
    "--aot",
    "main.js",
    "--outfile",
    join(String(dir), "program"),
  );
  expect(built.stderr).toMatch(/error: TS100057: 'wide' .*needs a stack frame of \d+ bytes, over the limit/);
  expect(built.exitCode).toBe(1);
  const ran = await bun(String(dir), "run", "--aot", "main.js");
  expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({
    stdout: `${held + (held * (held + 1)) / 2}\n`,
    exitCode: 0,
  });
});

describe("what stops a build stops the run, and is printed as the build prints it", () => {
  const stopped: Record<string, { text: string; code: string }> = {
    "a type error": { text: `console.log("ran"); const port: number = "8080"; console.log(port);`, code: "TS2322" },
    "an import that does not resolve": { text: `console.log("ran"); import("./nowhere.ts");`, code: "TS2307" },
    "a store to a built-in that always runs": {
      text: `console.log("ran"); (Array.prototype as any).push = () => 0;`,
      code: "TS100014",
    },
    "an invalid regular expression": { text: `console.log("ran"); console.log(/(/.source);`, code: "TS1005" },
    // This one is found where the code of the program is made, so a run that has such a promise anywhere goes that far.
    "an int32 that the compiler cannot prove": {
      text: `import type { int32 } from "bun"; console.log("ran"); function half(n: int32): number { return n / 2; } const given: number[] = JSON.parse("[3]"); console.log(half(given[0]!));`,
      code: "TS100031",
    },
  };
  test.concurrent.each(Object.keys(stopped))("%s", async name => {
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": tsconfig,
      "bun.d.ts": `declare module "bun" { type int32 = number & { readonly "bun.int32"?: true }; }`,
      "main.ts": declarations + stopped[name].text,
    });
    const errors = (said: string) => said.split("\n").filter(line => line.startsWith("error: "));
    const built = await bun(
      String(dir),
      "build",
      "--compile",
      "--aot",
      "main.ts",
      "--outfile",
      join(String(dir), "program"),
    );
    expect(errors(built.stderr).join("\n")).toContain(stopped[name].code);
    expect(built.exitCode).toBe(1);
    const ran = await bun(String(dir), "run", "--aot", "main.ts");
    expect(errors(ran.stderr)).toEqual(errors(built.stderr));
    expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });
});

describe("the built-ins that a compiled program cannot change", () => {
  const writes = `
    const attempt = (name, change) => { try { console.log(name, "=>", String(change())); } catch (error) { console.log(name, "throws", error.name + ": " + error.message); } };
    export function all(where) {
      console.log(where);
      attempt("a method of Array.prototype", () => { Array.prototype.push = () => 0; return [].push(1); });
      attempt("a function of Math", () => { Math.ceil = () => 7; return Math.ceil(1.5); });
      attempt("a new name on Math", () => { Math.added = () => 7; return Math.added(); });
      attempt("Math.random", () => { const kept = Math.random; Math.random = () => 7; const said = Math.random(); Math.random = kept; return said; });
      attempt("a new name on Object.prototype", () => { Object.prototype.added = 1; return ({}).added; });
      attempt("a method of Headers.prototype", () => { Headers.prototype.set = () => 0; return 1; });
      attempt("call on a function of the engine", () => { Math.max.call = () => 0; return Math.max.call(null, 1, 2); });
      attempt("the prototype of Request.prototype", () => typeof Object.setPrototypeOf(Request.prototype, null));
      attempt("delete", () => delete String.prototype.trimStart === false);
      attempt("defineProperty", () => typeof Object.defineProperty(Map.prototype, "get", { value: () => 0 }));
      attempt("Reflect.set", () => Reflect.set(Set.prototype, "has", () => true));
      attempt("the binding Array", () => { globalThis.Array = Object; return Array === Object; });
      attempt("the value that the member holds", () => { Object.assign = Object.assign; return "stored"; });
    }
    export function often() {
      const seen = {};
      for (let i = 0; i < 100000; i++) { let said; try { Array.prototype.pop = often; said = "stored"; } catch (error) { said = error.name; } seen[said] = (seen[said] ?? 0) + 1; }
      console.log("in a hot loop", JSON.stringify(seen));
    }
  `;
  const files = {
    "writes.mjs": writes,
    "main.mjs": `import { all, often } from "./writes.mjs"; all("main"); often();`,
    "with-worker.mjs": `new Worker(new URL("./in-worker.mjs", import.meta.url).href);`,
    "in-worker.mjs": `import { all } from "./writes.mjs"; all("worker");`,
    "other-realms.mjs": `
      import vm from "node:vm";
      console.log("node:vm", vm.runInNewContext("Array.prototype.push = () => 7; [].push(1)"));`,
  };
  const withoutWarnings = (said: { stdout: string; exitCode: number }) => ({
    stdout: said.stdout,
    exitCode: said.exitCode,
  });

  test.concurrent.each(["main.mjs", "with-worker.mjs", "other-realms.mjs"])(
    "%s prints under --aot what the executable prints",
    async entry => {
      using dir = tempDir("aot-flag-runs-from-source", files);
      const executable = join(String(dir), isWindows ? "program.exe" : "program");
      const entries = entry === "with-worker.mjs" ? [entry, "in-worker.mjs"] : [entry];
      const built = await bun(String(dir), "build", "--compile", "--aot", ...entries, "--outfile", executable);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      const compiled = withoutWarnings(await spawned([executable], String(dir)));
      expect(compiled.exitCode).toBe(0);
      expect(withoutWarnings(await bun(String(dir), "run", "--aot", entry))).toEqual(compiled);
      const plain = withoutWarnings(await bun(String(dir), "run", entry));
      if (entry === "other-realms.mjs") expect(plain).toEqual(compiled);
      else expect(plain.stdout).not.toBe(compiled.stdout);
    },
  );
});

describe("what the program itself has put on the global object", () => {
  test("hot code stores to a property that was deleted as it does under bun run", async () => {
    const folder = join(import.meta.dir, "parallel", "language");
    const program = "strict-store-global-deleted-throws-hot.js";
    // The loop waits for each tier, so that the code is compiled when the property goes, however busy the machine is.
    const waitsForTheJIT = { BUN_JSC_useConcurrentJIT: "0" };
    const plain = await spawned([bunExe(), "run", program], folder, waitsForTheJIT);
    expect(plain.stdout).toContain("ReferenceError ReferenceError undefined false");
    expect(await spawned([bunExe(), "run", "--aot", program], folder, waitsForTheJIT)).toEqual(plain);
  });
});

describe("bun test --aot", () => {
  const price = {
    "tsconfig.json": tsconfig,
    "price.ts": `export function price(id: string): number { return id.length; }`,
  };
  const mocked = {
    ...price,
    "one.test.ts": `import { expect, mock, spyOn, test } from "bun:test";\nimport * as all from "./price";\nimport { price } from "./price";
      test("spied", () => { const spy = spyOn(all, "price").mockReturnValue(7); expect(price("abc")).toBe(7); spy.mockRestore(); expect(price("abc")).toBe(3); });
      test("mocked", () => { mock.module("./price", () => ({ price: () => 42 })); expect(price("abc")).toBe(42); });`,
  };
  test("mock.module and a spy on a namespace work", async () => {
    using dir = tempDir("aot-flag-runs-from-source", mocked);
    const { stderr, exitCode } = await bun(String(dir), "test", "--aot");
    expect(passed(stderr)).toEqual(["mocked", "spied"]);
    expect(exitCode).toBe(0);
  });
  test("they work under --debug-aot too", async () => {
    using dir = tempDir("aot-flag-runs-from-source", mocked);
    const { stderr, exitCode } = await bun(String(dir), "test", "--debug-aot");
    expect(passed(stderr)).toEqual(["mocked", "spied"]);
    expect(exitCode).toBe(0);
  });
  // The build opens the members that it sees a test replace: tests-replace-members-of-built-ins.test.ts. Here the names are made when the tests run.
  // The prototype of a value from somewhere is an object that the build cannot follow, so nothing is opened for that spy. The look at the global object lets the library in, which takes `normalize` for what the realm was created with.
  test("a spy on a member that compiled code takes for a constant is refused by name", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": tsconfig,
      "one.test.ts": `import { expect, spyOn, test } from "bun:test";
        const made = (...parts: string[]): any => (process.argv.length > 1000 ? "at" : parts.join(""));
        test("on a prototype", () => { spyOn(Object.getPrototypeOf(made("a")), made("norm", "alize")); });
        test("unchanged", () => { expect(["a".normalize(), typeof (globalThis as any)[made("Ma", "th")]]).toEqual(["a", "object"]); });`,
    });
    const { stderr, exitCode } = await bun(String(dir), "test", "--aot");
    expect(passed(stderr)).toEqual(["unchanged"]);
    expect(stderr).toContain(
      `TypeError: Cannot spy on String.prototype.normalize because built-in objects are read-only in compiled code, and the build didn't see a test replace this one. Spell out the object and the name where the test does it, as in String.prototype.normalize`,
    );
    expect(exitCode).toBe(1);
  });
  // What the global object holds under a name that nobody can read is one of the objects that it holds, and the build knows them all: their members are no constants in this run.
  test("a spy on a member of what the global object holds under a made name is laid, and compiled code calls it", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": tsconfig,
      "one.test.ts": `import { expect, mock, spyOn, test } from "bun:test";
        const made = (...parts: string[]): any => (process.argv.length > 1000 ? "at" : parts.join(""));
        const largest = (left: number, right: number) => Math.max(left, right);
        test("on a namespace object", () => { spyOn((globalThis as any)[made("Ma", "th")], made("m", "ax")).mockReturnValue(7); });
        test("on a prototype", () => { spyOn((globalThis as any)[made("Str", "ing")].prototype, made("norm", "alize")).mockReturnValue("spied"); });
        test("seen", () => { expect(["a".normalize(), Math.max(1, 2), largest(1, 2)]).toEqual(["spied", 7, 7]); });
        test("restored", () => { mock.restore(); expect(["a".normalize(), Math.max(1, 2), largest(1, 2)]).toEqual(["a", 2, 2]); });`,
    });
    const { stderr, exitCode } = await bun(String(dir), "test", "--aot");
    expect(passed(stderr)).toEqual(["on a namespace object", "on a prototype", "restored", "seen"]);
    expect(exitCode).toBe(0);
  });
  test("a spy replaces a member that a program may replace, and a function of the global object", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": tsconfig,
      "one.test.ts": `import { expect, mock, spyOn, test } from "bun:test";
        const kept = Date.now;
        const D = Date;
        test("a member that a program may replace", () => {
          const spy = spyOn(Date, "now").mockReturnValue(1000);
          expect([Date.now(), D.now(), Reflect.get(Date, "now")(), [0].map(Date.now)[0]]).toEqual([1000, 1000, 1000, 1000]);
          expect(kept()).toBeGreaterThan(1_000_000);
          spy.mockRestore();
          expect(Date.now).toBe(kept);
        });
        test("members of two, restored together", () => {
          spyOn(Math, "random").mockReturnValue(0.5);
          spyOn(JSON, "parse").mockReturnValue({ spied: true });
          expect([Math.random(), JSON.parse("[1]")]).toEqual([0.5, { spied: true }]);
          mock.restore();
          expect([Math.random() < 1, JSON.parse("[1]")]).toEqual([true, [1]]);
        });
        test("functions of the global object", () => {
          const original = encodeURIComponent;
          const spy = spyOn(globalThis, "encodeURIComponent").mockReturnValue("spied");
          const counted = spyOn(globalThis, "parseInt");
          expect([encodeURIComponent("a b"), globalThis.encodeURIComponent("a b"), original("a b")]).toEqual(["spied", "spied", "a%20b"]);
          expect([parseInt("41", 10), counted.mock.calls]).toEqual([41, [["41", 10]]]);
          expect(encodeURIComponent).toBe(spy);
          mock.restore();
          expect(encodeURIComponent).toBe(original);
        });`,
    });
    const { stderr, exitCode } = await bun(String(dir), "test", "--aot");
    expect(passed(stderr)).toEqual([
      "a member that a program may replace",
      "functions of the global object",
      "members of two, restored together",
    ]);
    expect(exitCode).toBe(0);
  });
  const locked = {
    "tsconfig.json": tsconfig,
    "a.test.ts": `import { expect, test } from "bun:test";\ntest("a", () => { expect(() => { (Promise.prototype as any).constructor = () => {}; }).toThrow(TypeError); });`,
    "b.test.ts": `import { expect, test } from "bun:test";\ntest("b", () => { expect(() => { (Array.prototype as any)[Symbol.iterator] = () => 0; }).toThrow(TypeError); });`,
  };
  test.concurrent.each([["--isolate"], ["--parallel=2"], ["--rerun-each=2"]])(
    "%s works, and the built-ins are read-only in every file",
    async flag => {
      using dir = tempDir("aot-flag-runs-from-source", locked);
      const { stdout, stderr, exitCode } = await bun(String(dir), "test", "--aot", flag);
      expect([...new Set(passed(stdout + stderr))]).toEqual(["a", "b"]);
      expect(stdout + stderr).not.toContain("(fail)");
      expect(exitCode).toBe(0);
    },
  );
  const refusal = `error: --aot does not support code coverage (--coverage, --coverage-reporter, --coverage-include, "coverage" in bunfig.toml)
note: Pass --no-coverage, and measure coverage in a run without --aot
`;
  const covered = { ...locked, "bunfig.toml": "[test]\ncoverage = true\n" };
  test.concurrent.each<[string, Record<string, string>, Record<string, string>]>([
    ["--aot --coverage", {}, locked],
    ["--aot --coverage --parallel=2", {}, locked],
    ["--aot --coverage-reporter=lcov", {}, locked],
    ["--aot --coverage-include=.", {}, locked],
    ["--debug-aot --coverage", {}, locked],
    ["--aot", { BUN_OPTIONS: "--coverage" }, locked],
    ["--coverage", { BUN_OPTIONS: "--aot" }, locked],
    ["--aot", {}, covered],
  ])("coverage is refused: %s %j", async (flags, env, files) => {
    using dir = tempDir("aot-flag-runs-from-source", files);
    expect(await spawned([bunExe(), "test", ...flags.split(" ")], String(dir), env)).toEqual({
      stdout: "",
      stderr: refusal,
      exitCode: 1,
    });
  });
  test.skipIf(isWindows)("coverage is refused if only the process that runs the compiled code is asked", async () => {
    using dir = tempDir("aot-flag-runs-from-source", locked);
    const command = `echo BUN_OPTIONS=--coverage | "$0" test --aot --env-file=/dev/stdin`;
    const { stderr, exitCode } = await spawned(["sh", "-c", command, bunExe()], String(dir));
    expect(stderr).toEndWith(refusal);
    expect(exitCode).toBe(1);
  });
  test.concurrent.each([
    ["--aot", "--coverage"],
    ["--coverage", "--aot"],
  ])("%s holds where .env gives the workers %s", async (flag, options) => {
    using dir = tempDir("aot-flag-runs-from-source", {
      ".env": `BUN_OPTIONS=${options}`,
      "a.test.js": `test("a", () => {});`,
      "b.test.js": `test("b", () => {});`,
    });
    const { stdout, stderr, exitCode } = await bun(String(dir), "test", "--parallel=2", flag);
    expect(passed(stdout + stderr)).toEqual(["a", "b"]);
    expect(stderr.includes("All files")).toBe(flag === "--coverage");
    expect(exitCode).toBe(0);
  });
  test.concurrent.each(["--coverage", "--parallel=2"])("%s --no-coverage is not refused", async flag => {
    using dir = tempDir("aot-flag-runs-from-source", covered);
    const { stdout, stderr, exitCode } = await bun(String(dir), "test", "--aot", flag, "--no-coverage");
    expect(passed(stdout + stderr)).toEqual(["a", "b"]);
    expect(exitCode).toBe(0);
  });
  test("settings for coverage that do not turn it on are not refused", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      ...locked,
      "bunfig.toml": `[test]\ncoverageThreshold = 1\ncoverageReporter = "lcov"\ncoverageInclude = "."\n`,
    });
    const { stderr, exitCode } = await bun(String(dir), "test", "--aot", "--coverage-dir=out");
    expect(passed(stderr)).toEqual(["a", "b"]);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
    expect(exitCode).toBe(0);
  });
  test.concurrent.each(["--aot", "--debug-aot"])("bun run %s is not refused for the coverage of tests", async flag => {
    using dir = tempDir("aot-flag-runs-from-source", { ...covered, "main.js": `console.log("ran");` });
    const { stdout, exitCode } = await bun(String(dir), "run", flag, "main.js");
    expect({ stdout, exitCode }).toEqual({ stdout: "ran\n", exitCode: 0 });
  });
  test("the version is printed once", async () => {
    using dir = tempDir("aot-flag-runs-from-source", locked);
    const { stdout, stderr } = await bun(String(dir), "test", "--aot");
    expect((stdout + stderr).split("bun test v").length - 1).toBe(1);
  });
});

describe("the debugger", () => {
  const files = {
    "tsconfig.json": tsconfig,
    "main.ts":
      declarations +
      `try { (Math as any).floor = 1; console.log("stored"); } catch (error) { console.log("ran", (error as Error).name); }`,
  };
  const listeners = (said: string) => said.split("Listening:").length - 1;
  test("--inspect-wait starts it once, holds the program until a client attaches, and a debugger statement pauses it", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      ...files,
      "main.ts": files["main.ts"] + `\ndebugger;\nconsole.log("resumed");`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--inspect-wait=127.0.0.1:0", "--aot", "main.ts"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    let stderr = "";
    const { promise: address, resolve: foundAddress, reject: noAddress } = Promise.withResolvers<string>();
    const drained = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stderr) {
        stderr += decoder.decode(chunk, { stream: true });
        const line = stderr
          .split("\n")
          .slice(0, -1)
          .find(line => line.trim().startsWith("ws://"));
        if (line) foundAddress(line.trim());
      }
      noAddress(new Error("no address of the debugger in stderr:\n" + stderr));
    })();
    let stdout = "";
    const { promise: printedFirstLine, resolve: didPrintFirstLine } = Promise.withResolvers<void>();
    const { promise: printedAll, resolve: didPrintAll } = Promise.withResolvers<void>();
    (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stdout) {
        stdout += decoder.decode(chunk, { stream: true });
        if (stdout.includes("\n")) didPrintFirstLine();
        if (stdout.endsWith("resumed\n")) didPrintAll();
      }
      didPrintFirstLine();
      didPrintAll();
    })();
    const client = new WebSocket(await address);
    const { promise: paused, resolve: didPause } = Promise.withResolvers<any>();
    const answers = new Map<number, () => void>();
    client.addEventListener("message", ({ data }) => {
      const message = JSON.parse(String(data));
      if (typeof message.id === "number") answers.get(message.id)!();
      else if (message.method === "Debugger.paused") didPause(message.params);
    });
    let sent = 0;
    const request = (method: string, params = {}) => {
      const id = ++sent;
      client.send(JSON.stringify({ id, method, params }));
      return new Promise<void>(resolve => answers.set(id, resolve));
    };
    await new Promise(resolve => client.addEventListener("open", resolve));
    await Promise.all([
      request("Inspector.enable"),
      request("Debugger.enable"),
      request("Debugger.setBreakpointsActive", { active: true }),
      request("Debugger.setPauseOnDebuggerStatements", { enabled: true }),
    ]);
    await request("Inspector.initialized");
    const { reason } = await paused;
    await printedFirstLine;
    const before = stdout;
    await request("Debugger.resume");
    await printedAll;
    // The process stays for as long as a client is attached.
    client.close();
    const exitCode = await proc.exited;
    await drained;
    expect({ reason, before, stdout, listeners: listeners(stderr), exitCode }).toEqual({
      reason: "DebuggerStatement",
      before: "ran TypeError\n",
      stdout: "ran TypeError\nresumed\n",
      listeners: 1,
      exitCode: 0,
    });
  });
  test("BUN_INSPECT starts it once", async () => {
    const waits = `declare const process: { stdin: { once(event: "data", run: () => void): void }; exit(code: number): never };\ndeclare const console: { log(...values: unknown[]): void };\n`;
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": tsconfig,
      "main.ts":
        waits +
        `try { (Math as any).floor = 1; console.log("stored"); } catch (error) { console.log("ran", (error as Error).name); }\nprocess.stdin.once("data", () => process.exit(0));`,
    });
    let ready = 0;
    const { promise: first, resolve: isReady } = Promise.withResolvers<void>();
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { open: () => (ready++, isReady()), data() {} },
    });
    const env = {
      ...bunEnv,
      BUN_INSPECT: "ws://127.0.0.1:0/aot-flag",
      BUN_INSPECT_NOTIFY: `tcp://127.0.0.1:${listener.port}`,
    };
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--aot", "main.ts"],
      cwd: String(dir),
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    await Promise.race([first, proc.exited]);
    proc.stdin.write("go\n");
    proc.stdin.end();
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect({ stdout, ready, exitCode }).toEqual({ stdout: "ran TypeError\n", ready: 1, exitCode: 0 });
  });
  test("a type error is reported and no debugger starts", async () => {
    using dir = tempDir("aot-flag-runs-from-source", {
      ...files,
      "main.ts": declarations + `const port: number = "8080"; console.log("ran", port);`,
    });
    const { stdout, stderr, exitCode } = await bun(String(dir), "--inspect=127.0.0.1:0", "--aot", "main.ts");
    expect(stderr).toContain("TS2322");
    expect({ stdout, listeners: listeners(stderr), exitCode }).toEqual({ stdout: "", listeners: 0, exitCode: 1 });
  });
});

describe.concurrent("--watch", () => {
  const value = (text: string) => `export const value: number = ${text};\n`;
  const shape = (side: string) => `export type Shape = { side: ${side} };\n`;
  const files = {
    "tsconfig.json": tsconfig,
    "main.ts":
      declarations +
      `import { value } from "./value";\nimport type { Shape } from "./shape";\nconst shape: Shape = { side: 1 };\nlet locked = "not locked";\n` +
      `try { (Math as any).floor = 1; } catch { locked = "locked"; }\nconsole.log("run", value, shape.side, locked);`,
    "value.ts": value("1"),
    "shape.ts": shape("number"),
  };
  // A run under --watch starts again in a second or two, ten times that under a sanitizer.
  const secondsToSayIt = isASAN ? 90 : 30;
  // What a stream has said so far. `until` returns when that holds, and throws if the stream ends first: then it says how the process ended.
  function listen(stream: ReadableStream<Uint8Array>, getEnd: () => Promise<string>) {
    const heard = { text: "", ended: false };
    let wake = () => {};
    (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) {
        heard.text += decoder.decode(chunk, { stream: true });
        wake();
      }
      heard.ended = true;
      wake();
    })();
    return {
      heard,
      async until(holds: (text: string) => boolean) {
        // What is never said is not waited for until the limit of the test: five such cases, tried four times, took two shards of CI with them.
        const deadline = Date.now() + secondsToSayIt * 1000;
        while (!holds(heard.text)) {
          if (heard.ended) throw new Error(`the stream ended after:\n${heard.text}\n${await getEnd()}`);
          const left = deadline - Date.now();
          if (left <= 0) throw new Error(`it is not said within ${secondsToSayIt} s. So far:\n${heard.text}`);
          let timer: ReturnType<typeof setTimeout> | undefined;
          await new Promise<void>(resolve => {
            wake = resolve;
            timer = setTimeout(resolve, left);
          });
          clearTimeout(timer);
        }
      },
    };
  }
  function watch(cwd: string, ...args: string[]) {
    const proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const getEnd = async () =>
      `exit code ${await proc.exited}, signal ${proc.signalCode}\nstdout:\n${out.heard.text}\nstderr:\n${err.heard.text}`;
    const out = listen(proc.stdout, getEnd);
    const err = listen(proc.stderr, getEnd);
    return { proc, out, err, [Symbol.dispose]: () => proc.kill() };
  }
  const count = (text: string, part: string) => text.split(part).length - 1;

  test("a change runs the check again, and a program that is refused waits for the next change", async () => {
    using dir = tempDir("aot-flag-runs-from-source", files);
    using watched = watch(String(dir), "--watch", "--aot", "main.ts");
    await watched.out.until(text => text.endsWith("run 1 1 locked\n"));
    writeFileSync(join(String(dir), "value.ts"), value("2"));
    await watched.out.until(text => text.endsWith("run 2 1 locked\n"));
    writeFileSync(join(String(dir), "value.ts"), value(`"three"`));
    await watched.err.until(text => text.includes("TS2322"));
    writeFileSync(join(String(dir), "value.ts"), value("4"));
    await watched.out.until(text => text.endsWith("run 4 1 locked\n"));
    expect(watched.out.heard.text).toBe("run 1 1 locked\nrun 2 1 locked\nrun 4 1 locked\n");
  });
  test("a file that has only types, which the program never loads, is watched too", async () => {
    using dir = tempDir("aot-flag-runs-from-source", files);
    using watched = watch(String(dir), "--watch", "--aot", "main.ts");
    await watched.out.until(text => text.endsWith("run 1 1 locked\n"));
    writeFileSync(join(String(dir), "shape.ts"), shape("string"));
    await watched.err.until(text => text.includes("TS2322"));
    writeFileSync(join(String(dir), "shape.ts"), shape("number"));
    await watched.out.until(text => count(text, "run 1 1 locked\n") === 2);
    expect(watched.out.heard.text).toBe("run 1 1 locked\nrun 1 1 locked\n");
  });
  test("tsconfig.json is watched too", async () => {
    const options = (strict: boolean) =>
      JSON.stringify({ compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, strict } });
    using dir = tempDir("aot-flag-runs-from-source", {
      "tsconfig.json": options(false),
      "main.ts": declarations + `function twice(x) { return x * 2; }\nconsole.log("run", twice(2));`,
    });
    using watched = watch(String(dir), "--watch", "--aot", "main.ts");
    await watched.out.until(text => text.endsWith("run 4\n"));
    writeFileSync(join(String(dir), "tsconfig.json"), options(true));
    await watched.err.until(text => text.includes("TS7006"));
    writeFileSync(join(String(dir), "tsconfig.json"), options(false));
    await watched.out.until(text => count(text, "run 4\n") === 2);
    expect(watched.out.heard.text).toBe("run 4\nrun 4\n");
  });
  test("a program that is refused at the start waits as well", async () => {
    using dir = tempDir("aot-flag-runs-from-source", { ...files, "value.ts": value(`"one"`) });
    using watched = watch(String(dir), "--watch", "--aot", "main.ts");
    await watched.err.until(text => text.includes("TS2322"));
    writeFileSync(join(String(dir), "value.ts"), value("1"));
    await watched.out.until(text => text.endsWith("run 1 1 locked\n"));
    expect(watched.out.heard.text).toBe("run 1 1 locked\n");
  });
  test("--hot starts the process again like --watch, so that nothing runs unchecked", async () => {
    const counts = `\nconst state = globalThis as unknown as { runs?: number };\nstate.runs = (state.runs ?? 0) + 1;\nconsole.log("runs", state.runs);`;
    using dir = tempDir("aot-flag-runs-from-source", { ...files, "main.ts": files["main.ts"] + counts });
    using watched = watch(String(dir), "--hot", "--aot", "main.ts");
    await watched.out.until(text => text.endsWith("run 1 1 locked\nruns 1\n"));
    writeFileSync(join(String(dir), "value.ts"), value("2"));
    await watched.out.until(text => text.endsWith("run 2 1 locked\nruns 1\n"));
    writeFileSync(join(String(dir), "value.ts"), value(`"three"`));
    await watched.err.until(text => text.includes("TS2322"));
    writeFileSync(join(String(dir), "value.ts"), value("4"));
    await watched.out.until(text => text.endsWith("run 4 1 locked\nruns 1\n"));
    expect(watched.out.heard.text).toBe("run 1 1 locked\nruns 1\nrun 2 1 locked\nruns 1\nrun 4 1 locked\nruns 1\n");
  });
});
