"use on demand";
"use among threads";
import { filled } from "../../../rust/vec.ts";
import { Relaxed } from "dough";

/** The part of the work that is shared out in advance. The smallest files are for whoever is done. */
export const SHARED_OUT = 0.8;

/** What a file costs that has nothing in it, in bytes of text */
const EMPTY = 1500;

/**
 * Hands out the numbers of files that are sorted by size, largest first. A thread keeps the memory that its largest file has
 * needed, so each works down a range of sizes of its own.
 */
export class Bands {
  private readonly next: Lasting<u32[]>;
  private readonly ends: Lasting<u32[]>;

  constructor(count: u32, workers: usize, sizeOf: (file: u32) => u64) {
    this.next = filled<u32>(workers + 1, 0);
    this.ends = filled<u32>(workers + 1, count);
    let total: number = 0;
    for (let file: u32 = 0; file < count; file++) total += Number(sizeOf(file)) + EMPTY;
    let file: u32 = 0;
    for (let band = 0; band < workers; band++) {
      let left: number = (total * SHARED_OUT) / workers;
      while (file < count && (file === this.next[band] || Number(sizeOf(file)) + EMPTY <= left)) left -= Number(sizeOf(file++)) + EMPTY;
      this.ends[band] = this.next[band + 1] = file;
    }
  }

  /** `worker` may be one that was not counted. */
  take(worker: usize): u32 | null {
    const last = this.ends.length - 1;
    let file = this.takeOf(Math.min(worker, last));
    for (let band = last; file === null && band >= 0; band--) file = this.takeOf(band);
    return file;
  }

  private takeOf(band: usize): u32 | null {
    if (Relaxed.load(this.next, band) >= this.ends[band]) return null;
    const file = Relaxed.add(this.next, band, 1);
    return file < this.ends[band] ? file : null;
  }
}
