// Made by tools/from-rust/bun.sh.
import { bitOf, subarray } from "dough";
import { allFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { zeros } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { saturatingAddU32 } from "../rust/integers.ts";
import { ToPlace } from "../rust/pointers.ts";
import { MAX_BATCH, MAX_MATCH_LEN, MAX_OVERRUN, MAX_TABLES, MIN_MATCH_LEN, SHORT_LEN, WINDOW_WINDOW_START } from "./constants.ts";
import { BlockBlock, Costs, DeflateBatch, DeflateFinderKind, DeflateTable, EffortKind } from "./records.ts";
import type { DeflateFinder, Effort } from "./records.ts";
import { Estimate, Extent, Grams, Links, Parsed, Parser, ParserMethodKind, ParserPrices } from "./records-2.ts";
import type { ParserMethod } from "./records-2.ts";
import { Scratch, WindowWindow } from "./records-3.ts";
import { PARSER_PRICES_FIXED } from "./tables-2.ts";
import { equalsParserPrices } from "./members.ts";
import { encodersHighwayDeflateDeflateParse, endOfRun } from "./encoders-bun-highway-deflate.ts";
import { gramsAdapt } from "./deflate-encoder-grams.ts";
import {
  blockBlockAddLongestMatches,
  blockBlockAddUp,
  blockBlockRoom,
  blockBlockTakeInAll,
  blockBlockTakeInOrEnd,
  newEstimate,
} from "./deflate-encoder-block.ts";
import {
  effortCmp,
  extentDefault,
  parserFinder,
  parserHasNoTimeForCodes,
  parserLookAgain,
  parserLookAt,
  parserPrepareTables,
  parserPricesAfter,
  parserPricesCosts,
  parserPricesDefault,
} from "./deflate-encoder-parser.ts";
import { chunkAtMut_U824 } from "./deflate.ts";

/** Moves the position on. `block` is not full. `None` is for what the code rules out. */
export function parserParse(
  cpu: D,
  parser: Pinned<Parser>,
  method: ParserMethod,
  window: Pinned<WindowWindow>,
  endsInput: boolean,
  hasFixedCodes: boolean,
  scratch: Pinned<Scratch>,
  block: Pinned<BlockBlock>,
): true | null {
  switch (method.kind) {
    case ParserMethodKind.Literals: {
      parser.runDistance = 0;
      break;
    }
    case ParserMethodKind.Runs: {
      parser.runDistance = Math.min(parser.runDistance, 1);
      break;
    }
    case ParserMethodKind.Matches: {
      break;
    }
  }
  let holds: boolean = parser.runDistance !== 0;
  if (holds) {
    const x: boolean | null = parserContinueRun(cpu, parser, window, endsInput, block);
    if (x === null) return null;
    holds = x;
  }
  if (holds) return true;
  parserLearnFromShortBatches(cpu, parser, method, block);
  const all = scratch.parsing.room.subarray(scratch.parsing.length);
  if (!(all.length >= 167936)) return null;
  let unused: usize = MAX_TABLES as usize;
  let shortest: u8 = MIN_MATCH_LEN as u8;
  let isSampled: boolean = false as boolean;
  let least: u8 = shortest;
  let areNew: u8 = 0 as u8;
  let isHasty: boolean = false as boolean;
  let isGreedy: boolean = false as boolean;
  let isProbe: boolean = false as boolean;
  let isDense: boolean = false as boolean;
  const isFirst = window.position === WINDOW_WINDOW_START;
  const x = method as ParserMethod;
  let isLowest: boolean;
  done: {
    if (x.kind === ParserMethodKind.Matches) {
      const effort = x.effort;
      if (effort.kind === EffortKind.Lowest) {
        isLowest = true;
        break done;
      }
    }
    isLowest = false;
  }
  const x2 = method as ParserMethod;
  if (x2.kind === ParserMethodKind.Matches) {
    const effort = x2.effort;
    const minLen = x2.minLen;
    const isLong = (window.end - window.position) >>> 0 > SHORT_LEN;
    const areRare =
      isLong &&
      (parser.wereMatchesRare || (isLowest && parser.sampledLiterals > 240)) &&
      (effortCmp(cpu, effort, { kind: EffortKind.Highest }) <= 0 || parser.prices.ofLiteral >= 60);
    isHasty =
      isLong &&
      effortCmp(cpu, effort, { kind: EffortKind.Low }) < 0 &&
      !hasFixedCodes &&
      (isLowest ||
        isFirst ||
        (parser.isText && !parser.wereMatchesShort && (effortCmp(cpu, effort, { kind: EffortKind.Lower }) > 0 || !parser.wereMatchesLong)));
    if (areRare || isHasty || effortCmp(cpu, effort, { kind: EffortKind.Highest }) > 0) {
      parser.hastyBatches = (parser.hastyBatches + 1) & 255;
      const isTime = parser.hastyBatches % (areRare ? 4 : 16) === 3;
      isProbe = isTime && (areRare || isLowest);
      if (isTime) parser.nextLook = 0 as u32;
    }
    const old = parser.wereLiteralsCommon;
    parser.wereLiteralsCommon = false as boolean;
    if (old && parser.grams.shortest > minLen && !(isLowest && parser.wouldSamplesDo)) parserLookAgain(cpu, parser, window, minLen);
    if (hasFixedCodes) {
      parser.grams.become(new Grams(minLen, true, false, 0, 0, 0, 0, 0));
    } else if (parser.grams.shortest < minLen || window.end >= parser.nextLook) {
      const more = bitOf(isHasty && (isLowest || !isProbe)) << bitOf(isLowest);
      parserLookAt(cpu, parser, window, minLen, more);
      parser.looks = parser.grams.shortest;
    }
    const x3: [usize, u8] = parserPrepareTables(cpu, parser, effort, window);
    const lhs = parser.grams.shortest;
    const lhs2 = x3[0];
    const lhs3 = x3[1];
    unused = lhs2;
    areNew = lhs3;
    shortest = lhs as u8;
    least = minLen > 4 ? minLen : least;
    const areSamplesQuicker = isLowest && parser.isText && parser.bytesPerToken >= 1 && parser.bytesPerToken <= 20;
    isGreedy =
      (isLowest && (window.end - window.position) >>> 0 < 128) ||
      (effortCmp(cpu, effort, { kind: EffortKind.Lower }) <= 0 && parser.wereMatchesLong && !areSamplesQuicker) ||
      (effortCmp(cpu, effort, { kind: EffortKind.Low }) <= 0 && parser.bytesPerToken > 64 && minLen > 3);
    isHasty = areRare || (isHasty && (isLowest || (parser.isText && !(isFirst && parser.wereMatchesLong) && shortest < 8)));
    isSampled = isHasty && !isProbe;
    isDense = !isLowest && !areRare;
    if (isLowest && (parser.isText || isGreedy)) {
      isSampled = true as boolean;
      isProbe = false as boolean;
    } else if (isLowest && isFirst && endsInput) {
      isSampled = isSampled || shortest === 8;
      isDense = true as boolean;
    } else if (isLowest) {
      isSampled = parser.wouldSamplesDo && !isProbe;
      isProbe = isFirst || (isProbe && parser.wouldSamplesDo);
    }
  }
  const hasNoTime = parserHasNoTimeForCodes(cpu, parser, method, window, window.end);
  const prices =
    hasFixedCodes || hasNoTime || (block.wasFixed && (window.end - window.position) >>> 0 < SHORT_LEN)
      ? PARSER_PRICES_FIXED
      : parser.prices;
  const known = parser.costs;
  let costs: Pinned<Costs>;
  if (known !== null && equalsParserPrices(cpu, known[0], prices) && known[1] === least) {
    costs = known[2];
  } else {
    parser.costs = [prices, least, parserPricesCosts(cpu, prices, least)];
    costs = parser.costs![2];
  }
  const costs2: Pinned<Costs> = costs;
  if (!(unused <= 7)) return null;
  const tables: Lasting<Pinned<DeflateTable>[]> = subarray(parser.tables, unused, 7);
  if (endsInput) {
    const next: Bytes = zeros(24);
    const x3: Bytes | null = chunkAtMut_U824(cpu, window.bytes.bytes(), window.end);
    if (x3 === null) return null;
    x3.set(next);
  }
  const hashable = endsInput ? (((window.end + 1) >>> 0) - shortest) >>> 0 : (window.end - MAX_OVERRUN) >>> 0;
  const x5 = parser.wereMatchesLong;
  const x6 = parser.wereTokensFew;
  const x4 = method as ParserMethod;
  let x3: boolean;
  done2: {
    if (x4.kind === ParserMethodKind.Matches) {
      const effort = x4.effort;
      if (effortCmp(cpu, effort, { kind: EffortKind.Low }) <= 0) {
        x3 = true;
        break done2;
      }
    }
    x3 = false;
  }
  const batch = pinned(
    new DeflateBatch(
      window.bytes.room,
      [0, 0],
      [0, 0],
      0,
      endsInput,
      x5,
      x6,
      x3,
      isDense,
      (window.size - window.margin) >>> 0,
      window.stamp,
    ),
  );
  const hash = (from: u32, to: u32, tables2: Lasting<Pinned<DeflateTable>[]>, isSampled2: boolean): u32 | null => {
    batch.end = Math.max(from, Math.max(window.position - window.size, 0));
    while (batch.end < to) {
      batch.hashed = [batch.end, Math.min(to, (batch.end + MAX_BATCH) >>> 0)];
      batch.end = batch.hashed[1];
      batch.parsed = [batch.end, batch.end];
      const x7: DeflateFinder | null = parserFinder(cpu, method, tables2, isSampled2);
      if (x7 === null) return null;
      const x8: Parsed | null = encodersHighwayDeflateDeflateParse(cpu, batch, x7, null, costs2, true, block.tokens);
      if (x8 === null) return null;
    }
    return batch.end;
  };
  const count = Math.trunc((tables.length + 1 - 1) / 1);
  for (let i = 0; i < count; i++) {
    const from = i * 1;
    const to = Math.min(i * 1 + 1, tables.length);
    if (!(((areNew >> i) & 1) !== 0)) continue;
    const table: Lasting<Pinned<DeflateTable>[]> = subarray(tables, from, to);
    let holds2: boolean = isHasty;
    if (holds2) {
      if (!(table.length > 0)) return null;
      holds2 = table[0].gramLen <= 8;
    }
    const isSampled2 = holds2;
    const x7: u32 | null = hash(WINDOW_WINDOW_START, window.hashed, table, isSampled2);
    if (x7 === null) return null;
  }
  const x7 = (window.position - window.hashed) >>> 0;
  let start: u32;
  if (tables.length === 0) {
    start = window.position;
  } else if (x7 <= 0x200) {
    start = window.hashed;
  } else {
    const x8: u32 | null = hash(window.hashed, Math.min(window.position, hashable), tables, isSampled);
    if (x8 === null) return null;
    start = x8;
  }
  const len = isProbe ? SHORT_LEN >> bitOf(isLowest) : MAX_BATCH;
  batch.hashed = [start, Math.min(Math.max(hashable, start), (start + len) >>> 0)];
  batch.end = Math.min(window.end, (((start + len) >>> 0) + MAX_OVERRUN) >>> 0);
  batch.isDense ||= hasNoTime;
  batch.endsInput = endsInput && batch.end === window.end;
  const isLast = batch.endsInput && batch.hashed[1] >= hashable;
  batch.parsed = [window.position, isLast ? batch.end : batch.hashed[1]];
  const isAlone = isLast && block.tokens.length === 0;
  if (isFirst && isHasty && isSampled && !isGreedy) {
    const end = (start + (0 + Math.trunc(SHORT_LEN / 2))) >>> 0;
    const trial = pinned(
      new DeflateBatch(
        batch.bytes,
        [start, end],
        [start, end],
        (end + MAX_OVERRUN) >>> 0,
        false,
        batch.expectsFewMatches,
        batch.wereTokensFew,
        batch.isHasty,
        batch.isDense,
        batch.maxDistance,
        batch.stamp,
      ),
    );
    const x8: DeflateFinder | null = parserFinder(cpu, method, tables, true);
    if (x8 === null) return null;
    const x9: Parsed | null = encodersHighwayDeflateDeflateParse(cpu, trial, x8, null, costs2, true, block.tokens);
    if (x9 === null) return null;
    batch.hashed = [end, batch.hashed[1]];
    batch.parsed = [x9.position, batch.parsed[1]];
    isGreedy = x9.runDistance !== 0 || block.tokens.length < 85;
  }
  const x8: [Pinned<Vec<u32>>, Lasting<u16[]>] | null = blockBlockRoom(cpu, block);
  if (x8 === null) return null;
  const tokens = x8[0];
  const known2: Lasting<u16[]> = x8[1];
  const x9 = method as ParserMethod;
  let finder: DeflateFinder;
  if (isGreedy) {
    if (!(tables.length > 0)) return null;
    finder = { kind: DeflateFinderKind.Gaps, value: tables[0] };
  } else {
    done4: {
      if (x9.kind === ParserMethodKind.Matches && x9.effort.kind === EffortKind.Thorough) {
        const passes = x9.effort.value;
        if (!isSampled && !parser.wereTokensRare) {
          if (parser.pricePerByte === null) parser.pricePerByte = 300;
          const all2 = parser.ladder.room.subarray(parser.ladder.length);
          if (!(all2.length >= 843776)) return null;
          finder = {
            kind: DeflateFinderKind.Everything,
            tables,
            known: !isFirst ? known2 : null,
            pricePerByte: new ToPlace<u16>(
              (): u16 => parser.pricePerByte!,
              (x10: u16): void => {
                parser.pricePerByte = x10;
              },
            ),
            passes,
            ladder: all2.subarray(0, 843776),
          };
          break done4;
        }
      }
      const x10: DeflateFinder | null = parserFinder(cpu, method, tables, isSampled);
      if (x10 === null) return null;
      finder = x10;
    }
  }
  const x10 = method as ParserMethod;
  let depth: u8;
  if (parser.withoutLinks[0] !== 0) {
    depth = 0;
  } else if (x10.kind === ParserMethodKind.Matches) {
    const effort = x10.effort;
    const x11 = effort as Effort;
    switch (x11.kind) {
      case EffortKind.Lowest:
      case EffortKind.Lower: {
        depth = 0;
        break;
      }
      case EffortKind.LowerInText:
      case EffortKind.Low: {
        depth = 1;
        break;
      }
      case EffortKind.Medium: {
        depth = 2;
        break;
      }
      case EffortKind.High: {
        depth = 3;
        break;
      }
      default: {
        depth = 10;
      }
    }
  } else {
    depth = 0;
  }
  const links: [Pinned<Links>, u8] | null = depth !== 0 ? [parser.links, depth] : null;
  const x11: Parsed | null = encodersHighwayDeflateDeflateParse(cpu, batch, finder, links, costs2, true, tokens);
  if (x11 === null) return null;
  const x13 = parser.withoutLinks;
  let x12: [u8, u8];
  if (x11.didLinksPay) {
    x12 = [0, 0];
  } else if (x13[0] === 0) {
    const last = x13[1];
    x12 = [last, Math.min((((2 * last) & 255) + 1) & 255, 15)];
  } else {
    const left = x13[0];
    const last = x13[1];
    x12 = [(left - 1) & 255, last];
  }
  parser.withoutLinks = x12;
  window.hashed = Math.min(batch.hashed[1], x11.position);
  const old = window.position;
  window.position = x11.position;
  parser.runDistance = x11.runDistance;
  const latest = new Extent((x11.position - old) >>> 0, x11.candidates);
  if (isAlone) {
    blockBlockTakeInAll(cpu, block);
    parser.wereMatchesLong = Math.imul(24, block.tokens.length) >>> 0 < latest.len;
    parser.flushed = latest;
  } else {
    const input: Bytes | null =
      old <= x11.position && x11.position <= window.bytes.length ? window.bytes.room.subarray(old, x11.position) : null;
    const x14: Estimate | null = blockBlockTakeInOrEnd(cpu, block, input !== null && isLowest && !isLast ? input : null);
    if (x14 === null) return null;
    if (!isLast) {
      const literals = 0 + Math.trunc((Math.imul(0x100, x14.literals) >>> 0) / Math.max(latest.len, 1));
      let holds2: boolean = isSampled;
      if (holds2) {
        const old2 = parser.sampledLiterals;
        parser.sampledLiterals = literals;
        holds2 = (old2 + 64) >>> 0 < literals;
      }
      if (holds2 && !isFirst) parser.hastyBatches = 2;
      parser.wereMatchesShort = literals > (isSampled ? 96 : 72) || Math.imul(16, x14.highBytes) >>> 0 > x14.literals;
      parserLearn(cpu, parser, method, x14, latest, isSampled);
    }
  }
  return x11.position > old ? true : null;
}

export function parserLearn(
  cpu: D,
  parser: Pinned<Parser>,
  method: ParserMethod,
  latest: Estimate,
  extent: Extent,
  isSampled: boolean,
): void {
  const len = extent.len;
  const candidates = extent.candidates;
  parser.prices = parserPricesAfter(cpu, latest);
  if (!isSampled) {
    const missed =
      Math.imul(Math.max((Math.imul(7, parser.prices.ofLiteral) >>> 0) - parser.prices.ofMatch, 0), latest.elusiveMatches) >>> 0;
    parser.wouldSamplesDo =
      Math.imul(16, missed) >>> 0 < (((latest.literalCost + latest.matchCost) >>> 0) + (Math.imul(0x600, latest.matches) >>> 0)) >>> 0;
  } else if (parser.hastyBatches % 4 === 0 && Math.imul(24, latest.matches) >>> 0 > len) {
    parser.wouldSamplesDo &&= Math.imul(16, latest.elusiveMatches) >>> 0 < Math.imul(15, latest.matches) >>> 0;
  }
  parser.unlearned = 0;
  parser.bytesPerToken = 0 + Math.trunc(len / ((((latest.literals + latest.matches) >>> 0) + 1) >>> 0));
  parser.wereTokensFew = ((Math.imul(2, latest.literals) >>> 0) + (Math.imul(9, latest.matches) >>> 0)) >>> 0 < len;
  parser.wereLiteralsDear = latest.literalCost > Math.imul(0x600, len) >>> 0;
  parser.wereLiteralsCommon = !isSampled && Math.imul(5, latest.literals) >>> 0 > Math.imul(2, len) >>> 0;
  parser.wereMatchesRare = Math.imul(Math.max(len - latest.literals, 0), isSampled ? 0x100 : 64) >>> 0 < len;
  parser.wereMatchesLong = ((Math.imul(4, latest.literals) >>> 0) + (Math.imul(32, latest.matches) >>> 0)) >>> 0 < len;
  parser.wereTokensRare = Math.imul(224, (latest.literals + latest.matches) >>> 0) >>> 0 < len;
  if (method.kind === ParserMethodKind.Matches && !isSampled) {
    const effort = method.effort;
    const minLen = method.minLen;
    if (
      effort.kind >= EffortKind.Lower &&
      effort.kind <= EffortKind.Highest &&
      (effortCmp(cpu, effort, { kind: EffortKind.Low }) > 0 || candidates !== 0) &&
      (effortCmp(cpu, effort, { kind: EffortKind.Low }) >= 0 || !parser.isText)
    ) {
      gramsAdapt(cpu, parser.grams, latest, candidates, effort, minLen);
      return;
    }
  }
}

/** Once they add up to a whole one. */
export function parserLearnFromShortBatches(cpu: D, parser: Pinned<Parser>, method: ParserMethod, block: Pinned<BlockBlock>): void {
  const old = parser.flushed;
  parser.flushed = null as Extent | null;
  if (old === null) return;
  const frequencies: Lasting<u16[]> | null = blockBlockAddUp(cpu, block, parser.collected.len === 0);
  if (frequencies === null) {
    const before = parser.unlearned;
    parser.unlearned = saturatingAddU32(before, old.len);
    if (SHORT_LEN >= before && SHORT_LEN < parser.unlearned) {
      const x: [ParserPrices, u32] = [parserPricesDefault(cpu), 0];
      const lhs = x[0];
      const lhs2 = x[1];
      parser.prices = lhs;
      parser.nextLook = lhs2;
    }
    return;
  }
  parser.collected = parser.collected.withLen((parser.collected.len + old.len) >>> 0);
  parser.collected = parser.collected.withCandidates((parser.collected.candidates + old.candidates) >>> 0);
  if (parser.collected.len >= MAX_BATCH) {
    const old2 = parser.collected;
    parser.collected = extentDefault(cpu);
    const isSampled = parser.wereMatchesRare;
    parserLearn(cpu, parser, method, newEstimate(cpu, frequencies), old2, isSampled);
    if (parser.wereMatchesRare) {
      parser.nextLook = 0;
      return;
    }
    return;
  }
}

/** Whether the position has moved. */
export function parserContinueRun(
  cpu: D,
  parser: Pinned<Parser>,
  window: Pinned<WindowWindow>,
  endsInput: boolean,
  block: Pinned<BlockBlock>,
): boolean | null {
  if (!(window.end <= window.bytes.length)) return null;
  const to = window.end;
  const at = window.position;
  if (!(at <= to)) return null;
  const before = window.bytes.room.subarray(0, at);
  const ahead = window.bytes.room.subarray(at, to);
  const before2 = before;
  const ahead2 = ahead;
  if (!(before2.length >= 16)) return null;
  const from = before2.length - 16;
  if (allFrom(from, before2.length, i => ahead2.length > 0 && ahead2[0] === before2[i])) parser.runDistance = 1;
  const distance = parser.runDistance;
  const x: u32 | null = endOfRun(cpu, window.bytes.bytes(), [window.position, window.end], distance);
  if (x === null) return null;
  const len = (x - window.position) >>> 0;
  if (len < ahead2.length || endsInput) parser.runDistance = 0;
  const matches = 0 + Math.trunc(len / MAX_MATCH_LEN);
  const x2: true | null = blockBlockAddLongestMatches(cpu, block, matches, distance);
  if (x2 === null) return null;
  window.position = (window.position + matches * MAX_MATCH_LEN) >>> 0;
  window.hashed = Math.max(window.hashed, (window.position - distance) >>> 0);
  return matches !== 0;
}
