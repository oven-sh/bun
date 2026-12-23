// Tells the system, and tools like strip, of the image that has been appended to an executable.

import { fstatSync, readSync, writeSync } from "node:fs";
import { RUNTIME } from "./runtime";

/** The last is only for those tools, which keep what a segment covers, and its alignment. pages.h knows it too. */
const [LOAD, DYNAMIC, NOTE, TABLE, OF_IMAGE] = [1, 2, 4, 6, 0x6fb00003];
/** Tags of the dynamic section, and a flag. */
const [OLD_HASH, FLAGS, NEW_HASH, VERSIONS, BIND_NOW] = [4, 30, 0x6ffffef5, 0x6ffffffc, 8];
const [READABLE, EXECUTABLE, ENTRY_SIZE] = [4, 1, 56];
/** The words of an entry behind its type and flags. */
const [OFFSET, ADDRESS, SIZE_IN_FILE, SIZE, ALIGNMENT] = [8, 16, 32, 40, 48];

const typeOf = (entry: Buffer) => entry.readUInt32LE(0);
const get = (entry: Buffer, word: number) => Number(entry.readBigUInt64LE(word));
const set = (entry: Buffer, word: number, value: number) => entry.writeBigUInt64LE(BigInt(value), word);
const covers = (entry: Buffer, from: number, to: number) =>
  get(entry, OFFSET) <= from && to <= get(entry, OFFSET) + get(entry, SIZE_IN_FILE);
function read(fd: number, from: number, count: number) {
  const bytes = Buffer.alloc(count);
  return (readSync(fd, bytes, 0, count, from), bytes);
}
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

/**
 * patchelf 0.18 moves the definitions of versions, but leaves their old address in the dynamic section.
 * So that gets the address of a copy, in "size" bytes of data at the offset "room".
 */
export function keepVersions(fd: number, room: number, size: number) {
  const entries = entriesOf(read(fd, 0, RUNTIME.SEGMENT));
  const [loads, dynamic] = [entries.filter(e => typeOf(e) === LOAD), entries.find(e => typeOf(e) === DYNAMIC)];
  if (!dynamic) return;
  function convert(value: number, from: number, to: number) {
    const home = loads.find(e => get(e, from) <= value && value < get(e, from) + get(e, SIZE_IN_FILE))!;
    return value - get(home, from) + get(home, to);
  }
  const tags = read(fd, get(dynamic, OFFSET), get(dynamic, SIZE_IN_FILE));
  for (let at = 0; at < tags.length; at += 16) {
    if (get(tags, at) !== VERSIONS) continue;
    const versions = read(fd, convert(get(tags, at + 8), ADDRESS, OFFSET), size);
    // Each has 20 bytes, with the count of its names, the distance to them and that to the next one.
    let last = 0;
    while (last + 20 <= size && versions.readUInt32LE(last + 16)) last += versions.readUInt32LE(last + 16);
    if (last + 20 > size || last + versions.readUInt32LE(last + 12) + 8 * versions.readUInt16LE(last + 6) > size)
      return;
    set(tags, at + 8, convert(room, OFFSET, ADDRESS));
    writeSync(fd, versions, 0, size, room);
    writeSync(fd, tags, 0, tags.length, get(dynamic, OFFSET));
  }
}

/** Has ld.so look up all functions as the executable starts, so that static_tier/chance.h can make their table read-only. */
export function bindAtOnce(fd: number) {
  const dynamic = entriesOf(read(fd, 0, RUNTIME.SEGMENT)).find(e => typeOf(e) === DYNAMIC);
  if (!dynamic) return;
  const tags = read(fd, get(dynamic, OFFSET), get(dynamic, SIZE_IN_FILE));
  const all = Array.from({ length: tags.length / 16 }, (_, n) => tags.subarray(16 * n));
  const [flags, oldHash, newHash] = [FLAGS, OLD_HASH, NEW_HASH].map(tag => all.find(e => typeOf(e) === tag));
  if (flags) flags[8] |= BIND_NOW;
  // There is no room for another tag, and ld.so only reads one of the hash tables.
  else if (oldHash && newHash) (set(oldHash, 0, FLAGS), set(oldHash, 8, BIND_NOW));
  writeSync(fd, tags, 0, tags.length, get(dynamic, OFFSET));
}

/** For when more is appended. */
export function keepUpTo(elf: Buffer, end: number) {
  for (const entry of entriesOf(elf).filter(e => typeOf(e) === OF_IMAGE))
    for (const word of [SIZE_IN_FILE, SIZE]) set(entry, word, end - get(entry, OFFSET));
}
