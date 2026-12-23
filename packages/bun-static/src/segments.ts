// Tells the system, and tools like strip, of the image that has been appended to an executable.

import { fstatSync, readSync, writeSync } from "node:fs";
import { RUNTIME } from "./runtime";

/** The last is only for those tools, which keep what a segment covers, and its alignment. pages.h knows it too. */
const [LOAD, NOTE, TABLE, OF_IMAGE] = [1, 4, 6, 0x6fb00003];
const [READABLE, EXECUTABLE, ENTRY_SIZE] = [4, 1, 56];
/** The words of an entry behind its type and flags. */
const [OFFSET, ADDRESS, SIZE_IN_FILE, SIZE, ALIGNMENT] = [8, 16, 32, 40, 48];

const typeOf = (entry: Buffer) => entry.readUInt32LE(0);
const get = (entry: Buffer, word: number) => Number(entry.readBigUInt64LE(word));
const set = (entry: Buffer, word: number, value: number) => entry.writeBigUInt64LE(BigInt(value), word);
const covers = (entry: Buffer, from: number, to: number) =>
  get(entry, OFFSET) <= from && to <= get(entry, OFFSET) + get(entry, SIZE_IN_FILE);
function entriesOf(elf: Buffer) {
  const table = elf.subarray(get(elf, 32));
  const length = table.length < ENTRY_SIZE * elf.readUInt16LE(56) ? 0 : elf.readUInt16LE(56);
  return Array.from({ length }, (_, n) => table.subarray(ENTRY_SIZE * n, ENTRY_SIZE * (n + 1)));
}

/**
 * "starts" are the offsets of the image, of its code and of what follows that.
 * Returns how far behind the bytes at "mark" the image is loaded, and its size, or nothing if there is no room for it.
 */
export function addSegments(fd: number, mark: number, starts: number[], alignment: number): number[] {
  const [elf, { size }] = [Buffer.alloc(RUNTIME.SEGMENT), fstatSync(fd)];
  readSync(fd, elf, 0, elf.length, 0);
  const [entries, table] = [entriesOf(elf), get(elf, 32)];
  // Bun has left room for the table in a note.
  if (!entries.some(e => typeOf(e) === NOTE && covers(e, table, table + ENTRY_SIZE * (entries.length + 4)))) return [];
  const loads = entries.filter(e => typeOf(e) === LOAD);
  const [last, home] = [loads[loads.length - 1], loads.find(e => covers(e, mark, mark + 1))!];
  const shift = Math.ceil((get(last, ADDRESS) + get(last, SIZE) - starts[0]) / alignment) * alignment;
  function newEntry(type: number, flags: number, from: number, to: number) {
    const entry = Buffer.alloc(ENTRY_SIZE);
    entry.writeUInt32LE(type, 0);
    entry.writeUInt32LE(flags, 4);
    const words = [
      from,
      from + shift,
      from + shift,
      to - from,
      to - from,
      type === LOAD ? get(last, ALIGNMENT) : alignment,
    ];
    return (words.forEach((value, n) => set(entry, OFFSET + 8 * n, value)), entry);
  }
  const isLoaded = size + shift <= RUNTIME.LARGE_TABLES;
  const added = (isLoaded ? starts : [])
    .map((from, n) => newEntry(LOAD, READABLE | (n === 1 ? EXECUTABLE : 0), from, starts[n + 1] ?? size))
    .filter(entry => get(entry, SIZE));
  entries.splice(entries.indexOf(last) + 1, 0, newEntry(OF_IMAGE, READABLE, starts[0], size), ...added);
  for (const entry of entries.filter(e => typeOf(e) === TABLE))
    for (const word of [SIZE_IN_FILE, SIZE]) set(entry, word, ENTRY_SIZE * entries.length);
  const loaded = [starts[0] + shift - (mark - get(home, OFFSET) + get(home, ADDRESS)), size - starts[0]];
  elf.writeUInt16LE(entries.length, 56);
  writeSync(fd, elf, 0, table + Buffer.concat(entries).copy(elf, table), 0);
  return isLoaded ? loaded : [];
}

/** For when more is appended. */
export function keepUpTo(elf: Buffer, end: number) {
  for (const entry of entriesOf(elf).filter(e => typeOf(e) === OF_IMAGE))
    for (const word of [SIZE_IN_FILE, SIZE]) set(entry, word, end - get(entry, OFFSET));
}
