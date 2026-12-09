"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { checkedAddU64, maxU64, minU64, saturatingAddU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { loadedAll } from "../../rust/pointers.ts";
import { Vec, isSameList, madeTimes, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { int, storeLatin1, subarray, u64, wrapU64 } from "dough";
import { LoadCommandIterator, loadSegmentCommand64 } from "../ahead.ts";
import { type CutCapacity, CutCapacityKind, CutModel, NoCutReason, cutCapacityFromFreeSlots } from "./cut-model.ts";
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
import {
  alignUp,
  readStruct_MachHeader64,
  readStruct_Nlist64,
  readStruct_Section64,
  readStruct_U32,
  writeStruct,
  writeStruct2,
  writeStruct4,
  writeStruct_MachHeader64,
  writeStruct_SegmentCommand64,
} from "./index.ts";
import { MachoSigner, SEG_LINKEDIT } from "./macho.ts";
import { SegmentPiece, rebuildChainedFixups } from "./macho-fixups.ts";
import {
  CODE_SIGNATURE,
  CPU_TYPE_ARM64,
  CPU_TYPE_X86_64,
  CommandKind,
  DYLD_CHAINED_FIXUPS,
  type DysymtabCommand,
  type LinkeditDataCommand,
  MH_EXECUTE,
  MH_MAGIC_64,
  N_SECT,
  N_STAB,
  SECTION_TYPE,
  SG_READ_ONLY,
  SYMTAB,
  S_16BYTE_LITERALS,
  S_4BYTE_LITERALS,
  S_8BYTE_LITERALS,
  S_CSTRING_LITERALS,
  S_GB_ZEROFILL,
  S_REGULAR,
  S_THREAD_LOCAL_ZEROFILL,
  S_ZEROFILL,
  type Section64,
  type SymtabCommand,
  commandKind,
  loadDysymtabCommand,
  loadLinkeditDataCommand,
  loadSymtabCommand,
} from "./macho-types.ts";
import type { MachHeader64, SegmentCommand64 } from "../sys/index.ts";

const CUT_ALIGNMENT: u64 = 0x4000n;
const HEADER_SIZE: usize = 32;
const SEGMENT_COMMAND_SIZE: usize = 72;
const SECTION_SIZE: usize = 80;
const SYMBOL_SIZE: usize = 16;
const BYTES_PER_CUT: usize = SEGMENT_COMMAND_SIZE + SECTION_SIZE;
const MAX_SECTIONS: usize = 255;
const FIXUPS_GROWTH_ALIGNMENT: u64 = 16n;
const SEGMENT_NAME_OFFSET: usize = 8;
const SEGMENT_NAME_SIZE: usize = 16;

class Segment implements Value {
  constructor(
    readonly command: Inline<Pinned<SegmentCommand64>>,
    readonly sections: Inline<Pinned<Vec<Pinned<Section64>>>>,
    readonly firstOrdinal: usize,
  ) {}
}

class Parsed implements Value {
  constructor(
    readonly header: MachHeader64,
    readonly commands: Inline<Pinned<Vec<[CommandKind, [usize, usize]]>>>,
    readonly segments: Inline<Pinned<Vec<Pinned<Segment>>>>,
    readonly headerRoomEnd: usize,
    readonly imageBase: u64,
    readonly linkedit: usize,
  ) {}
}

class NewSegment implements Value {
  constructor(
    readonly command: Inline<Pinned<SegmentCommand64>>,
    readonly sections: Inline<Pinned<Vec<[usize, Pinned<Section64>]>>>,
  ) {}
}

class FileOffsetMap implements Value {
  constructor(
    readonly removed: RemovedFileRanges,
    readonly oldLinkedit: [u64, u64],
    readonly oldFixupsEnd: u64,
    readonly growth: u64,
  ) {}

  moveLinkeditOffset(offset: u64): u64 {
    const moved = this.removed.moved(offset);
    const isAfterFixups = offset >= this.oldFixupsEnd;
    const growth = isAfterFixups ? this.growth : 0n;
    if (moved === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    return wrapU64(moved + growth);
  }

  remap(offset: u32): u32 {
    if (offset === 0) return 0;
    findLinkeditBlob(this.oldLinkedit, offset, 0);
    return toU32(this.moveLinkeditOffset(u64(offset)));
  }
}

class Plan implements Value {
  constructor(
    readonly map: FileOffsetMap,
    readonly oldSymbols: [usize, usize],
    readonly newOrdinals: Inline<Pinned<Vec<Pinned<Vec<[u64, u8]>>>>>,
    readonly fixups: Inline<Pinned<Buf>>,
    readonly signature: [usize, usize],
    readonly headers: Inline<Pinned<Buf>>,
  ) {}
}

export function architecture(macho: Bytes): Architecture {
  "use inline";
  const cputype = readHeader(macho).cputype;
  if (cputype === CPU_TYPE_X86_64) return Architecture.X86_64;
  if (cputype === CPU_TYPE_ARM64) return Architecture.Aarch64;
  throw new ThrownImageError(ImageError.UnrecognizedExecutable);
}

export function mappedSpans(macho: Bytes): Vec<MappedSpan> {
  const parsed = parse(macho);
  const to = parsed.linkedit;
  const all = pinned(new Vec<MappedSpan>());
  for (let i = 0; i < to; i++) {
    const segment = parsed.segments.room[i];
    const mappedSpan = new MappedSpan(fileBackedAddresses(segment.command), segment.command.fileoff);
    if (mappedSpan.addresses.isEmpty()) continue;
    all.push(mappedSpan);
  }
  return all.moved();
}

export function cutModel(macho: Bytes): Pinned<CutModel> {
  const withoutCuts = (reason: NoCutReason): Pinned<CutModel> => CutModel.withoutCuts(ExecutableFormat.MachO, CUT_ALIGNMENT, reason);
  const parsed = caught(() => parse(macho), ThrownImageError);
  if (!!(parsed instanceof ThrownImageError)) return withoutCuts(NoCutReason.HeadersUnreadable);
  const result2 = caught(() => computeCapacity(macho, parsed), ThrownImageError);
  if (!(result2 instanceof ThrownImageError) && result2.kind === CutCapacityKind.Cuts) {
    const capacity = result2 as CutCapacity;
    return new CutModel(
      CUT_ALIGNMENT,
      capacity,
      findCuttableSpans(parsed),
      /* spansCutOnlyAtEnd */ findReadOnlySegments(parsed),
      /* slotCosts */ null,
    );
  }
  if (!(result2 instanceof ThrownImageError) && result2.kind === CutCapacityKind.NoCuts) {
    const reason = result2.value;
    return withoutCuts(reason);
  }
  return withoutCuts(NoCutReason.HeadersUnreadable);
}

export function removeRanges(macho: ImageBytes, cuts: Lasting<AddressRange[]>): void {
  "use inline";
  const parsed = parse(macho.deref());
  const plan = planRemoval(macho.deref(), parsed, cuts);
  applyPlan(macho, parsed.headerRoomEnd, plan);
}

function computeCapacity(macho: Bytes, parsed: Pinned<Parsed>): CutCapacity {
  planRemoval(macho, parsed, []);
  const headerRoom = parsed.headerRoomEnd - HEADER_SIZE - parsed.header.sizeofcmds;
  const sectionCount = parsed.segments.room[parsed.linkedit].firstOrdinal - 1;
  const freeOrdinals = Math.max(MAX_SECTIONS - sectionCount, 0);
  const freeSlots = Math.min(freeOrdinals, 0 + Math.trunc(headerRoom / BYTES_PER_CUT));
  return cutCapacityFromFreeSlots(freeSlots);
}

function findCuttableSpans(parsed: Pinned<Parsed>): Vec<AddressRange> {
  const segments = subarray(parsed.segments.room, 0, parsed.linkedit);
  const headers = new AddressRange(parsed.imageBase, saturatingAddU64(parsed.imageBase, u64(parsed.headerRoomEnd)));
  const required = pinned(vecOf([headers]));
  for (const part of segments) {
    for (const section of part.sections.all()) {
      if (!(section.size > 0n && !canSplit(section))) continue;
      required.push(sectionAddresses(section));
    }
  }
  const required2 = pinned(mergeRanges(required));
  const all = pinned(new Vec<AddressRange>());
  for (const part of segments) {
    for (const item of subtractCuts(fileBackedAddresses(part.command), required2.all()).all()) all.push(item);
  }
  return all.moved();
}

/** The kernel refuses an executable that has two segments with this flag. */
function findReadOnlySegments(parsed: Pinned<Parsed>): Vec<AddressRange> {
  const to = parsed.linkedit;
  const all = pinned(new Vec<AddressRange>());
  for (let i = 0; i < to; i++) {
    const command = parsed.segments.room[i].command;
    if ((command.flags & SG_READ_ONLY) === 0) continue;
    all.push(fileBackedAddresses(command));
  }
  return all.moved();
}

function readHeader(macho: Bytes): MachHeader64 {
  if (macho.length < HEADER_SIZE || readStruct_U32(macho) !== MH_MAGIC_64) throw new ThrownImageError(ImageError.UnrecognizedExecutable);
  const header = readStruct_MachHeader64(macho);
  if (header.filetype !== MH_EXECUTE || header.sizeofcmds > macho.length - HEADER_SIZE)
    throw new ThrownImageError(ImageError.MalformedHeaders);
  return header;
}

function parse(macho: Bytes): Pinned<Parsed> {
  const header = readHeader(macho);
  const commandsEnd = HEADER_SIZE + header.sizeofcmds;
  const commands = pinned(new Vec<[CommandKind, [usize, usize]]>());
  const segments = pinned(new Vec<Pinned<Segment>>());
  const iterator = LoadCommandIterator.new(header.ncmds, macho.subarray(HEADER_SIZE, commandsEnd));
  for (let entry = iterator.next(); entry !== null; entry = iterator.next()) {
    const start = HEADER_SIZE + entry.offset;
    const to = start + entry.data.length;
    const kind = commandKind(entry.hdr.cmd);
    if (kind === CommandKind.Segment) {
      const pair: [usize, usize] = [start, to];
      const segment = readSegment(macho.subarray(pair[0], pair[1]), u64(macho.length), segments.all());
      segments.push(segment);
    }
    commands.push([kind, [start, to]]);
  }
  const headerSegment = segments.all().find(item => item.command.fileoff === 0n && item.command.filesize > 0n) ?? null;
  if (headerSegment === null) throw new ThrownImageError(ImageError.MalformedHeaders);
  const imageBase = headerSegment.command.vmaddr;
  const section_64s = headerSegment.sections.all();
  let sum = headerSegment.command.filesize;
  for (const section_642 of section_64s) {
    if (!(section_642.size > 0n && !isZeroFill(section_642))) continue;
    sum = minU64(sum, u64(section_642.offset));
  }
  const headerRoomEnd = usizeOf(sum);
  const isLinkedit = (segment: Pinned<Segment>): boolean => {
    return isSame(segment.command.segName(), SEG_LINKEDIT);
  };
  const linkedit = segments.length - 1;
  let holds: boolean = commands.length !== header.ncmds || headerRoomEnd < commandsEnd;
  if (!holds) {
    const segments2 = segments.all();
    holds = positionFrom(0, segments2.length, i => isLinkedit(segments2[i])) !== linkedit;
  }
  if (holds || segments.room[linkedit].sections.length !== 0) throw new ThrownImageError(ImageError.MalformedHeaders);
  return new Parsed(header, commands.moved(), segments.moved(), headerRoomEnd, imageBase, linkedit);
}

function readSegment(bytes: Bytes, fileSize: u64, previous: Lasting<Pinned<Segment>[]>): Pinned<Segment> {
  const command = readCommand_SegmentCommand64(bytes);
  const length = bytes.length - SEGMENT_COMMAND_SIZE;
  const units = bytes.subarray(SEGMENT_COMMAND_SIZE);
  const count = Math.trunc(length / 80);
  const rest = bytes.subarray(SEGMENT_COMMAND_SIZE + (length - (length % 80)));
  const fileEnd = checkedAddU64(command.fileoff, command.filesize);
  let fileBacked: Pinned<SegmentCommand64> | null = null;
  for (let i = previous.length - 1; i >= 0; i--) {
    const command = previous[i].command;
    if (command.filesize > 0n) {
      fileBacked = command;
      break;
    }
  }
  const minFileoff: u64 = fileBacked !== null ? wrapU64(fileBacked.fileoff + fileBacked.filesize) : 0n;
  let x: [u64, usize];
  if (previous.length > 0) {
    const segment = previous[previous.length - 1];
    const nextOrdinal = segment.firstOrdinal + segment.sections.length;
    x = [vmAddresses(segment.command).end, nextOrdinal];
  } else {
    x = [0n, 1];
  }
  const [minVmaddr, firstOrdinal] = x;
  if (
    count !== command.nsects ||
    rest.length !== 0 ||
    fileEnd === null ||
    fileEnd > fileSize ||
    checkedAddU64(command.vmaddr, command.vmsize) === null ||
    (command.filesize > command.vmsize && command.vmsize !== 0n) ||
    (command.filesize > 0n && command.fileoff < minFileoff) ||
    command.vmaddr < minVmaddr
  )
    throw new ThrownImageError(ImageError.MalformedHeaders);
  const sections = pinned(new Vec<Pinned<Section64>>());
  sections.reserve(count);
  for (let i = 0; i < count; i++) sections.push(readStruct_Section64(units.subarray(i * 80, (i + 1) * 80)));
  for (const section of sections.all()) checkSectionLayout(section, command);
  return new Segment(command.copy(), sections.moved(), firstOrdinal);
}

function checkSectionLayout(section: Pinned<Section64>, segment: Pinned<SegmentCommand64>): void {
  const addresses = AddressRange.fromSize(section.addr, section.size);
  if (!vmAddresses(segment).contains(addresses)) throw new ThrownImageError(ImageError.MalformedHeaders);
  if (addresses.isEmpty() || isZeroFill(section)) return;
  if (
    !fileBackedAddresses(segment).contains(addresses) ||
    u64(section.offset) !== wrapU64(segment.fileoff + wrapU64(section.addr - segment.vmaddr))
  )
    throw new ThrownImageError(ImageError.MalformedHeaders);
}

function vmAddresses(command: Pinned<SegmentCommand64>): AddressRange {
  return new AddressRange(command.vmaddr, wrapU64(command.vmaddr + command.vmsize));
}

function fileBackedAddresses(command: Pinned<SegmentCommand64>): AddressRange {
  return new AddressRange(command.vmaddr, wrapU64(command.vmaddr + minU64(command.filesize, command.vmsize)));
}

function sectionAddresses(section: Pinned<Section64>): AddressRange {
  return new AddressRange(section.addr, wrapU64(section.addr + section.size));
}

function isZeroFill(section: Pinned<Section64>): boolean {
  "use inline";
  const x = section.flags & SECTION_TYPE;
  if (x === S_ZEROFILL || x === S_GB_ZEROFILL || x === S_THREAD_LOCAL_ZEROFILL) return true;
  return false;
}

function canSplit(section: Pinned<Section64>): boolean {
  "use inline";
  switch (section.flags & SECTION_TYPE) {
    case S_REGULAR:
    case S_CSTRING_LITERALS:
    case S_4BYTE_LITERALS:
    case S_8BYTE_LITERALS:
    case S_16BYTE_LITERALS:
      return true;
    default:
      return false;
  }
}

function toU32(value: u64): u32 {
  "use inline";
  if (!(value <= 0xffffffffn)) throw new ThrownImageError(ImageError.MalformedHeaders);
  return int(value);
}

function readCommand_DysymtabCommand(command: Bytes): Pinned<DysymtabCommand> {
  "use inline";
  if (command.length < 80) throw new ThrownImageError(ImageError.MalformedHeaders);
  return loadedAll<Pinned<DysymtabCommand>>(command.subarray(0, 80), 80, (from, at) => loadDysymtabCommand(from, at))[0];
}

function readCommand(command: Bytes): LinkeditDataCommand {
  "use inline";
  if (command.length < 16) throw new ThrownImageError(ImageError.MalformedHeaders);
  return loadedAll<LinkeditDataCommand>(command.subarray(0, 16), 16, (from, at) => loadLinkeditDataCommand(from, at))[0];
}

function readCommand_SegmentCommand64(command: Bytes): Pinned<SegmentCommand64> {
  "use inline";
  if (command.length < 72) throw new ThrownImageError(ImageError.MalformedHeaders);
  return loadedAll<Pinned<SegmentCommand64>>(command.subarray(0, 72), 72, (from, at) => loadSegmentCommand64(from, at))[0];
}

function readCommand_SymtabCommand(command: Bytes): Pinned<SymtabCommand> {
  "use inline";
  if (command.length < 24) throw new ThrownImageError(ImageError.MalformedHeaders);
  return loadedAll<Pinned<SymtabCommand>>(command.subarray(0, 24), 24, (from, at) => loadSymtabCommand(from, at))[0];
}

function findCommand(macho: Bytes, parsed: Pinned<Parsed>, cmd: u32): LinkeditDataCommand | null {
  const all = parsed.commands.all();
  const vec = pinned(new Vec<[usize, usize]>());
  vec.reserve(all.length);
  for (const [, range] of all) vec.push(range);
  let left = vec.all();
  let range: [usize, usize] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (readStruct_U32(macho.subarray(item[0])) !== cmd) continue;
    range = item;
    break;
  }
  let found2: [usize, usize] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (readStruct_U32(macho.subarray(item[0])) !== cmd) continue;
    found2 = item;
    break;
  }
  if (found2 === null) return range !== null ? readCommand(macho.subarray(range[0], range[1])) : null;
  throw new ThrownImageError(ImageError.MalformedHeaders);
}

function findCommand_SymtabCommand(macho: Bytes, parsed: Pinned<Parsed>, cmd: u32): Pinned<SymtabCommand> | null {
  const all = parsed.commands.all();
  const vec = pinned(new Vec<[usize, usize]>());
  vec.reserve(all.length);
  for (const [, range] of all) vec.push(range);
  let left = vec.all();
  let range: [usize, usize] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (readStruct_U32(macho.subarray(item[0])) !== cmd) continue;
    range = item;
    break;
  }
  let found2: [usize, usize] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (readStruct_U32(macho.subarray(item[0])) !== cmd) continue;
    found2 = item;
    break;
  }
  if (found2 === null) return range !== null ? readCommand_SymtabCommand(macho.subarray(range[0], range[1])) : null;
  throw new ThrownImageError(ImageError.MalformedHeaders);
}

function planRemoval(macho: Bytes, parsed: Pinned<Parsed>, cuts: Lasting<AddressRange[]>): Pinned<Plan> {
  const linkeditSegment = parsed.segments.room[parsed.linkedit];
  const from = linkeditSegment.command.fileoff;
  const to = u64(macho.length);
  if (wrapU64(from + linkeditSegment.command.filesize) !== to) throw new ThrownImageError(ImageError.MalformedHeaders);
  const removed = findRemovedFileRanges(parsed, cuts);
  const pieces = pinned(roomy<Pinned<Vec<Pinned<NewSegment>>>>(parsed.segments.length));
  for (const segment of parsed.segments.all()) pieces.push(splitSegment(segment, cuts, removed));
  const newOrdinals = pinned(numberSections(linkeditSegment.firstOrdinal, pieces.all()));
  const findBlob = (cmd: u32): [usize, usize] | null => {
    const command = findCommand(macho, parsed, cmd);
    if (command === null) return null;
    return findLinkeditBlob([from, to], command.dataoff, command.datasize);
  };
  const oldFixups = findBlob(DYLD_CHAINED_FIXUPS);
  const oldSignature = findBlob(CODE_SIGNATURE);
  const table = findCommand_SymtabCommand(macho, parsed, SYMTAB);
  const oldSymbols: [usize, usize] =
    table !== null && table.nsyms > 0 ? findLinkeditBlob([from, to], table.symoff, SYMBOL_SIZE * table.nsyms) : [0, 0];
  const fixups =
    oldFixups !== null ? pinned(rebuildFixups(macho.subarray(oldFixups[0], oldFixups[1]), parsed, pieces.all())) : pinned(new Buf());
  const oldFixups2 = oldFixups ?? [macho.length, macho.length];
  const map = new FileOffsetMap(
    removed,
    /* oldLinkedit */ [from, to],
    u64(oldFixups2[1]),
    /* growth */ u64(fixups.length - Math.max(oldFixups2[1] - oldFixups2[0], 0)),
  );
  const signature = planSignature(map, oldSignature);
  const at = parsed.linkedit;
  const linkedit = pieces.room[at].room[0].command;
  linkedit.filesize = wrapU64(u64(signature[1]) - linkedit.fileoff);
  linkedit.vmsize = alignUp(linkedit.filesize, CUT_ALIGNMENT);
  const headers = pinned(writeHeaders(macho, parsed, pieces.all(), map, Math.max(signature[1] - signature[0], 0)));
  return new Plan(map, oldSymbols, newOrdinals.moved(), fixups.moved(), signature, headers.moved());
}

function findLinkeditBlob(linkedit: [u64, u64], offset: u32, size: usize): [usize, usize] {
  "use inline";
  const end: u64 = u64(offset) + u64(size);
  if (u64(offset) < linkedit[0] || end > linkedit[1]) throw new ThrownImageError(ImageError.MalformedHeaders);
  return [offset, usizeOf(end)];
}

function planSignature(map: FileOffsetMap, oldSignature: [usize, usize] | null): [usize, usize] {
  const oldFileSize = map.oldLinkedit[1];
  if (oldSignature === null) {
    const newFileSize = usizeOf(map.moveLinkeditOffset(oldFileSize));
    return [newFileSize, newFileSize];
  }
  if (u64(oldSignature[1]) !== oldFileSize) throw new ThrownImageError(ImageError.MalformedHeaders);
  const start = map.moveLinkeditOffset(u64(oldSignature[0]));
  const size = MachoSigner.computeSignatureSize(start);
  return [usizeOf(start), usizeOf(start) + size];
}

function findRemovedFileRanges(parsed: Pinned<Parsed>, cuts: Lasting<AddressRange[]>): RemovedFileRanges {
  const ranges = pinned(roomy<[u64, u64]>(cuts.length));
  for (const cut of cuts) {
    const to = parsed.linkedit;
    let found: Pinned<SegmentCommand64> | null = null;
    for (let i = 0; i < to; i++) {
      const command = parsed.segments.room[i].command;
      if (fileBackedAddresses(command).contains(cut)) {
        found = command;
        break;
      }
    }
    if (found === null) throw new ThrownImageError(ImageError.CutNotFileBacked);
    if (saturatingSubU64(cut.start, parsed.imageBase) < u64(parsed.headerRoomEnd)) throw new ThrownImageError(ImageError.CutHoldsHeaders);
    const start = wrapU64(found.fileoff + wrapU64(cut.start - found.vmaddr));
    ranges.push([start, wrapU64(start + cut.len())]);
  }
  return RemovedFileRanges.new(ranges);
}

function splitSegment(segment: Pinned<Segment>, cuts: Lasting<AddressRange[]>, removed: RemovedFileRanges): Vec<Pinned<NewSegment>> {
  const old = segment.command;
  const addresses = vmAddresses(old);
  for (const section of segment.sections.all()) checkSectionRemoval(section, cuts);
  const pieces = pinned(subtractCuts(addresses, cuts));
  if (addresses.isEmpty()) pieces.push(addresses);
  const newSegments = pinned(roomy<Pinned<NewSegment>>(pieces.length));
  for (const piece of pieces.all()) {
    const sections = pinned(splitSections(segment, piece, removed));
    const offsetInSegment = wrapU64(piece.start - old.vmaddr);
    const remainingFileSize = saturatingSubU64(old.filesize, offsetInSegment);
    const command = pinned(old.copy());
    command.cmdsize = (SEGMENT_COMMAND_SIZE + SECTION_SIZE * sections.length) >>> 0;
    command.nsects = sections.length;
    command.vmaddr = piece.start;
    command.vmsize = piece.len();
    if (!addresses.isEmpty()) command.filesize = minU64(remainingFileSize, piece.len());
    command.fileoff = removed.movedFloor(wrapU64(old.fileoff + minU64(offsetInSegment, old.filesize)));
    newSegments.push(new NewSegment(command.copy(), sections.moved()));
  }
  return newSegments.moved();
}

function checkSectionRemoval(section: Pinned<Section64>, cuts: Lasting<AddressRange[]>): void {
  if (section.reloff !== 0 || section.nreloc !== 0) throw new ThrownImageError(ImageError.MalformedHeaders);
  const addresses = sectionAddresses(section);
  const isWhole = addresses.isEmpty() || isSameList(subtractCuts(addresses, cuts).all(), [addresses], (x, y) => x.equals(y));
  if (!isWhole && !canSplit(section)) throw new ThrownImageError(ImageError.SectionCannotBeSplit);
}

function splitSections(segment: Pinned<Segment>, piece: AddressRange, removed: RemovedFileRanges): Vec<[usize, Pinned<Section64>]> {
  const sections = pinned(new Vec<[usize, Pinned<Section64>]>());
  const all = segment.sections.all();
  for (let index = 0; index < all.length; index++) {
    const old = all[index];
    const start = maxU64(old.addr, piece.start);
    const end = minU64(sectionAddresses(old).end, piece.end);
    if (start > end || (start === end && old.size > 0n)) continue;
    const oldOffset = saturatingAddU64(u64(old.offset), wrapU64(start - old.addr));
    const section = pinned(old.copy());
    section.addr = start;
    section.size = wrapU64(end - start);
    section.offset = toU32(removed.movedFloor(oldOffset));
    sections.push([segment.firstOrdinal + index, section.copy()]);
  }
  return sections.moved();
}

function numberSections(ordinalEnd: usize, pieces: Lasting<Pinned<Vec<Pinned<NewSegment>>>[]>): Vec<Pinned<Vec<[u64, u8]>>> {
  const newSections = pinned(new Vec<[u64, u8]>());
  const each = pinned(new Vec<[u64, u8]>());
  const newOrdinals = pinned(vecOf(madeTimes(ordinalEnd, (): Pinned<Vec<[u64, u8]>> => each.clone())));
  for (const part of pieces) {
    for (const part2 of part.all()) {
      const section_64s = part2.sections.all();
      for (const [oldOrdinal, section] of section_64s) {
        if (newSections.length === MAX_SECTIONS) throw new ThrownImageError(ImageError.HeaderRoomExhausted);
        const part = section.addr;
        const part2 = (newSections.length + 1) & 255;
        newOrdinals.room[oldOrdinal].push([part, part2]);
        newSections.push([part, part2]);
      }
    }
  }
  for (const parts of newOrdinals.all()) {
    if (parts.length !== 0) continue;
    parts.become(newSections.clone());
  }
  return newOrdinals.moved();
}

function rebuildFixups(old: Bytes, parsed: Pinned<Parsed>, pieces: Lasting<Pinned<Vec<Pinned<NewSegment>>>[]>): Buf {
  const all = parsed.segments.all();
  const oldSegments = pinned(new Vec<AddressRange>());
  oldSegments.reserve(all.length);
  for (const item of all) oldSegments.push(vmAddresses(item.command));
  const newSegments = pinned(new Vec<SegmentPiece>());
  for (let oldIndex = 0; oldIndex < pieces.length; oldIndex++) {
    const pieces2 = pieces[oldIndex];
    for (const item of pieces2.all()) newSegments.push(new SegmentPiece(oldIndex, vmAddresses(item.command)));
  }
  const new_ = pinned(rebuildChainedFixups(old, parsed.imageBase, oldSegments.all(), newSegments.all()));
  const excess = u64(Math.max(new_.length - old.length, 0));
  const growth = usizeOf(alignUp(excess, FIXUPS_GROWTH_ALIGNMENT));
  new_.resize(old.length + growth, 0);
  return new_.moved();
}

function writeHeaders(
  macho: Bytes,
  parsed: Pinned<Parsed>,
  pieces: Lasting<Pinned<Vec<Pinned<NewSegment>>>[]>,
  map: FileOffsetMap,
  signatureSize: usize,
): Buf {
  let header = parsed.header;
  header = header.withNcmds(0);
  const headers = pinned(Buf.filled(HEADER_SIZE, 0));
  let remainingSegments = pieces;
  const all = parsed.commands.all();
  for (const [kind, range] of all) {
    if (kind === CommandKind.Segment) {
      const left = remainingSegments;
      if (left.length > 0) remainingSegments = subarray(left, 1);
      const newSegments: Lasting<Pinned<Vec<Pinned<NewSegment>>>[]> = left.length > 0 ? [left[0]] : [];
      let count = 0;
      for (const part of newSegments) {
        for (const pieceNumber of part.all()) {
          const i = count++;
          appendSegment(headers, pieceNumber, i);
          header = header.withNcmds((header.ncmds + 1) >>> 0);
        }
      }
      continue;
    }
    const start = headers.length;
    headers.add(macho.subarray(range[0], range[1]));
    remapCommand(kind, headers.room.subarray(start, headers.length), map, signatureSize);
    header = header.withNcmds((header.ncmds + 1) >>> 0);
  }
  if (headers.length > parsed.headerRoomEnd) throw new ThrownImageError(ImageError.HeaderRoomExhausted);
  header = header.withSizeofcmds((headers.length - HEADER_SIZE) >>> 0);
  writeStruct_MachHeader64(headers.bytes(), header);
  return headers.moved();
}

function appendSegment(headers: Pinned<Buf>, segment: Pinned<NewSegment>, pieceNumber: usize): void {
  const start = headers.length;
  headers.resize(start + segment.command.cmdsize, 0);
  const command = headers.room.subarray(start, start + SEGMENT_COMMAND_SIZE);
  const sectionHeaders = headers.room.subarray(start + SEGMENT_COMMAND_SIZE, headers.length);
  writeStruct_SegmentCommand64(command, segment.command);
  const name = createPieceName(segment.command.segName(), pieceNumber);
  command.set(name, SEGMENT_NAME_OFFSET);
  const count = Math.trunc(sectionHeaders.length / 80);
  const all = segment.sections.all();
  const count2 = Math.min(count, all.length);
  for (let i = 0; i < count2; i++) {
    const item = all[i];
    const bytes = sectionHeaders.subarray(i * 80, (i + 1) * 80);
    const section = item[1];
    writeStruct2(bytes, section);
  }
}

function createPieceName(segmentName: Bytes, pieceNumber: usize): Bytes {
  const suffix = pieceNumber === 0 ? "" : `.${pieceNumber}`;
  const retained = Math.min(segmentName.length, SEGMENT_NAME_SIZE - suffix.length);
  const name = zeros(16);
  name.set(segmentName.subarray(0, retained));
  storeLatin1(name, retained, suffix);
  return kept(name);
}

function remapCommand(kind: CommandKind, command: Bytes, map: FileOffsetMap, signatureSize: usize): void {
  switch (kind) {
    case CommandKind.SymbolTable: {
      const table = readCommand_SymtabCommand(command);
      table.symoff = map.remap(table.symoff);
      table.stroff = map.remap(table.stroff);
      writeStruct(command, table);
      break;
    }
    case CommandKind.DynamicSymbolTable: {
      const table = readCommand_DysymtabCommand(command);
      table.tocoff = map.remap(table.tocoff);
      table.modtaboff = map.remap(table.modtaboff);
      table.extrefsymoff = map.remap(table.extrefsymoff);
      table.indirectsymoff = map.remap(table.indirectsymoff);
      table.extreloff = map.remap(table.extreloff);
      table.locreloff = map.remap(table.locreloff);
      writeStruct2(command, table);
      break;
    }
    case CommandKind.LinkeditData: {
      let data = readCommand(command);
      const next = map.remap(data.dataoff);
      data = data.withDataoff(next);
      if (data.cmd === DYLD_CHAINED_FIXUPS) {
        const next = toU32(wrapU64(u64(data.datasize) + map.growth));
        data = data.withDatasize(next);
      } else if (data.cmd === CODE_SIGNATURE) {
        const next = toU32(u64(signatureSize));
        data = data.withDatasize(next);
      }
      writeStruct4(command, data);
      break;
    }
    case CommandKind.Segment:
    case CommandKind.NoFileOffsets:
      break;
    case CommandKind.DyldInfo:
      throw new ThrownImageError(ImageError.UnsupportedFixups);
    default:
      throw new ThrownImageError(ImageError.UnknownLoadCommand);
  }
}

function applyPlan(macho: ImageBytes, headerRoomEnd: usize, plan: Pinned<Plan>): void {
  renumberSymbols(macho.derefMut().subarray(plan.oldSymbols[0], plan.oldSymbols[1]), plan.newOrdinals.all());
  plan.map.removed.compact(macho);
  const compactedSize = macho.deref().length;
  const growth = usizeOf(plan.map.growth);
  const fixupsEnd = usizeOf(plan.map.removed.movedFloor(plan.map.oldFixupsEnd)) + growth;
  macho.grow(compactedSize + growth);
  macho.derefMut().copyWithin(fixupsEnd, fixupsEnd - growth, compactedSize);
  macho.derefMut().set(plan.fixups.bytes(), fixupsEnd - plan.fixups.length);
  macho.truncate(plan.signature[0]);
  macho.grow(plan.signature[1]);
  const derefMut = macho.derefMut();
  const at = plan.headers.length;
  const headers = derefMut.subarray(0, at);
  const padding = derefMut.subarray(at, headerRoomEnd);
  headers.set(plan.headers.bytes());
  padding.fill(0);
}

function renumberSymbols(symbols: Bytes, newOrdinals: Lasting<Pinned<Vec<[u64, u8]>>[]>): void {
  const count = Math.trunc(symbols.length / 16);
  for (let i = 0; i < count; i++) {
    const bytes = symbols.subarray(i * 16, (i + 1) * 16);
    let symbol = readStruct_Nlist64(bytes);
    const isInSection = (symbol.nType & N_STAB) === 0 && (symbol.nType & N_SECT) === N_SECT;
    const at = symbol.nSect;
    const parts = at < newOrdinals.length ? newOrdinals[at] : null;
    if (!(parts !== null && isInSection && symbol.nSect !== 0)) continue;
    const all = parts.all();
    let part: [u64, u8] | null = null;
    for (let i2 = all.length - 1; i2 >= 0; i2--) {
      const item = all[i2];
      if (item[0] <= symbol.nValue) {
        part = item;
        break;
      }
    }
    const x = part ?? (parts.length > 0 ? parts.room[0] : null);
    if (x !== null) {
      const newOrdinal = x[1];
      symbol = symbol.withNSect(newOrdinal);
      writeStruct4(bytes, symbol);
    }
  }
}
