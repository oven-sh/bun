// usage: carry.ts host   packs what tools/ahead.sh has made into the host: see engine/aot-carried.ts
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { withoutSymbols } from "./without-symbols.ts";

const host = process.argv[2], image = readFileSync(host + ".ahead"), PIECE = 2 ** 24, SPAN = 32768;
const isArm64 = image.readUInt16LE(18) === 183, HEAP = (isArm64 ? 3 : 2) * 2 ** 45, META = (isArm64 ? 6 : 3) * 2 ** 37 + 916 * 2 ** 20;

/** Where they are in the file, how long they are, and what the nucleus notes of them: sixteenths of the size of a cell, and the kind. A wrong answer only costs room. */
function spans(): number[][] {
  const number = (at: number): number => Number(image.readBigUInt64LE(at)), end = number(image.length - 80), count = number(end - number(image.length - 72) + 261 * 8);
  const parts = Array.from({ length: count }, (_, i) => [0, 8, 16, 24].map(k => number(end - 32 * (count - i) + k))).filter(part => part[3] === 3);
  const noted = new Map<number, number[]>(), all: number[][] = [];
  for (const [at, size, from] of parts)
    for (let i = 0; at >= META && at < META + 2 ** 29 + 2 ** 24 && i < size; i += 16)
      if (image.readUInt32LE(from + i + 8) > 0) noted.set((at - META + i) / 16 - 3 * 2 ** 18, [image.readUInt32LE(from + i + 8), image.readUInt32LE(from + i + 12) & 0x7fffff]);
  for (const [at, size, from] of parts) {
    let last = [0, 0];
    for (let i = (SPAN - (at % SPAN)) % SPAN; at >= HEAP + 3 * 2 ** 28 && at < HEAP + 2 ** 40 && i < size; i += SPAN)
      all.push([from + i, Math.min(SPAN, size - i), ...(last = noted.get((at - HEAP + i) / SPAN) ?? last)]);
  }
  return all;
}

function column(words: Uint32Array, first: number, step: number): [Uint32Array, Uint32Array] {
  const plain = Uint32Array.from({ length: Math.floor(words.length / step) }, (_, row) => words[row * step + first]);
  let last = 1;
  return [plain, plain.map(it => (it === 0 ? 0 : it - last + (it >= last ? 1 : 0) + ((last = it), 0)))];
}

function bitsFor(numbers: Uint32Array): number {
  const seen = new Map<number, number>();
  let bits = 0;
  for (const it of numbers) seen.set(it, (seen.get(it) ?? 0) + 1);
  for (const [it, times] of seen) bits += 34 - Math.clz32(it ^ (it >> 31)) + times * Math.log2(numbers.length / times);
  return bits;
}

/** The same field of cells that follow each other hardly differs. */
function withDifferences(at: number, all: number[][]): Uint8Array {
  const piece = Uint8Array.from(image.subarray(at, at + PIECE)), notes: number[] = [], chosen = new Map<number, number[]>();
  let made = 0;
  for (const [from, size, units, kind] of all) {
    if (from < at || from + size > at + piece.length || units === 0) continue;
    const words = new Uint32Array(piece.buffer, from - at, size / 4);
    const price = (step: number): number => Array.from({ length: step }, (_, k) => bitsFor(column(words, k, step)[1])).reduce((x, y) => x + y);
    if (words.filter((it, k) => k % 2 === 1 && it > 0xffff).length > words.length / 4) continue;
    if (made++ % 8 === 0) chosen.clear();
    if (!chosen.has(kind)) {
      const step = units <= 64 ? units * 4 : [2, 4, 6, 8].map(it => [price(it), it]).sort((x, y) => x[0] - y[0])[0][1];
      const gains = (k: number): boolean => column(words, k, step).map(bitsFor).reduce((plain, apart) => plain - apart) > 0;
      chosen.set(kind, [step, ...Array.from({ length: step }, (_, k) => k).filter(gains)]);
    }
    const [step, ...columns] = chosen.get(kind)!;
    for (const k of columns) column(words, k, step)[1].forEach((it, row) => void (words[row * step + k] = it));
    notes.push(from - at, Math.floor(words.length / step), step, columns.length, ...columns);
  }
  return Buffer.concat([piece, new Uint8Array(Uint32Array.of(...notes, piece.length).buffer)]);
}

const starts = Array.from({ length: Math.ceil(image.length / PIECE) }, (_, i) => i * PIECE);
const lessons = host + ".ahead.warm", known = spans();
const parts = [...starts.map(at => withDifferences(at, known)), existsSync(lessons) ? readFileSync(lessons) : Buffer.alloc(0)];
const pieces = await Promise.all(parts.map(part => Bun.zstdCompress(part, { level: 19 })));
const sizes = Uint32Array.of(...pieces.map(piece => piece.length), pieces.length);
const all = Buffer.concat([withoutSymbols(readFileSync(host)), ...pieces, new Uint8Array(sizes.buffer)]);
all.writeUInt32LE(all.length - Number(all.readBigUInt64LE(40)), 12);
writeFileSync(host + ".new", all, { mode: 0o755 });
renameSync(host + ".new", host);
for (const path of [host + ".ahead", lessons]) rmSync(path, { force: true });
