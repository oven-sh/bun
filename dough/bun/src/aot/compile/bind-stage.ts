"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, endsWith, endsWithText, isSame, isText, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Absent } from "../../../rust/system.ts";
import { Pulled, Vec, chunkByList, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, ctz64, letters, subarray, u64, wrapU64 } from "dough";
import { BuiltinValuePaths, builtinTypePaths } from "../builtins/type-paths.ts";
import { BoundBuild, BoundProject, type LoadedBuild, type LoadedProject, buildBesideRunner, buildParallelRunner } from "../compile.ts";
import { describeGuessedFiles, describeSilentFailure, findGuessedNames, refuseGuessedFile } from "./guessed-workers.ts";
import { type Build, mayFailWhereLoaded } from "./lower-stage.ts";
import {
  LeftOutCode,
  ProgramReachInput,
  type ReachedModules,
  findLeftOutCodeSeedingLast,
  findRootFoldersSpelled,
  loaderHookName,
} from "./program-reach.ts";
import { collectNamesFollowed, collectProgramFilePaths, encodeForms } from "./summary.ts";
import { DiagnosticsDiagnostic, type LoadMessages, type ProgramView, Span } from "../diagnostics.ts";
import { Diagnostics } from "../diagnostics/front-end.ts";
import type { EntryPointPaths } from "./paths.ts";
import { CodesCode } from "../diagnostic-codes.ts";
import { RefusedText, type SourceProvider } from "../load/source-provider.ts";
import { typeAttributeOf } from "../module-keys.ts";
import { filterEach } from "../ir/parallel.ts";
import type { KnownHelpers } from "../known-helpers.ts";
import { runStepsBeside } from "../link/beside.ts";
import type { ProgramContents } from "../load/contents.ts";
import { FoundBecause, type FoundEntryPoint, foundBecauseIsForWorker } from "../load/contents/entry-points.ts";
import { doesSomeFileAnswerForNames, mentionsPlugin, namesPlugin } from "../load/contents/load-names.ts";
import { sourcePathOf } from "../load/contents/worker-entries.ts";
import { isInNodeModules } from "../load/index.ts";
import { givesData, loaderByPath } from "../load/loaders.ts";
import { computeDisplayPath } from "../load/module-paths.ts";
import { firstErrorOf, warnInsteadOfErrors } from "../load/plugin-modules.ts";
import { type PerProject, PerProjectBoundProject, ProjectId } from "../load/project.ts";
import {
  type EntryPoint,
  JSON_PARSE_ERROR_FOR_BLANK_TEXT,
  type ParsedSource,
  type PluginModuleName,
  type Sources,
  mayReplaceEvaluators,
  parsedSource,
} from "../load/sources.ts";
import { leftOutDeclarationsIsDeclaratorLeftOut, leftOutDeclarationsIsStatementLeftOut } from "../lower/module/left-out.ts";
import { type ExportUse, ImportBindingKind, type ModuleExport, type ModuleRequest, SiteAnswerKind } from "../modules/bindings.ts";
import { DeferredExports } from "../modules/deferred-exports.ts";
import type { ModuleFailure } from "../modules/failures.ts";
import {
  moduleGraphAddImports,
  moduleGraphErrors,
  moduleGraphFailures,
  moduleGraphFindFilesNamedByLoadSites,
  moduleGraphFindSiteAnswer,
  moduleGraphImportBinding,
  moduleGraphImportersOfUncompiledCode,
  moduleGraphIsLeftOut,
  moduleGraphKind,
  moduleGraphLeaveOutFiles,
  moduleGraphLeaveOutInnerModules,
  moduleGraphLeavesOutStarNames,
  moduleGraphLimitExports,
  moduleGraphLimitRequests,
  moduleGraphLoadFailure,
  moduleGraphMemberBinding,
  moduleGraphMockedLibraryModules,
  moduleGraphRequests,
  moduleGraphSyntheticExport,
} from "../modules/graph.ts";
import { BindInput, bindModules } from "../modules/index.ts";
import { moduleGraphFindImportsOfLookups, moduleGraphFindUnreachableBuiltins } from "../modules/link-lookups.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind, Shape, getValueOfModuleRef } from "../modules/plan.ts";
import { LinkedProject } from "../modules/referents.ts";
import { StepClock } from "../statistics.ts";
import { warnWhereEveryFileMayLoadAgain } from "../test-run-loads/index.ts";
import { RunContents } from "../test-runs/index.ts";
import { type Location, Log } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import type { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { resetsModules } from "../../codegen/aot-builtin-table.ts";
import { ModuleKind, ModuleRequestKind } from "../../codegen/aot-schema.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { OfBuf, OfBufAndBuf, OfBufAndBufAndBuf, OfBytes4, OfExprIdAndBytes, OfFileIdAndFileId } from "../../common/manuals.ts";
import { ThrownFailed } from "../../common/records.ts";
import { computeBelowAddedNames } from "../../model/aot/known-helpers.ts";
import "../../model/rustc-hash.ts";
import { HashMap, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { EXPLAIN_SET_TEXT } from "../../options-types/aot-options.ts";
import { basename, isAbsolute } from "../../paths/index.ts";
import { OfU32, type SemaAtom } from "../../sema/atom.ts";
import { DeclKind, FnOwnerKind, type Parent, ParentKind, symbolIdCmp } from "../../sema/bind/index.ts";
import {
  BindingInitializerKind,
  BindingTag,
  CommonJsVariable,
  FUNCTION_FLAGS_USES_ARGUMENTS,
  equalsBinding,
} from "../../sema/bind/runtime.ts";
import { ReferentCertainty, StaticReferentKind, staticReferent } from "../../sema/bind/static-referent.ts";
import { FunctionRef } from "../../sema/check/aot/answers.ts";
import { BuiltinTypeSymbols, type BuiltinValuePath } from "../../sema/check/aot/builtin-types.ts";
import { fromArgument, fromNative, toNative } from "../../sema/driver/host.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../sema/fold.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_REST,
  type FnId,
  OfExprId,
  PatKindTag,
  StmtKindTag,
  exprIdCmp,
  exprIdFrom,
  exprIdHash2,
  exprIdIsSome,
  paramIdFrom,
} from "../../sema/hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  fileInIndexMemberKey,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
} from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag, type NamedPath, equalsImportSiteKind, importSiteKindLoadsModule } from "../../sema/import-sites.ts";
import { type NodeData, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, Sym, fileIdCmp } from "../../sema/program.ts";
import { byteRangeOfNode } from "../../sema/program/code-file.ts";
import {
  type CodeAnswer,
  CodeAnswerKind,
  type CompiledModule,
  ComputedTargetsKind,
  FilesAsCodeView,
  filesAnalysis,
  filesAnswers,
  filesCompiled,
  filesFileName,
  filesReachedFrom,
} from "../../sema/program/code-graph.ts";
import { parentDirectory } from "../../sema/resolve.ts";
import { CodeImportKind } from "../../sema/resolve/code.ts";
import { sharedSortUnstable4 } from "../../sema/util.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { contains as stringImmutableContains } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

function finishModules(graph: ModuleGraph, reached: Pinned<ReachedModules>, leftOutFiles: Lasting<FileId[]>): void {
  for (const module of reached.lookedAt.all()) {
    switch (graph.shape(module)) {
      case Shape.EsModule:
        graph.setNamespaceIsSeen(module);
        break;
      case Shape.Names:
      case Shape.Value:
        graph.lookAt(module);
        break;
      default:
        break;
    }
  }
  for (const module of reached.withModuleObjects.all()) graph.setKeepsModuleObject(module);
  for (const module of reached.namingWays.all()) graph.setReachesModuleObjects(module);
  for (const module of reached.exposingGlobalObject.all()) graph.setExposesGlobalObject(module);
  const moduleRefs = reached.foundByName.all();
  const reachedModuleRefs = reached.dataFoundByName.all();
  for (const module of moduleRefs) graph.setIsFoundByName(module);
  for (const module of reachedModuleRefs) graph.setIsFoundByName(module);
  moduleGraphLeaveOutInnerModules(graph, reached.leftOutInnerModules.all());
  const keeps = (referrer: ModuleRef, request: Pinned<ModuleRequest>): boolean => reached.keepsRequest(referrer, request);
  const dropsImports = reached.dropsImports();
  const needed = dropsImports
    ? moduleGraphFindImportsOfLookups(graph, leftOutFiles, keeps)
    : pinned(HashSet.default2<[FileId, FileId], typeof OfFileIdAndFileId>(OfFileIdAndFileId));
  const keeps2 = (referrer: ModuleRef, request: Pinned<ModuleRequest>): boolean => {
    const { target: x, kind: x2 } = request;
    let isNeeded: boolean;
    done: {
      if (referrer.kind === ModuleRefKind.File && x.kind === ModuleRefKind.File && x2 === ModuleRequestKind.Import) {
        const importer = referrer.value;
        const target = x.value;
        if (needed.has([importer, target])) {
          isNeeded = true;
          break done;
        }
      }
      isNeeded = false;
    }
    return isNeeded || keeps(referrer, request);
  };
  const unreachableBuiltins = reached.dropsImports()
    ? pinned(moduleGraphFindUnreachableBuiltins(graph, leftOutFiles, keeps2))
    : pinned(new Vec<[u32, ModuleRef]>());
  moduleGraphLimitRequests(graph, keeps2);
  moduleGraphAddImports(graph, reached.readersOfBuiltInModules.all());
  moduleGraphAddImports(graph, unreachableBuiltins.all());
}

function keyNamesNoFileOfProgram(files: Files, file: FileId, entry: ExprId): boolean {
  const hir = files.hir(file);
  const analysis = filesAnalysis(files, file);
  const kind = hir.exprs[entry].kind;
  let keyOfDeletion: ExprId | null;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const from2 = rangeFrom + 1;
    keyOfDeletion = from2 < to ? exprIdFrom(ids[from2]) : null;
  } else {
    keyOfDeletion = null;
  }
  let key: MemberKey | null;
  if (keyOfDeletion !== null) {
    key = fileInIndexMemberKey(hir, fileInSkipTypeAssertions(hir, keyOfDeletion));
  } else {
    const exprId = fileInMemberKey(hir, entry);
    key = exprId !== null ? exprId[1] : null;
  }
  let path: SemaAtom;
  if (key !== null && (key.kind === MemberKeyKind.Name || key.kind === MemberKeyKind.PrivateName)) {
    const text = key.value;
    path = text;
  } else if (key !== null && key.kind === MemberKeyKind.Computed) {
    const key2 = key.value;
    const key3 = fileInSkipTypeAssertions(hir, key2);
    const site = analysis.importSiteOfCall(key3);
    if (site !== null && equalsImportSiteKind(analysis.importSites[site].kind, { kind: ImportSiteKindTag.RequireResolve, value: key3 })) {
      const compiledModule = filesCompiled(files, file);
      const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
      const codeAnswer: CodeAnswer | null = site < answers.length ? answers[site] : null;
      if (codeAnswer !== null && (codeAnswer.kind === CodeAnswerKind.External || codeAnswer.kind === CodeAnswerKind.NotFound)) return true;
      return false;
    }
    const constant = analysis.decisions.constant(hir, key3);
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const path2 = getValueOfConstant(getValueOfFoldedValue(constant));
      path = path2;
    } else {
      return false;
    }
  } else {
    return false;
  }
  const filesPath = files.atoms.bytes(path);
  return !isAbsolute(filesPath) || !files.byPath.contains(fromNative(filesPath).bytes());
}

/**
 * `clear(require.cache)`, `held.table = require.cache`: whoever gets the table may delete from it. `clear(require)`, `new Loader(Module)`: so may a function that gets
 * what holds the table, unless it is a built-in function, or one that the build finds and that does nothing with its parameter but call it: `factory(require, exports)`.
 * A `require` that is exported, returned or stored is followed where it is used.
 */
function handsModuleCacheToCodeOutOfSight(project: Pinned<LinkedProject>, file: FileId, handed: ExprId): boolean {
  const hir = project.files.hir(file);
  const bound = project.files.bound(file);
  if (parsedSource(project.files, file)?.builtins.passesModuleCache(handed) === true) return true;
  let operand: ExprId = handed;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(operand);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== operand) break;
    operand = parent;
  }
  const parentOfExpr = bound.parentOfExpr(operand);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const index = positionFrom(from, to, i => exprIdFrom(all[i]) === operand);
  if (index === null) return false;
  const range2 = hir.calls[call].args.range();
  const ids = hir.ids;
  const [from2, to2] = range2;
  const count = Math.min(to2 - from2, index);
  if (
    anyFrom(0, count, i => {
      const it = exprIdFrom(ids[from2 + i]);
      return hir.exprs[it].kind.kind === ExprKindTag.Spread;
    })
  ) {
    return true;
  }
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const kind2 = hir.exprs[callee].kind;
  let called: FunctionRef;
  if (kind2.kind === ExprKindTag.Fn) {
    const function_ = kind2.value;
    called = new FunctionRef(file, function_);
  } else {
    const referent = staticReferent(project, file, callee);
    if (referent.referent.kind === StaticReferentKind.Function && referent.certainty === ReferentCertainty.Proven) {
      called = referent.referent.value;
    } else {
      if (referent.referent.kind === StaticReferentKind.Builtin && referent.certainty === ReferentCertainty.Proven) return false;
      return true;
    }
  }
  const projectHir = project.files.hir(called.file);
  const projectBound = project.files.bound(called.file);
  const flags = projectBound.functionFlags(called.function_);
  if ((flags & FUNCTION_FLAGS_USES_ARGUMENTS) === FUNCTION_FLAGS_USES_ARGUMENTS || projectBound.runtime.evalScopes().length !== 0)
    return true;
  const parameters = projectHir.fns[called.function_].params;
  const fromStart = parameters.start;
  const end = (parameters.start + parameters.len) >>> 0;
  const rest = fromStart < end ? paramIdFrom(end - 1 - 0) : null;
  const rest2 = rest !== null && (projectHir.params[rest].flags & FLAGS_REST) !== 0 ? rest : null;
  const parametersFrom = parameters.start;
  const end2 = (parameters.start + parameters.len) >>> 0;
  const from3 = parametersFrom + index;
  const parameter = from3 < end2 ? paramIdFrom(from3) : rest2;
  if (parameter === null) return false;
  const projectHirParameter = projectHir.params[parameter];
  const symbol = projectBound.declaredSymbol({ kind: DeclKind.Param, value: projectHirParameter.pat });
  const projectHirKind = projectHir.pats[projectHirParameter.pat].kind;
  if (
    projectHirKind.kind !== PatKindTag.Ident ||
    exprIdIsSome(projectHirParameter.default_) ||
    (projectHirParameter.flags & FLAGS_REST) !== 0 ||
    !projectBound.isStableBinding(symbol)
  )
    return true;
  const projectHirEnd = projectHir.exprs.length;
  const vec = pinned(new Vec<u32>());
  vec.reserve(projectHirEnd);
  for (let item = 0; item < projectHirEnd; item++) vec.push(item);
  const left = new Pulled<u32>(vec.all());
  let found: boolean = true;
  while (!!left.has()) {
    const it = left.take();
    if (!(
      projectHir.exprs[it].kind.kind === ExprKindTag.Ident &&
      equalsBinding(projectBound.binding(it), { kind: BindingTag.Symbol, value: symbol })
    ))
      continue;
    const parentOfExpr = projectBound.parentOfExpr(it);
    let holds: boolean;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = projectHir.exprs[parent].kind;
      if (kind.kind === ExprKindTag.Call && projectHir.calls[kind.value].callee === it) holds = true;
      else holds = false;
    } else {
      holds = false;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return !found;
}

function liesInLeftOutCode(files: Files, leftOut: Pinned<LeftOutCode>, span: Span): boolean {
  const file = span.file;
  const hir = files.hir(span.file);
  const isLeftOut = (function_: FnId): boolean => {
    return leftOut.functions.has(new FunctionRef(file, function_));
  };
  const holds = (node: NodeData): boolean => {
    const [start, end]: [u32, u32] = byteRangeOfNode(hir, node);
    return span.start >= start && span.start < end;
  };
  if (!(searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize)) return true;
  const end = hir.exprs.length;
  let found: boolean = false;
  for (let item = 0; item < end; item++) {
    const kind = hir.exprs[item].kind;
    if (kind.kind === ExprKindTag.Fn && isLeftOut(kind.value) && holds({ kind: NodeDataKind.Expr, value: item })) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const end2 = hir.stmts.length;
  let found2: boolean = false;
  for (let item = 0; item < end2; item++) {
    const kind = hir.stmts[item].kind;
    if (kind.kind === StmtKindTag.Fn && isLeftOut(kind.value) && holds({ kind: NodeDataKind.Stmt, value: item })) {
      found2 = true;
      break;
    }
  }
  return found2;
}

function liesInDeadCode(files: Files, span: Span): boolean {
  const hir = files.hir(span.file);
  const decisions = filesAnalysis(files, span.file).decisions;
  const holds = (node: NodeData): boolean => {
    const [start, end]: [u32, u32] = byteRangeOfNode(hir, node);
    return span.start >= start && span.start < end;
  };
  const all = decisions.deadStmts;
  let found: boolean = false;
  outer: for (let part = 0; part < all.length; part++) {
    const word = all[part];
    let rest: u64 = word;
    const next = (): usize | null => {
      const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
      rest &= wrapU64(rest - 1n);
      return position;
    };
    for (let item = next(); item !== null; item = next()) {
      if (holds({ kind: NodeDataKind.Stmt, value: item >>> 0 })) {
        found = true;
        break outer;
      }
    }
  }
  if (found) return true;
  const deadExprs = decisions.deadExprs;
  let holds2: boolean = false;
  outer: for (let part = 0; part < deadExprs.length; part++) {
    const word = deadExprs[part];
    let rest: u64 = word;
    const next = (): usize | null => {
      const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
      rest &= wrapU64(rest - 1n);
      return position;
    };
    for (let item = next(); item !== null; item = next()) {
      if (holds({ kind: NodeDataKind.Expr, value: item >>> 0 })) {
        holds2 = true;
        break outer;
      }
    }
  }
  return holds2;
}

function warnWhereModulesAreReset(diagnostics: Pinned<Diagnostics>, view: ProgramView, leftOut: Pinned<LeftOutCode>): void {
  const files = view.files();
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source === null) continue;
    if (!source.builtins.losesSightOfModuleCache || !(searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize))
      continue;
    const hir = files.hir(file);
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const named = source.builtins.builtinOfExpression(expression);
      if (named !== null && resetsModules(named)) {
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: expression });
        diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.ModulesLoadAgainUncompiled, span, []));
      }
    }
  }
}

function nameDataFilesFoundByPatterns(
  diagnostics: Pinned<Diagnostics>,
  view: ProgramView,
  leftOut: Pinned<LeftOutCode>,
  loaders: Lasting<[Pinned<Buf>, Loader][]>,
  provider: SourceProvider,
  listsFiles: boolean,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): boolean {
  const files = view.files();
  const sources = view.sources;
  const isKept = (file: FileId): boolean => searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize;
  const isData = (file: FileId): boolean => {
    const byName = loaderByPath(loaders, filesFileName(files, file), CodeImportKind.Import);
    return givesData(byName) && givesData(sources.loader(file));
  };
  const mayLoadData = (file: FileId): boolean => {
    const namesModules = (answer: CodeAnswer): boolean => {
      if (answer.kind === CodeAnswerKind.Computed && answer.value.kind === ComputedTargetsKind.Modules) return true;
      return false;
    };
    if (!isKept(file)) return false;
    const codeAnswers = filesAnswers(files, file);
    return codeAnswers !== null && codeAnswers[0].some(x => namesModules(x));
  };
  let hasFoundData: boolean = false;
  for (const file of filterEach(files.codeGraph.compiledFiles, inParallel, mayLoadData).all()) {
    const codeAnswers = filesAnswers(files, file);
    if (codeAnswers === null) continue;
    const answers = codeAnswers[0];
    const importSites = filesAnalysis(files, file).importSites;
    const count = Math.min(importSites.length, answers.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = answers[i];
      if (!importSiteKindLoadsModule(site.kind)) continue;
      if (!(answer.kind === CodeAnswerKind.Computed && answer.value.kind === ComputedTargetsKind.Modules)) continue;
      const found = answer.value.files;
      const names = pinned(new Vec<Bytes>());
      for (const item of found) {
        if (!(isKept(item) && isData(item))) continue;
        names.push(sources.modulePaths(item).displayPath);
      }
      if (names.length === 0) continue;
      hasFoundData = true;
      for (const found2 of found) {
        if (!(isKept(found2) && isData(found2))) continue;
        provider.keepBytesOfDataFile(toNative(files.module(found2).path.pretty));
      }
      if (!listsFiles) continue;
      sharedSortUnstable4(names.all());
      const node: NodeData = { kind: NodeDataKind.Expr, value: site.specifierNode };
      const span = Span.ofNode(files.hir(file), file, node);
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const name of names.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(name);
      }
      const note = DiagnosticsDiagnostic.new(CodesCode.DataFilesFoundByPattern, span, [buf.bytes()]);
      diagnostics.add(view, note);
    }
  }
  return hasFoundData;
}

/** Returns true if `e` is in a function, declarator or statement that the executable leaves out, or nested in one. A parent that the walk doesn't know ends it with false. */
function isInLeftOutCode(files: Files, leftOut: Pinned<LeftOutCode>, file: FileId, e: ExprId): boolean {
  const bound = files.bound(file);
  let node = bound.parentOfExpr(e);
  for (;;) {
    let parent2: Parent;
    switch (node.kind) {
      case ParentKind.Expr: {
        const above = node.value;
        parent2 = bound.parentOfExpr(above);
        break;
      }
      case ParentKind.Stmt: {
        const statement = node.value;
        if (leftOutDeclarationsIsStatementLeftOut(leftOut.declarations, file, statement)) return true;
        parent2 = bound.parentOfStmt(statement);
        break;
      }
      case ParentKind.VarInit: {
        const declarator = node.value;
        if (leftOutDeclarationsIsDeclaratorLeftOut(leftOut.declarations, file, declarator)) return true;
        parent2 = { kind: ParentKind.Stmt, value: bound.varStmt[declarator] };
        break;
      }
      case ParentKind.Case: {
        const case_ = node.value;
        parent2 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
        break;
      }
      case ParentKind.FnBody: {
        const function_ = node.value;
        if (leftOut.functions.find(new FunctionRef(file, function_)) !== null) return true;
        const owner = bound.fns[function_].owner;
        if (owner.kind === FnOwnerKind.Expr) {
          const written = owner.value;
          parent2 = bound.parentOfExpr(written);
        } else if (owner.kind === FnOwnerKind.Stmt) {
          const statement = owner.value;
          parent2 = bound.parentOfStmt(statement);
        } else {
          return false;
        }
        break;
      }
      default:
        return false;
    }
    node = parent2;
  }
}

/**
 * Without --obfuscate, `__dirname` and `__filename` are paths of the build machine, in an ES module too. Those lead to every
 * embedded file.
 */
function mayNameBuildMachinePaths(files: Files, sources: Pinned<Sources>, graph: ModuleGraph, file: FileId): boolean {
  const all = files.bound(file).identBindings();
  return (
    sources.hasSourcePath(file) &&
    (moduleGraphKind(graph, file) !== ModuleKind.SourceText ||
      all.some(x => {
        const x2 = x[1];
        return x2.kind === BindingTag.CommonJs && (x2.value === CommonJsVariable.Filename || x2.value === CommonJsVariable.Dirname);
      }))
  );
}

function isBuiltinFunction(files: Files, graph: ModuleGraph, file: FileId, callee: ExprId): boolean {
  const filesBinding = files.bound(file).binding(callee);
  const binding =
    filesBinding.kind === BindingTag.Symbol
      ? moduleGraphImportBinding(graph, file, filesBinding.value)
      : moduleGraphMemberBinding(graph, file, callee);
  if (
    binding !== null &&
    (binding.kind === ImportBindingKind.Builtin ||
      binding.kind === ImportBindingKind.CapturedBuiltin ||
      binding.kind === ImportBindingKind.BuiltinMember)
  )
    return true;
  return false;
}

class NamedFiles implements Value {
  constructor(readonly found: Inline<Pinned<Vec<[FileId, ExprId, Pinned<Buf>]>>>) {}

  static default(): Pinned<NamedFiles> {
    return new NamedFiles(new Vec<[u32, u32, Pinned<Buf>]>());
  }

  add(this: Pinned<NamedFiles>, file: FileId, operand: ExprId, path: Pinned<Buf>): void {
    this.found.push([file, operand, path]);
  }

  describe(
    this: Pinned<NamedFiles>,
    diagnostics: Pinned<Diagnostics>,
    view: ProgramView,
    projectRoot: Bytes,
    provider: SourceProvider,
    noted: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
  ): void {
    sortPart(this.found.room, 0, this.found.length, (x, y) => {
      const buffer = x[2];
      const buffer2 = y[2];
      return fileIdCmp(x[0], y[0]) || exprIdCmp(x[1], y[1]) || orderOfBytes(buffer.bytes(), buffer2.bytes());
    });
    for (const ofOperand of chunkByList(this.found.all(), (a, b) => a[0] === b[0] && a[1] === b[1])) {
      const [file, operand] = ofOperand[0];
      const names = pinned(new Vec<Bytes>());
      for (const [, , it] of ofOperand) {
        if (!(provider.isEmbeddedImplicitly(it.bytes()) && noted.insert(it.clone()))) continue;
        names.push(computeDisplayPath(projectRoot, it.bytes()));
      }
      if (names.length === 0) continue;
      const span = Span.ofNode(view.files().hir(file), file, { kind: NodeDataKind.Expr, value: operand });
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const name of names.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(name);
      }
      const note = DiagnosticsDiagnostic.new(CodesCode.NamedFilesEmbedded, span, [buf.bytes()]);
      diagnostics.add(view, note);
    }
  }
}

/** The path operand of a file read, with a path that it can name. */
class FileRead implements Value {
  constructor(
    readonly operand: ExprId,
    readonly path: Pinned<Buf>,
    /** The call only asks about the file. */
    readonly isQuery: boolean,
    readonly isListing: boolean,
    readonly isRuledOut: boolean,
  ) {}
}

/** The folders of their own that the files of the program make the working directory. */
function findFoldersEntered(
  files: Files,
  leftOut: Pinned<LeftOutCode>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): Vec<Pinned<Buf>> {
  const entersFolder = (file: FileId): boolean => filesAnalysis(files, file).foldersEntered.length !== 0;
  const entered = pinned(new Vec<Pinned<Buf>>());
  for (const file of filterEach(files.codeGraph.compiledFiles, inParallel, entersFolder).all()) {
    const folder = parentDirectory(files.module(file).path.pretty);
    const foldersEntered = filesAnalysis(files, file).foldersEntered;
    for (const [operand, path] of foldersEntered) {
      if (!isInLeftOutCode(files, leftOut, file, operand)) entered.push(fromArgument(folder, files.atoms.bytes(path)));
    }
  }
  sortPart(entered.room, 0, entered.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  entered.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return entered.moved();
}

/** Whether the function of the program that `callee` names may read a path that it is given. */
function mayReadWhereCalled(files: Files, graph: ModuleGraph, file: FileId, callee: ExprId): boolean {
  const binding = files.bound(file).binding(callee);
  let function_: Sym;
  if (binding.kind === BindingTag.Symbol) {
    const id = binding.value;
    const graphImportBinding = moduleGraphImportBinding(graph, file, id);
    if (graphImportBinding.kind === ImportBindingKind.Variable) function_ = graphImportBinding.value;
    else function_ = new Sym(file, id);
  } else {
    const binding = moduleGraphMemberBinding(graph, file, callee);
    if (binding !== null && binding.kind === ImportBindingKind.Variable) function_ = binding.value;
    else return false;
  }
  const compiledModule = filesCompiled(files, function_.file);
  return (
    compiledModule !== null &&
    !(searchBy(compiledModule.analysis.readingFunctions, x => symbolIdCmp(x, function_.id)) instanceof ThrownUsize)
  );
}

function listFileReads(files: Files, graph: ModuleGraph, foldersEntered: Lasting<Pinned<Buf>[]>, file: FileId): Vec<FileRead> {
  const analysis = filesAnalysis(files, file);
  const folder = parentDirectory(files.module(file).path.pretty);
  const isListing = (operand: ExprId): boolean => !(searchBy(analysis.pathListings, x => exprIdCmp(x, operand)) instanceof ThrownUsize);
  const isQuery = (operand: ExprId): boolean => !(searchBy(analysis.pathQueries, x => exprIdCmp(x, operand)) instanceof ThrownUsize);
  const all = analysis.ownUrlArguments;
  const moduleRelativeReads = analysis.moduleRelativeReads;
  const isReadByFunctionCalled = (callee: ExprId): boolean => mayReadWhereCalled(files, graph, file, callee);
  const namedPaths = analysis.namedPaths;
  const create = (folder: Bytes, [operand, path, isQuery]: [ExprId, SemaAtom, boolean]): FileRead => {
    return new FileRead(operand, fromArgument(folder, files.atoms.bytes(path)), isQuery, isListing(operand), /* isRuledOut */ false);
  };
  const reads = pinned(new Vec<FileRead>());
  for (const moduleRelativeRead of moduleRelativeReads) {
    const operand = moduleRelativeRead[0];
    reads.push(create(folder, [operand, moduleRelativeRead[1], isQuery(operand)]));
  }
  for (const namedPath of namedPaths) {
    const callee = namedPath.callee;
    if (!(callee !== null && isReadByFunctionCalled(callee))) continue;
    reads.push(create(folder, [namedPath.operand, namedPath.path, false]));
  }
  for (const part of all) {
    const binding = moduleGraphImportBinding(graph, file, part.function_);
    const function_ = binding.kind === ImportBindingKind.Variable ? binding.value : new Sym(file, part.function_);
    const compiledModule = filesCompiled(files, function_.file);
    const compiledModules: Lasting<Pinned<CompiledModule>[]> = compiledModule !== null ? [compiledModule] : [];
    for (const part2 of compiledModules) {
      for (const callerRelativeRead of part2.analysis.callerRelativeReads) {
        if (!(
          callerRelativeRead.function_ === function_.id &&
          callerRelativeRead.place === part.place &&
          callerRelativeRead.property === part.property
        ))
          continue;
        reads.push(create(folder, [part.argument, callerRelativeRead.path, callerRelativeRead.isQuery]));
      }
    }
  }
  for (const item of analysis.readsRuledOut) {
    const base = create(folder, [item[0], item[1], isQuery(item[0])]);
    reads.push(new FileRead(base.operand, base.path, base.isQuery, base.isListing, /* isRuledOut */ true));
  }
  for (const folder of foldersEntered) {
    for (const item of analysis.readsBelowWorkingFolder) reads.push(create(folder.bytes(), [item[0], item[1], isQuery(item[0])]));
  }
  return reads.moved();
}

/** Returns true if `operand` stands in the operand of another read of the same path, as `p` does in `readFileSync(realpathSync(p))`. */
function isWithinOtherRead(
  files: Files,
  file: FileId,
  readBy: Pinned<HashSet<[ExprId, Bytes], typeof OfExprIdAndBytes>>,
  read: FileRead,
): boolean {
  const bound = files.bound(file);
  let inner: ExprId = read.operand;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(inner);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const outer = parentOfExpr.value;
    if (readBy.has([outer, read.path.bytes()])) {
      return true;
    }
    inner = outer;
  }
  return false;
}

/** A folder that holds code is listed with its compiled files. */
function isExcludedFolder(
  files: Files,
  sources: Pinned<Sources>,
  provider: SourceProvider,
  folder: Bytes,
  pattern: PathPattern | null,
): boolean {
  const isThere = (path: Pinned<Buf>): boolean => {
    const isCode = (found: FileId): boolean => !sources.isData(found);
    const filesFromNative = files.byPath.get(fromNative(path.bytes()).bytes());
    return (filesFromNative !== null && isCode(filesFromNative)) || provider.isEmbeddedImplicitly(path.bytes());
  };
  const leftOut = provider.listExcludedFolder(toNative(folder));
  if (leftOut === null) return false;
  if (pattern !== null) {
    leftOut.retain(path => pattern.matches(path.bytes()));
    if (leftOut.length === 0) return false;
  }
  return !leftOut.all().some(x => isThere(x));
}

/** A path of which only the start and the end are known. */
class PathPattern implements Value {
  constructor(
    readonly folder: Pinned<Buf>,
    /** It starts with `folder` and a separator. */
    readonly start: Pinned<Buf>,
    readonly end: Bytes,
    /** The start names a folder besides the ones that the module lies in. */
    readonly namesFolder: boolean,
  ) {}

  static new(moduleFolder: Bytes, prefix: Bytes, end: Bytes): PathPattern | null {
    const cut = immutableLastIndexOfChar(prefix, ch("/"));
    if (cut === null) return null;
    const written = prefix.subarray(0, cut);
    const name = prefix.subarray(cut + 1);
    const isName = (it: Bytes): boolean => !(it.length === 0 || (it.length === 1 && it[0] === ch(".")) || isText(it, ".."));
    const iterator = split(written, letters("/"));
    let namesFolder: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (isName(next)) {
        namesFolder = true;
        break;
      }
    }
    const folder = pinned(fromArgument(moduleFolder, written));
    return new PathPattern(folder, /* start */ concat(folder.bytes(), letters("/"), name), end, namesFolder);
  }

  matchesEveryFile(): boolean {
    "use inline";
    return this.end.length === 0 && this.start.length === this.folder.length + 1;
  }

  matches(path: Bytes): boolean {
    "use inline";
    const path2 = pinned(fromNative(path));
    return (
      path2.length >= this.start.length + this.end.length &&
      startsWith(path2.bytes(), this.start.bytes()) &&
      endsWith(path2.bytes(), this.end)
    );
  }
}

function listsOwnFolder(files: Files, file: FileId, reads: Lasting<FileRead[]>): boolean {
  const folder = parentDirectory(files.module(file).path.pretty);
  const entered = filesAnalysis(files, file).foldersEntered;
  const isEntered = (operand: ExprId): boolean => entered.some(x => x[0] === operand);
  return reads.some(x => x.isListing && isSame(x.path.bytes(), folder) && !isEntered(x.operand));
}

/** What the module at `module` finds in its own folder under `pattern` over its sources, and not in the executable. Code is there compiled. */
function listExcludedOwnFiles(
  files: Files,
  sources: Pinned<Sources>,
  provider: SourceProvider,
  module: Bytes,
  pattern: PathPattern,
): Vec<Pinned<Buf>> {
  const isCode = (path: Pinned<Buf>): boolean => {
    const filesFromNative = files.byPath.get(fromNative(path.bytes()).bytes());
    return filesFromNative !== null && !sources.isData(filesFromNative);
  };
  const listed = provider.listExcludedFolder(toNative(pattern.folder.bytes()));
  const found = listed ?? pinned(new Vec<Pinned<Buf>>());
  found.retain(path => pattern.matches(path.bytes()));
  if (!pattern.matchesEveryFile() && found.all().some(x => isCode(x))) return new Vec<Pinned<Buf>>();
  found.retain(path => {
    const isHidden = startsWithText(basename(path.bytes()), ".");
    return !isHidden && !isCode(path) && provider.isEmbeddableOnlyByAsset(module, path.bytes());
  });
  const all = found.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(fromNative(item.bytes()));
  return vec.moved();
}

/** The run time finds compiled WebAssembly by its bytes, whatever read them. */
function findAdjacentWebAssembly(files: Files, leftOut: Pinned<LeftOutCode>, provider: SourceProvider): Vec<[FileId, Pinned<Buf>]> {
  const isKept = (file: FileId): boolean => searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize;
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  const found = pinned(new Vec<[u32, Pinned<Buf>]>());
  for (const file of files.codeGraph.compiledFiles) {
    if (!isKept(file)) continue;
    const analysis = filesAnalysis(files, file);
    const folder = parentDirectory(files.module(file).path.pretty);
    const moduleRelativeReads = analysis.moduleRelativeReads;
    const readsRuledOut = analysis.readsRuledOut;
    const namedPaths = analysis.namedPaths;
    const webAssemblyNames = analysis.webAssemblyNames;
    const vec: Pinned<Vec<[ExprId, SemaAtom]>> = new Vec<[u32, u32]>();
    for (const moduleRelativeRead of moduleRelativeReads) {
      if (!endsWithText(files.atoms.bytes(moduleRelativeRead[1]), ".wasm")) continue;
      vec.push(moduleRelativeRead);
    }
    for (const item of readsRuledOut) {
      if (!endsWithText(files.atoms.bytes(item[1]), ".wasm")) continue;
      vec.push(item);
    }
    for (const namedPath of namedPaths) {
      const { operand, path: name } = namedPath;
      if (!endsWithText(files.atoms.bytes(name), ".wasm")) continue;
      vec.push([operand, name]);
    }
    vec.add(webAssemblyNames);
    const all = vec.all();
    for (const [operand, name] of all) {
      const path = pinned(fromArgument(folder, files.atoms.bytes(name)));
      if (files.byPath.get(path.bytes()) !== null || isInLeftOutCode(files, leftOut, file, operand) || !seen.insert(path.clone())) continue;
      const webAssembly = provider.readWebAssembly(toNative(path.bytes()));
      if (webAssembly !== null) found.push([file, webAssembly]);
    }
  }
  return found.moved();
}

/** False where no path of a file is written that the code of the file with `analysis` may read. */
function namesPaths(analysis: Pinned<FileAnalysis>): boolean {
  return (
    analysis.unknownPathReads.length !== 0 ||
    analysis.ownFolderArguments.length !== 0 ||
    analysis.ownUrlArguments.length !== 0 ||
    analysis.moduleRelativeReads.length !== 0 ||
    analysis.moduleRelativePatterns.length !== 0 ||
    analysis.readsRuledOut.length !== 0 ||
    analysis.patternsRuledOut.length !== 0 ||
    analysis.readsBelowWorkingFolder.length !== 0 ||
    analysis.namedPaths.length !== 0
  );
}

function warnAboutUnembeddedReads(
  diagnostics: Pinned<Diagnostics>,
  view: ProgramView,
  graph: ModuleGraph,
  leftOut: Pinned<LeftOutCode>,
  projectRoot: Bytes,
  provider: SourceProvider,
  listsFiles: boolean,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): void {
  const files = view.files();
  const sources = view.sources;
  const isKept = (file: FileId): boolean => searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize;
  const pathOf2 = (file: FileId): Bytes => toNative(files.module(file).path.pretty);
  const entry = files.codeGraph.entryPoints.length > 0 ? pathOf2(files.codeGraph.entryPoints[0]) : null;
  const namesPaths2 = (file: FileId): boolean => isKept(file) && namesPaths(filesAnalysis(files, file));
  const filesThatNamePaths = pinned(filterEach(files.codeGraph.compiledFiles, inParallel, namesPaths2));
  const namedFiles = NamedFiles.default();
  const foldersEntered = pinned(findFoldersEntered(files, leftOut, inParallel));
  const listReads = (file: FileId): Pinned<Vec<FileRead>> => listFileReads(files, graph, foldersEntered.all(), file);
  // By the folder of the module.
  const foldersEmbedded = pinned(HashSet.default2<[Pinned<Buf>, Pinned<Buf>], typeof OfBufAndBuf>(OfBufAndBuf));
  const patternsEmbedded = pinned(HashSet.default2<[[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>], typeof OfBufAndBufAndBuf>(OfBufAndBufAndBuf));
  // A file that the program only asks about isn't embedded: `fs.existsSync(path.join(__dirname, "tool"))`.
  for (const file of filesThatNamePaths.all()) {
    const folder = parentDirectory(files.module(file).path.pretty);
    const askedAbout = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const read of listReads(file).all()) {
      const path = read.path;
      if (read.isQuery) {
        askedAbout.insert(path);
        continue;
      }
      if (entry !== null && !isInLeftOutCode(files, leftOut, file, read.operand)) {
        const module = pathOf2(file);
        provider.embedFileImplicitly(entry, module, toNative(path.bytes()));
        if (read.isListing && foldersEmbedded.insert([Buf.of(folder), path.clone()])) {
          for (const listed of provider.listFilesToEmbed(toNative(path.bytes()), true).all()) {
            if (embedUnlessCode(files, sources, provider, [entry, module], listed.bytes())) namedFiles.add(file, read.operand, listed);
          }
        }
      }
    }
    const analysis = filesAnalysis(files, file);
    const namedPaths = analysis.namedPaths;
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (const value of namedPaths) {
      if (!value.isNeededOnDisk) continue;
      set.insert(value.path);
    }
    for (const named of analysis.namedPaths) {
      const path = pinned(fromArgument(folder, files.atoms.bytes(named.path)));
      // `if (fs.existsSync(tool)) command = tool;` names a program to start.
      let mayBeProgram = set.has(named.path);
      if (!mayBeProgram) {
        mayBeProgram = named.callee === null;
        if (mayBeProgram) {
          mayBeProgram = askedAbout.has(path);
        }
      }
      if (
        !mayBeProgram &&
        files.byPath.get(path.bytes()) === null &&
        !isInLeftOutCode(files, leftOut, file, named.operand) &&
        provider.embedNamedFile(pathOf2(file), toNative(path.bytes()))
      )
        namedFiles.add(file, named.operand, Buf.of(toNative(path.bytes())));
    }
    const moduleRelativePatterns = analysis.moduleRelativePatterns;
    const patternsRuledOut = analysis.patternsRuledOut;
    const count = moduleRelativePatterns.length;
    const count2 = count + patternsRuledOut.length;
    for (let i = 0; i < count2; i++) {
      const [operand, prefix, suffix]: [ExprId, SemaAtom, SemaAtom] = i < count ? moduleRelativePatterns[i] : patternsRuledOut[i - count];
      const filesPrefix = files.atoms.bytes(prefix);
      const filesSuffix = files.atoms.bytes(suffix);
      const pattern = PathPattern.new(folder, filesPrefix, filesSuffix);
      if (!(pattern !== null && entry !== null)) continue;
      const isAnyOwnFile = !pattern.namesFolder && pattern.matchesEveryFile();
      if (isAnyOwnFile || isInLeftOutCode(files, leftOut, file, operand)) continue;
      const isQuery = !(searchBy(analysis.pathQueries, x => exprIdCmp(x, operand)) instanceof ThrownUsize);
      const start = pinned(Buf.of(folder));
      const patternStart = pinned(pattern.start.clone());
      if (isQuery || !patternsEmbedded.insert([[start, patternStart], Buf.of(filesSuffix)])) continue;
      const from = pathOf2(file);
      const below = pattern.namesFolder;
      for (const found of provider.listFilesToEmbed(toNative(pattern.folder.bytes()), below).all()) {
        if (pattern.matches(found.bytes()) && embedUnlessCode(files, sources, provider, [entry, from], found.bytes()))
          namedFiles.add(file, operand, found);
      }
    }
  }
  const noted = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  let created: Pinned<Vec<Pinned<Buf>>> | null = null;
  let listers: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>> | null = null;
  const manifests = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const file of filesThatNamePaths.all()) {
    const folder = parentDirectory(files.module(file).path.pretty);
    let namesBuildPaths: boolean | null = null;
    const reads = listReads(file);
    let readBy: Pinned<HashSet<[ExprId, Bytes], typeof OfExprIdAndBytes>> | null = null;
    const isOfPackage = !provider.isOwnModuleOfProject(pathOf2(file));
    for (const read of reads.all()) {
      const { operand, path } = read;
      const isQuery = read.isQuery as boolean;
      const fileId = files.byPath.get(path.bytes());
      const code = fileId !== null && !sources.isData(fileId) ? fileId : null;
      const isCode = code !== null;
      const isText = !(isCode && (isQuery || read.isListing));
      if (isQuery && isOfPackage) continue;
      if (isText && provider.isEmbeddedImplicitly(toNative(path.bytes()))) {
        if (isQuery || !listsFiles || isInLeftOutCode(files, leftOut, file, operand)) continue;
        const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: operand });
        const name = computeDisplayPath(projectRoot, toNative(path.bytes()));
        const size = code !== null ? String(sources.byteCount(code)) : null;
        const note =
          size !== null
            ? DiagnosticsDiagnostic.new(CodesCode.TextOfCodeEmbedded, span, [name, bytesOf(size)])
            : DiagnosticsDiagnostic.new(CodesCode.FileEmbeddedImplicitly, span, [name]);
        diagnostics.add(view, note);
        noted.insert(Buf.of(toNative(path.bytes())));
        continue;
      }
      if (read.isRuledOut) continue;
      const module = pathOf2(file);
      const isNotEmbedded =
        !isCode &&
        (provider.isEmbeddableOnlyByAsset(module, toNative(path.bytes())) ||
          ((read.isListing as boolean) && isExcludedFolder(files, sources, provider, path.bytes(), null)));
      const mayNotBeEmbedded = !isCode && !isNotEmbedded && provider.isEmbeddingUndecided(module, toNative(path.bytes()));
      if (!isNotEmbedded && !mayNotBeEmbedded) {
        const module = toNative(files.module(file).path.pretty);
        let holds: boolean = !isCode && provider.isAssetUnreachable(module, toNative(path.bytes()));
        if (holds) {
          if (namesBuildPaths === null) namesBuildPaths = mayNameBuildMachinePaths(files, sources, graph, file);
          holds = !namesBuildPaths!;
        }
        const isUnreachableAsset = holds && !isInLeftOutCode(files, leftOut, file, operand);
        if (isUnreachableAsset) {
          const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: operand });
          const name = computeDisplayPath(projectRoot, toNative(path.bytes()));
          diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.EmbeddedFileUnreachable, span, [name]));
        }
        continue;
      }
      if (isInLeftOutCode(files, leftOut, file, operand)) continue;
      if (readBy === null) {
        const fileReads = reads.all();
        const set = pinned(HashSet.default2<[ExprId, Bytes], typeof OfExprIdAndBytes>(OfExprIdAndBytes));
        for (const value of fileReads) {
          if (value.isRuledOut) continue;
          set.insert([value.operand, value.path.bytes()]);
        }
        readBy = set;
      }
      const readBy2 = readBy!;
      if (isWithinOtherRead(files, file, readBy2, read)) continue;
      const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: operand });
      const name = computeDisplayPath(projectRoot, toNative(path.bytes()));
      const link = provider.findSymlinkInAsset(toNative(path.bytes()));
      const link2 = link !== null ? computeDisplayPath(projectRoot, link.bytes()) : null;
      const warning =
        link2 !== null
          ? DiagnosticsDiagnostic.new(CodesCode.FileBehindAssetSymlink, span, [name, link2])
          : DiagnosticsDiagnostic.new(CodesCode.UnembeddedFileRead, span, [name]);
      if (isNotEmbedded) {
        diagnostics.add(view, warning);
      } else {
        const warning2 = Diagnostics.render(view, warning);
        if (warning2 !== null) provider.warnIfNotEmbedded(toNative(path.bytes()), warning2);
      }
    }
    const analysis = filesAnalysis(files, file);
    const named = pinned(findExcludedNamedPaths(view, graph, leftOut, file, reads.all(), provider));
    named.add(pinned(findSearchesMissingManifests(files, graph, leftOut, file, provider, manifests)).all());
    if (listers === null) listers = findListers(files, leftOut, provider);
    const listers2 = listers!;
    named.add(pinned(findFoldersListedInPart(view, graph, leftOut, file, listers2, provider)).all());
    const bufs = named.all();
    for (const [operand, path, code] of bufs) {
      if (created === null) created = collectPathsCreated(files);
      const created2 = created!;
      const holdsModule = isAtOrBelow(files.module(file).path.pretty, path.bytes());
      const isCreated = created2.all().some(x => isAtOrBelow(x.bytes(), path.bytes()) || isAtOrBelow(path.bytes(), x.bytes()));
      if (isCreated && !holdsModule) continue;
      const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: operand });
      const name = computeDisplayPath(projectRoot, toNative(path.bytes()));
      const name2 = name.length === 0 ? letters(".") : name;
      const warning = DiagnosticsDiagnostic.new(code, span, [name2]);
      diagnostics.add(view, warning);
    }
    const moduleRelativePatterns = analysis.moduleRelativePatterns;
    for (const [operand, prefix, suffix] of moduleRelativePatterns) {
      const filesPrefix = files.atoms.bytes(prefix);
      const filesSuffix = files.atoms.bytes(suffix);
      const isQuery = (): boolean => !(searchBy(analysis.pathQueries, x => exprIdCmp(x, operand)) instanceof ThrownUsize);
      const pattern = PathPattern.new(folder, filesPrefix, filesSuffix);
      if (pattern === null) continue;
      if (isQuery() || isInLeftOutCode(files, leftOut, file, operand)) continue;
      let paths: Pinned<Vec<Pinned<Buf>>>;
      if (pattern.namesFolder) {
        const isLeftOut = isExcludedFolder(files, sources, provider, pattern.folder.bytes(), pattern);
        const bufs: Lasting<Pinned<Buf>[]> = isLeftOut ? [pattern.folder.clone()] : [];
        paths = vecOf<Pinned<Buf>>(bufs);
      } else if (!pattern.matchesEveryFile() || listsOwnFolder(files, file, reads.all())) {
        paths = listExcludedOwnFiles(files, sources, provider, pathOf2(file), pattern);
      } else {
        paths = new Vec<Pinned<Buf>>();
      }
      for (const path of paths.all()) {
        const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: operand });
        const name = computeDisplayPath(projectRoot, toNative(path.bytes()));
        const warning = DiagnosticsDiagnostic.new(CodesCode.UnembeddedFileRead, span, [name]);
        diagnostics.add(view, warning);
      }
    }
  }
  if (listsFiles) {
    namedFiles.describe(diagnostics, view, projectRoot, provider, noted);
  }
}

function collectPathsCreated(files: Files): Vec<Pinned<Buf>> {
  const created = pinned(new Vec<Pinned<Buf>>());
  for (const file of files.codeGraph.compiledFiles) {
    const folder = parentDirectory(files.module(file).path.pretty);
    for (const item of filesAnalysis(files, file).pathsCreated) created.push(fromArgument(folder, files.atoms.bytes(item)));
  }
  return created.moved();
}

function isAtOrBelow(descendant: Bytes, ancestor: Bytes): boolean {
  "use inline";
  const below = stripPrefixBytes(descendant, ancestor);
  return below !== null && (below.length === 0 || below[0] === ch("/") || endsWithText(ancestor, "/"));
}

/** The folders of the installed packages that list a folder whose path is not known: `fs.readdirSync(folder)`. */
function findListers(files: Files, leftOut: Pinned<LeftOutCode>, provider: SourceProvider): Pinned<HashSet<Pinned<Buf>, typeof OfBuf>> {
  const lists = (given: FileId): boolean => {
    const analysis = filesAnalysis(files, given);
    return analysis.unknownPathReads.some(
      x => !(searchBy(analysis.pathListings, x2 => exprIdCmp(x2, x)) instanceof ThrownUsize) && !isInLeftOutCode(files, leftOut, given, x),
    );
  };
  const isKept = (given: FileId): boolean => searchBy(leftOut.files.all(), x => fileIdCmp(x, given)) instanceof ThrownUsize;
  const all = files.codeGraph.compiledFiles;
  const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const value of all) {
    if (!isKept(value)) continue;
    if (!lists(value)) continue;
    const packageFolder = provider.findPackageFolder(toNative(files.module(value).path.pretty));
    if (packageFolder === null) continue;
    set.insert(packageFolder);
  }
  return set;
}

/** Folders of a package that it hands on where it, or a package that it loads, is one of `listers`, and of which the executable holds some files alone. */
function findFoldersListedInPart(
  view: ProgramView,
  graph: ModuleGraph,
  leftOut: Pinned<LeftOutCode>,
  file: FileId,
  listers: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
  provider: SourceProvider,
): Vec<[ExprId, Pinned<Buf>, CodesCode]> {
  const files = view.files();
  const sources = view.sources;
  const packageOf2 = (file: FileId): Pinned<Buf> | null => provider.findPackageFolder(toNative(files.module(file).path.pretty));
  const lists = (file: FileId): boolean => {
    const buf = packageOf2(file);
    if (buf === null) return false;
    return listers.has(buf);
  };
  const analysis = filesAnalysis(files, file);
  const loadsLister = (): boolean => {
    const found = moduleGraphRequests(graph, file).some(item => {
      const target = item.target;
      return target.kind === ModuleRefKind.File && lists(target.value);
    });
    return found;
  };
  const handsOn = analysis.ownFolderArguments.length !== 0 || analysis.namedPaths.length !== 0;
  if (!handsOn || packageOf2(file) === null || !(lists(file) || loadsLister())) return new Vec<[u32, Pinned<Buf>, CodesCode]>();
  const folder = parentDirectory(files.module(file).path.pretty);
  // `path.join(__dirname, "lib")` hands on the folder that it names.
  const isNamed = (operand: ExprId): boolean => {
    return analysis.namedPaths.some(x => x.operand === operand);
  };
  const all = analysis.ownFolderArguments;
  const namedPaths = analysis.namedPaths;
  const isThere = (path: Pinned<Buf>): boolean => {
    const isCode = (found: FileId): boolean => !sources.isData(found);
    const filesFromNative = files.byPath.get(fromNative(path.bytes()).bytes());
    return (filesFromNative !== null && isCode(filesFromNative)) || provider.isEmbeddedImplicitly(path.bytes());
  };
  const isInPart = (path: Bytes): boolean => {
    const listed = provider.listExcludedFolder(toNative(path)) ?? pinned(new Vec<Pinned<Buf>>());
    return listed.all().some(x => isThere(x)) && !listed.all().every(x => isThere(x));
  };
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  const found = pinned(new Vec<[u32, Pinned<Buf>, CodesCode]>());
  for (const item of all) {
    if (isNamed(item[0])) continue;
    const path = pinned(Buf.of(folder));
    const [operand, callee] = item;
    const isBuiltin = (callee: ExprId): boolean => isBuiltinFunction(files, graph, file, callee);
    if (
      callee !== null &&
      !isBuiltin(callee) &&
      !isInLeftOutCode(files, leftOut, file, operand) &&
      isInPart(path.bytes()) &&
      seen.insert(path.clone())
    )
      found.push([operand, path, CodesCode.FolderListedInPart]);
  }
  for (const namedPath of namedPaths) {
    if (namedPath.isNeededOnDisk) continue;
    const path = pinned(fromArgument(folder, files.atoms.bytes(namedPath.path)));
    const { operand, callee } = namedPath;
    const isBuiltin = (callee: ExprId): boolean => isBuiltinFunction(files, graph, file, callee);
    if (
      callee !== null &&
      !isBuiltin(callee) &&
      !isInLeftOutCode(files, leftOut, file, operand) &&
      isInPart(path.bytes()) &&
      seen.insert(path.clone())
    )
      found.push([operand, path, CodesCode.FolderListedInPart]);
  }
  return found.moved();
}

/** `start` is passed to a function of a file that looks for a `package.json`: `readPackageUp({ cwd: start })`. */
function maySearchFrom(files: Files, graph: ModuleGraph, file: FileId, start: ExprId): boolean {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const boundAround = bound.parentOfExpr(start);
  const around: Parent = boundAround.kind === ParentKind.Prop ? bound.parentOfExpr(bound.propOwner[boundAround.value]) : boundAround;
  if (around.kind !== ParentKind.Expr) return false;
  const around2 = around.value;
  const kind = hir.exprs[around2].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const call = kind.value;
  let name: ExprId = hir.calls[call].callee;
  for (;;) {
    const kind = hir.exprs[name].kind;
    if (kind.kind !== ExprKindTag.Dot) break;
    name = kind.obj;
  }
  let called: ModuleRef | null = null;
  let value: ExprId = name;
  const binding = bound.binding(name);
  if (binding.kind === BindingTag.Symbol) {
    const symbol = binding.value;
    const graphImportBinding = moduleGraphImportBinding(graph, file, symbol);
    matched: {
      switch (graphImportBinding.kind) {
        case ImportBindingKind.Variable: {
          const function_ = graphImportBinding.value;
          called = { kind: ModuleRefKind.File, value: function_.file };
          break matched;
        }
        case ImportBindingKind.Namespace: {
          const module: ModuleRef = graphImportBinding.module;
          called = module;
          break matched;
        }
        case ImportBindingKind.NamespaceRead: {
          const module: ModuleRef = graphImportBinding.module;
          called = module;
          break matched;
        }
        case ImportBindingKind.Exports: {
          const module: ModuleRef = graphImportBinding.module;
          called = module;
          break matched;
        }
        case ImportBindingKind.Synthetic:
          called = moduleGraphSyntheticExport(graph, graphImportBinding.value).module;
          break matched;
        case ImportBindingKind.Local:
          if (name === hir.calls[call].callee) {
            called = { kind: ModuleRefKind.File, value: file };
            break matched;
          }
          break;
      }
      called = null;
    }
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (
      bindingInitializer.kind === BindingInitializerKind.Expression ||
      bindingInitializer.kind === BindingInitializerKind.PatternProperty
    ) {
      const source =
        bindingInitializer.kind === BindingInitializerKind.Expression
          ? bindingInitializer.value
          : bindingInitializer.kind === BindingInitializerKind.PatternProperty
            ? bindingInitializer.source
            : unreachable();
      value = source;
    }
  }
  const required = moduleGraphFindSiteAnswer(graph, file, { kind: ImportSiteKindTag.Require, value });
  if (required !== null && required.kind === SiteAnswerKind.Module) {
    called = required.value;
  }
  const moduleRef: ModuleRef | null = called;
  if (!((moduleRef !== null && moduleRef.kind === ModuleRefKind.File) || (moduleRef !== null && moduleRef.kind === ModuleRefKind.Facade)))
    return false;
  const called2 = getValueOfModuleRef(moduleRef!);
  const written: Bytes = cowDeref_U8s(hir.text).subarray(hir.exprs[around2].pos, hir.exprs[around2].end);
  // Code that looks for an addon, by `name + ".node"` or `/\.node$/`, needs no `package.json`.
  const all: Lasting<Bytes[]> = [written, cowDeref_U8s(files.hir(called2).text)];
  let found: boolean = false;
  for (const item of all) {
    const contains = (part: Bytes): boolean => stringImmutableContains(item, part);
    if (contains(letters("package.json"))) {
      const bytess: Lasting<Bytes[]> = [letters('.node"'), letters(".node'"), letters(".node`"), letters(".node$")];
      if (!bytess.some(x => contains(x))) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** `operand` is the value in `name = operand`, as in the next step of a loop that climbs by itself: `folder = path.dirname(folder)`. */
function isAssignedToVariable(files: Files, file: FileId, operand: ExprId): boolean {
  const hir = files.hir(file);
  const parentOfExpr: Parent = files.bound(file).parentOfExpr(operand);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const above = parentOfExpr.value;
  const kind = hir.exprs[above].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const target = kind.target;
    if (kind.value === operand && hir.exprs[target].kind.kind === ExprKindTag.Ident) return true;
  }
  return false;
}

/** Folders that a file of a package hands to code which may search from them and would find another `package.json` in the executable: `find(path.join(__dirname, ".."))`. */
function findSearchesMissingManifests(
  files: Files,
  graph: ModuleGraph,
  leftOut: Pinned<LeftOutCode>,
  file: FileId,
  provider: SourceProvider,
  manifests: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
): Vec<[ExprId, Pinned<Buf>, CodesCode]> {
  const module = files.module(file).path.pretty;
  const folder: Bytes = parentDirectory(module);
  const seen = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  const found = pinned(new Vec<[u32, Pinned<Buf>, CodesCode]>());
  for (const named of filesAnalysis(files, file).namedPaths) {
    // A method of some value and a global function are taken for the language's own: `list.push(..)`, `new Error(..)`.
    const isNameOfFile = (callee: ExprId): boolean => {
      return files.bound(file).binding(callee).kind === BindingTag.Symbol && !isBuiltinFunction(files, graph, file, callee);
    };
    const maySearch = named.isPassedToPackage || named.callee === null || isNameOfFile(named.callee);
    const isNextStep = named.callee === null && isAssignedToVariable(files, file, named.operand);
    if (named.isNeededOnDisk || !maySearch || isNextStep) continue;
    const path = pinned(fromArgument(folder, files.atoms.bytes(named.path)));
    if (
      provider.searchMissesManifest(toNative(module), toNative(path.bytes())) &&
      !isInLeftOutCode(files, leftOut, file, named.operand) &&
      seen.insert(named.path)
    )
      found.push([named.operand, path, CodesCode.SearchMissesPackageJson]);
  }
  // A search that starts in the file's own folder finds the `package.json` of its package.
  const analysis = filesAnalysis(files, file);
  const moduleRelativeReads: Lasting<[u32, u32][]> = analysis.moduleRelativeReads;
  const isNamed = (operand: ExprId): boolean => {
    let left: Lasting<NamedPath[]> = analysis.namedPaths;
    let holds: boolean = false;
    for (;;) {
      const left2: Lasting<NamedPath[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (item.operand !== operand) continue;
      const buffer = pinned(fromArgument(folder, files.atoms.bytes(item.path)));
      if (!isSame(buffer.bytes(), module)) {
        holds = true;
        break;
      }
    }
    return holds;
  };
  const ownFolderArguments: Lasting<[u32, u32 | null][]> = analysis.ownFolderArguments;
  let found2: u32 | null = null;
  outer: {
    for (const moduleRelativeRead of moduleRelativeReads) {
      const key = moduleRelativeRead[0];
      if (!(
        !(searchBy(analysis.unknownPathReads, x => exprIdCmp(x, key)) instanceof ThrownUsize) &&
        endsWithText(files.atoms.bytes(moduleRelativeRead[1]), "package.json")
      ))
        continue;
      const it = moduleRelativeRead[0];
      if (!isInLeftOutCode(files, leftOut, file, it)) {
        found2 = it;
        break outer;
      }
    }
    for (const [it] of ownFolderArguments) {
      if (!(!isNamed(it) && maySearchFrom(files, graph, file, it))) continue;
      if (!isInLeftOutCode(files, leftOut, file, it)) {
        found2 = it;
        break outer;
      }
    }
  }
  const start: u32 | null = found2;
  if (start !== null) {
    const package_: Pinned<Buf> | null = provider.findPackageFolder(toNative(module));
    if (package_ !== null) {
      const buffer = pinned(fromNative(package_.bytes()));
      const manifest = pinned(concat(buffer.bytes(), letters("/package.json")));
      if (
        provider.isEmbeddableOnlyByAsset(toNative(module), toNative(manifest.bytes())) &&
        !provider.isEmbeddedImplicitly(toNative(manifest.bytes())) &&
        manifests.insert(manifest)
      )
        found.push([start, Buf.of(folder), CodesCode.SearchMissesPackageJson]);
    }
  }
  return found.moved();
}

/** Paths that a file of the project passes to code which may read them: `express.static(path.join(import.meta.dirname, "public"))`. */
function findExcludedNamedPaths(
  view: ProgramView,
  graph: ModuleGraph,
  leftOut: Pinned<LeftOutCode>,
  file: FileId,
  reads: Lasting<FileRead[]>,
  provider: SourceProvider,
): Vec<[ExprId, Pinned<Buf>, CodesCode]> {
  const files = view.files();
  const sources = view.sources;
  const module = files.module(file).path.pretty;
  const isOfProject = provider.isOwnModuleOfProject(toNative(module));
  const folder: Bytes = parentDirectory(module);
  const found = pinned(new Vec<[u32, Pinned<Buf>, CodesCode]>());
  const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const allNamed: Lasting<NamedPath[]> = filesAnalysis(files, file).namedPaths;
  const paths = pinned(HashMap.default2<SemaAtom, Pinned<Buf>, typeof OfU32>(OfU32));
  for (const named of allNamed) {
    const buf = paths.getOrInsertWith(named.path, () => fromArgument(folder, files.atoms.bytes(named.path)));
  }
  const pathsOfCalls = pinned(HashMap.default2<ExprId, Pinned<Vec<Bytes>>, typeof OfExprId>(OfExprId));
  for (const named of allNamed) {
    const callee = named.callee;
    if (callee !== null) {
      const ofCall = pathsOfCalls.getOrInsertWith(callee, () => new Vec<Bytes>());
      ofCall.push(paths.get(named.path)!.bytes());
    }
  }
  const all: Lasting<Pinned<Vec<Bytes>>[]> = pathsOfCalls.rows.values.all();
  const iterator: Pinned<ValuesMut<ExprId, Pinned<Vec<Bytes>>, Pinned<Vec<Bytes>>>> = new ValuesMut<
    ExprId,
    Pinned<Vec<Bytes>>,
    Pinned<Vec<Bytes>>
  >(all);
  for (;;) {
    const left: Lasting<Pinned<Vec<Bytes>>[]> = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (!(left.length > 0)) break;
    const ofCall = left[0];
    sortPart(ofCall.room, 0, ofCall.length, (x, y) => orderOfBytes(x, y));
  }
  const readPaths = (isAsked: (a: FileRead) => boolean): Pinned<HashSet<Bytes, typeof OfBytes4>> => {
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const value of reads) {
      if (!isAsked(value)) continue;
      set.insert(value.path.bytes());
    }
    return set;
  };
  let listedPaths: Pinned<HashSet<Bytes, typeof OfBytes4>> | null = null;
  let runPaths: Pinned<HashSet<Bytes, typeof OfBytes4>> | null = null;
  for (const named of allNamed) {
    const path = paths.get(named.path)!.bytes();
    const state2: Pinned<FxHasher> = fxBuildHasherBuildHasher();
    state2.writeUsize(path.length);
    state2.write(path);
    if (seen.places.find(state2.finish(), (i: usize): boolean => isSame(seen.all.room[i], path)) !== null) continue;
    // Where the call says which file of the folder it is, that file is a read.
    const namesFolderAlone = (): boolean => {
      const exprId: ExprId | null = named.callee;
      let bytess: Pinned<Vec<Bytes>> | null;
      if (exprId !== null) {
        const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        exprIdHash2(exprId, state);
        const finish: usize | null = pathsOfCalls.rows.places.find(
          state.finish(),
          (i: usize): boolean => pathsOfCalls.rows.keys.room[i] === exprId,
        );
        bytess = finish !== null ? pathsOfCalls.rows.values.room[finish] : null;
      } else {
        bytess = null;
      }
      const ofCall: Pinned<Vec<Bytes>> | null = bytess;
      const firstBelow = pinned(Buf.of(path));
      if (!endsWithText(path, "/")) firstBelow.push(ch("/"));
      let holds: boolean;
      if (ofCall !== null) {
        const at = partitionPoint(ofCall.room, 0, ofCall.length, (it: Bytes): boolean => orderOfBytes(it, firstBelow.bytes()) < 0);
        let bytes: Bytes | null = null;
        let skips = true;
        for (let i = at; i < ofCall.length; i++) {
          const item = ofCall.room[i];
          if (skips && isSame(item, path)) continue;
          skips = false;
          bytes = item;
          break;
        }
        const result: Bytes | null = bytes;
        holds = result !== null && startsWith(result, firstBelow.bytes());
      } else {
        holds = false;
      }
      return !holds;
    };
    const holds =
      !named.isNeededOnDisk &&
      !named.isPassedToPackage &&
      isOfProject &&
      named.callee !== null &&
      mayReadWhereCalled(files, graph, file, named.callee);
    const isReadBelow = holds && namesFolderAlone();
    let code: CodesCode;
    if (named.isNeededOnDisk as boolean) {
      code = CodesCode.PathNeededOnDisk;
    } else if (!(named.isNeededOnDisk as boolean) && (named.isPassedToPackage as boolean) && isOfProject) {
      code = CodesCode.NamedPathNotEmbedded;
    } else if (isReadBelow) {
      code = CodesCode.NamedPathNotEmbedded;
    } else {
      continue;
    }
    const fileId: FileId | null = files.byPath.get(path);
    const isCode = fileId !== null && !sources.isData(fileId);
    const isAroundModule = isAtOrBelow(module, path) && !named.becomesWorkingFolder;
    if (isAroundModule || isCode || !seen.insert(path)) continue;
    const code2 = code as CodesCode;
    let isLeftOut: boolean;
    if (code2 === CodesCode.PathNeededOnDisk) {
      isLeftOut = provider.isOnDisk(toNative(module), toNative(path));
    } else {
      const holdsFiles = (): boolean => {
        const listed: Pinned<Vec<Pinned<Buf>>> | null = provider.listExcludedFolder(toNative(path));
        return listed !== null && listed.length !== 0 && isExcludedFolder(files, sources, provider, path, null);
      };
      if (isReadBelow) {
        const isAsset = (it: Pinned<Buf>): boolean => provider.isInAsset(it.bytes());
        const listed: Pinned<Vec<Pinned<Buf>>> | null = provider.listExcludedFolder(toNative(path));
        if (listedPaths === null) listedPaths = readPaths((it: FileRead): boolean => it.isListing);
        const listedPaths2 = listedPaths!;
        const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        state.writeUsize(path.length);
        state.write(path);
        const holds =
          listedPaths2.places.find(state.finish(), (i: usize): boolean => isSame(listedPaths2.all.room[i], path)) === null &&
          !(listed ?? pinned(new Vec<Pinned<Buf>>())).all().some(x => isAsset(x));
        isLeftOut = holds && holdsFiles();
      } else {
        if (runPaths === null) runPaths = readPaths((it: FileRead): boolean => !it.isRuledOut);
        const runPaths2 = runPaths!;
        const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        state.writeUsize(path.length);
        state.write(path);
        isLeftOut =
          runPaths2.places.find(state.finish(), (i: usize): boolean => isSame(runPaths2.all.room[i], path)) === null &&
          (provider.isEmbeddableOnlyByAsset(toNative(module), toNative(path)) || holdsFiles());
      }
    }
    if (isLeftOut && !isInLeftOutCode(files, leftOut, file, named.operand)) found.push([named.operand, Buf.of(path), code]);
  }
  return found.moved();
}

/** `from` is the entry and the module that reads `path`. */
function embedUnlessCode(files: Files, sources: Pinned<Sources>, provider: SourceProvider, from: [Bytes, Bytes], path: Bytes): boolean {
  const found: FileId | null = files.byPath.get(fromNative(path).bytes());
  return (found === null || sources.isData(found)) && provider.embedFileImplicitly(from[0], from[1], path);
}

/** In the executable `node:fs` lists every compiled file. */
function keepPathsOfCodeThatFileSystemSees(view: ProgramView, leftOut: Pinned<LeftOutCode>, provider: SourceProvider): void {
  const files = view.files();
  const sources = view.sources;
  for (const file of files.codeGraph.compiledFiles) {
    const isSeen = !sources.isData(file) && searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize;
    if (isSeen) provider.keepPathOfCodeThatFileSystemSees(toNative(files.module(file).path.pretty));
  }
}

function keepWhereParsersRefusedData(view: ProgramView, leftOut: Pinned<LeftOutCode>, provider: SourceProvider): void {
  const files = view.files();
  const sources = view.sources;
  const isKept = (file: FileId): boolean => searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize;
  for (const file of files.codeGraph.compiledFiles) {
    if (!isKept(file)) continue;
    const source: ParsedSource | null = parsedSource(files, file);
    const loader2: [Loader, Location] | null = source !== null ? source.refusedAt : null;
    if (loader2 === null) continue;
    const [loader, place] = loader2;
    const bytes: Bytes | null = source !== null ? (source.parseFailure !== null ? source.parseFailure.bytes() : null) : null;
    const saidByBunRun = bytes !== null && isSame(bytes, JSON_PARSE_ERROR_FOR_BLANK_TEXT) ? bytes : null;
    const paths = sources.modulePaths(file);
    const message = pinned(concat(letters('"'), paths.displayPath, letters('" could not be parsed as '), bytesOf(typeAttributeOf(loader))));
    provider.keepWhereTextIsRefused(
      new RefusedText(
        paths.publicPath,
        /* isSyntaxError */ loader === Loader.Json,
        saidByBunRun ?? message.bytes(),
        place.line,
        place.column,
        place.offset,
        place.length,
      ),
    );
  }
}

class BoundGraph implements Value {
  constructor(
    readonly graph: ModuleGraph,
    readonly leftOut: Pinned<LeftOutCode>,
    readonly knownHelpers: Pinned<KnownHelpers>,
  ) {}

  withBuiltinTypes(builtinTypes: Pinned<BuiltinTypeSymbols>): BoundProject {
    "use inline";
    return new BoundProject(this.graph, this.leftOut, this.knownHelpers, /* pageManifests */ new Vec<[u32, Pinned<Buf>]>());
  }
}

export function buildBindModules(self: Pinned<Build>, loaded: Pinned<LoadedBuild>): BoundBuild {
  self.clock.start(Stage.BindModules);
  const platform = self.platform;
  const steps = StepClock.new(Stage.BindModules);
  const library = loaded.project(ProjectId.Runtime).view();
  const deferredExports = DeferredExports.collect(library.files(), library.sources);
  steps.end("deferred exports");
  const projects = loaded.projects.asRef();
  const files = projects.map_2((given: ProjectId, project: Pinned<LoadedProject>): Files => project.loaded.files);
  const findBuiltinTypes = (): Pinned<PerProject<Pinned<BuiltinTypeSymbols>>> => {
    const types = pinned(builtinTypePaths());
    return files.map((given: ProjectId, files2: Files): Pinned<BuiltinTypeSymbols> => {
      const values = (): Lasting<BuiltinValuePath[]> => BuiltinValuePaths.listOf(platform);
      return BuiltinTypeSymbols.compute(files2, types.all(), values);
    });
  };
  const perProject: [Pinned<PerProject<Pinned<BuiltinTypeSymbols>>>, [BoundGraph, BoundGraph]] = runStepsBeside(
    buildBesideRunner(self),
    steps,
    ["types of built-ins", "both projects"],
    findBuiltinTypes,
    (): [BoundGraph, BoundGraph] => {
      const application = buildBindProject(self, loaded, ProjectId.Application, deferredExports, []);
      const mocked: Lasting<RuntimeModule[]> = moduleGraphMockedLibraryModules(application.graph);
      const runtime = buildBindProject(self, loaded, ProjectId.Runtime, deferredExports, mocked);
      return [application, runtime];
    },
  );
  const builtinTypes = perProject[0];
  const application = perProject[1][0];
  const runtime = perProject[1][1];
  buildSayWhyFormsUnderWrittenTypesAreRefused(self, loaded, application.graph);
  const pageManifests = pinned(buildBundlePages(self, loaded, application.graph));
  if (moduleGraphErrors(application.graph).length === 0) {
    const provider = self.provider;
    let result: true | ThrownFailed;
    try {
      loaded.messages.withLog_4((log: Log): void => {
        provider.checkEmbeddedFiles(log);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFailed)) throw e;
      result = e;
    }
    self.diagnostics.addLoadMessages(loaded.messages);
  }
  steps.end("pages, embedded files");
  const base = application.withBuiltinTypes(builtinTypes.application);
  return new BoundBuild(
    new PerProjectBoundProject(
      new BoundProject(base.graph, base.leftOut, base.knownHelpers, pageManifests),
      runtime.withBuiltinTypes(builtinTypes.runtime),
    ),
  );
}

function buildSayWhyFormsUnderWrittenTypesAreRefused(self: Pinned<Build>, loaded: Pinned<LoadedBuild>, graph: ModuleGraph): void {
  const files = loaded.project(ProjectId.Application).view().files();
  const saidOf = (file: FileId): LoadMessages | null => {
    const source: ParsedSource | null = parsedSource(files, file);
    return source !== null ? source.saidWhereTypeIsWritten : null;
  };
  const all: Lasting<u32[]> = files.codeGraph.compiledFiles;
  const refused = pinned(new Vec<u32>());
  for (const item of all) {
    if (saidOf(item) === null) continue;
    refused.push(item);
  }
  if (refused.length === 0) return;
  const namedByLoadSites = pinned(moduleGraphFindFilesNamedByLoadSites(graph));
  for (const said of refused.all()) {
    if (!!(searchBy(namedByLoadSites.all(), x => fileIdCmp(x, said)) instanceof ThrownUsize)) continue;
    const said2: LoadMessages | null = saidOf(said);
    if (said2 === null) continue;
    said2.handOnTo(loaded.messages);
  }
  self.diagnostics.addLoadMessages(loaded.messages);
}

function buildDescribeGuesses(
  self: Pinned<Build>,
  view: ProgramView,
  graph: ModuleGraph,
  leftOut: Pinned<LeftOutCode>,
  contents: Pinned<ProgramContents>,
): void {
  const projectRoot = self.options.load.projectRoot;
  const isKept = (file: FileId): boolean => searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize;
  const names = findGuessedNames(view.files(), self.options.entryPoints.length, contents.foundEntryPoints.all(), self.filesOfGuesses.all());
  names.retain((file: FileId, given: Pinned<Vec<[FileId, ExprId]>>): boolean => isKept(file));
  const listsPlaces = (self.options.aot.explain & EXPLAIN_SET_TEXT) !== 0;
  for (const note of pinned(describeGuessedFiles(view, projectRoot.bytes(), names, listsPlaces)).all()) {
    self.diagnostics.add(view, note);
  }
  for (const file of self.filesOfGuesses.all()) {
    if (!isKept(file)) continue;
    const moduleFailures: Lasting<Pinned<ModuleFailure>[]> = moduleGraphFailures(graph);
    const vec: Pinned<Vec<Pinned<ModuleFailure>>> = new Vec<Pinned<ModuleFailure>>();
    for (const moduleFailure of moduleFailures) {
      if (moduleFailure.importer !== file) continue;
      vec.push(moduleFailure);
    }
    let left: Lasting<Pinned<ModuleFailure>[]> = vec.all();
    let found: Pinned<Buf> | null = null;
    for (;;) {
      const left2: Lasting<Pinned<ModuleFailure>[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const silentFailure: Pinned<Buf> | null = describeSilentFailure(view, left2[0]);
      if (silentFailure === null) continue;
      found = silentFailure;
      break;
    }
    const reason: Pinned<Buf> | null = found;
    if (reason !== null) {
      const warning = refuseGuessedFile(view, projectRoot.bytes(), file, reason.bytes());
      self.diagnostics.add(view, warning);
    }
  }
}

/** The files of guesses that the program doesn't name in a type either. */
function buildFindFilesWithoutTypeReferences(self: Pinned<Build>, files: Files, contents: Pinned<ProgramContents>): Vec<FileId> {
  if (self.filesOfGuesses.length === 0) return new Vec<u32>();
  const all: Lasting<Pinned<FoundEntryPoint>[]> = contents.foundEntryPoints.all();
  const bufs = self.options.entryPoints.all();
  const entryPoints: Lasting<u32[]> = files.codeGraph.entryPoints;
  const count = bufs.length;
  const count2 = count + all.length;
  const count3 = Math.min(entryPoints.length, count2);
  const sure = pinned(new Vec<u32>());
  for (let i = 0; i < count3; i++) {
    const entryPoint = entryPoints[i];
    if (i >= count && all[i - count].isGuess) continue;
    sure.push(entryPoint);
  }
  const isNamed = pinned(filesReachedFrom(files, sure));
  const guessed = pinned(self.filesOfGuesses.clone());
  guessed.retain(file => !isNamed.room[file]);
  return guessed.moved();
}

function buildBundlePages(self: Pinned<Build>, loaded: Pinned<LoadedBuild>, graph: ModuleGraph): Vec<[FileId, Pinned<Buf>]> {
  const hasNoBundle = self.options.load.runsTests || self.options.aot.runsInPlace;
  if (hasNoBundle || moduleGraphErrors(graph).length !== 0) return new Vec<[u32, Pinned<Buf>]>();
  const view = loaded.project(ProjectId.Application).view();
  const files = view.files();
  const sources = view.sources;
  const isPage = (file: FileId): boolean =>
    sources.isData(file) && sources.loader(file) === Loader.Html && !moduleGraphIsLeftOut(graph, { kind: ModuleRefKind.File, value: file });
  const all: Lasting<u32[]> = files.codeGraph.compiledFiles;
  const vec = pinned(new Vec<u32>());
  for (const item of all) {
    if (!isPage(item)) continue;
    vec.push(item);
  }
  let pages: Pinned<Vec<FileId>> = vec;
  if (pages.length === 0) return new Vec<[u32, Pinned<Buf>]>();
  const namedByLoadSites = pinned(moduleGraphFindFilesNamedByLoadSites(graph));
  pages.retain(page => {
    const entryPoints: Lasting<EntryPoint[]> = sources.getEntryPoints();
    return !(searchBy(namedByLoadSites.all(), x => fileIdCmp(x, page)) instanceof ThrownUsize) || entryPoints.some(x => x.file === page);
  });
  sortPart(pages.room, 0, pages.length, (x, y) => fileIdCmp(x, y));
  const pathOf2 = (given: FileId): Bytes => {
    const source: ParsedSource | null = parsedSource(files, given);
    const module: PluginModuleName | null = source !== null ? source.pluginModule : null;
    if (module !== null) return module.path;
    return sources.diagnosticPath(given);
  };
  const provider = self.provider;
  const bundle = (pages: Lasting<FileId[]>, log: Log): Pinned<Vec<Pinned<Buf>>> => {
    const paths = mappedList<FileId, Bytes>(pages, item => pathOf2(item));
    return provider.bundlePages(paths.all(), log);
  };
  let said: Log = Log.init();
  let result: Pinned<Vec<Pinned<Buf>>> | ThrownFailed;
  try {
    result = bundle(pages.all(), said);
  } catch (e) {
    if (!(e instanceof ThrownFailed)) throw e;
    result = e;
  }
  let manifests: Pinned<Vec<Pinned<Buf>>> | ThrownFailed = result;
  const isGuessed = (page: FileId): boolean => !(searchBy(self.filesOfGuesses.all(), x => fileIdCmp(x, page)) instanceof ThrownUsize);
  if (manifests instanceof ThrownFailed && pages.all().some(x => isGuessed(x))) {
    const all: Lasting<u32[]> = pages.all();
    const yes = pinned(new Vec<u32>());
    const no = pinned(new Vec<u32>());
    for (const item of all) {
      if (isGuessed(item)) yes.push(item);
      else no.push(item);
    }
    pages = no;
    const saidOfSure = Log.init();
    try {
      manifests = bundle(pages.all(), saidOfSure);
    } catch (e) {
      if (!(e instanceof ThrownFailed)) throw e;
      manifests = e;
    }
    if (!(manifests instanceof ThrownFailed)) {
      const sentence = pinned(firstErrorOf(said));
      warnInsteadOfErrors(said);
      loaded.messages.say(said);
      const refused = self.refusedGuessedFiles;
      for (const ye of yes.all()) refused.push([ye, sentence.clone()]);
      sortPart(refused.room, 0, refused.length, (x, y) => {
        const buffer = x[1];
        const buffer2 = y[1];
        return fileIdCmp(x[0], y[0]) || orderOfBytes(buffer.bytes(), buffer2.bytes());
      });
    }
    said = saidOfSure;
  }
  loaded.messages.say(said);
  self.diagnostics.addLoadMessages(loaded.messages);
  if (!!(manifests instanceof ThrownFailed)) return new Vec<[u32, Pinned<Buf>]>();
  const leftVal = manifests.length;
  const rightVal = pages.length;
  if (leftVal !== rightVal) {
    const kind = new Absent();
    unreachable();
  }
  const pagesAll: Lasting<u32[]> = pages.all();
  const bufs = manifests.all();
  const count = Math.min(pagesAll.length, bufs.length);
  const vec2 = pinned(new Vec<[u32, Pinned<Buf>]>());
  vec2.reserve(count);
  for (let i = 0; i < count; i++) vec2.push([pagesAll[i], bufs[i]]);
  return vec2.moved();
}

function buildBindProject(
  self: Pinned<Build>,
  loaded: Pinned<LoadedBuild>,
  project: ProjectId,
  deferredExports: DeferredExports,
  mockedLibraryModules: Lasting<RuntimeModule[]>,
): BoundGraph {
  const inParallel = buildParallelRunner(self);
  const beside = buildBesideRunner(self);
  const view = loaded.project(project).view();
  const contents = loaded.contents;
  const externalPackages: Lasting<Pinned<Buf>[]> = project === ProjectId.Application ? self.options.load.externals.packages.all() : [];
  const writtenEntryPointCount =
    project === ProjectId.Application ? self.options.entryPoints.length : view.files().codeGraph.entryPoints.length;
  const steps = StepClock.new(Stage.BindModules);
  const projectName = project === ProjectId.Application ? "application" : "library";
  const knownHelpers = pinned(computeBelowAddedNames(view.files(), contents.namesAddedToBuiltins.all(), inParallel));
  knownHelpers.keepPrivateStatesInCollections(contents.replacedBuiltins);
  steps.endWith((): string => `${projectName}: known helpers`);
  const runOfLibrary = RunContents.default();
  const pluginAnswersForNamesLeftToHost =
    (project as ProjectId) === ProjectId.Application &&
    !self.options.load.runsTests &&
    !self.options.load.externals.isEmpty() &&
    namesPlugin(new FilesAsCodeView(view.files()));
  const filesAreNamedOutOfSight = self.options.codeFromDiskNamesFiles() || pluginAnswersForNamesLeftToHost;
  const x = bindModules(
    new BindInput(
      view.files(),
      view.sources,
      loaded.builtinNames,
      deferredExports,
      knownHelpers,
      self.platform,
      externalPackages,
      contents.replacedBuiltins,
      contents.namesAddedToBuiltins.all(),
      self.options.aot.runsInPlace,
      self.options.code.ignoresDeclaredSideEffects,
      (project as ProjectId) === ProjectId.Application && contents.mocksAnyModule,
      mockedLibraryModules,
      /* handsOnAnyModule */ contents.loadsByUnknownName ||
        contents.loadsByUnknownPath ||
        ((project as ProjectId) === ProjectId.Application &&
          (contents.run.loaderFunctionsAnswerRequires || self.options.aot.admitsInspector)),
      self.options.load.runsTests && contents.anyModuleLoadsAgain,
      self.options.load.runsTests,
      /* runnerStartsEntryPoints */ (project as ProjectId) === ProjectId.Application && self.options.load.runsTests,
      writtenEntryPointCount,
      (project as ProjectId) === ProjectId.Application && self.options.aot.entryPointsRunAgain,
      (project as ProjectId) === ProjectId.Application && self.options.aot.typescriptDropsAbsentExports,
      (project as ProjectId) === ProjectId.Application && self.options.aot.runsInSeveralRealms,
      filesAreNamedOutOfSight && !self.staysInCompiledFiles,
      /* helpersOfTestsNameFiles */ (self.options.load.runsTests as boolean) && !self.staysInCompiledFiles,
      project === ProjectId.Application ? contents.run : runOfLibrary,
      inParallel,
      beside,
    ),
  );
  const graph = x.graph;
  if ((project as ProjectId) === ProjectId.Application && mentionsPlugin(new FilesAsCodeView(view.files()))) {
    self.startedWorkers.namesPlugin = true;
    if (self.options.load.runsTests as boolean) graph.setListsNamesOfStatements();
  }
  if ((project as ProjectId) === ProjectId.Application && contents.storesLoaderFunctions) graph.setAsksLoaderFunctions();
  if (self.staysInCompiledFiles) graph.setClosedWorld();
  if (doesSomeFileAnswerForNames(view.files())) graph.setAnswersForNamesItself();
  steps.endWith((): string => `${projectName}: bind modules`);
  self.diagnostics.addModuleFailures(view, graph);
  const runsTests = self.options.load.runsTests as boolean;
  if (runsTests) knownHelpers.leaveReplaceableVariables(graph);
  const files = view.files();
  for (const file of files.codeGraph.compiledFiles) {
    if (filesAnalysis(files, file).errors.length === 0) continue;
    const throwsItsError =
      moduleGraphLoadFailure(graph, file) !== null ||
      (moduleGraphKind(graph, file) === ModuleKind.CommonJs && mayFailWhereLoaded(project, runsTests, graph, file));
    if (!throwsItsError) self.diagnostics.addFoldErrors(view, file);
  }
  steps.endWith((): string => `${projectName}: failures of modules, errors of folding`);
  let leftOut: Pinned<LeftOutCode>;
  if (project === ProjectId.Application && moduleGraphErrors(graph).length === 0) {
    const filesAreNamedOutOfSight2 =
      !self.options.load.runsTests &&
      pinned(moduleGraphImportersOfUncompiledCode(graph)).length !== 0 &&
      (self.options.aot.runsInPlace || filesAreNamedOutOfSight);
    const entryPoints: Lasting<u32[]> = view.files().codeGraph.entryPoints;
    const count = Math.min(entryPoints.length, writtenEntryPointCount);
    const filesStartedByRunner = pinned(new Vec<u32>());
    for (let i = 0; i < count; i++) {
      const entryPoint = entryPoints[i];
      if (!self.options.load.runsTests) continue;
      filesStartedByRunner.push(entryPoint);
    }
    sortPart(filesStartedByRunner.room, 0, filesStartedByRunner.length, (x, y) => fileIdCmp(x, y));
    const viewEntryPoints: Lasting<u32[]> = view.files().codeGraph.entryPoints;
    const foundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]> = contents.foundEntryPoints.all();
    const count2 = Math.min(viewEntryPoints.length - writtenEntryPointCount, foundEntryPoints.length);
    const entryPoints2: Lasting<u32[]> = view.files().codeGraph.entryPoints;
    const count3 = Math.min(entryPoints2.length, writtenEntryPointCount);
    const filesWithKeptImports = pinned(new Vec<u32>());
    for (let i = 0; i < count3; i++) {
      filesWithKeptImports.push(entryPoints2[i]);
    }
    for (let i = 0; i < count2; i++) {
      const viewEntryPoint = viewEntryPoints[writtenEntryPointCount + i];
      const found = foundEntryPoints[i];
      if (!foundBecauseIsForWorker(found.because)) continue;
      filesWithKeptImports.push(viewEntryPoint);
    }
    sortPart(filesWithKeptImports.room, 0, filesWithKeptImports.length, (x, y) => fileIdCmp(x, y));
    const entryPoints3: Lasting<u32[]> = view.files().codeGraph.entryPoints;
    const found: Lasting<FileId[]> | null =
      writtenEntryPointCount <= entryPoints3.length ? subarray(entryPoints3, writtenEntryPointCount) : null;
    const all: Lasting<u32[]> = found !== null ? found : [];
    const contentsFoundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]> = contents.foundEntryPoints.all();
    const count4 = Math.min(all.length, contentsFoundEntryPoints.length);
    const startsOfWorkers = pinned(new Vec<[u32, u32, u32]>());
    for (let i = 0; i < count4; i++) {
      const entryPoint = all[i];
      for (const start of contentsFoundEntryPoints[i].starts.all()) {
        startsOfWorkers.push([start[0], start[1], entryPoint]);
      }
    }
    sortPart(startsOfWorkers.room, 0, startsOfWorkers.length, (x, y) => {
      const x2 = x[1];
      const x3 = y[1];
      return fileIdCmp(x[0], y[0]) || orderOf(x2, x3) || fileIdCmp(x[2], y[2]);
    });
    // What the build compiles only because a Worker may start it is no root of the program's own.
    const host = loaded.project(project).host;
    const entryPoints4: Lasting<u32[]> = view.files().codeGraph.entryPoints;
    const foundEntryPoints2: Lasting<Pinned<FoundEntryPoint>[]> = contents.foundEntryPoints.all();
    const count5 = Math.min(entryPoints4.length - writtenEntryPointCount, foundEntryPoints2.length);
    const seededLast = pinned(new Vec<u32>());
    for (let i = 0; i < count5; i++) {
      const entryPoint = entryPoints4[writtenEntryPointCount + i];
      const found = foundEntryPoints2[i];
      const name = view.files().module(entryPoint).path.pretty;
      const waitsForSureStarts = found.because === FoundBecause.MayStartWorker && found.starts.length !== 0 && isInNodeModules(name);
      if (!(host.isEvaluatedText(name) || waitsForSureStarts)) continue;
      seededLast.push(entryPoint);
    }
    const input = pinned(
      new ProgramReachInput(
        view.files(),
        view.sources,
        graph,
        knownHelpers,
        self.options.removable,
        self.options.aot.countsExecutions,
        /* anyFileIsNamedAtRunTime */ filesAreNamedOutOfSight2 ||
          self.options.aot.admitsInspector ||
          (!self.staysInCompiledFiles && self.options.load.runsTests),
        filesAreNamedOutOfSight2,
        self.options.aot.admitsInspector,
        self.options.aot.isolatesCodeFromDisk,
        contents.mocksAnyModule || contents.storesLoaderFunctions,
        /* makesExecutable */ !self.options.load.runsTests && !self.options.aot.runsInPlace,
        filesStartedByRunner.all(),
        filesWithKeptImports.all(),
        startsOfWorkers.all(),
        beside,
      ),
    );
    const listsProgramFiles = !self.options.aot.runsInPlace;
    steps.endWith((): string => `${projectName}: what is asked ahead of the reach`);
    const fileIds: [Pinned<Vec<[FileId, Pinned<EntryPointPaths>]>>, [Pinned<LeftOutCode>, Pinned<ReachedModules>]] = runStepsBeside(
      beside,
      steps,
      ["paths of the files of the program", "find left out code"],
      (): Pinned<Vec<[FileId, Pinned<EntryPointPaths>]>> => {
        if (listsProgramFiles) return collectProgramFilePaths(view.files(), view.sources);
        return new Vec<[u32, Pinned<EntryPointPaths>]>();
      },
      (): [Pinned<LeftOutCode>, Pinned<ReachedModules>] => findLeftOutCodeSeedingLast(input, seededLast.all(), inParallel),
    );
    const programFiles = fileIds[0];
    const fileIdsLeftOut = fileIds[1][0];
    const reached = fileIds[1][1];
    const alone = fileIdsLeftOut.filesAliveThroughLastSeedsAlone;
    const guessed = pinned(buildFindFilesWithoutTypeReferences(self, view.files(), contents));
    loaded.project(project).loaded.settleOrigins(alone.all(), guessed.all());
    const entryPointPathss: Lasting<[u32, Pinned<EntryPointPaths>][]> = programFiles.all();
    const vec = pinned(new Vec<Pinned<EntryPointPaths>>());
    for (const item of entryPointPathss) {
      const file = item[0];
      if (!(searchBy(fileIdsLeftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize)) continue;
      vec.push(item[1]);
    }
    self.startedWorkers.programFiles.become(vec);
    self.startedWorkers.prefixedForms.become(encodeForms(view.files(), view.sources, self.options.load.loaders.all()));
    if (!self.options.aot.runsInPlace)
      self.startedWorkers.namesFollowed.become(
        collectNamesFollowed(
          view.files(),
          view.sources,
          graph,
          self.startedWorkers.namesOfLoads.all(),
          fileIdsLeftOut.files.all(),
          inParallel,
        ),
      );
    pinned(findAdjacentWebAssembly(view.files(), fileIdsLeftOut, self.provider));
    for (const module of reached.lookedAt.all()) {
      if (module.kind === ModuleRefKind.File) {
        const file = module.value;
        if (moduleGraphLeavesOutStarNames(graph, file)) unreachable();
      }
    }
    finishModules(graph, reached, fileIdsLeftOut.files.all());
    if (reached.storesLoaderFunction) graph.setComputedNamesAskLoaderFunctions();
    steps.endWith((): string => `${projectName}: finish modules`);
    if (!self.options.load.runsTests) {
      for (const replaced of reached.replacedLoaderHooks.all()) {
        const { file, assignment, hook } = replaced;
        const hir = view.files().hir(file);
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: assignment });
        const warning = DiagnosticsDiagnostic.new(CodesCode.LoaderFunctionNotAsked, span, [loaderHookName(hook)]);
        self.diagnostics.add(view, warning);
      }
    }
    if (!self.options.load.runsTests && !self.options.aot.runsInPlace) {
      const all: Lasting<[u32, u32][]> = reached.deletionsFromModuleCache.all();
      for (const [file, entry] of all) {
        if (keyNamesNoFileOfProgram(view.files(), file, entry)) continue;
        const hir = view.files().hir(file);
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: entry });
        const warning = DiagnosticsDiagnostic.new(CodesCode.DeletionFromModuleCacheDoesNothing, span, []);
        self.diagnostics.add(view, warning);
      }
      const reachedAll: Lasting<[u32, u32][]> = reached.storesIntoModuleCache.all();
      for (const [file, entry] of reachedAll) {
        if (keyNamesNoFileOfProgram(view.files(), file, entry)) continue;
        const hir = view.files().hir(file);
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: entry });
        const warning = DiagnosticsDiagnostic.new(CodesCode.EntryStoredInModuleCacheIsNotAsked, span, []);
        self.diagnostics.add(view, warning);
      }
      const linked = pinned(
        new LinkedProject(
          view.files(),
          graph,
          loaded.builtinNames,
          self.platform,
          /* knownHelpers */ null,
          mayReplaceEvaluators(view.files(), loaded.canLoadCodeAtRunTime),
        ),
      );
      const all2: Lasting<[u32, u32][]> = reached.placesThatHandModuleCacheOn.all();
      for (const [file, place] of all2) {
        if (!handsModuleCacheToCodeOutOfSight(linked, file, place)) continue;
        const hir = view.files().hir(file);
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: place });
        const warning = DiagnosticsDiagnostic.new(CodesCode.ModuleCacheIsHandedOn, span, []);
        self.diagnostics.add(view, warning);
      }
    }
    const maySpellRootFolders = reached.foundByName.length !== 0 || self.startedWorkers.levelsAboveRoot > 0 || self.provider.embedsAssets();
    if (maySpellRootFolders)
      self.startedWorkers.rootFoldersSpelled.become(
        findRootFoldersSpelled(view.files(), view.sources, fromNative(self.options.paths.rootDirectory.bytes()).bytes(), inParallel),
      );
    steps.endWith((): string => `${projectName}: root folders that paths spell`);
    warnWhereModulesAreReset(self.diagnostics, view, fileIdsLeftOut);
    const withoutFile = pinned(self.missingNodeWorkers.taken());
    const resolves = pinned(self.resolvesThatMiss.taken());
    const diagnostics: Lasting<Pinned<DiagnosticsDiagnostic>[]> = withoutFile.all();
    const resolvesDiagnostics: Lasting<Pinned<DiagnosticsDiagnostic>[]> = resolves.all();
    {
      for (const warning of diagnostics) {
        const isUnreached = (span: Span): boolean => liesInLeftOutCode(view.files(), fileIdsLeftOut, span);
        const span: Span | null = warning.span;
        if (!(span !== null && isUnreached(span))) self.diagnostics.add(view, warning);
      }
      for (const warning of resolvesDiagnostics) {
        const isUnreached = (span: Span): boolean => liesInLeftOutCode(view.files(), fileIdsLeftOut, span);
        const span: Span | null = warning.span;
        if (!(span !== null && isUnreached(span))) self.diagnostics.add(view, warning);
      }
    }
    self.diagnostics.forgiveUnaskedComments(
      (span: Span): boolean => liesInLeftOutCode(view.files(), fileIdsLeftOut, span) || liesInDeadCode(view.files(), span),
    );
    if (!self.options.aot.runsInPlace) {
      const loaders = self.options.load.loaders;
      const hasFoundData = nameDataFilesFoundByPatterns(
        self.diagnostics,
        view,
        fileIdsLeftOut,
        loaders.all(),
        self.provider,
        (self.options.aot.explain & EXPLAIN_SET_TEXT) !== 0,
        inParallel,
      );
      if (hasFoundData) keepPathsOfCodeThatFileSystemSees(view, fileIdsLeftOut, self.provider);
      keepWhereParsersRefusedData(view, fileIdsLeftOut, self.provider);
      if (!self.options.load.runsTests) {
        buildDescribeGuesses(self, view, graph, fileIdsLeftOut, contents);
        warnAboutUnembeddedReads(
          self.diagnostics,
          view,
          graph,
          fileIdsLeftOut,
          self.options.load.projectRoot.bytes(),
          self.provider,
          (self.options.aot.explain & EXPLAIN_SET_TEXT) !== 0,
          inParallel,
        );
      }
    }
    warnWhereEveryFileMayLoadAgain(self.diagnostics, view, contents.run.loads, fileIdsLeftOut.files.all());
    steps.endWith((): string => `${projectName}: warnings`);
    moduleGraphLeaveOutFiles(graph, fileIdsLeftOut.files.all(), inParallel);
    const startsOfWorkersAll: Lasting<[u32, u32, u32][]> = startsOfWorkers.all();
    for (const [, , entryPoint] of startsOfWorkersAll) {
      if (!(searchBy(fileIdsLeftOut.files.all(), x => fileIdCmp(x, entryPoint)) instanceof ThrownUsize)) {
        const path = pinned(sourcePathOf(view.files().module(entryPoint).path.pretty));
        self.startedWorkers.names.retain((name: Pinned<EntryPointPaths>): boolean => !isSame(name.sourcePath.bytes(), path.bytes()));
      }
    }
    steps.endWith((): string => `${projectName}: leave out files`);
    moduleGraphLimitExports(graph, inParallel, (file: FileId, export_: Pinned<ModuleExport>): ExportUse =>
      fileIdsLeftOut.findExportUse(file, export_),
    );
    steps.endWith((): string => `${projectName}: limit exports`);
    leftOut = fileIdsLeftOut;
  } else {
    leftOut = LeftOutCode.default();
  }
  graph.finishPlan(inParallel);
  steps.endWith((): string => `${projectName}: finish the plan`);
  const checkOfCopyThatNothingStores: [FileId, ModuleRef] | null = graph.findCheckOfCopyThatNothingStores();
  if (checkOfCopyThatNothingStores !== null) {
    const root = checkOfCopyThatNothingStores[0];
    const owner: ModuleRef = checkOfCopyThatNothingStores[1];
    const pathOf2 = (file: FileId): Bytes => view.sources.modulePaths(file).displayPath;
    const owner2: Bytes =
      owner.kind === ModuleRefKind.File || owner.kind === ModuleRefKind.Facade ? pathOf2(owner.value) : letters("a module that is no file");
    unreachable();
  }
  return new BoundGraph(graph, leftOut, knownHelpers);
}
