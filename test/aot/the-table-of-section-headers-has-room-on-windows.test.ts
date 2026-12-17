// A Windows executable lists its sections in a table in front of the first of them. `bun build --compile` adds one section for the program, with `--aot` and
// without, and `--trim` adds sections around what it cuts out. The table can grow up to the address of the first section.
import { expect } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, tempDir } from "harness";
import { closeSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import "../bundler/compile-trim-features";
import { without } from "./harness/capabilities";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const headerSize = 40;
// Tools that start a program through Detours handle no more.
const mostSections = 32;
// Three for the program, one for what the table of functions gives up, and eleven for cuts. With fewer, every executable grows.
const leastFreeSlots = 15;

function sectionTableOf(path: string) {
  const bytes = Buffer.alloc(4096);
  const file = openSync(path, "r");
  try {
    readSync(file, bytes, 0, bytes.length, 0);
  } finally {
    closeSync(file);
  }
  const fileHeader = bytes.readUInt32LE(0x3c) + 4;
  const count = bytes.readUInt16LE(fileHeader + 2);
  const table = fileHeader + 20 + bytes.readUInt16LE(fileHeader + 16);
  const sections = Array.from({ length: count }, (_, index) => {
    const header = bytes.subarray(table + index * headerSize, table + (index + 1) * headerSize);
    return {
      name: header.toString("latin1", 0, 8).replace(/\0+$/, ""),
      address: header.readUInt32LE(12),
      sizeInFile: header.readUInt32LE(16),
      offsetInFile: header.readUInt32LE(20),
    };
  });
  const slotsUpTo = (end: number) => Math.floor((end - table) / headerSize) - count;
  return {
    names: sections.map(section => section.name).join(" "),
    count,
    freeSlotsInFile: slotsUpTo(
      Math.min(...sections.filter(section => section.sizeInFile).map(section => section.offsetInFile)),
    ),
    freeSlots: slotsUpTo(Math.min(...sections.map(section => section.address))),
  };
}

const describeTable = (name: string, table: ReturnType<typeof sectionTableOf>) =>
  `${name}: ${table.count} sections, ${table.freeSlotsInFile} free slots in front of the data in the file, ${table.freeSlots} in front of the first section: ${table.names}`;

test.skipIf(!isWindows)("Bun leaves room for the sections that a build adds", () => {
  const table = sectionTableOf(bunExe());
  console.error(describeTable("bun", table));
  expect(table.count + table.freeSlots).toBeGreaterThanOrEqual(mostSections);
  if (!isDebug) expect(mostSections - table.count).toBeGreaterThanOrEqual(leastFreeSlots);
});

for (const flags of [[], ["--aot"], ["--trim"], ["--aot", "--trim"]]) {
  const canBuild = isWindows && !(flags.includes("--trim") && without("--trim support"));
  const declared = canBuild ? test : test.skip;
  declared(
    `an executable built with ${JSON.stringify(flags)} runs`,
    async () => {
      using dir = tempDir("section-headers", { "program.js": `console.log("ran");` });
      const folder = String(dir);
      const build = await spawned(
        [bunExe(), "build", "--compile", ...flags, "program.js", "--outfile", "program.exe"],
        folder,
        bunEnv,
      );
      built(build);
      const executable = join(folder, "program.exe");
      const table = sectionTableOf(executable);
      console.error(describeTable(`bun build --compile ${flags.join(" ")}, ${Bun.file(executable).size} bytes`, table));
      expect(table.count).toBeLessThanOrEqual(mostSections);
      expect(table.names).toEndWith(flags.includes("--aot") ? " .bundata .buncode .bundata" : " .bun");
      const run = await spawned([join(folder, "program.exe")], folder, bunEnv);
      expect({ stdout: run.stdout, exitCode: run.exitCode }).toEqual({ stdout: "ran\n", exitCode: 0 });
    },
    300_000,
  );
}

// The sections that --trim removes have no data in the file. Other code in the process can still read through them.
test.skipIf(!isWindows || !!without("--trim support"))(
  "every page of every section of a trimmed executable can be read",
  async () => {
    using dir = tempDir("removed-sections", {
      "program.js": `
        import { dlopen, read } from "bun:ffi";
        const { symbols } = dlopen("kernel32.dll", { GetModuleHandleW: { args: ["ptr"], returns: "ptr" } });
        const image = symbols.GetModuleHandleW(null);
        const fileHeader = image + read.u32(image, 0x3c) + 4;
        const table = fileHeader + 20 + read.u16(fileHeader, 16);
        let removed = 0;
        for (let index = 0; index < read.u16(fileHeader, 2); index++) {
          const header = table + index * ${headerSize};
          const name = Array.from({ length: 8 }, (_, at) => String.fromCharCode(read.u8(header, at))).join("");
          const size = read.u32(header, 8);
          const start = image + read.u32(header, 12);
          let sum = 0;
          for (let at = 0; at < size; at += 4096) sum += read.u8(start, at);
          if (name === ".trimmed" && sum === 0) removed++;
        }
        console.log(removed > 0 ? "read" : "nothing was removed");
      `,
    });
    const folder = String(dir);
    const build = await spawned(
      [bunExe(), "build", "--compile", "--trim", "program.js", "--outfile", "program.exe"],
      folder,
      bunEnv,
    );
    built(build);
    const run = await spawned([join(folder, "program.exe")], folder, bunEnv);
    expect({ stdout: run.stdout, exitCode: run.exitCode }).toEqual({ stdout: "read\n", exitCode: 0 });
  },
  300_000,
);
