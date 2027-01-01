import { expect } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { functionEntriesOfPayload, mostSectionsForDetours, readPe } from "../internal/trim/pe-file";
import { locksEnvironment } from "./hardened";
import { run as runCommand } from "./harness/run";
import { describe, test } from "./supported";

// The store that faults is an instruction of ntdll. What reports it is found through the frames of the program, the innermost of
// which are of compiled code.
const main = `import { dlopen } from "bun:ffi";
const { symbols } = dlopen("ntdll.dll", {
  RtlFillMemory: { args: ["usize", "usize", "i32"], returns: "void" },
});
function fill(address: number): string {
  symbols.RtlFillMemory(address, 8, 0);
  return "never printed";
}
console.log("printed");
console.log(fill(0xe8));
`;

// GetCurrentProcess() answers -1, which a filter answers for EXCEPTION_CONTINUE_EXECUTION. Windows comes to the filter through all
// frames of the thread. The functions are more than a megabyte of code, which is what one row covers on arm64.
const functionCount = 150;
const raises = `import { dlopen } from "bun:ffi";
const { symbols } = dlopen("kernel32.dll", {
  GetModuleHandleA: { args: ["ptr"], returns: "ptr" },
  GetProcAddress: { args: ["ptr", "ptr"], returns: "ptr" },
  SetUnhandledExceptionFilter: { args: ["ptr"], returns: "ptr" },
  RaiseException: { args: ["u32", "u32", "u32", "usize"], returns: "void" },
});
const kernel32 = symbols.GetModuleHandleA(Buffer.from("kernel32.dll\\0"));
symbols.SetUnhandledExceptionFilter(symbols.GetProcAddress(kernel32, Buffer.from("GetCurrentProcess\\0")));
const functions: ((numbers: number[]) => number)[] = [
${Array.from(
  { length: functionCount },
  (_, index) => `numbers => {
  symbols.RaiseException(0xe0000001, 0, 0, 0);
  ${Array.from({ length: 24 }, (_, at) => `numbers[${at}] = numbers[${at + 1}] * ${index + 2} + numbers[${at + 2}] / ${at + 3};`).join("\n")}
  return ${index};
},`,
).join("\n")}
];
let sum = 0;
for (const each of functions) sum += each(Array.from({ length: 26 }, (_, index) => index));
console.log(sum);
`;

/** The rows of the executable's exception directory that are about its payload cover the section of its code. */
function expectRowsOfCode(path: string) {
  const executable = readPe(path);
  const code = executable.sections.find(({ name }) => name === ".buncode")!;
  const rows = functionEntriesOfPayload(executable);
  expect(rows.map(({ start }) => start)).toEqual([code.address, ...rows.slice(0, -1).map(({ end }) => end)]);
  expect(Math.ceil(rows.at(-1)!.end / 4096) * 4096).toBe(code.address + code.virtualSize);
  for (const { record } of rows) expect(record).toBeGreaterThanOrEqual(code.address + code.virtualSize);
  return { rows: rows.length, codeSize: code.virtualSize };
}

/** An icon that needs more pages than the resources of Bun leave free. */
function createIcon() {
  const side = 256;
  const bitmap = Buffer.alloc(40 + side * side * 4 + (side * side) / 8);
  bitmap.writeUInt32LE(40, 0);
  bitmap.writeInt32LE(side, 4);
  bitmap.writeInt32LE(side * 2, 8);
  bitmap.writeUInt16LE(1, 12);
  bitmap.writeUInt16LE(32, 14);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(bitmap.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, bitmap]);
}

const run = (cmd: string[], dir: string) =>
  runCommand(cmd, dir, {
    ...bunEnv,
    ...(!locksEnvironment && { BUN_CRASH_REPORT_URL: "" }),
    BUN_ENABLE_CRASH_REPORTING: "0",
  });

async function build(dir: string, name: string, ...flags: string[]) {
  const built = await run([bunExe(), "build", "--compile", ...flags, "main.ts", "--outfile", name], dir);
  expect(built.stderr).not.toContain("error");
  expect(built.exitCode).toBe(0);
}

async function buildAndRun(dir: string, name: string, ...flags: string[]) {
  await build(dir, name, ...flags);
  return await run([join(dir, name)], dir);
}

const withAndWithoutIcon = [["compiled.exe"], ["icon.exe", "--windows-icon", "icon.ico"]];

test.skipIf(!isWindows || isASAN)(
  "a fault outside the executable under compiled code is reported",
  async () => {
    using dir = tempDir("fault-outside-the-executable", { "main.ts": main, "icon.ico": createIcon() });

    const bytecode = await buildAndRun(String(dir), "bytecode.exe", "--bytecode");
    expect(bytecode.stdout).toBe("printed\n");
    expect(bytecode.stderr).toContain("Segmentation fault at address 0xE8");

    for (const [name, ...flags] of withAndWithoutIcon) {
      const compiled = await buildAndRun(String(dir), name, "--aot", ...flags);
      expect(compiled.stdout).toBe("printed\n");
      expectRowsOfCode(join(String(dir), name));
      expect(readPe(join(String(dir), name)).sections.length).toBeLessThanOrEqual(mostSectionsForDetours);
      expect(compiled.stderr).toContain("Segmentation fault at address 0xE8");
      expect(compiled.stderr).toContain("Bun has crashed");
      expect(compiled.exitCode).toBe(bytecode.exitCode);
      // An access violation that nobody has handled.
      expect(compiled.exitCode >>> 0).not.toBe(0xc0000005);
    }
  },
  240_000,
);

describe.skipIf(!isWindows || isASAN).concurrent("an exception that is raised under compiled code", () => {
  const continued = { stdout: `${(functionCount * (functionCount - 1)) / 2}\n`, stderr: "", exitCode: 0 };

  test.each(withAndWithoutIcon)("reaches the top-level filter: %s", async (name, ...flags) => {
    using dir = tempDir("exception-under-compiled-code", { "main.ts": raises, "icon.ico": createIcon() });
    const ran = await buildAndRun(String(dir), name, "--aot", ...flags);
    const { rows, codeSize } = expectRowsOfCode(join(String(dir), name));
    expect(codeSize).toBeGreaterThan(1024 * 1024);
    expect(rows > 1).toBe(isArm64);
    expect(ran).toEqual(continued);
  });

  test("reaches the top-level filter: --aot-program-file", async () => {
    using dir = tempDir("exception-under-compiled-code", { "main.ts": raises });
    await build(String(dir), "main.aot", "--aot", "--no-compile-runtime");
    expect(await run([bunExe(), "--aot-program-file", "main.aot"], String(dir))).toEqual(continued);
  });
});
