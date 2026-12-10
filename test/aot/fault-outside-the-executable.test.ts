import { expect } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "./hardened";
import { run as runCommand } from "./harness/run";
import { test } from "./supported";

const isCovered = isWindows && !isArm64 && !isASAN;
if (!isCovered) console.error("SKIPPED: fault-outside-the-executable.test.ts: it is about Windows on x64 alone");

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

const sizeOfRow = 12;

/** Whether the last row of the executable's exception directory is about its payload, and the bytes behind the rows. */
async function readExceptionDirectory(path: string) {
  const file = Bun.file(path);
  const headers = new DataView(await file.slice(0, 4096).arrayBuffer());
  const fileHeader = headers.getUint32(0x3c, true) + 4;
  const start = fileHeader + 20 + headers.getUint16(fileHeader + 16, true);
  const sections = Array.from({ length: headers.getUint16(fileHeader + 2, true) }, (_, index) => {
    const section = start + index * 40;
    const word = (offset: number) => headers.getUint32(section + offset, true);
    const name = String.fromCharCode(...new Uint8Array(headers.buffer, section, 8)).replaceAll("\0", "");
    return { name, size: word(8), address: word(12), sizeInFile: word(16), offset: word(20) };
  });
  const table = sections.find(it => it.name === ".pdata");
  const payload = sections.find(it => it.name === ".bun" || it.name === ".bundata");
  if (!table || !payload) throw new Error(`${path} has no .pdata or no payload`);
  const end = table.offset + table.size;
  const row = new DataView(await file.slice(end - sizeOfRow, end).arrayBuffer());
  const room = Math.min(Math.ceil(table.size / 4096) * 4096, table.sizeInFile) - table.size;
  return { hasRow: row.getUint32(0, true) >= payload.address, room };
}

test.skipIf(!isCovered)(
  "a fault outside the executable under compiled code is reported",
  async () => {
    using dir = tempDir("fault-outside-the-executable", { "main.ts": main });
    const run = (cmd: string[]) =>
      runCommand(cmd, String(dir), {
        ...bunEnv,
        ...(!locksEnvironment && { BUN_CRASH_REPORT_URL: "" }),
        BUN_ENABLE_CRASH_REPORTING: "0",
      });
    const buildAndRun = async (flag: string, name: string) => {
      const build = await run([bunExe(), "build", "--compile", flag, "main.ts", "--outfile", name]);
      expect(build.stderr).not.toContain("error");
      expect(build.exitCode).toBe(0);
      return await run([join(String(dir), name)]);
    };

    const bytecode = await buildAndRun("--bytecode", "bytecode.exe");
    expect(bytecode.stdout).toBe("printed\n");
    expect(bytecode.stderr).toContain("Segmentation fault at address 0xE8");

    const compiled = await buildAndRun("--aot", "compiled.exe");
    expect(compiled.stdout).toBe("printed\n");

    const { hasRow, room } = await readExceptionDirectory(join(String(dir), "compiled.exe"));
    if (!hasRow && room < sizeOfRow) {
      console.error("SKIPPED: fault-outside-the-executable.test.ts: .pdata of this Bun has no room for a row");
      return;
    }
    expect(hasRow).toBe(true);

    expect(compiled.stderr).toContain("Segmentation fault at address 0xE8");
    expect(compiled.stderr).toContain("Bun has crashed");
    expect(compiled.exitCode).toBe(bytecode.exitCode);
    // An access violation that nobody has handled.
    expect(compiled.exitCode >>> 0).not.toBe(0xc0000005);
  },
  120_000,
);
