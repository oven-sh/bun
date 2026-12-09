"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type ListLike, Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { type JsError, ThrownJsError } from "../../bun-core/global.ts";
import { sliceToNul } from "../../bun-core/index.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { Image } from "../../exe-format/builtins.ts";
import { uncutReasonName } from "../../exe-format/cut-model.ts";
import { ThrownExeFormatErrorError, errorName, viaMachoError } from "../../exe-format/error.ts";
import { ExecutableFormat, VecU8AsImageBytes, readBytesAt } from "../../exe-format/image.ts";
import { MachoFile } from "../../exe-format/macho.ts";
import { jsGlobalObjectThrow } from "../../jsc/jsglobal-object.ts";
import { TrimRequest } from "../../options-types/trim.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { CREAT, TRUNC, WRONLY } from "../../sys/index.ts";
import { apply } from "../../trim/apply.ts";
import { ThrownTrimError, type TrimError, trimErrorWriteMessage } from "../../trim/error.ts";
import {
  ExecutableSettings,
  type IcuPackage,
  type RemovableRange,
  TrimInput,
  type TrimSummary,
  type TrimTable,
  type UnseenCode,
  UsedFeature,
  UsedFeatures,
  UsedLocalesKind,
  edgeStrengthFmt,
} from "../../trim/model.ts";
import { planPlan } from "../../trim/plan.ts";
import { featureSetContains } from "../../trim/removable-features/feature-set.ts";
import { Feature, type TrimFeature, featureFromName, featureName } from "../../trim/removable-features/index.ts";
import { FEATURE_ALL } from "../../trim/removable-features/index-tables.ts";
import {
  type EntryPointNeeds,
  type FeatureEdge,
  type IcuItemRun,
  type IcuLanguage,
  type ModuleText,
  readTrimTable as tableReadTrimTable,
} from "../../trim/table.ts";

export function trimExecutable(path: Bytes, out: Bytes, featureNames: Bytes, usedFeatureNames: Bytes): Buf {
  const features = pinned(parseFeatureNames(featureNames));
  const usedFeatures = pinned(parseFeatureNames(usedFeatureNames));
  let bytes: Pinned<Buf> = readExecutable(path);
  const request = pinned(
    new TrimRequest(
      /* removesUnused */ usedFeatures.length !== 0,
      /* allow */ new Vec<TrimFeature>(),
      /* remove */ new Vec<TrimFeature>(),
      /* removeInternal */ features.moved(),
      /* locales */ null,
      /* logs */ false,
      /* isTemplate */ false,
    ),
  );
  let used: Pinned<UsedFeatures>;
  if (usedFeatures.length === 0) {
    used = UsedFeatures.default();
  } else {
    const namesBunBuild = usedFeatures.all().includes(Feature.Bundler);
    const canReachTestRunner = usedFeatures.all().includes(Feature.Test);
    const all = usedFeatures.all();
    used = new UsedFeatures(
      /* features */ mappedList<Feature, UsedFeature>(all, item => namedUseOf(item)).moved(),
      /* causes */ new Vec<UnseenCode>(),
      { kind: UsedLocalesKind.Unknown, value: null },
      /* startsWorkersFromUnseenCode */ true,
      namesBunBuild,
      canReachTestRunner,
    );
  }
  const summary = trimInMemory(bytes, used, request);
  if (summary.format === ExecutableFormat.MachO) {
    let result: Pinned<Buf>;
    try {
      result = signMacho(bytes.bytes());
    } catch (e) {
      if (!(e instanceof ThrownExeFormatErrorError)) throw e;
      throw new ThrownJsError(jsGlobalObjectThrow(errorName(e.error)));
    }
    bytes = result;
  }
  try {
    writeExecutable(out, bytes.bytes());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownJsError(jsGlobalObjectThrow(displayed(e.error)));
  }
  return describeSummary(summary);
}

function namedUseOf(feature: Feature): UsedFeature {
  return new UsedFeature(feature, true);
}

export function readTrimTable(path: Bytes): Buf {
  const bytes = pinned(readExecutable(path));
  const trimTable = viaTrimError(() => tableReadTrimTable(pinned(new Image(bytes.length, imageOver(bytes.bytes())))));
  return describeTable(trimTable);
}

function trimInMemory(bytes: Pinned<Buf>, used: Pinned<UsedFeatures>, request: Pinned<TrimRequest>): Pinned<TrimSummary> {
  const settings = ExecutableSettings.default();
  const trimPlan = viaTrimError(() =>
    planPlan(new TrimInput(used, settings, request), pinned(new Image(bytes.length, imageOver(bytes.bytes())))),
  );
  return viaTrimError(() => apply(new VecU8AsImageBytes(bytes), trimPlan));
}

function parseFeatureNames(names: Bytes): Vec<Feature> {
  const iterator = split(names, letters("\n"));
  const all = pinned(new Vec<Feature>());
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    if (name.length === 0) continue;
    const feature = featureFromName(name);
    if (feature === null) {
      throw new ThrownJsError(jsGlobalObjectThrow(`unknown feature "${asUtf8(name)}"`));
    }
    all.push(feature);
  }
  return all.moved();
}

function readExecutable(path: Bytes): Buf {
  let result: Pinned<Buf>;
  try {
    result = File.readFromFd(fdCwd(), path);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownJsError(jsGlobalObjectThrow(displayed(e.error)));
  }
  return result.moved();
}

function writeExecutable(path: Bytes, bytes: Bytes): void {
  using made = pinned(File.openat(fdCwd(), path, WRONLY | CREAT | TRUNC, 493));
  made.writeAll(bytes);
}

function signMacho(bytes: Bytes): Buf {
  const file2 = viaMachoError(() => MachoFile.init(bytes, 0));
  using file: Pinned<MachoFile> = file2;
  const signed = pinned(new Buf());
  const written = file2.buildAndSign(signed);
  signed.truncate(written);
  return signed.moved();
}

function imageOver(bytes: Bytes): (a: usize, b: Bytes) => boolean {
  "use inline";
  return (offset: usize, buffer: Bytes): boolean => readBytesAt(bytes, offset, buffer);
}

function throwTrimError(error: TrimError): JsError {
  "use inline";
  const message = pinned(new Buf());
  trimErrorWriteMessage(error, message);
  return jsGlobalObjectThrow(asUtf8(message.bytes()));
}

function writeNumber(out: Pinned<Buf>, number: u64): void {
  out.addText(String(number));
}

function writeBoolean(out: Pinned<Buf>, value: boolean): void {
  "use inline";
  out.add(value ? letters("true") : letters("false"));
}

function writeArray<T_, U extends ListLike<T_>>(out: Pinned<Buf>, items: U, writeItem: (a: Pinned<Buf>, b: T_) => void): void {
  out.push(ch("["));
  const all = items.all();
  for (let position = 0; position < all.length; position++) {
    const item = all[position];
    if (position > 0) out.push(ch(","));
    writeItem(out, item);
  }
  out.push(ch("]"));
}

function writeArray_FeatureEdgeFeatureEdgesFn(
  out: Pinned<Buf>,
  items: Lasting<FeatureEdge[]>,
  writeItem: (a: Pinned<Buf>, b: FeatureEdge) => void,
): void {
  "use inline";
  out.push(ch("["));
  for (let position = 0; position < items.length; position++) {
    const item = items[position];
    if (position > 0) out.push(ch(","));
    writeItem(out, item);
  }
  out.push(ch("]"));
}

function writeArray_FeatureSetVecFeatureSetFn(
  out: Pinned<Buf>,
  items: Pinned<Vec<Lasting<u64[]>>>,
  writeItem: (a: Pinned<Buf>, b: Lasting<u64[]>) => void,
): void {
  out.push(ch("["));
  const all = items.all();
  for (let position = 0; position < all.length; position++) {
    const item = all[position];
    if (position > 0) out.push(ch(","));
    writeItem(out, item);
  }
  out.push(ch("]"));
}

function writeFeatureIndex(out: Pinned<Buf>, feature: Feature): void {
  writeNumber(out, u64(feature));
}

function writeEdge(out: Pinned<Buf>, edge: FeatureEdge): void {
  out.addShort(0x3a226d6f7266227bn, 8);
  writeFeatureIndex(out, edge.from);
  out.addShort(0x3a226f74222cn, 6);
  writeFeatureIndex(out, edge.to);
  out.addText(',"strength":');
  jsonStringify(bytesOf(formatted(f => edgeStrengthFmt(edge.strength, f))), out);
  out.addText(',"isFollowed":');
  writeBoolean(out, edge.isFollowed);
  out.push(ch("}"));
}

function writeRange(out: Pinned<Buf>, range: RemovableRange): void {
  out.addText('{"start":');
  writeNumber(out, range.range.start);
  out.addShort(0x3a22646e65222cn, 7);
  writeNumber(out, range.range.end);
  out.addShort(0x3a22746573222cn, 7);
  writeNumber(out, u64(range.set));
  out.addText(',"isCode":');
  writeBoolean(out, range.isCode);
  out.addText(',"canBeCut":');
  writeBoolean(out, range.canBeCut);
  out.addText(',"canBeFilled":');
  writeBoolean(out, range.canBeFilled);
  out.push(ch("}"));
}

function writeIcuRun(out: Pinned<Buf>, run: IcuItemRun): void {
  out.addText('{"firstItem":');
  writeNumber(out, u64(run.firstItem));
  out.addText(',"itemCount":');
  writeNumber(out, u64(run.itemCount));
  out.addShort(0x3a22746573222cn, 7);
  writeNumber(out, u64(run.set));
  const group = run.localeGroup;
  if (group !== null) {
    out.addText(',"localeGroup":');
    writeNumber(out, u64(group));
  }
  out.push(ch("}"));
}

function writeIcuPackage(out: Pinned<Buf>, package_: IcuPackage): void {
  out.addText('{"start":');
  writeNumber(out, package_.range.start);
  out.addShort(0x3a22646e65222cn, 7);
  writeNumber(out, package_.range.end);
  out.addShort(0x3a22736e7572222cn, 8);
  writeArray<IcuItemRun, Pinned<Vec<IcuItemRun>>>(out, package_.runs, writeIcuRun);
  out.push(ch("}"));
}

function writeIcuLanguage(out: Pinned<Buf>, language: Pinned<IcuLanguage>): void {
  out.addShort(0x3a22656d616e227bn, 8);
  jsonStringify(sliceToNul(language.name), out);
  out.addText(',"group":');
  writeNumber(out, u64(language.group));
  out.push(ch("}"));
}

function writeModuleText(out: Pinned<Buf>, text: ModuleText): void {
  out.addText('{"start":');
  writeNumber(out, text.range.start);
  out.addShort(0x3a22646e65222cn, 7);
  writeNumber(out, text.range.end);
  out.addText(',"module":');
  writeNumber(out, u64(text.module));
  out.addShort(0x3a22746573222cn, 7);
  writeNumber(out, u64(text.set));
  const readers = text.readers;
  if (readers !== null) {
    out.addText(',"readers":');
    writeNumber(out, u64(readers));
  }
  out.addText(',"canBeCut":');
  writeBoolean(out, text.canBeCut);
  out.addText(',"canBeFilled":');
  writeBoolean(out, text.canBeFilled);
  out.push(ch("}"));
}

function writeEntryPointNeeds(out: Pinned<Buf>, entry: EntryPointNeeds): void {
  out.addText('{"start":');
  writeNumber(out, entry.range.start);
  out.addShort(0x3a22646e65222cn, 7);
  writeNumber(out, entry.range.end);
  out.addShort(0x3a226e776f222cn, 7);
  writeNumber(out, u64(entry.own));
  const all: Lasting<[string, u16 | null][]> = [
    ["always", entry.always],
    ["sometimes", entry.sometimes],
  ];
  for (const [name, set] of all) {
    if (set !== null) {
      out.addShort(0x222cn, 2);
      out.addText(name);
      out.addShort(0x3a22n, 2);
      writeNumber(out, u64(set));
    }
  }
  out.push(ch("}"));
}

function describeSummary(summary: Pinned<TrimSummary>): Buf {
  const out = pinned(new Buf());
  out.addText('{"removed":');
  out.push(ch("["));
  let count = 0;
  for (const position of FEATURE_ALL) {
    if (!featureSetContains(summary.removed, position)) continue;
    const i = count++;
    if (i > 0) out.push(ch(","));
    jsonStringify(bytesOf(featureName(position)), out);
  }
  out.push(ch("]"));
  out.addText(',"removedBytes":');
  writeNumber(out, summary.removedBytes());
  out.addText(',"fileBytesSaved":');
  writeNumber(out, summary.fileBytesSaved);
  out.addText(',"uncutReason":');
  const uncut = summary.uncut;
  if (uncut !== null) jsonStringify(bytesOf(uncutReasonName(uncut.reason)), out);
  else out.addShort(0x6c6c756en, 4);
  out.push(ch("}"));
  return out.moved();
}

function describeTable(table: Pinned<TrimTable>): Buf {
  const out = pinned(new Buf());
  out.addText('{"featuresHash":"');
  writeNumber(out, table.featuresHash);
  out.addText('","baseAddress":');
  writeNumber(out, table.baseAddress);
  out.addText(',"edges":');
  writeArray_FeatureEdgeFeatureEdgesFn(out, table.edges.asSlice(), writeEdge);
  out.addShort(0x3a2273746573222cn, 8);
  writeArray_FeatureSetVecFeatureSetFn(out, table.sets, (out2, set) => {
    out2.push(ch("["));
    let count = 0;
    for (const position of FEATURE_ALL) {
      if (!featureSetContains(set, position)) continue;
      const i = count++;
      if (i > 0) out2.push(ch(","));
      writeFeatureIndex(out2, position);
    }
    out2.push(ch("]"));
  });
  out.addText(',"ranges":');
  writeArray<RemovableRange, Pinned<Vec<RemovableRange>>>(out, table.ranges, writeRange);
  out.addText(',"icuPackages":');
  writeArray<IcuPackage, Pinned<Vec<IcuPackage>>>(out, table.icuPackages, writeIcuPackage);
  out.addText(',"icuLanguages":');
  writeArray<Pinned<IcuLanguage>, Pinned<Vec<Pinned<IcuLanguage>>>>(out, table.icuLanguages, writeIcuLanguage);
  out.addText(',"moduleTexts":');
  writeArray<ModuleText, Pinned<Vec<ModuleText>>>(out, table.moduleTexts, writeModuleText);
  out.addText(',"entryPointNeeds":');
  writeArray<EntryPointNeeds, Pinned<Vec<EntryPointNeeds>>>(out, table.entryPointNeeds, writeEntryPointNeeds);
  out.push(ch("}"));
  return out.moved();
}

function viaTrimError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownTrimError)) throw e;
    throw new ThrownJsError(throwTrimError(e.error));
  }
}
