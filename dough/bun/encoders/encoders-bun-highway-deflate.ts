// Made by tools/from-rust/bun.sh.
import { bitOf, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Vec } from "../rust/vec.ts";
import { checkedIlog2Usize } from "../rust/integers.ts";
import {
  deflateBatch,
  deflateBitCount,
  deflateBits,
  deflateCandidates,
  deflateDidLinksPay,
  deflateEndOfRun,
  deflateHasFixedCodes,
  deflateIsLinked,
  deflateKnown,
  deflateLinks,
  deflateParse,
  deflatePosition,
  deflatePricePerByte,
  deflateRunDistance,
  deflateSetFixedCodes,
  deflateSum,
  deflateTable,
  deflateWrite,
} from "../highway/deflate/parse.ts";
import { BACK, LITERAL_COST, MAX_BATCH, MAX_OVERRUN, MORE_IN_FRONT } from "./constants.ts";
import { BorrowedBufU8, Costs, DeflateBatch, DeflateBits, DeflateCodes, DeflateFinderKind, DeflateSums, DeflateTable } from "./records.ts";
import type { DeflateFinder } from "./records.ts";
import { Links, Parsed } from "./records-2.ts";
import { NEW_TABLE } from "./tables.ts";

export function endOfRun(cpu: D, bytes: Bytes, range: [u32, u32], distance: u32): u32 | null {
  const at = range[0];
  const end = range[1];
  return distance <= at && at <= end && end + BACK <= bytes.length ? deflateEndOfRun(cpu, bytes, at, end, distance) : null;
}

export function encodersHighwayDeflateDeflateParse(
  cpu: D,
  batch: Pinned<DeflateBatch>,
  finder: DeflateFinder,
  links: [Pinned<Links>, u8] | null,
  costs: Pinned<Costs>,
  given: true,
  tokens: Pinned<Vec<u32>>,
): Parsed | null {
  const hashed = batch.hashed;
  const parsed = batch.parsed;
  const isInRange =
    32896 <= hashed[0] &&
    hashed[0] <= hashed[1] &&
    hashed[1] <= batch.end &&
    hashed[0] <= parsed[0] &&
    parsed[0] <= parsed[1] &&
    parsed[1] <= batch.end &&
    Math.max(hashed[1] - hashed[0], 0) <= MAX_BATCH &&
    (batch.end - hashed[0]) >>> 0 <= MAX_BATCH + MAX_OVERRUN &&
    batch.end + BACK <= batch.bytes.length &&
    batch.maxDistance >= 1 &&
    batch.maxDistance <= 0x8000 &&
    0 + Math.trunc(((batch.end - parsed[0]) >>> 0) / 2) + 16 <= tokens.capacity() - tokens.length;
  if (!isInRange) return null;
  const flags = batch.endsInput;
  const flags2 = batch.expectsFewMatches;
  const flags3 = batch.wereTokensFew;
  const flags4 = batch.isHasty;
  const flags5 = batch.isDense;
  deflateBatch(32896, hashed[0], hashed[1], parsed[0], parsed[1], batch.end, batch.maxDistance, (batch.stamp - MORE_IN_FRONT) >>> 0, [
    flags,
    flags2,
    flags3,
    flags4,
    flags5,
  ]);
  const put = (table: Pinned<DeflateTable>): true | null => {
    const x = Math.min(table.len, table.entries.length);
    if (!(x >= 1)) return null;
    const mask = x - 1;
    deflateTable(table.entries.room, mask, Math.min(Math.max(table.gramLen, 3), 24));
    return true;
  };
  const x = links;
  if (x !== null) {
    const links2 = x[0];
    const x2 = links2.ring.capacity();
    if (!(x2 >= 8)) return null;
    const x3: u32 | null = checkedIlog2Usize(x2 - 8);
    if (x3 === null) return null;
    const mask = ((1 << Math.min(x3, 15)) - 1) >>> 0;
    let x4: u32 | null;
    if (mask >= 8) {
      const it = mask - 8;
      x4 = it >= Math.max(hashed[1] - hashed[0], 0) ? mask - 8 : null;
    } else {
      x4 = null;
    }
    if (x4 === null) return null;
    const most = x4;
    const again = (links2.end - ((batch.stamp + hashed[0]) >>> 0)) >>> 0;
    const before = Math.min(Math.max(links2.len - again, 0), (hashed[0] - MORE_IN_FRONT) >>> 0);
    links2.end = (batch.stamp + hashed[1]) >>> 0;
    links2.len = Math.min(most, (before + (Math.max(hashed[1] - hashed[0], 0) >>> 0)) >>> 0);
    const room = links2.ring.realized(() => 0);
    deflateLinks(
      subarray(room, links2.ring.length),
      mask,
      ((Math.max(hashed[1] - hashed[0], 0) >>> 0) + before) >>> 0,
      links![1],
      links2.didPay,
    );
  }
  for (let i = 0; i < 16; i++) {
    costs.distances[i] = Math.max(costs.distances[i], 2 * LITERAL_COST + 1);
  }
  const run = (finder2: u8, ladder: Bytes): u32 => {
    const room = tokens.realized(() => 0);
    const count = deflateParse(cpu, batch.bytes, finder2, costs.distances, costs.short, costs.long, ladder, subarray(room, tokens.length));
    const x2 = tokens.length + count;
    tokens.length = x2;
    return count;
  };
  let count: u32;
  matched: {
    switch (finder.kind) {
      case DeflateFinderKind.Nothing:
      case DeflateFinderKind.Tables: {
        if (finder.kind === DeflateFinderKind.Nothing || (finder.kind === DeflateFinderKind.Tables && finder.value.length === 0)) {
          count = run(0, NEW_TABLE());
          break matched;
        }
        break;
      }
      case DeflateFinderKind.Runs: {
        count = run(1, NEW_TABLE());
        break matched;
      }
    }
    switch (finder.kind) {
      case DeflateFinderKind.Tables: {
        const tables: Lasting<Pinned<DeflateTable>[]> = finder.value;
        for (const table of tables) {
          const x2: true | null = put(table);
          if (x2 === null) return null;
        }
        count = run(2, NEW_TABLE());
        break;
      }
      case DeflateFinderKind.Samples: {
        const table = finder.value;
        const x2: true | null = put(table);
        if (x2 === null) return null;
        count = run(3, NEW_TABLE());
        break;
      }
      case DeflateFinderKind.Gaps: {
        const table = finder.value;
        const x2: true | null = put(table);
        if (x2 === null) return null;
        count = run(4, NEW_TABLE());
        break;
      }
      case DeflateFinderKind.Everything: {
        const tables: Lasting<Pinned<DeflateTable>[]> = finder.tables;
        const known = finder.known;
        const pricePerByte = finder.pricePerByte;
        const passes = finder.passes;
        const ladder = finder.ladder;
        for (const table of tables) {
          const x2: true | null = put(table);
          if (x2 === null) return null;
        }
        deflateKnown(cpu, known !== null, known !== null ? known : [], pricePerByte.get(), passes);
        const count2 = run(5, ladder);
        const next = deflatePricePerByte();
        pricePerByte.set(next);
        count = count2;
        break;
      }
    }
  }
  const result = new Parsed(deflatePosition(), deflateCandidates(), deflateRunDistance(), deflateIsLinked(), deflateDidLinksPay());
  const x2: [Pinned<Links>, u8] | null = links;
  if (x2 !== null) {
    const links2 = x2[0];
    links2.len *= bitOf(result.isLinked);
    links2.didPay = result.didLinksPay;
  }
  return result;
}

export function encodersHighwayDeflateDeflateSum(cpu: D, frequencies: Lasting<u16[]>): [DeflateSums, DeflateSums, DeflateSums] {
  const x: [[u32, u32, u32], [u32, u32, u32], [u32, u32, u32]] = deflateSum(cpu, frequencies);
  const a: [u32, u32, u32] = x[0];
  const b: [u32, u32, u32] = x[1];
  const c: [u32, u32, u32] = x[2];
  const of = (given: [u32, u32, u32]): DeflateSums => {
    const symbols = given[0];
    const different = given[1];
    const timesLog = given[2];
    return new DeflateSums(symbols, different, timesLog);
  };
  return [of(a), of(b), of(c)];
}

export function encodersHighwayDeflateDeflateWrite(
  cpu: D,
  tokens: Lasting<u32[]>,
  codes: Pinned<DeflateCodes>,
  out: Pinned<BorrowedBufU8>,
  bits: Ref<DeflateBits>,
): boolean {
  const isFixed = codes.endOfBlock !== 0;
  if (isFixed && !deflateHasFixedCodes()) deflateSetFixedCodes(cpu, codes.first, codes.second, codes.endOfBlock);
  const room = out.buf.length - out.filled;
  const written = deflateWrite(cpu, tokens, isFixed, out.buf.subarray(out.filled), bits.value.value, bits.value.count);
  if (written > room) return false;
  const next: u64 = deflateBits();
  const next2 = deflateBitCount();
  bits.value = bits.value.withValue(next);
  bits.value = bits.value.withCount(next2);
  out.filled += written;
  return true;
}
