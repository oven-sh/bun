"use dough";
// The segments before and between scans, from jpeg/header.rs
import { ceilDiv, fail, newBytes } from "../picture.ts";
import type { Problem } from "../picture.ts";
import { Spec } from "./huffman.ts";
import { Input, Marker, placeOf } from "./input.ts";

const MOST_SCANS = 100;
export const ARITHMETIC_TABLES = 16;
export const JFIF = new Uint8Array([74, 70, 73, 70, 0]);
const ADOBE = new Uint8Array([65, 100, 111, 98, 101]);
export const ICC_PROFILE = new Uint8Array([73, 67, 67, 95, 80, 82, 79, 70, 73, 76, 69, 0]);

export function checkSize(width: u32, height: u32, problem: Problem): void {
  if (Math.min(width, height) === 0 || Math.max(width, height) > 65500) fail(problem);
}

export const enum Process {
  Sequential,
  Progressive,
  Lossless,
}

export const enum Colors {
  Gray,
  Rgb,
  Ycc,
  Cmyk,
  Ycck,
}

export class Component {
  constructor(
    readonly id: u8,
    public h: Int<1, 4>,
    public v: Int<1, 4>,
    readonly quantTable: u8,
  ) {}
}

export type Grid = { readonly wide: u32; readonly high: u32 };

export class Frame {
  constructor(
    readonly process: Process,
    readonly isArithmetic: boolean,
    readonly precision: u8,
    readonly width: u16,
    readonly height: u16,
    readonly components: Component[],
  ) {}

  get mostH(): Int<1, 4> {
    return this.components.reduce<Int<1, 4>>((h, c) => Math.max(h, c.h), 1);
  }

  get mostV(): Int<1, 4> {
    return this.components.reduce<Int<1, 4>>((v, c) => Math.max(v, c.v), 1);
  }

  /** In a lossless file, each sample counts as a block. */
  get blockSize(): Int<1, 8> {
    return this.process === Process.Lossless ? 1 : 8;
  }

  /** In units of which an interleaved MCU has `h` by `v` */
  sizeIn(h: u8, v: u8): Grid {
    return { wide: ceilDiv(this.width * h, this.mostH * this.blockSize), high: ceilDiv(this.height * v, this.mostV * this.blockSize) };
  }
}

export class ScanComponent {
  constructor(
    readonly index: Int<0, 3>,
    readonly dcTable: Int<0, 15>,
    readonly acTable: Int<0, 15>,
  ) {}
}

export const enum Kind {
  Whole,
  DcFirst,
  DcRefine,
  AcFirst,
  AcRefine,
}

export class Scan {
  readonly kind: Kind;

  constructor(
    process: Process,
    readonly components: ScanComponent[],
    readonly ss: u8,
    readonly se: u8,
    readonly ah: Int<0, 15>,
    readonly al: Int<0, 15>,
  ) {
    const isFirst = ah === 0;
    this.kind =
      process !== Process.Progressive ? Kind.Whole
      : ss === 0 ? (isFirst ? Kind.DcFirst : Kind.DcRefine)
      : isFirst ? Kind.AcFirst : Kind.AcRefine;
  }
}

class IccSegment {
  constructor(
    readonly number: u8,
    readonly count: u8,
    readonly data: Lasting<Uint8Array>,
  ) {}
}

function startsWith(data: Uint8Array, name: Uint8Array): boolean {
  return data.length >= name.length && name.every((c, i) => data[i] === c);
}

export class Segments {
  readonly input: Input;
  readonly quant: (Lasting<Int16Array> | null)[] = [null, null, null, null];
  readonly dc: (Spec | null)[] = [null, null, null, null];
  readonly ac: (Spec | null)[] = [null, null, null, null];
  /** `U << 4 | L` of the DC tables, then `Kx` of the AC tables */
  readonly conditioning: Inline<Uint8Array, 32> = new Uint8Array(32);
  restartInterval: u16 = 0;
  private scans = 0;
  private hasJfif = false;
  private adobeTransform: int = -1;
  private readonly icc: IccSegment[] = [];

  constructor(bytes: Lasting<Uint8Array>) {
    this.input = new Input(bytes);
    if (this.input.u16() !== 0xff00 + Marker.Soi) fail();
    this.conditioning.fill(0x10, 0, ARITHMETIC_TABLES).fill(5, ARITHMETIC_TABLES);
  }

  /** Reads tables and metadata as far as the next SOF, SOS or EOI. */
  private nextHeader(): u8 {
    for (;;) {
      const m = this.input.nextMarker();
      if ((m >= Marker.Sof0 && m <= Marker.Sof3) || (m >= Marker.Sof9 && m <= Marker.Sof11) || m === Marker.Sos || m === Marker.Eoi)
        return m;
      if (m === Marker.Dac) this.readConditioning();
      else if (m === Marker.Dht) this.readHuffmanTables();
      else if (m === Marker.Dqt) this.readQuantTables();
      else if (m === Marker.Dri) this.restartInterval = this.input.u16() === 4 ? this.input.u16() : fail();
      else if ((m >= Marker.App0 && m <= Marker.App15) || m === Marker.Com || m === Marker.Dnl) this.readMetadata(m);
      else if ((m < Marker.Rst0 || m > Marker.Rst7) && m !== Marker.Tem) fail();
    }
  }

  private readLength(): u16 {
    const length = this.input.u16();
    return length >= 2 ? length - 2 : fail();
  }

  readFrame(): Frame {
    const input = this.input;
    const m = this.nextHeader();
    if (m === Marker.Sos || m === Marker.Eoi) fail();
    const isLossless = m === Marker.Sof3 || m === Marker.Sof11;
    const process = m === Marker.Sof2 || m === Marker.Sof10 ? Process.Progressive : isLossless ? Process.Lossless : Process.Sequential;
    const length = this.readLength(), precision = input.byte(), height = input.u16(), width = input.u16(), count = input.byte();
    if (length !== 6 + 3 * count || Math.min(width, height) === 0 || Math.max(width, height) > 65500) fail();
    if (isLossless ? precision < 2 || precision > 16 : precision !== 8 && precision !== 12) fail();
    if (count !== 1 && count !== 3 && count !== 4) fail();
    const components: Component[] = [];
    for (let i = 0; i < count; i++) {
      const id = input.byte(), sampling = input.byte(), table = input.byte();
      const h = sampling >> 4, v = sampling & 15;
      if (h < 1 || h > 4 || v < 1 || v > 4) fail();
      components.push(new Component(id, h, v, table));
    }
    return new Frame(process, m >= Marker.Sof9, precision, width, height, components);
  }

  /** There is none after EOI. */
  nextScan(frame: Frame): Scan | null {
    const m = this.nextHeader();
    if (m === Marker.Eoi) return null;
    if (m !== Marker.Sos || this.scans++ === MOST_SCANS) fail();
    const input = this.input;
    const length = this.readLength(), count = input.byte();
    if (length !== 4 + 2 * count || count < 1 || count > 4) fail();
    const components: ScanComponent[] = [];
    for (let nth = 0; nth < count; nth++) {
      const id = input.byte(), tables = input.byte();
      const index = frame.components.findIndex((c, i) => i >= nth && c.id === id);
      if (index < 0 || components.some(c => c.index === index)) fail();
      components.push(new ScanComponent(index & 3, tables >> 4, tables & 15));
    }
    const ss = input.byte(), se = input.byte(), both = input.byte();
    return new Scan(frame.process, components, ss, se, both >> 4, both & 15);
  }

  private readConditioning(): void {
    const length = this.readLength();
    if (length % 2 !== 0) fail();
    for (let i = 0; i < length; i += 2) {
      const index = this.input.byte(), value = this.input.byte();
      if (index >= 2 * ARITHMETIC_TABLES || (index < ARITHMETIC_TABLES && (value & 15) > value >> 4)) fail();
      this.conditioning[index] = value;
    }
  }

  private readHuffmanTables(): void {
    for (let left: int = this.readLength(); left !== 0; ) {
      const index = this.input.byte();
      const spec = new Spec();
      for (let i = 0; i < 16; i++) spec.counts[i] = this.input.byte();
      const count = spec.length;
      left -= 17 + count;
      if (left < 0 || count > 256 || index >> 4 > 1 || (index & 15) > 3) fail();
      for (let i = 0; i < count; i++) spec.symbols[i] = this.input.byte();
      if (index >> 4 === 0) this.dc[index & 3] = spec;
      else this.ac[index & 3] = spec;
    }
  }

  private readQuantTables(): void {
    for (let left: int = this.readLength(); left !== 0; ) {
      const index = this.input.byte();
      const isWide = index >> 4 !== 0;
      left -= isWide ? 129 : 65;
      if (left < 0 || (index & 15) > 3) fail();
      const table = new Int16Array(64);
      for (let k = 0; k < 64; k++) table[placeOf(k)] = isWide ? this.input.u16() : this.input.byte();
      this.quant[index & 3] = table;
    }
  }

  private readMetadata(marker: u8): void {
    const data = this.input.take(Math.max(this.input.u16() - 2, 0));
    if (data === null) return;
    if (marker === Marker.App0 && data.length >= 14 && startsWith(data, JFIF)) this.hasJfif = true;
    else if (marker === Marker.App14 && data.length >= 12 && startsWith(data, ADOBE)) this.adobeTransform = data[11];
    else if (marker === Marker.App2 && data.length >= 14 && startsWith(data, ICC_PROFILE) && this.icc.length <= 255)
      this.icc.push(new IccSegment(data[12], data[13], data.subarray(14)));
  }

  colorsOf(frame: Frame): Colors {
    const all = frame.components, transform = this.adobeTransform;
    if (all.length === 1) return Colors.Gray;
    if (all.length === 4) return transform > 0 ? Colors.Ycck : Colors.Cmyk;
    if (this.hasJfif || transform > 0) return Colors.Ycc;
    const isNamedSo = all[0].id === 82 && all[1].id === 71 && all[2].id === 66;
    return transform === 0 || frame.process === Process.Lossless || isNamedSo ? Colors.Rgb : Colors.Ycc;
  }

  /** Null unless the segments are numbered 1 to n and all say n */
  profile(): Lasting<Uint8Array> | null {
    const inOrder = this.icc.map((_, i) => this.icc.find(s => s.number === i + 1 && s.count === this.icc.length) ?? null);
    const length = this.icc.reduce<int>((sum, s) => sum + s.data.length, 0);
    if (length === 0 || inOrder.includes(null)) return null;
    const profile = newBytes(length);
    let at = 0;
    for (const s of inOrder) {
      profile.set(s!.data, at);
      at += s!.data.length;
    }
    return profile;
  }
}
