import { describe, expect } from "bun:test";
import { readFileSync } from "fs";
import { bunEnv, bunExe, isArm64, isASAN, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { join } from "path";
import { canTrim } from "../bundler/compile-trim-features";
import { isHardened } from "./hardened";
import { without } from "./harness/capabilities";
import { built, slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import "./harness/real-executables";
import { withoutDebugInformation } from "./harness/without-debug-information";

const files = {
  "lib.c": `
    static int started;
    __attribute__((constructor)) static void start(void) { started = 40; }
    int add(int a, int b) { return started + a + b; }
    double half(double x) { return x / 2; }
    const char *name(void) { return "name"; }
    int call(int (*f)(int), int x) { return f(x); }
    void fill(unsigned char *bytes) { bytes[1] = 7; }
    int variadic(int n, ...) { return n; }
    int main(void) { return 9; }`,
  "addon.c": `
    #include <node_api.h>
    static napi_value seven(napi_env env, napi_callback_info info) { napi_value it; napi_create_int32(env, 7, &it); return it; }
    NAPI_MODULE_INIT() {
      napi_value function;
      napi_create_function(env, "seven", NAPI_AUTO_LENGTH, seven, 0, &function);
      napi_set_named_property(env, exports, "seven", function);
      return exports;
    }`,
  "global.c": `
    #include <node_api.h>
    napi_value global(napi_env env, const char *name) {
      napi_value all, it;
      napi_get_global(env, &all);
      napi_get_named_property(env, all, name, &it);
      return it;
    }`,
  "a/next.c": `int next(void) { static int n; return ++n; }`,
  "b/next.c": `int next(void) { static int n; return ++n; }`,
  "lacks.c": `#pragma comment(lib, "nowhere")\nint missing(void);\nint f(void) { return missing(); }`,
  "imports.ts": `
    import { JSCallback } from "bun:ffi";
    import { isMainThread, parentPort, Worker } from "node:worker_threads";
    import lib, * as all from "./lib.c";
    import { add, call, fill, half, name, variadic } from "./lib.c";
    import { seven } from "./addon.c";
    import { global } from "./global.c";
    import { next as a } from "./a/next.c";
    import { next as b } from "./b/next.c";
    if (isMainThread) {
      const twice = new JSCallback((x: number) => 2 * x, { args: ["int"], returns: "int" });
      const bytes = new Uint8Array(2);
      fill(bytes);
      console.log(add(1, 1), half(5), name(), call(twice.ptr, 21), bytes[1], seven(), new (global("Map"))().size);
      console.log(Object.keys(lib).join(), Object.keys(all).join(), require("./lib.c").add === add);
      console.log((await import("./lib.c")).add === add, a(), b(), a());
      for (const fails of [() => add(Symbol(), 1), () => variadic(1), () => require("./lacks.c")]) {
        try { fails(); } catch (error) { console.log((error as Error).message); }
      }
      new Worker(new URL(import.meta.url)).on("message", console.log);
    } else {
      parentPort!.postMessage(add(0, 3) + seven());
    }`,
  "values.c": readFileSync(join(import.meta.dir, "../js/bun/c/values.c"), "utf8"),
  "values.ts": readFileSync(join(import.meta.dir, "../js/bun/c/values-fixture.ts"), "utf8"),
  "plain.ts": `import { add } from "./lib.c"; console.log(add(1, 1));`,
  "protection.c": readFileSync(join(import.meta.dir, "../js/bun/c/protection.c"), "utf8"),
  "protection.ts": `import { show_all } from "./protection.c"; show_all();`,
  "main.c": `
    #include <stdio.h>
    #ifdef __linux__
    #include <sys/prctl.h>
    #else
    #define prctl(...) -1
    #endif
    int main(int argc, char **argv) {
      // If nothing has been refused, the kernel must not know how.
      printf("%d %s %d\\n", argc, argv[1], prctl(66, 0, 0, 0, 0) ?: prctl(65, 3, 0, 0, 0));
      return 5;
    }`,
  "signal.c": `
    #include <signal.h>
    #include <sys/syscall.h>
    #include <unistd.h>
    static void handle(int number) {}
    __attribute__((constructor)) static void *tail_call(void) { return signal(SIGSEGV, handle); }
    _Bool kernel_has_it(void) { void *action[8]; syscall(SYS_rt_sigaction, SIGSEGV, 0, action, 8); return action[0] == handle; }
    _Bool program_sees_it(void) { return signal(SIGSEGV, SIG_DFL) == handle; }`,
  "signal.ts": `import * as c from "./signal.c"; console.log(c.kernel_has_it(), c.program_sees_it());`,
  "number.c": `
    #include <node_api.h>
    NAPI_MODULE_INIT() {
      napi_value number;
      napi_create_int32(env, 7, &number);
      napi_set_named_property(env, exports, "number", number);
      return exports;
    }`,
  "addon-as-functions.ts": `
    import "./number.c";
    const name = require("fs").readdirSync(import.meta.dir).find(name => name.startsWith("number-") && name.endsWith(".c"));
    try { console.log((Bun as any).FFI.loadEmbedded(import.meta.dir + "/" + name)[0]); } catch (error: any) { console.log(error.message); }`,
  "main-with-env.c": `
    #include <node_api.h>
    #include <stdio.h>
    int main(int argc, char **argv, char **variables, napi_env env) {
      napi_value all, math, pi;
      double it;
      napi_get_global(env, &all);
      napi_get_named_property(env, all, "Math", &math);
      napi_get_named_property(env, math, "PI", &pi);
      napi_get_value_double(env, pi, &it);
      printf("%s %.2f\\n", argv[1], it);
      return 6;
    }`,
  "broken.c": `int f(void) {\n  return missing;\n}`,
  "broken.ts": `import "./broken.c";`,
  "c.test.ts": `
    import { expect, test } from "bun:test";
    import { readFileSync } from "node:fs";
    import { add } from "./lib.c";
    import { seven } from "./addon.c";
    test("C", () => {
      expect([add(1, 1), seven()]).toEqual([42, 7]);
      expect(readFileSync(import.meta.dir + "/lib.c", "utf8")).toContain("int add(int a, int b)");
    });`,
};

const trims = canTrim ? ["--trim"] : [];
const lines = (text: string) => text.replaceAll("\r\n", "\n");

async function compileAndRun(entry: string, flags: string[], look = (folder: string, executable: string) => {}) {
  using dir = tempDir("aot-c", files);
  const folder = String(dir);
  const executable = join(folder, isWindows ? "out.exe" : "out");
  const build = await spawned(
    [bunExe(), "compile", ...withoutDebugInformation, ...flags, entry, "--outfile", executable],
    folder,
    bunEnv,
  );
  built(build);
  await look(folder, executable);
  const { stdout, stderr, exitCode } = await spawned([executable, "arg"], folder, bunEnv);
  return { said: build.stdout + build.stderr, stdout: lines(stdout), stderr, exitCode };
}

describe.skipIf(!!unsupported || !(isLinux || isMacOS || isWindows)).concurrent("C files", () => {
  test("are imported as under bun run", () =>
    slot(async () => {
      let plain;
      const compiled = await compileAndRun("imports.ts", trims, async folder => {
        plain = await spawned([bunExe(), "imports.ts"], folder, bunEnv);
      });
      expect(compiled.stdout).toMatchInlineSnapshot(`
        "42 2.5 name 42 7 7 0
        add,half,name,call,fill,variadic,main add,call,default,fill,half,main,name,variadic true
        true 1 1 2
        bun:ffi cannot convert argument to 'i32'
        This C function cannot be called from JavaScript yet, because it takes a variable number of arguments
        undefined symbol "missing"; could not load the library "nowhere"
        50
        "
      `);
      expect(plain).toMatchObject({ stderr: "", exitCode: 0 });
      expect(compiled).toMatchObject({ stdout: lines(plain!.stdout), stderr: "", exitCode: 0 });
    }));

  test("take and return values as under bun run", () =>
    slot(async () => {
      let plain;
      const compiled = await compileAndRun("values.ts", trims, async folder => {
        plain = await spawned([bunExe(), "values.ts", "arg"], folder, bunEnv);
      });
      const withPlainChar = isLinux && isArm64 ? 9842 : -910;
      expect(compiled.stdout).toEndWith(
        `kept\nfrom the callback\ntrue 1 2 3 2 3 4\n0 NaN 1 3.5 3 4 5\n2475 3992 1982 -1080 ${withPlainChar}\n`,
      );
      expect(plain).toMatchObject({ stderr: "", exitCode: 0 });
      expect(compiled).toMatchObject({ stdout: lines(plain!.stdout), stderr: "", exitCode: 0 });
    }));

  test("are segments of the executable", () =>
    slot(async () => {
      expect(await compileAndRun("protection.ts", trims)).toMatchObject({
        stdout:
          "code r-x executable\nliteral r-- executable\nconstant r-- executable\naddress r-- executable\ndata rw- executable\n",
        stderr: "",
        exitCode: 0,
      });
    }));

  test("main() runs where memory cannot be written and then run", () =>
    slot(async () => {
      const { stdout, stderr, exitCode } = await compileAndRun("main.c", trims);
      expect([isHardened ? 1 : 3, -1].map(bits => `2 arg ${bits}\n`)).toContain(stdout);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 5 });
    }));

  test("main() with a napi_env", () =>
    slot(async () => {
      expect(await compileAndRun("main-with-env.c", trims)).toMatchObject({
        stdout: "arg 3.14\n",
        stderr: "",
        exitCode: 6,
      });
    }));

  test.skipIf(!!without("--trim support")).each([
    ["plain.ts", false, 0],
    ["main.c", false, 5],
    ["main-with-env.c", true, 6],
  ])("--trim keeps what native code may ask for by name: %s %p", (entry, keeps, status) =>
    slot(async () => {
      const { said, exitCode } = await compileAndRun(entry, trims);
      expect(exitCode).toBe(status);
      expect(said.includes("the program loads a native addon or a shared library")).toBe(keeps);
    }),
  );

  test.skipIf(!isLinux || isASAN)("leave the handler of access faults to the engine", () =>
    slot(async () => {
      expect(await compileAndRun("signal.ts", trims)).toMatchObject({
        stdout: "false true\n",
        stderr: "",
        exitCode: 0,
      });
    }),
  );

  test("the list of functions holds nothing else", () =>
    slot(async () => {
      expect(await compileAndRun("addon-as-functions.ts", [])).toMatchObject({
        stdout: "the exports are not all functions\n",
        stderr: "",
        exitCode: 0,
      });
    }));

  test.skipIf(isWindows)("--aot-symbols names the functions", () =>
    slot(async () => {
      const count = async (...flags: string[]) => {
        let found = 0;
        const ran = await compileAndRun("protection.ts", flags, (_, executable) => {
          const bytes = readFileSync(executable);
          for (let at = 0; (at = bytes.indexOf("show_all\0", at) + 1);) found++;
        });
        expect(ran).toMatchObject({ stderr: "", exitCode: 0 });
        return found;
      };
      expect(await count("--aot-symbols")).toBeGreaterThan(await count());
    }),
  );

  test("an error stops the build", () =>
    slot(async () => {
      using dir = tempDir("aot-c", files);
      const { stderr, exitCode } = await spawned([bunExe(), "compile", "broken.ts"], String(dir), bunEnv);
      expect(stderr).toContain("error: missing is not declared");
      expect(stderr).toContain("broken.c:2:10");
      expect(exitCode).toBe(1);
    }));

  test.skipIf(!without("hardened build"))("bun test --aot", () =>
    slot(async () => {
      using dir = tempDir("aot-c", files);
      const { stderr, exitCode } = await spawned([bunExe(), "test", "--aot", "./c.test.ts"], String(dir), bunEnv);
      expect(stderr).toContain(" 1 pass\n 0 fail");
      expect(exitCode).toBe(0);
    }),
  );
});
