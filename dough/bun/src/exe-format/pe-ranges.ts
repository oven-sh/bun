"use on demand";
import { Buf, bytesOf32, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, startsWithText } from "../../rust/bytes.ts";
import { caught, failureOf, orderOf } from "../../rust/core.ts";
import { checkedAddU32, maxU64, usizeOf } from "../../rust/integers.ts";
import { Vec, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, int, subarray, u64, wrapU64 } from "dough";
import { u32At } from "./builtins.ts";
import { CutCapacityKind, CutModel, NoCutReason, SlotCosts } from "./cut-model.ts";
import { ThrownExeFormatErrorError, errorFromImageError, errorFromPeError, viaImageError, viaPeError } from "./error.ts";
import {
  AddressRange,
  Architecture,
  ExecutableFormat,
  ImageError,
  MappedSpan,
  ThrownImageError,
  mergeRanges,
  subtractCuts,
} from "./image.ts";
import {
  alignUp,
  readStruct_OptionalHeader64,
  readStruct_PEHeader,
  readStruct_SectionHeader,
  writeStruct,
  writeStruct_OptionalHeader64,
  writeStruct_SectionHeader,
} from "./index.ts";
import {
  BUN_SECTION_NAME,
  type DataDirectory,
  OptionalHeader64,
  PEFile,
  PEHeader,
  type PELayout,
  PeError,
  SectionHeader,
  ThrownPeError,
  alignUpU32,
} from "./pe.ts";
import { recomputePeChecksum } from "../model/exe-format/pe.ts";

const MAX_SECTIONS: usize = 96;
const SLOTS_FOR_A_CUT: usize = 2;
const MIN_CUT_ALIGNMENT: u64 = 0x1000n;
const CERTIFICATE_TABLE_ALIGNMENT: u64 = 8n;
const REMOVED_SECTION_NAME: Bytes = bytesOf(".trimmed");
const IMAGE_SCN_CNT_UNINITIALIZED_DATA: u32 = 128;
const IMAGE_SCN_MEM_WRITE: u32 = 0x80000000;
const IMAGE_FILE_MACHINE_AMD64: u16 = 34404;
const IMAGE_FILE_MACHINE_ARM64: u16 = 43620;
const IMAGE_DIRECTORY_ENTRY_SECURITY: usize = 4;
const IMAGE_DIRECTORY_ENTRY_BASERELOC: usize = 5;
const IMAGE_DIRECTORY_ENTRY_DEBUG: usize = 6;
const DEBUG_ENTRY_SIZE_OF_DATA: usize = 16;
const DEBUG_ENTRY_ADDRESS_OF_RAW_DATA: usize = 20;
const DEBUG_ENTRY_POINTER_TO_RAW_DATA: usize = 24;
const RELOCATION_BLOCK_HEADER_SIZE: usize = 8;

class Headers implements Value {
  constructor(
    readonly layout: PELayout,
    readonly fileHeader: Inline<Pinned<PEHeader>>,
    readonly optional: Inline<Pinned<OptionalHeader64>>,
    readonly sections: Inline<Pinned<Vec<Pinned<SectionHeader>>>>,
  ) {}
}

class NewSection implements Value {
  constructor(
    readonly header: Inline<Pinned<SectionHeader>>,
    /** Where each part of the data begins in the section, and where it lies in the old file. Between the parts the data is zero. */
    readonly parts: Inline<Pinned<Vec<[usize, [usize, usize]]>>>,
  ) {}
}

class RelocationBlock implements Value {
  constructor(
    readonly pageAddress: u32,
    readonly size: usize,
  ) {}
}

export function architecture(pe: Bytes): Architecture {
  const via$exeFormatErrorErrorFromPeError$ThrownPeError2: Pinned<Headers> = viaPeError(() => readHeaders(pe));
  if (via$exeFormatErrorErrorFromPeError$ThrownPeError2.fileHeader.machine === IMAGE_FILE_MACHINE_AMD64) return Architecture.X86_64;
  if (via$exeFormatErrorErrorFromPeError$ThrownPeError2.fileHeader.machine === IMAGE_FILE_MACHINE_ARM64) return Architecture.Aarch64;
  throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.UnrecognizedExecutable));
}

export function mappedSpans(pe: Bytes): Vec<MappedSpan> {
  const all = viaPeError(() => readHeaders(pe)).sections.all();
  const vec = pinned(new Vec<MappedSpan>());
  for (const item of all) {
    if (item.sizeOfRawData <= 0) continue;
    vec.push(new MappedSpan(mappedAddresses(item), u64(item.pointerToRawData)));
  }
  return vec.moved();
}

export function cutModel(pe: Bytes): Pinned<CutModel> {
  const headers = caught(() => readHeaders(pe), ThrownPeError);
  if (!!(headers instanceof ThrownPeError))
    return CutModel.withoutCuts(ExecutableFormat.Pe, MIN_CUT_ALIGNMENT, NoCutReason.HeadersUnreadable);
  const sectionAlignment = u64(headers.optional.sectionAlignment);
  const alignment = maxU64(sectionAlignment, MIN_CUT_ALIGNMENT);
  const result2 = failureOf(() => peRangesCheck(pe, headers), ThrownExeFormatErrorError);
  if (!(!(result2 instanceof ThrownExeFormatErrorError) && headers.sections.length > 0))
    return CutModel.withoutCuts(ExecutableFormat.Pe, alignment, NoCutReason.HeadersUnreadable);
  const first = headers.sections.room[0];
  const spans = caught((): Pinned<Vec<[AddressRange, [usize, usize]]>> => findCuttableSpans(pe, headers), ThrownExeFormatErrorError);
  if (!!(spans instanceof ThrownExeFormatErrorError))
    return CutModel.withoutCuts(ExecutableFormat.Pe, alignment, NoCutReason.HeadersUnreadable);
  const all = spans.all();
  const cuttableSpans = pinned(new Vec<AddressRange>());
  const savedAtEnds = pinned(new Vec<[usize, usize]>());
  for (const item of all) {
    cuttableSpans.push(item[0]);
    savedAtEnds.push(item[1]);
  }
  const tableOffset = headers.layout.sectionHeadersOffset;
  const headerRoom = Math.max(first.virtualAddress - tableOffset, 0);
  const slots = Math.trunc(headerRoom / 40);
  const occupiedSlots = headers.sections.length + slotsKeptForAProgram(headers.sections.all());
  const freeSlots = Math.max(Math.min(MAX_SECTIONS, slots) - occupiedSlots, 0);
  // A cut that touches a hole takes no slot.
  const hasHoles = headers.sections.all().some(x => isHole(x));
  if (freeSlots < SLOTS_FOR_A_CUT && !hasHoles)
    return CutModel.withoutCuts(ExecutableFormat.Pe, alignment, NoCutReason.HeaderRoomExhausted);
  return new CutModel(
    alignment,
    { kind: CutCapacityKind.Cuts, value: Math.trunc(freeSlots / SLOTS_FOR_A_CUT) },
    cuttableSpans.moved(),
    /* spansCutOnlyAtEnd */ new Vec<AddressRange>(),
    new SlotCosts(freeSlots, SLOTS_FOR_A_CUT, savedAtEnds),
  );
}

export function removeRanges(pe: Pinned<Buf>, cuts: Lasting<AddressRange[]>): void {
  const layout = viaPeError(() => PEFile.layoutOf(pe.bytes()));
  const file = PEFile.fromLayout(pinned(pe.taken()), layout);
  const result = failureOf(() => removeRangesIn(file, cuts), ThrownExeFormatErrorError);
  pe.become(pinned(file.data.taken()));
  if (result instanceof ThrownExeFormatErrorError) throw result;
}

/** Lays the data of the sections anew, behind a table that has a free slot. The table ends in front of the address of the first section. */
export function makeRoomForASectionHeader(file: Pinned<PEFile>): void {
  removeRangesIn(file, []);
}

/**
 * The holes that an earlier cut has left are zeros in the file again, each in the section that it was cut out of, and their slots
 * in the table are free. A hole that holds any of `stayCut`, which is ascending, stays.
 */
export function fillHoles(pe: Pinned<Buf>, stayCut: Lasting<AddressRange[]>): void {
  const layout = viaPeError(() => PEFile.layoutOf(pe.bytes()));
  const file = PEFile.fromLayout(pinned(pe.taken()), layout);
  const result = failureOf(() => fillHolesIn(file, stayCut), ThrownExeFormatErrorError);
  pe.become(pinned(file.data.taken()));
  if (result instanceof ThrownExeFormatErrorError) throw result;
}

function fillHolesIn(file: Pinned<PEFile>, stayCut: Lasting<AddressRange[]>): void {
  const headers = readCheckedHeaders(file);
  if (!headers.sections.all().some(x => isHole(x))) return;
  const pieces = pinned(createNewSections(headers, []));
  const alignment = headers.optional.sectionAlignment;
  const newSections = pinned(joinPiecesOverHoles(pieces, alignment, stayCut));
  writeSections(file, headers, newSections);
}

function removeRangesIn(file: Pinned<PEFile>, cuts: Lasting<AddressRange[]>): void {
  const headers = readCheckedHeaders(file);
  checkCuts(file.data.bytes(), headers, cuts);
  const newSections = pinned(createNewSections(headers, cuts));
  viaPeError(() => removeRelocationBlocks(file.data.bytes(), headers, cuts));
  writeSections(file, headers, newSections);
}

function readCheckedHeaders(file: Pinned<PEFile>): Pinned<Headers> {
  viaPeError(() => file.stripAuthenticode());
  const headers = viaPeError(() => readHeaders(file.data.bytes()));
  peRangesCheck(file.data.bytes(), headers);
  return headers;
}

function writeSections(file: Pinned<PEFile>, headers: Pinned<Headers>, newSections: Pinned<Vec<Pinned<NewSection>>>): void {
  const bytes = pinned(writeImage(file.data.bytes(), headers, newSections.all()));
  viaImageError(() => updateDebugDirectory(bytes.bytes(), headers, newSections.all()));
  file.data.become(bytes);
  file.numSections = newSections.length & 0xffff;
  viaPeError(() => recomputePeChecksum(file));
}

function readHeaders(pe: Bytes): Pinned<Headers> {
  const layout = PEFile.layoutOf(pe);
  const struct = readStruct_PEHeader(pe.subarray(layout.peHeaderOffset));
  const struct2 = readStruct_OptionalHeader64(pe.subarray(layout.optionalHeaderOffset));
  const from = layout.sectionHeadersOffset;
  const length = pe.length - from;
  const units = pe.subarray(from);
  const count = Math.trunc(length / 40);
  const count2 = Math.min(count, layout.numSections);
  const all = pinned(new Vec<Pinned<SectionHeader>>());
  all.reserve(count2);
  for (let i = 0; i < count2; i++) all.push(readStruct_SectionHeader(units.subarray(i * 40, (i + 1) * 40)));
  return new Headers(layout, /* fileHeader */ struct.moved(), /* optional */ struct2.moved(), /* sections */ all.moved());
}

function writeU32At(bytes: Bytes, offset: usize, value: u32): void {
  bytes.set(bytesOf32(value), offset);
}

function toU32(value: u64): u32 {
  "use inline";
  if (!(value <= 0xffffffffn)) throw new ThrownPeError(PeError.Overflow);
  return int(value);
}

function effectiveVirtualSize(section: Pinned<SectionHeader>): u32 {
  "use inline";
  if (section.virtualSize === 0) return section.sizeOfRawData;
  return section.virtualSize;
}

function widenAddressRange(address: u32, size: u32): AddressRange {
  const start = u64(address);
  const end: u64 = start + u64(size);
  return new AddressRange(start, end);
}

function directoryAddresses(directory: DataDirectory): AddressRange {
  return widenAddressRange(directory.virtualAddress, directory.size);
}

function mappedAddresses(section: Pinned<SectionHeader>): AddressRange {
  "use inline";
  const size = Math.min(section.sizeOfRawData, effectiveVirtualSize(section));
  return widenAddressRange(section.virtualAddress, size);
}

function findDirectory(headers: Pinned<Headers>, index: usize): DataDirectory | null {
  "use inline";
  if (index >= headers.optional.numberOfRvaAndSizes) return null;
  if (index >= 16) return null;
  const directory = headers.optional.dataDirectories[index];
  return directory.size > 0 ? directory : null;
}

function findFileRange(headers: Pinned<Headers>, addresses: AddressRange): [usize, usize] | null {
  const section = headers.sections.all().find(item => mappedAddresses(item).contains(addresses)) ?? null;
  if (section === null) return null;
  const offset = wrapU64(addresses.start - u64(section.virtualAddress));
  const start = section.pointerToRawData + usizeOf(offset);
  return [start, start + usizeOf(addresses.len())];
}

function peRangesCheck(pe: Bytes, headers: Pinned<Headers>): void {
  if (headers.fileHeader.pointerToSymbolTable !== 0) throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.MalformedHeaders));
  checkSectionAddresses(headers);
  viaImageError(() => checkHeaderRoom(headers));
  viaImageError(() => checkFileLayout(pe.length, headers));
  viaImageError(() => collectDebugData(pe, headers));
  viaPeError(() => checkRelocationBlocks(pe, headers));
}

function checkSectionAddresses(headers: Pinned<Headers>): void {
  const alignment = headers.optional.sectionAlignment;
  let expectedAddress: u32 | null = null;
  for (const section of headers.sections.all()) {
    const address = section.virtualAddress;
    if (expectedAddress !== null && expectedAddress !== address)
      throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.MalformedHeaders));
    const size: u32 = viaPeError(() => alignUpU32(Math.max(effectiveVirtualSize(section), 1), alignment));
    try {
      const checkedAddU322 = checkedAddU32(address, size);
      if (checkedAddU322 === null) throw new ThrownPeError(PeError.Overflow);
      expectedAddress = checkedAddU322;
    } catch (e) {
      if (!(e instanceof ThrownPeError)) throw e;
      throw new ThrownExeFormatErrorError(errorFromPeError(e.error));
    }
  }
}

function checkHeaderRoom(headers: Pinned<Headers>): void {
  if (headers.sections.length === 0) return;
  const first = headers.sections.room[0];
  const roomEnd = first.virtualAddress;
  if (!(roomEnd % headers.optional.fileAlignment === 0) || headers.optional.sizeOfHeaders > roomEnd)
    throw new ThrownImageError(ImageError.MalformedHeaders);
}

function checkFileLayout(fileSize: usize, headers: Pinned<Headers>): void {
  let rawDataEnd: u64 = 0n;
  for (const section of headers.sections.all()) {
    if (section.sizeOfRawData === 0) continue;
    const start = u64(section.pointerToRawData);
    if (start < rawDataEnd) throw new ThrownImageError(ImageError.MalformedHeaders);
    rawDataEnd = start + u64(section.sizeOfRawData);
  }
  const certificateTable = headers.optional.dataDirectories[IMAGE_DIRECTORY_ENTRY_SECURITY];
  const certificateStart = u64(certificateTable.virtualAddress);
  const certificateEnd: u64 = certificateStart + u64(certificateTable.size);
  let expectedSize: u64;
  if (certificateStart === 0n || certificateEnd === certificateStart) expectedSize = rawDataEnd;
  else if (certificateStart === rawDataEnd) expectedSize = alignUp(certificateEnd, CERTIFICATE_TABLE_ALIGNMENT);
  else throw new ThrownImageError(ImageError.MalformedHeaders);
  if (u64(fileSize) !== expectedSize) throw new ThrownImageError(ImageError.MalformedHeaders);
}

function collectDebugData(pe: Bytes, headers: Pinned<Headers>): Vec<AddressRange> {
  const directory = findDirectory(headers, IMAGE_DIRECTORY_ENTRY_DEBUG);
  if (directory === null) return new Vec<AddressRange>();
  const extent = findFileRange(headers, directoryAddresses(directory));
  if (extent === null) throw new ThrownImageError(ImageError.MalformedHeaders);
  const ranges = pinned(new Vec<AddressRange>());
  const [from, to] = extent;
  const length = to - from;
  const units = pe.subarray(from, to);
  const count = Math.trunc(length / 28);
  for (let i = 0; i < count; i++) {
    const entry = units.subarray(i * 28, (i + 1) * 28);
    const size = u32At(entry, DEBUG_ENTRY_SIZE_OF_DATA);
    if (size === 0) continue;
    const address = u32At(entry, DEBUG_ENTRY_ADDRESS_OF_RAW_DATA);
    const data = widenAddressRange(address, size);
    if (address === 0 || findFileRange(headers, data) === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    ranges.push(data);
  }
  return ranges.moved();
}

function overlapsCut(range: AddressRange, cuts: Lasting<AddressRange[]>): boolean {
  "use inline";
  const index = partitionPoint(cuts, 0, cuts.length, cut => cut.end <= range.start);
  return index < cuts.length && cuts[index].start < range.end;
}

function isAddressInCut(address: u32, cuts: Lasting<AddressRange[]>): boolean {
  return overlapsCut(widenAddressRange(address, 1), cuts);
}

function findRequiredRanges(pe: Bytes, headers: Pinned<Headers>): Vec<AddressRange> {
  const required: Pinned<Vec<AddressRange>> = viaImageError(() => collectDebugData(pe, headers));
  required.push(widenAddressRange(headers.optional.addressOfEntryPoint, 1));
  for (let index = 0; index < 16; index++) {
    if (index === IMAGE_DIRECTORY_ENTRY_SECURITY) continue;
    const directory = findDirectory(headers, index);
    if (directory !== null) required.push(directoryAddresses(directory));
  }
  return required.moved();
}

function isHole(section: Pinned<SectionHeader>): boolean {
  "use inline";
  return isSame(section.name, REMOVED_SECTION_NAME) && section.sizeOfRawData === 0;
}

/**
 * Each span with the slots that a cut saves which begins where the span begins, and one which ends where it ends: at an end of
 * its section no piece is left on that side, and a hole that lies there takes the cut in.
 */
function findCuttableSpans(pe: Bytes, headers: Pinned<Headers>): Vec<[AddressRange, [usize, usize]]> {
  const required = pinned(mergeRanges(findRequiredRanges(pe, headers)));
  const sections = headers.sections;
  const alignment = headers.optional.sectionAlignment;
  const spans = pinned(new Vec<[AddressRange, [usize, usize]]>());
  const all = sections.all();
  for (let index = 0; index < all.length; index++) {
    const section = all[index];
    if (!canBeCut(section)) continue;
    const mapped = mappedAddresses(section);
    const via$exeFormatErrorErrorFromPeError$ThrownPeError2: u32 = viaPeError(() => alignUpU32(effectiveVirtualSize(section), alignment));
    const pages = u64(via$exeFormatErrorErrorFromPeError$ThrownPeError2);
    const isHoleAt = (index: usize | null): boolean => {
      const section = index !== null ? (index < sections.length ? sections.room[index] : null) : null;
      return section !== null && isHole(section);
    };
    const savedAtStart = 1 + bitOf(isHoleAt(index >= 1 ? index - 1 : null));
    const savedAtEnd = 1 + bitOf(isHoleAt(index + 1));
    for (const span of subtractCuts(mapped, required.all()).all()) {
      const beginsSection = span.start === mapped.start;
      const endsSection = span.end === wrapU64(mapped.start + pages);
      spans.push([span, [bitOf(beginsSection) * savedAtStart, bitOf(endsSection) * savedAtEnd]]);
    }
  }
  return spans.moved();
}

function joinHolesThatTouch(sections: Pinned<Vec<Pinned<NewSection>>>): void {
  sections.dedupAt((i, k) => {
    const next = sections.room[i];
    const previous = sections.room[k];
    const touch =
      isHole(previous.header) &&
      isHole(next.header) &&
      (previous.header.virtualAddress + previous.header.virtualSize) >>> 0 === next.header.virtualAddress;
    if (touch) previous.header.virtualSize = (previous.header.virtualSize + next.header.virtualSize) >>> 0;
    return touch;
  });
}

function canBeCut(section: Pinned<SectionHeader>): boolean {
  "use inline";
  return section.sizeOfRawData > 0 && (section.characteristics & IMAGE_SCN_MEM_WRITE) === 0;
}

function arePiecesOfOneSection(first: Pinned<SectionHeader>, second: Pinned<SectionHeader>): boolean {
  "use inline";
  return isSame(first.name, second.name) && first.characteristics === second.characteristics;
}

/** A cut begins at a multiple of the alignment, so what it leaves in front of it ends there. */
function canEndAtACut(section: Pinned<SectionHeader>, alignment: u32): boolean {
  "use inline";
  return canBeCut(section) && section.virtualSize % alignment === 0;
}

/** What is found by its name is read from where it begins. */
function isFoundByName(section: Pinned<SectionHeader>): boolean {
  return startsWithText(section.name, ".bun");
}

function takeIn(section: Pinned<NewSection>, next: Pinned<NewSection>): void {
  const offset = (next.header.virtualAddress - section.header.virtualAddress) >>> 0;
  section.header.virtualSize = (offset + effectiveVirtualSize(next.header)) >>> 0;
  section.header.sizeOfRawData = (offset + next.header.sizeOfRawData) >>> 0;
  for (const part of next.parts.all()) section.parts.push([offset + part[0], part[1]]);
}

/**
 * A hole between two pieces of one section goes back to that section. One in front of a piece, behind a section that ends where no
 * cut begins, goes to the section of that piece as its beginning. Of any other hole the table does not say whose it is, and it stays.
 */
function joinPiecesOverHoles(
  pieces: Pinned<Vec<Pinned<NewSection>>>,
  alignment: u32,
  stayCut: Lasting<AddressRange[]>,
): Vec<Pinned<NewSection>> {
  const canBeFilled = (hole: Pinned<SectionHeader>): boolean => {
    const addresses = widenAddressRange(hole.virtualAddress, hole.virtualSize);
    return isHole(hole) && !overlapsCut(addresses, stayCut);
  };
  const joined = pinned(roomy<Pinned<NewSection>>(pieces.length));
  for (const piece of pieces.all()) {
    const isBehindHole = joined.length > 0 && canBeFilled(joined.room[joined.length - 1].header);
    if (!isBehindHole || !canBeCut(piece.header)) {
      joined.push(piece);
      continue;
    }
    const inFront = joined.length >= 2 ? joined.room[joined.length - 2].header : null;
    const isInside = inFront !== null && canBeCut(inFront) && arePiecesOfOneSection(inFront, piece.header);
    const isBeginning = !isFoundByName(piece.header) && !(inFront !== null && canEndAtACut(inFront, alignment));
    if (!isInside && !isBeginning) {
      joined.push(piece);
      continue;
    }
    if (joined.length === 0) continue;
    const hole = joined.pop();
    if (!isInside)
      joined.push(
        new NewSection(
          new SectionHeader(
            piece.header.name.slice(),
            /* virtualSize */ 0,
            hole.header.virtualAddress,
            /* sizeOfRawData */ 0,
            piece.header.pointerToRawData,
            piece.header.pointerToRelocations,
            piece.header.pointerToLineNumbers,
            piece.header.numberOfRelocations,
            piece.header.numberOfLineNumbers,
            piece.header.characteristics,
          ),
          new Vec<[usize, [usize, usize]]>(),
        ),
      );
    const last = joined.length - 1;
    if (joined.length > 0) {
      const section = joined.room[last];
      takeIn(section, piece);
    }
  }
  return joined.moved();
}

function checkCuts(pe: Bytes, headers: Pinned<Headers>, cuts: Lasting<AddressRange[]>): void {
  const required = pinned(findRequiredRanges(pe, headers));
  if (required.all().some(x => overlapsCut(x, cuts))) throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.CutHoldsHeaders));
}

function createNewSections(headers: Pinned<Headers>, cuts: Lasting<AddressRange[]>): Vec<Pinned<NewSection>> {
  const fileAlignment = headers.optional.fileAlignment;
  const newSections = pinned(roomy<Pinned<NewSection>>(headers.sections.length + 2 * cuts.length));
  for (const section of headers.sections.all()) {
    const range = widenAddressRange(section.virtualAddress, effectiveVirtualSize(section));
    const firstCut = partitionPoint(cuts, 0, cuts.length, cut => cut.end <= range.start);
    const cutCount = partitionPoint(cuts, firstCut, cuts.length, cut => cut.start < range.end);
    const sectionCuts = subarray(cuts, firstCut, firstCut + cutCount);
    if (sectionCuts.length === 0) {
      const start = section.pointerToRawData;
      newSections.push(new NewSection(section.copy(), vecOf([[0, [start, start + section.sizeOfRawData]]])));
      continue;
    }
    const firstNewSection = newSections.length;
    for (const piece of subtractCuts(range, sectionCuts).all()) newSections.push(createRetainedPiece(section, piece, fileAlignment));
    for (const cut of sectionCuts) newSections.push(createRemovedSection(cut));
    sortPart(newSections.room, firstNewSection, newSections.length, (x, y) => orderOf(x.header.virtualAddress, y.header.virtualAddress));
  }
  joinHolesThatTouch(newSections);
  if (newSections.length + slotsKeptForAProgram(headers.sections.all()) > MAX_SECTIONS)
    throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.TooManyCuts));
  return newSections.moved();
}

function createRetainedPiece(section: Pinned<SectionHeader>, piece: AddressRange, fileAlignment: u32): Pinned<NewSection> {
  const address: u32 = viaPeError(() => toU32(piece.start));
  const size: u32 = viaPeError(() => toU32(piece.len()));
  const sectionOffset = (address - section.virtualAddress) >>> 0;
  const remainingRawSize = Math.max(section.sizeOfRawData - sectionOffset, 0);
  const via$exeFormatErrorErrorFromPeError$ThrownPeError2: u32 = viaPeError(() => alignUpU32(size, fileAlignment));
  const rawSize = Math.min(remainingRawSize, via$exeFormatErrorErrorFromPeError$ThrownPeError2);
  const start = section.pointerToRawData + sectionOffset;
  return new NewSection(
    new SectionHeader(
      section.name.slice(),
      size,
      address,
      /* sizeOfRawData */ rawSize,
      section.pointerToRawData,
      section.pointerToRelocations,
      section.pointerToLineNumbers,
      section.numberOfRelocations,
      section.numberOfLineNumbers,
      section.characteristics,
    ),
    vecOf([[0, [start, start + rawSize]]]),
  );
}

function createRemovedSection(cut: AddressRange): Pinned<NewSection> {
  const virtualSize: u32 = viaPeError(() => toU32(cut.len()));
  const virtualAddress: u32 = viaPeError(() => toU32(cut.start));
  const base = readStruct_SectionHeader(zeros(40));
  return new NewSection(
    new SectionHeader(
      REMOVED_SECTION_NAME.slice(),
      virtualSize,
      virtualAddress,
      base.sizeOfRawData,
      base.pointerToRawData,
      base.pointerToRelocations,
      base.pointerToLineNumbers,
      base.numberOfRelocations,
      base.numberOfLineNumbers,
      /* characteristics */ IMAGE_SCN_CNT_UNINITIALIZED_DATA,
    ),
    new Vec<[usize, [usize, usize]]>(),
  );
}

function findRelocationFileRange(headers: Pinned<Headers>): [usize, usize] | null {
  const directory = findDirectory(headers, IMAGE_DIRECTORY_ENTRY_BASERELOC);
  if (directory === null) return null;
  const fileRange = findFileRange(headers, directoryAddresses(directory));
  if (fileRange === null) throw new ThrownPeError(PeError.InvalidPEFile);
  return fileRange;
}

function readRelocationBlock(blocks: Bytes, offset: usize): RelocationBlock {
  const remaining = blocks.length - offset;
  if (remaining < RELOCATION_BLOCK_HEADER_SIZE) throw new ThrownPeError(PeError.InvalidPEFile);
  const pageAddress = u32At(blocks, offset);
  const size = u32At(blocks, offset + 4);
  const isValidSize = size >= RELOCATION_BLOCK_HEADER_SIZE && size % 4 === 0 && size <= remaining;
  if (!isValidSize) throw new ThrownPeError(PeError.InvalidPEFile);
  return new RelocationBlock(pageAddress, size);
}

function checkRelocationBlocks(pe: Bytes, headers: Pinned<Headers>): void {
  const extent = findRelocationFileRange(headers);
  if (extent === null) return;
  const blocks = pe.subarray(extent[0], extent[1]);
  let offset: usize = 0;
  while (offset < blocks.length) {
    const more = readRelocationBlock(blocks, offset).size;
    offset += more;
  }
}

function removeRelocationBlocks(pe: Bytes, headers: Pinned<Headers>, cuts: Lasting<AddressRange[]>): void {
  const extent = findRelocationFileRange(headers);
  if (extent === null) return;
  const retainedSize = compactRelocationBlocks(pe.subarray(extent[0], extent[1]), cuts);
  headers.optional.dataDirectories[IMAGE_DIRECTORY_ENTRY_BASERELOC] = headers.optional.dataDirectories[
    IMAGE_DIRECTORY_ENTRY_BASERELOC
  ].withSize(retainedSize >>> 0);
}

function compactRelocationBlocks(blocks: Bytes, cuts: Lasting<AddressRange[]>): usize {
  let readOffset: usize = 0;
  let writeOffset: usize = 0;
  while (readOffset < blocks.length) {
    const block = readRelocationBlock(blocks, readOffset);
    if (!isAddressInCut(block.pageAddress, cuts)) {
      blocks.copyWithin(writeOffset, readOffset, readOffset + block.size);
      writeOffset += block.size;
    }
    readOffset += block.size;
  }
  blocks.fill(0, writeOffset, blocks.length);
  return writeOffset;
}

function slotsKeptForAProgram(sections: Lasting<Pinned<SectionHeader>[]>): usize {
  "use inline";
  return bitOf(!sections.some(x => isSame(x.name, BUN_SECTION_NAME)));
}

function computeSizeOfHeaders(headers: Pinned<Headers>, sectionCount: usize): u32 {
  const slotCount = sectionCount + slotsKeptForAProgram(headers.sections.all());
  const tableSize = 40 * slotCount;
  const tableEnd: u32 = viaPeError(() => toU32(u64(headers.layout.sectionHeadersOffset + tableSize)));
  const via$exeFormatErrorErrorFromPeError$ThrownPeError2: u32 = viaPeError(() => alignUpU32(tableEnd, headers.optional.fileAlignment));
  const sizeOfHeaders = Math.max(via$exeFormatErrorErrorFromPeError$ThrownPeError2, headers.optional.sizeOfHeaders);
  if (headers.sections.length > 0) {
    const first = headers.sections.room[0];
    if (sizeOfHeaders <= first.virtualAddress) return sizeOfHeaders;
  }
  throw new ThrownExeFormatErrorError(errorFromImageError(ImageError.HeaderRoomExhausted));
}

function assignRawDataPointers(newSections: Lasting<Pinned<NewSection>[]>, sizeOfHeaders: u32, fileAlignment: u32): u32 {
  let fileEnd: u32 = sizeOfHeaders;
  for (const section of newSections) {
    const rawSize = section.header.sizeOfRawData;
    if (rawSize === 0) {
      section.header.pointerToRawData = 0;
      continue;
    }
    const start = alignUpU32(fileEnd, fileAlignment);
    section.header.pointerToRawData = start;
    const checkedAddU322 = checkedAddU32(start, rawSize);
    if (checkedAddU322 === null) throw new ThrownPeError(PeError.Overflow);
    fileEnd = checkedAddU322;
  }
  return fileEnd;
}

function writeImage(pe: Bytes, headers: Pinned<Headers>, newSections: Lasting<Pinned<NewSection>[]>): Buf {
  const layout = headers.layout;
  const fileAlignment = headers.optional.fileAlignment;
  const sizeOfHeaders = computeSizeOfHeaders(headers, newSections.length);
  const fileSize: u32 = viaPeError(() => assignRawDataPointers(newSections, sizeOfHeaders, fileAlignment));
  const bytes = pinned(Buf.filled(fileSize, 0));
  const tableOffset = layout.sectionHeadersOffset;
  bytes.room.set(pe.subarray(0, tableOffset));
  for (let index = 0; index < newSections.length; index++) {
    const section = newSections[index];
    const entryOffset = tableOffset + index * 40;
    writeStruct_SectionHeader(bytes.room.subarray(entryOffset, bytes.length), section.header);
    for (const part of section.parts.all()) {
      const pair = part[1];
      if (!!(pair[0] >= pair[1])) continue;
      const [offset, source] = part;
      const start = section.header.pointerToRawData + offset;
      bytes.room.set(pe.subarray(source[0], source[1]), start);
    }
  }
  const fileHeader = pinned(
    new PEHeader(
      headers.fileHeader.signature,
      headers.fileHeader.machine,
      /* numberOfSections */ newSections.length & 0xffff,
      headers.fileHeader.timeDateStamp,
      headers.fileHeader.pointerToSymbolTable,
      headers.fileHeader.numberOfSymbols,
      headers.fileHeader.sizeOfOptionalHeader,
      headers.fileHeader.characteristics,
    ),
  );
  writeStruct(bytes.room.subarray(layout.peHeaderOffset, bytes.length), fileHeader);
  const optional = pinned(
    new OptionalHeader64(
      headers.optional.magic,
      headers.optional.majorLinkerVersion,
      headers.optional.minorLinkerVersion,
      headers.optional.sizeOfCode,
      headers.optional.sizeOfInitializedData,
      headers.optional.sizeOfUninitializedData,
      headers.optional.addressOfEntryPoint,
      headers.optional.baseOfCode,
      headers.optional.imageBase,
      headers.optional.sectionAlignment,
      headers.optional.fileAlignment,
      headers.optional.majorOperatingSystemVersion,
      headers.optional.minorOperatingSystemVersion,
      headers.optional.majorImageVersion,
      headers.optional.minorImageVersion,
      headers.optional.majorSubsystemVersion,
      headers.optional.minorSubsystemVersion,
      headers.optional.win32VersionValue,
      headers.optional.sizeOfImage,
      sizeOfHeaders,
      headers.optional.checksum,
      headers.optional.subsystem,
      headers.optional.dllCharacteristics,
      headers.optional.sizeOfStackReserve,
      headers.optional.sizeOfStackCommit,
      headers.optional.sizeOfHeapReserve,
      headers.optional.sizeOfHeapCommit,
      headers.optional.loaderFlags,
      headers.optional.numberOfRvaAndSizes,
      headers.optional.dataDirectories.slice(),
    ),
  );
  writeStruct_OptionalHeader64(bytes.room.subarray(layout.optionalHeaderOffset, bytes.length), optional);
  return bytes.moved();
}

function fileOffsetOf(sections: Lasting<Pinned<NewSection>[]>, rva: u32): u32 | null {
  const address = widenAddressRange(rva, 1);
  let header: Pinned<SectionHeader> | null = null;
  for (const section of sections) {
    if (mappedAddresses(section.header).contains(address)) {
      header = section.header;
      break;
    }
  }
  if (header === null) return null;
  return (header.pointerToRawData + ((rva - header.virtualAddress) >>> 0)) >>> 0;
}

function updateDebugDirectory(bytes: Bytes, headers: Pinned<Headers>, sections: Lasting<Pinned<NewSection>[]>): void {
  const directory = findDirectory(headers, IMAGE_DIRECTORY_ENTRY_DEBUG);
  if (directory === null) return;
  const start = fileOffsetOf(sections, directory.virtualAddress);
  if (start === null) throw new ThrownImageError(ImageError.MalformedHeaders);
  const to = start + directory.size;
  const length = to - start;
  const units = bytes.subarray(start, to);
  const count = Math.trunc(length / 28);
  for (let i = 0; i < count; i++) {
    const entry = units.subarray(i * 28, (i + 1) * 28);
    if (u32At(entry, DEBUG_ENTRY_SIZE_OF_DATA) === 0) continue;
    const address = u32At(entry, DEBUG_ENTRY_ADDRESS_OF_RAW_DATA);
    const offset = fileOffsetOf(sections, address);
    if (offset === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    writeU32At(entry, DEBUG_ENTRY_POINTER_TO_RAW_DATA, offset);
  }
}
