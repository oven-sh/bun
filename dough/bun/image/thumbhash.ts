"use dough";
// From runtime/image/thumbhash.rs, which computes with 32 bits
import * as V from "dough";
import { floatOf } from "dough";
import type { Cpu } from "dough";
import { Picture, single as f } from "./picture.ts";

const PI = f(Math.PI);

function rounded(x: number): u8 {
  return Math.max(Math.round(x), 0) & 255;
}

function forEachWave(nx: u8, ny: u8, visit: (cx: u8, cy: u8) => void): void {
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx * ny < nx * (ny - cy); cx++) visit(cx, cy);
}

/** Eight for each place */
function cosines(length: u8, angle: (place: u8, wave: u8) => number): f32[] {
  const all = new Array<f32>(8 * length + 4).fill(0);
  for (let i = 0; i < length; i++) for (let wave = 0; wave < 7; wave++) all[8 * i + wave] = Math.fround(Math.cos(angle(i, wave)));
  return all;
}

class Waves {
  private readonly across: Lasting<f32[]>;
  private readonly down: Lasting<f32[]>;
  private readonly sums: Inline<Uint32Array, 56> = new Uint32Array(56);

  constructor(
    private readonly width: u8,
    private readonly height: u8,
  ) {
    this.across = cosines(width, (x, cx) => f(f(f(PI / width) * cx) * (x + 0.5)));
    this.down = cosines(height, (y, cy) => f(f(f(PI / height) * cy) * (y + 0.5)));
  }

  /** A lane for each wave across, from `first` on */
  private addUp<W extends Width, F extends Exact<boolean>>(d: Cpu<W>, areFew: F, values: Lasting<f32[]>, first: Int<0, 4>): void {
    const { across, down, width, sums } = this;
    const all = (list: Lasting<f32[]>, at: int): U32<W> => V.pick32(V.repeat(d, V.loadF32s(V.at128(d), list, at)), 0, 0, 0, 0);
    let s0 = V.splat32(d, 0), s1 = s0, s2 = s0, s3 = s0, s4 = s0, s5 = s0, s6 = s0;
    for (let y = 0; y < this.height; y++) {
      const d0 = all(down, 8 * y), d1 = all(down, 8 * y + 1), d2 = all(down, 8 * y + 2), d3 = all(down, 8 * y + 3);
      const d4 = all(down, 8 * y + 4), d5 = all(down, 8 * y + 5), d6 = all(down, 8 * y + 6);
      for (let x = 0; x < width; x++) {
        const some = V.mulFloats(all(values, y * width + x), V.loadF32s(d, across, 8 * x + first));
        const more = (sum: U32<W>, by: U32<W>): U32<W> => V.addFloats(sum, V.mulFloats(some, by));
        [s0, s1, s2] = [more(s0, d0), more(s1, d1), more(s2, d2)];
        if (!areFew) [s3, s4, s5, s6] = [more(s3, d3), more(s4, d4), more(s5, d5), more(s6, d6)];
      }
    }
    [s0, s1, s2, s3, s4, s5, s6].map((sum, cy) => V.store(sums, 8 * cy + first, sum));
  }

  /** `values` has room for three more. */
  forEachShare(values: Lasting<f32[]>, nx: u8, ny: u8, visit: (share: number, isFirst: boolean) => void): void {
    const d = V.simd128(), wide = V.simd256();
    if (nx === 3 && ny === 3) this.addUp(d, true, values, 0);
    else if (wide !== null) this.addUp(wide, false, values, 0);
    else for (const first of [0, 4] as const) this.addUp(d, false, values, first);
    forEachWave(nx, ny, (cx, cy) => {
      const sum = floatOf(V.lane(V.doublesOfFloats(V.splat32(d, this.sums[8 * cy + cx])), 0));
      visit(f(sum / (this.width * this.height)), cx + cy === 0);
    });
  }
}

class Channel {
  dc: number = 0;
  scale: number = 0;
  /** As they are written, from 0 to 15 */
  readonly ac: u8[];

  constructor(values: Lasting<f32[]>, waves: Waves, nx: u8, ny: u8) {
    const found: number[] = [];
    waves.forEachShare(values, nx, ny, (share, isFirst) => {
      if (isFirst) this.dc = share;
      else this.scale = Math.max(this.scale, Math.abs(found[found.push(share) - 1]));
    });
    this.ac = found.map<u8>(x => rounded(f(15 * (this.scale > 0 ? f(0.5 + f(f(0.5 / this.scale) * x)) : x))));
  }
}

function encode({ rgba, width, height }: Picture): u8[] {
  const count = width * height, average = new Float32Array(4);
  for (let i = 0; i < count; i++) {
    const alpha = f(rgba[4 * i + 3] / 255);
    for (let c = 0; c < 3; c++) average[c] += f(f(alpha / 255) * rgba[4 * i + c]);
    average[3] += alpha;
  }
  for (let c = 0; c < 3 && average[3] > 0; c++) average[c] /= average[3];
  const hasAlpha = average[3] < count, limit = hasAlpha ? 5 : 7, isWide = width > height;
  const lx = Math.max(1, rounded(f((limit * width) / Math.max(width, height))));
  const ly = Math.max(1, rounded(f((limit * height) / Math.max(width, height))));
  const room = (): Lasting<f32[]> => new Array<f32>(count + 3).fill(0), l = room(), p = room(), q = room(), a = room();
  for (let i = 0; i < count; i++) {
    const alpha = f(rgba[4 * i + 3] / 255);
    const blended = (c: u8): number => f(f(average[c] * f(1 - alpha)) + f(f(alpha / 255) * rgba[4 * i + c]));
    const r = blended(0), g = blended(1), b = blended(2);
    l[i] = Math.fround(f(f(r + g) + b) / 3);
    p[i] = Math.fround(f(r + g) / 2 - b);
    q[i] = Math.fround(r - g);
    a[i] = Math.fround(alpha);
  }
  const waves = new Waves(width & 255, height & 255);
  const all = [new Channel(l, waves, Math.max(lx, 3), Math.max(ly, 3)), new Channel(p, waves, 3, 3), new Channel(q, waves, 3, 3)];
  const around = (c: Channel): u8 => rounded(f(31.5 + f(31.5 * c.dc)));
  const first = rounded(f(63 * all[0].dc)) | (around(all[1]) << 6) | (around(all[2]) << 12) | (rounded(f(31 * all[0].scale)) << 18);
  const second = (isWide ? ly : lx) | (rounded(f(63 * all[1].scale)) << 3) | (rounded(f(63 * all[2].scale)) << 9) | (isWide ? 1 << 15 : 0);
  const hash: u8[] = [first & 255, (first >> 8) & 255, ((first >> 16) | (hasAlpha ? 128 : 0)) & 255, second & 255, (second >> 8) & 255];
  if (hasAlpha) all.push(new Channel(a, waves, 5, 5));
  if (hasAlpha) hash.push((rounded(f(15 * all[3].dc)) | (rounded(f(15 * all[3].scale)) << 4)) & 255);
  let isOdd = false;
  for (const channel of all) {
    for (const nibble of channel.ac) {
      if (isOdd) hash[hash.length - 1] = (hash[hash.length - 1] | (nibble << 4)) & 255;
      else hash.push(nibble);
      isOdd = !isOdd;
    }
  }
  return hash;
}

function decode(hash: u8[]): Picture {
  const first = hash[0] | (hash[1] << 8) | (hash[2] << 16), second = hash[3] | (hash[4] << 8);
  const hasAlpha = first >> 23 !== 0, isWide = second >> 15 !== 0, limit = hasAlpha ? 5 : 7;
  const lx = Math.max(3, isWide ? limit : second & 7), ly = Math.max(3, isWide ? second & 7 : limit);
  const width = lx > ly ? 32 : rounded(32 * f(lx / ly)), height = lx > ly ? rounded(f(32 / f(lx / ly))) : 32;
  const across = cosines(width, (x, cx) => f(f(f(PI / width) * (x + 0.5)) * cx));
  const down = cosines(height, (y, cy) => f(f(f(PI / height) * (y + 0.5)) * cy)), row = new Float32Array(width);
  let nibble = hasAlpha ? 12 : 10;
  const render = (dc: number, nx: u8, ny: u8, scale: number): Float32Array => {
    const sums = new Float32Array(width * height);
    forEachWave(nx, ny, (cx, cy) => {
      if (cx + cy === 0) return;
      const ac = f(f(f(((hash[nibble >> 1] >> (4 * (nibble++ & 1))) & 15) / 7.5) - 1) * scale);
      for (let x = 0; x < width; x++) row[x] = ac * across[8 * x + cx];
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) sums[y * width + x] += f(row[x] * (2 * down[8 * y + cy]));
    });
    for (let i = 0; i < sums.length; i++) sums[i] += dc;
    return sums;
  };
  const l = render(f((first & 63) / 63), lx, ly, f(((first >> 18) & 31) / 31));
  const p = render(f(f(((first >> 6) & 63) / 31.5) - 1), 3, 3, f(f(((second >> 3) & 63) / 63) * 1.25));
  const q = render(f(f(((first >> 12) & 63) / 31.5) - 1), 3, 3, f(f(((second >> 9) & 63) / 63) * 1.25));
  const a = hasAlpha ? render(f((hash[5] & 15) / 15), 5, 5, f((hash[5] >> 4) / 15)) : render(1, 0, 0, 0);
  const rgba = new Uint8Array(4 * l.length);
  for (let i = 0; i < l.length; i++) {
    const b = f(l[i] - f(f(2 / 3) * p[i])), r = f(f(f(3 * l[i]) - b) + q[i]) / 2;
    for (const [c, value] of [r, f(r - q[i]), b, a[i]].entries()) rgba[4 * i + c] = f(Math.max(0, Math.min(value, 1)) * 255) | 0;
  }
  return new Picture(rgba, width, height);
}

/** Of at most 100 by 100 pixels */
export function blurred(picture: Picture): Picture {
  return decode(encode(picture));
}
