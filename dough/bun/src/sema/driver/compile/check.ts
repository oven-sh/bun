"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { USIZE_MAX, orderOf } from "../../../../rust/core.ts";
import { saturatingSubU64 } from "../../../../rust/integers.ts";
import { type Aim, aimed, defined } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { Vec, filled, mappedList, only, partitionPoint, pinned, reversePart, roomy, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { Relaxed, i64, subarray, u64, wrapI64, wrapU64 } from "dough";
import type { LoweredUnit } from "../../../aot/compile/lower-stage.ts";
import { BUN_JSC_LOGAOTPHASETIMES } from "../../../bun-core/env-var.ts";
import { Destination, printTo } from "../../../bun-core/output.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { cowDeref, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExtractIf } from "../../../model/alloc/vec/extract-if.ts";
import { watchNoMore } from "../../../model/sema/program.ts";
import { DiagnosticClass } from "../../check/aot/diagnostic-class.ts";
import { FileOrigin } from "../../check/aot/diagnostic-effect.ts";
import type { LeftOutBodies } from "../../check/aot/left-out-bodies.ts";
import type { Checker } from "../../check/flow.ts";
import { type Query, Requested } from "../../check/index.ts";
import { CheckedProgram, type CompileRequest, FileWork, type LoadedProgram, type RoleDecision } from "../compile.ts";
import { canLoseTrust, requestedDiagnostics } from "./effects.ts";
import type { PartsOfVisit } from "./parts.ts";
import { LOWERING_ROUNDS, runQueue } from "./queue.ts";
import { type Diagnostic as DriverDiagnostic, MIN_TASKS, type Report, costOfFile, equalDiagnostics } from "../index.ts";
import { type Diagnostic as SemaHirDiagnostic, DiagnosticKind, FileKind, fileInIsInJsdoc } from "../../hir.ts";
import type { FileId, Files } from "../../program.ts";
import { filesIsCompiled, filesReachedFrom } from "../../program/code-graph.ts";
import { filesMatchesOwnProjectChecks, filesModuleOptions, filesNeedsAnotherProgram } from "../../program/projects.ts";
import { filesLetTreesGoBehind } from "../../program/retire.ts";
import type { DynHost } from "../../resolve.ts";
import { sharedSortByKey } from "../../util.ts";
import { GuardedBy2 } from "../../../threading/guarded.ts";

function dropExtractIfFileIdFn(extractIfs: Pinned<ExtractIf<FileId, Lasting<FileId[]>, Aim<FileId>>>): void {
  for (;;) {
    const left = extractIfs.rest;
    if (left.length === 0) break;
    extractIfs.rest = subarray(left, 1);
    const item = left[0];
    extractIfs.kept.push(item);
  }
}

export function checkAndLower(
  loaded: Pinned<LoadedProgram>,
  host: DynHost,
  request: Pinned<CompileRequest>,
  roles: Pinned<RoleDecision>,
  filesToLower: Lasting<FileId[]>,
  lower: (a: Checker, b: FileId) => Pinned<Buf> | null,
): CheckedProgram<Pinned<Buf>> {
  const lower2 = (checker: Checker, file: FileId, given: PartsOfVisit): Pinned<Buf> | null => lower(checker, file);
  const noteCommit = (given: FileId, given2: Pinned<Buf>): void => {};
  return checkAndLowerNotingCommits_VecU8(
    loaded,
    host,
    request,
    roles,
    filesToLower,
    lower2,
    noteCommit,
    new Passes({ kind: PassCountKind.Exactly, value: 1 }, (): void => {}),
  );
}

export class Passes implements Value {
  constructor(
    readonly count: PassCount,
    readonly beforeNext: () => void,
  ) {}
}

export const enum PassCountKind {
  Exactly,
  TwoAboveBytesOfText,
}
export type PassCount =
  | { readonly kind: PassCountKind.Exactly; readonly value: usize }
  | { readonly kind: PassCountKind.TwoAboveBytesOfText; readonly value: u64 };

export function checkAndLowerNotingCommits(
  loaded: Pinned<LoadedProgram>,
  host: DynHost,
  request: Pinned<CompileRequest>,
  roles: Pinned<RoleDecision>,
  filesToLower: Lasting<FileId[]>,
  lower: (a: Checker, b: FileId, c: PartsOfVisit) => Pinned<LoweredUnit> | null | undefined,
  noteCommit: (a: FileId, b: Pinned<LoweredUnit> | null) => void,
  passes: Passes,
): CheckedProgram<Pinned<LoweredUnit> | null> {
  const files = loaded.files;
  const isCheckerRenewed = only(false);
  const checksDependencySources = request.code.checksDependencySources;
  const requested = (file: FileId): Requested => {
    if (isLeftOut(request, file)) return Requested.Types;
    let isAskedOtherwise: boolean = !filesModuleOptions(files, file).keepsTypeErrorsToItself && !loaded.isExcludedByProject(file);
    if (isAskedOtherwise) {
      const self = files.hir(file);
      cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(self.diagnostics);
      const self2 = files.hir(file);
      const diagnostics = cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(self2.diagnostics);
      isAskedOtherwise =
        (diagnostics.find(
          item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(self2, item.start),
        ) ?? null) === null;
    }
    const origin = loaded.origin(file);
    if (checksDependencySources && isAskedOtherwise && origin === FileOrigin.DependencySource && filesMatchesOwnProjectChecks(files, file))
      return Requested.All;
    return requestedDiagnostics(origin, isAskedOtherwise && !filesNeedsAnotherProgram(files, file));
  };
  const slots = pinned(slotsByFile(files, roles, filesToLower));
  const products = mappedList<FileId, Pinned<GuardedBy2<Pinned<LoweredUnit> | null | undefined>>>(filesToLower, item =>
    GuardedBy2.new<Pinned<LoweredUnit> | null | undefined>(undefined),
  );
  const toCheck = pinned(filesToCheck(loaded, request, slots.all(), requested));
  const all = toCheck.all();
  const readByEveryTask = pinned(new Vec<u32>());
  for (const item of all) {
    if (!files.module(item).isReadByEveryTask) continue;
    readByEveryTask.push(item);
  }
  const passesLeft = only<usize>(USIZE_MAX);
  const work = pinned(
    new FileWork(
      requested,
      (checker, file, parts) => {
        const slot = slots.room[file];
        if (slot !== null) {
          const product = lower(checker, file, parts);
          if (product !== undefined) {
            using made = products.room[slot].lock();
            made.unsynchronizedValue = product as Pinned<LoweredUnit> | null | undefined;
            return;
          }
        }
      },
      /* afterCommit */ (file: FileId): void => {
        let kept: Pinned<GuardedBy2<Pinned<LoweredUnit> | null | undefined>> | null = null;
        try {
          const slot = slots.room[file];
          if (slot !== null) {
            const made = products.room[slot].lock();
            kept = made;
            const product = made.unsynchronizedValue;
            if (product !== undefined) {
              noteCommit(file, product);
              return;
            }
          }
          return;
        } finally {
          if (kept !== null) kept.drop();
        }
      },
      /* freesTree */ (given: FileId): boolean => true,
      /* isLastPass */ (): boolean => passesLeft[0] === 0,
      (file, cycles) => {
        loaded.noteCyclesEntered(LOWERING_ROUNDS, file, cycles);
      },
      /* cyclesEnteredBefore */ (): Pinned<Vec<Query>> => {
        if (isCheckerRenewed[0]) return loaded.getCyclesEntered();
        return new Vec<Query>();
      },
      /* firstRound */ LOWERING_ROUNDS,
      /* leftOutBodies */ bodiesLeftOutOfCheck(request),
    ),
  );
  const passesCount = passes.count;
  let passCount: usize;
  if (passesCount.kind === PassCountKind.Exactly) {
    passCount = passesCount.value;
  } else {
    const fits = passesCount.value;
    const all = toCheck.all();
    let sum: u64 = 0n;
    for (const item of all) sum += u64(cowDeref_U8s(files.hir(item).text).length);
    if (sum > fits) passCount = passesThatWaitForNoFile(files, toCheck.all(), 2);
    else passCount = 1;
  }
  const parts = pinned(cutIntoPasses(files, toCheck, passCount));
  const logs = parts.length > 1 && BUN_JSC_LOGAOTPHASETIMES.get() === true;
  let report: Pinned<Report> | null = null;
  const given = parts.length;
  passesLeft[0] = given;
  for (const part of parts.all()) {
    const began = nanoseconds(true);
    // Before that, a new checker asks every file again.
    let was: usize = passesLeft[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(passesLeft, 0, was, was - 1);
      isDone = old === was;
      was = old;
    }
    if (was === 1) filesLetTreesGoBehind(files, part.all());
    if (report !== null) {
      loaded.renewChecker((count, each) => {
        host.parallel(count, each);
      });
      isCheckerRenewed[0] = true;
      passes.beforeNext();
    }
    const renewed = saturatingSubU64(nanoseconds(true), began);
    const fileCount = part.length;
    const next = pinned(runQueue(loaded, host, request, part, work));
    if (logs) {
      printTo(
        Destination.Stderr,
        `AOT pass of the checker | ${fileCount} files | a new checker ${new Wide(renewed / 0xf4240n, 0n).text()} ms | the pass ${new Wide(wrapU64(saturatingSubU64(nanoseconds(true), began) - renewed) / 0xf4240n, 0n).text()} ms\n`,
      );
    }
    let report3: Pinned<Report>;
    if (report === null) {
      report3 = next;
    } else {
      for (const diagnostic of next.diagnostics.all()) {
        const isKnown = diagnostic.file === null && report.diagnostics.all().some(x => equalDiagnostics(x, diagnostic));
        if (!isKnown) report.diagnostics.push(diagnostic);
      }
      report.incomplete.add(next.incomplete.all());
      report3 = report;
    }
    report = report3 as Pinned<Report> | null;
  }
  const report2 = report!;
  watchNoMore(files);
  for (const file of readByEveryTask.all()) files.freeTree(file);
  const guardedBys = products.all();
  const count = Math.min(filesToLower.length, guardedBys.length);
  const lowered = pinned(new Vec<[u32, Pinned<LoweredUnit> | null]>());
  lowered.reserve(count);
  for (let i = 0; i < count; i++) {
    const file = filesToLower[i];
    const product = guardedBys[i];
    const product2 = product.unsynchronizedValue;
    product.unsynchronizedValue = undefined;
    lowered.push([file, defined(product2)]);
  }
  sharedSortByKey<[FileId, Pinned<LoweredUnit> | null], FileId>(lowered.all(), entry => entry[0], u32Cmp);
  const diagnostics = pinned(report2.diagnostics.moved());
  const incomplete = pinned(report2.incomplete.moved());
  diagnostics.retain(diagnostic => !isReportedWithRoles(roles, diagnostic));
  diagnostics.retain(diagnostic => {
    const file = diagnostic.file;
    return !(file !== null && isLeftOut(request, file));
  });
  incomplete.retain(file => !roles.incomplete.all().some(other => other.equals(file)));
  return new CheckedProgram<Pinned<LoweredUnit> | null>(
    lowered.moved(),
    loaded.programOrigins().applyEffectsToCheck(diagnostics, checksDependencySources),
    incomplete.moved(),
  );
}

function checkAndLowerNotingCommits_VecU8(
  loaded: Pinned<LoadedProgram>,
  host: DynHost,
  request: Pinned<CompileRequest>,
  roles: Pinned<RoleDecision>,
  filesToLower: Lasting<FileId[]>,
  lower: (a: Checker, b: FileId, c: PartsOfVisit) => Pinned<Buf> | null,
  noteCommit: (a: FileId, b: Pinned<Buf>) => void,
  passes: Passes,
): CheckedProgram<Pinned<Buf>> {
  const files = loaded.files;
  const isCheckerRenewed = only(false);
  const checksDependencySources = request.code.checksDependencySources;
  const requested = (file: FileId): Requested => {
    if (isLeftOut(request, file)) return Requested.Types;
    let isAskedOtherwise: boolean = !filesModuleOptions(files, file).keepsTypeErrorsToItself && !loaded.isExcludedByProject(file);
    if (isAskedOtherwise) {
      const self = files.hir(file);
      cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(self.diagnostics);
      const self2 = files.hir(file);
      const diagnostics = cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(self2.diagnostics);
      isAskedOtherwise =
        (diagnostics.find(
          item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(self2, item.start),
        ) ?? null) === null;
    }
    const origin = loaded.origin(file);
    if (checksDependencySources && isAskedOtherwise && origin === FileOrigin.DependencySource && filesMatchesOwnProjectChecks(files, file))
      return Requested.All;
    return requestedDiagnostics(origin, isAskedOtherwise && !filesNeedsAnotherProgram(files, file));
  };
  const slots = pinned(slotsByFile(files, roles, filesToLower));
  const products = mappedList<FileId, Pinned<GuardedBy2<Pinned<Buf> | null>>>(filesToLower, item =>
    GuardedBy2.new<Pinned<Buf> | null>(null),
  );
  const toCheck = pinned(filesToCheck(loaded, request, slots.all(), requested));
  const all = toCheck.all();
  const readByEveryTask = pinned(new Vec<u32>());
  for (const item of all) {
    if (!files.module(item).isReadByEveryTask) continue;
    readByEveryTask.push(item);
  }
  const passesLeft = only<usize>(USIZE_MAX);
  const work = pinned(
    new FileWork(
      requested,
      (checker, file, parts) => {
        const slot = slots.room[file];
        if (slot !== null) {
          const product = lower(checker, file, parts);
          if (product !== null) {
            using made = products.room[slot].lock();
            made.unsynchronizedValue = product as Pinned<Buf> | null;
            return;
          }
        }
      },
      /* afterCommit */ (file: FileId): void => {
        let kept: Pinned<GuardedBy2<Pinned<Buf> | null>> | null = null;
        try {
          const slot = slots.room[file];
          if (slot !== null) {
            const made = products.room[slot].lock();
            kept = made;
            const product = made.unsynchronizedValue;
            if (product !== null) {
              noteCommit(file, product);
              return;
            }
          }
          return;
        } finally {
          if (kept !== null) kept.drop();
        }
      },
      /* freesTree */ (given: FileId): boolean => true,
      /* isLastPass */ (): boolean => passesLeft[0] === 0,
      (file, cycles) => {
        loaded.noteCyclesEntered(LOWERING_ROUNDS, file, cycles);
      },
      /* cyclesEnteredBefore */ (): Pinned<Vec<Query>> => {
        if (isCheckerRenewed[0]) return loaded.getCyclesEntered();
        return new Vec<Query>();
      },
      /* firstRound */ LOWERING_ROUNDS,
      /* leftOutBodies */ bodiesLeftOutOfCheck(request),
    ),
  );
  const passesCount = passes.count;
  let passCount: usize;
  if (passesCount.kind === PassCountKind.Exactly) {
    passCount = passesCount.value;
  } else {
    const fits = passesCount.value;
    const all = toCheck.all();
    let sum: u64 = 0n;
    for (const item of all) sum += u64(cowDeref_U8s(files.hir(item).text).length);
    if (sum > fits) passCount = passesThatWaitForNoFile(files, toCheck.all(), 2);
    else passCount = 1;
  }
  const parts = pinned(cutIntoPasses(files, toCheck, passCount));
  const logs = parts.length > 1 && BUN_JSC_LOGAOTPHASETIMES.get() === true;
  let report: Pinned<Report> | null = null;
  const given = parts.length;
  passesLeft[0] = given;
  for (const part of parts.all()) {
    const began = nanoseconds(true);
    // Before that, a new checker asks every file again.
    let was: usize = passesLeft[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(passesLeft, 0, was, was - 1);
      isDone = old === was;
      was = old;
    }
    if (was === 1) filesLetTreesGoBehind(files, part.all());
    if (report !== null) {
      loaded.renewChecker((count, each) => {
        host.parallel(count, each);
      });
      isCheckerRenewed[0] = true;
      passes.beforeNext();
    }
    const renewed = saturatingSubU64(nanoseconds(true), began);
    const fileCount = part.length;
    const next = pinned(runQueue(loaded, host, request, part, work));
    if (logs) {
      printTo(
        Destination.Stderr,
        `AOT pass of the checker | ${fileCount} files | a new checker ${new Wide(renewed / 0xf4240n, 0n).text()} ms | the pass ${new Wide(wrapU64(saturatingSubU64(nanoseconds(true), began) - renewed) / 0xf4240n, 0n).text()} ms\n`,
      );
    }
    let report3: Pinned<Report>;
    if (report === null) {
      report3 = next;
    } else {
      for (const diagnostic of next.diagnostics.all()) {
        const isKnown = diagnostic.file === null && report.diagnostics.all().some(x => equalDiagnostics(x, diagnostic));
        if (!isKnown) report.diagnostics.push(diagnostic);
      }
      report.incomplete.add(next.incomplete.all());
      report3 = report;
    }
    report = report3 as Pinned<Report> | null;
  }
  const report2 = report!;
  watchNoMore(files);
  for (const file of readByEveryTask.all()) files.freeTree(file);
  const guardedBys = products.all();
  const count = Math.min(filesToLower.length, guardedBys.length);
  const lowered = pinned(new Vec<[u32, Pinned<Buf>]>());
  lowered.reserve(count);
  for (let i = 0; i < count; i++) {
    const file = filesToLower[i];
    const product = guardedBys[i];
    const product2 = product.unsynchronizedValue;
    product.unsynchronizedValue = null;
    lowered.push([file, product2!]);
  }
  sharedSortByKey<[FileId, Pinned<Buf>], FileId>(lowered.all(), entry => entry[0], u32Cmp);
  const diagnostics = pinned(report2.diagnostics.moved());
  const incomplete = pinned(report2.incomplete.moved());
  diagnostics.retain(diagnostic => !isReportedWithRoles(roles, diagnostic));
  diagnostics.retain(diagnostic => {
    const file = diagnostic.file;
    return !(file !== null && isLeftOut(request, file));
  });
  incomplete.retain(file => !roles.incomplete.all().some(other => other.equals(file)));
  return new CheckedProgram<Pinned<Buf>>(
    lowered.moved(),
    loaded.programOrigins().applyEffectsToCheck(diagnostics, checksDependencySources),
    incomplete.moved(),
  );
}

const THREADS_OF_A_PASS: usize = 16;

function passesThatWaitForNoFile(files: Files, toCheck: Lasting<FileId[]>, most: usize): usize {
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of toCheck) {
    const item2 = cowDeref_U8s(files.hir(item).text).length;
    if (top === null || orderOf(item2, top) >= 0) {
      best = item2;
      top = item2;
    }
  }
  const largest = Math.max(best ?? 0, 1);
  let sum: usize = 0;
  for (const item of toCheck) sum += cowDeref_U8s(files.hir(item).text).length;
  return Math.min(Math.max(Math.trunc(sum / (largest * THREADS_OF_A_PASS)), 1), Math.max(most, 1));
}

function cutIntoPasses(files: Files, toCheck: Pinned<Vec<FileId>>, count: usize): Vec<Pinned<Vec<FileId>>> {
  if (count < 2 || toCheck.length < 2) return vecOf<Pinned<Vec<u32>>>([toCheck]);
  const all = toCheck.all();
  let sum: usize = 0;
  for (const item of all) sum += costOfFile(files, item);
  const leastCost = Math.trunc(sum / MIN_TASKS);
  // The types of a JavaScript file come out of its code. A check begins with the large ones, so that others find their types.
  const old = toCheck;
  toCheck = new Vec<u32>();
  const list = pinned(vecOf(old.all()));
  const iterator: Pinned<ExtractIf<FileId, Lasting<FileId[]>, Aim<FileId>>> = new ExtractIf<FileId, Lasting<FileId[]>, Aim<FileId>>(
    toCheck,
    list.all(),
    file => files.hir(aimed(file)).isJs && costOfFile(files, aimed(file)) >= leastCost,
  );
  const largeScripts = pinned(new Vec<u32>());
  try {
    for (;;) {
      const next = iterator.next<u32>();
      if (next === null) break;
      largeScripts.push(next);
    }
  } finally {
    dropExtractIfFileIdFn(iterator);
  }
  const positionOf2 = pinned(vecOf<u32>(filled<u32>(files.modules.length, 0xffffffff)));
  const toCheckAll = toCheck.all();
  const toCheckAllCount = toCheckAll.length;
  for (let i = 0; i < toCheckAllCount; i++) {
    const file = toCheckAll[i];
    positionOf2.room[file] = i;
  }
  const changes = pinned(vecOf(filled<i64>(toCheck.length + 1, 0n)));
  const sizesSoFar = pinned(roomy<usize>(toCheck.length + 1));
  const largeScriptsAll = largeScripts.all();
  let sum2: usize = 0;
  for (const item of largeScriptsAll) sum2 += cowDeref_U8s(files.hir(item).text).length;
  let soFar: usize = sum2;
  const all2 = toCheck.all();
  const count2 = all2.length;
  for (let i = 0; i < count2; i++) {
    const file = all2[i];
    sizesSoFar.push(soFar);
    const more = cowDeref_U8s(files.hir(file).text).length;
    soFar += more;
    const module = files.module(file);
    const edges = module.edges;
    const codeEdges = module.codeEdges;
    for (const other of edges) {
      const other2 = positionOf2.room[other];
      if (other2 !== 0xffffffff && other2 !== i) {
        const at = Math.min(i, other2) + 1;
        changes.room[at] = wrapI64(changes.room[at] + 1n);
        const at2 = Math.max(i, other2) + 1;
        changes.room[at2] = wrapI64(changes.room[at2] - 1n);
      }
    }
    for (const other of codeEdges) {
      const other2 = positionOf2.room[other];
      if (other2 !== 0xffffffff && other2 !== i) {
        const at = Math.min(i, other2) + 1;
        changes.room[at] = wrapI64(changes.room[at] + 1n);
        const at2 = Math.max(i, other2) + 1;
        changes.room[at2] = wrapI64(changes.room[at2] - 1n);
      }
    }
  }
  sizesSoFar.push(soFar);
  const end = changes.length;
  for (let at = 1; at < end; at++) changes.room[at] = wrapI64(changes.room[at] + changes.room[at - 1]);
  const share = Math.max(Math.trunc(soFar / count), 1);
  const cuts = pinned(new Vec<usize>());
  for (let cut = 1; cut < count; cut++) {
    const least = share * cut - Math.trunc(share / 6);
    const most = share * cut + Math.trunc(share / 10);
    const first = partitionPoint(sizesSoFar.room, 0, sizesSoFar.length, given => given < least);
    const last = partitionPoint(sizesSoFar.room, 0, sizesSoFar.length, given => given <= most);
    const first2 = Math.max(first, cuts.length > 0 ? cuts.room[cuts.length - 1] + 1 : 1);
    const end = Math.min(last, toCheck.length);
    let best: usize | null = null;
    let top: i64 | null = null;
    for (let item = first2; item < end; item++) {
      const key = changes.room[item];
      if (top === null || orderOf(key, top) < 0) {
        best = item;
        top = key;
      }
    }
    if (best !== null) cuts.push(best);
  }
  if (BUN_JSC_LOGAOTPHASETIMES.get() === true) {
    for (const cut of cuts.all()) {
      printTo(
        Destination.Stderr,
        `AOT passes of the checker | a cut in front of file ${cut} of ${toCheck.length}, behind ${0 + Math.trunc(sizesSoFar.room[cut] / 0x400)} of ${0 + Math.trunc(soFar / 0x400)} KB | ${changes.room[cut]} references go across it\n`,
      );
    }
  }
  const parts = pinned(roomy<Pinned<Vec<u32>>>(cuts.length + 1));
  const cutsAll = cuts.all();
  for (let i = cutsAll.length - 1; i >= 0; i--) {
    const cut = cutsAll[i];
    parts.push(toCheck.splitOff(cut));
  }
  toCheck.add(largeScripts.all());
  sharedSortByKey<FileId, u32>(toCheck.all(), given => files.rankOfFile(given), u32Cmp);
  parts.push(toCheck);
  reversePart(parts.room, 0, parts.length);
  return parts.moved();
}

function isLeftOut(request: Pinned<CompileRequest>, file: FileId): boolean {
  return bodiesLeftOutOfCheck(request)?.containsFile(file) === true;
}

function bodiesLeftOutOfCheck(request: Pinned<CompileRequest>): LeftOutBodies | null {
  "use inline";
  if (request.code.looksForTypeErrors) return null;
  return request.leftOutBodies;
}

function isReportedWithRoles(roles: Pinned<RoleDecision>, diagnostic: Pinned<DriverDiagnostic>): boolean {
  const file = diagnostic.file;
  if (file !== null) return roles.isChecked(file);
  return roles.diagnostics.all().some(x => equalDiagnostics(x.diagnostic, diagnostic));
}

function slotsByFile(files: Files, roles: Pinned<RoleDecision>, filesToLower: Lasting<FileId[]>): Vec<u32 | null> {
  const slots = pinned(vecOf(filled<u32 | null>(files.modules.length, null)));
  const count = filesToLower.length;
  for (let i = 0; i < count; i++) {
    const file = filesToLower[i];
    slots.room[file] = i as u32 | null;
  }
  return slots.moved();
}

function filesToCheck(
  loaded: Pinned<LoadedProgram>,
  request: Pinned<CompileRequest>,
  slots: Lasting<(u32 | null)[]>,
  requested: (a: FileId) => Requested,
): Vec<FileId> {
  const files = loaded.files;
  const isReached = pinned(filesReachedFrom(files, vecCopied<u32>(files.codeGraph.entryPoints)));
  const end = files.modules.length;
  const toCheck = pinned(new Vec<u32>());
  for (let i = 0; i < end; i++) {
    const file = i >>> 0;
    if (!(
      slots[file] !== null ||
      (isReached.room[file] &&
        !canLoseTrust(loaded.origin(file)) &&
        requested(file) !== Requested.Types &&
        isCheckedByKind(files, file) &&
        !isLeftOut(request, file))
    ))
      continue;
    toCheck.push(file);
  }
  sharedSortByKey<FileId, u32>(toCheck.all(), given => files.rankOfFile(given), u32Cmp);
  return toCheck.moved();
}

function isCheckedByKind(files: Files, file: FileId): boolean {
  const module = files.module(file);
  const options = files.options;
  switch (module.facts.kind) {
    case FileKind.Json:
      return files.hir(file).hasParseDiagnostics;
    case FileKind.Declaration:
      return !options.skipLibCheck && !(options.skipDefaultLibCheck && module.isLib);
    default:
      return filesIsCompiled(files, file);
  }
}
