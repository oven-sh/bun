"use on demand";
"use among threads";
import { Buf } from "../../../../../rust/buf.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { orderOf } from "../../../../../rust/core.ts";
import { Records } from "../../../../../rust/records.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { HashMap } from "../../../../model/std/collections/hash/map.ts";
import { checkerIsInCompileBuild } from "../compiled-file.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import { checkEarlyErrors } from "../early-errors.ts";
import { reportHirDiagnostics, settled } from "../../errors.ts";
import type { FileDirectives } from "../../errors-aliases.ts";
import type { Checker } from "../../flow.ts";
import { Requested, checkerHir } from "../../index.ts";
import type { Reported } from "../../sink.ts";
import {
  DiagnosticKind,
  FLAGS_AMBIENT,
  FileKind,
  fileInIsInCopiedFactory,
  fileInIsInJsdoc,
  fileInSetEarlyErrorsInEvaluations,
  fileInWrittenTextEnd,
  modifierKindFlag,
} from "../../../hir.ts";
import { format, message } from "../../../messages.ts";
import { type FileId, OfFileId } from "../../../program.ts";

function reportsEarlyErrorsAlone(self: Checker, file: FileId): boolean {
  const expected = self.expected;
  if (expected === Requested.EarlyErrors || expected === Requested.All) return checkerIsInCompileBuild(self, file);
  return false;
}

function prepareGrammarChecks(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const all = hir.modifiers;
  self.hasAmbientContext = hir.kind === FileKind.Declaration || all.some(x => modifierKindFlag(x.kind) === FLAGS_AMBIENT);
  self.reparsedForAwait = null;
}

function findEarlyErrors(self: Checker, file: FileId, keepsGrammar: boolean): Records<Reported> {
  const from = self.reported.length;
  if (!checkerHir(self, file).hasParseDiagnostics) reportHirDiagnostics(self, file, [DiagnosticKind.Grammar]);
  reportHirDiagnostics(self, file, [DiagnosticKind.Checker]);
  let fromParser: usize = self.reported.length - from;
  checkEarlyErrors(self, file);
  let found: Pinned<Records<Reported>> = self.reported.splitOff(from);
  const hir = checkerHir(self, file);
  found.retain(d => {
    const isFromParser = fromParser > 0;
    fromParser = Math.max(fromParser - 1, 0);
    const class2 = d.class_;
    const isKept = class2 === DiagnosticClass.EarlyError || (class2 === DiagnosticClass.TypeScriptGrammar && keepsGrammar && isFromParser);
    return d.file === file && isKept && !fileInIsInJsdoc(hir, d.start);
  });
  const list = hir.copiedFactories;
  if ((list !== null ? list.all() : []).length !== 0) found.retain(d => !fileInIsInCopiedFactory(hir, d.start));
  const knownEvaluations = hir.knownEvaluations;
  if ((knownEvaluations !== null ? knownEvaluations.all() : []).length !== 0) {
    const end = fileInWrittenTextEnd(hir);
    const all = found.all();
    const yes = pinned(new Records<Reported>());
    const no = pinned(new Records<Reported>());
    for (const item of all) {
      if (item.start <= end) yes.push(item);
      else no.push(item);
    }
    found = yes;
    const reporteds = no.all();
    const vec = pinned(new Vec<u32>());
    vec.reserve(reporteds.length);
    for (const reported of reporteds) vec.push(reported.start);
    fileInSetEarlyErrorsInEvaluations(hir, vec.all());
  }
  const all = found.all();
  let best: Pinned<Reported> | null = null;
  let top: [u32, u32] | null = null;
  for (const item of all) {
    if (item.class_ !== DiagnosticClass.EarlyError) continue;
    const key: [u32, u32] = [item.start, item.code];
    let holds: boolean;
    if (top === null) {
      holds = true;
    } else {
      const x = key[0];
      const topX = top[0];
      const keyX = key[1];
      const x2 = top[1];
      holds = (orderOf(x, topX) || orderOf(keyX, x2)) < 0;
    }
    if (holds) {
      best = item;
      top = key;
    }
  }
  if (best !== null) {
    const sentence = pinned(new Buf());
    const category = message(best.code);
    if (category !== null) {
      const template = category[1];
      format(sentence, template, best.args);
    }
    self.fileWithEarlyError = file;
    self.firstEarlyError = [sentence, best.start];
  }
  return found.moved();
}

export function foundEarlyError(self: Checker, file: FileId): boolean {
  return self.fileWithEarlyError === file;
}

export function firstEarlyError(self: Checker, file: FileId): [Bytes, u32] | null {
  "use inline";
  const [sentence, start] = self.firstEarlyError;
  return foundEarlyError(self, file) ? [sentence.bytes(), start] : null;
}

export function earlyErrorsOfUncheckedFile(self: Checker, file: FileId): Records<Reported> {
  const isJson = checkerHir(self, file).kind === FileKind.Json;
  if (isJson || !reportsEarlyErrorsAlone(self, file)) return new Records<Reported>();
  prepareGrammarChecks(self, file);
  const all = findEarlyErrors(self, file, true).all();
  const directives = pinned(HashMap.default2<FileId, Pinned<FileDirectives> | null, typeof OfFileId>(OfFileId));
  const records = pinned(new Records<Reported>());
  for (const item of all) {
    const reported = settled(self, item, directives);
    if (reported === null) continue;
    records.push(reported);
  }
  return records.moved();
}

export function reportEarlyErrors(self: Checker, file: FileId): void {
  if (!checkerIsInCompileBuild(self, file)) return;
  const found = pinned(findEarlyErrors(self, file, false));
  self.reported.add(found.all());
}

export function isUnconditionalError(self: Checker, d: Pinned<Reported>): boolean {
  "use inline";
  return d.class_ === DiagnosticClass.EarlyError && checkerIsInCompileBuild(self, d.file);
}
