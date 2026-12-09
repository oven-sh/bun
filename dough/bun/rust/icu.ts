"use dough";
"use on demand";
// What ../icu needs. Its data are a package of ICU behind the table of sections of this executable: see tools/icu-data.ts.
import { contact, excused, getenv, hasLatin1, int, isWithThreads, lastingOf, latin1, load16, load32, load64, makeLatin1, subarray } from "dough";
import { TextBuilder, whenResumed } from "dough";
import { closeSync, openSync, readSync } from "node:fs";
import { throwType } from "../../engine/index.ts";
import { Decoder } from "../zstd/decoder.ts";
import { FRAME } from "../zstd/format.ts";
import { bytesOf } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { storeUnits, textOfUnits } from "./units.ts";

/** For executables that carry none. It has a package near its beginning. */
const ELSEWHERE = "/usr/lib/x86_64-linux-gnu/libicudata.so.74";

function read(path: string, at: int, bytes: Bytes): Bytes {
  const fd = openSync(path, 0o2000000);
  try {
    return bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, at));
  } finally {
    closeSync(fd);
  }
}

function fill(path: string, at: int, bytes: Bytes): Bytes {
  try {
    return excused<Bytes>(() => read(path, at, bytes));
  } catch (e) {
    if (isWithThreads()) throw e;
    contact();
    throwType("failed to read the data of ICU");
  }
}

const bytesAt = (path: string, at: int, count: int): Bytes => fill(path, at, new Uint8Array(count));

/** Threads only ask for what is not packed. */
function unpacked(bytes: Bytes): Bytes {
  if (isWithThreads() || bytes.length < 4 || load32(bytes, 0) !== FRAME) return bytes;
  const decoder = new Decoder();
  const all = decoder.all(bytes, 1 << 24);
  decoder.reset();
  if (all === null) throwType("failed to read the data of ICU");
  return all;
}

const HEAD = 24;
const isPackage = (bytes: Bytes, at: int): boolean =>
  at + HEAD <= bytes.length && load16(bytes, at + 2) === 0x27da && load32(bytes, at + 12) === 0x446e6d43;

/** Their number, where the name and the bytes of each begin, and the names in their order. The last is not needed. */
class Contents {
  readonly count: int;
  private readonly table: Bytes;
  /** What all names begin with */
  private readonly prefix: int;

  constructor(
    private readonly path: string,
    private readonly start: int,
  ) {
    const first = bytesAt(path, start, 12);
    this.count = load32(first, 0);
    this.table = bytesAt(path, start, load32(first, 8));
    this.prefix = this.table.indexOf(47, load32(first, 4)) + 1 - load32(first, 4);
  }

  private order(name: Bytes, i: int): int {
    const at = load32(this.table, 4 + 8 * i) + this.prefix;
    for (let k = 0; k < name.length; k++) if (name[k] !== this.table[at + k]) return name[k] - this.table[at + k];
    return 0 - this.table[at + name.length];
  }

  private placeOf(i: int): int {
    return load32(this.table, 8 + 8 * i);
  }

  private numberOf(name: Bytes): int {
    for (let low = 0, high = this.count - 1; low < high; ) {
      const middle = Math.trunc((low + high) / 2), order = this.order(name, middle);
      if (order === 0) return middle;
      if (order > 0) low = middle + 1;
      else high = middle;
    }
    return -1;
  }

  find(name: Bytes): Bytes | null {
    const i = this.numberOf(name);
    if (i < 0) return null;
    const at = this.start + this.placeOf(i), size = this.placeOf(i + 1) - this.placeOf(i);
    return !isWithThreads() && hasLatin1(name, 0, ORDER) ? this.inPart(at, new Uint8Array(size)) : unpacked(bytesAt(this.path, at, size));
  }

  /** After the header come the places of the parts. The seventh is a trie: 16 bytes, where the values of each 32 characters are, the values. */
  private inPart(at: int, all: Bytes): Bytes {
    readWhatWasLeft();
    fill(this.path, at, all.subarray(0, 16384));
    const data = load16(all, 0), trie = data + load32(all, data + 28), to = data + load32(all, data + 32) - 64;
    let last = 0;
    for (let i = 0; i < LATER_FROM >> 5; i++) last = Math.max(last, load16(all, trie + 16 + 2 * i));
    const from = Math.min(trie + 16 + 2 * load16(all, trie + 6) + 16 * last + 128, to);
    fill(this.path, at, all.subarray(0, from));
    fill(this.path, at + to, all.subarray(to));
    [left, leftFrom] = [all.subarray(from, to), from];
    return all;
  }

  complete(part: Bytes, from: int): void {
    fill(this.path, this.start + this.placeOf(this.numberOf(bytesOf(ORDER))) + from, part);
  }
}

/** The root collation. Most of it is about characters from `LATER_FROM` on, and who compares such has that read first. */
const ORDER = "coll/ucadata.icu";
export const LATER_FROM = 0x2300;
let left: Bytes | null = null;
let leftFrom = 0;

export const isSomethingLeft = (): boolean => left !== null;

export function readWhatWasLeft(): void {
  if (left === null) return;
  (contents ??= lookOnce())?.complete(left, leftFrom);
  left = null;
}

function look(): Contents | null {
  const self = "/proc/self/exe", header = bytesAt(self, 0, 64);
  const at = int(load64(header, 40)) + load16(header, 58) * load16(header, 60);
  const own = bytesAt(self, at, HEAD);
  if (isPackage(own, 0)) return new Contents(self, at + load16(own, 0));
  const other = bytesAt(ELSEWHERE, 0, 16384);
  for (let i = 0; i < other.length; i += 16) if (isPackage(other, i)) return new Contents(ELSEWHERE, i + load16(other, i));
  return null;
}

let contents: Contents | null = null;

function lookOnce(): Contents | null {
  whenResumed(() => void (contents = null));
  return look();
}

export function itemOfIcu(name: Bytes): Bytes | null {
  const all = isWithThreads() ? look() : (contents ??= lookOnce());
  return all === null ? null : all.find(name);
}

export const afterHeader = (item: string): string => item.slice(item.charCodeAt(0) + 256 * item.charCodeAt(1));

export const timeForIcu = (): number => Date.now();
export const ofBytes = (bytes: Bytes): string => latin1(bytes);
export const bytesIn = (text: string): Bytes => bytesOf(text);

export function unitsIn(text: string): Lasting<u16[]> {
  const units = lastingOf<u16>(text.length >>> 0, 0);
  storeUnits(units, text);
  return units;
}

let first = lastingOf<u16>(64, 0);
let second = lastingOf<u16>(64, 0);

/** Until the next call for the same place */
export function scratchUnits(text: string, place: u8): Lasting<u16[]> {
  if (text.length > 4096) return unitsIn(text);
  if (text.length > first.length) (first = lastingOf<u16>(4096, 0)), (second = lastingOf<u16>(4096, 0));
  return subarray(place === 0 ? first : second, 0, storeUnits(place === 0 ? first : second, text));
}

export function ofData(bytes: Bytes): string {
  const out = new TextBuilder();
  for (let i = 0; i + 2 <= bytes.length; i += 2) out.addCode(load16(bytes, i));
  return out.finish();
}

export function variableForIcu(name: Bytes): Bytes | null {
  const value = getenv(latin1(name));
  return value === undefined ? null : bytesOf(value);
}

export function ofUnits(units: Lasting<u16[]>): string {
  let all = 0;
  for (let i = 0; i < units.length; i++) all |= units[i];
  if (all > 255) return textOfUnits(units);
  return makeLatin1(units.length, into => {
    for (let i = 0; i < into.length && i < units.length; i++) into[i] = units[i] & 255;
  });
}
