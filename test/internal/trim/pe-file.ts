import { expect } from "bun:test";
import { readFileSync } from "node:fs";

export const x64Trap = 0xf4;
export const arm64Trap = [0x00, 0x00, 0x00, 0x00];
/** `DETOUR_MAX_SUPPORTED_IMAGE_SECTION_HEADERS` of Microsoft Detours, which does not start a program that has more. */
export const mostSectionsForDetours = 32;
const exceptionDirectory = 3;

export interface PeSection {
  name: string;
  virtualSize: number;
  address: number;
  rawSize: number;
  rawPointer: number;
  characteristics: number;
}

export function readPe(path: string) {
  const file = readFileSync(path);
  const peHeader = file.readUInt32LE(0x3c);
  const optionalHeader = peHeader + 24;
  const sectionTable = optionalHeader + file.readUInt16LE(peHeader + 20);
  const sections: PeSection[] = Array.from({ length: file.readUInt16LE(peHeader + 6) }, (_, index) => {
    const at = sectionTable + 40 * index;
    return {
      name: file.toString("latin1", at, at + 8).replace(/\0+$/, ""),
      virtualSize: file.readUInt32LE(at + 8),
      address: file.readUInt32LE(at + 12),
      rawSize: file.readUInt32LE(at + 16),
      rawPointer: file.readUInt32LE(at + 20),
      characteristics: file.readUInt32LE(at + 36),
    };
  });
  function bytesAt(address: number, size: number) {
    const section = sections.find(({ address: start, rawSize }) => start <= address && address + size <= start + rawSize);
    if (section === undefined) throw new Error(`0x${address.toString(16)} of ${path} has no ${size} bytes in the file`);
    const offset = section.rawPointer + address - section.address;
    return file.subarray(offset, offset + size);
  }
  return {
    file,
    sections,
    bytesAt,
    isArm64: file.readUInt16LE(peHeader + 4) === 0xaa64,
    entryPoint: file.readUInt32LE(optionalHeader + 16),
    sectionAlignment: file.readUInt32LE(optionalHeader + 32),
    fileAlignment: file.readUInt32LE(optionalHeader + 36),
    sizeOfImage: file.readUInt32LE(optionalHeader + 56),
    sizeOfHeaders: file.readUInt32LE(optionalHeader + 60),
    directoryAddress: (index: number) => file.readUInt32LE(optionalHeader + 112 + 8 * index),
    directoryBytes(index: number) {
      const address = file.readUInt32LE(optionalHeader + 112 + 8 * index);
      const size = file.readUInt32LE(optionalHeader + 116 + 8 * index);
      return size === 0 ? Buffer.alloc(0) : bytesAt(address, size);
    },
  };
}

export type PeFile = ReturnType<typeof readPe>;

function functionEntriesOf(pe: PeFile) {
  const table = pe.directoryBytes(exceptionDirectory);
  const entryBytes = pe.isArm64 ? 8 : 12;
  return Array.from({ length: table.length / entryBytes }, (_, index) => {
    const bytes = table.subarray(index * entryBytes, (index + 1) * entryBytes);
    const last = bytes.readUInt32LE(entryBytes - 4);
    // On arm64 a record may be packed into the entry.
    return { bytes, start: bytes.readUInt32LE(0), record: pe.isArm64 && last & 3 ? undefined : last };
  });
}

const startOfPayload = (pe: PeFile) =>
  pe.sections.find(({ name }) => name === ".bun" || name === ".bundata")?.address ?? Infinity;

/** What the entries for the compiled code of the program's payload cover, and where the record of each is. */
export function functionEntriesOfPayload(pe: PeFile) {
  const ofPayload = functionEntriesOf(pe).filter(({ start }) => start >= startOfPayload(pe));
  return ofPayload.map(({ bytes, start, record }) => {
    const size = pe.isArm64
      ? (pe.bytesAt(record!, 4).readUInt32LE(0) & 0x3_ffff) * 4
      : bytes.readUInt32LE(4) - start;
    return { bytes, start, end: start + size, record: record! };
  });
}

/**
 * The exception directory and its section hold the entries of `original` whose function and record stay, those for the compiled
 * code of the program's payload if there is any, and nothing else. Where the section has no room for those, the directory
 * lies behind the payload.
 */
export function expectFunctionTableWithout(
  trimmed: PeFile,
  original: PeFile,
  isRemoved: (address: number, isCode: boolean) => boolean,
) {
  const entries = functionEntriesOf(original);
  const kept = entries.filter(
    ({ start, record }) => !isRemoved(start, true) && (record === undefined || !isRemoved(record, false)),
  );
  const ofPayload = functionEntriesOfPayload(trimmed);
  expect(ofPayload.slice(1).map(({ start }) => start)).toEqual(ofPayload.slice(0, -1).map(({ end }) => end));
  if (!trimmed.isArm64) expect(ofPayload.length).toBeLessThanOrEqual(1);
  const expected = Buffer.concat([...kept, ...ofPayload].map(entry => entry.bytes));
  const directoryAddress = trimmed.directoryAddress(exceptionDirectory);
  const isInSection = directoryAddress < startOfPayload(trimmed);
  expect({
    count: functionEntriesOf(trimmed).length,
    isAsExpected: trimmed.directoryBytes(exceptionDirectory).equals(expected),
    sections: trimmed.sections
      .filter(section => section.name === ".pdata")
      .map(({ address, virtualSize }) => ({ address, virtualSize })),
  }).toEqual({
    count: kept.length + ofPayload.length,
    isAsExpected: true,
    sections:
      kept.length > 0
        ? [
            {
              address: isInSection ? directoryAddress : trimmed.sections.find(({ name }) => name === ".pdata")?.address,
              virtualSize: isInSection ? expected.length : Buffer.concat(kept.map(entry => entry.bytes)).length,
            },
          ]
        : [],
  });
  return { before: entries.length, after: kept.length };
}

/** Only the largest of the places that are removed leave a PE file. The pages of the others hold nothing but fill. */
export function sizeOfFill({ file, sections, isArm64 }: PeFile) {
  const pageBytes = 4096;
  const fills = [Buffer.alloc(pageBytes), Buffer.alloc(pageBytes, Buffer.from(isArm64 ? arm64Trap : [x64Trap]))];
  let size = 0;
  for (const { rawPointer, rawSize } of sections) {
    for (let at = rawPointer; at + pageBytes <= rawPointer + rawSize; at += pageBytes) {
      const page = file.subarray(at, at + pageBytes);
      if (fills.some(fill => fill.equals(page))) size += pageBytes;
    }
  }
  return size;
}

/** A build copies the table of functions behind the program if the last page of .pdata has no room for the entries of its code. */
export const sizeOfCopiedTable = (pe: PeFile) =>
  pe.directoryAddress(exceptionDirectory) >= startOfPayload(pe) ? pe.directoryBytes(exceptionDirectory).length : 0;

/** For a program whose table of removable ranges is not at hand: what has no bytes in `trimmed`, or has become fill. */
export function isCutOrFilled(trimmed: PeFile, original: PeFile, address: number, isCode: boolean) {
  const isFill = (pe: PeFile) => {
    const section = pe.sections.find(({ address: start, rawSize }) => start <= address && address < start + rawSize);
    if (section === undefined) return undefined;
    const at = section.rawPointer + address - section.address;
    // A function on x64 may be one byte long.
    const fill = !isCode ? [0, 0, 0, 0] : pe.isArm64 ? arm64Trap : [x64Trap];
    return fill.every((byte, index) => pe.file[at + index] === byte);
  };
  const isFillNow = isFill(trimmed);
  return isFillNow === undefined || (isFillNow && !isFill(original));
}
