"use dough";
import { check, fixed, isWithThreads, makeRoom } from "dough";
import {
  ANYTHING,
  BadPattern,
  CharSet,
  fillBits,
  First,
  firstOfSet,
  MOST_UNITS,
  newFirst,
  NO_BYTES,
  ONE_BLOCK,
  Place,
  REGISTERS,
  Rx,
  throwSyntax,
} from "./index.ts";

function tooLarge(): never {
  const message = "Invalid regular expression: regular expression too large";
  if (isWithThreads()) throw new BadPattern(message);
  throwSyntax(message);
}

const MOST_WORDS = 1 << 24;
const UNUSED = newFirst();
const BLOCKS = 256;

export function lowestBit(x: u32): Int<0, 31> {
  return (31 - Math.clz32(x & -x)) & 31;
}

/**
 * Where the list of the bounds above the code units is, then for each 256 units but the first where their bits are, then the bits. All
 * that have none share them, and all that have all.
 */
function bitmapOf(set: CharSet): Fixed<u32> {
  const bounds = set.bounds;
  const numbers = fixed<u32>(256, 0);
  let blocks = 2;
  let above = 0;
  for (; above < bounds.length && bounds[above] <= 0xffff; above += 2) {
    const last = Math.min(bounds[above + 1] - 1, 0xffff);
    for (let high = Math.max(bounds[above] >> 8, 1); high <= last >> 8; high++) {
      if (numbers[high] === 0) numbers[high] = bounds[above] <= high * 256 && last >= high * 256 + 255 ? 1 : blocks++;
    }
  }
  if (above > 0 && bounds[above - 1] > 0x10000) above -= 2;
  const list = BLOCKS + blocks * 8;
  const all = fixed<u32>(list + 1 + bounds.length - above, 0);
  for (let high = 0; high < 256; high++) all[high] = BLOCKS + numbers[high] * 8;
  fillBits(all, (BLOCKS + 8) * 32, (BLOCKS + 8) * 32 + 255);
  for (let i = 0; i < bounds.length && bounds[i] <= 0xffff; i += 2) {
    const last = Math.min(bounds[i + 1] - 1, 0xffff);
    for (let high = Math.max(bounds[i] >> 8, 1); high <= last >> 8; high++) {
      const base = all[high] * 32 - high * 256;
      if (numbers[high] > 1) fillBits(all, base + Math.max(bounds[i], high * 256), base + Math.min(last, high * 256 + 255));
    }
  }
  all[0] = list;
  all[list] = bounds.length - above;
  for (let i = above; i < bounds.length; i++) all[list + 1 + i - above] = bounds[i];
  return all;
}

/** Puts together the instructions, and the tables that come after them. */
export class Writer {
  readonly code: u32[] = [];
  private readonly data: u32[] = [0];
  /** The operands that are places in `data`. */
  private readonly references: u32[] = [];
  /** 32 to a table. */
  private readonly sets: First[] = [];
  /** The operands that are numbers of tables. */
  private readonly tableReferences: u32[] = [];
  private readonly setByHash = new Map<i32, u32>();
  private readonly bitmaps = new Map<CharSet, u32>();
  private last: u32 = 0;
  /** Where a table has the word for the end of the subject. */
  readonly endSlot: u32;
  /** Above all characters. */
  readonly limit: u32;

  constructor(
    readonly isWide: boolean,
    /** A character can be two code units. */
    readonly hasPairs: boolean,
    private registers: u32,
    /** How much text it is going to look through, at least */
    readonly expected: u32,
  ) {
    this.endSlot = isWide ? 512 : 256;
    this.limit = hasPairs ? 0x110000 : isWide ? 0x10000 : 256;
  }

  here(): u32 {
    return this.code.length;
  }

  /** Where the last instruction is, if it is the only way to what is written next. Else 0. */
  previous(): u32 {
    return this.last;
  }

  label(): u32 {
    this.last = 0;
    return this.here();
  }

  op<A extends u32[]>(op: Rx, ...operands: A): u32 {
    const at = this.here();
    this.last = at;
    this.code.push(op);
    for (const operand of operands) this.code.push(operand);
    return at;
  }

  /** Makes an operand refer to what is written next. */
  land(operand: u32): void {
    this.code[operand] = this.label();
  }

  /** Two of them. */
  newRegisters(): u32 {
    this.registers += 2;
    if (this.registers > REGISTERS) tooLarge();
    return this.registers - 2;
  }

  reserve(count: u32, value: u32): u32 {
    const at = this.data.length;
    if (at + this.code.length > MOST_WORDS) tooLarge();
    makeRoom(this.data, count);
    for (let i = 0; i < count; i++) this.data.push(value);
    return at;
  }

  setData(at: u32, value: u32): void {
    this.data[at] = value;
  }

  reference(at: u32): void {
    if (at !== 0) this.references.push(this.here());
    this.code.push(at);
  }

  /** `from`: those before are of no use. */
  private indexOf(set: First, from: int): u32 {
    const hash = set.hash();
    const known = this.setByHash.get(hash);
    if (known !== undefined && known >= from && this.sets[known].equals(set)) return known;
    const index = this.sets.length;
    if ((index >> 5) * this.endSlot > MOST_WORDS) tooLarge();
    this.sets.push(set);
    this.setByHash.set(hash, index);
    return index;
  }

  private table(index: u32): void {
    this.tableReferences.push(this.here());
    this.code.push(index >> 5);
  }

  set(set: First): void {
    const index = this.indexOf(set, 0);
    this.table(index);
    this.code.push((1 << index) >>> 0);
  }

  /** They get the lowest bits of a table, and the next three are set. */
  setsInOrder(sets: First[]): void {
    while ((this.sets.length & 31) !== 0) this.sets.push(UNUSED);
    for (const set of sets) this.indexOf(set, this.sets.length);
    this.sets.push(ANYTHING, ANYTHING, ANYTHING);
    this.table(this.sets.length - 1);
  }

  /** They have a table of their own. */
  setsApart(sets: First[]): void {
    while ((this.sets.length & 31) !== 0) this.sets.push(UNUSED);
    this.table(this.sets.length);
    this.sets.push(...sets);
    while ((this.sets.length & 31) !== 0) this.sets.push(UNUSED);
  }

  /** Writes the first, and gives the bit of the second in the same table. */
  twoSets(first: First, second: First): u32 {
    if ((this.sets.length & 31) === 31) this.sets.push(UNUSED);
    const from = this.sets.length & ~31;
    const index = this.indexOf(first, from);
    this.table(index);
    this.code.push((1 << index) >>> 0);
    return (1 << this.indexOf(second, from)) >>> 0;
  }

  isExact(set: CharSet): boolean {
    return !this.isWide || !set.hasAnyIn(256, this.limit - 1) || set.hasAllIn(256, this.limit - 1);
  }

  bitmap(set: CharSet): void {
    const high = (set.bounds[set.bounds.length - 1] - 1) >> 8;
    if (high > 0 && high < 256 && !set.hasAnyIn(256, high * 256 - 1)) return void this.code.push(ONE_BLOCK + high + (set.hasAnyIn(0, 255) ? 0 : NO_BYTES));
    let at = this.isExact(set) ? 0 : this.bitmaps.get(set);
    if (at === undefined) {
      const bitmap = (set.bitmap ??= bitmapOf(set));
      at = this.reserve(bitmap.length, 0);
      for (let i = 0; i < bitmap.length; i++) this.data[at + i] = bitmap[i];
      this.bitmaps.set(set, at);
    }
    this.reference(at);
  }

  /** The set has nothing that could be a part of a pair. */
  isOfUnits(set: CharSet, isBackward: boolean): boolean {
    if (!this.hasPairs) return true;
    return !set.hasAnyIn(0x10000, 0x10ffff) && !(isBackward ? set.hasAnyIn(0xdc00, 0xdfff) : set.hasAnyIn(0xd800, 0xdbff));
  }

  hasAllPairs(set: CharSet): boolean {
    return this.hasPairs && set.hasAllIn(0xd800, 0xdfff) && set.hasAllIn(0x10000, 0x10ffff);
  }

  /** For the characters that are not in `set`. */
  placeOfOthers(set: CharSet): Place {
    const place = new Place(0, this.isWide ? 0xffff : 255);
    if (this.limit - set.size() > MOST_UNITS) place.addAnything();
    else place.addSet(set.complement().below(this.limit));
    return place;
  }

  classOp(op: Rx, set: CharSet): void {
    this.op(op);
    this.set(firstOfSet(set));
    this.bitmap(set);
  }

  private fill(all: Fixed<u32>, table: u32, set: First, bit: u32): void {
    for (let word = 0; word < this.endSlot >> 5; word++) {
      const at = table + word * 32;
      const bits = set.bits[word];
      check(at + 32 <= all.length);
      if (bits === 0xffffffff) {
        for (let i = at; i < at + 32; i++) all[i] = (all[i] | bit) >>> 0;
        continue;
      }
      for (let rest = bits; rest !== 0; rest = (rest & (rest - 1)) >>> 0) {
        const i = at + lowestBit(rest);
        all[i] = (all[i] | bit) >>> 0;
      }
    }
    if (set.hasEnd()) all[table + this.endSlot] = (all[table + this.endSlot] | bit) >>> 0;
  }

  finish(): Fixed<u32> {
    const length = this.code.length;
    const tables = length + this.data.length;
    const size = this.endSlot + 1;
    for (const at of this.references) this.code[at] += length;
    for (const at of this.tableReferences) this.code[at] = tables + this.code[at] * size;
    const all = fixed<u32>(tables + ((this.sets.length + 31) >> 5) * size + 8, 0);
    for (let i = 0; i < length; i++) all[i] = this.code[i];
    for (let i = 0; i < this.data.length; i++) all[length + i] = this.data[i];
    for (let i = 0; i < this.sets.length; i++) this.fill(all, tables + (i >> 5) * size, this.sets[i], (1 << i) >>> 0);
    return all;
  }
}
