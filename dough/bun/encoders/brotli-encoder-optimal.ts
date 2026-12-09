// Made by tools/from-rust/bun.sh.
import { i64, int, subarray, u64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Vec, filledFew, pinned } from "../rust/vec.ts";
import { bitWidthU32, bitWidthUsize, usizeOfInt } from "../rust/integers.ts";
import { findMatchesIn, nextOfRung, setChunk, setRung } from "../highway/brotli/matches.ts";
import { countBytes } from "../highway/optimal/literals.ts";
import {
  CLUSTER_BIT,
  CODES,
  COPIES,
  DISTANCES,
  INSERTS,
  KINDS,
  MADE_UP,
  MATCH_CHUNK,
  MAX_IN_ADVANCE,
  MODEL_BIT,
  OTHER_DISTANCE,
  SAMPLE,
  STEP,
} from "./constants.ts";
import { BrotliRung, Chunk, ContextMode } from "./records.ts";
import { Finder, Guess, InputBlock } from "./records-2.ts";
import { GUESSED } from "./tables-2.ts";
import { costOf } from "./brotli-encoder-cluster.ts";
import { newContextLut } from "./brotli-context.ts";
import { brotliRungDefault } from "./highway-brotli.ts";
import { tryZeroed_U64 } from "./encoders-bun-core-vec.ts";

export function newFinder(cpu: D): Pinned<Finder> {
  return pinned(
    new Finder(
      [
        brotliRungDefault(cpu),
        brotliRungDefault(cpu),
        brotliRungDefault(cpu),
        brotliRungDefault(cpu),
        brotliRungDefault(cpu),
        brotliRungDefault(cpu),
        brotliRungDefault(cpu),
      ],
      0,
      [0, 0],
      0,
      0,
      0,
      new Vec<u64>(),
    ),
  );
}

export function finderReset(cpu: D, finder: Pinned<Finder>): void {
  finder.roomBits = 0;
  finder.noted = 0;
  if (finder.tables.length * 8 > 1073741824) {
    finder.tables.become(new Vec<u64>());
    return;
  }
}

/** For what follows `position`. */
export function finderMakeRoom(cpu: D, finder: Pinned<Finder>, block: Pinned<InputBlock>, position: usize, isText2: boolean): void {
  const isQuick = block.params.quality === 10;
  const windowBits = block.params.windowBits;
  let count: usize = (0 + Math.trunc(finder.noted / 4)) * 3 + (block.position + block.length) - position;
  if (!block.isLast && block.length === int(wrapU64(1n << u64(block.params.blockBits))))
    count = Math.max(count, Math.min(block.params.sizeHint, MAX_IN_ADVANCE));
  const bits = Math.min(bitWidthUsize(Math.max(count, 0x400) - 1), windowBits);
  const old = finder.roomBits;
  if (bits > old) {
    const bits2 = old === 0 ? bits : Math.min(Math.max(bits, (old + 2) >>> 0), windowBits);
    let x: Lasting<u32[]>;
    matched: {
      if (bits2 <= 12) {
        x = [3, 0, 0, 6, 0, 1, 16, 2, 2];
        break matched;
      }
      switch (bits2) {
        case 13:
        case 14:
        case 15: {
          if (isQuick) {
            x = [4, 0, 1, 7, 1, 2, 24, 3, 4];
            break matched;
          }
          break;
        }
      }
      if (bits2 >= 21 && isQuick) {
        x = [4, 0, 1, 6, 0, 2, 10, 1, 3, 18, 2, 3, 40, 3, 4, 112, 4, 5];
        break matched;
      }
      if (isQuick) {
        x = [4, 0, 1, 7, 0, 2, 14, 2, 3, 32, 3, 4, 96, 4, 5];
        break matched;
      }
      switch (bits2) {
        case 13:
        case 14:
        case 15: {
          x = [4, 0, 0, 7, 0, 2, 12, 1, 3, 24, 2, 4, 56, 4, 5];
          break matched;
        }
        case 16:
        case 17:
        case 18:
        case 19:
        case 20: {
          x = [4, 0, 1, 7, 0, 1, 11, 1, 3, 18, 2, 3, 32, 2, 4, 64, 3, 4, 128, 4, 5];
          break matched;
        }
      }
      x = [4, 0, 1, 6, 0, 2, 9, 0, 2, 14, 1, 3, 24, 2, 3, 48, 3, 4, 128, 4, 5];
    }
    const ladder: Lasting<u32[]> = x;
    let total: u32 = 1;
    const to = Math.trunc(ladder.length / 3);
    const count2 = Math.min(7, to);
    for (let i = 0; i < count2; i++) {
      const x2 = [ladder[i * 3], ladder[i * 3 + 1], ladder[i * 3 + 2]];
      const rung = finder.rungs[i];
      const length = x2[0];
      const level = x2[1];
      const smaller = x2[2];
      const sizeBits2 = Math.min((bits2 - smaller) >>> 0, length <= 4 ? 15 : 30);
      rung.become(new BrotliRung(length, level, total, sizeBits2, 0));
      total = (total + (1 << sizeBits2)) >>> 0;
    }
    if (total <= finder.tables.length) {
      const kept2: Lasting<u64[]> = subarray(finder.tables.room, 0, total);
      kept2.fill(0n);
    } else {
      finder.tables.become(new Vec<u64>());
      finder.tables.become(tryZeroed_U64(cpu, total));
    }
    const next = Math.trunc(ladder.length / 3);
    finder.roomBits = bits2 as u32;
    finder.noted = 0;
    finder.count = next;
    const isAll = block.isLast && block.position === 0;
    finder.positionBits = isAll ? bits2 : windowBits;
    finder.lengthsForText = [ladder[0], ladder[3]];
    for (const item of finder.rungs) {
      item.next = Math.max(block.position - int(wrapU64(1n << u64(bits2))), 0) >>> 0;
    }
  }
  if (finder.roomBits > 12) {
    const lengths: [u32, u32] = isText2 ? finder.lengthsForText : [3, 5];
    const lhs = lengths[0];
    const lhs2 = lengths[1];
    finder.rungs[0].length = lhs;
    finder.rungs[1].length = lhs2;
  }
}

export function guessMargins(guess: Pinned<Guess>): Lasting<f32[]> {
  const margins: Lasting<f32[]> = filledFew<f32>(256, Math.fround(OTHER_DISTANCE));
  let i: usize = 0 as usize;
  const next: f32 = Math.fround(0);
  const next2: f32 = Math.fround(1000);
  margins[KINDS] = Math.fround(0);
  margins[KINDS + 1] = next;
  margins[MADE_UP] = next2;
  while (i < 2 * CODES) {
    const kind = 0 + Math.trunc(i / CODES);
    const code = i % CODES;
    const at = KINDS + kind;
    margins[at] = Math.fround(+margins[at] + +Math.fround(guess.inserts[kind * 24 + code]));
    margins[INSERTS + i] = Math.fround(guess.inserts[kind * 24 + code]);
    margins[COPIES + i] = Math.fround(guess.copies[kind * 24 + code]);
    margins[DISTANCES + (i % 16)] = Math.fround(guess.shortCodes[i % 16]);
    i++;
  }
  i = 0 as usize;
  while (i < 0x100) {
    const at = i;
    margins[at] = Math.fround(+margins[at] * +Math.fround(+GUESSED / +Math.fround(1000)));
    i++;
  }
  return margins;
}

export function finderRun(
  cpu: D,
  finder: Pinned<Finder>,
  block: Pinned<InputBlock>,
  from: usize,
  to: usize,
  floor: usize | null,
  starts: Lasting<i64[]>,
): void {
  finder.noted += Math.max(to - Math.max(from, finder.rungs[0].next), 0);
  const maxDistance = floor !== null ? Math.min(to, block.maxBackwardDistance) >>> 0 : 0;
  const chunk = pinned(
    new Chunk(
      (USIZE_MAX & block.window.mask) >>> 0,
      from >>> 0,
      to >>> 0,
      (floor ?? from) >>> 0,
      (block.position + block.length) >>> 0,
      block.position >>> 0,
      maxDistance,
      finder.positionBits,
      [
        1 << (0 + Math.trunc((Math.imul(bitWidthU32(maxDistance), 50) >>> 0) / 100)),
        1 << (0 + Math.trunc((Math.imul(bitWidthU32(maxDistance), 70) >>> 0) / 100)),
        1 << (0 + Math.trunc((Math.imul(bitWidthU32(maxDistance), 85) >>> 0) / 100)),
      ],
    ),
  );
  const to2 = finder.count;
  for (let n = 0; n < to2; n++) {
    const it = finder.rungs[n];
    setRung(n, it.length, it.level, it.start, it.sizeBits, it.next);
  }
  setChunk(
    chunk.ringMask,
    chunk.from,
    chunk.to,
    chunk.floor,
    chunk.end,
    chunk.origin,
    chunk.maxDistance,
    chunk.positionBits,
    chunk.classes,
  );
  findMatchesIn(cpu, block.window.bytes, to2, finder.tables.all(), starts);
  for (let n = 0; n < to2; n++) {
    const it = finder.rungs[n];
    it.next = nextOfRung(n);
  }
}

export function optimalParts(cpu: D, mode: ContextMode): Lasting<u32[]> {
  const lut = newContextLut(mode);
  const all: Lasting<u32[]> = filledFew<u32>(256, 0);
  const last = kept(lut.last);
  const secondLast = kept(lut.secondLast);
  let i: usize = 0 as usize;
  while (i < 0x100) {
    all[i] = (0 | (last[i] << 8) | (0 << 16) | (secondLast[i] << 24)) >>> 0;
    i++;
  }
  return all;
}

/** Takes note of what is before `position`, or of samples if a copy from `distance` ends there. */
export function finderCatchUp(
  cpu: D,
  finder: Pinned<Finder>,
  block: Pinned<InputBlock>,
  position: usize,
  distance: i32 | null,
  starts: Lasting<i64[]>,
): void {
  "use noinline";
  const next = finder.rungs[finder.count - 1].next;
  const x: [usize, usize] = distance !== null ? [0x400, distance >>> 0] : [position, 0];
  const kept2 = x[0];
  const period = x[1];
  const from = Math.max(next, Math.max(position - (kept2 + period), 0));
  for (let from2 = from; from2 < position; from2 += MATCH_CHUNK) {
    const left = position - from2;
    const length = left > kept2 ? SAMPLE : MATCH_CHUNK;
    finderRun(cpu, finder, block, from2, from2 + Math.min(left, length), null, starts);
  }
}

/** For matches that start at `floor` or later. Returns how far. */
export function finderSearch(
  cpu: D,
  finder: Pinned<Finder>,
  block: Pinned<InputBlock>,
  from: usize,
  floor: usize,
  starts: Lasting<i64[]>,
): usize {
  "use noinline";
  const to = Math.min(block.position + block.length, from + MATCH_CHUNK);
  finderRun(cpu, finder, block, from, to, floor, starts);
  return to;
}

/** Whether `data` is better off without the copies that bring it down to `cost`. */
export function prefersLiterals(cpu: D, data: Bytes, cost: i32): boolean {
  return (
    (cost & STEP) !== 0 &&
    usizeOfInt(0 + Math.trunc(cost / MODEL_BIT)) > data.length &&
    ((0 + Math.trunc(costOf(cpu, countBytes(cpu, data), 50) / CLUSTER_BIT) + 8) | 0) <
      0 + Math.trunc((Math.imul(0 + Math.trunc(cost / MODEL_BIT), 23) | 0) / 25)
  );
}
