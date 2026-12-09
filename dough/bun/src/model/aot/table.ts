"use on demand";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { isAscii } from "../../../rust/highway.ts";
import { nextMultipleOf } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { Relaxed, bitOf, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import { DiagnosticsDiagnostic, ModuleRefKind, Span, SpanLocator, newDriverDiagnostic } from "../../ahead.ts";
import {
  type BoundBuild,
  CodeOfWorkers,
  type LoadedBuild,
  StartedWorkers,
  ThrownCompileBuildFailed,
  buildFinish,
  buildStopIfErrors,
  isRelativePath,
  newBuild,
} from "../../aot/compile.ts";
import { buildBindModules } from "../../aot/compile/bind-stage.ts";
import { buildLoadInNewSessions } from "../../aot/compile/load-stage.ts";
import type { Build } from "../../aot/compile/lower-stage.ts";
import { collectModuleList } from "../../aot/compile/module-list.ts";
import { collectEntryPointPaths, collectFolderPaths } from "../../aot/compile/summary.ts";
import { toLogMessage } from "../../aot/diagnostics/sink.ts";
import type { EntryPointPaths, FolderPaths } from "../../aot/compile/paths.ts";
import { CodesCode } from "../../aot/diagnostic-codes.ts";
import { Severity, severityCategory } from "../../aot/diagnostics/shared.ts";
import { PathsOfProgram, type SourceProvider } from "../../aot/load/source-provider.ts";
import { isNameOfText, loaderName, pathWithoutForm } from "../../aot/module-keys.ts";
import type { ModuleList } from "../../aot/module-list.ts";
import type { Options } from "../../aot/options.ts";
import { LimitValues } from "../../aot/statistics/limit-values.ts";
import { Compilation, ProgramSummary, ThrownBuildFailed } from "../../aot/interface/compile.ts";
import { newOpaque, newOpaque_Made, newOpaque_SourceTextsSourceTexts } from "../../aot/interface/index.ts";
import { wrapFailure } from "../../aot/interface/linked.ts";
import { type ProgramModule, ProgramModuleKind } from "../../aot/link/program-keys.ts";
import { joinBelowRoot, nameFromWorkingDirectory } from "../../aot/load/contents/entry-points.ts";
import { findFileNamedAsInExecutable, sourcePathOf } from "../../aot/load/contents/worker-entries.ts";
import { ProgramFile, ProjectId } from "../../aot/load/project.ts";
import { CandidatesKind, SiteAnswerKind, candidatesHoldEveryName } from "../../aot/modules/bindings.ts";
import {
  moduleGraphExternalKind,
  moduleGraphFindSiteAnswer,
  moduleGraphInterop,
  moduleGraphIsModuleForm,
  moduleGraphIsPlaceholder,
  moduleGraphKind,
  moduleGraphRecordFiles,
} from "../../aot/modules/graph.ts";
import type { ModuleRef } from "../../aot/modules/plan.ts";
import { SourceTexts } from "../../aot/report/source-texts.ts";
import type { Statistics } from "../../aot/statistics.ts";
import type { Log } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { ModuleKind, RequireResult } from "../../codegen/aot-schema.ts";
import {
  Stage,
  ThrownLimitsStage,
  UserDiagnosticKind,
  userDiagnosticKindCode,
  userDiagnosticKindMessage,
} from "../../codegen/aot-schema-interface.ts";
import { dropBuild } from "../../common/members.ts";
import { cowDeref_U8s } from "../alloc/borrow.ts";
import type { EngineModuleId } from "../aot-interface/engine/shared.ts";
import type { LinkUnit } from "./link/unit.ts";
import { IS_PUT_OFF } from "./load/import-meta-glob.ts";
import { answers } from "./texts.ts";
import { DROPS_NAMES } from "../bundler/aot/assets.ts";
import { ASIDE } from "../bundler/aot/plugins.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { BindingTag } from "../../sema/bind/runtime.ts";
import { dropThreadCaches } from "../../sema/driver/compile/threads.ts";
import { ThreadCaches, runRegionsInlineDuring } from "../../sema/driver/index.ts";
import { ConstantKind, DecisionKind, getValueOfConstant, getValueOfDecision } from "../../sema/fold.ts";
import {
  type ExprId,
  ExprKindTag,
  exprIdFrom,
  fileInIsInCopiedFactory,
  fileInIsInKnownEvaluation,
  getValueOfExprKind,
  startOf,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag, ImportSpecifierKind, importSiteKindCall, importSiteKindLoadsModule } from "../../sema/import-sites.ts";
import { JsxModeKind } from "../../sema/import-sites/jsx.ts";
import { DeclaredModuleType } from "../../sema/module-format.ts";
import { filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { ExternalKind } from "../../sema/resolve/code.ts";
import type { DynAny_3 } from "../core/any.ts";

export class Made implements Value {
  constructor(
    public table: Pinned<Buf> | null,
    readonly entries: Inline<Pinned<Vec<EngineModuleId>>>,
  ) {}
}

export class Written implements Value {
  constructor(
    readonly table: Inline<Pinned<Buf>>,
    readonly paths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly entryPoints: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    readonly folders: Inline<Pinned<Vec<FolderPaths>>>,
    readonly modules: ModuleList | null,
    readonly holdsSourcePaths: boolean,
    readonly namesAddedToBuiltins: Inline<Pinned<Vec<[u32, Pinned<Buf>]>>>,
  ) {}
}

const HEAD: usize = 64;

function tableNumber(into: Pinned<Buf>, number: usize): void {
  into.add32(number >>> 0);
}

function tableText(into: Pinned<Buf>, text: Bytes): void {
  "use inline";
  tableNumber(into, text.length);
  into.add(text);
}

/** By a letter for who asks and the name. Nothing for what is outside. */
function tableAnswers(loaded: Pinned<LoadedBuild>, bound: BoundBuild, unit: LinkUnit): Vec<[Pinned<Buf>, Bytes]> {
  const project = loaded.projects.application;
  const graph = bound.projects.application.graph;
  const all = pinned(new Vec<[Pinned<Buf>, Bytes]>());
  const files = project.loaded.files;
  const importSites = filesAnalysis(files, unit.file).importSites;
  const siteAnswers = answers(files, graph, unit.file).all();
  const count = Math.min(importSites.length, siteAnswers.length);
  for (let i = 0; i < count; i++) {
    const site = importSites[i];
    const answer = siteAnswers[i];
    if (filesAnalysis(files, unit.file).pathToResolveFrom(i) !== null) continue;
    const siteKind = site.kind;
    let letter: Bytes;
    matched: {
      switch (siteKind.kind) {
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
          if (moduleGraphKind(graph, unit.file) === ModuleKind.CommonJs) {
            letter = letters("r");
            break matched;
          }
          break;
        case ImportSiteKindTag.ImportEquals:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.RequireByTestRunner:
          letter = letters("r");
          break matched;
      }
      letter = letters("i");
    }
    const letter2 = letter;
    const add = (name: SemaAtom, module: ModuleRef): void => {
      let path: Bytes;
      if (module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade || module.kind === ModuleRefKind.Check) {
        const file = module.value;
        const projectPath = project.sources.publicPath(file);
        const isForm = (bare: Bytes): boolean =>
          project.sources.isData(file) && isText(projectPath.subarray(bare.length + 1), loaderName(project.sources.loader(file)));
        const withoutForm = pathWithoutForm(projectPath);
        const bytes = withoutForm !== null && (moduleGraphIsModuleForm(graph, file) || isForm(withoutForm)) ? withoutForm : null;
        path = bytes ?? projectPath;
      } else if (module.kind === ModuleRefKind.External && moduleGraphExternalKind(graph, module) === ExternalKind.UncompiledCode) {
        path = NOTHING;
      } else {
        return;
      }
      all.push([concat(letter2, loaded.atoms.bytes(name)), path]);
    };
    const specifier = site.specifier;
    if (answer !== null && answer.kind === SiteAnswerKind.Module && specifier.kind === ImportSpecifierKind.Constant) {
      const module = answer.value;
      const name = specifier.value;
      add(name, module);
    } else if (answer !== null && answer.kind === SiteAnswerKind.Computed && answer.value.kind === CandidatesKind.Modules) {
      const spelled = answer.value.value;
      for (const item of spelled) {
        if (item.isLeftToLoader) continue;
        add(item.spelling, item.module);
      }
    }
  }
  sortPart(all.room, 0, all.length, (x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(x[1], y[1]);
  });
  all.dedupAt((i, k) => isSame(all.room[i][0].bytes(), all.room[k][0].bytes()));
  return all.moved();
}

/** All but where the text is */
function describe(loaded: Pinned<LoadedBuild>, bound: BoundBuild, unit: LinkUnit, into: Pinned<Buf>): void {
  const project = loaded.projects.application;
  const graph = bound.projects.application.graph;
  const file = unit.file;
  const compiled = filesCompiled(project.loaded.files, file)!;
  const sources = project.sources;
  const loader = sources.loader(file);
  const buf = sources.getHoldsSourcePaths() ? sources.sourcePath(file) : undefined;
  const origin = buf !== undefined ? buf : null;
  const shown = sources.pathInStackTraces(file);
  tableText(
    into,
    concat(
      startsWithText(cowDeref_U8s(shown), "/") || startsWithText(cowDeref_U8s(shown), "../") ? NOTHING : letters("./"),
      cowDeref_U8s(shown),
    ).bytes(),
  );
  const path = sources.publicPath(file);
  const bytes = origin !== null ? origin.bytes() : null;
  const withoutForm = pathWithoutForm(path);
  const bytes2: Bytes | null = bytes ?? (withoutForm !== null && moduleGraphIsModuleForm(graph, file) ? withoutForm : null);
  tableText(into, bytes2 ?? path);
  tableText(into, bytesOf(loaderName(loader)));
  const declaredModuleType = compiled.declaredModuleType;
  tableText(
    into,
    compiled.isPackageTypeModule ? letters("module") : declaredModuleType === DeclaredModuleType.CommonJs ? letters("commonjs") : NOTHING,
  );
  const isModule = unit.isLeftOut || moduleGraphKind(graph, file) !== ModuleKind.CommonJs;
  const required = moduleGraphInterop(graph, { kind: ModuleRefKind.File, value: file }).requireResult;
  const showsObject = graph.reachesModuleObjects({ kind: ModuleRefKind.File, value: file });
  const always = required === RequireResult.DefaultExport;
  const atFirst = required === RequireResult.NamespaceIfImported;
  const all: Lasting<boolean[]> = [
    isModule,
    always,
    unit.isLeftOut,
    isAscii(unit.text.bytes()),
    atFirst,
    sources.isData(file),
    unit.isRefused,
    showsObject,
    unit.isAsWritten,
  ];
  let sum: usize = 0;
  for (let i = 0; i < 9; i++) sum += int(wrapU64(u64(bitOf(all[i])) << u64(i)));
  tableNumber(into, sum);
  const isTyped = loader === Loader.Ts || loader === Loader.Tsx;
  const settings = compiled.settings;
  const syntax: Lasting<[usize, boolean][]> = [
    [1, isTyped],
    [2, loader === Loader.Jsx || loader === Loader.Tsx],
    [16, isTyped && (settings.experimentalDecorators || settings.emitsDecoratorMetadata)],
    [32, true],
    [64, isTyped && settings.emitsDecoratorMetadata],
    [128, isTyped && settings.useDefineForClassFields === false],
    [0x100, unit.isLeftOut],
    [0x200, isTyped && !settings.bunRunAssignsClassFields],
  ];
  let sum2: usize = 0;
  for (const item of syntax) {
    if (!item[1]) continue;
    sum2 += item[0];
  }
  tableNumber(into, sum2);
  const jsxMode = compiled.jsxMode;
  let mode: Bytes;
  switch (jsxMode.kind) {
    case JsxModeKind.Classic:
      mode = letters("react");
      break;
    case JsxModeKind.Automatic: {
      const how = jsxMode.value;
      if (how.isDevelopment) {
        mode = letters("react-jsxdev");
        break;
      }
      mode = letters("react-jsx");
      break;
    }
  }
  const buf2 = pinned(new Buf());
  let isFirst = true;
  for (const item of compiled.jsx.factory.all()) {
    if (!isFirst) buf2.push(ch("."));
    isFirst = false;
    buf2.add(item.bytes());
  }
  const buf3 = pinned(new Buf());
  let isFirst2 = true;
  for (const item of compiled.jsx.fragment.all()) {
    if (!isFirst2) buf3.push(ch("."));
    isFirst2 = false;
    buf3.add(item.bytes());
  }
  const buf4 = pinned(new Buf());
  let isFirst3 = true;
  const bytess: Lasting<Bytes[]> = [mode, buf2.bytes(), buf3.bytes(), compiled.jsx.importSource.bytes()];
  for (const item of bytess) {
    if (!isFirst3) buf4.push(10);
    isFirst3 = false;
    buf4.add(item);
  }
  tableText(into, buf4.bytes());
  const answers = pinned(tableAnswers(loaded, bound, unit));
  tableNumber(into, answers.length);
  const bufs = answers.all();
  for (const [key, path] of bufs) {
    tableText(into, key.bytes());
    tableText(into, path);
  }
}

/** The check leaves no trees. */
function findOpenPaths(loaded: Pinned<LoadedBuild>, bound: BoundBuild): Vec<Span> {
  const found = pinned(new Vec<Span>());
  const files = loaded.projects.application.loaded.files;
  const graph = bound.projects.application.graph;
  for (const file of files.codeGraph.compiledFiles) {
    if (moduleGraphIsPlaceholder(graph, file)) continue;
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    for (const site of analysis.importSites) {
      if (!importSiteKindLoadsModule(site.kind)) continue;
      const call = importSiteKindCall(site.kind);
      const siteAnswer = moduleGraphFindSiteAnswer(graph, file, site.kind);
      if (!(call !== null && siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Computed)) continue;
      const candidates = siteAnswer.value;
      const span: Span = new Span(file, startOf(hir, call), hir.exprs[call].end);
      const isMadeUp = fileInIsInKnownEvaluation(hir, span.start) || fileInIsInCopiedFactory(hir, span.start);
      if (!isMadeUp && !analysis.decisions.isDeadExpr(call) && !candidatesHoldEveryName(candidates, analysis, site.specifier))
        found.push(span);
    }
  }
  return found.moved();
}

function warnOfPaths(build: Pinned<Build>, loaded: Pinned<LoadedBuild>, open: Pinned<Vec<Span>>, units: Lasting<LinkUnit[]>): void {
  const locator = SpanLocator.new(loaded.projects.application.view());
  for (const span of open.all()) {
    if (!units.some(x => x.file === span.file && !x.isLeftOut)) continue;
    const reported = newDriverDiagnostic(
      userDiagnosticKindCode(UserDiagnosticKind.NonConstantImportPath),
      severityCategory(Severity.Warning),
      Buf.ofText(userDiagnosticKindMessage(UserDiagnosticKind.NonConstantImportPath)),
      [],
    );
    build.diagnostics.addMessage(
      userDiagnosticKindCode(UserDiagnosticKind.NonConstantImportPath),
      toLogMessage(locator.locate(span, reported), Severity.Warning),
    );
  }
}

/** Where the global `Worker` is constructed and the load stage has not followed: by which name, if there is one, and whether it is a URL */
function findWorkers(build: Pinned<Build>, loaded: Pinned<LoadedBuild>): Vec<[Span, SemaAtom | null, boolean]> {
  const found = pinned(new Vec<[Span, u32 | null, boolean]>());
  const project = loaded.projects.application;
  const workers = build.startedWorkers;
  const files = project.loaded.files;
  for (const file of files.codeGraph.compiledFiles) {
    const hir = files.hir(file);
    const bound = files.bound(file);
    const decisions = filesAnalysis(files, file).decisions;
    const isGlobal = (e: ExprId, name: Bytes): boolean => {
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident) {
        const it = kind.value;
        if (isSame(files.atoms.bytes(it), name) && bound.binding(e).kind === BindingTag.Free) return true;
      }
      return false;
    };
    const exprs = hir.exprs;
    for (let i = 0; i < exprs.length; i++) {
      const e = i >>> 0;
      const it = exprs[i];
      const kind = it.kind;
      if (kind.kind !== ExprKindTag.New) continue;
      const call = kind.value;
      if (!isGlobal(fileInSkipTypeAssertions(hir, hir.calls[call].callee), letters("Worker")) || decisions.isDeadExpr(e)) continue;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) continue;
      const given = fileInSkipTypeAssertions(hir, exprIdFrom(ids[rangeFrom]));
      const kind2 = hir.exprs[given].kind;
      const decision = decisions.decision(given);
      let name: SemaAtom | null;
      if (kind2.kind === ExprKindTag.String || (decision.kind === DecisionKind.Constant && decision.value.kind === ConstantKind.String)) {
        const name2 =
          kind2.kind === ExprKindTag.String
            ? getValueOfExprKind(kind2)
            : decision.kind === DecisionKind.Constant && decision.value.kind === ConstantKind.String
              ? getValueOfConstant(getValueOfDecision(decision))
              : unreachable();
        name = name2;
      } else {
        name = null;
      }
      const kind3 = hir.exprs[given].kind;
      const isUrl = kind3.kind === ExprKindTag.New && isGlobal(hir.calls[kind3.value].callee, letters("URL"));
      const isAmong = (places: Lasting<[Pinned<Buf>, u32][]>): boolean =>
        places.some(x => x[1] === it.pos && isSame(x[0].bytes(), project.sources.diagnosticPath(file)));
      const mayBeOnDisk = isUrl && build.options.aot.loadsCodeFromDisk && !isAmong(workers.namedAt.all());
      if (name !== null || !(isAmong(workers.followedAt.all()) || mayBeOnDisk)) found.push([new Span(file, it.pos, it.pos), name, isUrl]);
    }
  }
  return found.moved();
}

function warnOfWorkers(
  build: Pinned<Build>,
  loaded: Pinned<LoadedBuild>,
  found: Pinned<Vec<[Span, SemaAtom | null, boolean]>>,
  written: Pinned<Written>,
  units: Lasting<LinkUnit[]>,
): void {
  for (const item of found.all()) {
    if (!units.some(x => x.file === item[0].file && !x.isLeftOut)) continue;
    const [span, name, isUrl] = item;
    const name2 = name !== null ? loaded.atoms.bytes(name) : null;
    const workers = build.startedWorkers;
    const entryPointPathss = written.entryPoints.all();
    const workersEntryPointPathss = workers.names.all();
    if (build.options.aot.checksOnly && (isUrl || name2 !== null)) continue;
    if (name2 !== null) {
      const levelsAboveRoot = workers.levelsAboveRoot;
      const vec = pinned(new Vec<Pinned<EntryPointPaths>>());
      for (const item of entryPointPathss) vec.push(item);
      for (const item of workersEntryPointPathss) vec.push(item);
      let files = vec.all();
      const belowRoot = pinned(concat(build.options.paths.modulePrefix.bytes(), name2));
      const fileNamedAsInExecutable =
        findFileNamedAsInExecutable(build.options.paths, levelsAboveRoot, name2) ??
        findFileNamedAsInExecutable(build.options.paths, levelsAboveRoot, belowRoot.bytes());
      const onDisk: Pinned<Buf> | null = fileNamedAsInExecutable !== null ? sourcePathOf(fileNamedAsInExecutable.bytes()) : null;
      const relativePath = isRelativePath(name2);
      let lookedUnder: Pinned<Vec<Pinned<Buf>>>;
      if (relativePath) {
        const root = pinned(new Buf());
        root.reserve(build.options.paths.modulePrefix.length);
        for (const item of build.options.paths.modulePrefix.bytes()) root.push(item === ch("\\") ? ch("/") : item);
        lookedUnder = vecOf([joinBelowRoot(root.bytes(), levelsAboveRoot, name2), nameFromWorkingDirectory(name2)]);
      } else {
        lookedUnder = new Vec<Pinned<Buf>>();
      }
      let holds: boolean = false;
      for (;;) {
        const left = files;
        if (left.length === 0) break;
        files = subarray(left, 1);
        const file = left[0];
        let holds2: boolean =
          isSame(file.publicPath.bytes(), name2) ||
          isSame(file.sourcePath.bytes(), name2) ||
          (onDisk !== null && isSame(onDisk.bytes(), file.sourcePath.bytes()));
        if (!holds2) {
          const x = pinned(file.publicPath.moved());
          holds2 = lookedUnder.all().some(other => isSame(other.bytes(), x.bytes()));
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
      if (holds) continue;
    }
    const diagnostic =
      name2 !== null && isNameOfText(name2)
        ? DiagnosticsDiagnostic.new(CodesCode.WorkerTextNotCompiled, span, [])
        : name2 !== null
          ? DiagnosticsDiagnostic.new(CodesCode.WorkerFileNotCompiled, span, [name2])
          : DiagnosticsDiagnostic.new(CodesCode.WorkerStartedFromUnknownValue, span, [workers.namesLeftOut.bytes()]);
    build.startedWorkers.code = CodeOfWorkers.Unseen;
    build.diagnostics.add(loaded.projects.application.view(), diagnostic);
  }
}

function write(build: Pinned<Build>, loaded: Pinned<LoadedBuild>, bound: BoundBuild, units: Lasting<LinkUnit[]>): Written {
  const project = loaded.projects.application;
  const leftOut = bound.projects.application.leftOut.files;
  const entryPoints = pinned(collectEntryPointPaths(project, leftOut.all()));
  const folders = entryPoints.length === 0 ? pinned(new Vec<FolderPaths>()) : pinned(collectFolderPaths(project, leftOut.all()));
  const all = moduleGraphRecordFiles(bound.projects.application.graph);
  const paths = pinned(new Vec<Pinned<Buf>>());
  for (const unit of units) paths.push(Buf.of(project.sources.publicPath(unit.file)));
  for (const item of all) {
    if (filesCompiled(project.loaded.files, item) !== null) continue;
    paths.push(Buf.of(project.sources.publicPath(item)));
  }
  const index = pinned(new Buf());
  const record = pinned(new Buf());
  let from: usize = 0;
  tableText(index, entryPoints.length > 0 ? entryPoints.room[0].publicPath.bytes() : NOTHING);
  const externals = build.options.load.externals;
  let buf: Pinned<Buf>;
  if (externals.areAllPackages) {
    buf = Buf.ofText("*");
  } else {
    const buf2 = pinned(new Buf());
    let isFirst = true;
    for (const package2 of externals.packages.all()) {
      if (!isFirst) buf2.push(10);
      isFirst = false;
      buf2.add(package2.bytes());
    }
    buf = buf2;
  }
  tableText(index, buf.bytes());
  tableNumber(index, paths.length);
  const bufs = paths.all();
  const count = Math.min(units.length, bufs.length);
  for (let i = 0; i < count; i++) {
    const unit = units[i];
    const path = bufs[i];
    record.length = 0;
    tableNumber(record, from);
    tableNumber(record, unit.text.length);
    tableNumber(record, unit.cuts.length);
    describe(loaded, bound, unit, record);
    tableText(index, path.bytes());
    tableText(index, record.bytes());
    from += unit.text.length + unit.cuts.length;
  }
  const unitsFrom = units.length;
  for (let i = unitsFrom; i < paths.length; i++) {
    const path = paths.room[i];
    record.length = 0;
    const all: Lasting<usize[]> = [from, 0, 0];
    for (const item of all) tableNumber(record, item);
    const bytess: Lasting<Bytes[]> = [path.bytes(), path.bytes(), letters("js"), NOTHING];
    for (const item of bytess) tableText(record, item);
    const all2: Lasting<boolean[]> = [true, false, true, true];
    let sum: usize = 0;
    for (let i2 = 0; i2 < 4; i2++) sum += int(wrapU64(u64(bitOf(all2[i2])) << u64(i2)));
    for (const item of [sum, 0x100] as const) tableNumber(record, item);
    for (const item of [NOTHING, NOTHING] as const) tableText(record, item);
    tableText(index, path.bytes());
    tableText(index, record.bytes());
  }
  const table = pinned(new Buf(HEAD + index.length + from));
  table.addShort(0x100006867756f44n, 8);
  tableNumber(table, index.length);
  tableNumber(table, HEAD + index.length + from);
  table.resize(24, 0);
  const aot = build.options.aot;
  const loadsOtherCode = aot.loadsCodeFromDisk && !build.staysInCompiledFiles;
  const all2: Lasting<boolean[]> = [
    aot.admitsInspector,
    aot.runsTests,
    loadsOtherCode,
    !aot.embedsFunctionSource,
    aot.runsInPlace,
    build.startedWorkers.namesPlugin,
    aot.loadsCodeFromDisk,
    true,
  ];
  let sum: usize = 0;
  for (let i = 0; i < 8; i++) sum += int(wrapU64(u64(bitOf(all2[i])) << u64(i)));
  tableNumber(table, sum);
  table.resize(HEAD, 0);
  table.add(index.bytes());
  index.length = 0;
  for (const unit of units) {
    table.add(unit.text.bytes());
    table.add(unit.cuts.bytes());
  }
  table.resize(nextMultipleOf(table.length, 8), 0);
  let modules: ModuleList | null;
  if (build.options.listsModules) {
    const kept = pinned(new Vec<ProgramModule>());
    for (const unit of units) {
      if (unit.isLeftOut) continue;
      kept.push({ kind: ProgramModuleKind.File, value: new ProgramFile(ProjectId.Application, unit.file) });
    }
    const listed = collectModuleList(loaded, bound, kept.all(), build.options.aot.runsTests);
    listed.addEmbeddedFiles(build.provider.listFilesEmbeddedImplicitly().all(), build.options.load.projectRoot.bytes());
    modules = listed.list;
  } else {
    modules = null;
  }
  const builtinIds = loaded.contents.namesAddedToBuiltins.all();
  const namesAddedToBuiltins = pinned(new Vec<[u32, Pinned<Buf>]>());
  namesAddedToBuiltins.reserve(builtinIds.length);
  for (const builtinId of builtinIds) namesAddedToBuiltins.push([builtinId[0], Buf.of(loaded.atoms.bytes(builtinId[1]))]);
  return new Written(
    table.moved(),
    paths.moved(),
    entryPoints.moved(),
    folders.moved(),
    modules,
    project.sources.getHoldsSourcePaths(),
    namesAddedToBuiltins.moved(),
  );
}

/** Plugins and globs take the first thread. */
export function compile(options: Pinned<Options>, provider: SourceProvider, log: Log): Compilation {
  if (!provider.hasResolvePlugins()) {
    const result = tableAttempt(options, provider, log, options.threadCount());
    if (result !== null) {
      if (result instanceof ThrownBuildFailed) throw result;
      return result.moved();
    }
  }
  const localkey = ASIDE();
  const around = pinned(localkey.value.taken());
  let result: Pinned<Compilation> | ThrownBuildFailed | null = null as Pinned<Compilation> | ThrownBuildFailed | null;
  runRegionsInlineDuring((): void => {
    result = tableAttempt(options, provider, log, 1);
  });
  const localkey2 = ASIDE();
  localkey2.value.become(around);
  const result2 = result!;
  if (result2 instanceof ThrownBuildFailed) throw result2;
  return result2.moved();
}

function tableAttempt(
  options: Pinned<Options>,
  provider: SourceProvider,
  log: Log,
  threads: usize,
): Pinned<Compilation> | ThrownBuildFailed | null {
  const caches = ThreadCaches.default();
  const build = newBuild(options, provider, caches, LimitValues.forHost());
  let buildLives = true;
  try {
    const given = !options.aot.emitsSymbols;
    DROPS_NAMES[0] = given;
    build.threads = threads;
    let written: Pinned<Written> | ThrownLimitsStage;
    try {
      written = buildLoadInNewSessions(build, (build2: Pinned<Build>, loaded: Pinned<LoadedBuild>): Pinned<Written> => {
        if (IS_PUT_OFF[0]) throw new ThrownLimitsStage(Stage.Load);
        const bound = buildBindModules(build2, loaded);
        buildStopIfErrors(build2, Stage.BindModules);
        const openPaths = pinned(findOpenPaths(loaded, bound));
        const workers = options.load.runsTests ? pinned(new Vec<[Span, u32 | null, boolean]>()) : pinned(findWorkers(build2, loaded));
        const units = pinned(build2.checkAndLower(loaded, bound));
        loaded.finishAssetReads();
        build2.diagnostics.addLoadMessages(loaded.messages);
        buildStopIfErrors(build2, Stage.Lower);
        if (!options.aot.loadsCodeFromDisk && !options.aot.runsTests && !options.aot.checksOnly)
          warnOfPaths(build2, loaded, openPaths, units.all());
        const written2 = pinned(write(build2, loaded, bound, units.all()));
        warnOfWorkers(build2, loaded, workers, written2, units.all());
        return written2;
      });
    } catch (e) {
      if (!(e instanceof ThrownLimitsStage)) throw e;
      written = e;
    }
    dropThreadCaches(caches);
    DROPS_NAMES[0] = false;
    if (!Relaxed.exchange(IS_PUT_OFF, 0, false)) {
      try {
        buildLives = false;
        return summarize(options, provider, log, build, written);
      } catch (e) {
        if (!(e instanceof ThrownBuildFailed)) throw e;
        return e;
      }
    } else {
      return null;
    }
  } finally {
    if (buildLives) dropBuild(build);
  }
}

function summarize(
  options: Pinned<Options>,
  provider: SourceProvider,
  log: Log,
  build: Pinned<Build>,
  written: Pinned<Written> | ThrownLimitsStage,
): Compilation {
  let buildLives = true;
  try {
    const workers = pinned(build.startedWorkers.moved());
    build.startedWorkers.become(StartedWorkers.default());
    build.diagnostics.hasRunToEnd = !(written instanceof ThrownLimitsStage);
    let result: [Pinned<Written>, Pinned<Statistics>];
    try {
      buildLives = false;
      result = buildFinish(build, written, log);
    } catch (e) {
      if (!(e instanceof ThrownCompileBuildFailed)) throw e;
      throw new ThrownBuildFailed(wrapFailure(e.error));
    }
    const [written2, statistics] = result;
    const { table, paths, entryPoints, folders, modules, holdsSourcePaths, namesAddedToBuiltins } = written2;
    provider.workBesideEngine(new PathsOfProgram(entryPoints.all(), folders.all(), workers.programFiles.all()));
    const place = (entry: Pinned<EntryPointPaths>): EngineModuleId => {
      const all = paths.all();
      return positionFrom(0, all.length, i => isSame(all[i].bytes(), entry.publicPath.bytes()))! >>> 0;
    };
    const all = entryPoints.all();
    const entries = pinned(new Vec<u32>());
    entries.reserve(all.length);
    for (const item of all) {
      entries.push(place(item));
    }
    const engine: DynAny_3 = newOpaque_Made(new Made(!options.aot.checksOnly ? table : null, entries.moved()));
    const summary = pinned(
      new ProgramSummary(
        entryPoints.moved(),
        folders.moved(),
        newOpaque_SourceTextsSourceTexts(SourceTexts.default()),
        newOpaque(statistics),
        modules,
      ),
    );
    const startsWorkersFromUnseenCode = workers.code === CodeOfWorkers.Unseen;
    const namesOfWorkerFiles = pinned(workers.names.moved());
    const namesFollowed = pinned(workers.namesFollowed.moved());
    const prefixedForms = pinned(workers.prefixedForms.moved());
    const namesPlugin2 = workers.namesPlugin;
    const rootFoldersSpelled = pinned(workers.rootFoldersSpelled.moved());
    const levelsAboveRoot = workers.levelsAboveRoot;
    const programFiles = pinned(workers.programFiles.moved());
    return new Compilation(
      engine,
      summary.moved(),
      startsWorkersFromUnseenCode,
      namesOfWorkerFiles.moved(),
      namesFollowed.moved(),
      namesPlugin2,
      rootFoldersSpelled.moved(),
      levelsAboveRoot,
      holdsSourcePaths,
      programFiles.moved(),
      prefixedForms.moved(),
      namesAddedToBuiltins.moved(),
    );
  } finally {
    if (buildLives) dropBuild(build);
  }
}
