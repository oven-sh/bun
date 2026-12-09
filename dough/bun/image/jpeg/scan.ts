"use dough";
// What all scans have in common: the order of their blocks, and restarts. From jpeg/scan.rs
import { fail } from "../picture.ts";
import { Frame, Process, Scan } from "./header.ts";
import type { Grid } from "./header.ts";

/** Where the blocks of the components are in a buffer that they share */
export class Regions {
  readonly starts: Inline<Uint32Array, 4> = new Uint32Array(4);
  readonly strides: Inline<Uint32Array, 4> = new Uint32Array(4);
  length: u32 = 0;

  add(index: int, stride: u32, rows: u32): void {
    this.starts[index & 3] = this.length;
    this.strides[index & 3] = stride;
    this.length += rows * stride;
  }

  at(index: int, x: int, y: int): int {
    return this.starts[index & 3] + y * this.strides[index & 3] + x;
  }
}

/** The share of a component in an MCU */
export class Part {
  constructor(
    readonly index: Int<0, 3>,
    readonly h: Int<1, 4>,
    readonly v: Int<1, 4>,
  ) {}
}

/** One block of an MCU */
export class Slot {
  constructor(
    public start: u32,
    readonly stepRight: Int<1, 4>,
    readonly stepDown: u32,
    /** Among those of the scan */
    readonly component: Int<0, 3>,
  ) {}

  index(mcu: u32): int {
    return this.start + mcu * this.stepRight;
  }
}

function hasValidParameters(frame: Frame, { ss, se, ah, al, components }: Scan): boolean {
  if (frame.process === Process.Sequential) return true;
  if (frame.process === Process.Lossless) return ss >= 1 && ss <= 7 && se === 0 && ah === 0 && al < frame.precision;
  return (ss === 0 ? se === 0 : se >= ss && se < 64 && components.length === 1) && (ah === 0 || ah - 1 === al) && al <= 13;
}

export class Layout {
  readonly mcus: Grid;
  /** How many rows of them make a row of the interleaved MCUs of the frame */
  readonly rowsInStrip: Int<1, 4>;
  readonly blocksInMcu: Int<1, 10>;
  readonly parts: Part[];

  constructor(frame: Frame, scan: Scan) {
    const first = frame.components[scan.components[0].index], isAlone = scan.components.length === 1;
    this.mcus = isAlone ? frame.sizeIn(first.h, first.v) : frame.sizeIn(1, 1);
    this.rowsInStrip = isAlone ? first.v : 1;
    this.parts =
      scan.components.map(({ index }) => new Part(index, isAlone ? 1 : frame.components[index].h, isAlone ? 1 : frame.components[index].v));
    const blocks = this.parts.reduce<int>((sum, p) => sum + p.h * p.v, 0);
    this.blocksInMcu = blocks <= 10 && hasValidParameters(frame, scan) ? blocks : fail();
  }

  slots(regions: Regions): Slot[] {
    const slots: Slot[] = [];
    for (const [i, { index, h, v }] of this.parts.entries())
      for (let y = 0; y < v; y++)
        for (let x = 0; x < h; x++) slots.push(new Slot(regions.at(index, x, y), h, v * regions.strides[index], i & 3));
    return slots;
  }
}

export class Restarts {
  private readonly interval: int;
  private left: int;
  private next: Int<0, 7> = 0;

  /** 0 means none. */
  constructor(interval: u32) {
    this.left = this.interval = interval || 2 ** 52;
  }

  /** The number of the marker that is due, or -1 */
  takeDue(): Int<-1, 7> {
    if (this.left !== 0) return -1;
    const number = this.next;
    this.left = this.interval;
    this.next = (number + 1) & 7;
    return number;
  }

  /** Counts off so many MCUs, unless a marker comes before the last. */
  skip(count: u32): boolean {
    return count <= this.left && this.advance(count) === count;
  }

  /** As far as the next marker */
  advance(count: u32): u32 {
    const done = Math.min(count, this.left);
    this.left -= done;
    return done;
  }
}

export abstract class Entropy {
  /** The MCUs are within one restart interval. False if smoothing has to take all but the first as missing. */
  protected abstract decode(blocks: Int16Array, slots: Slot[], from: u32, to: u32): boolean;
  protected abstract restart(number: u8): void;
  /** If not, all blocks up to the next restart stay as they are. */
  abstract hasData(): boolean;
  /** The rest of the scan leaves all blocks as they are. */
  abstract isOver(): boolean;

  /** `blocks` has been used, and the first `count` are going to be again. */
  recycle(blocks: Int16Array, count: u32): void {
    blocks.fill(0, 0, 64 * count);
  }

  /** Whether any of them has begun with data left */
  run(restarts: Restarts, blocks: Int16Array, slots: Slot[], from: u32, to: u32): boolean {
    let hadData = false;
    for (let at = from; at < to && !this.isOver(); ) {
      hadData ||= this.hasData();
      const number = restarts.takeDue();
      if (number >= 0) this.restart(number);
      const end: u32 = at + restarts.advance(to - at);
      hadData = this.decode(blocks, slots, at, end) || hadData;
      at = end;
    }
    return hadData;
  }
}
