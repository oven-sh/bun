"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, chunkByList, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, i64, letters, wrapU64 } from "dough";
import {
  COMPILER_DIAGNOSTIC_CLASS,
  type DiagnosticBuffer,
  DiagnosticsDiagnostic,
  type Int32Flow,
  LoadMessageLists,
  type LoadMessages,
  type ProgramView,
  Span,
  SpanLocator,
  newDriverDiagnostic,
} from "../diagnostics.ts";
import {
  COMPUTED_IMPORT_PATH,
  IgnoreComment,
  type IgnoreCommentOptions,
  IgnoredCode,
  REASON,
  canBeSilenced,
  computedLoad,
  findSilencedCode,
  ignoreCommentsSilence,
  isEditedByUser,
  parseCodes,
  textAfterMarker,
} from "./ignore-comments.ts";
import {
  Entry as SinkEntry,
  appendLocation,
  appendSourceText,
  toDriverDiagnostic,
  toLogMessage,
  toMessage,
  writeInternalErrors,
  writeMessage,
} from "./sink.ts";
import { CodesCode, codeNumber } from "../diagnostic-codes.ts";
import { InternalError, Severity, severityCategory } from "./shared.ts";
import { typeAttributeOf } from "../module-keys.ts";
import type { InstalledPackages } from "../load/installed-packages.ts";
import { parsedSource } from "../load/sources.ts";
import { FailureEffect, ModuleFailureKindTag } from "../modules/failures.ts";
import { moduleGraphErrors, moduleGraphFailures } from "../modules/graph.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind } from "../modules/plan.ts";
import { Kind0, type Log, type Msg } from "../../ast/index.ts";
import { QuotedFormatter, escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import { specifierOf } from "../../codegen/aot-builtin-table.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { OfBufAndBuf, OfBufAndI64, OfBufAndU32 } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { DiagnosticClass } from "../../sema/check/aot/diagnostic-class.ts";
import { Effect, FileOrigin, effectOf } from "../../sema/check/aot/diagnostic-effect.ts";
import { type BuildDiagnostic, EntryPointFailureKind, type LoadFailure } from "../../sema/driver/compile.ts";
import { logMessage } from "../../sema/driver/compile/log-message.ts";
import { plural } from "../../sema/driver/format.ts";
import { toNative } from "../../sema/driver/host.ts";
import type { Incomplete } from "../../sema/driver/index.ts";
import { type FoldError, FoldErrorKindTag } from "../../sema/fold.ts";
import {
  type Diagnostic,
  DiagnosticKind,
  StmtKindTag,
  fileInIsInCopiedFactory,
  fileInIsInJsdoc,
  fileInIsInKnownEvaluation,
} from "../../sema/hir.ts";
import { Category, format, message } from "../../sema/messages.ts";
import {
  COMMON_JS_EVIDENCE_EXPORTS,
  COMMON_JS_EVIDENCE_MODULE,
  COMMON_JS_EVIDENCE_WITH_STATEMENT,
  type CommonJsEvidence,
} from "../../sema/module-format.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../../sema/node.ts";
import type { FileId } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import type { CodeFailure } from "../../sema/resolve/code.ts";
import { sharedSortBy } from "../../sema/util.ts";

const CODE_OF_FAILURE_TABLE: Inline<Lasting<CodesCode[]>, 10> = [43, 44, 45, 46, 47, 48, 49, 50, 51, 52];

const DEEPEST_THAT_MUST_BE_WALKED: u32 = 2000;

function codeOfFailure(failure: CodeFailure): CodesCode {
  return CODE_OF_FAILURE_TABLE[failure];
}

export function describeFirstFoldError(view: ProgramView, file: FileId): Pinned<Buf> | null {
  const files = view.files();
  const all = filesAnalysis(files, file).errors;
  if (all.length === 0) return null;
  const first = all[0];
  const diagnostic = foldErrorDiagnostic(files.hir(file), files.atoms, file, first);
  const located = toDriverDiagnostic(SpanLocator.new(view), diagnostic);
  const sentence = pinned(located.text.moved());
  const position = ` (${located.line}:${located.column})`;
  sentence.addText(position);
  return sentence;
}

function foldErrorDiagnostic(
  hir: Pinned<FileInInArena>,
  atoms: Pinned<Interner>,
  file: FileId,
  error: FoldError,
): Pinned<DiagnosticsDiagnostic> {
  const span: Span | null = Span.ofNode(hir, file, error.node);
  const kind = error.kind;
  switch (kind.kind) {
    case FoldErrorKindTag.FeatureArgumentCount:
      return DiagnosticsDiagnostic.new(CodesCode.FeatureArgumentCount, span, []);
    case FoldErrorKindTag.FeatureArgumentNotString:
      return DiagnosticsDiagnostic.new(CodesCode.FeatureArgumentNotString, span, []);
    case FoldErrorKindTag.FeatureFlagNotAscii:
      return DiagnosticsDiagnostic.new(CodesCode.FeatureFlagNotAscii, span, []);
    case FoldErrorKindTag.FeatureOutsideCondition:
      return DiagnosticsDiagnostic.new(CodesCode.FeatureOutsideCondition, span, []);
    case FoldErrorKindTag.FeatureImportedTwice:
      return DiagnosticsDiagnostic.new(CodesCode.FeatureImportedTwice, span, []);
    case FoldErrorKindTag.UnknownBundleExport: {
      const name = kind.value;
      return DiagnosticsDiagnostic.new(CodesCode.UnknownBundleExport, span, [atoms.bytes(name)]);
    }
    case FoldErrorKindTag.ImportStatementInCommonJs: {
      const evidence = kind.value;
      const specifier = pinned(quotedImportSpecifier(hir, atoms, error.node));
      const base = DiagnosticsDiagnostic.new(CodesCode.ImportStatementInCommonJs, span, []);
      return new DiagnosticsDiagnostic(
        base.code,
        base.severity,
        base.span,
        base.arguments_.moved(),
        /* related */ commonjsNotes(span, specifier.bytes(), evidence),
      );
    }
    case FoldErrorKindTag.MacroInExportStar:
      return DiagnosticsDiagnostic.new(CodesCode.MacroInExportStar, span, []);
    case FoldErrorKindTag.MacroInExportFrom:
      return DiagnosticsDiagnostic.new(CodesCode.MacroInExportFrom, span, []);
  }
}

export class Diagnostics implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Pinned<SinkEntry>>>>,
    readonly internalErrors: Inline<Pinned<Vec<Pinned<InternalError>>>>,
    public errorCount: u32,
    readonly missingAtLoad: Inline<Pinned<HashSet<[Pinned<Buf>, Pinned<Buf>], typeof OfBufAndBuf>>>,
    readonly int32Flows: Inline<Pinned<HashMap<[Pinned<Buf>, u32], Int32Flow, typeof OfBufAndU32>>>,
    readonly ignoreComments: Inline<Pinned<Vec<Pinned<IgnoreComment>>>>,
    readonly withheld: Inline<Pinned<Vec<Pinned<SinkEntry>>>>,
    /** The engine has run and nothing failed, so every warning of the build is here. */
    public hasRunToEnd: boolean,
    public shouldListSilenced: boolean,
  ) {}

  moved(): Diagnostics {
    return new Diagnostics(
      this.entries.moved(),
      this.internalErrors.moved(),
      this.errorCount,
      this.missingAtLoad.moved(),
      this.int32Flows.moved(),
      this.ignoreComments.moved(),
      this.withheld.moved(),
      this.hasRunToEnd,
      this.shouldListSilenced,
    );
  }

  addLoadFailure(this: Pinned<Diagnostics>, failure: LoadFailure, entryPoints: Lasting<Pinned<Buf>[]>): void {
    const all = failure.unresolvedEntryPoints.all();
    for (const [index, reason] of all) {
      let code: CodesCode;
      switch (reason.kind) {
        case EntryPointFailureKind.NotFound:
          code = CodesCode.EntryPointNotFound;
          break;
        case EntryPointFailureKind.BuiltinModule:
          code = CodesCode.EntryPointIsBuiltinModule;
          break;
        case EntryPointFailureKind.External:
          code = CodesCode.EntryPointIsExternal;
          break;
      }
      const entryPoint = entryPoints[index].bytes();
      this.add(null, DiagnosticsDiagnostic.new(code, null, [entryPoint]));
    }
    this.addBuildDiagnostics(Stage.Load, failure.diagnostics);
  }

  static new(): Pinned<Diagnostics> {
    return new Diagnostics(
      /* entries */ new Vec<Pinned<SinkEntry>>(),
      new Vec<Pinned<InternalError>>(),
      /* errorCount */ 0,
      /* missingAtLoad */ HashSet.default2(OfBufAndBuf),
      /* int32Flows */ HashMap.default2(OfBufAndU32),
      new Vec<Pinned<IgnoreComment>>(),
      /* withheld */ new Vec<Pinned<SinkEntry>>(),
      /* hasRunToEnd */ false,
      /* shouldListSilenced */ false,
    );
  }

  /** One warning for each package. Returns the number of files that have an error. */
  addDependencyTypeErrors(this: Pinned<Diagnostics>, errors: Lasting<BuildDiagnostic[]>, packages: InstalledPackages): usize {
    const places = pinned(new Vec<[Bytes, Bytes]>());
    places.reserve(errors.length);
    for (const error of errors) {
      const path = error.diagnostic.path.bytes();
      const package_ = packages.nameOfPackageWith(path) ?? packages.nameOfLinkedPackageWith(path);
      const shownPath = (): string => {
        return formatted(f => escapeControlCharsFmt_BStr(toNative(path), f));
      };
      let package_2: Bytes;
      if (package_ !== null) {
        package_2 = package_;
      } else {
        const buffer = pinned(Buf.ofText(shownPath()));
        package_2 = buffer.bytes();
      }
      places.push([package_2, path]);
    }
    sortPart(places.room, 0, places.length, (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
    for (const ofPackage of chunkByList(places.all(), (left, right) => isSame(left[0], right[0]))) {
      const count = pinned(plural(ofPackage.length, letters("type error"), letters("type errors")));
      this.add(null, DiagnosticsDiagnostic.new(CodesCode.DependencyHasTypeErrors, null, [ofPackage[0][0], count.bytes()]));
    }
    places.dedup((x, y) => isSame(x[1], y[1]));
    return places.length;
  }

  hasErrors(this: Pinned<Diagnostics>): boolean {
    "use inline";
    return this.errorCount > 0 || this.hasInternalErrors();
  }

  hasInternalErrors(this: Pinned<Diagnostics>): boolean {
    return this.internalErrors.length !== 0;
  }

  addMessage(this: Pinned<Diagnostics>, code: u32, message: Msg): void {
    "use inline";
    if (message.kind === Kind0.Err) this.errorCount = (this.errorCount + 1) >>> 0;
    this.entries.push(SinkEntry.new(code, message));
  }

  reportInternalError(this: Pinned<Diagnostics>, stage: Stage, message: Pinned<Buf>): void {
    "use inline";
    this.internalErrors.push(new InternalError(stage, message.moved()));
  }

  addBuildDiagnostics(this: Pinned<Diagnostics>, stage: Stage, diagnostics: Pinned<Records<BuildDiagnostic>>): void {
    for (const diagnostic of diagnostics.all()) {
      const diagnostic2 = pinned(diagnostic.diagnostic.moved());
      const effect = diagnostic.effect;
      let kind: Kind0;
      switch (effect) {
        case Effect.StopsBuild:
          kind = Kind0.Err;
          break;
        case Effect.Warns:
          kind = Kind0.Warn;
          break;
        case Effect.WithdrawsTrust:
        case Effect.Dropped:
          continue;
        default: {
          const message = pinned(Buf.ofText(`TS${diagnostic2.code}: `));
          message.add(diagnostic2.text.bytes());
          if (diagnostic2.path.length !== 0) {
            const path = toNative(diagnostic2.path.bytes());
            appendLocation(message, path, diagnostic2.line, diagnostic2.column);
          }
          this.reportInternalError(stage, message);
          continue;
        }
      }
      const message = logMessage(diagnostic2)!;
      message.kind = kind as Kind0;
      this.addMessage(diagnostic2.code, message);
    }
  }

  add(this: Pinned<Diagnostics>, view: ProgramView | null, diagnostic: Pinned<DiagnosticsDiagnostic>): void {
    "use inline";
    const locator = view !== null ? SpanLocator.new(view) : null;
    this.addWithLocator(locator, diagnostic);
  }

  /** Renders a warning as `add` would, for a caller that may emit it later. */
  static render(view: ProgramView, warning: Pinned<DiagnosticsDiagnostic>): Msg | null {
    const kept = Diagnostics.new();
    kept.add(view, warning);
    const entry = kept.entries.length > 0 ? kept.entries.pop() : null;
    return entry !== null ? entry.message : null;
  }

  addWithLocator(this: Pinned<Diagnostics>, locator: Pinned<SpanLocator> | null, diagnostic: Pinned<DiagnosticsDiagnostic>): void {
    const code = diagnostic.code;
    // The program has no place for a warning about a string that it evaluates.
    const span = diagnostic.span;
    if (locator !== null && span !== null && diagnostic.severity !== Severity.Error) {
      const hir = locator.view.files().hir(span.file);
      if (fileInIsInKnownEvaluation(hir, span.start) || fileInIsInCopiedFactory(hir, span.start)) return;
    }
    const diagnosticSpan = diagnostic.span;
    const origin = locator !== null && diagnosticSpan !== null ? locator.view.origin(diagnosticSpan.file) : FileOrigin.NoFile;
    const effect = effectOf(origin, COMPILER_DIAGNOSTIC_CLASS, severityCategory(diagnostic.severity));
    switch (effect) {
      case Effect.StopsBuild:
      case Effect.Warns:
      case Effect.WithdrawsTrust: {
        const message = toMessage(locator, diagnostic);
        this.addMessage(codeNumber(code), message);
        return;
      }
      case Effect.Dropped:
        return;
      default: {
        const located = toDriverDiagnostic(locator, diagnostic);
        const message = pinned(Buf.ofText(`TS${codeNumber(code)}: `));
        message.add(located.text.bytes());
        const span = diagnostic.span;
        if (locator !== null && span !== null) {
          const view = locator.view;
          const path = view.sources.modulePaths(span.file).displayPath;
          appendLocation(message, path, located.line, located.column);
          appendSourceText(message, view.files(), span);
        }
        this.reportInternalError(Stage.Lower, message);
        return;
      }
    }
  }

  addFoldErrors(this: Pinned<Diagnostics>, view: ProgramView, file: FileId): void {
    const files = view.files();
    const hir = files.hir(file);
    const locator = SpanLocator.new(view);
    for (const error of filesAnalysis(files, file).errors) {
      const diagnostic = foldErrorDiagnostic(hir, files.atoms, file, error);
      this.addWithLocator(locator, diagnostic);
    }
  }

  addModuleFailures(this: Pinned<Diagnostics>, view: ProgramView, modules: ModuleGraph): void {
    const atoms = view.files().atoms;
    const locator = SpanLocator.new(view);
    const filesWithSyntaxErrors = pinned(new Vec<u32>());
    const all = moduleGraphErrors(modules);
    const moduleFailures = moduleGraphFailures(modules);
    const count = all.length;
    const count2 = count + moduleFailures.length;
    for (let i = 0; i < count2; i++) {
      const failure = i < count ? all[i] : moduleFailures[i - count];
      const kind = failure.kind;
      if (kind.kind === ModuleFailureKindTag.ExportNotFound) {
        const exporter = kind.exporter;
        if (exporter.kind === ModuleRefKind.File) {
          const exporter2 = exporter.value;
          const source = parsedSource(view.files(), exporter2);
          if (source !== null && source.refusedAt !== null) continue;
        }
      }
      const failureKind = failure.kind;
      if (failureKind.kind === ModuleFailureKindTag.ExportNotFound) {
        const exporter = failureKind.exporter;
        if (exporter.kind === ModuleRefKind.File) {
          const exporter2 = exporter.value;
          if (failure.effect() === FailureEffect.StopsBuild) {
            const self = view.files().hir(exporter2);
            const self2 = view.files().hir(exporter2);
            const diagnostics = cowDeref<Diagnostic, Records<Diagnostic>>(self2.diagnostics);
            if (
              (diagnostics.find(
                item =>
                  item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(self2, item.start),
              ) ?? null) !== null
            ) {
              if (!filesWithSyntaxErrors.all().includes(exporter2)) {
                filesWithSyntaxErrors.push(exporter2);
                this.addSyntaxErrors(locator, exporter2);
              }
              continue;
            }
          }
        }
      }
      if (failure.effect() === FailureEffect.ThrowsAtSite && view.origin(failure.importer) === FileOrigin.EvaluatedText) continue;
      const span: Span | null = new Span(failure.importer, failure.start, failure.end);
      const kind2 = failure.kind;
      let diagnostic: Pinned<DiagnosticsDiagnostic>;
      matched: {
        let specifier: SemaAtom;
        let reason: CodeFailure;
        switch (kind2.kind) {
          case ModuleFailureKindTag.Unresolved: {
            const { specifier: specifier2, reason: reason2 } = kind2;
            specifier = specifier2;
            reason = reason2;
            break;
          }
          case ModuleFailureKindTag.UnresolvedAtLoad: {
            const { specifier: specifier2, reason: reason2 } = kind2;
            specifier = specifier2;
            reason = reason2;
            break;
          }
          case ModuleFailureKindTag.NotAProgram: {
            if (kind2.isSilent) continue;
            const source = parsedSource(view.files(), failure.importer);
            const reason = source !== null ? (source.parseFailure !== null ? source.parseFailure.bytes() : null) : null;
            const path = moduleName(view, { kind: ModuleRefKind.File, value: failure.importer });
            const reason2 = reason ?? NOTHING;
            const loader = source !== null ? source.refusedAt : null;
            if (loader !== null) {
              const loader2 = loader[0];
              const kind = bytesOf(typeAttributeOf(loader2));
              diagnostic = DiagnosticsDiagnostic.new(CodesCode.DataFileIsRefused, null, [path, kind, reason2]);
            } else {
              diagnostic = DiagnosticsDiagnostic.new(CodesCode.FileIsNotAProgram, null, [path, reason2]);
            }
            break matched;
          }
          case ModuleFailureKindTag.ExportNotFound: {
            const { exporter, name } = kind2;
            diagnostic = DiagnosticsDiagnostic.new(CodesCode.ExportNotFound, span, [moduleName(view, exporter), atoms.bytes(name)]);
            break matched;
          }
          case ModuleFailureKindTag.ExportAmbiguous:
            diagnostic = DiagnosticsDiagnostic.new(CodesCode.AmbiguousExport, span, [atoms.bytes(kind2.name)]);
            break matched;
          case ModuleFailureKindTag.ExportMayBeAbsent:
            continue;
        }
        diagnostic = DiagnosticsDiagnostic.new(codeOfFailure(reason), span, [atoms.bytes(specifier)]);
      }
      const effect = failure.effect();
      diagnostic.severity = effect === FailureEffect.StopsBuild ? Severity.Error : Severity.Warning;
      const code = diagnostic.code;
      this.addWithLocator(locator, diagnostic);
      const kind3 = failure.kind;
      if (kind3.kind === ModuleFailureKindTag.UnresolvedAtLoad) {
        const specifier = kind3.specifier;
        const category = message(2307);
        if (category !== null) {
          const template = category[1];
          if (this.entries.length > 0) {
            const added = this.entries.room[this.entries.length - 1];
            if (added.key[4] === codeNumber(code)) {
              const text = pinned(Buf.ofText("TS2307: "));
              format(text, template, [atoms.bytes(specifier)]);
              const file = pinned(added.key[1].clone());
              this.missingAtLoad.insert([file, text]);
            }
          }
        }
      }
    }
  }

  addBuffer(this: Pinned<Diagnostics>, view: ProgramView, buffer: Pinned<DiagnosticBuffer>): void {
    const locator = SpanLocator.new(view);
    for (const diagnostic of buffer.diagnostics.all()) this.addWithLocator(locator, diagnostic);
    for (const flow of buffer.int32Flows.all()) {
      const path = pinned(Buf.of(view.sources.diagnosticPath(flow.file)));
      this.int32Flows.findOrInsert([path, flow.position], flow);
    }
  }

  addInternalError(this: Pinned<Diagnostics>, error: Pinned<InternalError>): void {
    this.internalErrors.push(error);
  }

  addLoadMessages(this: Pinned<Diagnostics>, messages: LoadMessages): void {
    const made = messages.lists.lock();
    let lists: LoadMessageLists;
    try {
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = LoadMessageLists.default2();
      lists = old;
    } finally {
      made.drop();
    }
    for (const message of lists.log.msgs.all()) this.addMessage(0, message);
    this.internalErrors.add(lists.internalErrors.all());
  }

  dropInvalidPatternsBesideOtherErrors(this: Pinned<Diagnostics>): void {
    const invalidPattern = codeNumber(CodesCode.InvalidRegExp);
    const isInvalidPattern = (entry: Pinned<SinkEntry>): boolean => entry.key[4] === invalidPattern;
    if (!this.entries.all().some(x => isInvalidPattern(x))) return;
    const entrys = this.entries.all();
    const set = pinned(HashSet.default2<[Pinned<Buf>, i64], typeof OfBufAndI64>(OfBufAndI64));
    for (const value of entrys) {
      if (!(value.message.kind === Kind0.Err && !isInvalidPattern(value))) continue;
      set.insert([pinned(value.key[1].clone()), value.key[2]]);
    }
    this.entries.retain(entry => {
      const [, file, line] = entry.key;
      let isInvalidPattern2 = !isInvalidPattern(entry);
      if (!isInvalidPattern2) {
        const value = pinned(file.clone());
        const state = fxBuildHasherBuildHasher();
        state.writeUsize(value.length);
        state.write(value.bytes());
        state.writeU64(wrapU64(line));
        isInvalidPattern2 = !(
          set.places.find(state.finish(), i => {
            const item = set.all.room[i];
            const buffer = item[0];
            return isSame(buffer.bytes(), value.bytes()) && item[1] === line;
          }) !== null
        );
      }
      return isInvalidPattern2;
    });
  }

  dropSecondErrorOfImport(this: Pinned<Diagnostics>): void {
    const next = pinned(HashSet.default2<[Pinned<Buf>, Pinned<Buf>], typeof OfBufAndBuf>(OfBufAndBuf));
    this.missingAtLoad.swapWith(next);
    this.entries.retain(entry => {
      const [, file, , , code, text] = entry.key;
      let holds: boolean = code !== 2307 || entry.message.kind !== Kind0.Warn;
      if (!holds) {
        const value = pinned(file.clone());
        const textValue = pinned(text.clone());
        const state = fxBuildHasherBuildHasher();
        state.writeUsize(value.length);
        state.write(value.bytes());
        state.writeUsize(textValue.length);
        state.write(textValue.bytes());
        holds = !(
          next.places.find(state.finish(), i => {
            const [buffer, buffer2]: [Pinned<Buf>, Pinned<Buf>] = next.all.room[i];
            return isSame(buffer.bytes(), value.bytes()) && isSame(buffer2.bytes(), textValue.bytes());
          }) !== null
        );
      }
      return holds;
    });
  }

  readIgnoreComments(this: Pinned<Diagnostics>, view: ProgramView, options: IgnoreCommentOptions): void {
    this.shouldListSilenced = options.shouldListSilenced;
    const files = view.files();
    for (const file of files.codeGraph.compiledFiles) {
      const hir = files.hir(file);
      const list = hir.ignoreComments;
      if ((list !== null ? list.all() : []).length === 0) continue;
      const ignoreComments = hir.ignoreComments;
      const all: Lasting<[u32, u32][]> = ignoreComments !== null ? ignoreComments.all() : [];
      for (const comment of all) {
        const written = textAfterMarker(cowDeref_U8s(hir.text), comment);
        if (written !== null) this.readIgnoreComment(view, file, comment, written, options);
      }
      const analysis = filesAnalysis(files, file);
      for (const call of analysis.importSites) {
        const call2 = computedLoad(analysis, call);
        if (call2 === null) continue;
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: call2 });
        this.withhold(view, COMPUTED_IMPORT_PATH, span);
      }
    }
  }

  writeTo(this: Pinned<Diagnostics>, log: Log): void {
    this.dropInvalidPatternsBesideOtherErrors();
    this.dropSecondErrorOfImport();
    this.applyIgnoreComments();
    sharedSortBy(this.entries.all(), (a, b) => {
      const x = a.key[0];
      const x2 = b.key[0];
      const buffer = a.key[1];
      const buffer2 = b.key[1];
      const x3 = a.key[2];
      const x4 = b.key[2];
      const x5 = a.key[3];
      const x6 = b.key[3];
      const x7 = a.key[4];
      const x8 = b.key[4];
      const buffer3 = a.key[5];
      const buffer4 = b.key[5];
      return (
        bitOf(x) - bitOf(x2) ||
        orderOfBytes(buffer.bytes(), buffer2.bytes()) ||
        orderOf(x3, x4) ||
        orderOf(x5, x6) ||
        orderOf(x7, x8) ||
        orderOfBytes(buffer3.bytes(), buffer4.bytes())
      );
    });
    const list = this.entries;
    list.dedupAt((i, k) => {
      const key = list.room[i].key;
      const listKey = list.room[k].key;
      const buffer = key[1];
      const listKeyBuffer = listKey[1];
      const keyBuffer = key[5];
      const buffer2 = listKey[5];
      return (
        key[0] === listKey[0] &&
        isSame(buffer.bytes(), listKeyBuffer.bytes()) &&
        key[2] === listKey[2] &&
        key[3] === listKey[3] &&
        key[4] === listKey[4] &&
        isSame(keyBuffer.bytes(), buffer2.bytes())
      );
    });
    for (const entry of this.entries.all()) writeMessage(log, entry.message);
    writeInternalErrors(log, this.internalErrors);
  }

  addSyntaxErrors(this: Pinned<Diagnostics>, locator: Pinned<SpanLocator>, file: FileId): void {
    const self = locator.view.files().hir(file);
    for (const diagnostic of cowDeref<Diagnostic, Records<Diagnostic>>(self.diagnostics)) {
      if (!(
        diagnostic.kind === DiagnosticKind.Parse &&
        diagnostic.class_ === DiagnosticClass.EarlyError &&
        !fileInIsInJsdoc(self, diagnostic.start)
      ))
        continue;
      const text = pinned(new Buf());
      const category = message(diagnostic.code);
      if (category !== null) {
        const template = category[1];
        format(text, template, diagnostic.args);
      }
      const reported = newDriverDiagnostic(diagnostic.code, Category.Error, text, []);
      let end: u32;
      if (diagnostic.end === 0 || diagnostic.end === 0xffffffff) {
        end = diagnostic.start;
      } else {
        const diagnosticEnd = diagnostic.end;
        end = diagnosticEnd;
      }
      const located = locator.locate(new Span(file, diagnostic.start, end), reported);
      this.addMessage(diagnostic.code, toLogMessage(located, Severity.Error));
    }
  }

  readIgnoreComment(
    this: Pinned<Diagnostics>,
    view: ProgramView,
    file: FileId,
    comment: [u32, u32],
    written: Bytes,
    options: IgnoreCommentOptions,
  ): void {
    const complain = (reason: Bytes): Msg | null => {
      const [start, end] = comment;
      const span: Span | null = new Span(file, start, end);
      return Diagnostics.render(view, DiagnosticsDiagnostic.new(CodesCode.IgnoreCommentSilencesNothing, span, [reason]));
    };
    const canComplain = isEditedByUser(view.origin(file));
    const numbers = pinned(parseCodes(written));
    if (numbers.length === 0) {
      const message = complain(REASON);
      if (message !== null && canComplain) this.addMessage(codeNumber(CodesCode.IgnoreCommentSilencesNothing), message);
      return;
    }
    const start = findSilencedCode(cowDeref_U8s(view.files().hir(file).text), comment) >>> 0;
    const silencedCode = new Span(file, start, start);
    const there = Diagnostics.render(view, DiagnosticsDiagnostic.new(CodesCode.IgnoreCommentSilencesNothing, silencedCode, [NOTHING]));
    const location = there !== null ? there.data.location : null;
    if (location === null) return;
    const complainIfEdited = (reason: string): Msg | null => {
      const msg = canComplain ? complain(bytesOf(reason)) : undefined;
      return msg !== undefined ? msg : null;
    };
    const all = numbers.all();
    const x = pinned(Buf.of(location.file));
    const line = i64(location.line);
    const vec = pinned(new Vec<Pinned<IgnoredCode>>());
    vec.reserve(all.length);
    for (const item of all) {
      const reason =
        item === codeNumber(CodesCode.IgnoreCommentSilencesNothing)
          ? `TS${item} can't be silenced`
          : canBeSilenced(item)
            ? options.shouldReportStale
              ? `the build reports no TS${item} on the line it applies to`
              : null
            : `TS${item} isn't one of the compiler's own warnings, which are TS100000 to TS100999`;
      vec.push(
        new IgnoredCode(
          /* number */ item,
          /* hasSilenced */ false,
          /* hasMetError */ false,
          /* complaint */ reason !== null ? complainIfEdited(reason) : null,
          /* errorComplaint */ complainIfEdited(`TS${item} is an error here, and a comment can't silence an error`),
        ),
      );
    }
    this.ignoreComments.push(new IgnoreComment(/* file */ x.moved(), line, silencedCode, /* codes */ vec.moved()));
  }

  addIncompleteFiles(this: Pinned<Diagnostics>, incomplete: Lasting<Incomplete[]>): void {
    for (const file of incomplete) {
      const path = toNative(file.path.bytes());
      if (file.isNestedTooDeeply || file.deepestNesting > DEEPEST_THAT_MUST_BE_WALKED) {
        const diagnostic = DiagnosticsDiagnostic.new(CodesCode.FileNestedTooDeeply, null, [path]);
        const nestedTooDeeplyAt = file.nestedTooDeeplyAt;
        if (nestedTooDeeplyAt !== null) {
          const [line, column] = nestedTooDeeplyAt;
          const reported = toDriverDiagnostic(null, diagnostic);
          reported.path.become(file.path.clone());
          reported.hasUndefinedRange = false;
          reported.line = line;
          reported.column = column;
          reported.endLine = line;
          reported.endColumn = column;
          const message = toLogMessage(reported, Severity.Error);
          this.addMessage(codeNumber(diagnostic.code), message);
        } else {
          this.add(null, diagnostic);
        }
      } else {
        const message = pinned(file.message(path));
        this.reportInternalError(Stage.Check, message);
      }
    }
  }

  withhold(this: Pinned<Diagnostics>, view: ProgramView, number: u32, span: Span): void {
    "use inline";
    const located = DiagnosticsDiagnostic.new(CodesCode.IgnoreCommentSilencesNothing, span, [NOTHING]);
    const message = Diagnostics.render(view, located);
    if (message !== null) this.withheld.push(SinkEntry.new(number, message));
  }

  forgiveUnaskedComments(this: Pinned<Diagnostics>, isUnasked: (a: Span) => boolean): void {
    for (const comment of this.ignoreComments.all()) {
      if (isUnasked(comment.silencedCode)) {
        for (const code of comment.codes.all()) {
          if (!canBeSilenced(code.number)) continue;
          code.complaint = null;
        }
      }
    }
  }

  applyIgnoreComments(this: Pinned<Diagnostics>): void {
    const comments = pinned(this.ignoreComments.taken());
    const withheld = pinned(this.withheld.taken());
    if (comments.length === 0) return;
    for (const entry of withheld.all()) ignoreCommentsSilence(comments.all(), entry);
    const shouldListSilenced = this.shouldListSilenced;
    for (const entry of this.entries.taken().all()) {
      if (!ignoreCommentsSilence(comments.all(), entry)) {
        this.entries.push(entry);
      } else if (shouldListSilenced) {
        const number = entry.key[4];
        const message = entry.message;
        message.kind = Kind0.Note;
        const text = pinned(Buf.ofText("Silenced by bun-ignore: "));
        text.add(cowDeref_U8s(message.data.text));
        message.data.text = { kind: CowKind.Owned, value: text } as Cow<Bytes, Pinned<Buf>>;
        this.entries.push(SinkEntry.new(number, message));
      }
    }
    for (const part of comments.all()) {
      for (const code of part.codes.all()) {
        const isJudged = this.hasRunToEnd || !canBeSilenced(code.number);
        let complaint: Msg | null;
        if (code.hasMetError) {
          complaint = code.errorComplaint;
        } else {
          if (!code.hasSilenced && isJudged) complaint = code.complaint;
          else complaint = null;
        }
        if (complaint !== null) this.addMessage(codeNumber(CodesCode.IgnoreCommentSilencesNothing), complaint);
      }
    }
  }
}

function quotedImportSpecifier(hir: Pinned<FileInInArena>, atoms: Pinned<Interner>, node: NodeData): Buf {
  if (node.kind === NodeDataKind.Stmt) {
    const statement = node.value;
    const kind = hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.Import) {
      const import_ = kind.value;
      const text = atoms.bytes(hir.imports[import_].spec);
      return Buf.ofText(displayed(new QuotedFormatter(text)));
    }
  }
  return Buf.ofText('".."');
}

function commonjsNotes(span: Span | null, quotedSpecifier: Bytes, evidence: CommonJsEvidence): Vec<Pinned<DiagnosticsDiagnostic>> {
  const reasons: [
    [CommonJsEvidence, CodesCode, Lasting<Bytes[]>],
    [CommonJsEvidence, CodesCode, Lasting<Bytes[]>],
    [CommonJsEvidence, CodesCode, Lasting<Bytes[]>],
  ] = [
    [COMMON_JS_EVIDENCE_MODULE, CodesCode.CommonJsBecauseModule, [letters("module")]],
    [COMMON_JS_EVIDENCE_EXPORTS, CodesCode.CommonJsBecauseExports, [letters("exports")]],
    [COMMON_JS_EVIDENCE_WITH_STATEMENT, CodesCode.CommonJsBecauseWith, []],
  ];
  const suggestion = DiagnosticsDiagnostic.new(CodesCode.TryRequireInstead, span, [quotedSpecifier]);
  const notes = pinned(vecOf([suggestion]));
  for (const [bit, code, arguments_] of [reasons[0], reasons[1], reasons[2]] as const) {
    if ((evidence & bit) === bit) notes.push(DiagnosticsDiagnostic.new(code, span, arguments_));
  }
  return notes.moved();
}

export function moduleName(view: ProgramView, module: ModuleRef): Bytes {
  let file: FileId;
  switch (module.kind) {
    case ModuleRefKind.File:
      file = module.value;
      break;
    case ModuleRefKind.Inner:
      file = module.file;
      break;
    case ModuleRefKind.Facade:
      file = module.value;
      break;
    case ModuleRefKind.Check:
      file = module.value;
      break;
    case ModuleRefKind.Runtime: {
      const module2 = module.value;
      return specifierOf(module2);
    }
    case ModuleRefKind.External: {
      const specifier = module.specifier;
      return view.files().atoms.bytes(specifier);
    }
  }
  return view.sources.modulePaths(file).displayPath;
}
