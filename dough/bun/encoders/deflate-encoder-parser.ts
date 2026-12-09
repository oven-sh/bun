// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, i64, int, popcount64, subarray, swap, u64, wrapI64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, both, positionFrom } from "../rust/lists.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Buf, listed, zeros } from "../rust/buf.ts";
import { filledFew, pinned } from "../rust/vec.ts";
import { nextPowerOfTwo } from "../rust/integers.ts";
import { deflateRoom } from "../highway/deflate/parse.ts";
import { reserveExactlyU32, reserveExactlyU8 } from "../rust/spare.ts";
import {
  LADDER_LEN,
  LITERAL_COST,
  MAX_BATCH,
  MAX_OVERRUN,
  MAX_TABLES,
  MAX_TABLE_LEN,
  MAX_UNHASHED,
  PARSER_PRICES_MIN,
  SHORT_LEN,
  WINDOW_WINDOW_START,
} from "./constants.ts";
import { Costs, DeflateErrorErrorKind, DeflateFinderKind, DeflateTable, EffortKind } from "./records.ts";
import type { DeflateFinder, Effort } from "./records.ts";
import { Estimate, Extent, Grams, Parser, ParserMethodKind, ParserPrices } from "./records-2.ts";
import type { ParserMethod } from "./records-2.ts";
import { ThrownDeflateErrorError, WindowWindow } from "./records-3.ts";
import { COSTS_LONG, COSTS_SHORT } from "./tables-2.ts";
import { gramsChoose, gramsDefault, gramsLadder, gramsLens } from "./deflate-encoder-grams.ts";
import { deflateLog2, deflateTableDefault, linksClear, linksDefault, linksTryReserve } from "./highway-deflate.ts";

export function effortCmp(cpu: D, effort: Effort, other: Effort): int {
  "use inline";
  if (effort.kind === EffortKind.Thorough && other.kind === EffortKind.Thorough) {
    const self0 = effort.value;
    const arg10 = other.value;
    return self0 < arg10 ? -1 : bitOf(self0 > arg10);
  }
  return effort.kind < other.kind ? -1 : bitOf(effort.kind > other.kind);
}

export function parserPricesDefault(cpu: D): ParserPrices {
  return new ParserPrices(104, 156);
}

/** The fewer there were, the closer to the default. */
export function parserPricesAfter(cpu: D, latest: Estimate): ParserPrices {
  const mean = (cost: u32, count: u32, default_: u32): u32 =>
    0 + Math.trunc(((0 + Math.trunc(cost / 16) + (Math.imul(64, default_) >>> 0)) >>> 0) / ((count + 64) >>> 0));
  const default_ = parserPricesDefault(cpu);
  return new ParserPrices(
    Math.max(mean(latest.literalCost, latest.literals, default_.ofLiteral), PARSER_PRICES_MIN),
    mean(latest.matchCost, latest.matches, default_.ofMatch),
  );
}

export function parserPricesCosts(cpu: D, parserPrices: ParserPrices, minLen: u8): Pinned<Costs> {
  const unit = 0 + Math.trunc((LITERAL_COST << 16) / Math.max(parserPrices.ofLiteral, 1));
  const ofMatch = Math.imul(parserPrices.ofMatch, unit) >>> 0;
  let ofBits: u32 = 0 as u32;
  let ofMatch2: u32 = ofMatch as u32;
  const next = (price: Ref<u32>): u8 => {
    const old = price.value;
    price.value = (price.value + 16 * unit) >>> 0;
    return Math.min(old >>> 16, 255);
  };
  const lent = new Ref<u32>(ofBits);
  const result = next(lent);
  ofBits = lent.value;
  const lent2 = new Ref<u32>(ofBits);
  const result2 = next(lent2);
  ofBits = lent2.value;
  const lent3 = new Ref<u32>(ofBits);
  const result3 = next(lent3);
  ofBits = lent3.value;
  const lent4 = new Ref<u32>(ofBits);
  const result4 = next(lent4);
  ofBits = lent4.value;
  const lent5 = new Ref<u32>(ofBits);
  const result5 = next(lent5);
  ofBits = lent5.value;
  const lent6 = new Ref<u32>(ofBits);
  const result6 = next(lent6);
  ofBits = lent6.value;
  const lent7 = new Ref<u32>(ofBits);
  const result7 = next(lent7);
  ofBits = lent7.value;
  const lent8 = new Ref<u32>(ofBits);
  const result8 = next(lent8);
  ofBits = lent8.value;
  const ofBits2: Bytes = listed([result, result2, result3, result4, result5, result6, result7, result8]);
  const least = (((((minLen - 1) & 255) * LITERAL_COST) & 255) + 1) & 255;
  const all: Bytes = zeros(16);
  for (let i = 0; i < 16; i++) {
    const lent9 = new Ref<u32>(ofMatch2);
    const result9 = next(lent9);
    ofMatch2 = lent9.value;
    all[i] = Math.max(result9, least);
  }
  const all2: Bytes = zeros(16);
  for (let i2 = 0; i2 < 16; i2++) {
    all2[i2] = ofBits2[COSTS_SHORT()[i2] % 8];
  }
  const all3: Bytes = zeros(16);
  for (let i3 = 0; i3 < 16; i3++) {
    all3[i3] = ofBits2[COSTS_LONG()[i3] % 8];
  }
  return pinned(new Costs(all.slice(), all2.slice(), all3.slice()));
}

export function extentDefault(cpu: D): Extent {
  return new Extent(0, 0);
}

export function parserDefault(cpu: D): Pinned<Parser> {
  return pinned(
    new Parser(
      [
        deflateTableDefault(cpu),
        deflateTableDefault(cpu),
        deflateTableDefault(cpu),
        deflateTableDefault(cpu),
        deflateTableDefault(cpu),
        deflateTableDefault(cpu),
        deflateTableDefault(cpu),
      ],
      new Buf(),
      linksDefault(cpu).moved(),
      gramsDefault(cpu).moved(),
      0,
      0,
      parserPricesDefault(cpu),
      null,
      false,
      false,
      false,
      false,
      0,
      [0, 0],
      false,
      false,
      0,
      0,
      false,
      false,
      false,
      0,
      null,
      0,
      null,
      extentDefault(cpu),
    ),
  );
}

export function parserFinder(
  cpu: D,
  method: ParserMethod,
  tables: Lasting<Pinned<DeflateTable>[]>,
  isSampled: boolean,
): DeflateFinder | null {
  let x: DeflateFinder;
  if (method.kind === ParserMethodKind.Literals) {
    x = { kind: DeflateFinderKind.Nothing };
  } else if (method.kind === ParserMethodKind.Runs) {
    x = { kind: DeflateFinderKind.Runs };
  } else if (isSampled) {
    let found: Pinned<DeflateTable> | null = null;
    for (const item of tables) {
      if (item.gramLen <= 8) {
        found = item;
        break;
      }
    }
    const result: Pinned<DeflateTable> | null = found;
    if (result === null) return null;
    x = { kind: DeflateFinderKind.Samples, value: result };
  } else {
    x = { kind: DeflateFinderKind.Tables, value: tables };
  }
  return x;
}

/** Before `method` is used on `window`. */
export function parserTryReserve(cpu: D, parser: Pinned<Parser>, method: ParserMethod, window: Pinned<WindowWindow>): void {
  if (!(method.kind === ParserMethodKind.Matches)) return;
  const effort = method.effort;
  const len = parserTableLen(cpu, effort, window, window.bytes.room.length >>> 0);
  let tables: usize;
  switch (effort.kind) {
    case EffortKind.Lowest:
    case EffortKind.Lower:
    case EffortKind.LowerInText:
    case EffortKind.Low: {
      tables = 1;
      break;
    }
    case EffortKind.Medium:
    case EffortKind.High: {
      tables = 2;
      break;
    }
    case EffortKind.Highest: {
      tables = 3;
      break;
    }
    case EffortKind.Thorough: {
      reserveExactlyU8(parser.ladder, LADDER_LEN);
      if (true === null) {
        throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
      }
      tables = MAX_TABLES;
      break;
    }
  }
  if (effortCmp(cpu, effort, { kind: EffortKind.Lower }) > 0) {
    const x: true | null = linksTryReserve(cpu, parser.links, window.bytes.room.length);
    if (x === null) {
      throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
    }
  }
  const count = Math.min(7, tables);
  for (let i = 0; i < count; i++) {
    const table = parser.tables[7 - 1 - i];
    const more = Math.max(len - table.entries.length, 0);
    reserveExactlyU32(table.entries, deflateRoom(more));
    if (true === null) {
      throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
    }
  }
}

export function parserTableLen(cpu: D, effort: Effort, window: Pinned<WindowWindow>, end: u32): usize {
  const positions = Math.min((end - WINDOW_WINDOW_START) >>> 0, Math.imul(2, window.size) >>> 0);
  const len = nextPowerOfTwo(positions + Math.min(positions, 0x400));
  return Math.min(
    len,
    positions <= 16960 && effortCmp(cpu, effort, { kind: EffortKind.High }) < 0
      ? 0 + Math.trunc(MAX_TABLE_LEN / 4)
      : effort.kind === EffortKind.Lowest
        ? 0 + Math.trunc(MAX_TABLE_LEN / 2)
        : positions <= 16960
          ? 0 + Math.trunc(MAX_TABLE_LEN / 2)
          : MAX_TABLE_LEN,
  );
}

export function parserClearAllButEntries(cpu: D, parser: Pinned<Parser>): void {
  for (const item of parser.tables) {
    item.gramLen = 0;
  }
  linksClear(cpu, parser.links);
  parser.grams.become(gramsDefault(cpu));
  parser.nextLook = parser.looks = parser.bytesPerToken = parser.hastyBatches = 0;
  parser.sampledLiterals = parser.unlearned = parser.runDistance = 0;
  parser.prices = parserPricesDefault(cpu);
  parser.wereMatchesRare = parser.wereMatchesLong = parser.wereTokensRare = parser.wereTokensFew = false;
  parser.wereLiteralsCommon = parser.wereLiteralsDear = parser.isText = parser.wereMatchesShort = parser.wouldSamplesDo = false;
  parser.withoutLinks = [0, 0];
  parser.pricePerByte = null;
  parser.flushed = null;
  parser.collected = extentDefault(cpu);
}

/** Samples of text are better off with `more` bytes. */
export function parserLookAt(cpu: D, parser: Pinned<Parser>, window: Pinned<WindowWindow>, minLen: u8, more: u8): void {
  parser.grams.shortest = minLen;
  const start = Math.min(window.position, Math.max(window.end - SHORT_LEN, 0));
  const from = Math.max(start, WINDOW_WINDOW_START);
  const input: Bytes | null = from <= window.end && window.end <= window.bytes.length ? window.bytes.room.subarray(from, window.end) : null;
  const input2: Bytes = input ?? NOTHING;
  const x2 = input2.length >>> 0;
  parser.nextLook = x2 < 0x100 ? WINDOW_WINDOW_START + 0x100 : x2 >= 0x100 && x2 < 0x800 ? WINDOW_WINDOW_START + SHORT_LEN : 0xffffffff;
  const last: Bytes | null = input2.length >= 32 ? input2.subarray(input2.length - 32) : null;
  let holds: boolean;
  if (last !== null) {
    let sum: boolean = true;
    for (const item of last) {
      sum = both(sum, (item << 24) >> 24 > 0);
    }
    holds = sum;
  } else {
    holds = false;
  }
  parser.isText = holds;
  if (!(last !== null && input2.length >= 0x100)) return;
  let sum: u64 = 0n;
  for (const item of last) {
    sum = sum | wrapU64(1n << u64(item % 64));
  }
  if (minLen > 3 && input2.length < SHORT_LEN && popcount64(sum) > 8) return;
  const seen: Lasting<boolean[]> = filledFew<boolean>(256, false);
  let periodic: u32 = 0 as u32;
  const count = Math.max(input2.length + 1 - 20, 0);
  const step = int(u64(0 + Math.trunc(input2.length / 32)) | 1n);
  for (let i = 0; i < count; i += step) {
    const piece = input2.subarray(i, i + 20);
    const piece2 = piece;
    const count2 = Math.min(20, 8);
    for (let i2 = 0; i2 < count2; i2++) {
      const earlier = piece2[i2];
      const byte = piece2[12 + i2];
      const at = byte % 0x100;
      seen[at] = true as boolean;
      periodic = (periodic + bitOf(byte === earlier)) >>> 0;
    }
  }
  parser.wereMatchesLong = periodic > 170;
  parser.wereTokensRare = periodic > 250;
  if (parser.wereMatchesLong) {
    parser.prices = parserPricesDefault(cpu);
    parser.grams.shortest = (parser.grams.shortest + (0 + Math.trunc(more / 2))) & 255;
    return;
  }
  const count2 = (seen2: Lasting<boolean[]>): u32 => {
    let sum2: u8 = 0;
    for (const item of seen2) {
      sum2 = sum2 + bitOf(item);
    }
    return sum2;
  };
  const low = count2(subarray(seen, 0, 128));
  const high = count2(subarray(seen, 128, 256));
  const different = (low + high) >>> 0;
  gramsChoose(cpu, parser.grams, different, high >= 8, input2.length, minLen);
  parser.isText = Math.imul(6, high) >>> 0 < low && !seen[0];
  const less = bitOf(different >= 70 || input2.length <= 0x1000) + bitOf(!parser.isText);
  parser.grams.shortest = Math.max(parser.grams.shortest, (minLen + Math.max(more - less, 0)) & 255);
  parser.prices = parser.prices.withOfLiteral(Math.max(0 + Math.trunc(deflateLog2(cpu, different) / 16) + 12, PARSER_PRICES_MIN));
  if ((window.end - window.position) >>> 0 < 100 && different >= 4 && different < 20) {
    parser.grams.become(new Grams(minLen, true, false, 0, 0, 0, 0, 0));
    return;
  }
}

/** What has been learned holds, unless the input looks different. */
export function parserLookAgain(cpu: D, parser: Pinned<Parser>, window: Pinned<WindowWindow>, minLen: u8): void {
  const before = pinned(parser.grams.copy());
  const before2 = parser.prices;
  const before3 = parser.wereMatchesLong;
  parserLookAt(cpu, parser, window, minLen, 0);
  const old = parser.looks;
  parser.looks = parser.grams.shortest;
  if ((old === parser.looks && !parser.wereLiteralsDear) || (before.shortest === 4 && !parser.wereMatchesLong)) {
    parser.grams.become(before);
    parser.prices = before2;
  }
  parser.wereMatchesLong = before3;
}

/** Returns how many of the tables are not used, and a bit for each of the others that knows nothing yet. */
export function parserPrepareTables(cpu: D, parser: Pinned<Parser>, effort: Effort, window: Pinned<WindowWindow>): [usize, u8] {
  const len = (window.end - WINDOW_WINDOW_START) >>> 0;
  let gramLens: Bytes;
  if (effort.kind === EffortKind.Thorough) {
    const passes = effort.value;
    gramLens = gramsLadder(cpu, pinned(parser.grams.copy()), len, passes);
  } else if (len <= 0x800) {
    gramLens = gramsLens(cpu, pinned(parser.grams.copy()), { kind: EffortKind.Low });
  } else if (len <= 16960 && effort.kind === EffortKind.High) {
    gramLens = gramsLens(cpu, pinned(parser.grams.copy()), { kind: EffortKind.Medium });
  } else if (len <= 16960 && effort.kind === EffortKind.Highest) {
    gramLens = gramsLens(cpu, pinned(parser.grams.copy()), { kind: EffortKind.High });
  } else {
    gramLens = gramsLens(cpu, pinned(parser.grams.copy()), effort);
  }
  const len2 = parserTableLen(cpu, effort, window, window.end);
  const unused = MAX_TABLES - gramLens.length;
  const idle: Lasting<Pinned<DeflateTable>[]> = subarray(parser.tables, 0, unused);
  const used: Lasting<Pinned<DeflateTable>[]> = subarray(parser.tables, unused, 7);
  const isReady = (given: [Pinned<DeflateTable>, u8]): boolean => {
    const it = given[0];
    const gramLen = given[1];
    return it.gramLen === gramLen && it.len === len2 >>> 0;
  };
  let holds: boolean = !(idle.length > 0) || idle[idle.length - 1].gramLen === 0;
  if (holds) {
    const count = Math.min(used.length, gramLens.length);
    holds = allFrom(0, count, i => isReady([used[i], gramLens[i]]));
  }
  if (holds) return [unused, 0];
  const count = gramLens.length;
  for (let i = 0; i < count; i++) {
    const at = unused + i;
    const gramLen = gramLens[i];
    const known: usize | null = positionFrom(0, 7, i2 => parser.tables[i2].gramLen === gramLen);
    if (known !== null) swap(parser.tables, at, known);
  }
  let areNew: u8 = 0;
  const idle2: Lasting<Pinned<DeflateTable>[]> = subarray(parser.tables, 0, unused);
  const used2: Lasting<Pinned<DeflateTable>[]> = subarray(parser.tables, unused, 7);
  for (const item of idle2) {
    item.gramLen = 0;
  }
  const count2 = Math.min(used2.length, gramLens.length);
  for (let i = 0; i < count2; i++) {
    const table = used2[i];
    const gramLen = gramLens[i];
    if (table.entries.length === 0) table.entries.resize(len2, 0);
    while (table.entries.length < len2) {
      table.entries.addFromWithin(0, table.entries.length);
    }
    table.len = len2 >>> 0;
    const old = table.gramLen;
    table.gramLen = gramLen;
    areNew |= (bitOf(old !== gramLen) << i) & 255;
  }
  return [unused, areNew];
}

/** For a block that ends there. */
export function parserHasNoTimeForCodes(
  cpu: D,
  parser: Pinned<Parser>,
  method: ParserMethod,
  window: Pinned<WindowWindow>,
  end: u32,
): boolean {
  let x: boolean;
  done: {
    if (method.kind === ParserMethodKind.Matches && method.effort.kind === EffortKind.Lowest) {
      const minLen = method.minLen;
      if (((minLen + bitOf(end === window.end)) & 255) >= parser.grams.shortest) {
        x = true;
        break done;
      }
    }
    x = false;
  }
  return (
    x &&
    wrapI64(i64(end) - window.blockStart) <= i64(SHORT_LEN) &&
    (end <= WINDOW_WINDOW_START + 0x500 || window.blockStart !== i64(WINDOW_WINDOW_START))
  );
}

/** How much more input [`Self::parse`] wants. */
export function parserWanted(cpu: D, window: Pinned<WindowWindow>): usize {
  const unhashed = (window.position - window.hashed) >>> 0;
  const unhashed2 = unhashed > MAX_UNHASHED ? 0 : unhashed;
  const len = (MAX_BATCH + MAX_OVERRUN - unhashed2) >>> 0;
  return Math.max(len - ((window.end - window.position) >>> 0), 0);
}
