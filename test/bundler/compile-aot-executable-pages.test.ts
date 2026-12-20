import { afterAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isLinux,
  isMacOS,
  isWindows,
  preadExact,
  readElf64ProgramHeaders,
  tempDirWithBunTypes,
} from "harness";
import { closeSync, openSync, readFileSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { isHardened } from "../aot/hardened";
import { unsupported } from "../aot/harness/compiler";
import { raiseDefaultTimeout } from "../aot/harness/default-timeout";
import "../aot/harness/real-executables";
import { copyWithoutDebugInformation } from "../aot/harness/without-debug-information";
import { canTrim } from "./compile-trim-features";

raiseDefaultTimeout(120_000);

type Part = {
  name: string;
  address: number;
  size: number;
  offset: number;
  sizeInFile: number;
  canWrite: boolean;
  canExecute: boolean;
};

function readName(file: Buffer, at: number, length: number) {
  return file.toString("latin1", at, at + length).replace(/\0.*$/s, "");
}

/** What the loader maps. */
function readElf(file: Buffer): Part[] {
  const table = Number(file.readBigUInt64LE(32));
  const PT_LOAD = 1;
  return Array.from({ length: file.readUInt16LE(56) }, (_, index) => table + index * 56)
    .filter(at => file.readUInt32LE(at) === PT_LOAD)
    .map(at => ({
      name: "",
      address: Number(file.readBigUInt64LE(at + 16)),
      size: Number(file.readBigUInt64LE(at + 40)),
      offset: Number(file.readBigUInt64LE(at + 8)),
      sizeInFile: Number(file.readBigUInt64LE(at + 32)),
      canWrite: !!(file.readUInt32LE(at + 4) & 2),
      canExecute: !!(file.readUInt32LE(at + 4) & 1),
    }));
}

function readMachO(file: Buffer): Part[] {
  const LC_SEGMENT_64 = 0x19;
  const segments: Part[] = [];
  let at = 32;
  for (let index = 0; index < file.readUInt32LE(16); index++) {
    if (file.readUInt32LE(at) === LC_SEGMENT_64) {
      const access = file.readUInt32LE(at + 56) | file.readUInt32LE(at + 60);
      segments.push({
        name: readName(file, at + 8, 16),
        address: Number(file.readBigUInt64LE(at + 24)),
        size: Number(file.readBigUInt64LE(at + 32)),
        offset: Number(file.readBigUInt64LE(at + 40)),
        sizeInFile: Number(file.readBigUInt64LE(at + 48)),
        canWrite: !!(access & 2),
        canExecute: !!(access & 4),
      });
    }
    at += file.readUInt32LE(at + 4);
  }
  return segments;
}

function readPortableExecutable(file: Buffer): Part[] {
  const headers = file.readUInt32LE(0x3c);
  const table = headers + 24 + file.readUInt16LE(headers + 20);
  return Array.from({ length: file.readUInt16LE(headers + 6) }, (_, index) => table + index * 40).map(at => ({
    name: readName(file, at, 8),
    address: file.readUInt32LE(at + 12),
    size: file.readUInt32LE(at + 8),
    offset: file.readUInt32LE(at + 20),
    sizeInFile: file.readUInt32LE(at + 16),
    canWrite: !!(file.readUInt32LE(at + 36) & 0x8000_0000),
    canExecute: !!(file.readUInt32LE(at + 36) & 0x2000_0000),
  }));
}

const readParts = isWindows ? readPortableExecutable : isMacOS ? readMachO : readElf;

const isPayload = ({ name }: Part) =>
  isWindows ? [".bun", ".bundata", ".buncode"].includes(name) : ["__BUN", "__BUN_CODE", "__BUN_DATA"].includes(name);

async function run(cmd: string[], cwd: string) {
  await using child = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { stdout, stderr, exitCode };
}

test.skipIf(unsupported !== undefined || !(isLinux || isMacOS || isWindows))(
  "only the pages that hold code are executable",
  async () => {
    const text = "a text that the program prints";
    using dir = tempDirWithBunTypes("compile-aot-executable-pages", {
      "tsconfig.json": `{ "compilerOptions": { "types": ["bun"] } }`,
      "main.ts": `console.log(${JSON.stringify(text)});`,
      "other.ts": `console.log("another program");`,
    });
    const folder = String(dir);
    const extension = isWindows ? ".exe" : "";
    const executable = join(folder, "main" + extension);
    const build = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", executable], folder);
    expect({ stderr: build.exitCode ? build.stderr : "", exitCode: build.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    expect(await run([executable], folder)).toEqual({ stdout: text + "\n", stderr: "", exitCode: 0 });

    const file = readFileSync(executable);
    const parts = readParts(file);
    expect(parts.filter(part => part.canWrite && part.canExecute)).toEqual([]);

    // The text is data of the program, wherever it lies.
    const placesOfText: number[] = [];
    for (let at = file.indexOf(text); at >= 0; at = file.indexOf(text, at + 1)) placesOfText.push(at);
    expect(placesOfText).not.toBeEmpty();
    const isInside = (place: number) => (part: Part) =>
      place >= part.offset && place < part.offset + part.sizeInFile && part.canExecute;
    expect(placesOfText.filter(place => parts.some(isInside(place)))).toEqual([]);

    if (isLinux) return;

    const payload = parts.filter(isPayload);
    expect(payload.map(part => [part.name, part.canWrite, part.canExecute])).toEqual(
      isWindows
        ? [
            [".bundata", false, false],
            [".buncode", false, true],
            [".bundata", false, false],
          ]
        : [
            ["__BUN", false, false],
            ["__BUN_CODE", false, true],
            ["__BUN_DATA", false, false],
          ],
    );
    for (let index = 1; index < payload.length; index++) {
      const previous = payload[index - 1]!;
      expect(payload[index]).toMatchObject({
        address: previous.address + previous.size,
        offset: previous.offset + previous.size,
      });
    }

    // An executable with compiled code is the template of one without: its parts are replaced.
    const other = join(folder, "other" + extension);
    const cmd = [bunExe(), "build", "--compile", `--compile-executable-path=${executable}`, "other.ts"];
    const second = await run([...cmd, "--outfile", other], folder);
    expect({ stderr: second.exitCode ? second.stderr : "", exitCode: second.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    const partsOfOther = readParts(readFileSync(other));
    expect(partsOfOther.filter(isPayload)).toMatchObject([{ name: isWindows ? ".bun" : "__BUN", canExecute: false }]);
    expect(partsOfOther.length).toBe(parts.length - 2);
    expect(await run([other], folder)).toEqual({ stdout: "another program\n", stderr: "", exitCode: 0 });
  },
);

// `patchelf --set-interpreter` writes a path of a loader that is longer than the one that was there: so it does to the Bun of nixpkgs.
// patchelf 0.15 then puts a page in front of the file, and a writable PT_LOAD of its own over that page for the ELF header, the
// program headers and the path. The first PT_LOAD of the linker, with Bun's room for more program headers in it, begins a page into
// the file. This writes the same file: no lane of CI has patchelf.
const loaderPathInFront = (path: Buffer) => Buffer.concat([Buffer.alloc(40, "/"), path]);
// Bun lets the program headers grow in the first 4096 bytes of the file, whatever the size of a page is.
const sizeOfFront = 4096;

function writeWithSegmentInFront(source: string, target: string, residue?: Buffer): number {
  const [PT_LOAD, PT_INTERP, PT_PHDR] = [1, 3, 6];
  const from = openSync(source, "r");
  const to = openSync(target, "w", 0o755);
  try {
    const header = preadExact(from, 0, 64);
    const sectionTable = Number(header.readBigUInt64LE(40));
    const table = preadExact(from, Number(header.readBigUInt64LE(32)), header.readUInt16LE(56) * 56);
    const segments = Array.from({ length: table.length / 56 }, (_, index) =>
      table.subarray(index * 56, index * 56 + 56),
    );
    const typeOf = (segment: Buffer) => segment.readUInt32LE(0);
    const firstLoad = segments.findIndex(segment => typeOf(segment) === PT_LOAD);
    const page = segments[firstLoad]!.readBigUInt64LE(48);
    const front = segments[firstLoad]!.readBigUInt64LE(16) - page;
    const oldPath = segments.find(segment => typeOf(segment) === PT_INTERP)!;
    const oldPathAt = oldPath.readBigUInt64LE(8);
    // Longer, as a path into /nix/store is, and the same loader.
    const path = loaderPathInFront(preadExact(from, Number(oldPathAt), Number(oldPath.readBigUInt64LE(32))));

    const set = (segment: Buffer, offset: bigint, address: bigint, size: bigint) =>
      [offset, address, address, size, size].forEach((value, field) => segment.writeBigUInt64LE(value, 8 + field * 8));
    for (const segment of segments) segment.writeBigUInt64LE(segment.readBigUInt64LE(8) + page, 8);
    const segmentInFront = Buffer.alloc(56);
    segmentInFront.writeUInt32LE(PT_LOAD, 0);
    segmentInFront.writeUInt32LE(6 /* RW */, 4);
    set(segmentInFront, 0n, front, page);
    segmentInFront.writeBigUInt64LE(page, 48);
    segments.splice(firstLoad, 0, segmentInFront);
    const pathAt = BigInt(64 + segments.length * 56);
    for (const segment of segments) {
      if (typeOf(segment) === PT_PHDR) set(segment, 64n, front + 64n, BigInt(segments.length * 56));
      if (typeOf(segment) === PT_INTERP) set(segment, pathAt, front + pathAt, BigInt(path.length));
    }

    const inFront = Buffer.alloc(Number(page));
    header.copy(inFront);
    inFront.writeBigUInt64LE(64n, 32);
    inFront.writeBigUInt64LE(BigInt(sectionTable) + page, 40);
    inFront.writeUInt16LE(segments.length, 56);
    Buffer.concat(segments).copy(inFront, 64);
    path.copy(inFront, Number(pathAt));
    residue?.copy(inFront, sizeOfFront - residue.length);
    writeSync(to, inFront);
    const piece = Buffer.allocUnsafe(16 * 1024 * 1024);
    let length: number;
    while ((length = readSync(from, piece, 0, piece.length, null)) > 0) {
      let written = 0;
      while (written < length) written += writeSync(to, piece, written, length - written);
    }

    // patchelf leaves the table of sections where it was in the file, so it is a page further on as well. `.interp` names
    // the path where it is now.
    const sections = preadExact(from, sectionTable, header.readUInt16LE(60) * 64);
    for (let at = 64; at < sections.length; at += 64) {
      const isPath = sections.readBigUInt64LE(at + 24) === oldPathAt;
      const [address, offset, size] = isPath
        ? [front + pathAt, pathAt, BigInt(path.length)]
        : [
            sections.readBigUInt64LE(at + 16),
            sections.readBigUInt64LE(at + 24) + page,
            sections.readBigUInt64LE(at + 32),
          ];
      [address, offset, size].forEach((value, field) => sections.writeBigUInt64LE(value, at + 16 + field * 8));
    }
    writeSync(to, sections, 0, sections.length, sectionTable + Number(page));
    return Number(page);
  } finally {
    closeSync(from);
    closeSync(to);
  }
}

/** The path of the loader as PT_INTERP names it and as the section `.interp` does. */
function readLoaderPath(executable: string) {
  const PT_INTERP = 3;
  const segment = readElf64ProgramHeaders(executable).find(header => header.type === PT_INTERP)!;
  const file = openSync(executable, "r");
  try {
    const header = preadExact(file, 0, 64);
    const sections = preadExact(file, Number(header.readBigUInt64LE(40)), header.readUInt16LE(60) * 64);
    const namesAt = header.readUInt16LE(62) * 64;
    const names = preadExact(file, Number(sections.readBigUInt64LE(namesAt + 24)), sections.readUInt32LE(namesAt + 32));
    const section = Array.from({ length: sections.length / 64 }, (_, index) => index * 64).find(
      at => readName(names, sections.readUInt32LE(at), 16) === ".interp",
    )!;
    return {
      path: readName(preadExact(file, Number(segment.offset), Number(segment.filesz)), 0, Number(segment.filesz)),
      segment: { offset: segment.offset, address: segment.vaddr, size: segment.filesz },
      section: {
        offset: sections.readBigUInt64LE(section + 24),
        address: sections.readBigUInt64LE(section + 16),
        size: sections.readBigUInt64LE(section + 32),
      },
    };
  } finally {
    closeSync(file);
  }
}

// A position-independent Bun begins at address 0: no segment fits in front of it.
describe.skipIf(unsupported !== undefined || !isLinux || isHardened)(
  "on a Bun with a segment in front, as patchelf leaves it",
  () => {
    const [PT_LOAD, PT_PHDR, PT_BUN_PAYLOAD] = [1, 6, 0x6fb0_0002];
    const dir = tempDirWithBunTypes("compile-aot-segment-in-front", {
      "tsconfig.json": `{ "compilerOptions": { "types": ["bun"] } }`,
      "main.ts": `console.log("a program on another Bun");`,
    });
    afterAll(() => dir[Symbol.dispose]());
    const folder = String(dir);
    const bun = copyWithoutDebugInformation ?? bunExe();
    const template = join(folder, "bun-with-segment-in-front");
    let page: number | undefined;
    const sizeInFront = () => (page ??= writeWithSegmentInFront(bun, template));
    const ran = { stdout: "a program on another Bun\n", stderr: "", exitCode: 0 };

    async function build(name: string, on: string, ...flags: string[]) {
      const executable = join(folder, name);
      const cmd = [bunExe(), "build", "--compile", ...flags, `--compile-executable-path=${on}`, "main.ts"];
      const built = await run([...cmd, "--outfile", executable], folder);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      return executable;
    }

    // A later `patchelf --set-rpath` takes the table to be behind the ELF header. Where it finds free bytes there, it
    // puts what it makes longer into them and then writes the table where the file says the table is: over that, if
    // the table has left for Bun's room behind the page. So the table grows where it is, up to the path, which goes
    // to the end of the page.
    function expectTableInFront(executable: string) {
      const file = openSync(executable, "r");
      const table = preadExact(file, 0, 64).readBigUInt64LE(32);
      closeSync(file);
      const headers = readElf64ProgramHeaders(executable);
      const front = headers.find(header => header.type === PT_LOAD)!;
      const end = 64n + BigInt(headers.length * 56);
      const loader = readLoaderPath(executable);
      expect({ table, front: front.offset, holdsTable: end <= front.filesz }).toEqual({
        table: 64n,
        front: 0n,
        holdsTable: true,
      });
      // The kernel hands the address of the table to the loader: it is that of the segment in front, by every rule.
      expect(headers.find(header => header.type === PT_PHDR)).toMatchObject({ offset: 64n, vaddr: front.vaddr + 64n });
      expect(loader.segment.offset).toBeGreaterThanOrEqual(end);
      expect(loader.segment.offset + loader.segment.size).toBeLessThanOrEqual(front.filesz);
      expect(loader.segment.address).toBe(front.vaddr + loader.segment.offset);
      expect(loader.section).toEqual(loader.segment);
      return { headers, loader };
    }

    test.concurrent(
      "--aot gives the program segments of its own, and the program headers stay where they are",
      async () => {
        sizeInFront();
        const before = readLoaderPath(template);
        expect(before.section).toEqual(before.segment);
        const executable = await build("whole", template, "--aot");
        expect(await run([executable], folder)).toEqual(ran);

        const { headers, loader } = expectTableInFront(executable);
        expect(headers.filter(header => header.type === PT_BUN_PAYLOAD)).toHaveLength(1);
        expect(headers.length).toBeGreaterThan(readElf64ProgramHeaders(template).length);
        // The path is the same, and it made way for the headers.
        expect(loader.path).toBe(before.path);
        expect(loader.segment.offset).toBeGreaterThan(before.segment.offset);

        // The executable is a Bun with a segment in front as well.
        const second = await build("second", executable, "--aot");
        rmSync(executable);
        expect(await run([second], folder)).toEqual(ran);
        expect(expectTableInFront(second).loader).toEqual(loader);
        rmSync(second);
      },
    );

    // patchelf fills with X or Z what a path that it made shorter has left. No header names those bytes, so the page
    // is not known to be free: the table keeps its size. Bun's room lies behind the page, and the table does not go there.
    test.concurrent("where the page in front is not free, the program headers stay as they are", async () => {
      const occupied = join(folder, "bun-with-occupied-segment-in-front");
      writeWithSegmentInFront(bun, occupied, Buffer.from("ZZZZZZZZ"));
      const count = readElf64ProgramHeaders(occupied).length;
      const executable = await build("occupied", occupied, "--aot");
      rmSync(occupied);
      expect(await run([executable], folder)).toEqual(ran);
      const { headers } = expectTableInFront(executable);
      expect(headers.length).toBe(count);
      expect(headers.filter(header => header.type === PT_BUN_PAYLOAD)).toEqual([]);
      rmSync(executable);
    });

    test.concurrent.skipIf(!canTrim).each([[["--trim"]], [["--aot", "--trim"]]])(
      "with %j the executable is as small as it is on Bun itself",
      async flags => {
        const name = flags.join("").replaceAll("-", "");
        const [onBun, onTemplate] = await Promise.all([
          build(`${name}-on-bun`, bun, ...flags),
          build(`${name}-on-template`, (sizeInFront(), template), ...flags),
        ]);
        expect(await run([onTemplate], folder)).toEqual(ran);
        expectTableInFront(onTemplate);
        // Without room for headers, every range that --trim removes stays in the file: tens of megabytes.
        const larger = statSync(onTemplate).size - statSync(onBun).size;
        expect(larger).toBeLessThanOrEqual(sizeInFront() + 64 * 1024);
        for (const executable of [onBun, onTemplate]) rmSync(executable);
      },
    );
  },
);
