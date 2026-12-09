"use dough";
// What tools/carry.ts has put into the executable: pieces of the image and its lessons, the size of each, and how many there are. How far behind the table of sections
// that ends is in the padding of the header, as `build --compile` moves both.
import { check, detached, load32, store32, sys, together } from "dough";
import { closeSync, fstatSync, fsyncSync, openSync, readSync, renameSync, unlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { Decoder, Status } from "../bun/zstd/decoder.ts";

const PIECE = 2 ** 24;
const NOTES = 2 ** 20;
const WORKERS = 4;

function bytesAt(fd: i32, at: int, count: int): Uint8Array {
  const bytes = new Uint8Array(count);
  check(readSync(fd, bytes, 0, count, at) === count);
  return bytes;
}

function numberAt(fd: i32, at: int): u32 {
  const bytes = bytesAt(fd, at, 4);
  check(bytes.length === 4);
  return load32(bytes, 0);
}

/** Behind a piece are notes of where a number tells how far it is from the last one in its column that is not zero, and its size. */
function addUp(piece: Uint8Array, end: int): int {
  const word = (at: int): u32 => (check(at >= 0 && at + 4 <= piece.length), load32(piece, at)), size = word(end - 4);
  for (let note: int = size; note < end - 4; note += 16 + 4 * word(note + 12)) {
    const [from, rows, step] = [word(note), word(note + 4), 4 * word(note + 8)];
    for (let k = 0; k < word(note + 12); k++) {
      let last: u32 = 1;
      for (let row = 0, at: int = from + 4 * word(note + 16 + 4 * k); row < rows; row++, at += step) {
        check(at + 4 <= piece.length);
        const it = load32(piece, at), sum = it - 1 + last;
        if (it !== 0) store32(piece, at, (last = (sum < 2 ** 32 ? sum : sum + 1) >>> 0));
      }
    }
  }
  return size;
}

export function unpackCompiler(into: string): boolean {
  const from = openSync("/proc/self/exe", 0o2000000), work = into + "." + sys.processNumber() + "." + Date.now();
  const end = numberAt(from, 40) + (numberAt(from, 44) & 255) * 2 ** 32 + numberAt(from, 12) - 4, count = numberAt(from, end), starts: int[] = [end - 4 * count];
  for (let i = 1; i <= count; i++) starts.unshift(starts[0] - numberAt(from, end - 4 * i));
  closeSync(openSync(work, 0o2000302, 0o700));
  const isWell = together(WORKERS, first => {
    // It cannot be executed while anybody has it open for writing.
    const out = new Uint8Array(PIECE + NOTES), to = openSync(work, 0o2000002);
    for (let i = first; i < count; i += WORKERS) {
      const decoder = new Decoder();
      check(decoder.run(bytesAt(from, starts[i], starts[i + 1] - starts[i]), out) === Status.Complete);
      const size = i + 1 < count ? addUp(out, decoder.written) : 0;
      if (size > 0) check(writeSync(to, out, 0, size, i * PIECE) === size);
      else if (decoder.written > 0) writeFileSync(into + ".warm", out.subarray(0, decoder.written));
    }
    closeSync(to);
  });
  closeSync(from);
  if (isWell) renameSync(work, into);
  else unlinkSync(work);
  return isWell;
}

/** The nucleus has found the bytes to be the right ones. Once they are on the disk, it need not look again. */
export function sealCompiler(image: string): void {
  detached(60, () => {
    const fd = openSync(image, 0o2000000);
    fsyncSync(fd);
    const time = numberAt(fd, ((fstatSync(fd).size + 0) as int) - 16);
    utimesSync("/proc/self/fd/" + fd, time, time);
  });
}
