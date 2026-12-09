"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec, filled, partitionPoint, pinned, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import type { LoadsOfFile } from "./index.ts";
import { u32Cmp } from "../../common/answers.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnBodyKind,
  type StmtId,
  StmtKindTag,
  fileInIdAt,
  stmtIdFrom,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { isModuleCallOfPlugin } from "../../sema/import-sites/call-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, ComputedTargetsKind, filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable, sharedSortUnstable2 } from "../../sema/util.ts";

function isObjectLiteral(hir: Pinned<FileInInArena>, value: ExprId): boolean {
  if (hir.exprs[fileInSkipTypeAssertions(hir, value)].kind.kind === ExprKindTag.Object) return true;
  return false;
}

function settlesAtOnce(hir: Pinned<FileInInArena>, factory: ExprId): boolean {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, factory)].kind;
  if (kind.kind !== ExprKindTag.Fn) return false;
  const function_ = kind.value;
  const function2 = hir.fns[function_];
  if ((function2.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return false;
  const body = function2.body;
  switch (body.kind) {
    case FnBodyKind.None:
      return false;
    case FnBodyKind.Expr:
      return isObjectLiteral(hir, body.value);
    case FnBodyKind.Block: {
      const statements = body.value;
      const range = statements.range();
      const all = hir.ids;
      const [from, to] = range;
      const statements2 = pinned(new Vec<u32>());
      statements2.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) statements2.push(stmtIdFrom(all[i]));
      if (statements2.length === 0) return false;
      const last = statements2.room[statements2.length - 1];
      const before = subarray(statements2.room, 0, statements2.length - 1);
      const runsStraightOn = (given: StmtId): boolean => {
        const kind = hir.stmts[given].kind;
        if (
          kind.kind === StmtKindTag.Empty ||
          kind.kind === StmtKindTag.Expr ||
          kind.kind === StmtKindTag.Var ||
          kind.kind === StmtKindTag.Fn
        )
          return true;
        return false;
      };
      const kind = hir.stmts[last].kind;
      return kind.kind === StmtKindTag.Return && isObjectLiteral(hir, kind.value) && before.every(x => runsStraightOn(x));
    }
  }
}

function hasFactoryThatMayWait(hir: Pinned<FileInInArena>, call: ExprId): boolean {
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return true;
  const call2 = kind.value;
  const arguments_ = hir.calls[call2].args;
  if (arguments_.len < 2) return false;
  const factory = fileInIdAt(hir, arguments_, 1);
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, factory)].kind;
  const isNoFunction = kind2.kind === ExprKindTag.Object || kind2.kind === ExprKindTag.String;
  return !isNoFunction && !settlesAtOnce(hir, factory);
}

export function lookAtFactoriesThatMayWait(request: Pinned<FinishedFile>, found: Pinned<LoadsOfFile>): void {
  const { hir, bound, analysis } = request;
  const all = analysis.importSites;
  for (let site = 0; site < all.length; site++) {
    const written = all[site];
    const kind = written.kind;
    if (kind.kind !== ImportSiteKindTag.MockModule) continue;
    const call = kind.value;
    if (!analysis.decisions.isDeadExpr(call) && !isModuleCallOfPlugin(hir, bound, call) && hasFactoryThatMayWait(hir, call))
      found.sitesMockedByFactoriesThatMayWait.push(site >>> 0);
  }
}

class LoadsByCalls implements Value {
  constructor(
    readonly importersByStatements: Inline<Pinned<Vec<[FileId, FileId]>>>,
    readonly required: Inline<Pinned<Vec<FileId>>>,
    readonly imported: Inline<Pinned<Vec<FileId>>>,
    public requiresWhatBuildCannotTell: boolean,
  ) {}

  static default(): Pinned<LoadsByCalls> {
    "use inline";
    return new LoadsByCalls(
      /* importersByStatements */ new Vec<[u32, u32]>(),
      /* required */ new Vec<u32>(),
      /* imported */ new Vec<u32>(),
      /* requiresWhatBuildCannotTell */ false,
    );
  }
}

function addFilesNamed(answer: CodeAnswer, found: Pinned<Vec<FileId>>): boolean {
  switch (answer.kind) {
    case CodeAnswerKind.File: {
      const named = answer.value;
      found.push(named);
      break;
    }
    case CodeAnswerKind.Computed:
      if (answer.value.kind === ComputedTargetsKind.Modules) {
        const files = answer.value.files;
        found.add(files);
        break;
      }
      if (answer.value.kind === ComputedTargetsKind.All) return false;
      unreachable();
    case CodeAnswerKind.HostModule:
    case CodeAnswerKind.External:
    case CodeAnswerKind.Erased:
    case CodeAnswerKind.NotFound:
      break;
  }
  return true;
}

function findLoadsByCalls(files: Files): Pinned<LoadsByCalls> {
  const loads = LoadsByCalls.default();
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const compiledModule = filesCompiled(files, file);
    const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
    const importSites = analysis.importSites;
    const count = Math.min(importSites.length, answers.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = answers[i];
      const kind = site.kind;
      let call: ExprId;
      switch (kind.kind) {
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.ImportEquals:
          if (answer.kind === CodeAnswerKind.File) {
            const named = answer.value;
            loads.importersByStatements.push([named, file]);
          }
          continue;
        case ImportSiteKindTag.Require:
          call = kind.value;
          break;
        case ImportSiteKindTag.ImportMetaRequire:
          call = kind.value;
          break;
        case ImportSiteKindTag.ImportCall: {
          const call = kind.value;
          if (!analysis.decisions.isDeadExpr(call)) addFilesNamed(answer, loads.imported);
          continue;
        }
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.GetBuiltinModule:
        case ImportSiteKindTag.MockModule:
        case ImportSiteKindTag.ImportByTestRunner:
        case ImportSiteKindTag.RequireByTestRunner:
          continue;
      }
      if (!analysis.decisions.isDeadExpr(call)) {
        const more = !addFilesNamed(answer, loads.required);
        loads.requiresWhatBuildCannotTell ||= more;
      }
    }
  }
  sharedSortUnstable2<u32, u32>(loads.importersByStatements.all(), u32Cmp, u32Cmp);
  loads.importersByStatements.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return loads;
}

export function findFilesTakenOutBehindFactories(files: Files, mocked: Lasting<FileId[]>): Vec<FileId> {
  if (mocked.length === 0) return new Vec<u32>();
  const loads = findLoadsByCalls(files);
  if (loads.required.length === 0 && !loads.requiresWhatBuildCannotTell) return new Vec<u32>();
  const importers = loads.importersByStatements;
  const takenOut = pinned(new Vec<u32>());
  for (const mocked2 of mocked) {
    const comesToMock = pinned(vecOf(filled(files.modules.length, false)));
    const toFollow = pinned(vecOf<u32>([mocked2]));
    while (toFollow.length > 0) {
      const file = toFollow.pop();
      const old = comesToMock.room[file];
      comesToMock.room[file] = true;
      if (old) continue;
      const first = partitionPoint(importers.room, 0, importers.length, import_ => fileIdCmp(import_[0], file) < 0);
      for (let i = first; i < importers.length; i++) {
        const importer = importers.room[i];
        if (importer[0] !== file) break;
        toFollow.push(importer[1]);
      }
    }
    comesToMock.room[mocked2] = false;
    const comesToMock2 = (file: FileId): boolean => comesToMock.room[file];
    if (loads.requiresWhatBuildCannotTell || loads.required.all().some(x => comesToMock2(x))) {
      for (const item of loads.required.all()) {
        if (!comesToMock2(item)) continue;
        takenOut.push(item);
      }
      for (const item of loads.imported.all()) {
        if (!comesToMock2(item)) continue;
        takenOut.push(item);
      }
    }
  }
  sharedSortUnstable<FileId>(takenOut.all(), u32Cmp);
  takenOut.dedup((x, y) => x === y);
  return takenOut.moved();
}
