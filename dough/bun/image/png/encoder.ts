"use dough";
// From png/encoder.rs
import { store32, swap32 } from "dough";
import { crc32 } from "../../hash/checksums.ts";
import { Output } from "../../lz/output.ts";
import { Container, Deflater, Flush, Status, Strategy } from "../../zlib/deflater.ts";
import { fail, newBytes, Problem } from "../picture.ts";
import { Chunk, Colors } from "./decoder.ts";
import { filterRgba } from "./filters.ts";

const IDAT_LENGTH = 8192;
const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
/** With its terminator and the method of compression */
const PROFILE_NAME = new Uint8Array([73, 67, 67, 32, 80, 114, 111, 102, 105, 108, 101, 0, 0]);

class File extends Output {
  /** Of the chunk that is being written */
  private start: usize = 0;
  private readonly room: Lasting<Uint8Array> = new Uint8Array(IDAT_LENGTH);

  begin(type: Chunk): void {
    this.makeRoom(8);
    this.start = this.length;
    store32(this.bytes, this.start + 4, swap32(type));
    this.length += 8;
  }

  end(): void {
    if (this.length - this.start - 8 > 0x7fffffff) fail(Problem.EncodeFailed);
    this.makeRoom(4);
    store32(this.bytes, this.start, swap32(this.length - this.start - 8));
    store32(this.bytes, this.length, swap32(crc32(this.bytes.subarray(this.start + 4, this.length), 0)));
    this.length += 4;
  }

  write(type: Chunk, data: Uint8Array): void {
    this.begin(type);
    this.append(data);
    this.end();
  }

  /** The deflater only sees the room that is left in the chunk. */
  deflate(deflater: Deflater, line: Uint8Array, flush: Flush): void {
    for (let read = 0; read < line.length || flush === Flush.Finish; read += deflater.read) {
      const end = this.start + 8 + IDAT_LENGTH;
      const status = deflater.run(line.subarray(read), this.room.subarray(0, end - this.length), flush);
      this.append(this.room.subarray(0, deflater.written));
      if (status === Status.Ended) return;
      if (this.length < end) continue;
      this.end();
      this.begin(Chunk.Idat);
    }
  }
}

function channels(rgba: Uint8Array, first: u8, count: Int<1, 3>): Uint8Array {
  const some = new Uint8Array((rgba.length >>> 2) * count);
  for (let i = 0; i < some.length; i++) some[i] = rgba[4 * Math.trunc(i / count) + first + (i % count)];
  return some;
}

/** `image` is RGBA or, if there is a `palette` of RGBA, an index for each pixel. `level` is -1 for the usual one. */
export function encodePng(
  image: Uint8Array,
  width: u32,
  height: u32,
  palette: Uint8Array,
  hasAlpha: boolean,
  level: Int<-1, 9>,
  profile: Uint8Array | null,
): Uint8Array {
  const isIndexed = palette.length > 0, length = isIndexed ? width : 4 * width, out = new File(), head = new Uint8Array(13);
  out.append(SIGNATURE);
  store32(head, 0, swap32(width));
  store32(head, 4, swap32(height));
  head[8] = 8;
  head[9] = isIndexed ? Colors.Indexed : Colors.Rgba;
  out.write(Chunk.Ihdr, head);
  if (profile !== null && profile.length > 0) {
    out.begin(Chunk.Iccp);
    out.append(PROFILE_NAME);
    new Deflater(Container.Zlib, 15, 8, 6, Strategy.Default).packInto(profile, out, Flush.Finish);
    out.end();
  }
  if (isIndexed) out.write(Chunk.Plte, channels(palette, 0, 3));
  if (isIndexed && hasAlpha) out.write(Chunk.Trns, channels(palette, 3, 1));
  const isWorthFiltering = level !== 0 && !isIndexed, isAdaptive = isWorthFiltering && length <= 0x7fffffff >> 7;
  const deflater = new Deflater(Container.Zlib, 15, 8, level < 0 ? 6 : level, isWorthFiltering ? Strategy.Filtered : Strategy.Default);
  const stride = length + 1 + 64, lines = newBytes(isAdaptive ? 5 * stride : stride), zeros = newBytes(isAdaptive ? length : 0);
  out.begin(Chunk.Idat);
  for (let y = 0; y < height; y++) {
    const row = image.subarray(y * length, (y + 1) * length);
    const above = y === 0 ? zeros.subarray(0) : image.subarray((y - 1) * length, y * length);
    const type = isAdaptive ? filterRgba(row, above, lines, stride) : 0;
    if (!isAdaptive) lines.set(row, 1);
    lines[type * stride] = type;
    out.deflate(deflater, lines.subarray(type * stride, type * stride + length + 1), Flush.None);
  }
  out.deflate(deflater, zeros.subarray(0, 0), Flush.Finish);
  out.end();
  deflater.free();
  out.write(Chunk.Iend, zeros.subarray(0, 0));
  return out.bytes.slice(0, out.length);
}
