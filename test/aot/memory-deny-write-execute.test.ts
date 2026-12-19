import { dlopen, FFIType } from "bun:ffi";
import { expect } from "bun:test";
import { bunEnv, bunExe, isLinux, libcPathForDlopen, tempDir } from "harness";
import { join } from "node:path";
import { isHardened } from "./hardened";
import { spawned } from "./harness/commands";
import { run as runCommand } from "./harness/run";
import { test } from "./supported";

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

// The process that it starts has the denial on before its first instruction, as under systemd's MemoryDenyWriteExecute=yes.
const launcherThatDenies = `import { dlopen, FFIType, ptr } from "bun:ffi";
const libc = dlopen(${JSON.stringify(isLinux ? libcPathForDlopen() : "")}, {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
});
const setMDWE = 65, refuseExecGain = 1;
const words = process.argv.slice(2).map(word => Buffer.from(word + "\\0"));
const argv = new BigUint64Array([...words.map(word => BigInt(ptr(word))), 0n]);
const path = ptr(words[0]), list = ptr(argv);
if (libc.symbols.prctl(setMDWE, refuseExecGain, 0, 0, 0)) throw new Error("PR_SET_MDWE was refused");
libc.symbols.execv(path, list);
throw new Error("execv failed");
`;

function kernelHasMDWE() {
  const getMDWE = 66;
  const { symbols } = dlopen(libcPathForDlopen(), {
    prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  });
  return symbols.prctl(getMDWE, 0, 0, 0, 0) >= 0;
}

const refusedByHardenedBun =
  " is not available in this build of Bun. Its executables only run code that was compiled into them\n";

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
    const whereTheRequestKills = (executable: string) =>
      spawned([bunExe(), join(directory, "launcher.ts"), executable], directory, bunEnv);
    const byDefault = await build(directory, "hello");
    const byFlag = await build(directory, "hello", "--aot-allow-executable-memory");
    expect(await runCommand([bunExe(), "build.ts"], directory)).toMatchObject({ stdout: "true\n", exitCode: 0 });

    const asked = { stdout: "", signal: "SIGSYS" };
    const notAsked = { stdout: "hello\n", stderr: "", exitCode: 0, signal: null };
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
      const started = await spawned(
        [bunExe(), join(directory, "launcher.ts"), bunExe(), "--aot-program-file", join(directory, name)],
        directory,
        bunEnv,
      );
      expect(started).toMatchObject(expected);
    }
  },
  240_000,
);

test.skipIf(!isLinux || isHardened)(
  "an executable built with --aot-allow-executable-memory keeps writable and executable memory",
  async () => {
    using dir = tempDir("aot-mdwe-allowed", {
      "launcher.ts": launcherThatDenies,
      "program.ts": program,
      "twice.c": "int twice(int x) { return 2 * x; }\n",
    });
    const directory = String(dir);
    const command = [await build(directory, "program", "--aot-allow-executable-memory"), join(directory, "twice.c")];
    expect(await run(command)).toEqual({
      stdout: expect.stringMatching(/^\{"bits":(0|-1),"isGranted":true,"compiler":42\}\n$/),
      stderr: "",
      exitCode: 0,
    });
    // The flag leaves the request out. It lifts no denial that the process inherits.
    if (!kernelHasMDWE()) return;
    expect(await run([bunExe(), join(directory, "launcher.ts"), ...command])).toEqual({
      stdout: JSON.stringify({ bits: 1, isGranted: false, compiler: "ERR_FFI_CC_DISABLED" }) + "\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

const rejected = {
  "hello.ts": `console.log("hello");\n`,
  "build.ts": `try {
  await Bun.build({ entrypoints: ["./hello.ts"], compile: { aot: process.argv[2] === "aot", aotAllowExecutableMemory: true, outfile: "./hello" } });
} catch (error) {
  console.log((error as Error).message);
}
`,
};

test.skipIf(isHardened)("--aot-allow-executable-memory requires --aot", async () => {
  using dir = tempDir("aot-mdwe-requires-aot", rejected);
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
});

test.skipIf(!isHardened)("a hardened build refuses --aot-allow-executable-memory", async () => {
  using dir = tempDir("aot-mdwe-hardened", rejected);
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const flag = [bunExe(), "compile", "--aot-allow-executable-memory", "hello.ts", "--outfile", "hello"];
  expect(await runCommand(flag, directory, env)).toEqual({
    stdout: "",
    stderr: "error: --aot-allow-executable-memory" + refusedByHardenedBun,
    exitCode: 1,
  });
  expect(await runCommand([bunExe(), "build.ts", "aot"], directory, env)).toMatchObject({
    stdout: "compile.aotAllowExecutableMemory" + refusedByHardenedBun,
    exitCode: 0,
  });
});
