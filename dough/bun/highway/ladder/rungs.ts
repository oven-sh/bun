"use dough";
"use on demand";
// Tables for ever longer runs of bytes. From src/highway/zstd_ladder.rs
import { hasRoomFor, load32, store32 } from "dough";

type Bytes = Lasting<Uint8Array>;
const NOTHING: Bytes = new Uint8Array(0);
const LOG_MAX = 26;

/** A hash table that tells where bytes were last */
export class Rung {
  /** How many bytes are hashed */
  len: Int<0, 96> = 0;
  /** From 0 to 4 for all positions, a third, a fifth, a ninth and a sixteenth of them. 5 is a last rung for when there is time. */
  spacing: Int<0, 5> = 0;
  /** Of the number of entries, and of how many there is room for */
  log: Int<0, 26> = 0;
  roomLog: Int<0, 26> = 0;
  allowedLog: u32 = 0;
  used: u32 = 0;
  /** All positions climb on, be their bytes new or not. */
  isOpen = false;
  /** In bytes */
  table: u32 = 0;

  become(other: Rung): void {
    this.len = other.len;
    this.spacing = other.spacing;
    this.log = other.log;
    this.roomLog = other.roomLog;
    this.used = other.used;
    this.isOpen = other.isOpen;
    this.table = other.table;
  }
}

export class Rungs {
  entries: Bytes = NOTHING;
  /** How much of them the tables have room in */
  size: usize = 0;
  readonly first = new Rung();
  readonly all: Rung[] = [this.first];
  count: Int<0, 11> = 0;
  /** Those above them are bits of the hash. */
  indexBits: Int<0, 28> = 0;
  /** How many entries large tables should have for 4 that are used */
  room: Int<0, 16> = 0;
  /** The index from which on the tables are not up to date */
  next: u32 = 0;
  /** For the length of the first rung: its minimum, in how many bytes it is up for review, and what has happened since the last one */
  lenMin: Int<0, 96> = 0;
  term: u32 = 0;
  misses: u32 = 0;
  sequences: u32 = 0;
  literals: u32 = 0;
  shortest: u32 = 0;
  saved: u32 = 0;
  /** Of the first byte of the prefix */
  index: u32 = 0;

  constructor() {
    while (this.all.length < 12) this.all.push(new Rung());
  }

  takeLayout(other: Rungs): void {
    for (let i = 0; i < 12; i++) this.all[i].become(other.all[i]);
    this.size = other.size;
    this.count = other.count;
    this.indexBits = other.indexBits;
    this.room = other.room;
    this.next = other.next;
    this.lenMin = other.lenMin;
    this.term = other.term;
    this.misses = other.misses;
    this.sequences = other.sequences;
    this.literals = other.literals;
    this.shortest = other.shortest;
    this.saved = other.saved;
  }
}

const BLANK = new Rungs();

/** Keeps the memory only. `rungs` are lengths and spacings, and `next` is the index of the first byte. */
export function resetRungs(it: Rungs, rungs: Lasting<[u8, u8][]>, reachLog: u32, room: u32, next: u32): void {
  it.takeLayout(BLANK);
  it.count = rungs.length;
  it.indexBits = Math.min(Math.max(reachLog + 1, 20), 28);
  it.room = Math.min(room, 16);
  it.next = next;
  it.lenMin = rungs[0][0];
  for (let i = 0; i < rungs.length; i++) [it.all[i].len, it.all[i].spacing] = rungs[i];
}

export function copyRungs(it: Rungs, other: Rungs): boolean {
  if (it.entries.length < other.size) {
    if (!hasRoomFor(other.size)) return false;
    it.entries = new Uint8Array(other.size);
  }
  it.takeLayout(other);
  for (const { table, log } of it.all.slice(0, it.count)) it.entries.set(other.entries.subarray(table, table + (4 << log)), table);
  return true;
}

/** In entries of 4 bytes */
export function capacityOfRungs(it: Rungs): usize {
  return it.entries.length >>> 2;
}

export function countOfRungs(it: Rungs): usize {
  return it.count;
}

export function allowRung(it: Rungs, number: usize, log: u32): void {
  it.all[number].allowedLog = log;
}

const before = new Rungs();

/** Lets the tables grow as far as they are allowed. */
export function makeRoomForRungs(it: Rungs): boolean {
  before.takeLayout(it);
  let size = 0;
  for (let i = 0; i < it.count; i++) {
    const rung = it.all[i];
    rung.roomLog = Math.min(Math.max(rung.allowedLog, rung.roomLog, 4), LOG_MAX);
    rung.log = Math.min(Math.max(rung.log, i !== 0 && rung.len !== 3 ? 10 : 14), rung.roomLog);
    rung.table = size;
    size += 4 << rung.roomLog;
  }
  const old = it.entries,
    fits = before.size === 0 && size <= old.length;
  if (size === before.size || !(fits || hasRoomFor(size))) return (it.takeLayout(before), size === before.size);
  const larger: Bytes = fits ? old : new Uint8Array(size);
  for (let i = 0; i < it.count; i++) {
    const { table, log } = it.all[i],
      from = before.all[i];
    if (before.size === 0) larger.fill(0, table, fits ? table + (4 << log) : table);
    else if (from.log === log) larger.set(old.subarray(from.table, from.table + (4 << log)), table);
    // The highest bits of a hash tell the place.
    else for (let at = 0; at < 1 << log; at++) store32(larger, table + 4 * at, load32(old, from.table + 4 * (at >> (log - from.log))));
  }
  it.entries = larger;
  it.size = size;
  return true;
}
