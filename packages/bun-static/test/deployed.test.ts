// What an executable does where it is run: when it crashes, loses its parent, cannot start or is traced.

import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const ENV = {
  ...bunEnv,
  BUN_ENABLE_CRASH_REPORTING: "0",
  BUN_CRASH_REPORT_URL: "",
  BUN_FEATURE_FLAG_NO_ORPHANS: undefined,
};
const start = (cwd: string, cmd: string[], env = {}) =>
  Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...ENV, ...env } });
async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = start(cwd, cmd, env);
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES = { closed: "--without=parts", open: "--without=closed,parts", "in parts": "--without=inference" };
const WAITS = 'console.log("ready"); for (const end = Date.now() + 30000; Date.now() < end; ); console.log("late");';

describe.concurrent.skipIf(!hasTier || isASAN).each(Object.entries(MODES))("a program that is %s", (_, flag) => {
  async function build(source: string) {
    const cwd = tempDir("bun-static-deployed", { "main.js": source });
    const cli = join(import.meta.dir, "../cli.ts");
    expect(await run(cwd, [bunExe(), cli, "main.js", "-o", "main", flag])).toMatchObject({ exitCode: 0 });
    return cwd;
  }

  test("reports a crash", async () => {
    using cwd = await build(WAITS);
    for (const signal of ["SIGSEGV", "SIGILL", "SIGBUS", "SIGFPE", "SIGABRT", "SIGTRAP"] as const) {
      await using proc = start(cwd, ["sh", "-c", "ulimit -c 0; exec ./main"]);
      await proc.stdout.getReader().read();
      proc.kill(signal);
      expect(await proc.stderr.text()).toMatch(/^Features: .*\bstatic_tier $[^]*^panic[^]*Bun has crashed/m);
      await proc.exited;
      expect(proc.signalCode).toBe(signal);
    }
  });

  test("does not pass for an AOT program if it crashes with the engine", async () => {
    using cwd = await build("if (process.argv.length) new HTMLRewriter().transform(process.argv[0]);" + WAITS);
    await using proc = start(cwd, ["sh", "-c", "ulimit -c 0; exec ./main"]);
    await proc.stdout.getReader().read();
    proc.kill("SIGSEGV");
    expect(await proc.stderr.text()).toMatch(/^Features: .*\baot static_tier $/m);
  });

  test("ends with its parent if orphans are not wanted", async () => {
    using cwd = await build(WAITS);
    await using parent = start(cwd, ["sh", "-c", "BUN_FEATURE_FLAG_NO_ORPHANS=1 ./main & wait"]);
    let output = "";
    for await (const bytes of parent.stdout) {
      output += Buffer.from(bytes);
      parent.kill("SIGKILL");
    }
    expect(output).toBe("ready\n");
  });

  test.skipIf(!Bun.which("strace"))("takes no addresses if it is to be Bun", async () => {
    using cwd = await build("console.log(process.argv.length);");
    const takesAny = async (BUN_BE_BUN: string) =>
      /^mmap\(0x\w{8},/m.test((await run(cwd, ["strace", "-e", "mmap", "./main", "-v"], { BUN_BE_BUN })).stderr);
    expect(await Promise.all(["1", "0", "Off", ""].map(takesAny))).toEqual([false, true, true, true]);
  });

  test("reaches the engine if it starts from main", async () => {
    using cwd = await build("console.log(process.argv.slice(2).join(), typeof new HTMLRewriter());");
    for (const env of [{ BUN_FEATURE_FLAG_NO_ORPHANS: "1" }, { BUN_FEATURE_FLAG_NO_ORPHANS: "0" }, { BUN_BE_BUN: "0" }])
      for (const BUN_OPTIONS of [undefined, "--smol"]) {
        const result = await run(cwd, ["./main", "a", "b"], { ...env, BUN_OPTIONS });
        expect(result).toEqual({ stdout: "a,b object\n", stderr: "", exitCode: 0 });
      }
  });

  test("says why it cannot start", async () => {
    using cwd = await build("console.log(typeof new HTMLRewriter());");
    const refusal = (reason: string) => ({ stdout: "", stderr: expect.stringContaining(reason), exitCode: 70 });
    const { stderr, exitCode } = await run(cwd, ["sh", "-c", "ulimit -d 20000; exec ./main"]);
    expect([stderr, exitCode]).toEqual([expect.stringContaining("(ulimit -d) is too low"), 70]);
    const [file, mark] = [readFileSync(join(String(cwd), "main")), "bun static tier image:\0\0"];
    truncateSync(join(String(cwd), "main"), file.readUIntLE(file.indexOf(mark) + mark.length, 6));
    expect(await run(cwd, ["./main"])).toEqual(refusal("this file has lost it"));
  });

  const PATCH = 'patchelf --set-interpreter "/././././.$(patchelf --print-interpreter "$0")" "$0"';
  const STRIP = Bun.which("llvm-strip");
  for (const [what, ...cmd] of [
    ["may not be read", process.getuid!() ? "chmod" : null, "111"],
    ["was stripped", STRIP],
    ["has lost its sections", STRIP, "--strip-sections"],
    ["was patched", Bun.which("patchelf") && "sh", "-c", PATCH],
    ["has got a path for libraries", Bun.which("patchelf"), "--set-rpath", "/none"],
    ["has got a long one", Bun.which("patchelf"), "--set-rpath", "/none".repeat(1000)],
  ])
    test.skipIf(!cmd[0])(`starts from a file that ${what}`, async () => {
      using cwd = await build("console.log(process.argv[2], typeof new HTMLRewriter());");
      expect(await run(cwd, [...(cmd as string[]), "main"])).toMatchObject({ exitCode: 0 });
      for (const limit of ["", "ulimit -v 1000000;"]) {
        const result = await run(cwd, ["sh", "-c", limit + "exec ./main a"]);
        expect(result).toEqual({ stdout: "a object\n", stderr: "", exitCode: 0 });
      }
    });

  test.skipIf(!Bun.which("strace") || !Bun.which("patchelf"))(
    "starts through ld.so if no mapping may move",
    async () => {
      using cwd = await build("console.log(process.argv[2]);");
      const script = "strace -o /dev/null -e inject=mremap:error=EPERM $(patchelf --print-interpreter main) ./main a";
      expect(await run(cwd, ["sh", "-c", script])).toEqual({ stdout: "a\n", stderr: "", exitCode: 0 });
    },
  );

  test("keeps its data out of the trace of its requests", async () => {
    using cwd = await build(`
      const [text, digits] = process.argv.slice(2), o = new HTMLRewriter();
      for (const value of [text, +digits, BigInt(digits), Symbol(text)]) o[text] = value;
      o.on(text, { [text]: text });
      process.title = text;
      Bun.password.hashSync(text, { algorithm: "bcrypt", cost: 4 });
      console.log(Bun.YAML.stringify({ [text]: +digits }).length);`);
    const { stdout, stderr, exitCode } = await run(cwd, ["./main", "hunter", "987654"], {
      BUN_STATIC_STATS: "requests",
    });
    expect(stderr).not.toMatch(/hunter|987654/);
    expect(stderr).toContain("request: set <HTMLRewriter> string number");
    expect(stderr).toMatch(/^request: .*title/m);
    expect([stdout, exitCode]).toEqual(["16\n", 0]);
  });
});

test.concurrent.skipIf(!hasTier).each([[[]], [["--sealed"]]])("can be without names %j", async flags => {
  using cwd = tempDir("bun-static-deployed", {
    "main.js": `
      import { EventEmitter } from "node:events";
      import { unnamedImport } from "./other.js";
      async function unnamedFunction(unnamedParameter) {
        await unnamedParameter;
        return new Error().stack;
      }
      class UnnamedClass extends EventEmitter {
        #unnamedField = 1;
        #unnamedMethod() { return this.#unnamedField; }
        method() { return this.#unnamedMethod; }
      }
      const unnamedArrow = async () => (await unnamedFunction()) + 1, o = new UnnamedClass();
      const all = [unnamedFunction, UnnamedClass, unnamedArrow, unnamedImport, o.method, o.method(), require("./old.cjs")];
      console.log([...all, EventEmitter].map(f => f.name).join(), o, await unnamedArrow());
      try { UnnamedClass(); } catch (error) { console.log(error.message); }`,
    "other.js": "function unnamedFunction() {} export function* unnamedImport() { yield unnamedFunction; }",
    "old.cjs": "module.exports = function unnamedExport() {};",
  });
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", "--no-function-names", ...flags];
  expect(await run(cwd, cmd)).toMatchObject({ exitCode: 0 });
  const names = /[uU]nnamed(Import|Function|Parameter|Class|Field|Method|Arrow|Export)/g;
  expect(readFileSync(join(String(cwd), "main"), "latin1").match(names)).toBeNull();
  const { stdout, exitCode } = await run(cwd, ["./main"]);
  expect(stdout).toStartWith(",,,,,,,EventEmitter ");
  expect([stdout.match(names), exitCode]).toEqual([null, 0]);
});

describe.concurrent.skipIf(!hasTier || isASAN || !!process.env.BUN_STATIC_TARGET || !Bun.which("cc"))(
  "a program",
  () => {
    const PRELOADED = { LD_PRELOAD: "./library.so" };
    async function build(library: string, source: string) {
      const cwd = tempDir("bun-static-deployed", { "main.js": source });
      for (const cmd of [
        ["cc", "-shared", "-fPIC", join(import.meta.dir, "deployed", library), "-o", "library.so"],
        [bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", "--without=inference"],
      ])
        expect(await run(cwd, cmd)).toMatchObject({ exitCode: 0 });
      return cwd;
    }

    test("does not reuse a connection after the machine has slept", async () => {
      using cwd = await build(
        "sleep.c",
        `const ports = new Set();
      for (const step of ["first", "second", "slept", "last"]) {
        await Bun.write(step, "");
        ports.add(await (await fetch(process.argv[2])).text());
        console.log(ports.size);
      }`,
      );
      using server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: (request, server) => Response.json(server.requestIP(request)),
      });
      const { stdout, stderr, exitCode } = await run(cwd, ["./main", server.url.href], {
        ...PRELOADED,
        BUN_STATIC_STATS: "requests",
      });
      expect([stdout, stderr.replace(/^collections.*\n/, ""), exitCode]).toEqual(["1\n1\n2\n2\n", "", 0]);
    });

    test.skipIf(!process.getuid!())("still knows its dead variables after it was unpacked into memory", async () => {
      using cwd = await build(
        "unpack.c",
        `const make = count => Array.from({ length: count }, (_, n) => ({ n }));
      function drop(count) {
        const all = [make(count), make(count), make(count)], [a, b, c] = [make(count), make(count), make(count)];
        Bun.gc(true);
        console.log(all.length, a.length + b.length + c.length);
        Bun.gc(true);
        console.log(process.memoryUsage().heapUsed < 4e6);
      }
      Bun.gc(true);
      drop(+process.argv[2]);`,
      );
      // Otherwise it would map itself from the file again.
      chmodSync(join(String(cwd), "main"), 0o111);
      expect(await run(cwd, ["./main", "1e6"], PRELOADED)).toEqual({
        stdout: "3 3000000\ntrue\n",
        stderr: "",
        exitCode: 0,
      });
    });
  },
);
