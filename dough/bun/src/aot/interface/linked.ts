"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, mappedList } from "../../../rust/vec.ts";
import { u64 } from "dough";
import type { BuildFailed as AotCompileBuildFailed } from "../compile.ts";
import { logDiagnostic } from "../diagnostics/sink.ts";
import type { CodesCode } from "../diagnostic-codes.ts";
import type { ReportMessage } from "../report/message.ts";
import { BuildFailed as InterfaceCompileBuildFailed } from "./compile.ts";
import {
  newOpaque,
  newOpaque_EntryReportEntry,
  opaqueGet_EntryReportEntry,
  opaqueGet_SourceTextsSourceTexts,
  opaqueGet_StatisticsStatistics,
} from "./index.ts";
import { importsVitest, listsLaidAnewBetweenTestFiles } from "../load/asked-by-test-runner.ts";
import { globalsThatAWindowReplaces } from "../load/globals-of-a-window.ts";
import { UnlinkedFiles, UnlinkedFilesAsNamedValues } from "../modules/unlinked-files.ts";
import { ReportEntry, toMessages } from "../report/entry.ts";
import { writeDeveloperOptions } from "../report/summary.ts";
import { Statistics, logPartOutsideStages, logTimeOutsideStages } from "../statistics.ts";
import { findImportersOnDisk } from "../test-runs/files-of-run.ts";
import type { Log } from "../../ast/index.ts";
import type { StatisticId } from "../../codegen/aot-schema-interface.ts";
import type { DynAny_3 } from "../../model/core/any.ts";
import type { AotOptions, ExplainSet } from "../../options-types/aot-options.ts";
import type { NamedValues } from "../../sema/check/aot/prototype-links.ts";
import type { Files } from "../../sema/program.ts";

export function bunAotFindImportersOutsideRun(
  root: Bytes,
  files: Lasting<Pinned<Buf>[]>,
  isCompiled: (a: Bytes) => boolean,
): Vec<Pinned<Buf> | null> {
  "use noinline";
  return findImportersOnDisk(root, files, isCompiled);
}

export function bunAotGlobalsThatAWindowReplaces(): Vec<u32> {
  "use noinline";
  return globalsThatAWindowReplaces();
}

export function bunAotImportsVitest(path: Bytes, text: Bytes): boolean {
  "use noinline";
  return importsVitest(path, text);
}

export function bunAotListsLaidAnewBetweenTestFiles(): Vec<u32> {
  "use noinline";
  return listsLaidAnewBetweenTestFiles();
}

export function bunAotLogDiagnostic(log: Log, code: CodesCode, arguments_: Lasting<Bytes[]>): void {
  "use noinline";
  logDiagnostic(log, code, arguments_);
}

export function bunAotLogPartOutsideStages(name: string): void {
  "use noinline";
  logPartOutsideStages(name);
}

export function bunAotLogTimeOutsideStages(name: string): void {
  "use noinline";
  logTimeOutsideStages(name);
}

export function bunAotNameValuesOfUnlinkedFiles(files: Files): NamedValues {
  "use noinline";
  return new UnlinkedFilesAsNamedValues(boxed(UnlinkedFiles.new(files)));
}

export function bunAotNewReportLine(kind: ExplainSet, text: Pinned<Buf>): DynAny_3 {
  "use noinline";
  return wrapEntry(ReportEntry.line(kind, text));
}

export function bunAotNewStatistics(): DynAny_3 {
  "use noinline";
  return wrapStatistics(Statistics.default());
}

export function bunAotReportEntriesToMessages(texts: DynAny_3, entries: Lasting<DynAny_3[]>): Vec<Pinned<ReportMessage>> {
  "use noinline";
  const entries2 = mappedList<DynAny_3, ReportEntry>(entries, item => opaqueGet_EntryReportEntry(item).clone());
  return toMessages(opaqueGet_SourceTextsSourceTexts(texts), entries2.all());
}

export function bunAotStatistic(statistics: DynAny_3, id: StatisticId): u64 {
  "use noinline";
  return opaqueGet_StatisticsStatistics(statistics).get(id);
}

export function bunAotWriteDeveloperOptions(options: Pinned<AotOptions>, out: Pinned<Buf>): void {
  "use noinline";
  writeDeveloperOptions(options, out);
}

function wrapStatistics(statistics: Pinned<Statistics>): DynAny_3 {
  return newOpaque(statistics);
}

export function wrapFailure(failure: AotCompileBuildFailed): InterfaceCompileBuildFailed {
  "use inline";
  return new InterfaceCompileBuildFailed(failure.stage, failure.isInternalError, wrapStatistics(failure.statistics));
}

function wrapEntry(entry: ReportEntry): DynAny_3 {
  return newOpaque_EntryReportEntry(entry);
}
