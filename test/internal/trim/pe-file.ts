import { expect } from "bun:test";
import { readFileSync } from "node:fs";

export const x64Trap = 0xf4;
export const arm64Trap = [0x00, 0x00, 0x00, 0x00];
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
  return {
    file,
    sections,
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
      if (size === 0) return Buffer.alloc(0);
      const section = sections.find(({ address: start, rawSize }) => start <= address && address + size <= start + rawSize);
      if (section === undefined) throw new Error(`data directory ${index} of ${path} has no bytes in the file`);
      const offset = section.rawPointer + address - section.address;
      return file.subarray(offset, offset + size);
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

/**
 * The exception directory and its section hold the entries of `original` whose function and record stay, one for the compiled
 * code of the program's payload if there is any, and nothing else. Where the section has no room for that one, the directory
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
  const payload = trimmed.sections.find(({ name }) => name === ".bun" || name === ".bundata");
  const startOfPayload = payload?.address ?? Infinity;
  const ofPayload = functionEntriesOf(trimmed).filter(({ start }) => start >= startOfPayload);
  expect(ofPayload.length).toBeLessThanOrEqual(1);
  const expected = Buffer.concat([...kept, ...ofPayload].map(entry => entry.bytes));
  const directoryAddress = trimmed.directoryAddress(exceptionDirectory);
  const isInSection = directoryAddress < startOfPayload;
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

/** As a build with --aot writes it where the section of the table has no room for the entry of the program's code. */
export function withCopiedFunctionTable(pe: PeFile) {
  const alignUp = (value: number, alignment: number) => Math.ceil(value / alignment) * alignment;
  const words = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  const payload = pe.sections.at(-1)!;
  const table = pe.directoryBytes(exceptionDirectory);
  const record = alignUp(payload.virtualSize, 4);
  const behindPayload = Buffer.concat([
    Buffer.from([0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50]),
    words(pe.directoryAddress(exceptionDirectory), table.length),
    table,
    words(payload.address + 8, payload.address + 16, payload.address + record),
  ]);
  const virtualSize = record + behindPayload.length;
  const rawSize = alignUp(virtualSize, pe.fileAlignment);
  const file = Buffer.concat([pe.file], payload.rawPointer + rawSize);
  behindPayload.copy(file, payload.rawPointer + record);
  const optionalHeader = file.readUInt32LE(0x3c) + 24;
  const header = optionalHeader + file.readUInt16LE(optionalHeader - 4) + 40 * (pe.sections.length - 1);
  file.writeUInt32LE(virtualSize, header + 8);
  file.writeUInt32LE(rawSize, header + 16);
  file.writeUInt32LE(alignUp(payload.address + virtualSize, pe.sectionAlignment), optionalHeader + 56);
  words(payload.address + record + 16, table.length + 12).copy(file, optionalHeader + 112 + 8 * exceptionDirectory);
  return file;
}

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
