import { expect } from "bun:test";
import { bunEnv, bunExe, isLinux, libcPathForDlopen, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isHardened } from "./hardened";
import { spawned, withoutCoreDump } from "./harness/commands";
import { run as runCommand } from "./harness/run";
import { test } from "./supported";

// mmap answers -1 where it fails. The program asks for "> 0n": in a Bun with assertions, compiled code that negates a BigInt, as
// "!== -1n" does, stops at "ASSERTION FAILED: vm.isInitializingObject()" in operationAOTValueNegate.
const program = `import { cc, dlopen, FFIType } from "bun:ffi";
const libc = dlopen(${JSON.stringify(isLinux ? libcPathForDlopen() : "")}, {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  mmap: { args: [FFIType.ptr, FFIType.u64, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.i64], returns: FFIType.i64 },
});
const getMDWE = 66, read = 1, write = 2, execute = 4, isPrivate = 2, isAnonymous = 0x20;
const bits = libc.symbols.prctl(getMDWE, 0, 0, 0, 0);
const isGranted = libc.symbols.mmap(null, 4096, read | write | execute, isPrivate | isAnonymous, -1, 0) > 0n;
let compiler: unknown;
try {
  compiler = cc({ source: process.argv[2], symbols: { twice: { args: ["int"], returns: "int" } } }).symbols.twice(21);
} catch (error) {
  compiler = (error as { code?: string }).code;
}
console.log(JSON.stringify({ bits, isGranted, compiler }));
`;

const child = `const { stdout } = Bun.spawnSync({ cmd: [process.argv[2], "-e", "console.log(1 + 1)"], stdout: "pipe" });
console.write(stdout);
`;

async function run(cmd: string[]) {
  const { stdout, stderr, exitCode } = await runCommand(cmd);
  return { stdout, stderr, exitCode };
}

// Under Rosetta, FEX or QEMU the kernel names another architecture than the executable's, and the executable leaves the request out.
const isEmulated = (() => {
  if (!isLinux || process.arch !== "x64") return false;
  try {
    const kernel = readFileSync("/proc/sys/kernel/arch", "utf8");
    return kernel !== "" && !kernel.startsWith("x86_64");
  } catch {
    return false;
  }
})();

// The process that it starts dies of SIGSYS at prctl(PR_SET_MDWE), on any kernel.
const launcher = `import { dlopen, FFIType, ptr } from "bun:ffi";
const libc = dlopen(${JSON.stringify(isLinux ? libcPathForDlopen() : "")}, {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
});
const load = 0x20, jumpIfEqual = 0x15, answer = 0x06, allow = 0x7fff0000, killProcess = 0x80000000;
const systemCall = 0, firstArgument = 16, prctl = process.arch === "arm64" ? 167 : 157, setMDWE = 65;
const instructions = [
  [load, 0, 0, systemCall],
  [jumpIfEqual, 0, 3, prctl],
  [load, 0, 0, firstArgument],
  [jumpIfEqual, 0, 1, setMDWE],
  [answer, 0, 0, killProcess],
  [answer, 0, 0, allow],
];
const filter = new Uint8Array(instructions.length * 8);
const view = new DataView(filter.buffer);
instructions.forEach(([code, ifTrue, ifFalse, operand], i) => {
  view.setUint16(i * 8, code, true);
  view.setUint8(i * 8 + 2, ifTrue);
  view.setUint8(i * 8 + 3, ifFalse);
  view.setUint32(i * 8 + 4, operand, true);
});
const filterProgram = new BigUint64Array([BigInt(instructions.length), BigInt(ptr(filter))]);
const words = process.argv.slice(2).map(word => Buffer.from(word + "\\0"));
const argv = new BigUint64Array([...words.map(word => BigInt(ptr(word))), 0n]);
if (libc.symbols.prctl(38, 1, 0, 0, 0)) throw new Error("PR_SET_NO_NEW_PRIVS was refused");
if (libc.symbols.prctl(22, 2, ptr(filterProgram), 0, 0)) throw new Error("the filter was refused");
libc.symbols.execv(ptr(words[0]), ptr(argv));
throw new Error("execv failed");
`;

const buildWithOption = `const result = await Bun.build({
  entrypoints: ["./hello.ts"],
  compile: { aot: true, aotAllowExecutableMemory: true, outfile: "./by-option" },
});
console.log(result.success);
`;

async function build(directory: string, name: string, ...flags: string[]) {
  const executable = join(directory, flags.length ? name + "-with-flags" : name);
  const built = await run([
    bunExe(),
    "build",
    "--compile",
    "--aot",
    ...flags,
    join(directory, name + ".ts"),
    "--outfile",
    executable,
  ]);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
  return executable;
}

test.skipIf(!isLinux)(
  "an executable denies itself writable and executable memory where the kernel supports it",
  async () => {
    using dir = tempDir("aot-mdwe", { "program.ts": program, "twice.c": "int twice(int x) { return 2 * x; }\n" });
    const { stdout, stderr, exitCode } = await run([await build(String(dir), "program"), join(String(dir), "twice.c")]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const state = JSON.parse(stdout);
    expect([isHardened ? 1 : 3, 0, -1]).toContain(state.bits);
    if (state.bits > 0 || isHardened)
      expect(state).toMatchObject({ isGranted: false, compiler: "ERR_FFI_CC_DISABLED" });
    else expect(state).toMatchObject({ isGranted: true, compiler: 42 });
  },
  120_000,
);

test.skipIf(!isLinux || isHardened)(
  "a child process keeps its JIT",
  async () => {
    using dir = tempDir("aot-mdwe-child", { "child.ts": child });
    expect(await run([await build(String(dir), "child"), bunExe()])).toEqual({
      stdout: "2\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

test.skipIf(!isLinux || isHardened)(
  "an executable built with --aot-allow-executable-memory never asks the kernel to deny it",
  async () => {
    using dir = tempDir("aot-mdwe-not-asked", {
      "launcher.ts": launcher,
      "hello.ts": `console.log("hello");\n`,
      "build.ts": buildWithOption,
    });
    const directory = String(dir);
    const whereTheRequestKills = (...cmd: string[]) =>
      spawned(withoutCoreDump([bunExe(), join(directory, "launcher.ts"), ...cmd]), directory, bunEnv);
    const byDefault = await build(directory, "hello");
    const byFlag = await build(directory, "hello", "--aot-allow-executable-memory");
    expect(await runCommand([bunExe(), "build.ts"], directory)).toMatchObject({ stdout: "true\n", exitCode: 0 });

    const notAsked = { stdout: "hello\n", stderr: "", exitCode: 0, signal: null };
    const asked = isEmulated ? notAsked : { stdout: "", signal: "SIGSYS" };
    expect(await whereTheRequestKills(byDefault)).toMatchObject(asked);
    for (const executable of [byFlag, join(directory, "by-option")])
      expect(await whereTheRequestKills(executable)).toEqual(notAsked);

    // A program file carries the flag to the Bun that runs it.
    for (const [name, flags, expected] of [
      ["default.aot", [], asked],
      ["flag.aot", ["--aot-allow-executable-memory"], notAsked],
    ] as const) {
      const compile = [bunExe(), "compile", "--no-compile-runtime", ...flags, "hello.ts", "--outfile", name];
      expect(await runCommand(compile, directory)).toMatchObject({ exitCode: 0 });
      const started = await whereTheRequestKills(bunExe(), "--aot-program-file", join(directory, name));
      expect(started).toMatchObject(expected);
    }
  },
  240_000,
);

test.skipIf(!isLinux || isHardened)(
  "an executable built with --aot-allow-executable-memory keeps writable and executable memory",
  async () => {
    using dir = tempDir("aot-mdwe-allowed", {
      "program.ts": program,
      "twice.c": "int twice(int x) { return 2 * x; }\n",
    });
    const directory = String(dir);
    const executable = await build(directory, "program", "--aot-allow-executable-memory");
    expect(await run([executable, join(directory, "twice.c")])).toEqual({
      stdout: expect.stringMatching(/^\{"bits":(0|-1),"isGranted":true,"compiler":42\}\n$/),
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

test("--aot-allow-executable-memory requires --aot", async () => {
  using dir = tempDir("aot-mdwe-requires-aot", {
    "hello.ts": `console.log("hello");\n`,
    "build.ts": `try {
  await Bun.build({ entrypoints: ["./hello.ts"], compile: { aotAllowExecutableMemory: true, outfile: "./hello" } });
} catch (error) {
  console.log((error as Error).message);
}
`,
    // A string from the environment, such as "false", is no answer to a question of security.
    "not-a-boolean.ts": `try {
  await Bun.build({ entrypoints: ["./hello.ts"], compile: { aot: true, aotAllowExecutableMemory: "false" as any, outfile: "./hello" } });
  console.log("built");
} catch (error) {
  console.log((error as { code?: string }).code, (error as Error).message);
}
`,
  });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const flag = [bunExe(), "build", "--compile", "--aot-allow-executable-memory", "hello.ts", "--outfile", "hello"];
  expect(await runCommand(flag, directory, env)).toEqual({
    stdout: "",
    stderr: "error: --aot-allow-executable-memory requires --aot\n",
    exitCode: 1,
  });
  expect(await runCommand([bunExe(), "build.ts"], directory, env)).toMatchObject({
    stdout: "compile.aotAllowExecutableMemory requires compile.aot: true\n",
    exitCode: 0,
  });
  expect(await runCommand([bunExe(), "not-a-boolean.ts"], directory, env)).toMatchObject({
    stdout: expect.stringMatching(/^ERR_INVALID_ARG_TYPE .*aotAllowExecutableMemory.* boolean/),
    exitCode: 0,
  });
});
