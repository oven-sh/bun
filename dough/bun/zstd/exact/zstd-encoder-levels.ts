// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { log64, maxU64, nextPowerOfTwoU64 } from "../../rust/integers.ts";
import { NEVER } from "./constants.ts";
import { Effort } from "./records.ts";
import { Stages } from "./records-2.ts";
import { HASTY_STAGES_TABLE, HASTY_STAGES_TABLE_2, HASTY_STAGES_TABLE_3, HASTY_STAGES_TABLE_4, HASTY_STAGES_TABLE_5 } from "./tables.ts";

export function THRIFTY(cpu: D): Pinned<Effort> {
  return pinned(new Effort(false, false, false, 4, 2, 0, 128, NEVER, 72, 40, 100));
}

export function THOROUGH(cpu: D): Pinned<Effort> {
  return pinned(new Effort(false, false, true, 4, 0, 0, 128, 0, 0, 10, 100));
}

export function hastyStages(cpu: D, level: i32, log: u32): Pinned<Stages> {
  let shortLen: Bytes;
  let narrowFrom: [u16, u16];
  let allFrom2: [u16, u16];
  let wideBelow: u8;
  let shortLog: u32;
  if (level === 1 && log <= 13) {
    shortLen = HASTY_STAGES_TABLE();
    narrowFrom = [40, 40];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 20;
    shortLog = (log - 1) >>> 0;
  } else if (level === 1 && log === 14) {
    shortLen = HASTY_STAGES_TABLE_2();
    narrowFrom = [40, 40];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 20;
    shortLog = 12;
  } else if (level === 1 && (log === 15 || log === 16)) {
    shortLen = HASTY_STAGES_TABLE_3();
    narrowFrom = [50, 50];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 20;
    shortLog = (log - 1) >>> 0;
  } else if (level === 1 && (log === 17 || log === 18)) {
    shortLen = HASTY_STAGES_TABLE_3();
    narrowFrom = [50, 64];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 20;
    shortLog = 15;
  } else if (level === 1) {
    shortLen = HASTY_STAGES_TABLE_4();
    narrowFrom = [60, 96];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 26;
    shortLog = 15;
  } else if (log <= 13) {
    shortLen = HASTY_STAGES_TABLE();
    narrowFrom = [40, 40];
    allFrom2 = [140, 140];
    wideBelow = 20;
    shortLog = (log - 1) >>> 0;
  } else if (log === 14) {
    shortLen = HASTY_STAGES_TABLE_2();
    narrowFrom = [40, 40];
    allFrom2 = [150, NEVER];
    wideBelow = 20;
    shortLog = 13;
  } else if (log >= 15 && log <= 17) {
    shortLen = HASTY_STAGES_TABLE_5();
    narrowFrom = [30, 40];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 18;
    shortLog = 15;
  } else if (log === 18) {
    shortLen = HASTY_STAGES_TABLE_5();
    narrowFrom = [30, 30];
    allFrom2 = [NEVER, NEVER];
    wideBelow = 0;
    shortLog = 16;
  } else {
    shortLen = HASTY_STAGES_TABLE_3();
    narrowFrom = [30, 48];
    allFrom2 = [160, NEVER];
    wideBelow = 24;
    shortLog = 16;
  }
  const repeatsFrom: [u16, u16] = log <= 13 ? [80, 80] : log === 14 || log === 15 ? [40, 64] : [40, 40];
  const effort = (given: [u16, u16, u16], shortLen2: u8, wideBelow2: u8): Pinned<Effort> => {
    const narrowFrom2 = given[0];
    const allFrom3 = given[1];
    const repeatsFrom2 = given[2];
    return pinned(new Effort(true, true, false, shortLen2, 2, wideBelow2, narrowFrom2, allFrom3, 72, repeatsFrom2, 100));
  };
  const all: Lasting<u16[]> = [narrowFrom[0], narrowFrom[1]];
  const all2: Lasting<u16[]> = [allFrom2[0], allFrom2[1]];
  const all3: Lasting<u16[]> = [repeatsFrom[0], repeatsFrom[1]];
  const shares: Lasting<u16[]> = [all[0], all[1], all2[0], all2[1], all3[0], all3[1]];
  const shortLen2 = shortLen[0];
  const textLen = shortLen[1];
  const all4: Lasting<u16[]> = shares.slice();
  const x = effort([all4[0 * 2], all4[1 * 2], all4[2 * 2]], shortLen2, 0);
  const all5: Lasting<u16[]> = shares.slice();
  const efforts = effort([all5[0 * 2 + 1], all5[1 * 2 + 1], all5[2 * 2 + 1]], textLen, wideBelow);
  return pinned(new Stages([x, efforts], [Math.min(12, (log - 5) >>> 0), shortLog]));
}

/** For matches within `len` bytes. */
export function stagesFor(cpu: D, level: i32, len: u64): Pinned<Stages> {
  const log = log64(nextPowerOfTwoU64(maxU64(len, 0x100n)));
  let effort: Pinned<Effort>;
  let logs: [u32, u32];
  if (level <= 2) return hastyStages(cpu, level, log);
  if (level === 3 && log <= 13) {
    effort = pinned(new Effort(true, false, false, 4, 2, 0, 128, 120, 72, 40, 100));
    logs = [(log - 3) >>> 0, log];
  } else if (log <= 11) {
    const base = THOROUGH(cpu);
    effort = pinned(
      new Effort(
        true,
        base.isHasty,
        base.isNarrow,
        base.shortLen,
        base.cut,
        base.wideBelow,
        base.narrowFrom,
        base.allFrom,
        base.secondFrom,
        base.repeatsFrom,
        base.recordsFrom,
      ),
    );
    logs = [(log - 3) >>> 0, log];
  } else if (level === 3 && log === 14) {
    effort = pinned(new Effort(false, false, false, 4, 2, 0, NEVER, 220, 100, 40, 100));
    logs = [11, 13];
  } else if (level === 3 && log >= 15 && log <= 17) {
    effort = THRIFTY(cpu);
    logs = [(log - 2) >>> 0, (log - 2) >>> 0];
  } else if (level === 3 && log === 18) {
    effort = pinned(new Effort(false, false, false, 4, 2, 0, 128, 200, 72, 40, 100));
    logs = [16, 16];
  } else if (level === 3) {
    effort = pinned(new Effort(false, false, false, 4, 0, 0, 128, NEVER, 72, 40, 100));
    logs = [16, 16];
  } else if (level === 4 && log >= 15 && log <= 17) {
    effort = pinned(new Effort(false, false, false, 4, 2, 0, 128, 150, 56, 40, 100));
    logs = [(log - 2) >>> 0, (log - 1) >>> 0];
  } else if (level === 4 && log >= 19) {
    effort = pinned(new Effort(false, false, false, 4, 0, 0, 128, 100, 48, 40, 100));
    logs = [17, 17];
  } else if (level === 5 && log >= 15 && log <= 17) {
    const base = THOROUGH(cpu);
    effort = pinned(
      new Effort(
        base.isSingle,
        base.isHasty,
        base.isNarrow,
        base.shortLen,
        base.cut,
        base.wideBelow,
        base.narrowFrom,
        60,
        32,
        30,
        base.recordsFrom,
      ),
    );
    logs = [(log - 1) >>> 0, log];
  } else if (log >= 19) {
    const base = THOROUGH(cpu);
    effort = pinned(
      new Effort(
        base.isSingle,
        base.isHasty,
        base.isNarrow,
        base.shortLen,
        base.cut,
        base.wideBelow,
        base.narrowFrom,
        60,
        32,
        30,
        base.recordsFrom,
      ),
    );
    logs = [18, 18];
  } else if (log <= 14) {
    effort = THOROUGH(cpu);
    logs = [log, log];
  } else {
    effort = THOROUGH(cpu);
    logs = [(log - 1) >>> 0, log];
  }
  const text = pinned(
    new Effort(
      effort.isSingle,
      effort.isHasty,
      effort.isNarrow,
      effort.shortLen,
      effort.cut,
      effort.wideBelow,
      NEVER,
      effort.allFrom,
      effort.secondFrom,
      Math.min(80, (2 * effort.repeatsFrom) & 0xffff),
      NEVER,
    ),
  );
  if (level === 3 && log >= 14) text.allFrom = NEVER;
  if (log >= 15) text.secondFrom = Math.min(effort.secondFrom, 88);
  if (log >= (effort.isNarrow ? 19 : 15)) {
    text.shortLen = Math.max(effort.shortLen, 5);
    text.cut = 2;
  }
  return pinned(new Stages([pinned(effort.copy()), pinned(text.copy())], logs));
}
