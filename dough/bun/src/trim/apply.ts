"use on demand";
import { bytesOf32, bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, startsWith } from "../../rust/bytes.ts";
import { caught, isSomeAnd, orderOf } from "../../rust/core.ts";
import { checkedAddU64, maxU64, minU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { anyFrom } from "../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { Builtins, HEADER_SIZE, ThrownBuiltinsError } from "../exe-format/builtins.ts";
import { type Fill, RemovableBytes } from "../exe-format/cut-model.ts";
import {
  AddressRange,
  Architecture,
  ExecutableFormat,
  type ImageBytes,
  ImageEditor,
  KnownSection,
  type SectionLocation,
} from "../exe-format/image.ts";
import {
  ThrownTrimError,
  ThrownTrimInternalError,
  TrimInternalErrorKind,
  UnsupportedReason,
  trimErrorFromTrimInternalError,
  trimErrorFromUnsupportedReason,
  viaExeFormatError,
  viaTrimInternalError,
} from "./error.ts";
import { findDeadRanges, removeItems } from "./icu-data.ts";
import { type PlannedRange, type TrimPlan, TrimSummary, UnrequestedCutKind } from "./model.ts";
import { FEATURE_SET_EMPTY, featureSetContains, featureSetIsSubsetOf } from "./removable-features/feature-set.ts";
import { Feature, featureAllThatLeaveUnasked } from "./removable-features/index.ts";
import { FEATURE_ALL } from "./removable-features/index-tables.ts";
import { REMOVABLE_FEATURE_STATE_MAGIC, RemovedRange } from "./removable-features/state.ts";
import { AARCH64_TRAP, X86_64_BREAKPOINT, X86_64_TRAP } from "./removable-features/trap.ts";
import { REMOVED_RANGES_HEADER_BYTES, encodeRemovedRanges, readU32 } from "./table.ts";

const AARCH64_TRAP_AT_HAND: Inline<Bytes, 4> = AARCH64_TRAP.slice();
const STATE_BYTES: u64 = 536n;
const MODULE_COUNT_OFFSET: usize = 16;
const MODULE_RECORDS_OFFSET: usize = 20;
const MODULE_DATA_OFFSET: usize = 32;
const MODULE_RECORD_BYTES: usize = 24;
const TEXT_OFFSET_IN_RECORD: usize = 16;
const TEXT_LENGTH_IN_RECORD: usize = 20;
const TEXT_FIELDS_OF_RECORD: [usize, usize] = [TEXT_OFFSET_IN_RECORD, MODULE_RECORD_BYTES];

class TrimSections implements Value {
  constructor(
    readonly state: AddressRange,
    readonly table: AddressRange,
  ) {}
}

export function apply(executable: ImageBytes, plan: Pinned<TrimPlan>): Pinned<TrimSummary> {
  if (plan.isEmpty())
    return new TrimSummary(
      /* removed */ FEATURE_SET_EMPTY.slice(),
      /* cutBytes */ 0n,
      /* filledBytes */ 0n,
      /* fileBytesSaved */ 0n,
      /* requestedCutBytes */ 0n,
      /* uncut */ null,
      /* format */ null,
    );
  const editor = viaExeFormatError(() => ImageEditor.open(executable));
  const format = editor.format;
  const sections = viaTrimInternalError(() => findTrimSections(editor));
  const isCutTemplate = checkStateUntrimmed(editor, sections.state);
  const givenBack = isCutTemplate ? viaExeFormatError(() => editor.giveBackCuts(findRangesWithoutFill(plan).all())) : 0n;
  const unrequested = plan.unrequested;
  let unrequestedCutBytes: u64 | null;
  switch (unrequested.kind) {
    case UnrequestedCutKind.Nothing:
      unrequestedCutBytes = 0n;
      break;
    case UnrequestedCutKind.Planned: {
      const unrequested2 = unrequested.value;
      try {
        unrequestedCutBytes = countCutBytes(editor, unrequested2, sections, isCutTemplate);
      } catch (e) {
        if (!(e instanceof ThrownTrimInternalError)) throw e;
        unrequestedCutBytes = null;
      }
      break;
    }
    case UnrequestedCutKind.Unknown:
      unrequestedCutBytes = null;
      break;
  }
  const icuRanges: Pinned<Vec<RemovableBytes>> = viaTrimInternalError(() => removeIcuItems(editor, plan));
  let removable: Pinned<Vec<RemovableBytes>> = mergeRemovableBytes(plan.ranges.all(), icuRanges);
  if (isCutTemplate) removable = keepFileBackedParts(editor, removable.all());
  try {
    checkRemovableBytes(editor, removable.all(), sections);
  } catch (e) {
    if (!(e instanceof ThrownTrimInternalError)) throw e;
    throw new ThrownTrimError(trimErrorFromTrimInternalError(e.error));
  }
  try {
    clearRemovedModuleTexts(editor, removable.all());
  } catch (e) {
    if (!(e instanceof ThrownTrimInternalError)) throw e;
    throw new ThrownTrimError(trimErrorFromTrimInternalError(e.error));
  }
  let restOfTable: AddressRange | null;
  if (plan.keepsTable) {
    restOfTable = null;
  } else {
    try {
      restOfTable = writeRemovedRanges(editor, plan, sections);
    } catch (e) {
      if (!(e instanceof ThrownTrimInternalError)) throw e;
      throw new ThrownTrimError(trimErrorFromTrimInternalError(e.error));
    }
  }
  if (restOfTable !== null) insertRestOfTable(removable, restOfTable);
  const cutPlan = editor.cutModel().choose(removable.all());
  const cutBytesOfTable = restOfTable !== null ? countBytesIn(cutPlan.cuts.all(), restOfTable) : 0n;
  viaTrimInternalError(() => writeFills(editor, cutPlan.fills.all()));
  const removedRanges = mappedList<RemovableBytes, AddressRange>(removable.all(), item => item.range);
  viaExeFormatError(() => editor.removeRelocationsIn(removedRanges.all()));
  try {
    writeRemovalState(editor, sections.state, plan);
  } catch (e) {
    if (!(e instanceof ThrownTrimInternalError)) throw e;
    throw new ThrownTrimError(trimErrorFromTrimInternalError(e.error));
  }
  const via$trimErrorFromExeFormatErrorError$ThrownExeFormatErrorError2: u64 = viaExeFormatError(() =>
    editor.removeRanges(cutPlan.cuts.all()),
  );
  const fileBytesSaved: u64 = saturatingSubU64(via$trimErrorFromExeFormatErrorError$ThrownExeFormatErrorError2, givenBack);
  return new TrimSummary(
    plan.removed().slice(),
    wrapU64(cutPlan.cutBytes() - cutBytesOfTable),
    cutPlan.filledBytes(),
    fileBytesSaved,
    unrequestedCutBytes !== null ? saturatingSubU64(cutPlan.cutBytes(), unrequestedCutBytes) : null,
    cutPlan.uncut,
    format,
  );
}

function sectionRange(location: SectionLocation, size: u64): AddressRange {
  const end = checkedAddU64(location.address, size);
  if (end === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
  return new AddressRange(location.address, end);
}

function findTrimSections(editor: Pinned<ImageEditor>): TrimSections {
  const state = editor.findSection(KnownSection.RemovableFeatureState);
  const table = editor.findSection(KnownSection.TrimTable);
  if (!(state !== null && table !== null)) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
  if (state.size < STATE_BYTES || !(state.address % 8n === 0n) || !(table.address % 8n === 0n)) {
    throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
  }
  return new TrimSections(sectionRange(state, state.size), sectionRange(table, table.size));
}

function stateBytes(editor: Pinned<ImageEditor>, stateSection: AddressRange): Bytes {
  const state = new AddressRange(stateSection.start, wrapU64(stateSection.start + STATE_BYTES));
  const bytesAtMut = editor.bytesAtMut(state);
  if (bytesAtMut === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
  return bytesAtMut;
}

/** True for a template: a cut that kept the table has taken features out. */
function checkStateUntrimmed(editor: Pinned<ImageEditor>, stateSection: AddressRange): boolean {
  let state: Bytes;
  state = viaTrimInternalError(() => stateBytes(editor, stateSection));
  if (!startsWith(state, REMOVABLE_FEATURE_STATE_MAGIC)) {
    throw new ThrownTrimError(trimErrorFromTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable }));
  }
  if (anyFrom(0, 0, i => state[i] !== 0)) throw new ThrownTrimError(trimErrorFromUnsupportedReason(UnsupportedReason.AlreadyTrimmed));
  const removal = state.subarray(0);
  return removal.some(x => x !== 0);
}

function findRangesWithoutFill(plan: Pinned<TrimPlan>): Vec<AddressRange> {
  "use inline";
  const all = plan.ranges.all();
  const vec = pinned(new Vec<AddressRange>());
  for (const item of all) {
    if (item.canBeFilled) continue;
    vec.push(item.range);
  }
  return vec.moved();
}

function keepFileBackedParts(editor: Pinned<ImageEditor>, removable: Lasting<RemovableBytes[]>): Vec<RemovableBytes> {
  const partsOf = (removableBytess: RemovableBytes): Lasting<RemovableBytes[]> => {
    const parts = pinned(editor.fileBackedParts(removableBytess.range));
    return mappedList<AddressRange, RemovableBytes>(
      parts.all(),
      item => new RemovableBytes(/* range */ item, removableBytess.isCode, removableBytess.canBeCut, removableBytess.canBeFilled),
    ).all();
  };
  const all = pinned(new Vec<RemovableBytes>());
  for (const part of removable) {
    for (const item of partsOf(part)) all.push(item);
  }
  return all.moved();
}

function removeIcuItems(editor: Pinned<ImageEditor>, plan: Pinned<TrimPlan>): Vec<RemovableBytes> {
  const icuRanges = pinned(new Vec<RemovableBytes>());
  for (const package_ of plan.icuPackages.all()) {
    const bytes = editor.bytesAtMut(package_.range);
    if (bytes === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
    const deadRanges = pinned(removeItems(bytes, package_.removedItems.all(), package_.tombstonedItems.all()));
    const startOfPackage = package_.range.start;
    for (const deadRange of deadRanges.all()) {
      icuRanges.push(
        new RemovableBytes(
          new AddressRange(wrapU64(startOfPackage + u64(deadRange[0])), wrapU64(startOfPackage + u64(deadRange[1]))),
          /* isCode */ false,
          /* canBeCut */ true,
          /* canBeFilled */ true,
        ),
      );
    }
  }
  return icuRanges.moved();
}

/** The bytes that `apply` would cut out of the file for `plan`. Changes nothing. */
function countCutBytes(editor: Pinned<ImageEditor>, plan: Pinned<TrimPlan>, sections: TrimSections, isCutTemplate: boolean): u64 {
  if (plan.isEmpty()) return 0n;
  const icuRanges = pinned(new Vec<RemovableBytes>());
  for (const package_ of plan.icuPackages.all()) {
    const bytes = editor.bytesAtMut(package_.range);
    if (bytes === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
    const deadRanges = pinned(findDeadRanges(bytes, package_.removedItems.all(), package_.tombstonedItems.all()));
    const startOfPackage = package_.range.start;
    for (const deadRange of deadRanges.all()) {
      icuRanges.push(
        new RemovableBytes(
          new AddressRange(wrapU64(startOfPackage + u64(deadRange[0])), wrapU64(startOfPackage + u64(deadRange[1]))),
          /* isCode */ false,
          /* canBeCut */ true,
          /* canBeFilled */ true,
        ),
      );
    }
  }
  let removable: Pinned<Vec<RemovableBytes>> = mergeRemovableBytes(plan.ranges.all(), icuRanges);
  if (isCutTemplate) removable = keepFileBackedParts(editor, removable.all());
  if (!plan.keepsTable) {
    const records = pinned(collectRemovedRanges(plan, sections.state.start));
    const encoded = encodeRemovedRanges(records.all(), usizeOf(sections.table.len()));
    const restOfTable = new AddressRange(wrapU64(sections.table.start + u64(encoded.bytes.length)), sections.table.end);
    insertRestOfTable(removable, restOfTable);
  }
  return editor.cutModel().choose(removable.all()).cutBytes();
}

function mergeRemovableBytes(plannedRanges: Lasting<PlannedRange[]>, icuRanges: Pinned<Vec<RemovableBytes>>): Vec<RemovableBytes> {
  for (const plannedRange of plannedRanges) {
    icuRanges.push(new RemovableBytes(plannedRange.range, plannedRange.isCode, plannedRange.canBeCut, plannedRange.canBeFilled));
  }
  sortPart(icuRanges.room, 0, icuRanges.length, (x, y) => orderOf(x.range.start, y.range.start));
  return icuRanges.moved();
}

function findProtectedRanges(editor: Pinned<ImageEditor>, sections: TrimSections): Vec<AddressRange> {
  const protected_ = pinned(vecOf([sections.state, sections.table]));
  const payload = editor.findSection(KnownSection.Payload);
  if (payload !== null) protected_.push(sectionRange(payload, payload.size));
  const builtins = editor.findSection(KnownSection.BuiltinModules);
  if (builtins !== null) {
    const headerBytes = minU64(builtins.size, u64(HEADER_SIZE));
    protected_.push(sectionRange(builtins, headerBytes));
  }
  return protected_.moved();
}

function rangesIntersect(first: AddressRange, second: AddressRange): boolean {
  "use inline";
  return first.start < second.end && second.start < first.end;
}

function checkRemovableBytes(editor: Pinned<ImageEditor>, removable: Lasting<RemovableBytes[]>, sections: TrimSections): void {
  const protected_ = pinned(findProtectedRanges(editor, sections));
  let previousEnd: u64 | null = null;
  for (const item of removable) {
    const range = item.range;
    if (range.start >= range.end || isSomeAnd(previousEnd, it => range.start < it)) {
      throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
    }
    previousEnd = range.end;
    if (editor.bytesAtMut(range) === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
    if (protected_.all().some(x => rangesIntersect(x, range))) {
      throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
    }
  }
}

function findRemovedRuns(removable: Lasting<RemovableBytes[]>, section: AddressRange): Vec<AddressRange> {
  const runs = pinned(new Vec<AddressRange>());
  for (const item of removable) {
    if (!rangesIntersect(item.range, section)) continue;
    const last = runs.length - 1;
    if (runs.length > 0 && runs.room[last].end === item.range.start) runs.room[last] = runs.room[last].withEnd(item.range.end);
    else runs.push(item.range);
  }
  return runs.moved();
}

function clearRemovedModuleTexts(editor: Pinned<ImageEditor>, removable: Lasting<RemovableBytes[]>): void {
  const location = editor.findSection(KnownSection.BuiltinModules);
  if (location === null) return;
  const section = sectionRange(location, location.size);
  const removed = pinned(findRemovedRuns(removable, section));
  if (removed.length === 0) return;
  // A cut that made a template may have taken texts out of the section. The index in front of them stays.
  const list = pinned(editor.fileBackedParts(section));
  let index: AddressRange;
  done: {
    if (list.length > 0) {
      const first = list.room[0];
      if (first.start === section.start) {
        index = first;
        break done;
      }
    }
    throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
  }
  const bytes = editor.bytesAtMut(index);
  if (bytes === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
  if (index.equals(section) && caught(() => Builtins.parse(bytes), ThrownBuiltinsError) instanceof ThrownBuiltinsError) return;
  const moduleCount = readU32(bytes, MODULE_COUNT_OFFSET);
  const recordsOffset = readU32(bytes, MODULE_RECORDS_OFFSET);
  const dataAddress = wrapU64(section.start + u64(readU32(bytes, MODULE_DATA_OFFSET)));
  let records: Bytes | null;
  if (recordsOffset <= bytes.length) {
    const to = moduleCount * MODULE_RECORD_BYTES;
    records = to <= bytes.length - recordsOffset ? bytes.subarray(recordsOffset, recordsOffset + to) : null;
  } else {
    records = null;
  }
  if (records === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
  const from = wrapU64(section.start + u64(recordsOffset));
  const count = Math.trunc(records.length / 24);
  for (let i = 0; i < count; i++) {
    const address: u64 = from + u64(i) * u64(MODULE_RECORD_BYTES);
    const record = records.subarray(i * 24, (i + 1) * 24);
    const textStart = wrapU64(dataAddress + u64(readU32(record, TEXT_OFFSET_IN_RECORD)));
    const text: AddressRange = new AddressRange(textStart, wrapU64(textStart + u64(readU32(record, TEXT_LENGTH_IN_RECORD))));
    const recordRange: AddressRange = new AddressRange(address, wrapU64(address + u64(MODULE_RECORD_BYTES)));
    const isTextRemoved = !text.isEmpty() && removed.all().some(x => x.contains(text));
    const isRecordRemoved = removed.all().some(x => rangesIntersect(x, recordRange));
    if (isTextRemoved && !isRecordRemoved) {
      const [from2, to] = TEXT_FIELDS_OF_RECORD;
      record.fill(0, from2, to);
    }
  }
}

function writeFills(editor: Pinned<ImageEditor>, fills: Lasting<Fill[]>): void {
  const { architecture, format } = editor;
  for (const fill of fills) {
    const bytes = editor.bytesAtMut(fill.range);
    if (bytes === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
    if (fill.isCode) writeTraps(bytes, fill.range.start, architecture, format);
    else bytes.fill(0);
  }
}

function writeTraps(bytes: Bytes, address: u64, architecture: Architecture, format: ExecutableFormat): void {
  switch (architecture) {
    case Architecture.X86_64:
      if (format === ExecutableFormat.MachO) {
        bytes.fill(X86_64_BREAKPOINT);
        return;
      }
      bytes.fill(X86_64_TRAP);
      return;
    default: {
      const count = bytes.length;
      for (let i = 0; i < count; i++) {
        const byteAddress: u64 = address + u64(i);
        bytes[i] = AARCH64_TRAP_AT_HAND[int(byteAddress & 3n)];
      }
      return;
    }
  }
}

function writeRemovalState(editor: Pinned<ImageEditor>, stateSection: AddressRange, plan: Pinned<TrimPlan>): void {
  const state = stateBytes(editor, stateSection);
  const removal = state.subarray(0);
  const self = plan.removed();
  for (const feature of FEATURE_ALL) {
    if (!featureSetContains(self, feature)) continue;
    removal[feature] = plan.removalOf(feature);
  }
  const isTestRunnerTaken = featureSetContains(plan.removed(), Feature.Test) && !featureSetContains(plan.decision.unretained, Feature.Test);
  // A trimmed process looks up the native code of each built-in in the removed ranges.
  const isTrimmed = bitOf(isTestRunnerTaken || !featureSetIsSubsetOf(plan.removed(), featureAllThatLeaveUnasked()));
  writeStateField(state, 0, bytesOf32(isTrimmed));
}

function writeStateField(state: Bytes, offset: usize, value: Bytes): void {
  state.set(value, offset);
}

function pushRemovedRange(records: Pinned<Vec<RemovedRange>>, range: AddressRange, feature: Feature, stateAddress: u64): void {
  let start = range.start;
  while (start < range.end) {
    const offset = wrapI64(wrapU64(start - stateAddress));
    const x = wrapU64(range.end - start);
    const remaining = x <= 0xffffffffn ? int(x) : 0xffffffff;
    const last = records.length - 1;
    if (
      records.length > 0 &&
      records.room[last].feature === feature &&
      records.room[last].size < 0xffffffff &&
      wrapI64(records.room[last].start + i64(records.room[last].size)) === offset
    ) {
      const added = Math.min(remaining, 0xffffffff - records.room[last].size);
      records.room[last] = records.room[last].withSize((records.room[last].size + added) >>> 0);
      start = wrapU64(start + u64(added));
    } else {
      records.push(new RemovedRange(offset, remaining, feature));
      start = wrapU64(start + u64(remaining));
    }
  }
}

function collectRemovedRanges(plan: Pinned<TrimPlan>, stateAddress: u64): Vec<RemovedRange> {
  const all = plan.ranges.all();
  const refusedEntryPoints = plan.refusedEntryPoints.all();
  const ascending = pinned(new Vec<[AddressRange, Feature]>());
  for (const item of all) ascending.push([item.range, item.namedFeature]);
  for (const refusedEntryPoint of refusedEntryPoints) ascending.push([refusedEntryPoint.range, refusedEntryPoint.namedFeature]);
  sortPart(ascending.room, 0, ascending.length, (x, y) => {
    const range = x[0];
    const range2 = y[0];
    return orderOf(range.start, range2.start);
  });
  const records = pinned(roomy<RemovedRange>(ascending.length));
  const addressRanges = ascending.all();
  for (const [range, feature] of addressRanges) pushRemovedRange(records, range, feature, stateAddress);
  return records.moved();
}

function writeRemovedRanges(editor: Pinned<ImageEditor>, plan: Pinned<TrimPlan>, sections: TrimSections): AddressRange {
  const records = pinned(collectRemovedRanges(plan, sections.state.start));
  const table = editor.bytesAtMut(sections.table);
  if (table === null) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.RangeOutsideImage });
  const encoded = encodeRemovedRanges(records.all(), table.length);
  if (encoded.dropped > 0) throw new ThrownTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable });
  table.fill(0);
  table.set(encoded.bytes.bytes());
  const firstRecord = wrapU64(sections.table.start + u64(REMOVED_RANGES_HEADER_BYTES));
  const recordsOffset: i64 = encoded.count === 0 ? i64(0) : wrapI64(wrapU64(firstRecord - sections.state.start));
  const state = stateBytes(editor, sections.state);
  writeStateField(state, 0, bytesOf32(encoded.count));
  writeStateField(state, 0, bytesOf64(wrapU64(recordsOffset)));
  return new AddressRange(wrapU64(sections.table.start + u64(encoded.bytes.length)), sections.table.end);
}

function countBytesIn(cuts: Lasting<AddressRange[]>, range: AddressRange): u64 {
  "use inline";
  let sum: u64 = 0n;
  for (const cut of cuts) {
    const end = minU64(cut.end, range.end);
    sum += saturatingSubU64(end, maxU64(cut.start, range.start));
  }
  return sum;
}

function insertRestOfTable(removable: Pinned<Vec<RemovableBytes>>, restOfTable: AddressRange): void {
  if (restOfTable.isEmpty()) return;
  const position = partitionPoint(removable.room, 0, removable.length, removableBytes => removableBytes.range.start < restOfTable.start);
  removable.insert(position, new RemovableBytes(/* range */ restOfTable, /* isCode */ false, /* canBeCut */ true, /* canBeFilled */ false));
}
