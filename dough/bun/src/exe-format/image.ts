"use on demand";
import { Buf, bytesOf32 } from "../../rust/buf.ts";
import { type Bytes, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, orNull, orderOf } from "../../rust/core.ts";
import { checkedAddU64, maxU64, minU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { int, letters, u64, wrapU64 } from "dough";
import { Image } from "./builtins.ts";
import type { CutModel } from "./cut-model.ts";
import { readHeader } from "./elf-program-headers.ts";
import {
  architecture as exeFormatElfRangesArchitecture,
  cutModel as exeFormatElfRangesCutModel,
  mappedSpans as exeFormatElfRangesMappedSpans,
  removeRanges as exeFormatElfRangesRemoveRanges,
} from "./elf-ranges.ts";
import { removeRelativeRelocations } from "./elf-relocations.ts";
import { ThrownExeFormatErrorError, errorFromImageError, viaImageError } from "./error.ts";
import {
  architecture as exeFormatMachoRangesArchitecture,
  cutModel as exeFormatMachoRangesCutModel,
  mappedSpans as exeFormatMachoRangesMappedSpans,
  removeRanges as exeFormatMachoRangesRemoveRanges,
} from "./macho-ranges.ts";
import { MH_MAGIC_64 } from "./macho-types.ts";
import {
  architecture as exeFormatPeRangesArchitecture,
  cutModel as exeFormatPeRangesCutModel,
  fillHoles,
  mappedSpans as exeFormatPeRangesMappedSpans,
  removeRanges as exeFormatPeRangesRemoveRanges,
} from "./pe-ranges.ts";
import { ThrownSectionError, findKnownSection } from "./section.ts";

export abstract class ImageBytes {
  abstract moveDown(a: [usize, usize], b: usize): void;
  abstract truncate(a: usize): void;
  abstract grow(a: usize): void;
  abstract asVec(): Pinned<Buf> | null;
  abstract derefMut(): Bytes;
  abstract deref(): Bytes;
}

export class VecU8AsImageBytes extends ImageBytes {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }

  moveDown(a: [usize, usize], b: usize): void {
    vecMoveDown(this.it, a, b);
  }

  truncate(a: usize): void {
    vecTruncate(this.it, a);
  }

  grow(a: usize): void {
    vecGrow(this.it, a);
  }

  asVec(): Pinned<Buf> | null {
    return vecAsVec(this.it);
  }

  derefMut(): Bytes {
    return this.it.bytes();
  }

  deref(): Bytes {
    return this.it.bytes();
  }
}

export class AddressRange implements Value {
  constructor(
    readonly start: u64,
    readonly end: u64,
  ) {}

  withEnd(value: u64): AddressRange {
    "use inline";
    return new AddressRange(this.start, value);
  }

  equals(addressRange: AddressRange): boolean {
    return this.start === addressRange.start && this.end === addressRange.end;
  }

  static fromSize(start: u64, size: u64): AddressRange {
    const end = checkedAddU64(start, size);
    if (end === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    return new AddressRange(start, end);
  }

  len(): u64 {
    return saturatingSubU64(this.end, this.start);
  }

  isEmpty(): boolean {
    return this.len() === 0n;
  }

  contains(other: AddressRange): boolean {
    "use inline";
    return this.start <= other.start && other.end <= this.end;
  }
}

export const enum ExecutableFormat {
  Elf,
  MachO,
  Pe,
}

export const EXECUTABLE_FORMAT_MAGIC_SIZE: usize = 4;

export function executableFormatFromMagic(magic: Bytes): ExecutableFormat | null {
  "use inline";
  if (startsWithText(magic, "\x7fELF")) return ExecutableFormat.Elf;
  if (startsWith(magic, bytesOf32(MH_MAGIC_64))) return ExecutableFormat.MachO;
  if (startsWithText(magic, "MZ")) return ExecutableFormat.Pe;
  return null;
}

export const enum Architecture {
  X86_64,
  Aarch64,
}

export const enum KnownSection {
  Payload,
  BuiltinModules,
  TrimTable,
  RemovableFeatureState,
  BuildId,
  RuntimeDescription,
}

export class SectionNames implements Value {
  constructor(
    readonly elf: Bytes,
    readonly machoSegment: Bytes,
    readonly machoSection: Bytes,
    readonly pe: Inline<Bytes, 8>,
  ) {}
}

export function knownSectionNames(self: KnownSection): Pinned<SectionNames> {
  switch (self) {
    case KnownSection.Payload:
      return new SectionNames(
        /* elf */ letters(".bun"),
        /* machoSegment */ letters("__BUN"),
        /* machoSection */ letters("__bun"),
        /* pe */ letters(".bun\u0000\u0000\u0000\u0000").slice(),
      );
    case KnownSection.BuiltinModules:
      return new SectionNames(
        /* elf */ letters(".bun_builtins"),
        /* machoSegment */ letters("__TEXT"),
        /* machoSection */ letters("__bun_builtins"),
        /* pe */ letters(".bunblt\u0000").slice(),
      );
    case KnownSection.TrimTable:
      return new SectionNames(
        /* elf */ letters(".bun_trim"),
        /* machoSegment */ letters("__TEXT"),
        /* machoSection */ letters("__bun_trim"),
        /* pe */ letters(".buntrim").slice(),
      );
    case KnownSection.RemovableFeatureState:
      return new SectionNames(
        /* elf */ letters(".bun_features"),
        /* machoSegment */ letters("__TEXT"),
        /* machoSection */ letters("__bun_features"),
        /* pe */ letters(".bunfeat").slice(),
      );
    case KnownSection.BuildId:
      return new SectionNames(
        /* elf */ letters(".note.bun.build-id"),
        /* machoSegment */ letters("__TEXT"),
        /* machoSection */ letters("__bun_build_id"),
        /* pe */ letters(".bunid\u0000\u0000").slice(),
      );
    default:
      return new SectionNames(
        /* elf */ letters(".bun_aot"),
        /* machoSegment */ letters("__TEXT"),
        /* machoSection */ letters("__bun_aot"),
        /* pe */ letters(".bunaot\u0000").slice(),
      );
  }
}

export class SectionLocation implements Value {
  constructor(
    readonly address: u64,
    readonly fileOffset: u64,
    readonly size: u64,
  ) {}
}

export class MappedSpan implements Value {
  constructor(
    readonly addresses: AddressRange,
    readonly fileOffset: u64,
  ) {}
}

export function FromFrom(imageError: ImageError): string {
  switch (imageError) {
    case ImageError.UnrecognizedExecutable:
      return "UnrecognizedExecutable";
    case ImageError.MalformedHeaders:
      return "MalformedHeaders";
    case ImageError.CutsNotSorted:
      return "CutsNotSorted";
    case ImageError.CutNotAligned:
      return "CutNotAligned";
    case ImageError.TooManyCuts:
      return "TooManyCuts";
    case ImageError.CutNotFileBacked:
      return "CutNotFileBacked";
    case ImageError.CutInWritableSegment:
      return "CutInWritableSegment";
    case ImageError.CutHoldsHeaders:
      return "CutHoldsHeaders";
    case ImageError.SectionCannotBeSplit:
      return "SectionCannotBeSplit";
    case ImageError.UnknownLoadCommand:
      return "UnknownLoadCommand";
    case ImageError.UnsupportedFixups:
      return "UnsupportedFixups";
    default:
      return "HeaderRoomExhausted";
  }
}

export const enum ImageError {
  UnrecognizedExecutable,
  MalformedHeaders,
  CutsNotSorted,
  CutNotAligned,
  TooManyCuts,
  CutNotFileBacked,
  CutInWritableSegment,
  CutHoldsHeaders,
  SectionCannotBeSplit,
  UnknownLoadCommand,
  UnsupportedFixups,
  HeaderRoomExhausted,
}

export function mergeRanges(ranges: Pinned<Vec<AddressRange>>): Vec<AddressRange> {
  ranges.retain(range => !range.isEmpty());
  sortPart(ranges.room, 0, ranges.length, (x, y) => orderOf(x.start, y.start));
  ranges.dedupAt((i, k) => {
    const isJoined = ranges.room[i].start <= ranges.room[k].end;
    if (isJoined) ranges.room[k] = ranges.room[k].withEnd(maxU64(ranges.room[k].end, ranges.room[i].end));
    return isJoined;
  });
  return ranges.moved();
}

export function subtractCuts(range: AddressRange, cuts: Lasting<AddressRange[]>): Vec<AddressRange> {
  const parts = pinned(new Vec<AddressRange>());
  let start = range.start;
  const firstCut = partitionPoint(cuts, 0, cuts.length, cut => cut.end <= range.start);
  for (let i = firstCut; i < cuts.length; i++) {
    const cut = cuts[i];
    if (cut.start >= range.end) break;
    if (start < cut.start) {
      const end = cut.start;
      parts.push(new AddressRange(start, end));
    }
    start = cut.end;
  }
  if (start < range.end) {
    const end = range.end;
    parts.push(new AddressRange(start, end));
  }
  return parts.moved();
}

export class RemovedFileRanges implements Value {
  constructor(
    readonly ranges: Pinned<Vec<[u64, u64]>>,
    readonly removedBefore: Pinned<Vec<u64>>,
  ) {}

  static new(ranges: Pinned<Vec<[u64, u64]>>): RemovedFileRanges {
    const removedBefore = pinned(roomy<u64>(ranges.length + 1));
    let removed: u64 = 0n;
    let previousEnd: u64 = 0n;
    const all = ranges.all();
    for (const [start, end] of all) {
      if (start < previousEnd || start >= end) throw new ThrownImageError(ImageError.MalformedHeaders);
      removedBefore.push(removed);
      removed = wrapU64(removed + wrapU64(end - start));
      previousEnd = end;
    }
    removedBefore.push(removed);
    return new RemovedFileRanges(ranges, removedBefore);
  }

  moved(offset: u64): u64 | null {
    const index = this.firstRangeEndingAfter(offset);
    if (index < this.ranges.length) {
      const start = this.ranges.room[index][0];
      if (start <= offset) return null;
    }
    return wrapU64(offset - this.removedBefore.room[index]);
  }

  movedFloor(offset: u64): u64 {
    const index = this.firstRangeEndingAfter(offset);
    let retainedOffset: u64;
    if (index < this.ranges.length) {
      const start = this.ranges.room[index][0];
      retainedOffset = minU64(offset, start);
    } else {
      retainedOffset = offset;
    }
    return wrapU64(retainedOffset - this.removedBefore.room[index]);
  }

  intersects(start: u64, end: u64): boolean {
    const index = this.firstRangeEndingAfter(start);
    if (index < this.ranges.length) {
      const rangeStart = this.ranges.room[index][0];
      return start < end && rangeStart < end;
    }
    return false;
  }

  compact(bytes: ImageBytes): void {
    if (this.ranges.length === 0) return;
    const firstStart = this.ranges.room[0][0];
    const len = bytes.deref().length;
    const clamp = (offset: u64): usize => int(minU64(offset, u64(len)));
    const all: Lasting<usize[]> = [len];
    let writeOffset: usize = clamp(firstStart);
    const all2 = this.ranges.all();
    let count = 0;
    outer: {
      for (let i = 1; i < this.ranges.length; i++) {
        if (count >= all2.length) break outer;
        const retainedEnd = clamp(this.ranges.room[i][0]);
        const i2 = count++;
        const end = all2[i2][1];
        const from = clamp(end);
        const retainedLen = Math.max(retainedEnd - from, 0);
        bytes.moveDown([from, retainedEnd], writeOffset);
        writeOffset += retainedLen;
      }
      for (const item of all) {
        if (count >= all2.length) break outer;
        const i = count++;
        const end = all2[i][1];
        const from = clamp(end);
        const retainedLen = Math.max(item - from, 0);
        bytes.moveDown([from, item], writeOffset);
        writeOffset += retainedLen;
      }
    }
    bytes.truncate(writeOffset);
  }

  firstRangeEndingAfter(offset: u64): usize {
    "use inline";
    return partitionPoint(this.ranges.room, 0, this.ranges.length, ([, end]) => {
      return end <= offset;
    });
  }
}

export function readBytesAt(bytes: Bytes, offset: usize, out: Bytes): boolean {
  if (offset > bytes.length) return false;
  const tail = bytes.subarray(offset);
  const outBytes = out.length <= tail.length ? tail.subarray(0, out.length) : null;
  if (outBytes === null) return false;
  out.set(outBytes);
  return true;
}

function checkSpans(spans: Lasting<MappedSpan[]>, fileSize: usize): void {
  let previousEnd: u64 = 0n;
  for (const span of spans) {
    const addresses = span.addresses;
    const { start, end } = addresses;
    const checkedAddU642 = checkedAddU64(span.fileOffset, span.addresses.len());
    const isInFile = checkedAddU642 !== null && checkedAddU642 <= u64(fileSize);
    if (start < previousEnd || start > end || !isInFile) throw new ThrownImageError(ImageError.MalformedHeaders);
    previousEnd = end;
  }
}

function readMappedSpans(format: ExecutableFormat, bytes: Bytes): Vec<MappedSpan> {
  let spans: Pinned<Vec<MappedSpan>>;
  switch (format) {
    case ExecutableFormat.Elf:
      spans = viaImageError(() => exeFormatElfRangesMappedSpans(bytes));
      break;
    case ExecutableFormat.MachO:
      spans = viaImageError(() => exeFormatMachoRangesMappedSpans(bytes));
      break;
    default:
      spans = exeFormatPeRangesMappedSpans(bytes);
      break;
  }
  try {
    checkSpans(spans.all(), bytes.length);
  } catch (e) {
    if (!(e instanceof ThrownImageError)) throw e;
    throw new ThrownExeFormatErrorError(errorFromImageError(e.error));
  }
  return spans.moved();
}

function findSpan(spans: Lasting<MappedSpan[]>, range: AddressRange): MappedSpan | null {
  if (range.start > range.end) return null;
  const index = partitionPoint(spans, 0, spans.length, span => span.addresses.end <= range.start);
  if (index >= spans.length) return null;
  const span = spans[index];
  return span.addresses.contains(range) ? span : null;
}

function vecMoveDown(self: Pinned<Buf>, source: [usize, usize], target: usize): void {
  self.room.copyWithin(target, source[0], source[1]);
}

function vecTruncate(self: Pinned<Buf>, len: usize): void {
  self.truncate(len);
}

function vecGrow(self: Pinned<Buf>, len: usize): void {
  self.resize(len, 0);
}

function vecAsVec(self: Pinned<Buf>): Pinned<Buf> | null {
  return self;
}

export class ImageEditor implements Value {
  constructor(
    readonly bytes: ImageBytes,
    readonly format: ExecutableFormat,
    readonly architecture: Architecture,
    readonly spans: Inline<Pinned<Vec<MappedSpan>>>,
  ) {}

  static open(bytes: ImageBytes): Pinned<ImageEditor> {
    const format = executableFormatFromMagic(bytes.deref());
    if (!(format !== null && bytes.deref().length >= EXECUTABLE_FORMAT_MAGIC_SIZE)) {
      throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.UnrecognizedExecutable));
    }
    let architecture: Architecture;
    switch (format) {
      case ExecutableFormat.Elf: {
        const via$exeFormatErrorErrorFromImageError$ThrownImageError2: Architecture = viaImageError(() =>
          exeFormatElfRangesArchitecture(viaImageError(() => readHeader(bytes.deref()))),
        );
        architecture = via$exeFormatErrorErrorFromImageError$ThrownImageError2;
        break;
      }
      case ExecutableFormat.MachO:
        architecture = viaImageError(() => exeFormatMachoRangesArchitecture(bytes.deref()));
        break;
      default:
        architecture = exeFormatPeRangesArchitecture(bytes.deref());
        break;
    }
    const spans = pinned(readMappedSpans(format, bytes.deref()));
    return new ImageEditor(bytes, format, architecture, spans.moved());
  }

  findSection(this: Pinned<ImageEditor>, section: KnownSection): SectionLocation | null {
    const bytes = this.bytes.deref();
    const read = (offset: usize, out: Bytes): boolean => readBytesAt(bytes, offset, out);
    const file = pinned(new Image(bytes.length, read));
    return orNull(() => findKnownSection(file, section), ThrownSectionError);
  }

  bytesAtMut(this: Pinned<ImageEditor>, range: AddressRange): Bytes | null {
    const span = findSpan(this.spans.all(), range);
    if (span === null) return null;
    const fileStart = wrapU64(span.fileOffset + wrapU64(range.start - span.addresses.start));
    const fileEnd = wrapU64(fileStart + range.len());
    const all = this.bytes.derefMut();
    const from = usizeOf(fileStart);
    const to = usizeOf(fileEnd);
    return from <= to && to <= all.length ? all.subarray(from, to) : null;
  }

  /** What an earlier cut has left of `range`, ascending. */
  fileBackedParts(this: Pinned<ImageEditor>, range: AddressRange): Vec<AddressRange> {
    const all = this.spans.all();
    const vec = pinned(new Vec<AddressRange>());
    for (const item of all) {
      const part = new AddressRange(maxU64(range.start, item.addresses.start), minU64(range.end, item.addresses.end));
      if (!(part.start < part.end)) continue;
      vec.push(part);
    }
    return vec.moved();
  }

  cutModel(this: Pinned<ImageEditor>): Pinned<CutModel> {
    "use inline";
    const bytes = this.bytes.deref();
    switch (this.format) {
      case ExecutableFormat.Elf:
        return exeFormatElfRangesCutModel(bytes);
      case ExecutableFormat.MachO:
        return exeFormatMachoRangesCutModel(bytes);
      default:
        return exeFormatPeRangesCutModel(bytes);
    }
  }

  /**
   * Where a cut takes slots of a table that has few, what an earlier cut took out of the file is there again, as zeros, and its
   * slots are free: the cuts are chosen anew among all that is removed. What holds any of `stayCut` is not given back.
   * Returns the number of bytes that the file has grown by.
   */
  giveBackCuts(this: Pinned<ImageEditor>, stayCut: Lasting<AddressRange[]>): u64 {
    if (this.format !== ExecutableFormat.Pe) return 0n;
    const oldLen = this.bytes.deref().length;
    fillHoles(
      viaImageError(() => this.vector()),
      mergeRanges(vecOf(stayCut.slice())).all(),
    );
    this.spans.become(readMappedSpans(this.format, this.bytes.deref()));
    return u64(Math.max(this.bytes.deref().length - oldLen, 0));
  }

  /** Drops the load-time relocations whose target is in `ranges`. Returns the number dropped. */
  removeRelocationsIn(this: Pinned<ImageEditor>, ranges: Lasting<AddressRange[]>): u64 {
    if (this.format === ExecutableFormat.Elf) {
      const via$exeFormatErrorErrorFromImageError$ThrownImageError2: u64 = viaImageError(() =>
        removeRelativeRelocations(this.bytes.derefMut(), mergeRanges(vecOf(ranges.slice())).all()),
      );
      return via$exeFormatErrorErrorFromImageError$ThrownImageError2;
    }
    return 0n;
  }

  removeRanges(this: Pinned<ImageEditor>, cuts: Lasting<AddressRange[]>): u64 {
    if (cuts.length === 0) return 0n;
    viaImageError(() => this.checkCuts(cuts));
    const oldLen = this.bytes.deref().length;
    switch (this.format) {
      case ExecutableFormat.Elf:
        viaImageError(() => exeFormatElfRangesRemoveRanges(this.bytes, cuts));
        break;
      case ExecutableFormat.MachO:
        viaImageError(() => exeFormatMachoRangesRemoveRanges(this.bytes, cuts));
        break;
      default:
        exeFormatPeRangesRemoveRanges(
          viaImageError(() => this.vector()),
          cuts,
        );
        break;
    }
    this.spans.become(readMappedSpans(this.format, this.bytes.deref()));
    return u64(Math.max(oldLen - this.bytes.deref().length, 0));
  }

  vector(this: Pinned<ImageEditor>): Pinned<Buf> {
    "use inline";
    const vec = this.bytes.asVec();
    if (vec === null) throw new ThrownImageError(ImageError.UnrecognizedExecutable);
    return vec;
  }

  checkCuts(this: Pinned<ImageEditor>, cuts: Lasting<AddressRange[]>): void {
    let isSorted2 = cuts.every(x => x.start < x.end);
    if (isSorted2) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, cuts.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      isSorted2 = allFrom(from, end, i => cuts[i - 1].end <= cuts[i].start);
    }
    if (!isSorted2) throw new ThrownImageError(ImageError.CutsNotSorted);
    const model = this.cutModel();
    const isAligned = (cut: AddressRange): boolean => cut.start % model.alignment === 0n && cut.end % model.alignment === 0n;
    if (!cuts.every(x => isAligned(x))) throw new ThrownImageError(ImageError.CutNotAligned);
    let sum: int = 0;
    for (const cut of cuts) sum += model.slotsFor(cut);
    if (sum > model.freeSlots()) throw new ThrownImageError(ImageError.TooManyCuts);
    const isFileBacked = (cut: AddressRange): boolean => findSpan(this.spans.all(), cut) !== null;
    if (!cuts.every(x => isFileBacked(x))) throw new ThrownImageError(ImageError.CutNotFileBacked);
  }
}

export class ThrownImageError {
  constructor(readonly error: ImageError) {}
}
