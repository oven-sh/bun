"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, isSameList, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import {
  AliasTargetKind,
  aliasTargetSymbol,
  cachedTypeOfExpr,
  equalsAliasTarget,
  flagsOfAliasTarget,
  isContextSensitiveFunctionOrMethod,
  reportImplicitAnyOfName,
  resolveAlias,
  resolveSymbol_Sym,
  typeOfExpr,
} from "../../ahead.ts";
import { contains, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import "../../collections/array-hash-map.ts";
import { u32AndReverseExprIdCmpOrd2, u32Cmp } from "../../common/answers.ts";
import { ownToNode } from "../../common/traits.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { ATOM_NONE, type SemaAtom, atomIsSome } from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  OfBindDecl,
  ParentKind,
  type PatParent,
  PatParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CONST_ENUM,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_VALUE,
  type SymFlags,
  equalsDecl,
  symbolIdIsNone,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { DiagnosticClass, diagnosticClassEarlyErrorIf } from "./aot/diagnostic-class.ts";
import { type DiagnosticSubject, DiagnosticSubjectKind } from "./aot/diagnostic-subject.ts";
import { isNewTargetOutsideFunction } from "./aot/early-errors/error-classes.ts";
import { isNeverChecked } from "./check-source-file.ts";
import { contextualSignature, takesContext } from "./context.ts";
import { checkTargetOfAliasDeclaration, errorOnImplicitAnyModule, startOf } from "./errors.ts";
import { lookupSymbolForPrivateIdentifierDeclaration } from "./errors-access.ts";
import { areModuleExportsChecked, isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { isPrivateWithinAmbient } from "./errors-implicit.ts";
import { typeOfSpreadExpression } from "./errors-iteration.ts";
import { isPlainJs } from "./errors-js.ts";
import { hasResolutionModeOverride, isolatedModulesLikeFlagName, modulesEmitsCommonjs, modulesIsAFile } from "./errors-modules.ts";
import { languageVersion } from "./errors-operators.ts";
import { isImmediatelyInvoked } from "./errors-order.ts";
import { NOWHERE, atomText, resolveSpanEnd, sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, exprsByKind } from "./index.ts";
import { declarationsOfMember } from "./late-bound.ts";
import { isAssignable } from "./relate.ts";
import { spanOfToken } from "./related.ts";
import { symbolIsValue } from "./shape.ts";
import {
  type Arg,
  ArgKind,
  NO_DIRECTIVE,
  Reported,
  addDiagnostic,
  error,
  errorAt,
  newDiagnostic,
  newDiagnosticChain,
  sinkHeld,
} from "./sink.ts";
import {
  checkerSpans,
  computeEcmaLineStarts,
  endOfExpr,
  endOfStmt,
  getErrorRangeForNode,
  isIdentifierPart,
  isWordAt,
  skipTrivia,
  skipTriviaBack,
  wordEnd,
} from "./spans.ts";
import {
  type ClassId,
  type CommentDirective,
  CommentDirectiveKind,
  type DecoratorOwner,
  DecoratorOwnerKind,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_EXPORT,
  FLAGS_REST,
  FN_ID_NONE,
  FileKind,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  Keyword,
  type MemberId,
  MemberKind,
  type NameId,
  type ParamId,
  type PatId,
  type PatPropId,
  ReferenceKind,
  ResolutionMode,
  type Span,
  SpecifierKind,
  type SpecifierUse,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TypeNodeId,
  TypeNodeKindTag,
  equalsDecoratorOwner,
  exprIdIsNone,
  fileInIdAt,
  fileInIsInJsdoc,
  fileInIsInWith,
  fnIdIsNone,
  fnIdIsSome,
  importEqualsTargetSpec,
  isParenthesized,
  memberIdFrom,
  paramIdFrom,
  paramIdSome,
  propKeyName,
  specifierKindIsCall,
  stmtIdIsSome,
  typeNodeIdFrom,
  typeNodeIdIsNone,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  type Node,
  NodeDataKind,
  classIdToNode,
  declToNode,
  exprIdToNode,
  memberIdToNode,
  nodeIsNone,
  nodeIsSome,
  paramIdToNode,
  patIdToNode,
} from "../node.ts";
import {
  ExportCollision,
  type FileId,
  type OfFileId,
  Sym,
  type TypeOnlyDeclaration,
  TypeOnlyDeclarationKind,
  modeForUsageLocation,
  referencedPath,
  sourceFileMayBeEmitted,
  symCmp,
  typeOnlyDeclarationFile,
  typeOnlyDeclarationIsExport,
} from "../program.ts";
import {
  ModuleKind,
  type Options,
  ScriptTarget,
  fileExtensionIs,
  getRelativePathFromDirectory,
  hasTsImplementationExtension,
  isDeclarationFileName,
  isNodeCoreModule,
  moduleKindCmp,
  moduleKindIsNode,
  parentDirectory,
  pathIsRelative,
  scriptTargetCmp,
  tryExtractTsExtension,
} from "../resolve.ts";
import { TYPE_ID_ANY, TYPE_ID_STRING, typeIdIsNull, typeIdIsUndefined } from "../types.ts";
import { listDeref, sharedSortByKey, sharedSortUnstableByKey, sharedSort_StmtIdAndVecVecU8 } from "../util.ts";
import { relativeFromFile } from "../verify.ts";

const ALIASES_EXPRESSIONS_TABLE: Lasting<ExprTag[]> = [ExprTag.ImportCall, ExprTag.ImportMeta, ExprTag.Missing, ExprTag.NewTarget];

const ALL_MEANINGS: SymFlags = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;

/** The properties of `location` that `resolveExternalModule` queries. */
export class SpecifierSite implements Value {
  constructor(
    /** `IsEmittableImport` of its enclosing node. */
    readonly isEmittable: boolean,
    /** `IsPartOfTypeOnlyImportOrExportDeclaration` is true for every node the module is requested from. */
    readonly isTypeOnly: boolean,
    /** `import type .. from` */
    readonly isTypeOnlyImport: boolean,
    readonly isAmbient: boolean,
    /** `isForAugmentation` */
    readonly isForAugmentation: boolean,
    /** `moduleNotFoundError == nil`: the name of an augmentation in an ambient context. */
    readonly isNotValidated: boolean,
  ) {}

  withIsTypeOnly(value: boolean): SpecifierSite {
    "use inline";
    return new SpecifierSite(
      this.isEmittable,
      /* isTypeOnly */ value,
      this.isTypeOnlyImport,
      this.isAmbient,
      this.isForAugmentation,
      this.isNotValidated,
    );
  }

  withIsTypeOnlyImport(value: boolean): SpecifierSite {
    "use inline";
    return new SpecifierSite(
      this.isEmittable,
      this.isTypeOnly,
      /* isTypeOnlyImport */ value,
      this.isAmbient,
      this.isForAugmentation,
      this.isNotValidated,
    );
  }

  withIsAmbient(value: boolean): SpecifierSite {
    "use inline";
    return new SpecifierSite(
      this.isEmittable,
      this.isTypeOnly,
      this.isTypeOnlyImport,
      /* isAmbient */ value,
      this.isForAugmentation,
      this.isNotValidated,
    );
  }

  withIsEmittable(value: boolean): SpecifierSite {
    "use inline";
    return new SpecifierSite(
      /* isEmittable */ value,
      this.isTypeOnly,
      this.isTypeOnlyImport,
      this.isAmbient,
      this.isForAugmentation,
      this.isNotValidated,
    );
  }

  static default(): SpecifierSite {
    return new SpecifierSite(
      /* isEmittable */ false,
      /* isTypeOnly */ false,
      /* isTypeOnlyImport */ false,
      /* isAmbient */ false,
      /* isForAugmentation */ false,
      /* isNotValidated */ false,
    );
  }
}

/** `directivesByLine` of a file that has comment directives. */
export class FileDirectives implements Value {
  constructor(
    readonly lineStarts: Inline<Pinned<Vec<u32>>>,
    /**
     * (line, start of the directive, is `@ts-expect-error`). One entry per line, because the last directive on a line
     * wins.
     */
    readonly byLine: Inline<Pinned<Vec<[usize, u32, boolean]>>>,
  ) {}

  static new(hir: Pinned<FileInInArena>): Pinned<FileDirectives> | null {
    const list = hir.commentDirectives;
    if ((list !== null ? list.all() : []).length === 0) return null;
    const lineStarts = pinned(computeEcmaLineStarts(cowDeref_U8s(hir.text)));
    const byLine = pinned(new Vec<[usize, u32, boolean]>());
    const commentDirectives = hir.commentDirectives;
    const all: Lasting<CommentDirective[]> = commentDirectives !== null ? commentDirectives.all() : [];
    for (const item of all) {
      const { start, kind } = item;
      const line = partitionPoint(lineStarts.room, 0, lineStarts.length, given => given <= start) - 1;
      if (byLine.length > 0 && byLine.room[byLine.length - 1][0] === line) byLine.length > 0 ? byLine.pop() : null;
      byLine.push([line, start, kind === CommentDirectiveKind.ExpectError]);
    }
    return new FileDirectives(lineStarts.moved(), byLine.moved());
  }

  /** `getDiagnosticsWithPrecedingDirectives`: the start of the directive that suppresses a diagnostic at `start`. */
  preceding(this: Pinned<FileDirectives>, text: Bytes, start: u32): u32 {
    let line: usize = partitionPoint(this.lineStarts.room, 0, this.lineStarts.length, given => given <= start) - 1;
    while (line > 0) {
      line--;
      const key = line;
      const i = searchBy(this.byLine.all(), x => {
        return orderOf(x[0], key);
      });
      if (!(i instanceof ThrownUsize)) return this.byLine.room[i][1];
      if (!isCommentOrBlankLine(text, this.lineStarts.room[line])) break;
    }
    return NO_DIRECTIVE;
  }
}

/**
 * The start of the directive in `file`, whose HIR is `hir`, that suppresses a diagnostic at `start`, or
 * `NO_DIRECTIVE` if none does.
 */
export function directivesPreceding(
  self: Pinned<HashMap<FileId, Pinned<FileDirectives> | null, typeof OfFileId>>,
  file: FileId,
  hir: Pinned<FileInInArena>,
  start: u32,
): u32 {
  const directives = self.getOrInsertWith(file, () => FileDirectives.new(hir));
  if (directives !== null) return directives.preceding(cowDeref_U8s(hir.text), start);
  return NO_DIRECTIVE;
}

export function checkAliasErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  // `SkipTypeChecking`: a declaration file is checked like any other file. The default library has no text and
  // isn't checked.
  if (hir.hasErrors || hir.kind === FileKind.Json || cowDeref_U8s(hir.text).length === 0) return;
  aliasesSelfReferences(self, file);
  aliasesImportsHidingGlobalValues(self, file);
  aliasesDecoratorMetadata(self, file);
  aliasesExportStarConflicts(self, file);
  aliasesExpressions(self, file);
}

/** `getSourceFileFromReference`: 1006 */
function aliasesSelfReferences(self: Checker, file: FileId): void {
  const path = self.files.module(file).path.pretty;
  const list = checkerHir(self, file).references;
  const all: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list !== null ? list.all() : [];
  for (const [kind, value, start] of all) {
    if (kind === ReferenceKind.Path) {
      const buffer = pinned(referencedPath(atoms(self).bytes(value), path));
      if (isSame(buffer.bytes(), path)) {
        const end = (start + (atoms(self).bytes(value).length >>> 0)) >>> 0;
        errorAt(self, [file, start, end], 1006, []);
      }
    }
  }
}

/** The position of the module specifier `spec` of the statement at `pos`. */
function aliasesSpecifierPos(self: Checker, file: FileId, pos: u32, spec: SemaAtom): u32 | null {
  const all = checkerHir(self, file).specifierUses;
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    if (!(item.spec === spec && item.pos >= pos && !specifierKindIsCall(item.kind))) continue;
    const key = item.pos;
    if (top === null || orderOf(key, top) < 0) {
      best = item.pos;
      top = key;
    }
  }
  return best;
}

/** `GetTextOfNode` of the same specifier, including its quotes. */
function aliasesSpecifierText(self: Checker, file: FileId, pos: u32, spec: SemaAtom): Buf {
  const text = cowDeref_U8s(checkerHir(self, file).text);
  const specifierPos = aliasesSpecifierPos(self, file, pos, spec);
  let x: [u32, usize] | null;
  if (specifierPos !== null) {
    const f = (at: u32): [u32, usize] | null => {
      const literal = stringLiteral(text, at);
      if (literal === null) return null;
      return [at, literal[1]];
    };
    x = f(specifierPos);
  } else {
    x = null;
  }
  return x !== null ? sourceText(self, file, x[0], x[1] >>> 0) : concat(letters('"'), atoms(self).bytes(spec), letters('"'));
}

/**
 * `GetErrorRangeForNode` of `decl`, a declaration of the alias `sym` in `sym`'s file. Returns `null` if it doesn't
 * declare an alias.
 */
export function spanOfAliasDeclaration(self: Checker, sym: Sym, decl: Decl): [FileId, u32, u32] | null {
  const file = sym.file;
  if (self.files.isAliasSymbolDeclaration(file, decl)) {
    const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, checkerHir(self, file).node(decl, declToNode));
    return [file, start, end];
  }
  return null;
}

/** `GetErrorRangeForNode` of an `export *`. */
function aliasesSpanOfExportStar(self: Checker, star: [FileId, StmtId]): [FileId, u32, u32] {
  const start = checkerHir(self, star[0]).stmts[star[1]].start;
  return [star[0], start, endOfStmt(self, star[0], star[1])];
}

/** `addTypeOnlyDeclarationRelatedInfo`: 1377 at `typeOnly` if `isExport`, otherwise 1376. */
export function aliasesTypeOnlyRelated(
  self: Checker,
  typeOnly: TypeOnlyDeclaration,
  isExport: boolean,
  name: Pinned<Buf>,
): Records<Reported> {
  const declarationSpan =
    typeOnly.kind === TypeOnlyDeclarationKind.ExportStar
      ? aliasesSpanOfExportStar(self, [typeOnly.first, typeOnly.second])
      : spanOfAliasDeclaration(self, typeOnly.first, typeOnly.third);
  if (declarationSpan !== null) {
    return recordsOver<Reported>(recordsOf([Reported.new(declarationSpan, isExport ? 1377 : 1376, sinkHeld(vecOf([name])))]));
  }
  return new Records<Reported>();
}

/**
 * True if `Emit` comes before the check (`Options.emitsFirst`). Under `noEmitOnError` it begins with the check
 * itself (`HandleNoEmitOnError`).
 */
export function emitsFirst(self: Checker): boolean {
  "use inline";
  const options = self.p.files.options;
  return options.emitsFirst && !options.noEmitOnError;
}

/**
 * `emitJSFile`, `sourceFileMayBeEmitted`: true if `file` is TypeScript that's emitted as JavaScript. Whether
 * JavaScript is emitted depends on `outDir`.
 */
export function emitsJsFile(self: Checker, file: FileId): boolean {
  const files = self.files;
  const hir = checkerHir(self, file);
  const module = files.module(file);
  const options = files.options;
  return (
    !options.noEmit &&
    !options.emitDeclarationOnly &&
    (hir.kind === FileKind.Ts || hir.kind === FileKind.Tsx) &&
    !hir.isJs &&
    !module.isFromExternalLibrary
  );
}

/**
 * `markPropertyAliasReferenced`, as `MarkLinkedReferencesRecursively` calls it for every `a.b` in the file:
 * `checkExpressionCached(a)`, before `ConstEnumInliningTransformer` checks any access.
 */
export function markPropertyAliasesReferenced(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `importElisionEnabled`. Under `GetIsolatedModules` it returns before it requests a type.
  if (!emitsJsFile(self, file) || moduleOptions(self, file).isolatedModules) return;
  const index = exprsByKind(self, file);
  const all = index.of(ExprTag.Dot);
  const lefts = pinned(new Vec<u32>());
  for (const item of all) {
    const kind = fileInCheckedKind(hir, item);
    let exprId: ExprId | null = null;
    if (kind.kind === ExprKindTag.Dot) {
      const obj = kind.obj;
      const kind2 = hir.exprs[obj].kind;
      if (
        kind2.kind === ExprKindTag.Ident &&
        !isParenthesized(hir, obj) &&
        !bound.isUnchecked(item) &&
        !bound.isInTypeQuery(item) &&
        !hir.isAmbient(hir.node<ExprId>(item, exprIdToNode))
      ) {
        exprId = obj;
      }
    }
    if (exprId === null) continue;
    lefts.push(exprId);
  }
  sharedSortUnstableByKey<ExprId, u32>(lefts.all(), given => hir.exprs[given].pos, u32Cmp);
  for (const left of lefts.all()) {
    const parameter = unassignedParameterReadBy(self, file, left);
    typeOfExpr(self, file, left);
    // `getTypeOfVariableOrParameterOrProperty` has pushed the parameter's resolution, and
    // `getContextuallyTypedParameterType` resolves the call around the function, where `assignParameterType`
    // sets the parameter's type. Then it reads the signature that the call resolved to, outside the inference.
    // `widenTypeForVariableLikeDeclaration` reports a parameter that gets no type from there, and the result
    // isn't stored.
    if (parameter !== null) {
      const [func, pat] = parameter;
      if (contextualSignature(self, file, func) === null && !isPrivateWithinAmbient(self, file, func))
        reportImplicitAnyOfName(self, file, pat, TYPE_ID_ANY);
    }
  }
}

/**
 * The function and the name of the parameter that the identifier `e` reads, if the parameter's
 * `links.resolvedType` is nil and only `assignParameterType` assigns it
 * (`isParameterOfContextSensitiveSignature`).
 */
function unassignedParameterReadBy(self: Checker, file: FileId, e: ExprId): [FnId, PatId] | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const symbol = bound.symbolOfExpr(e);
  if (symbolIdIsNone(symbol)) return null;
  const all = bound.symbol(symbol).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (!(decl !== null && decl.kind === DeclKind.Param)) return null;
  const pat = decl.value;
  const item = bound.patParent[pat];
  if (item.kind !== PatParentKind.Param) return null;
  const p = item.value;
  const func = bound.paramFn[p];
  if (fnIdIsNone(func)) return null;
  const owner = takesContext(self, file, func);
  if (owner === null) return null;
  const isUntyped = typeNodeIdIsNone(hir.params[p].ty) && exprIdIsNone(hir.params[p].default_) && (hir.params[p].flags & FLAGS_REST) === 0;
  return isUntyped &&
    isContextSensitiveFunctionOrMethod(self, file, func, owner) &&
    !isImmediatelyInvoked(self, file, func) &&
    self.p.patTypes.get(self.task, [file, pat]) === null
    ? [func, pat]
    : null;
}

/**
 * `ConstEnumInliningTransformer`, the last transformer of `emitJSFile`: `GetConstantValue` calls
 * `checkExpressionCached` on every property and element access that's emitted, a node before its children. tsgo's
 * test harness writes `.types` and `.symbols` from a program that has emitted before it's checked
 * (`compileFilesWithHost`, `Options.emitsFirst`). There each access is checked first, outside its enclosing
 * function, so a cycle is entered at a different point. JavaScript files are skipped, because whether one is
 * emitted depends on `outDir`. tsgo emits all the files and then checks them. Here it's done file by file.
 */
export function inlineConstEnums(self: Checker, file: FileId): void {
  self.cachedByEmit.length = 0;
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const options = moduleOptions(self, file);
  const module = files.module(file);
  // `emitJSFile`, `sourceFileMayBeEmitted`, `GetIsolatedModules`
  const holds =
    options.noEmit ||
    options.emitDeclarationOnly ||
    options.isolatedModules ||
    options.verbatimModuleSyntax ||
    !(hir.kind === FileKind.Ts || hir.kind === FileKind.Tsx);
  if (holds || hir.isJs || module.isFromExternalLibrary) return;
  const index = exprsByKind(self, file);
  // `shouldTransformPrivateElementsOrClassStaticBlocks`
  const transformsPrivateElements = scriptTargetCmp(languageVersion(self), ScriptTarget.ES2022) < 0;
  const all: Lasting<ExprTag[]> = [ExprTag.Dot, ExprTag.Index];
  const accesses = pinned(new Vec<u32>());
  for (const part of all) {
    for (const item of index.of(part)) {
      if (!(!bound.isUnchecked(item) && !bound.isInTypeQuery(item))) continue;
      const kind = fileInCheckedKind(hir, item);
      if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name;
        // `visitPropertyAccessExpression` of the class fields transformer, which runs earlier, has turned `a.#b`
        // into a helper call.
        if (!!(
          transformsPrivateElements &&
          atoms(self).isPrivateName(name) &&
          lookupSymbolForPrivateIdentifierDeclaration(self, file, item, name) !== null
        ))
          continue;
      }
      accesses.push(item);
    }
  }
  // If two start at the same position, the outer one was created last.
  sharedSortByKey<ExprId, [u32, u32]>(accesses.all(), given => [startOf(self, file, given), given], u32AndReverseExprIdCmpOrd2);
  for (const e of accesses.all()) {
    const parentOfExpr = bound.parentOfExpr(e);
    const isComputedName =
      parentOfExpr.kind === ParentKind.PropKey ||
      parentOfExpr.kind === ParentKind.PatKey ||
      parentOfExpr.kind === ParentKind.MemberKey ||
      parentOfExpr.kind === ParentKind.MethodKey;
    if (
      isComputedName &&
      !isParenthesized(hir, e) &&
      !isErased(hir, hir.node<ExprId>(e, exprIdToNode)) &&
      cachedTypeOfExpr(self, file, e) === null
    )
      self.cachedByEmit.push(e);
    typeOfExpr(self, file, e);
  }
}

/** `getExportsOfModuleWorker`: 2308 */
function aliasesExportStarConflicts(self: Checker, file: FileId): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const list = checkerBound(self, file).exportStars;
  if ((list !== null ? list.all() : []).length < 2 || !files.module(file).isModule()) return;
  // `visit` also reports here when it comes from another module.
  const own = files.fileSymbol(file);
  const all = files.modulesWithNestedExportCollisions;
  const modules = pinned(new Vec<Sym>());
  for (const item of [own] as const) modules.push(item);
  for (const item of all) {
    if (!(!item.equals(own) && areExportsOfModuleResolvedNoLaterThan(self, item, file))) continue;
    modules.push(item);
  }
  // Diagnostics at the same position are ordered by message.
  const reported = pinned(new Vec<[u32, Pinned<Vec<Pinned<Buf>>>]>());
  const syms = modules.all();
  const exportCollisions: Lasting<ExportCollision[]> = files.exportCollisionsAtMerge.all();
  {
    for (const sym of syms) {
      const links = files.moduleLinks(sym);
      for (const collision of links.exportCollisions) {
        if (collision.duplicate[0] !== file) continue;
        // `extendExportSymbols`
        const [target, source] = collision.symbols;
        if (collision.needsTypes && equalsAliasTarget(resolveSymbol_Sym(self, target), resolveSymbol_Sym(self, source))) continue;
        const [of, first] = collision.first;
        const kind = checkerHir(self, of).stmts[first].kind;
        if (kind.kind === StmtKindTag.ExportStar) {
          const spec = kind.spec;
          const specifier = pinned(aliasesSpecifierText(self, of, checkerHir(self, of).stmts[first].start, spec));
          const arguments_ = pinned(vecOf<Pinned<Buf>>([specifier, atomText(self, collision.name)]));
          reported.push([collision.duplicate[1], arguments_]);
        }
      }
    }
    for (const collision of exportCollisions) {
      if (collision.duplicate[0] !== file) continue;
      const [target, source] = collision.symbols;
      if ((collision.needsTypes as boolean) && equalsAliasTarget(resolveSymbol_Sym(self, target), resolveSymbol_Sym(self, source)))
        continue;
      const [of, first] = collision.first;
      const kind = checkerHir(self, of).stmts[first].kind;
      if (kind.kind === StmtKindTag.ExportStar) {
        const spec = kind.spec;
        const specifier = pinned(aliasesSpecifierText(self, of, checkerHir(self, of).stmts[first].start, spec));
        const arguments_ = pinned(vecOf<Pinned<Buf>>([specifier, atomText(self, collision.name)]));
        reported.push([collision.duplicate[1], arguments_]);
      }
    }
  }
  sharedSort_StmtIdAndVecVecU8(reported.all());
  reported.dedup((x, y) => {
    const list = x[1];
    const list2 = y[1];
    return x[0] === y[0] && isSameList<Pinned<Buf>>(list.all(), list2.all(), (x, y) => isSame(x.bytes(), y.bytes()));
  });
  const bufs = reported.all();
  for (const [star, arguments_] of bufs) {
    const start = hir.stmts[star].start;
    const end = endOfStmt(self, file, star);
    addDiagnostic(self, Reported.new([file, start, end], 2308, sinkHeld(arguments_)));
  }
}

/**
 * True if `getExportsOfModule(module)` has been called by the time `file`'s diagnostics are collected, either by
 * `checkExternalModuleExports` or for an alias in a file that has been checked.
 */
function areExportsOfModuleResolvedNoLaterThan(self: Checker, module: Sym, file: FileId): boolean {
  const files = self.files;
  if (areModuleExportsChecked(self, module, file)) return true;
  const aliases = files.aliasesFromNestedExportCollisions;
  const first = partitionPoint(aliases, 0, aliases.length, it => symCmp(it[0], module) < 0);
  let found: boolean = false;
  for (let i = first; i < aliases.length; i++) {
    const aliase = aliases[i];
    if (!aliase[0].equals(module)) break;
    const other = aliase[1];
    if ((other === file || !files.module(other).isLeaf) && isCheckedNoLaterThan(self, other, file)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `node.Symbol` for the alias declarations in `file`, in symbol order. */
export function symbolsOfAliasDeclarations(checker: Checker, file: FileId): Pinned<HashMap<Decl, Sym, typeof OfBindDecl>> {
  const known = checker.aliasDeclarations;
  if (known !== null && known[0] === file) {
    const symbols = known[1];
    return symbols;
  }
  const made = (): Pinned<HashMap<Decl, Sym, typeof OfBindDecl>> => HashMap.default2<Decl, Sym, typeof OfBindDecl>(OfBindDecl);
  const symbols = checker.task.file === file ? checker.spareAliasDeclarations.next(made) : made();
  symbols.clear();
  const self = checkerBound(checker, file).symbols;
  const end = self.list.length;
  for (let i = 0; i < end; i++) {
    const symbol = self.at(i);
    if ((symbol.flags & SYM_FLAGS_ALIAS) !== 0) {
      const sym = checker.files.sym(file, i >>> 0);
      for (const decl of symbol.decls) symbols.insert(decl, sym);
    }
  }
  checker.aliasDeclarations = [file, symbols];
  return symbols;
}

/** `getVerbatimModuleSyntaxErrorMessage` */
export function verbatimModuleSyntaxErrorMessage(self: Checker, file: FileId): u32 {
  "use inline";
  const path = self.files.module(file).path.pretty;
  if (endsWithText(path, ".cts") || endsWithText(path, ".cjs")) return 1286;
  return 1295;
}

/**
 * `c.error(..)`, then `addTypeOnlyDeclarationRelatedInfo`. The flag next to `typeOnly` is true if it counts as an
 * export.
 */
export function aliasesErrorAboutTypeOnly(
  self: Checker,
  at: [FileId, u32, u32],
  code: u32,
  args: Lasting<Arg[]>,
  typeOnly: [TypeOnlyDeclaration, boolean] | null,
  name: SemaAtom,
): void {
  const related =
    typeOnly !== null
      ? pinned(aliasesTypeOnlyRelated(self, typeOnly[0], typeOnly[1], atomText(self, name)))
      : pinned(new Records<Reported>());
  const all = related.all();
  const list = errorAt(self, at, code, args).relatedInformation;
  for (const item of all) {
    if (item.file === NOWHERE[0]) continue;
    list.push(item);
  }
}

/** `checkAliasSymbol` for the declaration `decl`. `isAmbient` is `node.Flags&NodeFlagsAmbient`. */
export function checkAliasSymbol(
  self: Checker,
  file: FileId,
  aliases: Pinned<HashMap<Decl, Sym, typeof OfBindDecl>>,
  decl: Decl,
  isAmbient: boolean,
): void {
  const sym = aliases.get(decl);
  if (sym === null) return;
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const options = moduleOptions(self, file);
  // `getTargetOfImportEqualsDeclaration`
  if (decl.kind === DeclKind.ImportEquals) {
    const x = decl.value;
    const list = hir.importEquals;
    const importEqualsTarget = (list !== null ? list.all() : [])[x].target;
    if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) {
      const names = importEqualsTarget.value;
      aliasesImportAliasOfTypeOnly(self, file, x, names);
    }
  }
  checkTargetOfAliasDeclaration(self, file, sym, decl);
  // `getMergedSymbol(core.OrElse(symbol.ExportSymbol, symbol))`
  const exported = files.symbol(sym).exportSymbol;
  const symbol = exported === SYMBOL_ID_NONE ? sym : files.sym(sym.file, exported);
  // The common case for imports: the name has no other meaning here, and the remaining checks
  // only apply to JavaScript and `isolatedModules`.
  const meanings = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  if (!hir.isJs && !options.isolatedModules && (files.flags(symbol) & meanings) === 0) return;
  const target = resolveAlias(self, sym);
  const targetFlags = flagsOfAliasTarget(self, sym);
  if (targetFlags === null) return;
  // The error points at the name, which is reachable without `parent`.
  const node = decl.kind === DeclKind.Require ? hir.node<PatId>(decl.value, patIdToNode) : hir.node<Decl>(decl, declToNode);
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, node);
  const isType = (targetFlags & SYM_FLAGS_VALUE) === 0;
  const isTypeOnly = files.isTypeOnlyImportOrExportDeclaration(file, decl);
  const isExportSpecifier = decl.kind === DeclKind.ExportSpec;
  let bindingElement: PatPropId | null;
  if (decl.kind === DeclKind.Require) {
    const pat = decl.value;
    const item = bound.patParent[pat];
    if (item.kind === PatParentKind.Prop) bindingElement = item.second;
    else bindingElement = null;
  } else {
    bindingElement = null;
  }
  // A type-only import or export already has a grammar error in a JavaScript file.
  if (hir.isJs && isType && !isTypeOnly) {
    // `node.PropertyNameOrName()`
    let nameStart: u32;
    switch (decl.kind) {
      case DeclKind.ImportDefault: {
        const x = decl.value;
        nameStart = hir.imports[x].defaultPos;
        break;
      }
      case DeclKind.ImportSpec: {
        const s = decl.value;
        nameStart = hir.importSpecs[s].importedPos;
        break;
      }
      case DeclKind.ExportSpec: {
        const s = decl.value;
        nameStart = hir.exportSpecs[s].localPos;
        break;
      }
      case DeclKind.ImportEquals: {
        const x = decl.value;
        const list = hir.importEquals;
        nameStart = (list !== null ? list.all() : [])[x].namePos;
        break;
      }
      default:
        nameStart = bindingElement !== null ? hir.patProps[bindingElement].keyPos : start;
    }
    const at = spanOfToken(self, file, nameStart);
    if (isExportSpecifier) {
      // The `@typedef` in this file that already exports it.
      const target2 = aliasTargetSymbol(target);
      let exported: [u32, SemaAtom] | null;
      if (target2 !== null) {
        const declarations = files.declsOf(target2);
        const all = listDeref<[FileId, Decl]>(declarations);
        let found: [u32, u32] | null = null;
        for (const [of, declared] of all) {
          const atom: [u32, SemaAtom] | null =
            declared.kind === DeclKind.Alias && of === file && fileInIsInJsdoc(hir, hir.aliases[declared.value].namePos)
              ? [hir.aliases[declared.value].namePos, files.symbol(target2).name]
              : null;
          if (atom !== null) {
            found = atom;
            break;
          }
        }
        exported = found;
      } else {
        exported = null;
      }
      let related: Pinned<Reported> | null;
      if (exported !== null) {
        const [pos, name] = exported;
        related = newDiagnostic(self, spanOfToken(self, file, pos), 18044, [{ kind: ArgKind.Atom, value: name }]);
      } else {
        related = null;
      }
      const list = errorAt(self, at, 18043, []).relatedInformation;
      if (related !== null) list.push(related);
      return;
    }
    // A name that isn't an Identifier uses the symbol's name.
    const all = cowDeref_U8s(hir.text);
    const firstByte = nameStart < all.length ? all[nameStart] : null;
    const name = files.symbol(sym).name;
    const identifier = !(firstByte !== null && isIdentifierPart(firstByte))
      ? name
      : decl.kind === DeclKind.ImportSpec
        ? hir.importSpecs[decl.value].imported
        : bindingElement !== null
          ? (propKeyName(hir.patProps[bindingElement].key) ?? name)
          : name;
    // `TryGetModuleSpecifierFromDeclaration`
    let specifier: SemaAtom;
    switch (decl.kind) {
      case DeclKind.ImportDefault: {
        const x = decl.value;
        specifier = hir.imports[x].spec;
        break;
      }
      case DeclKind.ImportNamespace: {
        const x = decl.value;
        specifier = hir.imports[x].spec;
        break;
      }
      case DeclKind.ImportSpec: {
        const s = decl.value;
        specifier = hir.imports[hir.importSpecs[s].import_].spec;
        break;
      }
      case DeclKind.ImportEquals: {
        const x = decl.value;
        const list = hir.importEquals;
        specifier = importEqualsTargetSpec((list !== null ? list.all() : [])[x].target);
        break;
      }
      case DeclKind.Require: {
        const pat = decl.value;
        const requiredBy = bound.requiredBy(hir, pat);
        specifier = requiredBy !== null ? requiredBy[0] : ATOM_NONE;
        break;
      }
      default:
        specifier = ATOM_NONE;
    }
    const specifier2 = specifier === 240 ? letters("...") : atoms(self).bytes(specifier);
    const importText = pinned(concat(letters('import("'), specifier2, letters('")')));
    if (decl.kind === DeclKind.ImportSpec) {
      importText.push(ch("."));
      importText.add(atoms(self).bytes(identifier));
    }
    const args: Arg = { kind: ArgKind.Atom, value: identifier };
    const args2: Arg = { kind: ArgKind.Bytes, value: importText.bytes() };
    errorAt(self, at, 18042, [args, args2]);
    return;
  }
  // `declareSymbolEx`: a declaration rejected as a conflict gets its own symbol, which has no
  // other meaning.
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  const own =
    declarationOfAliasSymbol !== null && declarationOfAliasSymbol[0] === file && equalsDecl(declarationOfAliasSymbol[1], decl)
      ? files.flags(symbol)
      : SYM_FLAGS_ALIAS;
  const isValueHere = (own & (SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE)) !== 0;
  let excluded: SymFlags = 0;
  const all: Lasting<[boolean, u32][]> = [
    [isValueHere, SYM_FLAGS_VALUE],
    [(own & SYM_FLAGS_TYPE) !== 0, SYM_FLAGS_TYPE],
    [(own & SYM_FLAGS_NAMESPACE) !== 0, SYM_FLAGS_NAMESPACE],
  ];
  for (const [isIntended, meaning] of all) if (isIntended) excluded = (excluded | meaning) >>> 0;
  if ((targetFlags & excluded) !== 0) {
    const code = isExportSpecifier ? 2484 : 2440;
    errorAt(self, [file, start, end], code, [{ kind: ArgKind.Sym, value: symbol }]);
  } else if (!isExportSpecifier && options.isolatedModulesReported && !isTypeOnly && isValueHere) {
    // `compilerOptions.isolatedModules` itself, not `GetIsolatedModules`. `verbatimModuleSyntax` has its own
    // error for the import.
    errorAt(self, [file, start, end], 2865, [{ kind: ArgKind.Sym, value: symbol }]);
  }
  if (!options.isolatedModules || isTypeOnly || isAmbient) return;
  const isVerbatim = options.verbatimModuleSyntax;
  // `getTypeOnlyAliasDeclaration(symbol)`: a local name's export symbol isn't an alias.
  const typeOnlyDeclaration = (files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0 ? files.aliasLinks(symbol).typeOnlyDeclaration : undefined;
  const typeOnlyAlias = typeOnlyDeclaration !== undefined ? typeOnlyDeclaration : null;
  const related: [TypeOnlyDeclaration, boolean] | null =
    typeOnlyAlias !== null && !isType ? [typeOnlyAlias, typeOnlyDeclarationIsExport(typeOnlyAlias)] : null;
  // `node.PropertyNameOrName().Text()`
  const name: SemaAtom =
    decl.kind === DeclKind.ImportSpec
      ? hir.importSpecs[decl.value].imported
      : decl.kind === DeclKind.ExportSpec
        ? hir.exportSpecs[decl.value].local
        : files.symbol(sym).name;
  const flagName = isolatedModulesLikeFlagName(files);
  if (isType || typeOnlyAlias !== null) {
    if (decl.kind === DeclKind.ImportDefault || decl.kind === DeclKind.ImportSpec || decl.kind === DeclKind.ImportEquals) {
      if (isVerbatim) {
        let code: u32;
        done4: {
          if (decl.kind === DeclKind.ImportEquals) {
            const x = decl.value;
            const list = hir.importEquals;
            const importEqualsTarget = (list !== null ? list.all() : [])[x].target;
            if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) {
              code = 1288;
              break done4;
            }
          }
          if (isType) code = 1484;
          else code = 1485;
        }
        aliasesErrorAboutTypeOnly(self, [file, start, end], code, [{ kind: ArgKind.Atom, value: name }], related, name);
      }
      let holds = isType;
      if (holds) {
        done4: {
          if (decl.kind === DeclKind.ImportEquals) {
            const x = decl.value;
            const list = hir.importEquals;
            if (((list !== null ? list.all() : [])[x].flags & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT) {
              holds = true;
              break done4;
            }
          }
          holds = false;
        }
      }
      if (holds) errorAt(self, [file, start, end], 1269, [{ kind: ArgKind.Bytes, value: flagName }]);
    } else if (
      decl.kind === DeclKind.ExportSpec &&
      (isVerbatim || typeOnlyAlias === null || typeOnlyDeclarationFile(typeOnlyAlias) !== file)
    ) {
      // A declaration marked `type` in this file is known to be elided without inspecting
      // any other file.
      if (isType) {
        errorAt(self, [file, start, end], 1205, [{ kind: ArgKind.Bytes, value: flagName }]);
      } else {
        const args: Arg = { kind: ArgKind.Atom, value: name };
        const args2: Arg = { kind: ArgKind.Bytes, value: flagName };
        aliasesErrorAboutTypeOnly(self, [file, start, end], 1448, [args, args2], related, name);
      }
    }
  }
  const isImportEquals = decl.kind === DeclKind.ImportEquals;
  const isVariableDeclaration = decl.kind === DeclKind.Require && (bound.patParent[decl.value] as PatParent).kind === PatParentKind.Var;
  if (!isImportEquals && modulesEmitsCommonjs(self, file)) {
    if (isVerbatim && !hir.isJs) {
      const code = verbatimModuleSyntaxErrorMessage(self, file);
      errorAt(self, [file, start, end], code, []);
    } else if (options.module === ModuleKind.Preserve && !isVariableDeclaration) {
      errorAt(self, [file, start, end], 1293, []);
    }
  }
  if (isVerbatim && target.kind === AliasTargetKind.Symbol) {
    const target2 = target.value;
    if (aliasesIsAmbientConstEnum(self, target2)) errorAt(self, [file, start, end], 2748, [{ kind: ArgKind.Bytes, value: flagName }]);
  }
}

/** `checkAndReportErrorForResolvingImportAliasToTypeOnlySymbol`: 1379 1380 */
export function aliasesImportAliasOfTypeOnly(self: Checker, file: FileId, importEqualsId: ImportEqualsId, names: Span<NameId>): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const reference = hir.node(names, ownToNode);
  const range = names.range();
  const all = hir.names;
  const [from, to] = range;
  const names2 = pinned(new Vec<u32>());
  names2.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) names2.push(all[i].text);
  const end = names2.length + 1;
  for (let end2 = end - 1; end2 >= 1; end2--) {
    // `getTypeOnlyDeclarationOfEntityName`
    const list = bound.importEqualsScope;
    const scope = (list !== null ? list.all() : [])[importEqualsId];
    const symbol = files.resolveEntity(file, scope, subarray(names2.room, 0, end2), ALL_MEANINGS);
    if (symbol === null) continue;
    if ((files.flags(symbol) & SYM_FLAGS_ALIAS) === 0) continue;
    const typeOnly = files.aliasLinks(symbol).typeOnlyDeclaration;
    if (typeOnly === null) continue;
    const isExport =
      (typeOnly.kind === TypeOnlyDeclarationKind.Alias && typeOnly.third.kind === DeclKind.ExportSpec) ||
      typeOnly.kind === TypeOnlyDeclarationKind.ExportStar;
    // `NodeKindIs(typeOnlyDeclaration, KindExportSpecifier, KindExportDeclaration)`
    const [start, end3]: [u32, u32] = getErrorRangeForNode(self, file, reference);
    let name: SemaAtom;
    if (typeOnly.kind === TypeOnlyDeclarationKind.ExportStar) {
      // An `export type *` has no name.
      name = atoms(self).intern(letters("*"));
    } else {
      const alias = typeOnly.first;
      name = files.symbol(alias).name;
    }
    const code = isExport ? 1379 : 1380;
    aliasesErrorAboutTypeOnly(self, [file, start, end3], code, [], [typeOnly, isExport], name);
    return;
  }
}

/**
 * The test `checkAliasSymbol` and `checkConstEnumAccess` make before 2748: true if `sym` is a `const enum` whose
 * `ValueDeclaration` is ambient, unless it's in the output of a referenced project that preserves its `const`
 * enums.
 */
export function aliasesIsAmbientConstEnum(self: Checker, sym: Sym): boolean {
  const files = self.files;
  if ((files.flags(sym) & SYM_FLAGS_CONST_ENUM) === 0) return false;
  const valueDeclaration = files.valueDeclaration(sym);
  if (valueDeclaration === null) return false;
  const [file, declaration] = valueDeclaration;
  const hir = checkerHir(self, file);
  if (hir.kind !== FileKind.Declaration && !hir.isAmbient(hir.node(declaration, declToNode))) return false;
  // `ShouldPreserveConstEnums`
  const redirect = files.options.projectReferenceFromOutputDts(files.module(file).path.pretty);
  return redirect === null || (!redirect.preserveConstEnums && !redirect.isolatedModules);
}

/** Runs `aliasesImportHidingGlobalValue` for the identifiers of `file` that are expressions. */
function aliasesImportsHidingGlobalValues(self: Checker, file: FileId): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!moduleOptions(self, file).isolatedModulesReported) return;
  const all = bound.aliasIdents;
  for (const [e, scope] of all) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Ident) continue;
    const name = kind.value;
    // `checkExportAssignment`: a name that isn't a value isn't checked as an expression.
    const parentOfExpr = bound.parentOfExpr(e);
    let isChecked: boolean;
    if (parentOfExpr.kind === ParentKind.None) {
      isChecked = false;
    } else {
      if (parentOfExpr.kind === ParentKind.Stmt && stmtIdIsSome(parentOfExpr.value)) {
        const s = parentOfExpr.value;
        isChecked =
          isParenthesized(hir, e) ||
          holdsFor(hir.stmts[s].kind, kind => !(kind.kind === StmtKindTag.ExportAssign || kind.kind === StmtKindTag.ExportDefault));
      } else {
        isChecked = true;
      }
    }
    if (!isChecked || fileInIsInWith(hir, hir.exprs[e].pos)) continue;
    const result = files.resolveName(file, scope, name, SYM_FLAGS_VALUE);
    if (result !== null) aliasesImportHidingGlobalValue(self, file, result, SYM_FLAGS_VALUE);
  }
}

/**
 * The end of `onSuccessfullyResolvedSymbol` for `result`, which a name in `file` resolved to with `meaning`. If
 * `result` is the global value, reports 2866 at the import of that name, which doesn't resolve to a value.
 */
export function aliasesImportHidingGlobalValue(self: Checker, file: FileId, result: Sym, meaning: SymFlags): void {
  const files = self.files;
  const bound = checkerBound(self, file);
  const name = files.symbol(result).name;
  // `compilerOptions.isolatedModules` itself, not `GetIsolatedModules`. `isInExternalModule`, `isGlobal`
  const holds =
    !moduleOptions(self, file).isolatedModulesReported ||
    !files.module(file).isModule() ||
    (meaning & SYM_FLAGS_VALUE) !== SYM_FLAGS_VALUE ||
    files.global(name, meaning)?.equals(result) !== true;
  if (holds) return;
  // `getSymbol(lastLocation.Locals(), name, ^SymbolFlagsValue)`
  const id = bound.lookup(bound.scopes[0].locals, name);
  if (id === null) return;
  const all = bound.symbol(id).decls;
  const decl =
    all.find(
      item =>
        item.kind === DeclKind.ImportDefault ||
        item.kind === DeclKind.ImportNamespace ||
        item.kind === DeclKind.ImportSpec ||
        item.kind === DeclKind.ImportEquals,
    ) ?? null;
  // `IsTypeOnlyImportDeclaration`
  if (decl !== null && !files.isTypeOnlyImportOrExportDeclaration(file, decl)) {
    const at = spanOfAliasDeclaration(self, new Sym(file, id), decl);
    if (at !== null) errorAt(self, at, 2866, [{ kind: ArgKind.Atom, value: name }]);
  }
}

/**
 * `markDecoratorAliasReferenced`, `markEntityNameOrEntityExpressionAsReference`: 1272 at each type of a decorated
 * signature that `emitDecoratorMetadata` emits by name, if the name is an import that doesn't resolve to a value
 * and isn't marked `type`.
 */
function aliasesDecoratorMetadata(checker: Checker, file: FileId): void {
  const files = checker.files;
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const options = moduleOptions(checker, file);
  // `canCollectSymbolAliasAccessibilityData`, `GetIsolatedModules`, `GetEmitModuleKind`
  const holds =
    !options.emitDecoratorMetadata ||
    options.verbatimModuleSyntax ||
    !options.isolatedModules ||
    moduleKindCmp(options.module, ModuleKind.Es2015) < 0 ||
    (hir.decorators !== null ? hir.decorators.all() : []).length === 0;
  if (holds) return;
  const types = pinned(new Vec<[u32, u32]>());
  let last: DecoratorOwner | null = null;
  const list = hir.decorators;
  const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  for (const [owner, e] of all) {
    // A node's decorators are consecutive.
    if (last !== null && equalsDecoratorOwner(last, owner)) continue;
    last = owner;
    // `NodeCanBeDecorated`
    if (bound.isUnchecked(e) || (bound.rejectedDecorators !== null ? bound.rejectedDecorators.all() : []).includes(e)) continue;
    // `markLinkedReferences`: among ambient nodes, only a property contributes.
    let location: u32;
    let isProperty: boolean;
    switch (owner.kind) {
      case DecoratorOwnerKind.Class: {
        const c = owner.value;
        location = hir.node<ClassId>(c, classIdToNode);
        isProperty = false;
        break;
      }
      case DecoratorOwnerKind.Member: {
        const m = owner.value;
        location = hir.node<MemberId>(m, memberIdToNode);
        isProperty = hir.members[m].kind === MemberKind.Property;
        break;
      }
      case DecoratorOwnerKind.Param: {
        const p = owner.value;
        location = hir.node<ParamId>(p, paramIdToNode);
        isProperty = false;
        break;
      }
    }
    if (!isProperty && hir.isAmbient(location)) continue;
    // The function whose parameters are serialized, and the type that's serialized.
    let function_: u32;
    let ty: [u32, u32];
    switch (owner.kind) {
      case DecoratorOwnerKind.Class: {
        const c = owner.value;
        if (bound.classOwner[c].kind !== ClassOwnerKind.Stmt) continue;
        // `GetFirstConstructorWithBody`
        const self = hir.classes[c].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        let constructor_2: u32 | null = null;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          if (
            hir.members[m].kind === MemberKind.Constructor &&
            fnIdIsSome(hir.members[m].func) &&
            hir.fns[hir.members[m].func].body.kind !== FnBodyKind.None
          ) {
            constructor_2 = m;
            break;
          }
        }
        const constructor_ = constructor_2 !== null ? hir.members[constructor_2].func : FN_ID_NONE;
        function_ = constructor_;
        ty = [file, TYPE_NODE_ID_NONE];
        break;
      }
      case DecoratorOwnerKind.Member: {
        const m = owner.value;
        const kind = hir.members[m].kind;
        switch (kind) {
          case MemberKind.Property:
            function_ = FN_ID_NONE;
            ty = [file, hir.members[m].ty];
            break;
          case MemberKind.Method:
            function_ = hir.members[m].func;
            ty = [file, hir.fns[hir.members[m].func].ret];
            break;
          case MemberKind.Getter:
          case MemberKind.Setter: {
            const otherKind = (kind as MemberKind) === MemberKind.Setter ? MemberKind.Getter : MemberKind.Setter;
            // `GetDeclarationOfKind(getSymbolOfDeclaration(node), otherKind)`
            const declarations = declarationsOfMember(checker, file, { kind: DeclKind.Member, value: m });
            const decls = listDeref<[FileId, Decl]>(declarations);
            let otherAccessor: [u32, u32] | null = null;
            for (const [of, d] of decls) {
              const fileId: [FileId, MemberId] | null =
                d.kind === DeclKind.Member && files.hir(of).members[d.value].kind === otherKind ? [of, d.value] : null;
              if (fileId !== null) {
                otherAccessor = fileId;
                break;
              }
            }
            const filesHir = files.hir(file);
            const f = filesHir.members[m].func;
            const annotation = fnIdIsNone(f)
              ? TYPE_NODE_ID_NONE
              : filesHir.members[m].kind === MemberKind.Getter
                ? filesHir.fns[f].ret
                : filesHir.fns[f].effectiveSetAccessorTypeAnnotationNode(filesHir);
            let annotation2: [FileId, TypeNodeId];
            if (otherAccessor !== null && typeNodeIdIsNone(annotation)) {
              const [of, m] = otherAccessor;
              // `getAnnotatedAccessorTypeNode`
              const filesHir = files.hir(of);
              const f2 = filesHir.members[m].func;
              const annotation3 = fnIdIsNone(f2)
                ? TYPE_NODE_ID_NONE
                : filesHir.members[m].kind === MemberKind.Getter
                  ? filesHir.fns[f2].ret
                  : filesHir.fns[f2].effectiveSetAccessorTypeAnnotationNode(filesHir);
              annotation2 = [of, annotation3];
            } else {
              annotation2 = [file, annotation];
            }
            function_ = FN_ID_NONE;
            ty = annotation2;
            break;
          }
          default:
            continue;
        }
        break;
      }
      case DecoratorOwnerKind.Param: {
        const p = owner.value;
        const f = bound.paramFn[p];
        const ret = f < hir.fns.length ? hir.fns[f].ret : TYPE_NODE_ID_NONE;
        function_ = f;
        ty = [file, ret];
        break;
      }
    }
    if (fnIdIsSome(function_)) {
      const this_ = paramIdSome(hir.fns[function_].thisParam);
      const all: Lasting<u32[]> = this_ !== null ? [this_] : [];
      const self = hir.fns[function_].params;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      for (const p of all) types.push([file, getParameterTypeNodeForDecoratorCheck(checker, file, p)]);
      for (let i = from; i < end; i++) {
        const p = paramIdFrom(i);
        types.push([file, getParameterTypeNodeForDecoratorCheck(checker, file, p)]);
      }
    }
    types.push(ty);
  }
  const typesAll = types.all();
  for (const [file, ty] of typesAll) {
    const hir2 = checkerHir(checker, file);
    const bound2 = checkerBound(checker, file);
    const reference = aliasesEntityNameForDecoratorMetadata(checker, file, ty);
    if (reference === null) continue;
    const kind = hir2.types[reference].kind;
    if (kind.kind !== TypeNodeKindTag.Ref) continue;
    const name = kind.name;
    if (name.isEmpty()) continue;
    const meaning = (SYM_FLAGS_ALIAS | (name.len === 1 ? SYM_FLAGS_TYPE : SYM_FLAGS_NAMESPACE)) >>> 0;
    const scope = bound2.typeScope[reference];
    const root = files.resolveName(file, scope, hir2.names[name.at(0)].text, meaning);
    if (root === null) continue;
    if ((files.flags(root) & SYM_FLAGS_ALIAS) === 0) continue;
    if (symbolIsValue(checker, root) || files.symbol(root).decls.some(x => files.isTypeOnlyImportOrExportDeclaration(root.file, x)))
      continue;
    // The symbol's first alias declaration.
    const decls = checker.files.symbol(root).decls;
    let at: [u32, u32, u32] | null = null;
    for (const decl of decls) {
      const span = spanOfAliasDeclaration(checker, root, decl);
      if (span !== null) {
        at = span;
        break;
      }
    }
    const related: Pinned<Reported> | null =
      at !== null ? newDiagnostic(checker, at, 1376, [{ kind: ArgKind.Atom, value: hir2.names[name.at(0)].text }]) : null;
    const list = error(checker, file, name, 1272, [], ownToNode).relatedInformation;
    if (related !== null) list.push(related);
  }
}

/** `getParameterTypeNodeForDecoratorCheck` */
function getParameterTypeNodeForDecoratorCheck(self: Checker, file: FileId, p: ParamId): TypeNodeId {
  const hir = checkerHir(self, file);
  const ty = hir.params[p].ty;
  if (typeNodeIdIsNone(ty) || (hir.params[p].flags & FLAGS_REST) === 0) return ty;
  // `GetRestParameterElementType`: a `ParenthesizedType` has no element type.
  const floor = hir.params[p].pos;
  const spans = checkerSpans(self, file);
  const pos = spans.typePos(ty);
  let at: usize = pos;
  const next = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(spans.text, at);
      if (end === 0 || end <= floor) return null;
      at = end - 1;
      const c = spans.text[at];
      if (c === ch("(")) return at;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  const kind = hir.types[ty].kind;
  let found: usize | null = null;
  for (let item = next(); item !== null; item = next()) {
    found = item;
    break;
  }
  if (found !== null) return TYPE_NODE_ID_NONE;
  if (kind.kind === TypeNodeKindTag.Array) return kind.value;
  if (kind.kind === TypeNodeKindTag.Ref) {
    const args = kind.args;
    if (!args.isEmpty()) return fileInIdAt(hir, args, 0);
  }
  return TYPE_NODE_ID_NONE;
}

/** `getEntityNameForDecoratorMetadata`: the type reference whose name represents `ty` in the metadata. */
function aliasesEntityNameForDecoratorMetadata(self: Checker, file: FileId, ty: TypeNodeId): TypeNodeId | null {
  if (typeNodeIdIsNone(ty)) return null;
  const hir = checkerHir(self, file);
  const kind = hir.types[ty].kind;
  let parts: Pinned<Vec<TypeNodeId>>;
  matched: {
    let types: IdList<TypeNodeId>;
    switch (kind.kind) {
      case TypeNodeKindTag.Ref:
        return ty;
      case TypeNodeKindTag.Union:
        types = kind.value;
        break;
      case TypeNodeKindTag.Intersection:
        types = kind.value;
        break;
      case TypeNodeKindTag.Cond:
        parts = vecOf([kind.yes, kind.no]);
        break matched;
      default:
        return null;
    }
    const range = types.range();
    const all = hir.ids;
    const [from, to] = range;
    const vec = pinned(new Vec<u32>());
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(typeNodeIdFrom(all[i]));
    parts = vec;
  }
  // `getEntityNameForDecoratorMetadataFromTypeList`
  let common: TypeNodeId | null = null;
  for (const part of parts.all()) {
    const floor = hir.types[ty].pos;
    const spans = checkerSpans(self, file);
    const pos = spans.typePos(part);
    let at: usize = pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(spans.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = spans.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    const kind = hir.types[part].kind;
    let found: usize | null = null;
    for (let item = next(); item !== null; item = next()) {
      found = item;
      break;
    }
    if (found === null) {
      if (kind.kind === TypeNodeKindTag.Keyword && kind.value === Keyword.Never) continue;
      if (
        kind.kind === TypeNodeKindTag.Keyword &&
        (kind.value === Keyword.Null || kind.value === Keyword.Undefined) &&
        !self.files.options.strictNullChecks
      )
        continue;
    }
    const individual = aliasesEntityNameForDecoratorMetadata(self, file, part);
    if (individual === null) return null;
    const first = common;
    if (first === null) {
      common = individual;
      // A `ParenthesizedType` isn't a keyword.
      continue;
    }
    // Unless both are the same identifier, `Object` is emitted.
    const kind2 = hir.types[first].kind;
    const kind3 = hir.types[individual].kind;
    if (!(kind2.kind === TypeNodeKindTag.Ref && kind3.kind === TypeNodeKindTag.Ref)) return null;
    const a = kind2.name;
    const b = kind3.name;
    if (a.len !== 1 || b.len !== 1 || hir.names[a.at(0)].text !== hir.names[b.at(0)].text) return null;
  }
  return common;
}

/**
 * `resolveExternalModule` with an `errorNode`, for the specifier `specifierUse` in `file`. Returns true if the
 * module is found.
 */
export function resolveExternalModule(self: Checker, file: FileId, specifierUse: SpecifierUse, site: SpecifierSite): boolean {
  "use inline";
  return resolveExternalModuleAt(self, file, specifierUse, site, spanOfToken(self, file, specifierUse.pos), null);
}

/**
 * `resolveExternalModule` with the `errorNode` at `at`. `moduleNotFoundError` is `moduleNotFoundError`. `null`
 * selects the code that the callers pass for a specifier like `specifierUse`.
 */
export function resolveExternalModuleAt(
  self: Checker,
  file: FileId,
  specifierUse: SpecifierUse,
  site: SpecifierSite,
  at: [FileId, u32, u32],
  moduleNotFoundError: u32 | null,
): boolean {
  const files = self.files;
  const options = moduleOptions(self, file);
  const importing = files.module(file);
  const { spec, pos: start, kind } = specifierUse;
  const isSideEffect = kind === SpecifierKind.SideEffect;
  // `checkImportDeclaration` doesn't resolve the module.
  if (isSideEffect && !options.noUncheckedSideEffectImports) return true;
  const mode = modeForUsageLocation(files.compilerOptionsForFile(file), importing.defaultMode, specifierUse);
  const text = atoms(self).bytes(spec);
  const withoutPrefix = stripPrefix(text, "@types/");
  if (withoutPrefix !== null) {
    errorAt(self, at, 6137, [
      { kind: ArgKind.Bytes, value: withoutPrefix },
      { kind: ArgKind.Atom, value: spec },
    ]);
  }
  // A module that isn't a file comes from `tryFindAmbientModule`, or there's no file and it's one of
  // `patternAmbientModules`.
  const module = files.moduleOfSpecifierAs(file, spec, mode);
  if (module !== null && !modulesIsAFile(self, module)) return true;
  const target = importing.imports.get_2([spec, mode]);
  // `ResolvedFileName`, looked up in a table that only has it for some specifiers.
  // `GetResolutionDiagnostic`, `needJsx`
  const list = importing.jsxImports;
  const all: Lasting<[u32, ResolutionMode, u32][]> = list !== null ? list.all() : [];
  const result: [u32, ResolutionMode, u32] | null = all.find(item => item[0] === spec && item[1] === mode) ?? null;
  const needsJsx = result !== null ? result[2] : null;
  if (target !== null) {
    const filesTarget = files.module(target);
    // "we need to report it even if a sourceFile is found"
    if (needsJsx !== null) {
      const path = atoms(self).bytes(needsJsx);
      errorAt(self, at, 6142, [
        { kind: ArgKind.Atom, value: spec },
        { kind: ArgKind.Path, value: path },
      ]);
    }
    const list = importing.redirectedImports;
    const resolutionModes: Lasting<[u32, ResolutionMode, u32][]> = list !== null ? list.all() : [];
    const resolutionMode: [u32, ResolutionMode, u32] | null = resolutionModes.find(item => item[0] === spec && item[1] === mode) ?? null;
    const resolvedFileName = resolutionMode !== null ? atoms(self).bytes(resolutionMode[2]) : filesTarget.path.pretty;
    // `ResolvedUsingTsExtension`
    const tsExtensionImports = importing.tsExtensionImports;
    const usingTsExtension: boolean = (tsExtensionImports !== null ? tsExtensionImports.all() : []).some(
      other => other[0] === spec && other[1] === mode,
    );
    const isDeclarationName = (usingTsExtension || options.rewriteRelativeImportExtensions) && isDeclarationFileName(text);
    if (usingTsExtension && isDeclarationName) {
      if (site.isEmittable) {
        const isEsm = (options.module >= ModuleKind.Es2015 && options.module <= ModuleKind.EsNext) || mode === ResolutionMode.Import;
        const prefersTs = options.allowImportingTsExtensions;
        const suggested = pinned(suggestedImportSource(text, isEsm, prefersTs));
        errorAt(self, at, 2846, [{ kind: ArgKind.Bytes, value: suggested.bytes() }]);
      }
    } else if (usingTsExtension && !options.allowImportingTsExtensions && !isDeclarationFileName(importing.path.pretty)) {
      // `AllowImportingTsExtensionsFrom`
      if (site.isEmittable) {
        // An extension that a pattern of `imports` or `paths` matched may be anywhere in the specifier.
        const extractTsExtension = tryExtractTsExtension(text);
        let extension: Bytes | null;
        if (extractTsExtension !== null) {
          extension = extractTsExtension;
        } else {
          const bytess: Lasting<Bytes[]> = [
            letters(".ts"),
            letters(".tsx"),
            letters(".d.ts"),
            letters(".cts"),
            letters(".d.cts"),
            letters(".mts"),
            letters(".d.mts"),
          ];
          let bytes: Bytes | null = null;
          for (const item of [
            letters(".ts"),
            letters(".tsx"),
            letters(".d.ts"),
            letters(".cts"),
            letters(".d.cts"),
            letters(".mts"),
            letters(".d.mts"),
          ] as const) {
            if (contains(text, item)) {
              bytes = item;
              break;
            }
          }
          extension = bytes;
        }
        errorAt(self, at, 5097, [{ kind: ArgKind.Bytes, value: extension ?? NOTHING }]);
      }
    } else if (
      options.rewriteRelativeImportExtensions &&
      !site.isAmbient &&
      !isDeclarationName &&
      kind !== SpecifierKind.ImportType &&
      !site.isTypeOnly
    ) {
      // `ShouldRewriteModuleSpecifier`
      const shouldRewrite = pathIsRelative(text) && hasTsImplementationExtension(text);
      if (!usingTsExtension && shouldRewrite) {
        const path = pinned(relativeFromFile(importing.path.pretty, resolvedFileName, files.isCaseSensitive));
        errorAt(self, at, 2876, [{ kind: ArgKind.Bytes, value: path.bytes() }]);
      } else if (usingTsExtension && !shouldRewrite && sourceFileMayBeEmitted(options, filesTarget, files.isCaseSensitive)) {
        // `GetAnyExtensionFromPath`
        const lastIndex = immutableLastIndexOfChar(text, ch("/"));
        const base = cut(text, lastIndex !== null ? lastIndex + 1 : 0);
        const indexOfChar = immutableLastIndexOfChar(base, ch("."));
        const extension = indexOfChar !== null ? cut(base, indexOfChar) : NOTHING;
        errorAt(self, at, 2877, [{ kind: ArgKind.Bytes, value: extension }]);
      } else if (usingTsExtension && shouldRewrite) {
        const redirect = filesTarget.redirectForResolution;
        if (redirect !== null) {
          const ownRootDir = commonSourceDirectory(options);
          const otherRootDir = commonSourceDirectory(redirect);
          let ownOutDir: Bytes;
          if (options.outDir.length === 0) {
            ownOutDir = ownRootDir;
          } else {
            const outDir = options.outDir.bytes();
            ownOutDir = outDir;
          }
          let otherOutDir: Bytes;
          if (redirect.outDir.length === 0) {
            otherOutDir = otherRootDir;
          } else {
            const outDir = redirect.outDir.bytes();
            otherOutDir = outDir;
          }
          const rootDirPath = pinned(getRelativePathFromDirectory(ownRootDir, otherRootDir, files.isCaseSensitive));
          const outDirPath = pinned(getRelativePathFromDirectory(ownOutDir, otherOutDir, files.isCaseSensitive));
          if (!isSame(rootDirPath.bytes(), outDirPath.bytes())) errorAt(self, at, 2878, []);
        }
      }
    }
    if (!filesTarget.isModule()) {
      if (!isSideEffect && !site.isNotValidated) errorAt(self, at, 2306, [{ kind: ArgKind.Path, value: resolvedFileName }]);
      return false;
    }
    // `require` can't load an ECMAScript module.
    const importingMode = files.defaultResolutionModeForFile(file);
    const isSyncImport = (importingMode === ResolutionMode.Require && kind !== SpecifierKind.ImportCall) || kind === SpecifierKind.Require;
    const module = options.module;
    if (
      (module === ModuleKind.Node16 || module === ModuleKind.Node18) &&
      isSyncImport &&
      files.defaultResolutionModeForFile(target) === ResolutionMode.Import
    ) {
      if (!(
        (kind === SpecifierKind.SideEffect || kind === SpecifierKind.Import || kind === SpecifierKind.ImportType) &&
        hasResolutionModeOverride(self, file, specifierUse)
      )) {
        // `HasResolutionModeOverride`
        let code: u32;
        let details: Pinned<Reported> | null;
        matched: {
          switch (kind) {
            case SpecifierKind.Require:
              code = 1471;
              details = null;
              break matched;
            case SpecifierKind.Import:
              if (site.isTypeOnlyImport && !fileInIsInJsdoc(checkerHir(self, file), start)) {
                // The `JSImportDeclaration` of an `@import` tag isn't an `ImportDeclaration`.
                code = 1541;
                details = createModeMismatchDetails(self, file, at);
                break matched;
              }
              break;
            case SpecifierKind.ImportType:
              code = 1542;
              details = createModeMismatchDetails(self, file, at);
              break matched;
          }
          code = 1479;
          details = createModeMismatchDetails(self, file, at);
        }
        const diagnostic = pinned(newDiagnosticChain(self, details, at, code, [{ kind: ArgKind.Atom, value: spec }]));
        addDiagnostic(self, diagnostic);
      }
    }
    return true;
  }
  // The specifier resolves to JavaScript that isn't in the program.
  if (needsJsx === null) {
    const list = importing.untypedImports;
    const resolutionModes: Lasting<[u32, ResolutionMode][]> = list !== null ? list.all() : [];
    const index = positionFrom(0, resolutionModes.length, i => {
      const resolutionMode = resolutionModes[i];
      return resolutionMode[0] === spec && resolutionMode[1] === mode;
    });
    if (index !== null) {
      if (site.isForAugmentation) {
        const atoms2 = atoms(self);
        const list = importing.untypedImportFiles;
        const path = atoms2.bytes((list !== null ? list.all() : [])[index][0]);
        errorAt(self, at, 2665, [
          { kind: ArgKind.Atom, value: spec },
          { kind: ArgKind.Path, value: path },
        ]);
      } else if (options.noImplicitAny && !site.isNotValidated && !isSideEffect) {
        errorOnImplicitAnyModule(self, file, spec, mode, at);
      }
      return false;
    }
  }
  if (site.isNotValidated) return false;
  // "See if this was possibly a projectReference redirect"
  const unbuiltImports = importing.unbuiltImports;
  const resolutionModes: Lasting<[u32, ResolutionMode, u32, u32][]> = unbuiltImports !== null ? unbuiltImports.all() : [];
  const resolutionMode: [u32, ResolutionMode, u32, u32] | null = resolutionModes.find(item => item[0] === spec && item[1] === mode) ?? null;
  if (resolutionMode !== null) {
    const [, , output, source] = resolutionMode;
    const output2 = atoms(self).bytes(output);
    const source2 = atoms(self).bytes(source);
    errorAt(self, at, 6305, [
      { kind: ArgKind.Path, value: output2 },
      { kind: ArgKind.Path, value: source2 },
    ]);
    return false;
  }
  // `GetResolutionDiagnostic`
  const arbitraryExtensionImports = importing.arbitraryExtensionImports;
  const resolutionModes2: Lasting<[u32, ResolutionMode][]> = arbitraryExtensionImports !== null ? arbitraryExtensionImports.all() : [];
  let arbitrary: Lasting<[SemaAtom, ResolutionMode][]> = resolutionModes2;
  let atom: [u32, SemaAtom] | null;
  if (needsJsx !== null) {
    atom = [6142, needsJsx];
  } else {
    const list = importing.jsonImports;
    const resolutionModes: Lasting<[u32, ResolutionMode, u32][]> = list !== null ? list.all() : [];
    const resolutionMode: [u32, ResolutionMode, u32] | null = resolutionModes.find(item => item[0] === spec && item[1] === mode) ?? null;
    atom = resolutionMode !== null ? [7042, resolutionMode[2]] : null;
  }
  let resolutionDiagnostic: [u32, SemaAtom] | null;
  if (atom !== null) {
    resolutionDiagnostic = atom;
  } else {
    const f = (): [u32, SemaAtom] | null => {
      let index: usize | null = null;
      let count = 0;
      for (;;) {
        const left = arbitrary;
        if (left.length === 0) break;
        arbitrary = subarray(left, 1);
        const resolutionMode = left[0];
        if (resolutionMode[0] === spec && resolutionMode[1] === mode) {
          index = count;
          break;
        }
        count++;
      }
      if (index === null) return null;
      const list = importing.arbitraryExtensionFiles;
      return [6263, (list !== null ? list.all() : [])[index]];
    };
    resolutionDiagnostic = f();
  }
  if (resolutionDiagnostic !== null) {
    const [code, path] = resolutionDiagnostic;
    const path2 = atoms(self).bytes(path);
    errorAt(self, at, code, [
      { kind: ArgKind.Atom, value: spec },
      { kind: ArgKind.Path, value: path2 },
    ]);
    return false;
  }
  const extensionlessImports = importing.extensionlessImports;
  const bytess: Lasting<[u32, Bytes | null][]> = extensionlessImports !== null ? extensionlessImports.all() : [];
  if (!options.resolveJsonModule && fileExtensionIs(text, letters(".json"))) {
    errorAt(self, at, 2732, [{ kind: ArgKind.Atom, value: spec }]);
  } else {
    done2: {
      if (options.resolvesLikeNode && mode === ResolutionMode.Import) {
        let bytes: [u32, Bytes | null] | null = null;
        for (const item of bytess) {
          if (item[0] === spec) {
            bytes = item;
            break;
          }
        }
        if (bytes !== null) {
          const extension = bytes[1];
          // The hint that Node's `import` requires an explicit extension is only reported for a module that isn't
          // found.
          if (extension !== null) {
            const suggested = pinned(concat(atoms(self).bytes(spec), extension));
            errorAt(self, at, 2835, [{ kind: ArgKind.Bytes, value: suggested.bytes() }]);
          } else {
            errorAt(self, at, 2834, []);
          }
          break done2;
        }
      }
      if (moduleNotFoundError !== null) {
        errorAt(self, at, moduleNotFoundError, [{ kind: ArgKind.Atom, value: spec }]);
      } else if (site.isForAugmentation) {
        errorAt(self, at, 2664, [{ kind: ArgKind.Atom, value: spec }]);
      } else if (isSideEffect) {
        const next: DiagnosticSubject = { kind: DiagnosticSubjectKind.ModuleSpecifier, value: spec };
        errorAt(self, at, 2882, [{ kind: ArgKind.Atom, value: spec }]).subject = next;
      } else {
        if (
          isNodeCoreModule(text) &&
          holdsFor(cowDeref_U8s(checkerHir(self, file).text), it => !(start < it.length && it[start] === ch("`")))
        ) {
          // `getCannotResolveModuleNameErrorForSpecificModule`: only for a string literal, not for a template.
          const types = options.types;
          const usesWildcardTypes = types !== null && types.all().some(x => isText(x.bytes(), "*"));
          const code = usesWildcardTypes ? 2580 : 2591;
          errorAt(self, at, code, [{ kind: ArgKind.Atom, value: spec }]);
        } else {
          const isJs = checkerHir(self, file).isJs;
          const reported = errorAt(self, at, 2307, [{ kind: ArgKind.Atom, value: spec }]);
          reported.subject = { kind: DiagnosticSubjectKind.ModuleSpecifier, value: spec } as DiagnosticSubject;
          reported.isDroppedByFirst = isJs;
        }
      }
    }
  }
  return false;
}

/** `createModeMismatchDetails`, for an extension `resolveExternalModule` calls it with. */
function createModeMismatchDetails(self: Checker, file: FileId, at: [FileId, u32, u32]): Pinned<Reported> | null {
  const importing = self.files.module(file);
  const path = importing.path.pretty;
  if (endsWithText(path, ".d.ts")) return null;
  let targetExtension: string | null;
  if (endsWithText(path, ".ts")) {
    targetExtension = ".mts";
  } else if (endsWithText(path, ".js")) {
    targetExtension = ".mjs";
  } else if (endsWithText(path, ".tsx") || endsWithText(path, ".jsx")) {
    targetExtension = null;
  } else {
    return null;
  }
  // The `package.json` that applies to the file, if it has no `type` field.
  const packageJson = atomIsSome(importing.packageJsonWithoutType) ? importing.packageJsonWithoutType : null;
  const code =
    targetExtension !== null && packageJson !== null
      ? 1481
      : targetExtension === null && packageJson !== null
        ? 1482
        : targetExtension !== null && packageJson === null
          ? 1480
          : 1483;
  const all: Lasting<Arg[]> = targetExtension !== null ? [{ kind: ArgKind.Text, value: targetExtension }] : [];
  const packageJson2: Arg | null = packageJson !== null ? { kind: ArgKind.Path, value: atoms(self).bytes(packageJson) } : null;
  const args: Lasting<Arg[]> = packageJson2 !== null ? [packageJson2] : [];
  const args2 = pinned(new Vec<Arg>());
  args2.add(all);
  args2.add(args);
  return newDiagnostic(self, at, code, args2.all());
}

function aliasesExpressions(self: Checker, file: FileId): void {
  const index = exprsByKind(self, file);
  for (const tag of ALIASES_EXPRESSIONS_TABLE) {
    for (const e of index.of(tag)) {
      if (!isNeverChecked(self, checkerHir(self, file).exprs[e].pos)) aliasesImportCallOrMetaProperty(self, file, e);
    }
  }
}

export function aliasesImportCallOrMetaProperty(self: Checker, file: FileId, e: ExprId): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (bound.isUnchecked(e)) return;
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.ImportCall: {
      // `checkImportCallExpression`
      const specifier = fileInIdAt(hir, kind.args, 0);
      // `len(args) == 0`
      if (hir.exprs[specifier].kind.kind === ExprKindTag.Missing) return;
      const operandType = typeOfExpr(self, file, specifier);
      const ty =
        (hir.exprs[specifier].kind as ExprKind).kind === ExprKindTag.Spread
          ? typeOfSpreadExpression(self, file, specifier, operandType)
          : operandType;
      if (typeIdIsUndefined(ty) || typeIdIsNull(ty) || !isAssignable(self, ty, TYPE_ID_STRING)) {
        const start = startOf(self, file, specifier);
        const end = endOfExpr(self, file, specifier);
        errorAt(self, [file, start, end], 7036, [{ kind: ArgKind.Type, value: ty }]);
        return;
      }
      return;
    }
    case ExprKindTag.ImportMeta:
    case ExprKindTag.Missing: {
      // `checkImportMetaProperty`
      const module = moduleOptions(self, file).module;
      let code: u32;
      if (moduleKindIsNode(module)) {
        if (files.module(file).isEsm) return;
        code = 1470;
      } else if (moduleKindCmp(module, ModuleKind.Es2020) < 0 && module !== ModuleKind.System) {
        code = 1343;
      } else {
        return;
      }
      const start = hir.exprs[e].pos;
      const end =
        (kind as ExprKind).kind === ExprKindTag.ImportMeta ? hir.exprs[e].end : otherImportMetaPropertyEnd(cowDeref_U8s(hir.text), start);
      if (end !== null) {
        errorAt(self, [file, start, end], code, []);
        return;
      }
      return;
    }
    case ExprKindTag.NewTarget: {
      // `checkNewTargetMetaProperty`
      const node = checkerHir(self, file).node<ExprId>(e, exprIdToNode);
      if (nodeIsNone(checkerHir(self, file).getNewTargetContainer(node))) {
        const isEarlyError = isNewTargetOutsideFunction(self, file, e);
        const next = diagnosticClassEarlyErrorIf(isEarlyError, DiagnosticClass.Semantic);
        error<ExprId>(self, file, e, 17013, [{ kind: ArgKind.Bytes, value: letters("new.target") }], exprIdToNode).class_ = next;
        return;
      }
      return;
    }
    default:
      return;
  }
}

/**
 * TS2578 for each `@ts-expect-error` in `file`, fully built. `finish_file` reports those whose directive
 * suppressed nothing, which is known only after the last task has ended. They're built at the end of `check_file`
 * because the report step doesn't run queries or read the HIR.
 */
export function expectedErrors(self: Checker, file: FileId): Records<Reported> {
  const hir = checkerHir(self, file);
  // `SkipTypeChecking`. An error that may exist but wasn't detected isn't reported as missing.
  if (hir.checkDirective === false || isPlainJs(self, file) || hir.hasErrors || hir.syntaxErrors > 0) return new Records<Reported>();
  const fileDirectives = FileDirectives.new(hir);
  if (fileDirectives === null) return new Records<Reported>();
  const byLine = fileDirectives.byLine;
  const expected = pinned(new Records<Reported>());
  for (const item of byLine.all()) {
    if (!item[2]) continue;
    const start = item[1];
    const list = hir.commentDirectives;
    const commentDirectives: Lasting<CommentDirective[]> = list !== null ? list.all() : [];
    const directive: CommentDirective | null = commentDirectives.find(item => item.start === start) ?? null;
    const unused = pinned(Reported.new([file, start, directive !== null ? directive.end : 0], 2578, []));
    resolveSpanEnd(self, unused);
    expected.push(unused);
  }
  return expected.moved();
}

/**
 * True if `TypeEraserTransformer` drops something around `node`: an ambient node, a type, an overload, an abstract
 * member. A non-abstract accessor without a body gets a body.
 */
function isErased(hir: Pinned<FileInInArena>, node: Node): boolean {
  const isDropped = (ancestor: Node): boolean => {
    const isAbstract = (hir.flags(ancestor) & FLAGS_ABSTRACT) !== 0;
    const at = hir.functionOf(ancestor);
    if (at < hir.fns.length) {
      const function_ = hir.fns[at];
      return (
        function_.body.kind === FnBodyKind.None && (isAbstract || !(function_.kind === FnKind.Getter || function_.kind === FnKind.Setter))
      );
    }
    return isAbstract && hir.data(ancestor).kind === NodeDataKind.Member;
  };
  return hir.isInAmbientOrTypeNode(node) || nodeIsSome(hir.findAncestor(node, isDropped));
}

/**
 * `GetCommonSourceDirectory` without the trailing `/`, for a project that has a configuration file, which every
 * project that references another one or is referenced does.
 */
function commonSourceDirectory(options: Pinned<Options>): Bytes {
  if (options.rootDir.length === 0) return parentDirectory(options.configPath.bytes());
  const rootDir = options.rootDir.bytes();
  return rootDir;
}

/** The end of `word`, if the text at `at` is `word`. */
function eatWord(text: Bytes, at: usize, word: Bytes): usize | null {
  "use inline";
  return isWordAt(text, at, word) ? at + word.length : null;
}

/** The position after `c`, if it's the next token at or after `at`. */
function eat(text: Bytes, at: usize, c: u8): usize | null {
  "use inline";
  const at2 = skipTrivia(text, at);
  return at2 < text.length && text[at2] === c ? at2 + 1 : null;
}

/**
 * The end offset of the invalid meta-property `import.<name>` at `pos`, where `<name>` is neither `meta` nor `defer`.
 * The parser lowers it to `ExprKind::Missing`, whose `end` doesn't cover the name.
 */
function otherImportMetaPropertyEnd(text: Bytes, pos: u32): u32 | null {
  const at = eatWord(text, pos, letters("import"));
  const dotEnd = at !== null ? eat(text, at, ch(".")) : null;
  if (dotEnd === null) return null;
  const name = skipTrivia(text, dotEnd);
  return eatWord(text, name, letters("defer")) === null ? wordEnd(text, name) >>> 0 : null;
}

/** The string literal at `at`: the raw text between the quotes, and its end. */
function stringLiteral(text: Bytes, at: usize): [Bytes, usize] | null {
  if (at >= text.length) return null;
  const quote = text[at];
  if (quote !== ch('"') && quote !== ch("'")) return null;
  let end: usize = at + 1;
  while (end < text.length && text[end] !== quote) {
    if (text[end] === 10) return null;
    end += text[end] === ch("\\") ? 2 : 1;
  }
  return end < text.length ? [cut(text, at + 1, end), end + 1] : null;
}

/**
 * `getSuggestedImportSource` for a specifier that refers to a declaration file. `is_esm` is true if the emitted file
 * is an ECMAScript module.
 */
function suggestedImportSource(specifier: Bytes, isEsm: boolean, prefersTs: boolean): Buf {
  const extension = tryExtractTsExtension(specifier) ?? NOTHING;
  const stem = cut(specifier, 0, specifier.length - extension.length);
  if (!isEsm) return Buf.of(stem);
  const suggested =
    (isText(extension, ".mts") || isText(extension, ".d.mts")) && prefersTs
      ? letters(".mts")
      : (isText(extension, ".mts") || isText(extension, ".d.mts")) && !prefersTs
        ? letters(".mjs")
        : (isText(extension, ".cts") || isText(extension, ".d.cts")) && prefersTs
          ? letters(".cts")
          : (isText(extension, ".cts") || isText(extension, ".d.cts")) && !prefersTs
            ? letters(".cjs")
            : prefersTs
              ? letters(".ts")
              : letters(".js");
  return concat(stem, suggested);
}

/** `isCommentOrBlankLine` */
function isCommentOrBlankLine(text: Bytes, at: usize): boolean {
  "use inline";
  while (at < text.length && (text[at] === ch(" ") || text[at] === 9)) {
    at++;
  }
  return at === text.length || text[at] === 13 || text[at] === 10 || startsWithText(cut(text, at), "//");
}
