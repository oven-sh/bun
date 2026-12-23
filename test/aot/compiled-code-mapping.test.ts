import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isGlibc, isLinux, libcPathForDlopen, readElf64ProgramHeaders, tempDir } from "harness";
import { chmodSync, copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findImage, imageHeader } from "./cli/compiled-image";
import { refusesExecuteOnlyStart } from "./execute-only-start";
import { isHardened } from "./hardened";
import { afterAll } from "./harness/default-timeout";
import "./harness/real-executables";
// One by one: the runner gives this file a process of its own and eight cases at once, beside two more like it: too many builds for four cores.
import { testOneByOne as test } from "./supported";

const program = `import { readFileSync } from "node:fs";
class Point {
  constructor(public x: number, public y: number) {}
  length(): number { return Math.sqrt(this.x * this.x + this.y * this.y); }
}
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(String(new Point(3, 4).length())) });
console.log(await (await fetch(server.url)).text());
await server.stop(true);
console.log(readFileSync("/proc/self/" + (process.argv[2] ?? "maps"), "utf8"));
`;

const seccompLauncher = `import { dlopen, FFIType, ptr } from "bun:ffi";
const libc = dlopen("libc.so.6", {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
});
const load = 0x20, jumpIfEqual = 0x15, jumpIfAnyBitSet = 0x45, answer = 0x06;
const allow = 0x7fff0000, permissionDenied = 0x00050000 | 13;
const systemCall = 0, architecture = 4, protection = 32, flags = 40, executable = 4, denyWrite = 0x800;
const [thisArchitecture, mmap, mprotect, pkeyMprotect, mremap] = process.arch === "arm64" ? [0xc00000b7, 222, 226, 288, 216] : [0xc000003e, 9, 10, 329, 25];
const instructions = [
  [load, 0, 0, architecture], [jumpIfEqual, 1, 0, thisArchitecture], [answer, 0, 0, allow],
  [load, 0, 0, systemCall],
  ...(process.argv[3] === "refuse-mremap" ? [[jumpIfEqual, 0, 1, mremap], [answer, 0, 0, permissionDenied]] : []),
  // MREMAP_DONTUNMAP, which Linux before 5.13 refuses for the pages of a file.
  ...(process.argv[3] === "refuse-dontunmap"
    ? [[jumpIfEqual, 0, 4, mremap], [load, 0, 0, flags], [jumpIfAnyBitSet, 0, 1, 4], [answer, 0, 0, 0x00050000 | 22], [load, 0, 0, systemCall]]
    : []),
  [jumpIfEqual, 0, 5, mmap],
  [load, 0, 0, protection], [jumpIfAnyBitSet, 0, 8, executable],
  [load, 0, 0, flags], [jumpIfAnyBitSet, 6, 0, denyWrite], [answer, 0, 0, permissionDenied],
  [jumpIfEqual, 1, 0, mprotect], [jumpIfEqual, 0, 3, pkeyMprotect],
  [load, 0, 0, protection], [jumpIfAnyBitSet, 0, 1, executable], [answer, 0, 0, permissionDenied],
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
const path = Buffer.from(process.argv[2] + "\\0");
const argv = new BigUint64Array([BigInt(ptr(path)), 0n]);
const setNoNewPrivileges = 38, setSeccomp = 22, filterMode = 2;
if (libc.symbols.prctl(setNoNewPrivileges, 1, 0, 0, 0)) throw new Error("PR_SET_NO_NEW_PRIVS was refused");
if (libc.symbols.prctl(setSeccomp, filterMode, ptr(filterProgram), 0, 0)) throw new Error("the filter was refused");
libc.symbols.execv(ptr(path), ptr(argv));
throw new Error("execv failed");
`;

const loadable = 1;
const [mayExecute, mayWrite, mayRead] = [1, 2, 4];

function loadSegments(path: string) {
  return readElf64ProgramHeaders(path)
    .filter(header => header.type === loadable)
    .map(header => ({ flags: header.flags, start: Number(header.offset), end: Number(header.offset + header.filesz) }));
}

async function run(cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signalCode: proc.signalCode };
}

async function build(directory: string) {
  const executable = join(directory, "program");
  const built = await run([
    bunExe(),
    "build",
    "--compile",
    "--aot",
    join(directory, "program.ts"),
    "--outfile",
    executable,
  ]);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
  return executable;
}

const folders: Disposable[] = [];
afterAll(() => folders.forEach(folder => folder[Symbol.dispose]()));

/** Builds for the first test that asks, and answers the same to the others. */
function builtOnce<Built>(files: Record<string, string>, build: (directory: string) => Promise<Built>) {
  let built: Promise<Built> | undefined;
  return () => {
    if (built) return built;
    const folder = tempDir("aot-code-mapping", files);
    folders.push(folder);
    return (built = build(String(folder)));
  };
}

const buildServer = builtOnce({ "program.ts": program, "launcher.ts": seccompLauncher }, async directory => {
  const executable = await build(directory);
  const file = readFileSync(executable);
  const image = findImage(file);
  const codeOffset = image + Number(file.readBigUInt64LE(image + imageHeader.codeOffset));
  return { executable, file, image, codeOffset, launcher: join(directory, "launcher.ts") };
});

function mappingsOf(output: string) {
  return output
    .split("\n")
    .map(line => line.split(/\s+/))
    .filter(words => /^[0-9a-f]+-[0-9a-f]+$/.test(words[0]))
    .map(([addresses, access, offset, , , path = ""]) => ({
      start: parseInt(addresses, 16),
      access,
      offset: parseInt(offset, 16),
      path,
    }));
}

test.skipIf(!isLinux)(
  "executable pages are file-backed and never writable",
  async () => {
    const { executable, codeOffset } = await buildServer();

    const { stdout, exitCode } = await run([executable]);
    expect({ firstLine: stdout.split("\n")[0], exitCode }).toEqual({ firstLine: "5", exitCode: 0 });
    const executableMappings = mappingsOf(stdout).filter(mapping => mapping.access.includes("x"));
    expect(executableMappings.filter(mapping => mapping.access.includes("w"))).toEqual([]);
    expect(
      executableMappings.filter(mapping => !mapping.path.startsWith("/") && !mapping.path.startsWith("[v")),
    ).toEqual([]);
    expect(executableMappings.filter(mapping => mapping.path === executable && mapping.offset === codeOffset)).toEqual([
      { start: expect.any(Number), access: "r-xp", offset: codeOffset, path: executable },
    ]);
  },
  120_000,
);

test.skipIf(!isLinux)(
  "the address of compiled code is independent of the executable and of libc",
  async () => {
    const { executable, codeOffset } = await buildServer();

    const distances = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const mappings = mappingsOf((await run([executable])).stdout);
        const code = mappings.find(
          mapping => mapping.access === "r-xp" && mapping.path === executable && mapping.offset === codeOffset,
        )!.start;
        const startOf = (isWanted: (path: string) => boolean) =>
          mappings.find(mapping => isWanted(mapping.path) && !mapping.offset)!.start;
        return {
          toExecutable: code - startOf(path => path === executable),
          toLibrary: code - startOf(path => /\/(libc|ld-)[^/]*$/.test(path)),
        };
      }),
    );
    expect(new Set(distances.map(distance => distance.toExecutable)).size).toBe(distances.length);
    expect(new Set(distances.map(distance => distance.toLibrary)).size).toBe(distances.length);
  },
  120_000,
);

test.skipIf(!isLinux)(
  "compiled code has its own read-execute segment and the rest of the payload is read-only",
  async () => {
    const { executable, file, image, codeOffset: code } = await buildServer();
    const end = code + Number(file.readBigUInt64LE(image + imageHeader.executableSize));
    expect(end).toBeLessThan(image + Number(file.readBigUInt64LE(image + imageHeader.size)));

    const segments = loadSegments(executable);
    expect(segments.filter(segment => segment.flags & mayWrite && segment.flags & mayExecute)).toEqual([]);
    expect(segments.find(segment => segment.start <= image && image < segment.end)).toEqual({
      flags: mayRead,
      start: expect.any(Number),
      end: code,
    });
    expect(segments.find(segment => segment.start <= code && code < segment.end)).toEqual({
      flags: mayRead | mayExecute,
      start: code,
      end,
    });
    expect(segments.filter(segment => segment.start >= end).map(segment => segment.flags)).toEqual([mayRead]);
  },
  120_000,
);

const programWithTables = `import { readFileSync } from "node:fs";
function nameOf(digit: number): string {
  switch (digit) {
    case 0: return "zero";
    case 1: return "one";
    case 2: return "two";
    case 3: return "three";
    case 4: return "four";
    case 5: return "five";
    case 6: return "six";
    case 7: return "seven";
    case 8: return "eight";
    case 9: return "nine";
    default: return "many";
  }
}
const words = Array.from("3141592653", digit => nameOf(Number(digit)));
console.log(words.join(" ").replace(/[aeiou\\u00e0-\\u00ff\\u0430-\\u044f]+/g, "").length * 0.125);
console.log(readFileSync("/proc/self/maps", "utf8"));
`;

function rowsOfMap(path: string, kind: string) {
  return readFileSync(path, "utf8")
    .split("\n")
    .map(line => line.split("\t"))
    .filter(fields => fields[0] === kind);
}

async function buildWithMap(directory: string) {
  const executable = join(directory, "program");
  const map = join(directory, "map");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "--aot", join(directory, "program.ts"), "--outfile", executable],
    env: { ...bunEnv, BUN_JSC_aotMapFilePath: map },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toEqual({
    stderr: expect.any(String),
    exitCode: 0,
  });
  return { executable, map };
}

const buildTables = builtOnce({ "program.ts": programWithTables }, buildWithMap);

test.skipIf(!isLinux || process.arch !== "x64")(
  "what lies between two functions halts",
  async () => {
    const { executable, map } = await buildTables();
    const file = readFileSync(executable);
    const image = findImage(file);
    const codeOffset = image + Number(file.readBigUInt64LE(image + imageHeader.codeOffset));
    const pieces = [
      ...rowsOfMap(map, "F").map(fields => ({ start: Number(fields[2]), size: Number(fields[3]) })),
      ...rowsOfMap(map, "U").map(fields => ({ start: Number(fields[1]), size: Number(fields[2]) })),
    ].sort((a, b) => a.start - b.start);
    expect(pieces.length).toBeGreaterThan(100);
    const paddingBytes = new Set<number>();
    let numberOfGaps = 0;
    let end = pieces[0].start;
    for (const piece of pieces) {
      // Shared code lies between functions too, in runs of whole kilobytes.
      if (piece.start > end && piece.start - end < 16) {
        numberOfGaps++;
        for (const byte of file.subarray(codeOffset + end, codeOffset + piece.start)) paddingBytes.add(byte);
      }
      end = Math.max(end, piece.start + piece.size);
    }
    expect(numberOfGaps).toBeGreaterThan(10);
    expect([...paddingBytes]).toEqual([0xf4]);
  },
  120_000,
);

// A program may listen for SIGTRAP, and then a breakpoint stops nothing. Instructions are whole words here, so each can be asked.
test.skipIf(!isLinux || process.arch !== "arm64")(
  "no word of the code is a breakpoint",
  async () => {
    const { executable } = await buildTables();
    const file = readFileSync(executable);
    const image = findImage(file);
    const codeOffset = image + Number(file.readBigUInt64LE(image + imageHeader.codeOffset));
    const executableSize = Number(file.readBigUInt64LE(image + imageHeader.executableSize));
    expect(executableSize).toBeGreaterThan(100_000);
    const breakpoints: number[] = [];
    for (let offset = 0; offset < executableSize; offset += 4)
      if ((file.readUInt32LE(codeOffset + offset) & 0xffe0001f) >>> 0 === 0xd4200000) breakpoints.push(offset);
    expect(breakpoints).toEqual([]);
  },
  120_000,
);

test.skipIf(!isLinux)(
  "a throw that names nothing has no data behind its call",
  async () => {
    using dir = tempDir("aot-code-mapping-throw", {
      "program.ts": `function total(lists: number[][] | null, index: number): number {
  let sum = 0;
  for (const value of lists![index]) sum += value;
  return sum;
}
for (const lists of [[[1, 2], [3]], null, [[4]]]) {
  try {
    console.log(total(lists, 0), Math.max(...lists![1]));
  } catch (error) {
    console.log((error as Error).constructor.name);
  }
}
`,
    });
    const { executable, map } = await buildWithMap(String(dir));
    expect(await run([executable])).toEqual({
      stdout: "3 3\nTypeError\nTypeError\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
    const stubs = rowsOfMap(map, "T").map(fields => fields.at(-1)!);
    expect(stubs.filter(name => name.startsWith("ThrowAtSite.WordInRegister"))).not.toEqual([]);
    expect(stubs.filter(name => name.startsWith("ThrowAtSite.WordsAfterCall"))).toEqual([]);
  },
  120_000,
);

test.skipIf(!isLinux)(
  "a throw names a text that is one of the last of very many",
  async () => {
    using dir = tempDir("aot-code-mapping-late-names", {
      "program.ts": `const names: string[] = [${Array.from({ length: 140_000 }, (_, index) => `"n${index}"`).join(",\n")}];
function read(o: { lastNameOfAll: number } | null): number { return o!.lastNameOfAll; }
function store(o: { lastStoreOfAll: number } | undefined): void { o!.lastStoreOfAll = 1; }
function call(o: { lastMethodOfAll?: () => number }): number { return o.lastMethodOfAll!(); }
function early(): number { const get = () => lastBindingOfAll; const value = get(); let lastBindingOfAll = 1; return value + lastBindingOfAll; }
for (const f of [() => read(null), () => store(undefined), () => call({}), early]) {
  try {
    console.log(f());
  } catch (error) {
    console.log(/last[A-Za-z]+/.exec((error as Error).message)![0]);
  }
}
console.log(names.length, names.at(-1));
`,
    });
    const { executable, map } = await buildWithMap(String(dir));
    expect(await run([executable])).toEqual({
      stdout: "lastNameOfAll\nlastStoreOfAll\nlastMethodOfAll\nlastBindingOfAll\n140000 n139999\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
    const stubs = rowsOfMap(map, "T").map(fields => fields.at(-1)!);
    expect(stubs.filter(name => name.startsWith("ThrowAtSite.WordInRegister"))).not.toEqual([]);
    expect(stubs.filter(name => name.startsWith("ThrowAtSite.WordsAfterCall"))).toEqual([]);
  },
  120_000,
);

test.skipIf(!isLinux)(
  "the constants and jump tables of compiled code lie behind it, in pages that cannot be executed",
  async () => {
    const { executable, map } = await buildTables();
    const file = readFileSync(executable);
    const image = findImage(file);
    const codeOffset = image + Number(file.readBigUInt64LE(image + imageHeader.codeOffset));
    const executableSize = Number(file.readBigUInt64LE(image + imageHeader.executableSize));
    const dataSize = image + Number(file.readBigUInt64LE(image + imageHeader.size)) - codeOffset - executableSize;

    const constants = {
      offset: file.readUInt32LE(image + imageHeader.constantsOffset),
      size: file.readUInt32LE(image + imageHeader.constantsSize),
    };
    expect(constants.size).toBeGreaterThan(0);
    expect(constants.offset).toBeGreaterThanOrEqual(executableSize);
    expect(constants.offset + constants.size).toBeLessThanOrEqual(executableSize + dataSize);
    for (const kind of ["F", "X", "XR"]) {
      const [offsetField, sizeField] = kind === "F" ? [2, 3] : [1, 2];
      const ends = rowsOfMap(map, kind).map(fields => Number(fields[offsetField]) + Number(fields[sizeField]));
      expect({ kind, isExecutable: ends.every(end => end <= executableSize) }).toEqual({ kind, isExecutable: true });
    }

    const roads: string[][] = [[executable]];
    if (Bun.which("setarch"))
      roads.push(["setarch", process.arch === "arm64" ? "aarch64" : "x86_64", "-R", executable]);
    for (const cmd of roads) {
      const { stdout, exitCode } = await run(cmd);
      expect({ firstLine: stdout.split("\n")[0], exitCode }).toEqual({ firstLine: "3.625", exitCode: 0 });
      const mappings = mappingsOf(stdout).filter(mapping => mapping.path === executable);
      const code = mappings.find(mapping => mapping.offset === codeOffset && mapping.access === "r-xp")!;
      expect(mappings.filter(mapping => mapping.start === code.start + executableSize)).toEqual([
        { start: code.start + executableSize, access: "r--p", offset: codeOffset + executableSize, path: executable },
      ]);
      expect(mappings.filter(mapping => mapping.access.includes("x") && mapping.offset > codeOffset)).toEqual([]);
    }
  },
  120_000,
);

test.skipIf(!isLinux || !isGlibc)(
  "the offsets of the stubs that native functions are called through lie behind the code, in pages that cannot be executed",
  async () => {
    using dir = tempDir("aot-code-mapping-ffi", {
      "program.ts": `import { dlopen, FFIType, JSCallback, ptr } from "bun:ffi";
const libc = dlopen("libc.so.6", {
  abs: { args: [FFIType.i32], returns: FFIType.i32 },
  qsort: { args: [FFIType.ptr, FFIType.u64, FFIType.u64, FFIType.function], returns: FFIType.void },
});
let calls = 0;
const compare = new JSCallback(() => (calls++, 0), { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 });
libc.symbols.qsort(ptr(new Int32Array([3, 1, 2])), 3, 4, compare.ptr);
console.log(libc.symbols.abs(-5), calls > 0);
`,
    });
    const { executable, map } = await buildWithMap(String(dir));
    expect(await run([executable])).toEqual({ stdout: "5 true\n", stderr: "", exitCode: 0, signalCode: null });

    const file = readFileSync(executable);
    const image = findImage(file);
    const codeOffset = image + Number(file.readBigUInt64LE(image + imageHeader.codeOffset));
    const codeSize = Number(file.readBigUInt64LE(image + imageHeader.codeSize));
    const executableSize = Number(file.readBigUInt64LE(image + imageHeader.executableSize));
    const endOfConstants =
      file.readUInt32LE(image + imageHeader.constantsOffset) + file.readUInt32LE(image + imageHeader.constantsSize);
    const stubs = rowsOfMap(map, "N").map(([, offset, size]) => ({ offset: Number(offset), size: Number(size) }));
    expect(stubs).toEqual([{ offset: expect.any(Number), size: expect.any(Number) }]);
    expect(stubs[0].offset + stubs[0].size).toBeLessThanOrEqual(executableSize);

    const start = Math.ceil(endOfConstants / 4) * 4;
    expect(start).toBeGreaterThanOrEqual(executableSize);
    const [invoke, context, contextSize, numberOfEntries, ...entries] = Array.from(
      { length: (codeSize - start) / 4 },
      (_, index) => file.readUInt32LE(codeOffset + start + index * 4),
    );
    expect({ end: context + contextSize, numberOfEntries }).toEqual({
      end: stubs[0].size,
      numberOfEntries: entries.length,
    });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries).toEqual([...new Set(entries)].sort((a, b) => a - b));
    expect([invoke, ...entries].filter(offset => offset >= context)).toEqual([]);
    expect(
      loadSegments(executable)
        .filter(segment => segment.start <= codeOffset + start && codeOffset + codeSize <= segment.end)
        .map(segment => segment.flags),
    ).toEqual([mayRead]);
  },
  120_000,
);

test.skipIf(!isLinux)("Bun has room for the program headers of an executable", async () => {
  const [note, descriptorSizeOffset, noteHeaderBytes] = [4, 4, 16];
  const rooms = readElf64ProgramHeaders(bunExe()).filter(header => header.type === note && header.align === 8n);
  expect(rooms.map(room => room.filesz)).toEqual([4104n]);
  const offset = Number(rooms[0].offset);
  const header = new DataView(
    await Bun.file(bunExe())
      .slice(offset, offset + noteHeaderBytes)
      .arrayBuffer(),
  );
  expect(header.getUint32(descriptorSizeOffset, true)).toBe(4088);
  expect(offset + noteHeaderBytes).toBeLessThan(1024);
});

test.skipIf(!isLinux)(
  "zero-initialized data of the runtime takes no bytes of the file",
  async () => {
    const sizesOf = (path: string) =>
      readElf64ProgramHeaders(path)
        .filter(header => header.type === loadable && header.memsz > header.filesz)
        .map(header => ({ filesz: header.filesz, memsz: header.memsz }));
    expect(sizesOf(bunExe())).not.toEqual([]);
    expect(sizesOf((await buildServer()).executable)).toEqual(sizesOf(bunExe()));
  },
  120_000,
);

const canMoveFileMappings = isLinux && !refusesExecuteOnlyStart;

async function placesOfCode(executable: string, codeOffset: number, cmd: string[]) {
  return await Promise.all(
    Array.from({ length: 4 }, async () => {
      const { stdout, stderr, exitCode, signalCode } = await run(cmd);
      expect({ firstLine: stdout.split("\n")[0], stderr, exitCode, signalCode }).toEqual({
        firstLine: "5",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
      return mappingsOf(stdout).filter(mapping => mapping.path === executable && mapping.offset === codeOffset);
    }),
  );
}

const isLinkedAtFixedAddress = (file: Buffer) => file.readUInt16LE(16) === 2;

async function expectRefusalToRunAtFixedAddress(cmd: string[]) {
  const { stdout, stderr, exitCode, signalCode } = await run(cmd);
  expect({ stdout, exitCode, signalCode }).toEqual({ stdout: "", exitCode: 1, signalCode: null });
  expect(stderr).toContain("its code can't be placed at a random address here, and it doesn't run at a fixed one");
}

function expectCodeAtAnotherAddressEachTime(places: Awaited<ReturnType<typeof placesOfCode>>) {
  const executablePlaces = places.map(mappings => mappings.filter(mapping => mapping.access.includes("x")));
  expect(executablePlaces.map(mappings => mappings.map(mapping => mapping.access))).toEqual(places.map(() => ["r-xp"]));
  expect(new Set(executablePlaces.map(mappings => mappings[0].start)).size).toBe(places.length);
}

test.skipIf(!isLinux || !isGlibc)(
  "runs from the segment the loader mapped when mmap with PROT_EXEC is refused",
  async () => {
    const { executable, file, codeOffset, launcher } = await buildServer();
    const cmd = [bunExe(), launcher, executable];
    if (!canMoveFileMappings && isLinkedAtFixedAddress(file)) return await expectRefusalToRunAtFixedAddress(cmd);
    const places = await placesOfCode(executable, codeOffset, cmd);
    if (canMoveFileMappings) expectCodeAtAnotherAddressEachTime(places);
  },
  120_000,
);

test.skipIf(!canMoveFileMappings || !isGlibc)(
  "moves the segment the loader mapped on a kernel without MREMAP_DONTUNMAP",
  async () => {
    const { executable: readable, codeOffset, launcher } = await buildServer();
    const unreadable = readable + "-unreadable-without-dontunmap";
    copyFileSync(readable, unreadable);
    chmodSync(unreadable, 0o111);
    for (const executable of [readable, unreadable]) {
      const places = await placesOfCode(executable, codeOffset, [bunExe(), launcher, executable, "refuse-dontunmap"]);
      expectCodeAtAnotherAddressEachTime(places);
      expect(places.map(mappings => mappings.length)).toEqual(places.map(() => 1));
    }
  },
);

test.skipIf(!canMoveFileMappings || !isGlibc)(
  "finds the shape sets among its constants on a kernel without MREMAP_DONTUNMAP",
  async () => {
    const source = join(import.meta.dir, "parallel", "untyped-loops", "lists-that-other-methods-store.cjs");
    using dir = tempDir("aot-constants-moved", { "lists.cjs": readFileSync(source), "launcher.ts": seccompLauncher });
    const executable = join(String(dir), "lists");
    const built = await run([
      bunExe(),
      "build",
      "--compile",
      "--aot",
      join(String(dir), "lists.cjs"),
      "--outfile",
      executable,
    ]);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
    const expected = await run([executable]);
    expect(expected.exitCode).toBe(0);
    expect(await run([bunExe(), join(String(dir), "launcher.ts"), executable, "refuse-dontunmap"])).toEqual(expected);
  },
);

test.skipIf(!isLinux || !isGlibc)(
  "refuses to start where its compiled code could only run at a fixed address",
  async () => {
    const { executable, file, launcher } = await buildServer();
    const cmd = [bunExe(), launcher, executable, "refuse-mremap"];
    if (isLinkedAtFixedAddress(file)) return await expectRefusalToRunAtFixedAddress(cmd);
    const { stdout, exitCode } = await run(cmd);
    expect({ firstLine: stdout.split("\n")[0], exitCode }).toEqual({ firstLine: "5", exitCode: 0 });
  },
  120_000,
);

test.skipIf(!isLinux || refusesExecuteOnlyStart)(
  "an executable that may be run but not read has its compiled code at another address each time",
  async () => {
    const { executable: readable, file, codeOffset } = await buildServer();
    const executable = readable + "-unreadable";
    copyFileSync(readable, executable);
    chmodSync(executable, 0o111);
    if (!canMoveFileMappings && isLinkedAtFixedAddress(file))
      return await expectRefusalToRunAtFixedAddress([executable]);
    const places = await placesOfCode(executable, codeOffset, [executable]);
    if (canMoveFileMappings) expectCodeAtAnotherAddressEachTime(places);
  },
  120_000,
);

// A further block of entries is mapped out of the executable's file. Where the file cannot be had the block is copied into fresh memory that is then made executable.
// An executable forbids itself just that at its start where the kernel knows how (PR_SET_MDWE with PR_MDWE_NO_INHERIT, Linux 6.7): there no more than the entries loaded with the code can be had.
// So each program asks the kernel what holds for it and says so in front of what it did.
const makes600Callbacks = `const { prctl } = dlopen(${JSON.stringify(isLinux ? libcPathForDlopen() : "")}, {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
}).symbols;
const getMDWE = 66;
const mayMakeMemoryExecutable = prctl(getMDWE, 0, 0, 0, 0) <= 0;
function make600Callbacks() {
  let sum = 0, made = 0;
  try {
    for (; made < 600; made++) { const n = made; sum += CFunction({ ptr: new JSCallback(() => n, { returns: "int32_t", args: [] }).ptr, returns: "int32_t", args: [] })(); }
  } catch (error) {
    return [mayMakeMemoryExecutable, "made", made, (error as Error).name].join(" ");
  }
  return [mayMakeMemoryExecutable, "called", sum].join(" ");
}
`;
const allOrWhatIsLoaded = ["true called 179700", "false made 256 RangeError"];

test.skipIf(!isLinux || refusesExecuteOnlyStart || process.geteuid!() === 0)(
  "an executable that may be run but not read makes more callbacks for native code than are loaded with its code",
  async () => {
    using dir = tempDir("aot-callbacks-unreadable", {
      "program.ts": `import { CFunction, dlopen, FFIType, JSCallback } from "bun:ffi";
${makes600Callbacks}console.log(make600Callbacks());
`,
    });
    const executable = await build(String(dir));
    const file = readFileSync(executable);
    chmodSync(executable, 0o111);
    if (!canMoveFileMappings && isLinkedAtFixedAddress(file)) return;
    const { stdout, exitCode } = await run([executable]);
    expect({ said: allOrWhatIsLoaded.indexOf(stdout.trimEnd()) >= 0 ? "one of the two" : stdout, exitCode }).toEqual({
      said: "one of the two",
      exitCode: 0,
    });
  },
  120_000,
);

test.skipIf(!isLinux)(
  "an executable that has no descriptor left makes more callbacks for native code than are loaded with its code",
  async () => {
    using dir = tempDir("aot-callbacks-without-descriptors", {
      "program.ts": `import { CFunction, dlopen, FFIType, JSCallback } from "bun:ffi";
import { openSync } from "node:fs";
${makes600Callbacks}let end = "no limit in sight";
try { for (let n = 0; n < 5000; n++) openSync("/dev/null", "r"); } catch (error) { end = (error as { code: string }).code; }
console.log(end, make600Callbacks());
`,
    });
    const executable = await build(String(dir));
    const { stdout, exitCode } = await run(["sh", "-c", `ulimit -n 300 && exec "$0"`, executable]);
    const said = stdout.trimEnd().replace(/^EMFILE /, "");
    expect({
      said: said !== stdout.trimEnd() && allOrWhatIsLoaded.includes(said) ? "one of the two" : stdout,
      exitCode,
    }).toEqual({ said: "one of the two", exitCode: 0 });
  },
  120_000,
);

test.skipIf(!isLinux || !isGlibc)(
  "attempts to make a callback for native code that are refused leave no address space behind",
  async () => {
    using dir = tempDir("aot-callbacks-refused", {
      "program.ts": `import { JSCallback } from "bun:ffi";
import { readFileSync } from "node:fs";
const mapped = () => Number(/VmSize:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))![1]);
const held: JSCallback[] = [];
let refused = 0;
const attempt = () => { try { held.push(new JSCallback(() => 1, { returns: "int32_t", args: [] })); } catch { refused++; } };
for (let n = 0; n < 300; n++) attempt();
const before = mapped();
for (let n = 0; n < 20000; n++) attempt();
console.log("made", held.length, "refused", refused, "grown by 64 MB", mapped() - before > 65536);
`,
      "launcher.ts": seccompLauncher,
    });
    const executable = await build(String(dir));
    expect(await run([bunExe(), join(String(dir), "launcher.ts"), executable])).toMatchObject({
      stdout: "made 256 refused 20044 grown by 64 MB false\n",
      exitCode: 0,
    });
  },
  120_000,
);

test.skipIf(!isLinux)(
  "an executable that the dynamic loader is started with runs its own code, not bytes of the loader's file",
  async () => {
    const { executable, file, codeOffset } = await buildServer();
    const interpreter = readElf64ProgramHeaders(executable).find(header => header.type === 3)!;
    const end = Number(interpreter.offset + interpreter.filesz) - 1;
    const cmd = [file.toString("latin1", Number(interpreter.offset), end), executable];
    // glibc's loader leaves the name of the executable where the kernel put its own, so the executable finds its file.
    const first = await run(cmd);
    if (first.exitCode === 1) {
      expect({ stdout: first.stdout, signalCode: first.signalCode }).toEqual({ stdout: "", signalCode: null });
      if (refusesExecuteOnlyStart)
        expect(first.stderr).toContain("the executable's own file can't be opened for reading");
      else
        expect({ canMoveFileMappings, stderr: first.stderr }).toEqual({
          canMoveFileMappings: false,
          stderr: expect.stringContaining("it doesn't run at a fixed one"),
        });
      return;
    }
    expectCodeAtAnotherAddressEachTime(await placesOfCode(executable, codeOffset, cmd));
  },
  120_000,
);

// A hardened build runs no compiled code out of another file: a-hardened-build-runs-no-compiled-code-out-of-another-file.test.ts.
test.skipIf(!isLinux || isHardened)(
  "a program that is compiled and run in one go lies at another address in every run",
  async () => {
    using dir = tempDir("aot-address-of-a-program", {
      "program.ts": `import { readFileSync } from "node:fs";
console.log(readFileSync("/proc/self/maps", "utf8"));
`,
    });
    // The kernel maps the data below a boundary of 2 MB, and on arm64 it draws from a few hundred of them: two runs can meet by chance.
    const seen = new Set<number>();
    let runsApart = 0;
    for (let turn = 0; turn < 6 && runsApart < 3; turn++) {
      const { stdout, exitCode } = await run([bunExe(), "run", "--debug-aot", join(String(dir), "program.ts")]);
      expect(exitCode).toBe(0);
      const starts = mappingsOf(stdout)
        .filter(mapping => mapping.path.includes("bun-compiled-program"))
        .map(mapping => mapping.start);
      expect(starts).not.toBeEmpty();
      if (!starts.some(start => seen.has(start))) runsApart++;
      for (const start of starts) seen.add(start);
    }
    expect(runsApart).toBe(3);
  },
  120_000,
);

test.skipIf(!isLinux || !Bun.which("setarch"))(
  "with ASLR disabled, compiled code runs from the segment the loader mapped",
  async () => {
    const { executable, codeOffset } = await buildServer();
    const starts = await Promise.all(
      Array.from({ length: 2 }, async () => {
        const mappings = mappingsOf(
          (await run(["setarch", process.arch === "arm64" ? "aarch64" : "x86_64", "-R", executable])).stdout,
        ).filter(mapping => mapping.path === executable);
        return {
          code: mappings.find(mapping => mapping.offset === codeOffset),
          count: mappings.filter(mapping => mapping.offset === codeOffset).length,
          first: mappings[0].start,
        };
      }),
    );
    expect(starts[0]).toEqual({
      code: { start: expect.any(Number), access: "r-xp", offset: codeOffset, path: executable },
      count: 1,
      first: expect.any(Number),
    });
    expect(starts[1]).toEqual(starts[0]);
  },
  120_000,
);

test.skipIf(!isLinux)(
  "the process writes to no page of the image",
  async () => {
    const { executable, file, image } = await buildServer();
    const end = image + Number(file.readBigUInt64LE(image + imageHeader.size));

    const { stdout, exitCode } = await run([executable, "smaps"]);
    expect(exitCode).toBe(0);
    const mappings = stdout.split(/\n(?=[0-9a-f]+-[0-9a-f]+ )/).map(text => {
      const [addresses, , offset, , , path = ""] = text.split("\n")[0].split(/\s+/);
      const [from, to] = addresses.split("-").map(address => parseInt(address, 16));
      return {
        path,
        start: parseInt(offset, 16),
        end: parseInt(offset, 16) + to - from,
        written: Number(/^Anonymous:\s+(\d+)/m.exec(text)?.[1]),
      };
    });
    const ofImage = mappings.filter(
      mapping => mapping.path === executable && mapping.start < end && mapping.end > image,
    );
    expect(ofImage.reduce((size, mapping) => size + mapping.end - mapping.start, 0)).toBeGreaterThanOrEqual(
      end - image,
    );
    expect(ofImage.filter(mapping => mapping.written)).toEqual([]);
  },
  120_000,
);

// GNU strip writes the file anew from its section headers, so each segment of the payload has to have a section.
const gnuStrip = Bun.which("strip");
const isGnuStrip =
  !!gnuStrip &&
  Bun.spawnSync({ cmd: [gnuStrip, "--version"], stderr: "ignore" }).stdout.toString().startsWith("GNU ");
const strippers: [string, string | null][] = [
  ["llvm-strip", Bun.which("llvm-strip")],
  ["GNU strip", isGnuStrip ? gnuStrip : null],
];

for (const [name, strip] of strippers) {
  test.skipIf(!isLinux || !strip)(
    `${name} leaves one copy of the payload`,
    async () => {
      const { executable, file: before } = await buildServer();
      const stripped = executable + "-stripped-by-" + name.replace(" ", "-");
      expect(await run([strip!, "-o", stripped, executable])).toMatchObject({ stderr: "", exitCode: 0 });
      const after = readFileSync(stripped);
      const header = before.subarray(findImage(before), findImage(before) + imageHeader.prefixSize);
      expect(after.indexOf(header)).toBeGreaterThan(0);
      expect(after.indexOf(header)).toBe(after.lastIndexOf(header));
      const { stdout, exitCode } = await run([stripped]);
      expect({ firstLine: stdout.split("\n")[0], exitCode }).toEqual({ firstLine: "5", exitCode: 0 });
    },
    120_000,
  );
}

const withoutProc = [
  "unshare",
  "--user",
  "--map-root-user",
  "--mount",
  "sh",
  "-c",
  'mount -t tmpfs none /proc && exec "$0"',
];
const canUnmountProc =
  isLinux && Bun.spawnSync({ cmd: [...withoutProc, "true"], stdout: "ignore", stderr: "ignore" }).exitCode === 0;

// AddressSanitizer warns on stderr where it cannot read /proc.
test.skipIf(!canUnmountProc || isASAN)(
  "runs without /proc",
  async () => {
    using dir = tempDir("aot-code-mapping-no-proc", {
      "program.ts": `console.log(require("node:fs").existsSync("/proc/self/exe"), [3, 4].map(x => x * x).join());`,
    });
    expect(await run([...withoutProc, await build(String(dir))])).toEqual({
      stdout: "false 9,16\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  },
  120_000,
);
