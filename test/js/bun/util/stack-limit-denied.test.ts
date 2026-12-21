import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMusl, tempDir } from "harness";
import { constants } from "node:os";

// Denies prlimit64 to itself and to what it starts, as a sandbox may, and runs its arguments.
const launcher = `
  import { dlopen, ptr } from "bun:ffi";
  const { symbols } = dlopen("libc.so.6", { prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" } });
  const [errno, ...cmd] = process.argv.slice(2);
  const PR_SET_SECCOMP = 22, SECCOMP_MODE_FILTER = 2, PR_SET_NO_NEW_PRIVS = 38;
  const prlimit64 = process.arch === "x64" ? 302 : 261;
  const filter = new DataView(new ArrayBuffer(4 * 8));
  [
    [0x20, 0, 0, 0], // loads the number of the system call
    [0x15, 0, 1, prlimit64],
    [0x06, 0, 0, 0x00050000 | Number(errno)], // SECCOMP_RET_ERRNO
    [0x06, 0, 0, 0x7fff0000], // SECCOMP_RET_ALLOW
  ].forEach(([code, ifTrue, ifFalse, operand], i) => {
    filter.setUint16(i * 8, code, true);
    filter.setUint8(i * 8 + 2, ifTrue);
    filter.setUint8(i * 8 + 3, ifFalse);
    filter.setUint32(i * 8 + 4, operand, true);
  });
  const program = new BigUint64Array([4n, BigInt(ptr(filter))]);
  if (symbols.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) throw new Error("PR_SET_NO_NEW_PRIVS");
  if (symbols.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ptr(program), 0, 0)) throw new Error("PR_SET_SECCOMP");
  const { exitCode, signalCode } = Bun.spawnSync({ cmd, stdio: ["ignore", "inherit", "inherit"] });
  process.exit(signalCode ? 255 : exitCode);
`;

// The size of the main thread's stack was whatever lay in memory, so these failed only if that was a small number.
// AddressSanitizer ends a process that can't ask for its limits, and an assertion of WTF may end a debug build.
const canRun = isLinux && !isMusl && !isASAN && !isDebug;
describe.skipIf(!canRun).each(["EPERM", "ENOSYS"] as const)("without a limit for the stack, %s", errno => {
  test.concurrent.each([
    ["bun install", ["install"]],
    ["bun run", ["run", "hi"]],
    ["bun build", ["build", "index.ts"]],
    ["bun check", ["check", "index.ts"]],
  ])("%s reads its files", async (_, args) => {
    using dir = tempDir("stack-limit-denied", {
      "launcher.mjs": launcher,
      "package.json": JSON.stringify({ name: "a", scripts: { hi: "echo hi" } }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "index.ts": "export const one: number = 1;",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "launcher.mjs", String(constants.errno[errno]), bunExe(), ...args],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ output: exitCode ? stdout + stderr : "", exitCode }).toEqual({ output: "", exitCode: 0 });
  });
});
