// Made by tools/from-rust/bun.sh.
import { bitOf } from "dough";
import { Ref } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import { saturatingAddU32 } from "../rust/integers.ts";
import { MAX_BATCH, SHORT_LEN } from "./constants.ts";
import { EffortKind } from "./records.ts";
import type { Effort } from "./records.ts";
import { Estimate, Grams } from "./records-2.ts";
import {
  LADDER_TABLE,
  LADDER_TABLE_2,
  LADDER_TABLE_3,
  LADDER_TABLE_4,
  LADDER_TABLE_5,
  LADDER_TABLE_6,
  LADDER_TABLE_7,
  LADDER_TABLE_8,
  LADDER_TABLE_9,
  LENS_TABLE,
  LENS_TABLE_10,
  LENS_TABLE_2,
  LENS_TABLE_3,
  LENS_TABLE_4,
  LENS_TABLE_5,
  LENS_TABLE_6,
  LENS_TABLE_7,
  LENS_TABLE_8,
  LENS_TABLE_9,
} from "./tables.ts";
import { effortCmp } from "./deflate-encoder-parser.ts";

export function gramsDefault(cpu: D): Pinned<Grams> {
  return pinned(new Grams(0, false, false, 0, 0, 0, 0, 0));
}

/** The longest first. */
export function gramsLens(cpu: D, grams: Pinned<Grams>, effort: Effort): Bytes {
  const all =
    (grams.shortest as u8) === 3 && effort.kind === EffortKind.Highest
      ? LENS_TABLE()
      : (grams.shortest as u8) === 3
        ? LENS_TABLE_2()
        : (grams.shortest as u8) === 4 && effort.kind === EffortKind.Highest
          ? LENS_TABLE_3()
          : (grams.shortest as u8) === 4
            ? LENS_TABLE_4()
            : (grams.shortest as u8) === 5 && effort.kind === EffortKind.Highest
              ? LENS_TABLE_5()
              : (grams.shortest as u8) === 5
                ? LENS_TABLE_6()
                : (grams.shortest as u8) === 6 && effort.kind === EffortKind.Highest
                  ? LENS_TABLE_7()
                  : (grams.shortest as u8) === 6
                    ? LENS_TABLE_8()
                    : effort.kind === EffortKind.Highest
                      ? LENS_TABLE_9()
                      : LENS_TABLE_10();
  if (effortCmp(cpu, effort, { kind: EffortKind.Medium }) > 0) return all;
  if (all.length >= 1) {
    const last: Bytes = all.subarray(all.length - 1);
    if (effortCmp(cpu, effort, { kind: EffortKind.Medium }) < 0 || !grams.needsLonger) return last;
  }
  return all;
}

/** The same for [`Effort::Thorough`], after `len` bytes of input. */
export function gramsLadder(cpu: D, grams: Pinned<Grams>, len: u32, passes: u8): Bytes {
  if (grams.shortest === 8) return LADDER_TABLE();
  if (len <= 0x800 && passes === 1) return LADDER_TABLE_2();
  if ((len <= 0x800 && passes === 2) || (len <= 16960 && passes === 1)) return LADDER_TABLE_3();
  if (len <= 0x800) return LADDER_TABLE_4();
  if (len <= 16960 && passes === 2) return LADDER_TABLE_5();
  if (len <= 16960) return LADDER_TABLE_6();
  if (passes === 1) return LADDER_TABLE_7();
  if (passes === 2) return LADDER_TABLE_8();
  return LADDER_TABLE_9();
}

/** The fewer different bytes there are, the more strings are alike by chance. */
export function gramsChoose(cpu: D, grams: Pinned<Grams>, different: u32, isBinary: boolean, len: usize, minLen: u8): void {
  const isShort = len < SHORT_LEN;
  let x: u8;
  matched: {
    if (different < 6) {
      x = 8;
      break matched;
    }
    switch (different) {
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19: {
        x = 6;
        break matched;
      }
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case 29:
      case 30:
      case 31: {
        x = 5 - bitOf(isShort);
        break matched;
      }
    }
    if (!isBinary) {
      x = 4;
      break matched;
    }
    x = 3;
  }
  grams.shortest = Math.max(minLen, x);
  grams.needsLonger = different < 4;
}

/** After a whole batch. */
export function gramsAdapt(cpu: D, grams: Pinned<Grams>, latest: Estimate, candidates: u32, effort: Effort, minLen: u8): void {
  const add = (sum: Ref<u32>, latest2: u32): void => {
    sum.value = (0 + Math.trunc((Math.imul(sum.value, 3) >>> 0) / 4) + latest2) >>> 0;
  };
  const lent = new Ref<u32>(grams.candidates);
  add(lent, candidates);
  grams.candidates = lent.value;
  const lent2 = new Ref<u32>(grams.matches);
  add(lent2, latest.matches);
  grams.matches = lent2.value;
  const lent3 = new Ref<u32>(grams.shortMatches);
  add(lent3, latest.shortestMatches);
  grams.shortMatches = lent3.value;
  grams.batches = saturatingAddU32(grams.batches, 1);
  if ((grams.batches <= grams.patience && grams.shortest !== 3) || (candidates + latest.literals) >>> 0 < 128) return;
  const tenths = 0 + Math.trunc((Math.imul(10, grams.candidates) >>> 0) / ((grams.matches + 16) >>> 0));
  const areDense = candidates > 0 + Math.trunc(MAX_BATCH / 5);
  const isBinary = Math.imul(16, latest.highBytes) >>> 0 > latest.literals && latest.literalCost > Math.imul(0x600, latest.literals) >>> 0;
  const before: Bytes = gramsLens(cpu, pinned(grams.copy()), effort);
  const was = grams.shortest as u8;
  let shortest: u8;
  let needsLonger: boolean;
  const x = before.length;
  if (was === 3 && (Math.imul(10, grams.shortMatches) >>> 0 < grams.matches || tenths > 50)) {
    shortest = 4;
    needsLonger = false;
  } else if ((was === 4 || was === 5) && tenths < 25 && minLen === 3 && isBinary && candidates > 128) {
    shortest = 3;
    needsLonger = false;
  } else if (was === 3 && x === 1 && tenths >= 20) {
    shortest = 3;
    needsLonger = true;
  } else if (was === 4 && x === 1 && tenths >= 23 && areDense) {
    shortest = 5;
    needsLonger = false;
  } else if ((was === 4 && tenths >= 36) || (was === 6 && tenths < 24) || (was === 5 && x === 2 && tenths >= 19 && tenths < 24)) {
    shortest = 5;
    needsLonger = false;
  } else if (was === 5 && tenths < 19) {
    shortest = 4;
    needsLonger = false;
  } else if (was === 5 && x === 1 && tenths >= 28 && tenths < 33 && areDense) {
    shortest = 5;
    needsLonger = true;
  } else if ((was === 5 && x === 1 && tenths >= 33) || (was === 5 && tenths >= 40) || (was === 8 && tenths < 22)) {
    shortest = 6;
    needsLonger = false;
  } else if (was === 6 && tenths >= 33) {
    shortest = 8;
    needsLonger = false;
  } else {
    return;
  }
  grams.shortest = Math.max(shortest, minLen);
  grams.needsLonger = needsLonger;
  if (!isSame(gramsLens(cpu, pinned(grams.copy()), effort), before)) {
    const isLonger = grams.shortest >= was;
    const old = grams.gotLonger;
    grams.gotLonger = isLonger;
    if (old !== isLonger) grams.patience = Math.min((((2 * grams.patience) & 255) + 1) & 255, 63);
    grams.batches = 0;
    grams.candidates = 0;
    grams.matches = 0;
    grams.shortMatches = 0;
    return;
  }
}
