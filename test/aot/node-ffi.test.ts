import { describe, expect } from "bun:test";
import { bunEnv, bunExe, compileFixture, isASAN, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { copyFileSync } from "node:fs";
import { extname, join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { cCompiler } from "./harness/capabilities";
import { built, slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { readers } from "./harness/reads-of-null";
import { withoutCoreDump } from "./harness/without-core-dump";
import { withoutDebugInformation } from "./harness/without-debug-information";

const program = (library: string) => `import { dlopen, getRawPointer } from "node:ffi";
${library}
const { lib, functions } = dlopen(library, {
  echo_i8: { arguments: ["i8"], return: "i8" },
  echo_f32: { arguments: ["f32"], return: "f32" },
  echo_pointer: { arguments: ["pointer"], return: "pointer" },
  call_repeatedly: { arguments: ["function", "i32"], return: "i32" },
});
if (process.argv[2]) {
  const throws = lib.registerCallback({ arguments: ["i32"], return: "i32" }, () => {
    throw new Error();
  });
  functions.call_repeatedly(throws, 1);
}
const seen = [];
const bytes = new Uint8Array(4);
const callback = lib.registerCallback({ arguments: ["i32"], return: "i32" }, i => {
  seen.push(i);
  if (i === 2) lib.unregisterCallback(callback);
  return i * 2;
});
console.log(functions.echo_i8(-5), functions.echo_f32(0.25), functions.echo_pointer(bytes) === getRawPointer(bytes));
console.log(functions.call_repeatedly(callback, 5), seen.join());
for (const value of [128, 1]) {
  try {
    functions.echo_i8(value);
  } catch (error) {
    console.log(error.code);
  }
  lib.close();
}
`;

const ways = [["--compile"], ["--compile", "--aot"], ...(canTrim ? [["--compile", "--aot", "--trim"]] : [])];

(cCompiler && !unsupported ? describe.concurrent : describe.skip)("node:ffi in an executable", () => {
  for (const isEmbedded of [false, true]) {
    test.each(ways.map(way => [way.join(" "), way] as const))(
      `%s, ${isEmbedded ? "library embedded" : "library on disk"}`,
      (_, way) =>
        slot(async () => {
          const library = compileFixture(join(import.meta.dir, "../js/node/ffi/ffi.fixture.c"));
          const copy = "library" + extname(library);
          using dir = tempDir("node-ffi", {
            "program.js": program(
              isEmbedded
                ? `import library from "./${copy}" with { type: "file" };`
                : `const library = ${JSON.stringify(library)};`,
            ),
          });
          const folder = String(dir);
          copyFileSync(library, join(folder, copy));
          built(
            await spawned(
              [bunExe(), "build", ...way, ...withoutDebugInformation, "program.js", "--outfile", "program"],
              folder,
              bunEnv,
            ),
          );
          const { stdout, exitCode } = await spawned([join(folder, "program")], folder, bunEnv);
          expect({ stdout, exitCode }).toEqual({
            stdout: "-5 0.25 true\n6 0,1,2\nERR_INVALID_ARG_VALUE\nERR_FFI_LIBRARY_CLOSED\n",
            exitCode: 0,
          });
          const withoutCore = isWindows ? [] : ["/bin/sh", "-c", 'ulimit -c 0 && exec "$@"', "sh"];
          const aborted = await spawned([...withoutCore, join(folder, "program"), "throws"], folder, bunEnv);
          expect(aborted.stderr).toStartWith("Callbacks cannot throw an exception");
          expect(aborted.exitCode).toBe(134);
        }),
      600_000,
    );
  }

  async function compile(folder: string) {
    const flags = ["--compile", "--aot", ...withoutDebugInformation];
    built(await spawned([bunExe(), "build", ...flags, "program.ts", "--outfile", "program"], folder, bunEnv));
    return join(folder, "program");
  }

  // A sanitizer's run time defines signal() itself.
  test.skipIf(!isLinux || isASAN)(
    "a read of null throws after signal(), however the program calls it",
    () =>
      slot(async () => {
        using dir = tempDir("node-ffi-signal", {
          "program.ts": `import { dlopen } from "node:ffi";
${readers}const [path, name] = process.argv.slice(2);
const types = name === "signal" ? ["i32", "pointer"] : ["i32"];
const { functions } = dlopen(path === "null" ? null : path, { [name]: { arguments: types, return: "pointer" } });
name === "signal" ? functions[name](11, null) : functions[name](11);
let caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch (error) { if (error instanceof TypeError) caught++; }
console.log(caught);
`,
        });
        const program = await compile(String(dir));
        for (const way of [
          [libcPathForDlopen(), "signal"],
          ["null", "signal"],
          [compileFixture(join(import.meta.dir, "../js/node/ffi/ffi.fixture.c")), "restore_default_action"],
        ]) {
          const { stdout, exitCode } = await spawned(withoutCoreDump([program, ...way]), String(dir), bunEnv);
          expect({ way, stdout, exitCode }).toEqual({ way, stdout: "10\n", exitCode: 0 });
        }
      }),
    600_000,
  );
});
