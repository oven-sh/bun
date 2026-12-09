"use dough";
"use on demand";
// From jpeg/{marker,input,bit_reader,block}.rs
import * as V from "dough";
import { ctz64, load64, swap64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { fail, Problem, roomToFill } from "../picture.ts";

export const enum Marker {
  None = 0,
  Tem = 0x01,
  Sof0 = 0xc0,
  Sof2 = 0xc2,
  Sof3 = 0xc3,
  Dht = 0xc4,
  Sof9 = 0xc9,
  Sof10 = 0xca,
  Sof11 = 0xcb,
  Dac = 0xcc,
  Rst0 = 0xd0,
  Rst7 = 0xd7,
  Soi = 0xd8,
  Eoi = 0xd9,
  Sos = 0xda,
  Dqt = 0xdb,
  Dnl = 0xdc,
  Dri = 0xdd,
  App0 = 0xe0,
  App2 = 0xe2,
  App14 = 0xee,
  App15 = 0xef,
  Com = 0xfe,
}

/** For each coefficient in zigzag order, `8 * row + column` */
export const NATURAL_ORDER = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57,
  50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);
/** A block has the rows 0 and 4 interleaved, then 2 and 6, 1 and 3, 5 and 7, with their columns in the order 0 2 4 6 1 3 5 7. */
export const ROWS = new Uint8Array([0, 32, 16, 33, 1, 48, 17, 49]);
export const COLUMNS = new Uint8Array([0, 8, 2, 10, 4, 12, 6, 14]);

/** Where in a block coefficient `index - 1` is. Runs past the end land on coefficient 63. */
export const POSITIONS: Inline<Uint8Array, 512> = new Uint8Array(512);
POSITIONS.fill(63);
for (let k = 0; k < 64; k++) POSITIONS[k + 1] = ROWS[NATURAL_ORDER[k] >> 3] + COLUMNS[NATURAL_ORDER[k] & 7];

export function placeOf(k: int): Int<0, 63> {
  "use inline";
  return POSITIONS[(k + 1) & 511] & 63;
}

export function blockAt(blocks: Int16Array, index: int): View<Int16Array> {
  "use inline";
  const block = blocks.subarray(index * 64, index * 64 + 64);
  return block.length === 64 ? block : fail();
}

export function withoutLowest(bits: u64, count: int): u64 {
  "use inline";
  let left = bits;
  for (let i = count; i > 0; i--) left &= wrapU64(left - 1n);
  return left;
}

/** The 64 bits from `position` on, of which 57 are good. `data` has zeros from `end` on. */
export function bitsAt(data: Uint8Array, end: u32, position: u32): u64 {
  "use inline";
  return wrapU64(swap64(load64(data, Math.min(position >>> 3, end >>> 3))) << u64(position & 7));
}

const LONGEST = 500 << 20;

export class Input {
  at: int = 0;
  /** The one that has ended the entropy-coded data, until it is taken */
  marker: u8 = Marker.None;
  /** The data up to there, unstuffed. Positions are in bits. */
  data: Lasting<Uint8Array> = new Uint8Array(0);
  end: u32 = 0;
  position: u32 = 0;
  /** The next bit is the highest. */
  buffer: u64 = 0n;

  constructor(readonly bytes: Lasting<Uint8Array>) {}

  /** Past the end of the file come EOI markers without end. */
  byte(): u8 {
    const at = this.at++;
    return at < this.bytes.length ? this.bytes[at] : (at - this.bytes.length) % 2 === 0 ? 0xff : Marker.Eoi;
  }

  u16(): u16 {
    const high = this.byte();
    return (high << 8) | this.byte();
  }

  /** Null unless the file has them all */
  take(length: u16): Lasting<Uint8Array> | null {
    const start = this.at;
    this.at += length;
    return this.at <= this.bytes.length ? this.bytes.subarray(start, this.at) : null;
  }

  get left(): int {
    return Math.max(this.bytes.length - this.at, 0);
  }

  /** The next byte of data, unless there is a marker in its place */
  private dataByte(): u8 {
    let byte = this.byte();
    if (byte !== 0xff) return byte;
    while (byte === 0xff) byte = this.byte();
    this.marker = byte;
    return 0xff;
  }

  private plainUntil(): usize {
    const found = this.bytes.indexOf(0xff, this.at);
    return found < 0 ? this.bytes.length : found;
  }

  nextMarker(): u8 {
    while (this.marker === Marker.None) {
      this.at = Math.max(this.at, this.plainUntil());
      this.dataByte();
    }
    const marker = this.marker;
    this.marker = Marker.None;
    return marker;
  }

  /** As long as it is no more than dropping zeros. How much that makes */
  private unstuff<W extends Width>(d: Cpu<W>): usize {
    const { bytes, data } = this;
    let at: usize = this.at, length: usize = 0;
    while (at + d.bytes < bytes.length) {
      const some = V.load(d, bytes, at), found = V.equalBits(some, V.splat8(d, 0xff));
      V.store(data, length, some);
      if (found === 0n) (at += d.bytes), (length += d.bytes);
      else if (bytes[at + ctz64(found) + 1] !== 0) break;
      else (at += ctz64(found) + 2), (length += ctz64(found) + 1);
    }
    this.at = at;
    return length;
  }

  /** Up to the next marker */
  startData(position: u32): void {
    if (this.data.length === 0) this.data = this.left > LONGEST ? fail(Problem.OutOfMemory) : roomToFill(this.left + 16);
    const { bytes, data } = this;
    let length = this.marker === Marker.None ? V.widest(d => this.unstuff(d)) : 0;
    while (this.marker === Marker.None) {
      const plain = bytes.subarray(this.at, this.plainUntil());
      data.set(plain, length);
      length += plain.length;
      this.at += plain.length;
      data[length] = this.dataByte();
      if (this.marker === Marker.None) length++;
    }
    data.fill(0, length, length + 8);
    this.end = 8 * length;
    this.position = position;
    this.buffer = bitsAt(data, this.end, position);
  }

  get hasData(): boolean {
    return this.position <= this.end;
  }

  /** The data is used up, and ends with a marker that no restart gets past. */
  get isOver(): boolean {
    return !this.hasData && this.marker >= Marker.Sof0 && (this.marker < Marker.Rst0 || this.marker > Marker.Rst7);
  }

  /** A marker that belongs further on stays pending. */
  private resynchronize(number: u8): void {
    for (;;) {
      const marker = this.nextMarker();
      if (marker < Marker.Sof0) continue;
      const ahead = (marker - Marker.Rst0 - number) & 7;
      const isRestart = marker >= Marker.Rst0 && marker <= Marker.Rst7;
      if (isRestart && ahead >= 6) continue;
      if (!isRestart || ahead === 1 || ahead === 2) this.marker = marker;
      return;
    }
  }

  restart(number: u8): void {
    const hadData = this.hasData;
    this.resynchronize(number);
    this.startData(this.marker === Marker.None || hadData ? 0 : 1);
  }
}
