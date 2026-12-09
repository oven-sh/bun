"use on demand";
import { bytesOf32, listed } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { Vec, pinned, roomy, sortPart } from "../../rust/vec.ts";
import { load16, load32, subarray, u64 } from "dough";
import { BIND_AND_EXECUTE_TABLE, containsChar } from "../ahead.ts";
import { ThrownTrimInternalError, TrimInternalErrorKind } from "./error.ts";

const HAS_COMMON_DATA_HEADER_TABLE: Bytes = listed([218, 39]);
const TOMBSTONE: Bytes = bytesOf("BUNICUREMOVED\u0000\u0000\u0000");
const MINIMUM_PACKAGE_SIZE: usize = 32;
const MINIMUM_HEADER_SIZE: usize = 20;
const COUNT_SIZE: usize = 4;
const ENTRY_SIZE: usize = 8;
const DATA_OFFSET_FIELD: usize = 4;
const TOMBSTONE_SIZE: u32 = 16;

class TableOfContents implements Value {
  constructor(
    readonly start: usize,
    readonly count: u32,
  ) {}

  entryPosition(index: u32): usize {
    "use inline";
    return this.start + COUNT_SIZE + ENTRY_SIZE * index;
  }

  nameOffset(package_: Bytes, index: u32): u32 | null {
    if (index >= this.count) return null;
    return u32At(package_, this.entryPosition(index));
  }

  dataOffset(package_: Bytes, index: u32): u32 | null {
    if (index >= this.count) return null;
    return u32At(package_, this.entryPosition(index) + DATA_OFFSET_FIELD);
  }

  itemStart(package_: Bytes, index: u32): u32 | null {
    "use inline";
    if (index === this.count) return package_.length <= 0xffffffff ? package_.length : null;
    const dataOffset = this.dataOffset(package_, index);
    if (dataOffset === null) return null;
    return ((this.start >>> 0) + dataOffset) >>> 0;
  }

  checkEntries(package_: Bytes): true | null {
    const limit = package_.length - this.start;
    if (limit > 0xffffffff) return null;
    const entriesSize = this.entryPosition(this.count) - this.start;
    if (entriesSize > 0xffffffff) return null;
    let previousDataOffset: u32 = entriesSize;
    const end = this.count;
    for (let index = 0; index < end; index++) {
      const dataOffset = this.dataOffset(package_, index);
      if (dataOffset === null) return null;
      const nameOffset = this.nameOffset(package_, index);
      if (nameOffset === null) return null;
      if (dataOffset < previousDataOffset || nameOffset < entriesSize || nameOffset >= limit) return null;
      const from = this.start + nameOffset;
      if (from > package_.length) return null;
      const name = package_.subarray(from);
      if (!containsChar(name, 0)) return null;
      previousDataOffset = dataOffset;
    }
    return previousDataOffset <= limit ? true : null;
  }

  findOwnedExtent(package_: Bytes, span: [u32, u32]): [u32, u32] | null {
    const x = span[0];
    const precedingStart = x >= 1 ? this.itemStart(package_, x - 1) : null;
    const [from, end] = span;
    let found: u32 | null = null;
    for (let item = from; item < end; item++) {
      if (this.itemStart(package_, item) !== precedingStart) {
        found = item;
        break;
      }
    }
    const firstOwned = found ?? span[1];
    const itemStart = this.itemStart(package_, firstOwned);
    if (itemStart === null) return null;
    const itemStart2 = this.itemStart(package_, span[1]);
    if (itemStart2 === null) return null;
    return [itemStart, itemStart2];
  }

  findDeadRanges(package_: Bytes, removedSpans: Lasting<[u32, u32][]>): Pinned<Vec<[u32, u32]>> | null {
    const deadRanges = pinned(roomy<[u32, u32]>(removedSpans.length));
    for (const span of removedSpans) {
      const extent = this.findOwnedExtent(package_, span);
      if (extent === null) return null;
      if (extent[0] < extent[1]) pushMerged(deadRanges, extent);
    }
    return deadRanges;
  }

  findTombstones(package_: Bytes, tombstonedSpans: Lasting<[u32, u32][]>): [Pinned<Vec<Tombstone>>, Pinned<Vec<[u32, u32]>>] | null {
    const tombstones = pinned(roomy<Tombstone>(tombstonedSpans.length));
    const deadRanges = pinned(roomy<[u32, u32]>(tombstonedSpans.length));
    for (const span of tombstonedSpans) {
      const extent = this.findOwnedExtent(package_, span);
      if (extent === null) return null;
      if ((extent[1] - extent[0]) >>> 0 < TOMBSTONE_SIZE) continue;
      tombstones.push(new Tombstone(span, extent[0]));
      const from = (extent[0] + TOMBSTONE_SIZE) >>> 0;
      const to = extent[1];
      if (from < to) deadRanges.push([from, to]);
    }
    return [tombstones, deadRanges];
  }

  findDeadNames(package_: Bytes, removedSpans: Lasting<[u32, u32][]>): Pinned<Vec<u32>> | null {
    const deadNames = pinned(new Vec<u32>());
    for (const span of removedSpans) {
      const x = span[0];
      const retainedBefore = x >= 1 ? this.nameOffset(package_, x - 1) : null;
      const retainedAfter = this.nameOffset(package_, span[1]);
      const [from, end] = span;
      for (let index = from; index < end; index++) {
        const nameOffset = this.nameOffset(package_, index);
        if (nameOffset === null) return null;
        if (retainedBefore !== nameOffset && retainedAfter !== nameOffset) deadNames.push(nameOffset);
      }
    }
    return deadNames;
  }
}

class Tombstone implements Value {
  constructor(
    readonly entries: [u32, u32],
    readonly start: u32,
  ) {}
}

class PlannedRemoval implements Value {
  constructor(
    readonly table: TableOfContents,
    readonly tombstones: Pinned<Vec<Tombstone>>,
    readonly removedSpans: Pinned<Vec<[u32, u32]>>,
    readonly deadRanges: Pinned<Vec<[u32, u32]>>,
    readonly deadNames: Pinned<Vec<u32>>,
  ) {}
}

/** What `removeItems` would return. Changes nothing. */
export function findDeadRanges(
  package_: Bytes,
  removedItems: Lasting<[u32, u32][]>,
  tombstonedItems: Lasting<[u32, u32][]>,
): Vec<[u32, u32]> {
  "use inline";
  const removal = planRemoval(package_, removedItems, tombstonedItems);
  if (removal === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedIcuData });
  return removal.deadRanges.moved();
}

/** Returns the byte ranges of `package` that nothing refers to any more: ascending, disjoint, adjacent ones merged, offsets from the first byte of `package`. */
export function removeItems(package_: Bytes, removedItems: Lasting<[u32, u32][]>, tombstonedItems: Lasting<[u32, u32][]>): Vec<[u32, u32]> {
  "use inline";
  const removal = planRemoval(package_, removedItems, tombstonedItems);
  if (removal === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedIcuData });
  writeTombstones(package_, removal);
  zeroNames(package_, removal);
  compactEntries(package_, removal);
  return removal.deadRanges.moved();
}

function planRemoval(package_: Bytes, removedItems: Lasting<[u32, u32][]>, tombstonedItems: Lasting<[u32, u32][]>): PlannedRemoval | null {
  const table = readTableOfContents(package_);
  if (table === null) return null;
  if (checkRuns(removedItems, table.count) === null) return null;
  if (checkRuns(tombstonedItems, table.count) === null) return null;
  if (checkDisjoint(removedItems, tombstonedItems) === null) return null;
  const merged = pinned(new Vec<[u32, u32]>());
  for (const removedItem of removedItems) pushMerged(merged, removedItem);
  const merged2 = pinned(new Vec<[u32, u32]>());
  for (const tombstonedItem of tombstonedItems) pushMerged(merged2, tombstonedItem);
  const tableTombstones = table.findTombstones(package_, merged2.all());
  if (tableTombstones === null) return null;
  const [tombstones, deadRanges] = tableTombstones;
  const tableDeadRanges = table.findDeadRanges(package_, merged.all());
  if (tableDeadRanges === null) return null;
  deadRanges.add(tableDeadRanges.all());
  sortPart(deadRanges.room, 0, deadRanges.length, (x, y) => {
    return orderOf(x[0], y[0]);
  });
  const deadNames = table.findDeadNames(package_, merged.all());
  if (deadNames === null) return null;
  return new PlannedRemoval(table, tombstones, /* removedSpans */ merged, mergeAdjacent(deadRanges), deadNames);
}

function readTableOfContents(package_: Bytes): TableOfContents | null {
  if (package_.length < MINIMUM_PACKAGE_SIZE || package_.length > 0xffffffff || !hasCommonDataHeader(package_)) return null;
  if (package_.length < 2) return null;
  const start = load16(package_, 0);
  if (start < MINIMUM_HEADER_SIZE) return null;
  const count = u32At(package_, start);
  if (count === null) return null;
  const entriesEnd: u64 = u64(start) + u64(COUNT_SIZE) + u64(ENTRY_SIZE) * u64(count);
  if (entriesEnd > u64(package_.length)) return null;
  const table = new TableOfContents(start, count);
  if (table.checkEntries(package_) === null) return null;
  return table;
}

function hasCommonDataHeader(package_: Bytes): boolean {
  return (
    2 <= 4 &&
    4 <= package_.length &&
    isSame(package_.subarray(2, 4), HAS_COMMON_DATA_HEADER_TABLE) &&
    8 <= 10 &&
    10 <= package_.length &&
    isSame(package_.subarray(8, 10), BIND_AND_EXECUTE_TABLE) &&
    12 <= 17 &&
    17 <= package_.length &&
    isText(package_.subarray(12, 17), "CmnD\u0001")
  );
}

function checkRuns(runs: Lasting<[u32, u32][]>, count: u32): true | null {
  "use inline";
  let previousEnd: u32 = 0;
  for (const run of runs) {
    if (run[0] >= run[1] || run[0] < previousEnd) return null;
    previousEnd = run[1];
  }
  return previousEnd <= count ? true : null;
}

function checkDisjoint(left: Lasting<[u32, u32][]>, right: Lasting<[u32, u32][]>): true | null {
  while (left.length > 0 && right.length > 0) {
    const leftRun = left[0];
    const rightRun = right[0];
    if (leftRun[1] <= rightRun[0]) left = subarray(left, 1);
    else if (rightRun[1] <= leftRun[0]) right = subarray(right, 1);
    else return null;
  }
  return true;
}

function pushMerged(ranges: Pinned<Vec<[u32, u32]>>, range: [u32, u32]): void {
  "use inline";
  const last = ranges.length - 1;
  if (ranges.length > 0 && ranges.room[last][1] === range[0]) {
    ranges.room[last] = [ranges.room[last][0], range[1]];
    return;
  }
  ranges.push(range);
}

function mergeAdjacent(ranges: Pinned<Vec<[u32, u32]>>): Vec<[u32, u32]> {
  const merged = pinned(new Vec<[u32, u32]>());
  for (const range of ranges.all()) pushMerged(merged, range);
  return merged.moved();
}

function u32At(bytes: Bytes, at: usize): u32 | null {
  "use inline";
  if (at > bytes.length) return null;
  if (bytes.length - at < 4) return null;
  return load32(bytes, at);
}

function writeTombstones(package_: Bytes, removal: PlannedRemoval): void {
  const table = removal.table;
  for (const tombstone of removal.tombstones.all()) {
    package_.set(TOMBSTONE, tombstone.start);
    const dataOffset = bytesOf32((tombstone.start - (table.start >>> 0)) >>> 0);
    const from = tombstone.entries[0];
    const end = tombstone.entries[1];
    for (let index = from; index < end; index++) {
      const field = table.entryPosition(index) + DATA_OFFSET_FIELD;
      package_.set(dataOffset, field);
    }
  }
}

function zeroNames(package_: Bytes, removal: PlannedRemoval): void {
  for (const nameOffset of removal.deadNames.all()) {
    const from = removal.table.start + nameOffset;
    for (let i = from; i < package_.length; i++) {
      if (package_[i] === 0) break;
      package_[i] = 0;
    }
  }
}

function compactEntries(package_: Bytes, removal: PlannedRemoval): void {
  const table = removal.table;
  if (removal.removedSpans.length === 0) return;
  const firstSpan = removal.removedSpans.room[0];
  let retainedCount: u32 = firstSpan[0];
  const all = removal.removedSpans.all();
  for (let index = 0; index < all.length; index++) {
    const span = all[index];
    const at = index + 1;
    const nextStart = at < removal.removedSpans.length ? removal.removedSpans.room[at][0] : table.count;
    package_.copyWithin(table.entryPosition(retainedCount), table.entryPosition(span[1]), table.entryPosition(nextStart));
    retainedCount = (retainedCount + ((nextStart - span[1]) >>> 0)) >>> 0;
  }
  const from = table.entryPosition(retainedCount);
  const to = table.entryPosition(table.count);
  package_.fill(0, from, to);
  package_.set(bytesOf32(retainedCount), table.start);
}
