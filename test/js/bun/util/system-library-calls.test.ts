import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, isArm64, isASAN, isDebug, isMacOS, strictSystemAllocatorEnv } from "harness";
import { join } from "path";
import { pins } from "../../../../scripts/build/ci-images/spec.ts";
import { groups } from "./system-library-calls-fixture";

const fixture = join(import.meta.dir, "system-library-calls-fixture.ts");
const divisor = isDebug || isASAN ? "10" : "1";
// The frameworks behind these write logs of their own to stdout and stderr.
const logsOnMacOS = ["images", "web views", "secrets"];
const complaint = /malloc|alloc|freed|corrupt|panic|crash|abort|signal|fault/i;
// Homebrew's LLVM, which builds Bun on macOS. The static initializers of LLVM 23 call
// operator new(size, std::align_val_t(4), std::nothrow), and LLVM aborts with "LLVM ERROR: out of memory" on null.
const libLLVM = `${isArm64 ? "/opt/homebrew" : "/usr/local"}/opt/llvm@${pins.llvm.version.split(".")[0]}/lib/libLLVM.dylib`;
const hasLLVM = isMacOS && existsSync(libLLVM);

describe.each([
  ["the system allocator as it is", { MallocDebugReport: "crash" }],
  ["the system allocator checking itself", strictSystemAllocatorEnv],
])("with %s", (_, env) => {
  test.concurrent.each(Object.keys(groups))(
    "%s",
    async group => {
      // How far the others have got when a process exits differs from run to run.
      for (let run = group.startsWith("process.exit") ? 10 : 1; run > 0; run--) {
        await using child = Bun.spawn({
          cmd: [bunExe(), fixture, group, divisor],
          env: { ...bunEnv, ...env },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
        const hasLogs = isMacOS && logsOnMacOS.includes(group);
        const relevant = hasLogs
          ? stderr
              .split("\n")
              .filter(line => complaint.test(line))
              .join("\n")
          : stderr;
        expect({
          stdout: hasLogs ? stdout.slice(stdout.lastIndexOf("\n", stdout.length - 2) + 1) : stdout,
          stderr: relevant,
          exitCode,
          signalCode: child.signalCode,
        }).toEqual({
          stdout: "done\n",
          stderr: "",
          exitCode: 0,
          signalCode: null,
        });
      }
    },
    180_000,
  );

  test.concurrent.skipIf(!hasLLVM)("a library that calls operator new with an alignment of 4 loads", async () => {
    await using child = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `require("bun:ffi").dlopen(process.argv[1], { LLVMContextCreate: { returns: "ptr" } }); console.log("done");`,
        libLLVM,
      ],
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    expect({ stdout, stderr, exitCode, signalCode: child.signalCode }).toEqual({
      stdout: "done\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});

// dyld would write every use of an operator new or delete that the executable exports, each time a process starts. The
// library of ASAN has some.
test.skipIf(!isMacOS || isASAN)("dyld points no use of an operator in the shared cache at the executable", async () => {
  await using child = Bun.spawn({
    cmd: [bunExe(), "-e", "0"],
    env: { ...bunEnv, DYLD_PRINT_BINDINGS: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([child.stderr.text(), child.exited]);
  const lines = stderr.split("\n");
  expect({
    dyldPrintedItsBindings: lines.some(line => line.startsWith("dyld[")),
    patchesOfTheSharedCache: lines.filter(line => line.includes("cache patch")),
    exitCode,
  }).toEqual({ dyldPrintedItsBindings: true, patchesOfTheSharedCache: [], exitCode: 0 });
});
