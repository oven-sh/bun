"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { checkedAddUsize, divCeilU64, minU64, usizeOf } from "../../rust/integers.ts";
import { allFrom, lastPositionFrom } from "../../rust/lists.ts";
import { Vec, mappedList, pinned, roomy } from "../../rust/vec.ts";
import { int, u64, wrapU64 } from "dough";
import { OF_TEXT_TABLE } from "../ahead.ts";
import { type AddressRange, ImageError, ThrownImageError } from "./image.ts";
import {
  alignUp,
  readStruct_DyldChainedFixupsHeader,
  readStruct_DyldChainedStartsInSegment,
  readStruct_U16,
  readStruct_U32,
  writeStruct,
  writeStruct_DyldChainedFixupsHeader,
  writeStruct_U32,
} from "./index.ts";
import {
  DYLD_CHAINED_PTR_START_MULTI,
  DYLD_CHAINED_PTR_START_NONE,
  DyldChainedFixupsHeader,
  DyldChainedStartsInSegment,
} from "./macho-types.ts";

const STARTS_IN_IMAGE_OFFSET: usize = 32;
const SEG_INFO_TABLE_OFFSET: usize = 36;
const PAGE_STARTS_OFFSET: usize = 22;
const PAGE_START_SIZE: usize = 2;

export class SegmentPiece implements Value {
  constructor(
    readonly oldIndex: usize,
    readonly addresses: AddressRange,
  ) {}
}

class SegmentStarts implements Value {
  constructor(
    readonly record: DyldChainedStartsInSegment,
    public pageStarts: Bytes,
  ) {}
}

class OldFixups implements Value {
  constructor(
    readonly header: DyldChainedFixupsHeader,
    readonly segments: Inline<Pinned<Vec<Pinned<SegmentStarts> | null>>>,
    readonly imports: Bytes,
    readonly symbols: Bytes,
  ) {}
}

export function rebuildChainedFixups(
  old: Bytes,
  imageBase: u64,
  oldSegments: Lasting<AddressRange[]>,
  pieces: Lasting<SegmentPiece[]>,
): Buf {
  const fixups = readFixups(old, imageBase, oldSegments);
  checkPieces(oldSegments, pieces);
  const recordsOffset = alignTo8(SEG_INFO_TABLE_OFFSET + 4 * pieces.length);
  const recordOverhead = 32;
  const new_ = pinned(new Buf(recordsOffset + recordOverhead * pieces.length + old.length));
  new_.resize(recordsOffset, 0);
  writeStruct_U32(new_.room.subarray(STARTS_IN_IMAGE_OFFSET, new_.length), toU32(pieces.length));
  for (let index = 0; index < pieces.length; index++) {
    const piece = pieces[index];
    const at = piece.oldIndex;
    const starts = at < fixups.segments.length ? fixups.segments.room[at] : null;
    if (starts === null) continue;
    const segment = oldSegments[piece.oldIndex];
    const pageStarts = findPiecePageStarts(starts, segment, piece.addresses);
    if (pageStarts.length === 0) continue;
    const segInfoOffset = toU32(new_.length - STARTS_IN_IMAGE_OFFSET);
    const tableEntry = SEG_INFO_TABLE_OFFSET + 4 * index;
    writeStruct_U32(new_.room.subarray(tableEntry, new_.length), segInfoOffset);
    const segmentOffset = wrapU64(piece.addresses.start - imageBase);
    appendRecord(new_, starts.record, segmentOffset, pageStarts);
  }
  const importsOffset = alignTo8(new_.length);
  new_.resize(importsOffset, 0);
  new_.add(fixups.imports);
  const symbolsOffset = new_.length;
  new_.add(fixups.symbols);
  new_.resize(alignTo8(new_.length), 0);
  const header = new DyldChainedFixupsHeader(
    fixups.header.fixupsVersion,
    /* startsOffset */ toU32(STARTS_IN_IMAGE_OFFSET),
    toU32(importsOffset),
    toU32(symbolsOffset),
    fixups.header.importsCount,
    fixups.header.importsFormat,
    fixups.header.symbolsFormat,
  );
  writeStruct_DyldChainedFixupsHeader(new_.bytes(), header);
  return new_.moved();
}

function readFixups(old: Bytes, imageBase: u64, oldSegments: Lasting<AddressRange[]>): Pinned<OldFixups> {
  const headerSize = 28;
  if (old.length < headerSize) throw new ThrownImageError(ImageError.UnsupportedFixups);
  const header = readStruct_DyldChainedFixupsHeader(old);
  const { startsOffset, importsOffset, symbolsOffset } = header;
  if (
    header.fixupsVersion !== 0 ||
    startsOffset < headerSize ||
    !(startsOffset % 4 === 0) ||
    !fitsWithin(startsOffset, 4, importsOffset) ||
    importsOffset > symbolsOffset ||
    symbolsOffset > old.length
  )
    throw new ThrownImageError(ImageError.UnsupportedFixups);
  const startsArea = old.subarray(0, importsOffset);
  const segCount = readStruct_U32(startsArea.subarray(startsOffset));
  const tableOffset = startsOffset + 4;
  const tableSize = 4 * segCount;
  if (segCount > oldSegments.length || !fitsWithin(tableOffset, tableSize, importsOffset))
    throw new ThrownImageError(ImageError.UnsupportedFixups);
  const table = startsArea.subarray(tableOffset, tableOffset + tableSize);
  const segments = pinned(roomy<Pinned<SegmentStarts> | null>(segCount));
  const count = Math.trunc(table.length / 4);
  const count2 = Math.min(count, oldSegments.length);
  for (let i = 0; i < count2; i++) {
    const entry = table.subarray(i * 4, (i + 1) * 4);
    const segment = oldSegments[i];
    const segInfoOffset = readStruct_U32(entry);
    if (segInfoOffset === 0) {
      segments.push(null);
      continue;
    }
    const at = checkedAddUsize(startsOffset, segInfoOffset);
    if (at === null) throw new ThrownImageError(ImageError.UnsupportedFixups);
    segments.push(readSegmentStarts(startsArea, at, segment, imageBase));
  }
  return new OldFixups(header, segments.moved(), old.subarray(importsOffset, symbolsOffset), old.subarray(symbolsOffset));
}

function readSegmentStarts(startsArea: Bytes, at: usize, segment: AddressRange, imageBase: u64): Pinned<SegmentStarts> {
  const recordSize = 24;
  if (!fitsWithin(at, recordSize, startsArea.length)) throw new ThrownImageError(ImageError.UnsupportedFixups);
  const record = readStruct_DyldChainedStartsInSegment(startsArea.subarray(at));
  const pageStartsAt = at + PAGE_STARTS_OFFSET;
  const pageStartsSize = PAGE_START_SIZE * record.pageCount;
  if (
    record.pageCount === 0 ||
    !fitsWithin(pageStartsAt, pageStartsSize, startsArea.length) ||
    !(record.pageSize === 0x1000 || record.pageSize === 0x4000) ||
    !(segment.start % u64(record.pageSize) === 0n) ||
    !(segment.start >= imageBase && segment.start - imageBase === record.segmentOffset) ||
    u64(record.pageCount) > divCeilU64(segment.len(), u64(record.pageSize))
  )
    throw new ThrownImageError(ImageError.UnsupportedFixups);
  const pageStarts = startsArea.subarray(pageStartsAt, pageStartsAt + pageStartsSize);
  const count = Math.trunc(pageStarts.length / 2);
  const areValid = allFrom(0, count, i => isValidPageStart(readStruct_U16(pageStarts.subarray(i * 2, (i + 1) * 2)), record.pageSize));
  if (!areValid) throw new ThrownImageError(ImageError.UnsupportedFixups);
  return new SegmentStarts(record, pageStarts);
}

function isValidPageStart(start: u16, pageSize: u16): boolean {
  "use inline";
  return start === DYLD_CHAINED_PTR_START_NONE || ((start & DYLD_CHAINED_PTR_START_MULTI) === 0 && start < pageSize);
}

function checkPieces(oldSegments: Lasting<AddressRange[]>, pieces: Lasting<SegmentPiece[]>): void {
  const nextFree = mappedList<AddressRange, u64>(oldSegments, item => item.start);
  for (const piece of pieces) {
    const { addresses, oldIndex: at } = piece;
    if (at >= oldSegments.length) throw new ThrownImageError(ImageError.MalformedHeaders);
    const segment = oldSegments[at];
    if (addresses.start > addresses.end || !segment.contains(addresses) || addresses.start < nextFree.room[piece.oldIndex])
      throw new ThrownImageError(ImageError.MalformedHeaders);
    nextFree.room[piece.oldIndex] = addresses.end;
  }
}

function findPiecePageStarts(starts: Pinned<SegmentStarts>, segment: AddressRange, piece: AddressRange): Bytes {
  const pageSize = u64(starts.record.pageSize);
  const pieceOffset = wrapU64(piece.start - segment.start);
  if (!(pieceOffset % pageSize === 0n)) throw new ThrownImageError(ImageError.CutNotAligned);
  const first: u64 = pieceOffset / pageSize;
  const endPage = divCeilU64(wrapU64(piece.end - segment.start), pageSize);
  const last = minU64(endPage, u64(starts.record.pageCount));
  if (first >= last) return OF_TEXT_TABLE;
  const coveredStart = PAGE_START_SIZE * usizeOf(first);
  const coveredEnd = PAGE_START_SIZE * int(last);
  const covered = starts.pageStarts.subarray(coveredStart, coveredEnd);
  const count = Math.trunc(covered.length / 2);
  const x = lastPositionFrom(0, count, i => readStruct_U16(covered.subarray(i * 2, (i + 1) * 2)) !== DYLD_CHAINED_PTR_START_NONE);
  const usedPages = x !== null ? x + 1 : 0;
  return covered.subarray(0, PAGE_START_SIZE * usedPages);
}

function appendRecord(new_: Pinned<Buf>, oldRecord: DyldChainedStartsInSegment, segmentOffset: u64, pageStarts: Bytes): void {
  const at = new_.length;
  const usedSize = PAGE_STARTS_OFFSET + pageStarts.length;
  const size = alignTo8(usedSize);
  new_.resize(at + size, 0);
  const record = new DyldChainedStartsInSegment(
    size >>> 0,
    oldRecord.pageSize,
    oldRecord.pointerFormat,
    segmentOffset,
    oldRecord.maxValidPointer,
    /* pageCount */ (0 + Math.trunc(pageStarts.length / PAGE_START_SIZE)) & 0xffff,
    oldRecord.firstPageStart,
  );
  writeStruct(new_.room.subarray(at, new_.length), record);
  new_.room.set(pageStarts, at + PAGE_STARTS_OFFSET);
}

function fitsWithin(start: usize, size: usize, limit: usize): boolean {
  "use inline";
  const addUsize = checkedAddUsize(start, size);
  return addUsize !== null && addUsize <= limit;
}

function alignTo8(value: usize): usize {
  "use inline";
  return usizeOf(alignUp(u64(value), 8n));
}

function toU32(value: usize): u32 {
  "use inline";
  if (value > 0xffffffff) throw new ThrownImageError(ImageError.UnsupportedFixups);
  return value;
}
