"use dough";
// Runs the scans of a file, and takes their blocks to the output. From jpeg/decoder.rs
import { ceilDiv, fail, guard, Picture, roomFor } from "../picture.ts";
import { Arithmetic } from "./arithmetic.ts";
import { Colors, Frame, Process, Scan, Segments } from "./header.ts";
import { decodeLossless } from "./lossless.ts";
import { Output } from "./output.ts";
import { Progressive, tablesFor } from "./progressive.ts";
import { Layout, Regions, Restarts } from "./scan.ts";
import { BATCH_ROOM, Sequential } from "./sequential.ts";
import { BATCH_LENGTH, Progress } from "./smoothing.ts";

/** So many blocks are decoded before they are transformed. */
const BATCH = 96;

class Coefficients {
  readonly regions = new Regions();
  /** Both are empty until a scan reaches its data. */
  blocks: Lasting<Int16Array> = new Int16Array(0);
  nonzero: Lasting<BigUint64Array> = new BigUint64Array(0);

  makeRoom(isProgressive: boolean): void {
    if (this.blocks.length > 0) return;
    this.blocks = new Int16Array(roomFor(64 * this.regions.length, 2));
    if (isProgressive) this.nonzero = new BigUint64Array(roomFor(this.regions.length, 8));
  }

  /** A repeated scan of a component only overwrites the coefficients that it codes. */
  put(blocks: Int16Array, at: int): void {
    const old = this.blocks.subarray(64 * at, 64 * at + blocks.length);
    for (let i = 0; i < old.length; i++) if (blocks[i] !== 0 || (i & 63) === 0) old[i] = blocks[i];
  }
}

export class JpegDecoder {
  private readonly segments: Segments;
  private readonly frame: Frame;
  private readonly firstScan: Scan;
  /** A component keeps the table that is defined when its first scan starts. */
  private readonly quant: (Lasting<Int16Array> | null)[] = [null, null, null, null];
  private readonly zeros: Lasting<Int16Array> = new Int16Array(64);

  /** Reads as far as the data of the first scan. */
  constructor(bytes: Lasting<Uint8Array>) {
    this.segments = new Segments(bytes);
    this.frame = this.segments.readFrame();
    this.firstScan = this.segments.nextScan(this.frame) ?? fail();
  }

  get width(): u16 {
    return this.frame.width;
  }

  get height(): u16 {
    return this.frame.height;
  }

  get bytesRead(): int {
    return this.segments.input.at;
  }

  /** At `eighths / 8` of its size, rounded up. A lossless one keeps its size. */
  decode(eighths: Int<1, 8>): Picture {
    const { frame, segments } = this;
    const colors = segments.colorsOf(frame), isLossless = frame.process === Process.Lossless;
    if (frame.precision > 8 || (isLossless && (frame.isArithmetic || (colors !== Colors.Rgb && colors !== Colors.Cmyk)))) fail();
    const profile = colors === Colors.Cmyk || colors === Colors.Ycck ? null : segments.profile();
    const isOnlyScan = frame.process !== Process.Progressive && this.firstScan.components.length === frame.components.length;
    if (isOnlyScan && frame.components.length === 1) frame.components[0].h = frame.components[0].v = 1;
    const output = new Output(frame, colors, eighths);
    if (isLossless) this.decodeLossless(output, isOnlyScan);
    else if (!isOnlyScan) this.decodeScans(output);
    else {
      this.latch(this.firstScan);
      this.decodeSequential(this.firstScan, output, null);
    }
    if (isOnlyScan && segments.nextScan(frame) !== null) fail();
    return output.finish(profile);
  }

  private latch(scan: Scan): void {
    for (const { index } of scan.components)
      this.quant[index] ??= this.segments.quant.at(this.frame.components[index].quantTable) ?? fail();
  }

  private decodeLossless(output: Output, isOnlyScan: boolean): void {
    let missing = (1 << this.frame.components.length) - 1;
    for (let scan: Scan | null = this.firstScan; scan !== null; scan = this.segments.nextScan(this.frame)) {
      decodeLossless(this.segments, this.frame.precision, scan, new Layout(this.frame, scan), output, isOnlyScan);
      if (isOnlyScan) return;
      for (const { index } of scan.components) missing &= ~(1 << index);
    }
    if (missing !== 0) fail();
    output.convertStrips(this.frame.sizeIn(1, 1).high);
  }

  /** To `all`, if there is one */
  private decodeSequential(scan: Scan, output: Output, all: Coefficients | null): void {
    const layout = new Layout(this.frame, scan), { wide, high } = layout.mcus;
    const batch = Math.min(Math.trunc(BATCH / layout.blocksInMcu), wide), regions = new Regions();
    for (const part of layout.parts) regions.add(part.index, batch * part.h, part.v);
    const blocks = new Int16Array(64 * BATCH_ROOM), slots = layout.slots(regions), restarts = new Restarts(this.segments.restartInterval);
    const decoder = this.frame.isArithmetic
      ? new Arithmetic(this.segments, scan, new BigUint64Array(0))
      : new Sequential(this.segments, scan, slots, regions.length);
    all?.makeRoom(false);
    for (let mcuRow = 0; mcuRow < high; mcuRow++) {
      for (let first = 0; first < wide; first += batch) {
        const count = Math.min(batch, wide - first);
        if (all !== null && !decoder.hasData() && (decoder.isOver() || restarts.skip(count))) continue;
        const forEachRow = (visit: (row: Int16Array, index: Int<0, 3>, x: int, y: int) => void): void => {
          for (const { index, h, v } of layout.parts)
            for (let y = 0; y < v; y++)
              visit(blocks.subarray(64 * regions.at(index, 0, y), 64 * regions.at(index, count * h, y)), index, first * h, mcuRow * v + y);
        };
        if (all !== null) {
          forEachRow((row, index, x, y) => {
            for (let i = 0; i < row.length; i += 64) row[i] = all.blocks[64 * all.regions.at(index, x, y) + i];
          });
        }
        decoder.run(restarts, blocks, slots, 0, count);
        forEachRow((row, index, x, y) => {
          if (all !== null) all.put(row, all.regions.at(index, x, y));
          else output.planes[index].put(row, row.length >> 6, this.quant[index]!, x, y);
        });
        decoder.recycle(blocks, regions.length);
      }
      if (all === null) output.finishStrip();
    }
  }

  /** The last strip that the scan has data for */
  private decodeProgressive(scan: Scan, all: Coefficients): int {
    const layout = new Layout(this.frame, scan), restarts = new Restarts(this.segments.restartInterval);
    const tables = this.frame.isArithmetic ? null : tablesFor(scan, this.segments);
    all.makeRoom(true);
    const decoder =
      tables === null ? new Arithmetic(this.segments, scan, all.nonzero) : new Progressive(this.segments.input, tables, scan, all.nonzero);
    const slots = layout.slots(all.regions);
    let lastRowWithData = 0;
    for (let mcuRow = 0; mcuRow < layout.mcus.high; mcuRow++) {
      if (decoder.run(restarts, all.blocks, slots, 0, layout.mcus.wide)) lastRowWithData = mcuRow;
      else if (decoder.isOver()) break;
      for (const slot of slots) slot.start += slot.stepDown;
    }
    return Math.trunc(lastRowWithData / layout.rowsInStrip);
  }

  private decodeScans(output: Output): void {
    const frame = this.frame, mcus = frame.sizeIn(1, 1), all = new Coefficients(), progress = new Progress();
    for (const [index, { h, v }] of frame.components.entries()) all.regions.add(index, mcus.wide * h, mcus.high * v);
    let lastStripWithData = 0;
    for (let scan: Scan | null = this.firstScan; scan !== null; scan = this.segments.nextScan(frame)) {
      this.latch(scan);
      if (frame.process !== Process.Progressive) this.decodeSequential(scan, output, all);
      else {
        progress.add(scan);
        lastStripWithData = this.decodeProgressive(scan, all);
      }
    }
    const quant = frame.components.map<Lasting<Int16Array>>((_, i) => this.quant[i] ?? this.zeros);
    const smoothed = new Int16Array(progress.isWorthSmoothing(quant) ? 64 * BATCH_LENGTH : 0);
    for (let strip = 0; strip < mcus.high; strip++) {
      for (const [index, { h, v }] of frame.components.entries()) {
        const { wide, high } = frame.sizeIn(h, v), plane = output.planes[index], top = strip * v, rows = Math.min(v, high - top);
        for (let y = top; y < top + rows; y++) {
          if (smoothed.length === 0) {
            plane.put(all.blocks.subarray(64 * all.regions.at(index, 0, y)), wide, quant[index], 0, y);
            continue;
          }
          const nth = strip * rows + y - top, above = Math.min(nth, 2), below = Math.min(mcus.high * rows - 1 - nth, 2);
          const around =
            [y - above, y - Math.min(above, 1), y, y + Math.min(below, 1), y + below].map<int>(at => all.regions.at(index, 0, at));
          for (let x = 0; x < wide; x += BATCH_LENGTH) {
            const count = Math.min(wide - x, BATCH_LENGTH);
            progress.components[index].smooth(strip > lastStripWithData, quant[index], all.blocks, around, wide, x, count, smoothed);
            plane.put(smoothed, count, quant[index], x, y);
          }
        }
      }
      output.finishStrip();
    }
  }
}

/** As small as it can be without getting below the size that is wanted in the end, if any */
export function decodeJpeg(bytes: Lasting<Uint8Array>, mostPixels: number, wantedWidth: u32, wantedHeight: u32): Picture {
  const decoder = new JpegDecoder(bytes), { width, height } = decoder;
  guard(width, height, mostPixels);
  let best: Int<1, 8> = 8;
  for (let eighths = 7; eighths >= 1 && wantedWidth !== 0 && wantedHeight !== 0; eighths--) {
    const w = ceilDiv(width * eighths, 8), h = ceilDiv(height * eighths, 8);
    if (w >= wantedWidth && h >= wantedHeight && (w < ceilDiv(width * best, 8) || h < ceilDiv(height * best, 8))) best = eighths;
  }
  return decoder.decode(best);
}
