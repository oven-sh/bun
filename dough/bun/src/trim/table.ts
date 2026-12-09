"use on demand";
import { Buf, orderOfBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiLower, isSame, kept } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { checkedAddU64, usizeOf } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { piecesOf } from "../../rust/rare.ts";
import { Vec, mappedList, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { int, load16, load32, load64, subarray, u64, wrapU64 } from "dough";
import {
  FEATURES_HASH,
  PARSE_EDGES_MALFORMED,
  PARSE_ENTRY_POINT_NEEDS_MALFORMED,
  PARSE_ICU_LANGUAGES_MALFORMED,
  PARSE_ICU_PACKAGES_MALFORMED,
  PARSE_ICU_RUNS_MALFORMED,
  PARSE_MODULE_TEXTS_MALFORMED,
  PARSE_RANGES_MALFORMED,
  featureCmp,
} from "../ahead.ts";
import type { Image } from "../exe-format/builtins.ts";
import { AddressRange, KnownSection, type SectionLocation } from "../exe-format/image.ts";
import { SectionError, ThrownSectionError, findKnownSection } from "../exe-format/section.ts";
import { type Cow, CowKind, cowDeref } from "../model/alloc/borrow.ts";
import { FeatureEdges } from "./edges.ts";
import {
  ThrownTrimError,
  type TrimError,
  TrimInternalErrorKind,
  UnsupportedReason,
  trimErrorFromTrimInternalError,
  trimErrorFromUnsupportedReason,
} from "./error.ts";
import { copied8U64 } from "./members.ts";
import { EdgeStrength, IcuPackage, type LocaleGroup, RemovableRange, type SetIndex, TrimTable, edgeStrengthFromByte } from "./model.ts";
import { FEATURE_SET_EMPTY, featureSetInsert, featureSetIsSubsetOf } from "./removable-features/feature-set.ts";
import { type Feature, featureFromIndex } from "./removable-features/index.ts";
import { MAX_REMOVED_RANGES, type RemovedRange } from "./removable-features/state.ts";

const TABLE_MAGIC: Bytes = bytesOf("BUNTRIM\u0000");
const TABLE_VERSION: u32 = 5;
const TRIMMED_MAGIC: Bytes = bytesOf("BUNTRMD\u0000");
export const REMOVED_RANGES_HEADER_BYTES: usize = 16;

const MAX_TABLE_BYTES: u64 = 0x1000000n; // 16n << 20

const MAX_FEATURE_SETS: usize = 1 << 16;
const LOCALE_GROUP_LIMIT: u32 = 0xffff;
const MAGIC_BYTES: usize = 8;
const MINIMUM_SECTION_BYTES: usize = 16;
const VERSION_OFFSET: usize = 8;
const BYTE_LENGTH_OFFSET: usize = 12;
const FEATURES_HASH_OFFSET: usize = 16;
const BASE_ADDRESS_OFFSET: usize = 24;
const DIRECTORY_OFFSET: usize = 32;
const SECTION_ALIGNMENT: u64 = 4n;
const FILL_ONLY: u8 = 0;
const CUT_OR_FILL: u8 = 1;
const CUT_ONLY: u8 = 2;

export const enum TableErrorKind {
  Empty,
  AlreadyTrimmed,
  UnsupportedVersion,
  FeatureListMismatch,
  Malformed,
}
export type TableError =
  | { readonly kind: TableErrorKind.Empty }
  | { readonly kind: TableErrorKind.AlreadyTrimmed }
  | { readonly kind: TableErrorKind.UnsupportedVersion }
  | { readonly kind: TableErrorKind.FeatureListMismatch }
  | { readonly kind: TableErrorKind.Malformed; readonly value: MalformedTable };

export const enum MalformedTable {
  Magic,
  Length,
  Directory,
  Edges,
  FeatureSets,
  Ranges,
  IcuPackages,
  IcuRuns,
  IcuLanguages,
  ModuleTexts,
  EntryPointNeeds,
  TrailingBytes,
}

class EncodedRemovedRanges implements Value {
  constructor(
    readonly bytes: Pinned<Buf>,
    readonly count: u32,
    readonly dropped: u32,
  ) {}
}

class Context implements Value {
  constructor(
    readonly sections: Pinned<Sections>,
    readonly baseAddress: u64,
    readonly sets: Lasting<Lasting<u64[]>[]>,
    readonly languages: Lasting<Pinned<IcuLanguage>[]>,
  ) {}
}

class Tiling implements Value {
  constructor(
    public remaining: Bytes,
    readonly recordBytes: usize,
    public nextRecord: u64,
  ) {}

  static new(records: Bytes, recordBytes: usize): Pinned<Tiling> {
    return new Tiling(records, recordBytes, 0n);
  }

  take(this: Pinned<Tiling>, firstRecord: u32, recordCount: u32): Bytes | null {
    if (u64(firstRecord) !== this.nextRecord) return null;
    const tileBytes = usizeOf(wrapU64(u64(recordCount) * u64(this.recordBytes)));
    if (tileBytes > this.remaining.length) return null;
    const tile = this.remaining.subarray(0, tileBytes);
    const remaining = this.remaining.subarray(tileBytes);
    this.remaining = remaining;
    this.nextRecord = wrapU64(this.nextRecord + u64(recordCount));
    return tile;
  }

  isComplete(this: Pinned<Tiling>): boolean {
    return this.remaining.length === 0;
  }
}

function readArray_2(bytes: Bytes, offset: usize): Bytes {
  "use inline";
  const array = zeros(2);
  array.set(bytes.subarray(offset, offset + 2));
  return kept(array);
}

function readArray(bytes: Bytes, offset: usize): Bytes {
  "use inline";
  const array = zeros(4);
  array.set(bytes.subarray(offset, offset + 4));
  return kept(array);
}

function readArray_8(bytes: Bytes, offset: usize): Bytes {
  "use inline";
  const array = zeros(8);
  array.set(bytes.subarray(offset, offset + 8));
  return kept(array);
}

function readU16(bytes: Bytes, offset: usize): u16 {
  "use inline";
  return load16(readArray_2(bytes, offset), 0);
}

export function readU32(bytes: Bytes, offset: usize): u32 {
  "use inline";
  return load32(readArray(bytes, offset), 0);
}

function readU64(bytes: Bytes, offset: usize): u64 {
  "use inline";
  return load64(readArray_8(bytes, offset), 0);
}

function readFlag(value: u32): boolean | null {
  "use inline";
  return value <= 1 ? value === 1 : null;
}

class RemovalMethods implements Value {
  constructor(
    readonly canBeCut: boolean,
    readonly canBeFilled: boolean,
  ) {}
}

function readRemovalMethods(value: u8): RemovalMethods | null {
  let canBeCut: boolean;
  let canBeFilled: boolean;
  switch (value) {
    case FILL_ONLY:
      canBeCut = false;
      canBeFilled = true;
      break;
    case CUT_OR_FILL:
      canBeCut = true;
      canBeFilled = true;
      break;
    case CUT_ONLY:
      canBeCut = true;
      canBeFilled = false;
      break;
    default:
      return null;
  }
  return new RemovalMethods(canBeCut, canBeFilled);
}

function readFeature(index: u16, malformed: TableError): Feature {
  const feature = featureFromIndex(index);
  if (feature === null) throw new ThrownTableError(malformed);
  return feature;
}

function readSetIndex(index: u16, setCount: usize): SetIndex | null {
  return index < setCount ? index : null;
}

function readLanguageName(record: Bytes): Bytes | null {
  const name = readArray(record, 0);
  const first = name[0];
  const second = name[1];
  const third = name[2];
  const padding = name[3];
  const isValid = isAsciiLower(first) && isAsciiLower(second) && (isAsciiLower(third) || third === 0) && padding === 0;
  return isValid ? kept(name) : null;
}

function readAddressRange(baseAddress: u64, record: Bytes, previous: AddressRange | null): AddressRange | null {
  const size = readU32(record, 4);
  if (size === 0) return null;
  const start = checkedAddU64(baseAddress, u64(readU32(record, 0)));
  if (start === null) return null;
  const end = checkedAddU64(start, u64(size));
  if (end === null) return null;
  if (previous !== null && start < previous.end) return null;
  return new AddressRange(start, end);
}

function checkHeader(section: Bytes): Bytes {
  if (section.length < MINIMUM_SECTION_BYTES || isSame(section.subarray(0, MAGIC_BYTES), zeros(8))) {
    throw new ThrownTableError({ kind: TableErrorKind.Empty });
  }
  if (isSame(section.subarray(0, MAGIC_BYTES), TRIMMED_MAGIC)) throw new ThrownTableError({ kind: TableErrorKind.AlreadyTrimmed });
  if (!isSame(section.subarray(0, MAGIC_BYTES), TABLE_MAGIC)) {
    throw new ThrownTableError({ kind: TableErrorKind.Malformed, value: MalformedTable.Magic });
  }
  if (readU32(section, VERSION_OFFSET) !== TABLE_VERSION) throw new ThrownTableError({ kind: TableErrorKind.UnsupportedVersion });
  const byteLength = readU32(section, BYTE_LENGTH_OFFSET);
  if (byteLength < TABLE_HEADER_BYTES || byteLength > section.length) {
    throw new ThrownTableError({ kind: TableErrorKind.Malformed, value: MalformedTable.Length });
  }
  const table = section.subarray(0, byteLength);
  const trailing = section.subarray(byteLength);
  if (readU64(table, FEATURES_HASH_OFFSET) !== FEATURES_HASH) throw new ThrownTableError({ kind: TableErrorKind.FeatureListMismatch });
  if (trailing.some(x => x !== 0)) throw new ThrownTableError({ kind: TableErrorKind.Malformed, value: MalformedTable.TrailingBytes });
  return table;
}

class Directory implements Value {
  constructor(
    public table: Bytes,
    public entries: Lasting<Bytes[]>,
    public previousEnd: u64,
  ) {}

  static new(table: Bytes): Pinned<Directory> {
    "use inline";
    const length = TABLE_HEADER_BYTES - DIRECTORY_OFFSET;
    const units = table.subarray(DIRECTORY_OFFSET, TABLE_HEADER_BYTES);
    const count = Math.trunc(length / 8);
    return new Directory(table, piecesOf(units, 0, count, 8), u64(TABLE_HEADER_BYTES));
  }

  nextSection(this: Pinned<Directory>, recordBytes: usize): Bytes {
    const left = this.entries;
    if (left.length > 0) this.entries = subarray(left, 1);
    if (left.length === 0) throw new ThrownTableError(NEXT_SECTION_MALFORMED);
    const entry = left[0];
    const offset = u64(readU32(entry, 0));
    const end = wrapU64(offset + wrapU64(u64(readU32(entry, 4)) * u64(recordBytes)));
    if (offset % SECTION_ALIGNMENT !== 0n || offset < this.previousEnd || end > u64(this.table.length))
      throw new ThrownTableError(NEXT_SECTION_MALFORMED);
    this.previousEnd = end;
    return this.table.subarray(int(offset), usizeOf(end));
  }
}

const NEXT_SECTION_MALFORMED: TableError = { kind: TableErrorKind.Malformed, value: MalformedTable.Directory };

function parseSetMembers(members: Bytes): Lasting<u64[]> {
  const set = copied8U64(FEATURE_SET_EMPTY);
  let previous: u16 | null = null;
  const count = Math.trunc(members.length / 2);
  for (let i = 0; i < count; i++) {
    const record = members.subarray(i * 2, (i + 1) * 2);
    const index = readU16(record, 0);
    if (previous !== null && previous >= index) throw new ThrownTableError(PARSE_SET_MEMBERS_MALFORMED);
    featureSetInsert(set, readFeature(index, PARSE_SET_MEMBERS_MALFORMED));
    previous = index;
  }
  return copied8U64(set);
}

const PARSE_SET_MEMBERS_MALFORMED: TableError = { kind: TableErrorKind.Malformed, value: MalformedTable.FeatureSets };

function parseFeatureSets(sections: Pinned<Sections>): Vec<Lasting<u64[]>> {
  const setCount = Math.trunc(sections.featureSets.length / FEATURE_SET_RECORD_BYTES);
  if (setCount > MAX_FEATURE_SETS) throw new ThrownTableError(PARSE_FEATURE_SETS_MALFORMED);
  const members = Tiling.new(sections.setMembers, SET_MEMBER_RECORD_BYTES);
  const memberLists = pinned(roomy<Bytes>(setCount));
  const sets = pinned(roomy<Lasting<u64[]>>(setCount));
  const length = sections.featureSets.length;
  const units = sections.featureSets;
  const count = Math.trunc(length / 8);
  for (let i = 0; i < count; i++) {
    const record = units.subarray(i * 8, (i + 1) * 8);
    const memberList = members.take(readU32(record, 0), readU32(record, 4));
    if (memberList === null) throw new ThrownTableError(PARSE_FEATURE_SETS_MALFORMED);
    if (memberList.length === 0) throw new ThrownTableError(PARSE_FEATURE_SETS_MALFORMED);
    sets.push(parseSetMembers(memberList));
    memberLists.push(memberList);
  }
  sortPart(memberLists.room, 0, memberLists.length, (x, y) => orderOfBytes(x, y));
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, memberLists.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  const areSetsDistinct = allFrom(from, end, i => orderOfBytes(memberLists.room[i - 1], memberLists.room[i]) < 0);
  if (!members.isComplete() || !areSetsDistinct) throw new ThrownTableError(PARSE_FEATURE_SETS_MALFORMED);
  return sets.moved();
}

const PARSE_FEATURE_SETS_MALFORMED: TableError = { kind: TableErrorKind.Malformed, value: MalformedTable.FeatureSets };

function areSomeOfSet(readers: SetIndex, set: SetIndex, sets: Lasting<Lasting<u64[]>[]>): boolean {
  "use inline";
  return readers !== set && featureSetIsSubsetOf(sets[readers], sets[set]);
}

function haveDistinctModules(texts: Lasting<ModuleText[]>): boolean {
  const modules = mappedList<ModuleText, u16>(texts, item => item.module);
  sortPart(modules.room, 0, modules.length, (x, y) => orderOf(x, y));
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, modules.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  return allFrom(from, end, i => modules.room[i - 1] < modules.room[i]);
}

function parseTrimTable(section: Bytes): Pinned<TrimTable> {
  const table = checkHeader(section);
  const sections = parseSections(table);
  const sets = pinned(parseFeatureSets(sections));
  const withoutLanguages = new Context(sections, readU64(table, BASE_ADDRESS_OFFSET), sets.all(), /* languages */ []);
  const icuLanguages = pinned(parseIcuLanguages(sections.icuLanguages, withoutLanguages));
  const context = new Context(withoutLanguages.sections, withoutLanguages.baseAddress, withoutLanguages.sets, icuLanguages.all());
  const edges = FeatureEdges.new(parseEdges(sections.edges, context));
  const ranges = pinned(parseRanges(sections.ranges, context));
  const icuPackages = pinned(parseIcuPackages(sections.icuPackages, context));
  const moduleTexts = pinned(parseModuleTexts(sections.moduleTexts, context));
  if (!haveDistinctModules(moduleTexts.all())) {
    throw new ThrownTableError({ kind: TableErrorKind.Malformed, value: MalformedTable.ModuleTexts });
  }
  const entryPointNeeds = pinned(parseEntryPointNeeds(sections.entryPointNeeds, context));
  return new TrimTable(
    readU64(table, FEATURES_HASH_OFFSET),
    context.baseAddress,
    edges,
    sets.moved(),
    ranges.moved(),
    icuPackages.moved(),
    icuLanguages.moved(),
    moduleTexts.moved(),
    entryPointNeeds.moved(),
  );
}

function convertSectionError(error: SectionError): TrimError {
  "use inline";
  if (error === SectionError.UnrecognizedExecutable || error === SectionError.Invalid)
    return trimErrorFromUnsupportedReason(UnsupportedReason.UnrecognizedExecutable);
  return trimErrorFromUnsupportedReason(UnsupportedReason.NoTrimTable);
}

function convertTableError(error: TableError): TrimError {
  switch (error.kind) {
    case TableErrorKind.Empty:
      return trimErrorFromUnsupportedReason(UnsupportedReason.NoTrimTable);
    case TableErrorKind.AlreadyTrimmed:
      return trimErrorFromUnsupportedReason(UnsupportedReason.AlreadyTrimmed);
    case TableErrorKind.UnsupportedVersion:
    case TableErrorKind.FeatureListMismatch:
      return trimErrorFromUnsupportedReason(UnsupportedReason.FeatureListMismatch);
    case TableErrorKind.Malformed:
      return trimErrorFromTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
  }
}

function readSection(executable: Pinned<Image>, location: SectionLocation): Buf {
  const end = checkedAddU64(location.fileOffset, location.size);
  if (location.size > MAX_TABLE_BYTES || end === null || end > u64(executable.len)) {
    throw new ThrownTrimError(trimErrorFromTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable }));
  }
  const section = pinned(Buf.filled(usizeOf(location.size), 0));
  if (!executable.read(usizeOf(location.fileOffset), section.bytes())) {
    throw new ThrownTrimError(trimErrorFromTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable }));
  }
  return section.moved();
}

export function readTrimTable(executable: Pinned<Image>): Pinned<TrimTable> {
  const location = viaSectionError(() => findKnownSection(executable, KnownSection.TrimTable));
  const section = pinned(readSection(executable, location));
  return viaTableError(() => parseTrimTable(section.bytes()));
}

function selectLargestRanges(ranges: Lasting<RemovedRange[]>, room: usize): Cow<Lasting<RemovedRange[]>, Pinned<Vec<RemovedRange>>> {
  if (ranges.length <= room) return { kind: CowKind.Borrowed, value: ranges };
  const largest = pinned(vecOf(ranges.slice()));
  sortPart(largest.room, 0, largest.length, (x, y) => orderOf(y.size, x.size) || orderOf(x.start, y.start));
  largest.truncate(room);
  sortPart(largest.room, 0, largest.length, (x, y) => orderOf(x.start, y.start));
  return { kind: CowKind.Owned, value: largest };
}

function encodeHeaderAndRecords(ranges: Lasting<RemovedRange[]>): Buf {
  const bytes = pinned(new Buf(REMOVED_RANGES_HEADER_BYTES + ranges.length * 16));
  bytes.add(TRIMMED_MAGIC);
  bytes.add32(TABLE_VERSION);
  bytes.add32(ranges.length);
  for (const range of ranges) {
    bytes.add64(wrapU64(range.start));
    bytes.add32(range.size);
    bytes.add16(range.feature);
    bytes.add16(0);
  }
  return bytes.moved();
}

export function encodeRemovedRanges(ranges: Lasting<RemovedRange[]>, capacity: usize): EncodedRemovedRanges {
  const room = Math.trunc(Math.max(capacity - REMOVED_RANGES_HEADER_BYTES, 0) / 16);
  const retained = selectLargestRanges(ranges, Math.min(room, MAX_REMOVED_RANGES));
  const bytes = capacity < REMOVED_RANGES_HEADER_BYTES ? pinned(new Buf()) : pinned(encodeHeaderAndRecords(cowDeref(retained)));
  const dropped = ranges.length - cowDeref<RemovedRange>(retained).length;
  return new EncodedRemovedRanges(bytes, cowDeref<RemovedRange>(retained).length, dropped);
}

export class FeatureEdge implements Value {
  constructor(
    readonly from: Feature,
    readonly to: Feature,
    readonly strength: EdgeStrength,
    readonly isFollowed: boolean,
  ) {}

  withStrength(value: EdgeStrength): FeatureEdge {
    "use inline";
    return new FeatureEdge(this.from, this.to, /* strength */ value, this.isFollowed);
  }

  withIsFollowed(value: boolean): FeatureEdge {
    "use inline";
    return new FeatureEdge(this.from, this.to, this.strength, /* isFollowed */ value);
  }

  mayFollow(previous: FeatureEdge | null, given: Context): boolean {
    return (
      this.from !== this.to &&
      (previous === null || (featureCmp(previous.from, this.from) || featureCmp(previous.to, this.to)) < 0) &&
      (this.isFollowed || this.strength !== EdgeStrength.Reference)
    );
  }
}

export class IcuItemRun implements Value {
  constructor(
    readonly firstItem: u32,
    readonly itemCount: u32,
    readonly set: SetIndex,
    readonly localeGroup: LocaleGroup | null,
  ) {}

  mayFollow(previous: IcuItemRun | null, context: Context): boolean {
    const previousEnd: u64 = previous !== null ? u64(previous.firstItem) + u64(previous.itemCount) : 0n;
    const isKnown = (group: LocaleGroup): boolean => {
      return context.languages.some(x => x.group === group);
    };
    return u64(this.firstItem) >= previousEnd && this.itemCount !== 0 && (this.localeGroup === null || isKnown(this.localeGroup));
  }
}

export class IcuLanguage implements Value {
  constructor(
    readonly name: Inline<Bytes, 4>,
    readonly group: LocaleGroup,
  ) {}

  mayFollow(this: Pinned<IcuLanguage>, previous: Pinned<IcuLanguage> | null, given: Context): boolean {
    "use inline";
    return (previous === null || orderOfBytes(previous.name, this.name) < 0) && this.group < LOCALE_GROUP_LIMIT;
  }
}

export class ModuleText implements Value {
  constructor(
    readonly range: AddressRange,
    readonly module: u16,
    readonly set: SetIndex,
    readonly readers: SetIndex | null,
    readonly canBeCut: boolean,
    readonly canBeFilled: boolean,
  ) {}

  mayFollow(given: ModuleText | null, context: Context): boolean {
    const readers = this.readers;
    return readers === null || areSomeOfSet(readers, this.set, context.sets);
  }
}

export class EntryPointNeeds implements Value {
  constructor(
    readonly range: AddressRange,
    readonly own: SetIndex,
    readonly always: SetIndex | null,
    readonly sometimes: SetIndex | null,
  ) {}

  mayFollow(given: EntryPointNeeds | null, given2: Context): boolean {
    "use inline";
    return this.always !== null || this.sometimes !== null;
  }
}

class Sections implements Value {
  constructor(
    public edges: Bytes,
    readonly featureSets: Bytes,
    readonly setMembers: Bytes,
    readonly ranges: Bytes,
    readonly icuPackages: Bytes,
    readonly icuRuns: Bytes,
    readonly icuLanguages: Bytes,
    readonly moduleTexts: Bytes,
    readonly entryPointNeeds: Bytes,
  ) {}
}

function parseSections(table: Bytes): Pinned<Sections> {
  const directory = Directory.new(table);
  return new Sections(
    /* edges */ directory.nextSection(6),
    /* featureSets */ directory.nextSection(8),
    /* setMembers */ directory.nextSection(2),
    /* ranges */ directory.nextSection(12),
    /* icuPackages */ directory.nextSection(16),
    /* icuRuns */ directory.nextSection(12),
    /* icuLanguages */ directory.nextSection(8),
    /* moduleTexts */ directory.nextSection(16),
    /* entryPointNeeds */ directory.nextSection(16),
  );
}

const TABLE_HEADER_BYTES: usize = 104;
const FEATURE_SET_RECORD_BYTES: usize = 8;
const SET_MEMBER_RECORD_BYTES: usize = 2;

function parseEdges(records: Bytes, context: Context): Vec<FeatureEdge> {
  const parsed = pinned(roomy<FeatureEdge>(Math.trunc(records.length / 6)));
  const count = Math.trunc(records.length / 6);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 6, (i + 1) * 6);
    const feature = readFeature(readU16(record, 0), PARSE_EDGES_MALFORMED);
    const to = readFeature(readU16(record, 2), PARSE_EDGES_MALFORMED);
    const strength = edgeStrengthFromByte(record[4]);
    if (strength === null) throw new ThrownTableError(PARSE_EDGES_MALFORMED);
    const isFollowed = readFlag(record[5]);
    if (isFollowed === null) throw new ThrownTableError(PARSE_EDGES_MALFORMED);
    const value: FeatureEdge = new FeatureEdge(/* from */ feature, to, strength, isFollowed);
    if (!value.mayFollow(parsed.length > 0 ? parsed.room[parsed.length - 1] : null, context))
      throw new ThrownTableError(PARSE_EDGES_MALFORMED);
    parsed.push(value);
  }
  return parsed.moved();
}

function parseRanges(records: Bytes, context: Context): Vec<RemovableRange> {
  const parsed = pinned(roomy<RemovableRange>(Math.trunc(records.length / 12)));
  const count = Math.trunc(records.length / 12);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 12, (i + 1) * 12);
    const methods = readRemovalMethods(record[11]);
    if (methods === null) throw new ThrownTableError(PARSE_RANGES_MALFORMED);
    const range = readAddressRange(
      context.baseAddress,
      record.subarray(0, 12),
      parsed.length > 0 ? parsed.room[parsed.length - 1].range : null,
    );
    if (range === null) throw new ThrownTableError(PARSE_RANGES_MALFORMED);
    const setIndex = readSetIndex(readU16(record, 8), context.sets.length);
    if (setIndex === null) throw new ThrownTableError(PARSE_RANGES_MALFORMED);
    const isCode = readFlag(record[10]);
    if (isCode === null) throw new ThrownTableError(PARSE_RANGES_MALFORMED);
    const value: RemovableRange = new RemovableRange(range, setIndex, isCode, methods.canBeCut, methods.canBeFilled);
    parsed.push(value);
  }
  return parsed.moved();
}

function parseIcuPackages(records: Bytes, context: Context): Vec<IcuPackage> {
  const parsed = pinned(roomy<IcuPackage>(Math.trunc(records.length / 16)));
  const tiles = Tiling.new(context.sections.icuRuns, 12);
  const count = Math.trunc(records.length / 16);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 16, (i + 1) * 16);
    const range = readAddressRange(
      context.baseAddress,
      record.subarray(0, 16),
      parsed.length > 0 ? parsed.room[parsed.length - 1].range : null,
    );
    if (range === null) throw new ThrownTableError(PARSE_ICU_PACKAGES_MALFORMED);
    const u322 = tiles.take(readU32(record, 8), readU32(record, 12));
    if (u322 === null) throw new ThrownTableError(PARSE_ICU_PACKAGES_MALFORMED);
    const value: IcuPackage = new IcuPackage(range, parseIcuRuns(u322, context));
    parsed.push(value);
  }
  if (!tiles.isComplete()) throw new ThrownTableError(PARSE_ICU_PACKAGES_MALFORMED);
  return parsed.moved();
}

function parseIcuRuns(records: Bytes, context: Context): Vec<IcuItemRun> {
  const parsed = pinned(roomy<IcuItemRun>(Math.trunc(records.length / 12)));
  const count = Math.trunc(records.length / 12);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 12, (i + 1) * 12);
    const setIndex = readSetIndex(readU16(record, 8), context.sets.length);
    if (setIndex === null) throw new ThrownTableError(PARSE_ICU_RUNS_MALFORMED);
    const u162 = readU16(record, 10);
    const value: IcuItemRun = new IcuItemRun(
      /* firstItem */ readU32(record, 0),
      /* itemCount */ readU32(record, 4),
      setIndex,
      /* localeGroup */ u162 >= 1 ? u162 - 1 : null,
    );
    if (!value.mayFollow(parsed.length > 0 ? parsed.room[parsed.length - 1] : null, context))
      throw new ThrownTableError(PARSE_ICU_RUNS_MALFORMED);
    parsed.push(value);
  }
  return parsed.moved();
}

function parseIcuLanguages(records: Bytes, context: Context): Vec<Pinned<IcuLanguage>> {
  const parsed = pinned(roomy<Pinned<IcuLanguage>>(Math.trunc(records.length / 8)));
  const count = Math.trunc(records.length / 8);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 8, (i + 1) * 8);
    if (!isSame(record.subarray(6, 8), zeros(2))) throw new ThrownTableError(PARSE_ICU_LANGUAGES_MALFORMED);
    const languageName = readLanguageName(record.subarray(0, 8));
    if (languageName === null) throw new ThrownTableError(PARSE_ICU_LANGUAGES_MALFORMED);
    const value = pinned(new IcuLanguage(languageName.slice(), readU16(record, 4)));
    if (!value.mayFollow(parsed.length > 0 ? parsed.room[parsed.length - 1] : null, context))
      throw new ThrownTableError(PARSE_ICU_LANGUAGES_MALFORMED);
    parsed.push(value);
  }
  return parsed.moved();
}

function parseModuleTexts(records: Bytes, context: Context): Vec<ModuleText> {
  const parsed = pinned(roomy<ModuleText>(Math.trunc(records.length / 16)));
  const count = Math.trunc(records.length / 16);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 16, (i + 1) * 16);
    const methods = readRemovalMethods(record[14]);
    if (methods === null) throw new ThrownTableError(PARSE_MODULE_TEXTS_MALFORMED);
    if (!isSame(record.subarray(15, 16), zeros(1))) throw new ThrownTableError(PARSE_MODULE_TEXTS_MALFORMED);
    const range = readAddressRange(
      context.baseAddress,
      record.subarray(0, 16),
      parsed.length > 0 ? parsed.room[parsed.length - 1].range : null,
    );
    if (range === null) throw new ThrownTableError(PARSE_MODULE_TEXTS_MALFORMED);
    const module = readU16(record, 8);
    const setIndex = readSetIndex(readU16(record, 10), context.sets.length);
    if (setIndex === null) throw new ThrownTableError(PARSE_MODULE_TEXTS_MALFORMED);
    const u162 = readU16(record, 12);
    let readers: SetIndex | null;
    if (u162 >= 1) {
      const index = u162 - 1;
      const setIndex = readSetIndex(index, context.sets.length);
      if (setIndex === null) throw new ThrownTableError(PARSE_MODULE_TEXTS_MALFORMED);
      readers = setIndex;
    } else {
      readers = null;
    }
    const value: ModuleText = new ModuleText(range, module, setIndex, readers, methods.canBeCut, methods.canBeFilled);
    if (!value.mayFollow(parsed.length > 0 ? parsed.room[parsed.length - 1] : null, context))
      throw new ThrownTableError(PARSE_MODULE_TEXTS_MALFORMED);
    parsed.push(value);
  }
  return parsed.moved();
}

function parseEntryPointNeeds(records: Bytes, context: Context): Vec<EntryPointNeeds> {
  const parsed = pinned(roomy<EntryPointNeeds>(Math.trunc(records.length / 16)));
  const count = Math.trunc(records.length / 16);
  for (let i = 0; i < count; i++) {
    const record = records.subarray(i * 16, (i + 1) * 16);
    if (!isSame(record.subarray(14, 16), zeros(2))) throw new ThrownTableError(PARSE_ENTRY_POINT_NEEDS_MALFORMED);
    const range = readAddressRange(
      context.baseAddress,
      record.subarray(0, 16),
      parsed.length > 0 ? parsed.room[parsed.length - 1].range : null,
    );
    if (range === null) throw new ThrownTableError(PARSE_ENTRY_POINT_NEEDS_MALFORMED);
    const own = readSetIndex(readU16(record, 8), context.sets.length);
    if (own === null) throw new ThrownTableError(PARSE_ENTRY_POINT_NEEDS_MALFORMED);
    const u162 = readU16(record, 10);
    let always: SetIndex | null;
    if (u162 >= 1) {
      const index = u162 - 1;
      const setIndex = readSetIndex(index, context.sets.length);
      if (setIndex === null) throw new ThrownTableError(PARSE_ENTRY_POINT_NEEDS_MALFORMED);
      always = setIndex;
    } else {
      always = null;
    }
    const u163 = readU16(record, 12);
    let sometimes: SetIndex | null;
    if (u163 >= 1) {
      const index = u163 - 1;
      const setIndex = readSetIndex(index, context.sets.length);
      if (setIndex === null) throw new ThrownTableError(PARSE_ENTRY_POINT_NEEDS_MALFORMED);
      sometimes = setIndex;
    } else {
      sometimes = null;
    }
    const value: EntryPointNeeds = new EntryPointNeeds(range, own, always, sometimes);
    if (!value.mayFollow(parsed.length > 0 ? parsed.room[parsed.length - 1] : null, context))
      throw new ThrownTableError(PARSE_ENTRY_POINT_NEEDS_MALFORMED);
    parsed.push(value);
  }
  return parsed.moved();
}

class ThrownTableError {
  constructor(readonly error: TableError) {}
}

function viaTableError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownTableError)) throw e;
    throw new ThrownTrimError(convertTableError(e.error));
  }
}

function viaSectionError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSectionError)) throw e;
    throw new ThrownTrimError(convertSectionError(e.error));
  }
}
