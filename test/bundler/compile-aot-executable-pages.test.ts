import { expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, tempDirWithBunTypes } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { raiseDefaultTimeout } from "../aot/harness/default-timeout";
import "../aot/harness/real-executables";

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
