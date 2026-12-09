"use dough";
import { ch, latin1 } from "dough";

export class BadImage extends Error {}

/** A gray image in the format of `P5` files. */
export class Picture {
  readonly pixels: Uint8Array;

  constructor(
    readonly width: Int<1, 8192>,
    readonly height: Int<1, 8192>,
  ) {
    this.pixels = new Uint8Array(width * height);
  }

  static parse(file: Uint8Array): Picture {
    if (file.length < 2 || latin1(file.subarray(0, 2)) !== "P5") throw new BadImage("This is no P5 file");
    let at = 2;
    const number = (): int => {
      while (at < file.length && file[at] <= ch(" ")) at++;
      let n = 0;
      for (; at < file.length && file[at] >= ch("0") && file[at] <= ch("9") && n < 100000; at++) n = n * 10 + file[at] - ch("0");
      return n;
    };
    const width = number(), height = number(), most = number();
    if (width < 1 || width > 8192 || height < 1 || height > 8192 || most !== 255) throw new BadImage("The header is wrong");
    const made = new Picture(width, height);
    if (file.length - at - 1 < made.pixels.length) throw new BadImage("The file is too short");
    made.pixels.set(file.subarray(at + 1, at + 1 + made.pixels.length));
    return made;
  }

  /** The mean of the pixels that are no further away than `radius`, along the rows and then along the columns. */
  blurred(radius: Int<0, 64>): Picture {
    const between = new Picture(this.width, this.height), made = new Picture(this.width, this.height), share = Math.trunc(65536 / (2 * radius + 1));
    for (let y = 0; y < this.height; y++) blurRow(this.row(y), between.row(y), radius, share);
    const sums = new Int32Array(this.width);
    for (let y = -radius; y <= radius; y++) slide(sums, between.row(y), new Uint8Array(this.width), made.row(0), share);
    for (let y = 1; y < this.height; y++) slide(sums, between.row(y + radius), between.row(y - radius - 1), made.row(y), share);
    return made;
  }

  /** The first and the last go on for ever. */
  private row(y: int): View<Uint8Array> {
    const inside = Math.min(Math.max(y, 0), this.height - 1);
    return this.pixels.subarray(inside * this.width, (inside + 1) * this.width);
  }

  halved(): Picture {
    const made = new Picture(Math.max(this.width >> 1, 1), Math.max(this.height >> 1, 1)), from = this.pixels, to = made.pixels;
    for (let y = 0; y < made.height; y++) {
      for (let x = 0; x < made.width; x++) {
        const at = 2 * y * this.width + 2 * x;
        to[y * made.width + x] = (from[at] + from[at + 1] + from[at + this.width] + from[at + this.width + 1] + 2) >> 2;
      }
    }
    return made;
  }

  file(): Uint8Array {
    const head = `P5\n${this.width} ${this.height}\n255\n`, all = new Uint8Array(head.length + this.pixels.length);
    for (let i = 0; i < head.length; i++) all[i] = head.charCodeAt(i);
    all.set(this.pixels, head.length);
    return all;
  }
}

function blurRow(from: Uint8Array, to: Uint8Array, radius: Int<0, 64>, share: Int<0, 65536>): void {
  const last = from.length - 1;
  let sum: i32 = from[0] * radius;
  for (let x = 0; x < radius; x++) sum = (sum + from[Math.min(x, last)]) | 0;
  for (let x = 0; x <= last; x++) {
    sum = (sum + from[Math.min(x + radius, last)]) | 0;
    to[x] = Math.imul(sum, share) >> 16;
    sum = (sum - from[Math.max(x - radius, 0)]) | 0;
  }
}

function slide(sums: Int32Array, coming: Uint8Array, going: Uint8Array, to: Uint8Array, share: Int<0, 65536>): void {
  for (let x = 0; x < sums.length; x++) {
    sums[x] += coming[x] - going[x];
    to[x] = Math.imul(sums[x], share) >> 16;
  }
}
