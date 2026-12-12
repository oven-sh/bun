import { expect } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "./hardened";
import { run as runCommand } from "./harness/run";
import { test } from "./supported";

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

/** Whether the last row of the executable's exception directory is about its payload. */
async function hasRowOfPayload(path: string) {
  const file = Bun.file(path);
  const headers = new DataView(await file.slice(0, 4096).arrayBuffer());
  const fileHeader = headers.getUint32(0x3c, true) + 4;
  const optionalHeader = fileHeader + 20;
  const start = optionalHeader + headers.getUint16(fileHeader + 16, true);
  const sections = Array.from({ length: headers.getUint16(fileHeader + 2, true) }, (_, index) => {
    const section = start + index * 40;
    const word = (offset: number) => headers.getUint32(section + offset, true);
    const name = String.fromCharCode(...new Uint8Array(headers.buffer, section, 8)).replaceAll("\0", "");
    return { name, address: word(12), end: word(12) + Math.max(word(8), word(16)), offset: word(20) };
  });
  const directory = optionalHeader + 112 + 3 * 8;
  const lastRow = headers.getUint32(directory, true) + headers.getUint32(directory + 4, true) - sizeOfRow;
  const table = sections.find(it => lastRow >= it.address && lastRow < it.end);
  const payload = sections.find(it => it.name === ".bun" || it.name === ".bundata");
  if (!table || !payload) throw new Error(`${path} has no exception directory or no payload`);
  const offset = table.offset + lastRow - table.address;
  const row = new DataView(await file.slice(offset, offset + sizeOfRow).arrayBuffer());
  const [begin, end, record] = [0, 4, 8].map(at => row.getUint32(at, true));
  return begin >= payload.address && end > begin && record > payload.address;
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

test.skipIf(!isWindows || isArm64 || isASAN)(
  "a fault outside the executable under compiled code is reported",
  async () => {
    using dir = tempDir("fault-outside-the-executable", { "main.ts": main, "icon.ico": createIcon() });
    const run = (cmd: string[]) =>
      runCommand(cmd, String(dir), {
        ...bunEnv,
        ...(!locksEnvironment && { BUN_CRASH_REPORT_URL: "" }),
        BUN_ENABLE_CRASH_REPORTING: "0",
      });
    const buildAndRun = async (name: string, ...flags: string[]) => {
      const build = await run([bunExe(), "build", "--compile", ...flags, "main.ts", "--outfile", name]);
      expect(build.stderr).not.toContain("error");
      expect(build.exitCode).toBe(0);
      return await run([join(String(dir), name)]);
    };

    const bytecode = await buildAndRun("bytecode.exe", "--bytecode");
    expect(bytecode.stdout).toBe("printed\n");
    expect(bytecode.stderr).toContain("Segmentation fault at address 0xE8");

    for (const [name, ...flags] of [["compiled.exe"], ["icon.exe", "--windows-icon", "icon.ico"]]) {
      const compiled = await buildAndRun(name, "--aot", ...flags);
      expect(compiled.stdout).toBe("printed\n");
      expect(await hasRowOfPayload(join(String(dir), name))).toBe(true);
      expect(compiled.stderr).toContain("Segmentation fault at address 0xE8");
      expect(compiled.stderr).toContain("Bun has crashed");
      expect(compiled.exitCode).toBe(bytecode.exitCode);
      // An access violation that nobody has handled.
      expect(compiled.exitCode >>> 0).not.toBe(0xc0000005);
    }
  },
  240_000,
);
