"use on demand";
import { zeros } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import {
  checkedAddU64,
  checkedNextMultipleOfU64,
  maxU64,
  minU64,
  saturatingAddU64,
  saturatingSubU64,
  usizeOf,
} from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, isSameList, pinned, roomy } from "../../rust/vec.ts";
import { bitOf, subarray, u64, wrapU64 } from "dough";
import { PT_LOAD } from "../ahead.ts";
import { CutCapacityKind, CutModel, NoCutReason, SlotCosts, ThrownNoCutReason } from "./cut-model.ts";
import {
  EM_AARCH64,
  EM_X86_64,
  type Elf64Ehdr,
  Elf64Phdr,
  Elf64Shdr,
  PF_W,
  SHF_ALLOC,
  SHN_LORESERVE,
  SHT_NOBITS,
  SHT_PROGBITS,
  readEhdr,
} from "./elf.ts";
import { ElfFile } from "./elf-payload.ts";
import {
  PAYLOAD_SEGMENT_COUNT,
  PT_BUN_PAYLOAD,
  PT_BUN_RESERVED,
  PT_NULL,
  PT_PHDR,
  ProgramHeaderTable,
  bytesAt,
  readHeader,
} from "./elf-program-headers.ts";
import {
  AddressRange,
  Architecture,
  ExecutableFormat,
  type ImageBytes,
  ImageError,
  MappedSpan,
  RemovedFileRanges,
  ThrownImageError,
  mergeRanges,
  subtractCuts,
} from "./image.ts";
import { alignUp, readStruct, writeStruct3 } from "./index.ts";

const SHT_NULL: u32 = 0;
const SECTION_HEADER_SIZE: usize = 64;
const SECTION_TABLE_ALIGNMENT: u64 = 8n;
const UNREADABLE_FILE_ALIGNMENT: u64 = 0x1000n;
const PROGRAM_HEADERS_FOR_A_CUT: usize = 1;

export function architecture(ehdr: Pinned<Elf64Ehdr>): Architecture {
  "use inline";
  if (ehdr.eMachine === EM_X86_64) return Architecture.X86_64;
  if (ehdr.eMachine === EM_AARCH64) return Architecture.Aarch64;
  throw new ThrownImageError(ImageError.UnrecognizedExecutable);
}

export function mappedSpans(elf: Bytes): Vec<MappedSpan> {
  const ehdr = readHeader(elf);
  const all = ProgramHeaderTable.read(elf, ehdr).headers.all();
  const vec = pinned(new Vec<MappedSpan>());
  for (const item of all) {
    if (!(item.pType === PT_LOAD && item.pFilesz > 0n)) continue;
    vec.push(new MappedSpan(AddressRange.fromSize(item.pVaddr, item.pFilesz), item.pOffset));
  }
  return vec.moved();
}

export function cutModel(elf: Bytes): Pinned<CutModel> {
  const result = caught(() => readHeader(elf), ThrownImageError);
  if (!!(result instanceof ThrownImageError))
    return CutModel.withoutCuts(ExecutableFormat.Elf, UNREADABLE_FILE_ALIGNMENT, NoCutReason.HeadersUnreadable);
  const ehdr = pinned(result.copy());
  const alignment = ElfFile.pageSize(ehdr);
  const withoutCuts = (reason: NoCutReason): Pinned<CutModel> => CutModel.withoutCuts(ExecutableFormat.Elf, alignment, reason);
  const table = caught(() => ProgramHeaderTable.read(elf, ehdr), ThrownImageError);
  if (!!(table instanceof ThrownImageError)) return withoutCuts(NoCutReason.HeadersUnreadable);
  const freeSlots2 = caught(() => countFreeSlots(ehdr, table, alignment), ThrownNoCutReason);
  if (freeSlots2 instanceof ThrownNoCutReason) {
    const reason = freeSlots2.error;
    return withoutCuts(reason);
  }
  const freeSlots: usize = freeSlots2;
  const spans = caught((): Pinned<Vec<[AddressRange, [usize, usize]]>> => findCuttableSpans(elf, ehdr, table), ThrownImageError);
  if (!!(spans instanceof ThrownImageError)) return withoutCuts(NoCutReason.HeadersUnreadable);
  const all = spans.all();
  const cuttableSpans = pinned(new Vec<AddressRange>());
  const savedAtEnds = pinned(new Vec<[usize, usize]>());
  for (const item of all) {
    cuttableSpans.push(item[0]);
    savedAtEnds.push(item[1]);
  }
  return new CutModel(
    alignment,
    { kind: CutCapacityKind.Cuts, value: freeSlots },
    cuttableSpans.moved(),
    /* spansCutOnlyAtEnd */ new Vec<AddressRange>(),
    new SlotCosts(freeSlots, PROGRAM_HEADERS_FOR_A_CUT, savedAtEnds),
  );
}

export function removeRanges(elf: ImageBytes, cuts: Lasting<AddressRange[]>): void {
  if (cuts.length === 0) return;
  const ehdr = readHeader(elf.deref());
  const table = ProgramHeaderTable.read(elf.deref(), ehdr);
  const removal = new Removal(cuts, findRemovedFileRanges(table, cuts, u64(elf.deref().length)), ElfFile.pageSize(ehdr));
  // Read before the cuts: one at the end of the highest segment lowers where the mapped addresses end.
  const imageEnd = findImageEnd(table.headers.all());
  table.headers.become(removal.updateProgramHeaders(table.headers.all()));
  const reservedCount = countHeadersToReserve(table.headers.all());
  if (table.headers.length + reservedCount > table.capacity) throw new ThrownImageError(ImageError.HeaderRoomExhausted);
  for (let i = 0; i < reservedCount; i++) table.insertByAddress(createReservedHeader(imageEnd, removal.alignment));
  const sectionTable = removal.planSectionTable(elf.deref(), ehdr);
  // patchelf leaves the previous table after the cuts, so it is cleared before bytes move.
  table.write(elf.derefMut());
  removal.fileRanges.compact(elf);
  writeSectionTable(elf, sectionTable);
}

function computeFileOffset(baseOffset: u64, baseAddress: u64, address: u64): u64 {
  "use inline";
  const x = address >= baseAddress ? checkedAddU64(baseOffset, address - baseAddress) : null;
  if (x === null) throw new ThrownImageError(ImageError.MalformedHeaders);
  return x;
}

function isCongruent(load: Elf64Phdr, alignment: u64): boolean {
  "use inline";
  return alignment === 0n || load.pVaddr % alignment === load.pOffset % alignment;
}

function hasSectionHeaders(ehdr: Pinned<Elf64Ehdr>): boolean {
  return ehdr.eShnum > 0;
}

function computeHeadersEnd(table: Pinned<ProgramHeaderTable>): u64 {
  return maxU64(table.endFileOffset(), 64n);
}

function findPayloadHeaders(headers: Lasting<Elf64Phdr[]>): [usize, usize] | null {
  "use inline";
  const start = positionFrom(0, headers.length, i => headers[i].pType === PT_BUN_PAYLOAD);
  if (start === null) return null;
  return [start, start + PAYLOAD_SEGMENT_COUNT];
}

function countHeadersToReserve(headers: Lasting<Elf64Phdr[]>): usize {
  if (findPayloadHeaders(headers) !== null) return 0;
  return PAYLOAD_SEGMENT_COUNT;
}

function countFreeSlots(ehdr: Pinned<Elf64Ehdr>, table: Pinned<ProgramHeaderTable>, alignment: u64): usize {
  if (!hasSectionHeaders(ehdr)) throw new ThrownNoCutReason(NoCutReason.SectionHeadersMissing);
  let left = table.headers.all();
  let found: boolean = true;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const load = left2[0];
    if (load.pType !== PT_LOAD) continue;
    if (!isCongruent(load, alignment)) {
      found = false;
      break;
    }
  }
  if (!found) throw new ThrownNoCutReason(NoCutReason.SegmentsNotCongruent);
  const payload = findPayloadHeaders(table.headers.all()) ?? [0, 0];
  const elf64_Phdrs = table.headers.all();
  let count = 0;
  for (let item = 0; item < elf64_Phdrs.length; item++) {
    const header = elf64_Phdrs[item];
    if (!(header.pType !== PT_BUN_RESERVED && (header.pType === PT_NULL ? item >= payload[0] && item < payload[1] : true))) continue;
    count++;
  }
  const y = count + countHeadersToReserve(table.headers.all());
  if (table.capacity < y) throw new ThrownNoCutReason(NoCutReason.HeaderRoomExhausted);
  return table.capacity - y;
}

function findRequiredRanges(elf: Bytes, ehdr: Pinned<Elf64Ehdr>, table: Pinned<ProgramHeaderTable>): Vec<AddressRange> {
  const headersEnd = computeHeadersEnd(table);
  const required = pinned(new Vec<AddressRange>());
  for (const header of table.headers.all()) {
    if (header.pType === PT_NULL || header.pType === PT_BUN_RESERVED || header.pType === PT_PHDR) continue;
    const size = header.pType === PT_LOAD ? saturatingSubU64(headersEnd, header.pOffset) : header.pFilesz;
    required.push(AddressRange.fromSize(header.pVaddr, size));
  }
  for (const section of readSectionHeaders(elf, ehdr).all()) {
    const section2 = pinned(section.copy());
    const isMappedFromFile = (section2.shFlags & SHF_ALLOC) !== 0n && section2.shType !== SHT_NOBITS && section2.shSize > 0n;
    if (isMappedFromFile && section2.shType !== SHT_PROGBITS) required.push(AddressRange.fromSize(section2.shAddr, section2.shSize));
  }
  return mergeRanges(required);
}

function findCuttableSpans(elf: Bytes, ehdr: Pinned<Elf64Ehdr>, table: Pinned<ProgramHeaderTable>): Vec<[AddressRange, [usize, usize]]> {
  const required = pinned(findRequiredRanges(elf, ehdr, table));
  const spans = pinned(new Vec<[AddressRange, [usize, usize]]>());
  for (const load of table.headers.all()) {
    if (load.pType !== PT_LOAD || load.pFilesz === 0n || (load.pFlags & PF_W) !== 0) continue;
    const addresses = AddressRange.fromSize(load.pVaddr, load.pFilesz);
    const mappedEnd = AddressRange.fromSize(load.pVaddr, load.pMemsz).end;
    const savedAtEnds = (span: AddressRange): [usize, usize] => [bitOf(span.start === addresses.start), bitOf(span.end === mappedEnd)];
    for (const item of subtractCuts(addresses, required.all()).all()) spans.push([item, savedAtEnds(item)]);
  }
  return spans.moved();
}

function findImageEnd(headers: Lasting<Elf64Phdr[]>): u64 {
  let imageEnd: u64 = 0n;
  for (const header of headers) {
    if (header.pType === PT_LOAD || header.pType === PT_BUN_RESERVED) {
      const addresses = AddressRange.fromSize(header.pVaddr, header.pMemsz);
      imageEnd = maxU64(imageEnd, addresses.end);
    }
  }
  return imageEnd;
}

function createReservedHeader(imageEnd: u64, alignment: u64): Elf64Phdr {
  const address = checkedNextMultipleOfU64(imageEnd, alignment);
  if (address === null) throw new ThrownImageError(ImageError.MalformedHeaders);
  return new Elf64Phdr(
    /* pType */ PT_BUN_RESERVED,
    /* pFlags */ 0,
    /* pOffset */ 0n,
    /* pVaddr */ address,
    /* pPaddr */ address,
    /* pFilesz */ 0n,
    /* pMemsz */ 0n,
    /* pAlign */ alignment,
  );
}

function createNullSectionHeader(): Pinned<Elf64Shdr> {
  return readStruct(zeros(64));
}

function findFileRange(headers: Lasting<Elf64Phdr[]>, cut: AddressRange): [u64, u64] {
  for (const load of headers) {
    if (load.pType !== PT_LOAD) continue;
    if (!AddressRange.fromSize(load.pVaddr, load.pFilesz).contains(cut)) continue;
    if ((load.pFlags & PF_W) !== 0) throw new ThrownImageError(ImageError.CutInWritableSegment);
    const start = computeFileOffset(load.pOffset, load.pVaddr, cut.start);
    const end = computeFileOffset(load.pOffset, load.pVaddr, cut.end);
    return [start, end];
  }
  throw new ThrownImageError(ImageError.CutNotFileBacked);
}

function findRemovedFileRanges(table: Pinned<ProgramHeaderTable>, cuts: Lasting<AddressRange[]>, fileSize: u64): RemovedFileRanges {
  const headersEnd = computeHeadersEnd(table);
  const ranges = pinned(roomy<[u64, u64]>(cuts.length));
  for (const cut of cuts) {
    const [start, end] = findFileRange(table.headers.all(), cut);
    if (end > fileSize) throw new ThrownImageError(ImageError.MalformedHeaders);
    if (start < headersEnd) throw new ThrownImageError(ImageError.CutHoldsHeaders);
    ranges.push([start, end]);
  }
  return RemovedFileRanges.new(ranges);
}

function readSectionHeaders(elf: Bytes, ehdr: Pinned<Elf64Ehdr>): Vec<Pinned<Elf64Shdr>> {
  const size: u64 = u64(ehdr.eShnum) * u64(SECTION_HEADER_SIZE);
  const table = bytesAt(elf, ehdr.eShoff, size);
  if (table === null) throw new ThrownImageError(ImageError.MalformedHeaders);
  const count = Math.trunc(table.length / 64);
  const all = pinned(new Vec<Pinned<Elf64Shdr>>());
  all.reserve(count);
  for (let i = 0; i < count; i++) all.push(readStruct(table.subarray(i * 64, (i + 1) * 64)));
  return all.moved();
}

/** `false`: the program header table has no room, and the file is as it was. */
export function reservePayloadSegments(elf: Bytes): boolean {
  const ehdr = readHeader(elf);
  const table = ProgramHeaderTable.read(elf, ehdr);
  if (table.headers.all().some(x => x.pType === PT_BUN_RESERVED || x.pType === PT_BUN_PAYLOAD)) return true;
  table.headers.retain(header => header.pType !== PT_NULL);
  const freeHeaders = Math.max(table.capacity - table.headers.length, 0);
  if (freeHeaders === 0) return false;
  const imageEnd = findImageEnd(table.headers.all());
  const alignment = ElfFile.pageSize(ehdr);
  const end = Math.min(PAYLOAD_SEGMENT_COUNT, freeHeaders);
  for (let i = 0; i < end; i++) table.insertByAddress(createReservedHeader(imageEnd, alignment));
  table.write(elf);
  return true;
}

class SectionTable implements Value {
  constructor(
    readonly headers: Pinned<Vec<Pinned<Elf64Shdr>>>,
    readonly previousExtent: [usize, usize],
  ) {}
}

function writeSectionTable(elf: ImageBytes, table: SectionTable): void {
  const previousExtent = table.previousExtent;
  if (previousExtent[1] === elf.deref().length) {
    elf.truncate(previousExtent[0]);
  } else {
    const all = elf.derefMut();
    const [from, to] = previousExtent;
    all.fill(0, from, to);
  }
  const offset = usizeOf(alignUp(u64(elf.deref().length), SECTION_TABLE_ALIGNMENT));
  elf.grow(offset + table.headers.length * SECTION_HEADER_SIZE);
  const all = elf.derefMut();
  const length = all.length - offset;
  const units = all.subarray(offset);
  const count = Math.trunc(length / 64);
  const elf64_Shdrs = table.headers.all();
  const count2 = Math.min(count, elf64_Shdrs.length);
  for (let i = 0; i < count2; i++) {
    const entry = units.subarray(i * 64, (i + 1) * 64);
    const header = elf64_Shdrs[i];
    writeStruct3(entry, header);
  }
  const ehdr = readEhdr(elf.deref());
  ehdr.eShoff = u64(offset);
  ehdr.eShnum = table.headers.length & 0xffff;
  writeStruct3(elf.derefMut(), ehdr);
}

class Removal implements Value {
  constructor(
    readonly cuts: Lasting<AddressRange[]>,
    readonly fileRanges: RemovedFileRanges,
    readonly alignment: u64,
  ) {}

  computeMovedOffset(offset: u64, size: u64): u64 {
    "use inline";
    if (this.fileRanges.intersects(offset, saturatingAddU64(offset, size))) throw new ThrownImageError(ImageError.MalformedHeaders);
    return this.fileRanges.movedFloor(offset);
  }

  updateProgramHeaders(headers: Lasting<Elf64Phdr[]>): Vec<Elf64Phdr> {
    const updated = pinned(roomy<Elf64Phdr>(headers.length + this.cuts.length + PAYLOAD_SEGMENT_COUNT));
    const payload = findPayloadHeaders(headers) ?? [0, 0];
    for (let header = 0; header < headers.length; header++) {
      const headersHeader = headers[header];
      if (!(
        headersHeader.pType !== PT_BUN_RESERVED && (headersHeader.pType === PT_NULL ? header >= payload[0] && header < payload[1] : true)
      ))
        continue;
      if (headersHeader.pType === PT_LOAD) {
        updated.add(this.splitLoadSegment(headersHeader).all());
      } else if (headersHeader.pType === PT_NULL || headersHeader.pType === PT_PHDR) {
        updated.push(headersHeader);
      } else {
        let pOffset: u64;
        try {
          pOffset = this.computeMovedOffset(headersHeader.pOffset, headersHeader.pFilesz);
        } catch (e) {
          if (!(e instanceof ThrownImageError)) throw e;
          throw new ThrownImageError(ImageError.CutHoldsHeaders);
        }
        updated.push(
          new Elf64Phdr(
            headersHeader.pType,
            headersHeader.pFlags,
            pOffset,
            headersHeader.pVaddr,
            headersHeader.pPaddr,
            headersHeader.pFilesz,
            headersHeader.pMemsz,
            headersHeader.pAlign,
          ),
        );
      }
    }
    return updated.moved();
  }

  splitLoadSegment(load: Elf64Phdr): Vec<Elf64Phdr> {
    const addresses = AddressRange.fromSize(load.pVaddr, load.pMemsz);
    const fileBackedEnd = AddressRange.fromSize(load.pVaddr, load.pFilesz).end;
    const all = subtractCuts(addresses, this.cuts).all();
    const vec = pinned(new Vec<Elf64Phdr>());
    vec.reserve(all.length);
    for (const item of all) {
      const offset = computeFileOffset(load.pOffset, load.pVaddr, item.start);
      const pFilesz = saturatingSubU64(minU64(item.end, fileBackedEnd), item.start);
      let header: Elf64Phdr = new Elf64Phdr(
        load.pType,
        load.pFlags,
        this.computeMovedOffset(offset, pFilesz),
        /* pVaddr */ item.start,
        wrapU64(load.pPaddr + wrapU64(item.start - load.pVaddr)),
        pFilesz,
        /* pMemsz */ item.len(),
        load.pAlign,
      );
      if (!isCongruent(header, header.pAlign)) header = header.withPAlign(this.alignment);
      vec.push(header);
    }
    return vec.moved();
  }

  planSectionTable(elf: Bytes, ehdr: Pinned<Elf64Ehdr>): SectionTable {
    if (!hasSectionHeaders(ehdr)) throw new ThrownImageError(ImageError.SectionCannotBeSplit);
    const sections = pinned(readSectionHeaders(elf, ehdr));
    const size = sections.length * SECTION_HEADER_SIZE;
    const start = usizeOf(this.computeMovedOffset(ehdr.eShoff, u64(size)));
    return new SectionTable(this.updateSectionHeaders(sections.all()), [start, start + size]);
  }

  updateSectionHeaders(sections: Lasting<Pinned<Elf64Shdr>[]>): Vec<Pinned<Elf64Shdr>> {
    const updated = pinned(roomy<Pinned<Elf64Shdr>>(sections.length + this.cuts.length));
    const laterPieces = pinned(new Vec<Pinned<Elf64Shdr>>());
    for (const section of sections) {
      const hasFileBytes = section.shType !== SHT_NOBITS && section.shSize > 0n;
      if (section.shType === SHT_NULL) {
        updated.push(section.copy());
      } else if (hasFileBytes && (section.shFlags & SHF_ALLOC) !== 0n) {
        const all = this.splitAllocatedSection(section).all();
        const vec = pinned(new Vec<Pinned<Elf64Shdr>>());
        vec.reserve(all.length);
        for (const item of all) vec.push(item.copy());
        let pieces = vec.all();
        const left = pieces;
        if (left.length > 0) pieces = subarray(left, 1);
        updated.push(left.length > 0 ? left[0] : createNullSectionHeader());
        for (const piece of pieces) laterPieces.push(piece);
      } else {
        const fileSize = hasFileBytes ? section.shSize : 0n;
        const shOffset = this.computeMovedOffset(section.shOffset, fileSize);
        updated.push(
          new Elf64Shdr(
            section.shName,
            section.shType,
            section.shFlags,
            section.shAddr,
            shOffset,
            section.shSize,
            section.shLink,
            section.shInfo,
            section.shAddralign,
            section.shEntsize,
          ),
        );
      }
    }
    for (const laterPiece of laterPieces.all()) updated.push(laterPiece.copy());
    laterPieces.length = 0;
    if (updated.length >= SHN_LORESERVE) throw new ThrownImageError(ImageError.HeaderRoomExhausted);
    return updated.moved();
  }

  splitAllocatedSection(section: Pinned<Elf64Shdr>): Vec<Pinned<Elf64Shdr>> {
    const addresses = AddressRange.fromSize(section.shAddr, section.shSize);
    const pieces = pinned(subtractCuts(addresses, this.cuts));
    if (!isSameList(pieces.all(), [addresses], (x, y) => x.equals(y)) && section.shType !== SHT_PROGBITS)
      throw new ThrownImageError(ImageError.SectionCannotBeSplit);
    const all = pieces.all();
    const vec = pinned(new Vec<Pinned<Elf64Shdr>>());
    vec.reserve(all.length);
    for (const item of all) {
      const offset = computeFileOffset(section.shOffset, section.shAddr, item.start);
      vec.push(
        new Elf64Shdr(
          section.shName,
          section.shType,
          section.shFlags,
          /* shAddr */ item.start,
          this.computeMovedOffset(offset, item.len()),
          /* shSize */ item.len(),
          section.shLink,
          section.shInfo,
          section.shAddralign,
          section.shEntsize,
        ),
      );
    }
    return vec.moved();
  }
}
