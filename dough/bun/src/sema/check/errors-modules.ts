"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { allFrom, anyFrom, either, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, partitionPoint, pinned, roomy, vecCopied } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  KNOWN_default,
  MAX_SERIALIZATION_LEVEL,
  aliasTargetSymbol,
  exprIdToNode,
  resolveEntityName,
  resolveSymbol,
  typeOfExpr,
} from "../../ahead.ts";
import { immutableCountChar, indexOfAny } from "../../bun-core/string/immutable.ts";
import "../../collections/array-hash-map.ts";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { ATOM_NONE, type SemaAtom, atomIsNone, atomIsSome, empty, export_equals, globalThis } from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  ModuleInstanceState,
  type OfBindDecl,
  ParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_TRANSIENT,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_VALUE,
  type ScopeId,
  type SymbolId,
  equalsDecl,
  getValueOfDecl,
  scopeIdIsNone,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { checkerIsInCompileBuild, moduleOptions } from "./aot/compiled-file.ts";
import { DiagnosticClass, diagnosticClassEarlyErrorIf } from "./aot/diagnostic-class.ts";
import { earlyErrorAt, errorWithClass } from "./aot/early-errors/sink.ts";
import { isNeverChecked } from "./check-source-file.ts";
import { declaredType, resolveImportType, typeParamsOfSymbol } from "./decl.ts";
import {
  checkTargetOfAliasDeclaration,
  getCannotFindNameDiagnosticForName,
  noteErrorMetInLaterFile,
  noteLookForIdentifier,
  onFailedToResolveSymbol,
  reportUnresolvedIdentifierIf,
  resolveModuleRequiredBy,
  spanOfParenthesizedExpr,
  startOf,
  wasDiscardedByEarlierFile,
} from "./errors.ts";
import {
  SpecifierSite,
  aliasesImportAliasOfTypeOnly,
  checkAliasSymbol,
  resolveExternalModule,
  spanOfAliasDeclaration,
  symbolsOfAliasDeclarations,
  verbatimModuleSyntaxErrorMessage,
} from "./errors-aliases.ts";
import { checkCollisionsForDeclarationName, checkTypeNameIsReserved } from "./errors-collisions.ts";
import { isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { onSuccessfullyResolvedSymbol } from "./errors-enums-names.ts";
import { grammarErrorInModifiers } from "./errors-grammar-modifiers.ts";
import { isFirstDeclaredInGlobalSourceFile, typeOnlyDeclarationRelated } from "./errors-names-and-exports.ts";
import { neverCheck } from "./errors-statements.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import { atomText } from "./explain.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import { grammarErrorOnNode } from "./grammarchecks.ts";
import { atoms, checkerBound, checkerHir, getGlobalType, isStackLow, optional, regular, synth } from "./index.ts";
import { ArgKind, error, errorAt, logReportedFrom } from "./sink.ts";
import { endOfExpr, endOfStmt, skipTrivia, skipTriviaBack, wordStart } from "./spans.ts";
import {
  type Diagnostic,
  type ExportId,
  type ExportSpecId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_TYPE_ONLY,
  FileKind,
  FnBodyKind,
  type FnId,
  type IdList,
  type ImportEquals,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type ImportId,
  MODULE_ID_NONE,
  type ModuleId,
  type ModuleName,
  ModuleNameKind,
  type NameId,
  type PropId,
  ResolutionMode,
  STMT_ID_NONE,
  type Span,
  SpecifierKind,
  SpecifierUse,
  type Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TextRange,
  type TypeNodeId,
  TypeNodeKindTag,
  arenaFewMapGet,
  exportSpecIdFrom,
  exprIdIsSome,
  fileInAttributesOfImportType,
  fileInFindModifier,
  fileInIdAt,
  fileInIsInJsdoc,
  fileInIsInWith,
  fileInStmtModifiers,
  fileInTemplateTexts,
  importEqualsTargetSpec,
  importSpecIdFrom,
  isEntityNameExpression,
  isParenthesized,
  moduleIdIsNone,
  moduleIdIsSome,
  propIdFrom,
  propKeyName,
  specifierKindIsCall,
  stmtIdFrom,
  stmtIdIsSome,
  typeNodeIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { fileInDeclaresAsScript, fileInIsModuleFor } from "../hir/runtime-syntax.ts";
import {
  type FileInInArena,
  Kind,
  NODE_FILE,
  NODE_NONE,
  type Node,
  NodeDataKind,
  declToNode,
  exportSpecIdToNode,
  fnIdToNode,
  moduleIdToNode,
  nameIdToNode,
  nodeIsSome,
  nodeRow,
  nodeToNode,
  stmtIdToNode,
} from "../node.ts";
import { type Exports, type FileId, type Files, OfFileId, Sym, typeOnlyDeclarationFile } from "../program.ts";
import { ModuleKind, isRelative, moduleKindName, normalizePath } from "../resolve.ts";
import { MAPPER_ID_IDENTITY, Prop, PropSourceKind, Shape, TYPE_ID_BLANK, type TypeId } from "../types.ts";
import { listDeref, sharedSortUnstableByKey } from "../util.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import type { ComponentsComponent } from "../components.ts";
import { keepUntilChecked } from "./commit.ts";
import { minTypeArgumentCount } from "./errors-call.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32AndBindDecl } from "../../common/manuals.ts";

/** State that's constant for a whole file. */
class Cx implements Value {
  constructor(
    public file: FileId,
    readonly text: Bytes,
    /** The occurrences of module specifiers, in source order. */
    readonly uses: Lasting<SpecifierUse[]>,
    /** `IsExternalModule`, according to the program. */
    readonly isModule: boolean,
    /** `IsGlobalSourceFile`, which is also false for a CommonJS module. */
    readonly isGlobalSourceFile: boolean,
    /** `!hasParseDiagnostics`: `grammarErrorOnNode` only reports in a file that parses. */
    readonly grammar: boolean,
    /** `IsInJSFile` */
    readonly isJs: boolean,
    /** `verbatimModuleSyntax` */
    readonly isVerbatim: boolean,
    /** `verbatimModuleSyntax`, in a file whose `GetEmitModuleFormatOfFile` is CommonJS. */
    readonly verbatimCommonjs: boolean,
    /** `getVerbatimModuleSyntaxErrorMessage` */
    readonly esmSyntaxCode: u32,
    /** `node.Symbol` for the alias declarations. */
    readonly aliases: Pinned<HashMap<Decl, Sym, typeof OfBindDecl>>,
  ) {}

  /** The module specifier `spec` of the statement at `pos`. */
  specifier(this: Pinned<Cx>, pos: u32, spec: SemaAtom): SpecifierUse | null {
    "use inline";
    const at = partitionPoint(this.uses, 0, this.uses.length, u => u.pos < pos);
    return at < this.uses.length && this.uses[at].spec === spec ? this.uses[at] : null;
  }
}

/** The node whose body is the statement list being checked. */
class StatementParent implements Value {
  constructor(
    /** `isInAppropriateContext` of `checkGrammarModuleElementContext`: it's the file or a module. */
    readonly isAppropriateContext: boolean,
    /** `NONE` for the file, or for a node that isn't a module. */
    readonly module: ModuleId,
    /** `IsAmbientModule` */
    readonly isAmbientModule: boolean,
    /** `IsExternalModuleAugmentation` */
    readonly isAugmentation: boolean,
    /** The module is declared at the top level of the file. */
    readonly isTopLevel: boolean,
    /** `NodeFlagsAmbient` */
    readonly isAmbient: boolean,
  ) {}
}

export function checkModuleStatements(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  if (hir.kind === FileKind.Json) return;
  checkFlowTooDeep(self, file);
  const module = self.files.module(file);
  const hasCalls = hir.specifierUses.some(x => specifierKindIsCall(x.kind));
  let sorted: Pinned<Vec<SpecifierUse>>;
  let uses: Lasting<SpecifierUse[]>;
  if (
    !hasCalls &&
    allFrom(1, hir.specifierUses.length, i => {
      return orderOf(hir.specifierUses[i - 1].pos, hir.specifierUses[i].pos) <= 0;
    })
  ) {
    uses = hir.specifierUses;
  } else {
    const uses2 = pinned(vecCopied<SpecifierUse>(hir.specifierUses));
    uses2.retain(u => !specifierKindIsCall(u.kind));
    sharedSortUnstableByKey(uses2.all(), u => u.pos, u32Cmp);
    sorted = uses2;
    uses = sorted.all();
  }
  const isVerbatim = moduleOptions(self, file).verbatimModuleSyntax;
  // `tryParseImportAttributes`, `parseImportType`: `assert` in place of `with` is a parse error.
  const text = cowDeref_U8s(hir.text);
  const isModule = hir.hasModuleSyntax;
  const isGlobalSourceFile = !module.isModule();
  const grammar = !hasParseDiagnostics(hir) && !cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics).some(x => x.code === 2880);
  const isJs = hir.isJs;
  const verbatimCommonjs = isVerbatim && modulesEmitsCommonjs(self, file);
  const esmSyntaxCode = verbatimModuleSyntaxErrorMessage(self, file);
  const aliases = symbolsOfAliasDeclarations(self, file);
  const cx = pinned(
    new Cx(file, text, uses, isModule, isGlobalSourceFile, grammar, isJs, isVerbatim, verbatimCommonjs, esmSyntaxCode, aliases),
  );
  const top = new StatementParent(
    /* isAppropriateContext */ true,
    MODULE_ID_NONE,
    /* isAmbientModule */ false,
    /* isAugmentation */ false,
    /* isTopLevel */ false,
    /* isAmbient */ (hir.kind as FileKind) === FileKind.Declaration,
  );
  modulesStatements(self, cx, hir.body, top);
  modulesMisplacedStatements(self, cx, top);
  modulesImportCallsAndTypes(self, cx);
  const decls = cx.aliases.rows.keys.all();
  const syms = cx.aliases.rows.values.all();
  const count = Math.min(decls.length, syms.length);
  for (let i = 0; i < count; i++) {
    const decl = decls[i];
    const sym = syms[i];
    // `checkVariableLikeDeclaration`
    if (decl.kind === DeclKind.Require) {
      const name = decl.value;
      if (isNeverChecked(self, hir.pats[name].pos)) modulesResolveAliasIfUsed(self, cx, decl);
      else checkAliasSymbol(self, file, cx.aliases, decl, false);
    }
    // `resolveAlias`: at `getDeclarationOfAliasSymbol`. Where `checkGrammarModuleElementContext` stops the
    // check of the declaration, something else has to resolve the alias.
    if (self.files.aliasLinks(sym).isCircular) {
      const declarationOfAliasSymbol = self.files.declarationOfAliasSymbol(sym);
      if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[0] === file && equalsDecl(declarationOfAliasSymbol[1], decl)) {
        const statement = statementOfAliasDeclaration(hir, decl);
        if (statement === null || isInAppropriateContext(checkerBound(self, file), statement) || modulesAliasIsUsed(self, cx, sym)) {
          const at = spanOfAliasDeclaration(self, new Sym(file, sym.id), decl);
          if (at !== null) {
            if (self.files.aliasLinks(sym).ranOutOfStack) self.ranOutOfStack = true;
            else errorAt(self, at, 2303, [{ kind: ArgKind.Sym, value: sym }]);
          }
        }
      }
    }
  }
}

/**
 * `reportFlowControlError`: reports 2563 at the first token of the function body, namespace body or file that
 * contains a reference whose control flow walk reached the depth limit. `reportFlowControlError` records those
 * references in `flowsTooDeep`, and the blocks of those that aren't expressions in
 * `blocksTooLargeForFlowAnalysis`.
 */
function checkFlowTooDeep(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!bound.canReachFlowDepthLimit()) return;
  let reported: Node = NODE_NONE;
  const end = hir.exprs.length;
  for (let i = 0; i < end; i++) {
    // `checkSourceFile` has checked every reference that tsgo checks.
    // `checkWithStatement` doesn't check the body.
    if (self.p.flowsTooDeep.get(self.task, [file, i]) === null || bound.isUnchecked(i) || fileInIsInWith(hir, hir.exprs[i].pos)) continue;
    const block = self.functionOrModuleBlockOf(file, i);
    // Consecutive references usually share a block.
    if (block !== reported && reportBlockTooLargeForFlowAnalysis(self, file, block)) reported = block;
  }
  const end2 = hir.fns.length;
  const list = hir.modules;
  const end3 = (list !== null ? list.all() : []).length;
  for (const block of [NODE_FILE] as const) {
    const blocks = self.p.blocksTooLargeForFlowAnalysis;
    if (blocks.get(self.task, [file, block]) !== null) reportBlockTooLargeForFlowAnalysis(self, file, block);
  }
  for (let i = 0; i < end2; i++) {
    const semaNodeNode = hir.node<FnId>(i, fnIdToNode);
    if (!nodeIsSome(semaNodeNode)) continue;
    const block = hir.withBody(semaNodeNode);
    const blocks = self.p.blocksTooLargeForFlowAnalysis;
    if (blocks.get(self.task, [file, block]) !== null) reportBlockTooLargeForFlowAnalysis(self, file, block);
  }
  for (let i = 0; i < end3; i++) {
    const semaNodeNode = hir.node<ModuleId>(i, moduleIdToNode);
    if (!nodeIsSome(semaNodeNode)) continue;
    const block = hir.withBody(semaNodeNode);
    const blocks = self.p.blocksTooLargeForFlowAnalysis;
    if (blocks.get(self.task, [file, block]) !== null) reportBlockTooLargeForFlowAnalysis(self, file, block);
  }
}

/**
 * 2563 at `GetRangeOfTokenAtPosition(sourceFile, block.StatementList().Pos())`. Returns false if the block has no
 * statements.
 */
function reportBlockTooLargeForFlowAnalysis(self: Checker, file: FileId, block: Node): boolean {
  const hir = checkerHir(self, file);
  let start: u32 | null;
  if (block === NODE_FILE) {
    start = firstTokenStart(cowDeref_U8s(hir.text));
  } else {
    done2: {
      const data = hir.data(nodeRow(block));
      if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Module) {
          const m = kind.value;
          const list = hir.modules;
          start = statementListStart(hir, (list !== null ? list.all() : [])[m].body);
          break done2;
        }
      }
      const at = hir.functionOf(nodeRow(block));
      const fnBody = at < hir.fns.length ? hir.fns[at].body : null;
      if (fnBody !== null && fnBody.kind === FnBodyKind.Block) {
        const statements = fnBody.value;
        start = statementListStart(hir, statements);
      } else {
        start = null;
      }
    }
  }
  if (start !== null) errorAt(self, [file, start, 0], 2563, []);
  return start !== null;
}

/** `GetEmitModuleFormatOfFile(file) == ModuleKindCommonJS` */
export function modulesEmitsCommonjs(self: Checker, file: FileId): boolean {
  return emitModuleFormatOfFile(self, file) === ModuleKind.CommonJs;
}

/** `GetEmitModuleFormatOfFile` */
export function emitModuleFormatOfFile(self: Checker, file: FileId): ModuleKind {
  switch (self.files.module(file).impliedFormat) {
    case ResolutionMode.Require:
      return ModuleKind.CommonJs;
    case ResolutionMode.Import:
      return ModuleKind.EsNext;
    default:
      return self.files.compilerOptionsForFile(file).module;
  }
}

/** Checks the statements of the file or of a module's body. */
function modulesStatements(self: Checker, cx: Pinned<Cx>, list: IdList<StmtId>, container: StatementParent): void {
  const range = list.range();
  const all = checkerHir(self, cx.file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    modulesStatement(self, cx, s, container);
  }
}

/** Checks the statement `s`, whose parent is `container`. */
function modulesStatement(self: Checker, cx: Pinned<Cx>, s: StmtId, container: StatementParent): void {
  const kind = checkerHir(self, cx.file).stmts[s].kind;
  switch (kind.kind) {
    case StmtKindTag.Module:
      modulesDeclaration(self, cx, s, kind.value, container);
      return;
    case StmtKindTag.Import:
      modulesImport(self, cx, s, kind.value, container);
      return;
    case StmtKindTag.ImportEquals:
      modulesImportEquals(self, cx, s, kind.value, container);
      return;
    case StmtKindTag.ExportNamed:
      modulesExportNamed(self, cx, s, kind.value, container);
      return;
    case StmtKindTag.ExportStar:
      modulesExportStar(self, cx, s, container);
      return;
    case StmtKindTag.ExportDefault:
      modulesExportAssignment(self, cx, s, kind.value, false, container);
      return;
    case StmtKindTag.ExportAssign:
      modulesExportAssignment(self, cx, s, kind.value, true, container);
      return;
    case StmtKindTag.ExportAsNamespace:
      modulesNamespaceExportDeclaration(self, cx, s, container);
      return;
    default:
      return;
  }
}

/**
 * `bindNamespaceExportDeclaration`: `export as namespace N` doesn't accept modifiers, and must be at the top level
 * of a declaration file that's a module.
 */
function modulesNamespaceExportDeclaration(self: Checker, cx: Pinned<Cx>, s: StmtId, container: StatementParent): void {
  const hir = checkerHir(self, cx.file);
  const node = cx.file;
  const node2 = hir.stmts[s].start;
  const node3 = endOfStmt(self, cx.file, s);
  if (!fileInStmtModifiers(hir, s).isEmpty()) errorAt(self, [node, node2, node3], 1184, []);
  let code: u32;
  if (moduleIdIsSome(container.module) || !container.isAppropriateContext) code = 1316;
  else if (!cx.isModule) code = 1314;
  else if (hir.kind !== FileKind.Declaration) code = 1315;
  else return;
  errorAt(self, [node, node2, node3], code, []);
}

/** `checkGrammarModuleElementContext` for the statement `s`, whose parent is `container`. */
function checkGrammarModuleElementContext(
  self: Checker,
  cx: Pinned<Cx>,
  s: StmtId,
  container: StatementParent,
  code: u32,
  class_: DiagnosticClass,
): boolean {
  if (!container.isAppropriateContext && cx.grammar && cx.text.length !== 0) {
    errorAt(self, [cx.file, checkerHir(self, cx.file).stmts[s].start, 0], code, []).class_ = class_;
  }
  return !container.isAppropriateContext;
}

/**
 * `node.Flags&NodeFlagsAmbient` of the statement `s`, whose parent is `container`. Whatever follows `declare` is
 * parsed in an ambient context.
 */
function modulesIsAmbient(self: Checker, cx: Pinned<Cx>, s: StmtId, container: StatementParent): boolean {
  const hir = checkerHir(self, cx.file);
  return container.isAmbient || fileInFindModifier(hir, fileInStmtModifiers(hir, s), FLAGS_AMBIENT) !== null;
}

/** `bindModuleDeclaration`, `checkModuleDeclaration` */
function modulesDeclaration(self: Checker, cx: Pinned<Cx>, s: StmtId, m: ModuleId, container: StatementParent): void {
  if (isStackLow(self)) return;
  const hir = checkerHir(self, cx.file);
  const files = self.files;
  const list = hir.modules;
  const module = (list !== null ? list.all() : [])[m];
  const namePos = module.namePos;
  const start = hir.stmts[s].start;
  const isGlobal = module.name.kind === ModuleNameKind.Global;
  const isAmbientModule = module.name.kind !== ModuleNameKind.Ident;
  const isAmbient = container.isAmbient || (module.flags & FLAGS_AMBIENT) !== 0;
  // `IsSourceFile(node.Parent)`
  const isAtTop = moduleIdIsNone(container.module) && container.isAppropriateContext;
  // `IsModuleAugmentationExternal`
  const addsToAnother = isAtTop
    ? fileInIsModuleFor(hir, module.name)
    : holdsFor(
        container.isAmbientModule &&
          container.isTopLevel &&
          holdsFor(container.module, id => !fileInIsModuleFor(hir, (hir.modules !== null ? hir.modules.all() : [])[id].name)),
        it => it,
      );
  const isAugmentation = isAmbientModule && addsToAnother;
  const inner = new StatementParent(
    /* isAppropriateContext */ true,
    /* module */ m,
    isAmbientModule,
    isAugmentation,
    /* isTopLevel */ isAtTop,
    isAmbient,
  );
  modulesStatements(self, cx, module.body, inner);
  if (isAmbientModule) {
    // The flag is also set on declarations nested in an exported one, so only the keyword counts.
    if ((module.flags & FLAGS_EXPORT) !== 0 && fileInFindModifier(hir, fileInStmtModifiers(hir, s), FLAGS_EXPORT) !== null)
      errorAt(self, [cx.file, start, 0], 2668, []);
    // `TryParsePattern`
    if (!isAugmentation) {
      const name = module.name;
      if (name.kind === ModuleNameKind.String) {
        const name2 = name.value;
        if (immutableCountChar(files.atoms.bytes(name2), ch("*")) > 1) {
          errorAt(self, [cx.file, namePos, 0], 5061, [{ kind: ArgKind.Atom, value: name2 }]);
        }
      }
    }
  }
  if (isGlobal && !isAmbient) errorAt(self, [cx.file, namePos, 0], 2670, []);
  const contextError = isAmbientModule ? 1234 : 1235;
  if (checkGrammarModuleElementContext(self, cx, s, container, contextError, DiagnosticClass.TypeScriptGrammar)) return;
  // `!c.checkGrammarModifiers(node)`
  const holds = cx.grammar && !isAmbient && module.name.kind === ModuleNameKind.String;
  if (holds && grammarErrorInModifiers<StmtId>(self, cx.file, s, stmtIdToNode) === null) errorAt(self, [cx.file, namePos, 0], 1035, []);
  if (module.specifiesModule) errorAt(self, [cx.file, namePos, 0], 1540, []);
  // Both relate to options that preserve `const enum`s, so a namespace that contains nothing else counts too.
  if (!isAmbient && moduleOptions(self, cx.file).isolatedModules) {
    const list = checkerBound(self, cx.file).moduleInstanceState;
    if ((list !== null ? list.all() : [])[m] !== ModuleInstanceState.NonInstantiated) {
      if (!cx.isModule) errorAt(self, [cx.file, namePos, 0], 0x500, [{ kind: ArgKind.Bytes, value: isolatedModulesLikeFlagName(files) }]);
      if (cx.verbatimCommonjs && isAtTop && (module.flags & FLAGS_EXPORT) !== 0) {
        const start = fileInFindModifier(hir, fileInStmtModifiers(hir, s), FLAGS_EXPORT);
        if (start !== null) errorAt(self, [cx.file, start, 0], 1287, []);
      }
    }
  }
  if (!isAmbientModule) return;
  if (isAugmentation) {
    const name = module.name;
    if (name.kind === ModuleNameKind.String) {
      const name2 = name.value;
      modulesMergeAugmentation(self, cx, m, name2, container);
    }
    // An augmentation that wasn't merged into anything isn't visited. It would only produce cascading errors.
    const list = checkerBound(self, cx.file).moduleSymbol;
    const symbol = (list !== null ? list.all() : [])[m];
    const checkBody =
      isGlobal ||
      (symbolIdIsSome(symbol) && holdsFor(files.sym(cx.file, symbol), merged => (files.flags(merged) & SYM_FLAGS_TRANSIENT) !== 0));
    if (checkBody && cx.grammar) {
      const range = module.body.range();
      const all = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(all[i]);
        // `checkModuleAugmentationElement`
        const kind = hir.stmts[s].kind;
        let code: u32;
        switch (kind.kind) {
          case StmtKindTag.ExportAssign:
          case StmtKindTag.ExportDefault:
          case StmtKindTag.ExportNamed:
          case StmtKindTag.ExportStar:
            code = 2666;
            break;
          case StmtKindTag.Import:
            code = 2667;
            break;
          case StmtKindTag.ImportEquals: {
            const i2 = kind.value;
            const list = hir.importEquals;
            const importEqualsTarget = (list !== null ? list.all() : [])[i2].target;
            if (importEqualsTarget.kind === ImportEqualsTargetKind.Require) {
              code = 2667;
              break;
            }
            continue;
          }
          default:
            continue;
        }
        errorAt(self, [cx.file, hir.stmts[s].start, 0], code, []);
      }
      return;
    }
    return;
  }
  if (isGlobal) {
    errorAt(self, [cx.file, namePos, 0], 2669, []);
    return;
  }
  if (!isAtTop || (!cx.isGlobalSourceFile && !fileInDeclaresAsScript(hir, module.name))) {
    errorAt(self, [cx.file, namePos, 0], 2435, []);
    return;
  }
  const name = module.name as ModuleName;
  if (name.kind === ModuleNameKind.String) {
    const name2 = name.value;
    if (isRelative(atoms(self).bytes(name2))) errorAt(self, [cx.file, namePos, 0], 2436, []);
  }
}

/**
 * The errors `mergeModuleAugmentation` reports for the declaration `m`, which augments the module named `name`.
 * `Files.merge` has merged it, and `checkRejectedMerges` reports what `mergeSymbol` does.
 */
function modulesMergeAugmentation(self: Checker, cx: Pinned<Cx>, m: ModuleId, name: SemaAtom, container: StatementParent): void {
  const hir = checkerHir(self, cx.file);
  const bound = checkerBound(self, cx.file);
  const files = self.files;
  const list = bound.moduleSymbol;
  const symbol = (list !== null ? list.all() : [])[m];
  // "do the work only for first declaration"
  if (symbolIdIsNone(symbol) || !files.mergesModuleAugmentation(cx.file, symbol)) return;
  const all = bound.symbol(symbol).decls;
  if (!(all.length > 0 && equalsDecl(all[0], { kind: DeclKind.Module, value: m }))) return;
  const modules = hir.modules;
  const start = (modules !== null ? modules.all() : [])[m].namePos;
  // `resolveExternalModuleNameWorker(moduleName, moduleName, moduleNotFoundError, false, true)`. Names in an
  // ambient context aren't reported.
  const specifierUse = new SpecifierUse(/* spec */ name, /* pos */ start, SpecifierKind.Import, ResolutionMode.None);
  const site = new SpecifierSite(
    /* isEmittable */ false,
    /* isTypeOnly */ false,
    /* isTypeOnlyImport */ false,
    /* isAmbient */ true,
    /* isForAugmentation */ true,
    /* isNotValidated */ container.isAmbient,
  );
  resolveExternalModule(self, cx.file, specifierUse, site);
  const own = new Sym(cx.file, symbol);
  if (files.augmentationsOfNonModules.all().some(other => other.equals(own))) {
    errorAt(self, [cx.file, start, 0], 2671, [{ kind: ArgKind.Atom, value: name }]);
  }
}

export function modulesIsAFile(self: Checker, module: Sym): boolean {
  const decl: Decl = { kind: DeclKind.File };
  return self.files.symbol(module).decls.some(other => equalsDecl(other, decl));
}

/** `checkExternalImportOrExportDeclaration` for the statement `s`, whose module specifier is `spec`. */
function modulesIsInValidPosition(
  self: Checker,
  cx: Pinned<Cx>,
  s: StmtId,
  spec: SemaAtom,
  isExport: boolean,
  container: StatementParent,
): boolean {
  // The specifier is missing or isn't a string literal. The parser has reported 1141.
  if (atomIsNone(spec)) return false;
  const start = checkerHir(self, cx.file).stmts[s].start;
  const specifierUse = cx.specifier(start, spec);
  if (moduleIdIsSome(container.module)) {
    if (!container.isAmbientModule) {
      if (specifierUse !== null) errorAt(self, [cx.file, specifierUse.pos, 0], isExport ? 1194 : 1147, []);
      return false;
    }
    // `isTopLevelInExternalModuleAugmentation`: there the statement has already been reported as misplaced.
    if (!container.isAugmentation && isRelative(atoms(self).bytes(spec))) {
      errorAt(self, [cx.file, start, endOfStmt(self, cx.file, s)], 2439, []);
      return false;
    }
  }
  // Its attribute values must be strings.
  const hir = checkerHir(self, cx.file);
  let areStrings: boolean = true;
  if (specifierUse !== null) {
    const getImportAttributes = modulesGetImportAttributes(self, cx.file, hir.stmts[s].loc);
    if (getImportAttributes !== null) {
      const attributes = getImportAttributes[2];
      const from = attributes.start;
      const end = (attributes.start + attributes.len) >>> 0;
      for (let i = from; i < end; i++) {
        const value = hir.props[propIdFrom(i)].value;
        // The parser has reported a missing value.
        if (hir.exprs[value].kind.kind !== ExprKindTag.Missing) {
          const stringLiteralLike = modulesStringLiteralLike(self, cx.file, value);
          if (!(stringLiteralLike !== null && stringLiteralLike[1])) {
            areStrings = false;
            const start = startOf(self, cx.file, value);
            const isCode = !fileInIsInJsdoc(hir, hir.stmts[s].start);
            errorWithClass(
              self,
              [cx.file, start, endOfExpr(self, cx.file, value)],
              2858,
              [],
              diagnosticClassEarlyErrorIf(isCode, DiagnosticClass.TypeScriptGrammar),
            );
          }
        }
      }
    }
  }
  return areStrings;
}

/**
 * `resolveExternalModuleName(node, node.ModuleSpecifier())` for the statement `s`, whose module specifier is
 * `spec`. Returns true if resolution fails.
 */
function modulesModuleIsMissing(self: Checker, cx: Pinned<Cx>, s: StmtId, spec: SemaAtom, container: StatementParent): boolean {
  const specifierUse = cx.specifier(checkerHir(self, cx.file).stmts[s].start, spec);
  return specifierUse === null || !resolveExternalModuleName(self, cx.file, s, specifierUse, container.isAmbient);
}

/**
 * `resolveExternalModuleName(node, node.ModuleSpecifier())` for the statement `s` of `file`, whose module
 * specifier is `specifierUse`. Returns true if the module is found.
 */
function resolveExternalModuleName(self: Checker, file: FileId, s: StmtId, specifierUse: SpecifierUse, isAmbient: boolean): boolean {
  const hir = checkerHir(self, file);
  let site: SpecifierSite = new SpecifierSite(
    /* isEmittable */ false,
    /* isTypeOnly */ false,
    /* isTypeOnlyImport */ false,
    isAmbient,
    /* isForAugmentation */ false,
    /* isNotValidated */ false,
  );
  const kind = hir.stmts[s].kind;
  let typeOnly: boolean;
  switch (kind.kind) {
    case StmtKindTag.Import: {
      if (specifierUse.kind === SpecifierKind.SideEffect) {
        typeOnly = true;
        break;
      }
      const x = kind.value;
      const import_ = hir.imports[x];
      // With braces the module is requested from the declaration itself, which has no `type` keyword.
      const hasBraces = atomIsNone(import_.namespace) && (!import_.named.isEmpty() || atomIsNone(import_.default_));
      site = site.withIsTypeOnly(import_.typeOnly && !hasBraces);
      site = site.withIsTypeOnlyImport(import_.typeOnly);
      typeOnly = import_.typeOnly;
      break;
    }
    case StmtKindTag.ExportNamed: {
      const x = kind.value;
      typeOnly = hir.exports[x].typeOnly;
      break;
    }
    case StmtKindTag.ExportStar: {
      const { alias, typeOnly: typeOnly2 } = kind;
      site = site.withIsTypeOnly(typeOnly2 && atomIsNone(alias));
      typeOnly = typeOnly2;
      break;
    }
    case StmtKindTag.ImportEquals: {
      const x = kind.value;
      const list = hir.importEquals;
      const next = ((list !== null ? list.all() : [])[x].flags & FLAGS_TYPE_ONLY) >>> 0 === FLAGS_TYPE_ONLY;
      site = site.withIsTypeOnly(next);
      const importEquals = hir.importEquals;
      const more = ((importEquals !== null ? importEquals.all() : [])[x].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
      site = site.withIsAmbient(either(site.isAmbient, more));
      typeOnly = site.isTypeOnly;
      break;
    }
    default:
      return false;
  }
  site = site.withIsEmittable(!typeOnly);
  return resolveExternalModule(self, file, specifierUse, site);
}

/**
 * The errors `resolveAlias(sym)` reports, for a caller other than the check of the declaration:
 * `getTargetOfAliasDeclaration`, which is `checkTargetOfExportSpecifier`, or `resolveExternalModuleName` and
 * then `checkTargetOfAliasDeclaration`.
 */
export function checkTargetOfAliasSymbol(self: Checker, sym: Sym): void {
  const files = self.files;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  if (declarationOfAliasSymbol === null) return;
  const [file, decl] = declarationOfAliasSymbol;
  // A leaf's HIR is freed after its task.
  if (self.task.file !== file && files.module(file).isLeaf) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const statement = statementOfAliasDeclaration(hir, decl);
  // FOR SPEED: nothing stops the check of such a declaration, which reports the same errors.
  const hasPhaseModifier =
    statement !== null &&
    holdsFor(
      hir.stmts[statement].kind,
      kind => kind.kind === StmtKindTag.Import && (hir.imports[kind.value].typeOnly || hir.imports[kind.value].isDeferred),
    );
  let isChecked: boolean;
  if (statement !== null) {
    isChecked =
      bound.parentOfStmt(statement).kind === ParentKind.File &&
      (hir.importAttributes !== null ? hir.importAttributes.all() : []).length === 0 &&
      !hasPhaseModifier;
  } else {
    // `checkWithStatement` doesn't check the body.
    isChecked = !(decl.kind === DeclKind.Require && fileInIsInWith(hir, hir.pats[decl.value].pos));
  }
  // `links.aliasTarget != nil`, `pushTypeResolution`
  if (isChecked || isStackLow(self) || !self.aliasTargetsReported.insert(sym)) return;
  keepUntilChecked(self);
  self.aliasTargetsInProgress.push(sym);
  const from = self.reported.length;
  getTargetOfAliasDeclaration(self, file, sym, decl, statement);
  // `resolveIndirectionAlias`
  const target = files.aliasLinks(sym).immediateTarget;
  if (target !== null && files.isNonLocalAlias(target)) checkTargetOfAliasSymbol(self, target);
  if (self.aliasTargetsInProgress.length > 0) self.aliasTargetsInProgress.pop();
  const all = self.reported.all();
  for (let i = from; i < all.length; i++) {
    const diagnostic = all[i];
    diagnostic.byAnotherNode = true;
  }
  // `aliasTarget` is assigned once, whatever happens to the queries in progress.
  if (self.frames.length !== 0) logReportedFrom(self, from);
}

/**
 * The errors `getTargetOfAliasDeclaration` reports for `decl`, the declaration in `file` of the alias `sym`.
 * `statement` is `statementOfAliasDeclaration`.
 */
function getTargetOfAliasDeclaration(self: Checker, file: FileId, sym: Sym, decl: Decl, statement: StmtId | null): void {
  const hir = checkerHir(self, file);
  if (statement === null) {
    // `getTargetOfImportEqualsDeclaration`, `getTargetOfImportSpecifier`
    if (decl.kind === DeclKind.Require) {
      const name = decl.value;
      if (resolveModuleRequiredBy(self, file, name)) checkTargetOfAliasDeclaration(self, file, sym, decl);
    }
    return;
  }
  const kind = hir.stmts[statement].kind;
  let spec: SemaAtom;
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const x = kind.value;
      spec = hir.imports[x].spec;
      break;
    }
    case StmtKindTag.ImportEquals: {
      const x = kind.value;
      const list = hir.importEquals;
      spec = importEqualsTargetSpec((list !== null ? list.all() : [])[x].target);
      break;
    }
    case StmtKindTag.ExportNamed: {
      const x = kind.value;
      spec = hir.exports[x].spec;
      break;
    }
    case StmtKindTag.ExportStar:
      spec = kind.spec;
      break;
    default:
      spec = ATOM_NONE;
  }
  const start = hir.stmts[statement].start;
  const all = hir.specifierUses;
  if (decl.kind === DeclKind.ExportSpec) {
    const specifier = decl.value;
    if (!hir.exports[hir.exportSpecs[specifier].export_].hasModuleSpecifier) {
      checkTargetOfExportSpecifier(self, file, specifier);
      return;
    }
  }
  if (decl.kind === DeclKind.ImportEquals) {
    const i = decl.value;
    const list = hir.importEquals;
    const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
    if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) {
      const names = importEqualsTarget.value;
      // `getTargetOfImportEqualsDeclaration`
      getSymbolOfPartOfRightHandSideOfImportEquals(self, file, i, names);
      aliasesImportAliasOfTypeOnly(self, file, i, names);
      return;
    }
  }
  if (atomIsSome(spec)) {
    let best: SpecifierUse | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      if (!(item.spec === spec && item.pos >= start && !specifierKindIsCall(item.kind))) continue;
      const key = item.pos;
      if (top === null || orderOf(key, top) < 0) {
        best = item;
        top = key;
      }
    }
    if (best !== null && resolveExternalModuleName(self, file, statement, best, hir.isAmbient(hir.node<StmtId>(statement, stmtIdToNode)))) {
      checkTargetOfAliasDeclaration(self, file, sym, decl);
    }
  }
}

/**
 * True if `alias` is a misplaced `import a = b.c` of `file` that nothing has resolved. Its declaration isn't checked,
 * so it's the search for a suggestion that resolves it.
 */
export function isMisplacedImportAliasUnresolved(self: Checker, file: FileId, alias: Sym): boolean {
  const files = self.files;
  if (self.task.file !== file) return false;
  if (self.aliasTargetsReported.find(alias) !== null) return false;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(alias);
  if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ImportEquals) {
    const of = declarationOfAliasSymbol[0];
    const i = getValueOfDecl(declarationOfAliasSymbol[1]);
    if (of === file) {
      const fileBound = checkerBound(self, file);
      const list = checkerHir(self, file).importEquals;
      if (!isInAppropriateContext(fileBound, (list !== null ? list.all() : [])[i].stmt)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The errors `getTypeOfAlias(sym)` reports for an alias whose target is `unknownSymbol`: `resolveAlias`, then
 * `getTargetOfAliasDeclaration` once more for `exportSymbol`. Only `getTargetOfExportSpecifier` reports something
 * different the second time: `sym` is no longer in progress, so `getSpellingSuggestionForName` can suggest it.
 */
export function checkExportSymbolOfAlias(self: Checker, sym: Sym): void {
  checkTargetOfAliasSymbol(self, sym);
  if (self.aliasTargetsReported.has(sym)) {
    const declarationOfAliasSymbol = self.files.declarationOfAliasSymbol(sym);
    if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ExportSpec) {
      const file = declarationOfAliasSymbol[0];
      const specifier = getValueOfDecl(declarationOfAliasSymbol[1]);
      const id = checkerHir(self, file).exportSpecs[specifier].export_;
      if (!checkerHir(self, file).exports[id].hasModuleSpecifier) checkTargetOfExportSpecifier(self, file, specifier);
    }
  }
}

/**
 * The errors `getTargetOfExportSpecifier` reports for the specifier `s` of an `export { .. }` in `file` that has
 * no module specifier: `resolveEntityName`. Returns the name, its scope and what it resolves to, or `null` if it's
 * a string literal.
 */
function checkTargetOfExportSpecifier(self: Checker, file: FileId, s: ExportSpecId): [Node, ScopeId, Sym | null] | null {
  const hir = checkerHir(self, file);
  const files = self.files;
  const exportSpec = hir.exportSpecs[s];
  const { local: name, localPos: start, export_ } = exportSpec;
  const scope = checkerBound(self, file).exportScope[export_];
  if (scopeIdIsNone(scope)) return null;
  const all = cowDeref_U8s(hir.text);
  if (start < all.length && (all[start] === 34 || all[start] === 39)) return null;
  // `PropertyNameOrName`
  const explicitName = hir.propertyName(hir.node<ExportSpecId>(s, exportSpecIdToNode));
  const location = explicitName === NODE_NONE ? hir.withName(hir.node<ExportSpecId>(s, exportSpecIdToNode)) : explicitName;
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  const resolved = files.resolveName(file, scope, name, meaning);
  if (resolved !== null) {
    onSuccessfullyResolvedSymbol(self, file, location, scope, resolved, meaning);
  } else {
    const message = getCannotFindNameDiagnosticForName(self, file, location, name);
    onFailedToResolveSymbol(self, file, location, scope, name, meaning, message);
  }
  return [location, scope, resolved];
}

/**
 * `checkTargetOfAliasSymbol` for the alias that `decl` declares, in a statement whose check doesn't reach it,
 * if something else resolves the alias.
 */
function modulesResolveAliasIfUsed(self: Checker, cx: Pinned<Cx>, decl: Decl): void {
  "use inline";
  const sym = cx.aliases.get(decl);
  if (sym !== null && modulesAliasIsUsed(self, cx, sym)) checkTargetOfAliasSymbol(self, sym);
}

/**
 * Checks the statements that aren't directly in the file or a module declaration, where
 * `checkGrammarModuleElementContext` rejects imports, exports and module declarations. Also 1211 for a class
 * declaration.
 */
function modulesMisplacedStatements(self: Checker, cx: Pinned<Cx>, top: StatementParent): void {
  const hir = checkerHir(self, cx.file);
  const bound = checkerBound(self, cx.file);
  const reportsGrammarErrors = cx.grammar && cx.text.length !== 0;
  const all = hir.stmts;
  for (let i = 0; i < all.length; i++) {
    const statement = all[i];
    if (bound.parentOfStmt(i >>> 0).kind === ParentKind.None) continue;
    // `checkClassDeclaration`: only `export default class` may omit the name.
    if (reportsGrammarErrors) {
      const kind = statement.kind;
      if (kind.kind === StmtKindTag.Class) {
        const c = kind.value;
        if (
          atomIsNone(hir.classes[c].name) &&
          (hir.classes[c].flags & FLAGS_DEFAULT) === 0 &&
          fileInFindModifier(hir, fileInStmtModifiers(hir, i >>> 0), FLAGS_DEFAULT) === null
        ) {
          // `default` without `export` (1029) is still a modifier.
          const start = hir.classes[c].start;
          earlyErrorAt(self, [cx.file, start, 0], 1211, []);
        }
      }
    }
    const parentOfStmt = bound.parentOfStmt(i >>> 0);
    if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) continue;
    switch ((statement.kind as StmtKind).kind) {
      case StmtKindTag.Module:
      case StmtKindTag.Import:
      case StmtKindTag.ImportEquals:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportAssign:
      case StmtKindTag.ExportDefault:
      case StmtKindTag.ExportAsNamespace:
        break;
      default:
        continue;
    }
    const s = i >>> 0;
    const container: StatementParent = new StatementParent(
      /* isAppropriateContext */ false,
      top.module,
      top.isAmbientModule,
      top.isAugmentation,
      top.isTopLevel,
      hir.isAmbient(hir.parent(hir.node<StmtId>(s, stmtIdToNode))),
    );
    modulesStatement(self, cx, s, container);
  }
}

/** `resolveAlias(alias)`, limited to its side effects: it also resolves each alias on the way to the target. */
export function noteAliasLookedUp(self: Checker, alias: Sym): void {
  "use cold";
  const isDiscarded = self.serializationLevel >= MAX_SERIALIZATION_LEVEL;
  while (self.task.file === alias.file && (self.files.flags(alias) & SYM_FLAGS_ALIAS) !== 0) {
    if (self.aliasesLookedUp.find(alias) !== null) break;
    self.aliasesLookedUp.insert(alias, isDiscarded);
    const next = self.files.aliasLinks(alias).immediateTarget;
    if (next === null) break;
    alias = next as Sym;
  }
}

/**
 * True if something other than the check of its declaration resolves the alias `sym`, which the file declares: a
 * reference in the file that's checked, or `getNamedMembers` of `typeof globalThis`.
 */
function modulesAliasIsUsed(self: Checker, cx: Pinned<Cx>, sym: Sym): boolean {
  const equals = self.aliasesLookedUp.lookUp(sym);
  if (equals !== undefined && equals === false) return true;
  const hir = checkerHir(self, cx.file);
  const bound = checkerBound(self, cx.file);
  const files = self.files;
  const alias = files.symbol(sym).name;
  const all = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  // `checkGrammarModuleElementContext` stops the check of any other.
  const exprs = hir.exprs;
  const count = exprs.length;
  let found: boolean = false;
  for (let item = 0; item < count; item++) {
    const e = exprs[item];
    const holds =
      symbolIdIsSome(bound.symbolOfExpr(item)) &&
      files.sym(cx.file, bound.symbolOfExpr(item)).equals(sym) &&
      bound.parentOfExpr(item).kind !== ParentKind.None;
    if (holds && !isNeverChecked(self, e.pos)) {
      found = true;
      break;
    }
  }
  let holds = found;
  if (!holds) {
    const types = hir.types;
    let holds2: boolean = false;
    for (let item = 0; item < types.length; item++) {
      const node = types[item];
      const kind = node.kind;
      if (kind.kind === TypeNodeKindTag.Ref || kind.kind === TypeNodeKindTag.Typeof) {
        const name = kind.name;
        if (!name.isEmpty() && !isNeverChecked(self, node.pos)) {
          const from = bound.typeScope[item];
          const name2 = hir.names[name.at(0)].text;
          if (name2 === alias && scopeIdIsSome(from) && files.resolveName(cx.file, from, name2, all)?.equals(sym) === true) {
            holds2 = true;
            break;
          }
        }
      }
    }
    holds = holds2;
  }
  let holds2 = holds;
  if (!holds2) {
    const list = hir.importEquals;
    const importEqualss: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
    let holds: boolean = false;
    for (let item = 0; item < importEqualss.length; item++) {
      const import_ = importEqualss[item];
      const target = import_.target;
      if (target.kind === ImportEqualsTargetKind.Entity) {
        const names = target.value;
        if (!names.isEmpty() && isInAppropriateContext(bound, import_.stmt)) {
          const list = bound.importEqualsScope;
          const from = (list !== null ? list.all() : [])[item];
          const name = hir.names[names.at(0)].text;
          if (name === alias && scopeIdIsSome(from) && files.resolveName(cx.file, from, name, all)?.equals(sym) === true) {
            holds = true;
            break;
          }
        }
      }
    }
    holds2 = holds;
  }
  let holds3 = holds2;
  if (!holds3) {
    const exports = hir.exports;
    let holds: boolean = false;
    for (let item = 0; item < exports.length; item++) {
      const export_ = exports[item];
      if (!export_.hasModuleSpecifier && isInAppropriateContext(bound, export_.stmt)) {
        const from = export_.items.start;
        const end = (export_.items.start + export_.items.len) >>> 0;
        let holds2: boolean = false;
        for (let i = from; i < end; i++) {
          const boundFrom = bound.exportScope[item];
          const name = hir.exportSpecs[exportSpecIdFrom(i)].local;
          if (name === alias && scopeIdIsSome(boundFrom) && files.resolveName(cx.file, boundFrom, name, all)?.equals(sym) === true) {
            holds2 = true;
            break;
          }
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
    }
    holds3 = holds;
  }
  return (
    holds3 || (cx.isGlobalSourceFile && files.globals.get(alias)?.equals(sym) === true && modulesResolvesMembersOfGlobalThis(self, cx))
  );
}

/**
 * True if the members of `typeof globalThis` are resolved by the time the file's diagnostics are collected.
 * `getNamedMembers` calls `symbolIsValue` on every global, which resolves the aliases among them. The default
 * library isn't checked here. In tsgo its check resolves them: `DecoratorMetadata` relates `typeof globalThis` to
 * an object type.
 */
function modulesResolvesMembersOfGlobalThis(self: Checker, cx: Pinned<Cx>): boolean {
  const files = self.files;
  const name = atoms(self).lookup(letters("DecoratorMetadata"));
  const alias = name !== null ? files.global(name, SYM_FLAGS_TYPE_ALIAS) : null;
  let holds: boolean;
  if (alias !== null) {
    const declarations = files.declsOf(alias);
    holds = listDeref<[FileId, Decl]>(declarations).some(([of]) => {
      return files.module(of).isLib && isCheckedNoLaterThan(self, of, cx.file);
    });
  } else {
    holds = false;
  }
  return holds;
}

/** True if the file contains `name` after a dot, the syntax for accessing a namespace export: `N.name`. */
function modulesFollowsADotSomewhere(self: Checker, cx: Pinned<Cx>, name: SemaAtom): boolean {
  const hir = checkerHir(self, cx.file);
  const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, hir.exprs.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: boolean = false;
  for (let item = from; item < end; item++) {
    const kind = fileInCheckedKind(hir, item);
    if (kind.kind === ExprKindTag.Dot && kind.name === name) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const found2 = hir.types.some(item => {
    const kind = item.kind;
    if (kind.kind === TypeNodeKindTag.Ref || kind.kind === TypeNodeKindTag.Typeof) {
      const names = kind.name;
      const from2 = 1 as usize;
      const range = names.range();
      const names2 = hir.names;
      const [rangeFrom, to] = range;
      const from3 = rangeFrom + from2;
      return anyFrom(from3, to, i => names2[i].text === name);
    }
    if (kind.kind === TypeNodeKindTag.Import) {
      const names = kind.name;
      const from2 = 0 as usize;
      const range = names.range();
      const names2 = hir.names;
      const [rangeFrom, to] = range;
      const from3 = rangeFrom + from2;
      return anyFrom(from3, to, i => names2[i].text === name);
    }
    return false;
  });
  if (found2) return true;
  const list = hir.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  let holds: boolean = false;
  for (const item of all) {
    const target = item.target;
    let holds2: boolean = false;
    if (target.kind === ImportEqualsTargetKind.Entity) {
      const names = target.value;
      const from2 = 1 as usize;
      const range = names.range();
      const names2 = hir.names;
      const [rangeFrom, to] = range;
      const from3 = rangeFrom + from2;
      if (anyFrom(from3, to, i => names2[i].text === name)) holds2 = true;
    }
    if (holds2) {
      holds = true;
      break;
    }
  }
  return holds;
}

/**
 * True if a file that's checked no later than this one has `import { name } from` or `export { name } from` the
 * file or the ambient module `container`, with `isRequested(name)`. `checkAliasSymbol` resolves such an alias all
 * the way, through the aliases that the module exports, and reports what that finds, in whichever file.
 */
function modulesIsImportedByName(
  self: Checker,
  cx: Pinned<Cx>,
  container: StatementParent,
  isRequested: (a: SemaAtom) => boolean,
): boolean {
  const isModule = moduleIdIsNone(container.module) ? cx.isModule : container.isAmbientModule && !container.isAugmentation;
  if (!isModule) return false;
  const files = self.files;
  let module: SymbolId;
  if (moduleIdIsNone(container.module)) {
    module = checkerBound(self, cx.file).fileSymbol;
  } else {
    const list = checkerBound(self, cx.file).moduleSymbol;
    module = (list !== null ? list.all() : [])[container.module];
  }
  const filesModule: Sym | null = files.sym(cx.file, module);
  const until = files.rankOfFile(cx.file);
  const all = files.order;
  const count = Math.min(all.length, saturatingAddUsize(until, 1));
  let found: boolean = false;
  for (let i = 0; i < count; i++) {
    const other = all[i];
    // The tree of any other file may be gone.
    const hasTree = other === cx.file || files.module(other).importsFromUnresolvedReexports;
    if (!(!hasTree || !isCheckedNoLaterThan(self, other, cx.file))) {
      const hir = checkerHir(self, other);
      const imports = hir.imports;
      let holds: boolean = false;
      for (const import2 of imports) {
        const from = import2.named.start;
        const end = (import2.named.start + import2.named.len) >>> 0;
        if (anyFrom(from, end, i2 => isRequested(hir.importSpecs[importSpecIdFrom(i2)].imported))) {
          const moduleOfSpecifier: Sym | null = files.moduleOfSpecifier(other, import2.spec);
          if (
            moduleOfSpecifier === null || filesModule === null
              ? moduleOfSpecifier === null && filesModule === null
              : moduleOfSpecifier.equals(filesModule)
          ) {
            holds = true;
            break;
          }
        }
      }
      let holds2 = holds;
      if (!holds2) {
        const exports = hir.exports;
        let holds: boolean = false;
        for (const export2 of exports) {
          const from = export2.items.start;
          const end = (export2.items.start + export2.items.len) >>> 0;
          if (anyFrom(from, end, i2 => isRequested(hir.exportSpecs[exportSpecIdFrom(i2)].local))) {
            const moduleOfSpecifier: Sym | null = files.moduleOfSpecifier(other, export2.spec);
            if (
              moduleOfSpecifier === null || filesModule === null
                ? moduleOfSpecifier === null && filesModule === null
                : moduleOfSpecifier.equals(filesModule)
            ) {
              holds = true;
              break;
            }
          }
        }
        holds2 = holds;
      }
      if (holds2) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** `checkImportDeclaration` */
function modulesImport(self: Checker, cx: Pinned<Cx>, s: StmtId, i: ImportId, container: StatementParent): void {
  const hir = checkerHir(self, cx.file);
  const files = self.files;
  const import_ = hir.imports[i];
  const pos = hir.stmts[s].start;
  const contextError = cx.isJs ? 1473 : 1232;
  // An `@import` tag is a comment.
  const class_ = diagnosticClassEarlyErrorIf(!fileInIsInJsdoc(hir, pos), DiagnosticClass.TypeScriptGrammar);
  if (checkGrammarModuleElementContext(self, cx, s, container, contextError, class_)) {
    modulesResolveAliasesOfImportIfUsed(self, cx, i);
    return;
  }
  if (modulesIsInValidPosition(self, cx, s, import_.spec, false, container) && !checkGrammarImportClause(self, cx, i)) {
    const isAmbient = modulesIsAmbient(self, cx, s, container);
    const isMissing = modulesModuleIsMissing(self, cx, s, import_.spec, container);
    checkImportBinding(self, cx, { kind: DeclKind.ImportDefault, value: i }, import_.default_, isAmbient);
    checkImportBinding(self, cx, { kind: DeclKind.ImportNamespace, value: i }, import_.namespace, isAmbient);
    // The names in braces are checked once the module is resolved.
    const from = import_.named.start;
    const end = (import_.named.start + import_.named.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const s = importSpecIdFrom(i2);
      if (isMissing) continue;
      checkImportBinding(self, cx, { kind: DeclKind.ImportSpec, value: s }, hir.importSpecs[s].local, isAmbient);
      // `checkModuleExportName` for the name before `as`.
      if (hir.importSpecs[s].importedPos !== hir.importSpecs[s].pos) modulesModuleExportName(self, cx, hir.importSpecs[s].importedPos);
    }
    // 1543: `isOnlyImportableAsDefault`, `hasTypeJsonImportAttribute`
    if (!import_.typeOnly) {
      const module = moduleOptions(self, cx.file).module;
      if (module >= ModuleKind.Node18 && module <= ModuleKind.NodeNext) {
        const specifierUse = cx.specifier(pos, import_.spec);
        if (specifierUse !== null && specifierUse.kind !== SpecifierKind.SideEffect) {
          const module = resolveExternalModuleNameIgnoringErrors(self, cx.file, import_.spec, files.modeOfImport(cx.file, import_.mode));
          if (module !== null && files.isOnlyImportableAsDefault<FileId>(cx.file, module)) {
            const getImportAttributes = modulesGetImportAttributes(self, cx.file, hir.stmts[s].loc);
            let holds: boolean;
            if (getImportAttributes !== null) {
              const attributes = getImportAttributes[2];
              const fromStart = attributes.start;
              const end = (attributes.start + attributes.len) >>> 0;
              let found: boolean = false;
              for (let i2 = fromStart; i2 < end; i2++) {
                const it = hir.props[propIdFrom(i2)];
                const atom = propKeyName(it.key);
                const bytes = atom !== null ? atoms(self).bytes(atom) : null;
                if (bytes !== null && isText(bytes, "type")) {
                  const stringLiteralLike = modulesStringLiteralLike(self, cx.file, it.value);
                  if (stringLiteralLike !== null && isText(atoms(self).bytes(stringLiteralLike[0]), "json")) {
                    found = true;
                    break;
                  }
                }
              }
              holds = found;
            } else {
              holds = false;
            }
            if (!holds) {
              errorAt(self, [cx.file, specifierUse.pos, 0], 1543, [
                { kind: ArgKind.Bytes, value: moduleKindName(moduleOptions(self, cx.file).module) },
              ]);
            }
          }
        }
      }
    }
  } else {
    modulesResolveAliasesOfImportIfUsed(self, cx, i);
  }
  checkImportAttributes(self, cx, s, import_.spec, import_.typeOnly);
}

/** Runs `modulesResolveAliasIfUsed` for the names that the import `i` declares. */
function modulesResolveAliasesOfImportIfUsed(checker: Checker, cx: Pinned<Cx>, i: ImportId): void {
  modulesResolveAliasIfUsed(checker, cx, { kind: DeclKind.ImportDefault, value: i });
  modulesResolveAliasIfUsed(checker, cx, { kind: DeclKind.ImportNamespace, value: i });
  const self = checkerHir(checker, cx.file).imports[i].named;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i2 = from; i2 < end; i2++) {
    const specifier = importSpecIdFrom(i2);
    modulesResolveAliasIfUsed(checker, cx, { kind: DeclKind.ImportSpec, value: specifier });
  }
}

/** `checkGrammarImportClause` */
function checkGrammarImportClause(self: Checker, cx: Pinned<Cx>, i: ImportId): boolean {
  const grammarError = grammarErrorOfImportClause(self, cx.file, i);
  if (grammarError === null) return false;
  const [at, code] = grammarError;
  if (cx.grammar) errorAt(self, at, code, []);
  return cx.grammar;
}

/** The code `checkGrammarImportClause` passes to `grammarErrorOnNode`, and where. */
export function grammarErrorOfImportClause(self: Checker, file: FileId, i: ImportId): [[FileId, u32, u32], u32] | null {
  const hir = checkerHir(self, file);
  const import_ = hir.imports[i];
  const { clauseStart: clause, clauseEnd: clause2 } = import_;
  let code: u32;
  if (import_.typeOnly) {
    const hasNamedBindings = atomIsSome(import_.namespace) || import_.hasNamedImports;
    if (atomIsNone(import_.default_) || !hasNamedBindings || fileInIsInJsdoc(hir, import_.clauseStart)) {
      // `checkGrammarTypeOnlyNamedImportsOrExports`
      const from = import_.named.start;
      const end = (import_.named.start + import_.named.len) >>> 0;
      let specifier: u32 | null = null;
      for (let i2 = from; i2 < end; i2++) {
        const item = importSpecIdFrom(i2);
        if (hir.importSpecs[item].typeOnly) {
          specifier = item;
          break;
        }
      }
      if (specifier === null) return null;
      return [[file, hir.importSpecs[specifier].start, 0], 2206];
    }
    code = 1363;
  } else {
    if (!import_.isDeferred) return null;
    if (atomIsSome(import_.default_)) {
      code = 18058;
    } else if (import_.hasNamedImports) {
      code = 18059;
    } else {
      if (
        !checkerIsInCompileBuild(self, file) &&
        holdsFor(moduleOptions(self, file).module, module => !(module === ModuleKind.EsNext || module === ModuleKind.Preserve))
      ) {
        code = 18060;
      } else {
        return null;
      }
    }
  }
  return [[file, clause, clause2], code];
}

/** `checkImportBinding` for the declaration `decl` of `name`, except for `checkModuleExportName`. */
function checkImportBinding(self: Checker, cx: Pinned<Cx>, decl: Decl, name: SemaAtom, isAmbient: boolean): void {
  "use inline";
  checkCollisionsForDeclarationName<Decl>(self, cx.file, decl, name, declToNode);
  checkAliasSymbol(self, cx.file, cx.aliases, decl, isAmbient);
}

/**
 * `resolveExternalModuleName(usage, usage, true /*ignoreErrors* /)` for the specifier `spec` in `file`. Without an
 * `errorNode` there's no `resolutionDiagnostic`, so a file that only needs `allowArbitraryExtensions` is found, if
 * the program has it for another reason.
 */
function resolveExternalModuleNameIgnoringErrors(self: Checker, file: FileId, spec: SemaAtom, mode: ResolutionMode): Sym | null {
  const files = self.files;
  const importing = self.files.module(file);
  const ambientModule = files.tryFindAmbientModule(spec);
  if (ambientModule !== null) return ambientModule;
  const list = importing.arbitraryExtensionImports;
  const all: Lasting<[u32, ResolutionMode][]> = list !== null ? list.all() : [];
  const x = positionFrom(0, all.length, i => {
    const item = all[i];
    return item[0] === spec && item[1] === mode;
  });
  if (x !== null) {
    const list = importing.arbitraryExtensionFiles;
    const resolvedFileName = (list !== null ? list.all() : [])[x];
    const resolvedFileName2 = pinned(Buf.of(atoms(self).bytes(resolvedFileName)));
    const sourceFile = files.byPath.get(normalizePath(resolvedFileName2).bytes());
    if (sourceFile !== null) {
      if (files.module(sourceFile).isModule()) return files.fileSymbol(sourceFile);
    }
  }
  return files.moduleOfSpecifierAs(file, spec, mode);
}

/** `checkImportEqualsDeclaration` */
function modulesImportEquals(self: Checker, cx: Pinned<Cx>, s: StmtId, i: ImportEqualsId, container: StatementParent): void {
  const hir = checkerHir(self, cx.file);
  const bound = checkerBound(self, cx.file);
  const files = self.files;
  const list = hir.importEquals;
  const import_ = (list !== null ? list.all() : [])[i];
  const decl: Decl = { kind: DeclKind.ImportEquals, value: i };
  const contextError = cx.isJs ? 1473 : 1232;
  if (checkGrammarModuleElementContext(self, cx, s, container, contextError, DiagnosticClass.TypeScriptGrammar)) {
    modulesResolveAliasIfUsed(self, cx, decl);
    const symbol = cx.aliases.get(decl);
    if (symbol !== null && files.resolveAlias(symbol) === null) modulesMarkAliasSymbolAsReferenced(self, cx, i);
    return;
  }
  const isAmbient = container.isAmbient || (import_.flags & FLAGS_AMBIENT) !== 0;
  const target2 = import_.target;
  if (target2.kind === ImportEqualsTargetKind.Require) {
    const spec = target2.value;
    if (modulesIsInValidPosition(self, cx, s, spec, false, container)) {
      checkImportBinding(self, cx, decl, import_.name, isAmbient);
      modulesModuleIsMissing(self, cx, s, spec, container);
      const module = moduleOptions(self, cx.file).module;
      if (module >= ModuleKind.Es2015 && module <= ModuleKind.EsNext && (import_.flags & FLAGS_TYPE_ONLY) === 0 && !isAmbient) {
        grammarErrorOnNode<StmtId>(self, cx.file, s, 1202, [], stmtIdToNode);
      }
    } else if ((import_.flags & FLAGS_EXPORT) !== 0 && modulesFollowsADotSomewhere(self, cx, import_.name)) {
      modulesModuleIsMissing(self, cx, s, spec, container);
    } else {
      modulesResolveAliasIfUsed(self, cx, decl);
    }
    return;
  }
  const names = target2.value;
  checkImportBinding(self, cx, decl, import_.name, isAmbient);
  if ((import_.flags & FLAGS_TYPE_ONLY) !== 0) grammarErrorOnNode<StmtId>(self, cx.file, s, 1392, [], stmtIdToNode);
  const target = getSymbolOfPartOfRightHandSideOfImportEquals(self, cx.file, i, names);
  if (target === null) {
    modulesMarkAliasSymbolAsReferenced(self, cx, i);
    return;
  }
  const importEqualsScope = bound.importEqualsScope;
  const scope = (importEqualsScope !== null ? importEqualsScope.all() : [])[i];
  const first = hir.names[names.at(0)];
  const flags = files.symbolFlags(target);
  if (flags === 0x7fffffff) return;
  if ((flags & SYM_FLAGS_VALUE) !== 0) {
    // As a value, the first name may resolve to a declaration in a nearer scope that isn't a namespace.
    const expected = SYM_FLAGS_VALUE | SYM_FLAGS_NAMESPACE;
    const result = files.resolveName(cx.file, scope, first.text, expected);
    if (result !== null) {
      const moduleName = hir.node<NameId>(names.at(0), nameIdToNode);
      onSuccessfullyResolvedSymbol(self, cx.file, moduleName, scope, result, expected);
    }
    const nearest = result !== null ? files.resolveAliasAs(result, expected) : null;
    if (nearest !== null && (files.flags(nearest) & SYM_FLAGS_NAMESPACE) === 0) {
      errorAt(self, [cx.file, first.pos(), 0], 2437, [{ kind: ArgKind.Atom, value: first.text }]);
    }
  }
  if ((flags & SYM_FLAGS_TYPE) !== 0) checkTypeNameIsReserved<StmtId>(self, cx.file, s, import_.name, 2438, stmtIdToNode);
}

/**
 * `getSymbolOfPartOfRightHandSideOfImportEquals` for `names`, the right side of the `import i = A.B` in `file`. An
 * unqualified name is resolved as a namespace.
 */
function getSymbolOfPartOfRightHandSideOfImportEquals(self: Checker, file: FileId, i: ImportEqualsId, names: Span<NameId>): Sym | null {
  const list = checkerBound(self, file).importEqualsScope;
  const scope = (list !== null ? list.all() : [])[i];
  if (scopeIdIsNone(scope) || names.isEmpty()) return null;
  const meaning = names.len === 1 ? SYM_FLAGS_NAMESPACE : SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  return resolveEntityName(self, file, scope, names, meaning, false);
}

/**
 * `markAliasSymbolAsReferenced` for the `import i = A.B`, whose target is `unknownSymbol`.
 * `getSymbolFlags(unknownSymbol)` has `Value`, so the first name of an alias that isn't elided is also resolved as
 * a value.
 */
function modulesMarkAliasSymbolAsReferenced(self: Checker, cx: Pinned<Cx>, i: ImportEqualsId): void {
  const hir = checkerHir(self, cx.file);
  const files = self.files;
  const list = checkerBound(self, cx.file).importEqualsScope;
  const scope = (list !== null ? list.all() : [])[i];
  const importEquals = hir.importEquals;
  const importEqualsTarget = (importEquals !== null ? importEquals.all() : [])[i].target;
  if (importEqualsTarget.kind !== ImportEqualsTargetKind.Entity) return;
  const names = importEqualsTarget.value;
  if (scopeIdIsNone(scope) || names.isEmpty()) return;
  const name = hir.names[names.at(0)].text;
  // `canCollectSymbolAliasAccessibilityData`
  if (name === empty || moduleOptions(self, cx.file).verbatimModuleSyntax) return;
  const room = pinned(new Vec<u32>());
  if (!modulesIsMarkedAsReferenced(self, cx.file, cx.aliases, i, room)) return;
  // `markIdentifierAliasReferenced`: `getResolvedSymbol`
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  const location = hir.node<NameId>(names.at(0), nameIdToNode);
  const result = files.resolveName(cx.file, scope, name, meaning);
  if (result !== null) {
    onSuccessfullyResolvedSymbol(self, cx.file, location, scope, result, meaning);
    return;
  }
  const message = getCannotFindNameDiagnosticForName(self, cx.file, location, name);
  onFailedToResolveSymbol(self, cx.file, location, scope, name, meaning, message);
}

/**
 * `aliasSymbolLinks.referenced` of the `import i = A.B`, whose target is `unknownSymbol`: true if
 * `markAliasSymbolAsReferenced` is called for it. `seen` has the imports already visited. `aliases` is
 * `symbolsOfAliasDeclarations(file)`.
 */
export function modulesIsMarkedAsReferenced(
  self: Checker,
  file: FileId,
  aliases: Pinned<HashMap<Decl, Sym, typeof OfBindDecl>>,
  i: ImportEqualsId,
  seen: Pinned<Vec<ImportEqualsId>>,
): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const list = hir.importEquals;
  const import_ = (list !== null ? list.all() : [])[i];
  const importEqualsScope = bound.importEqualsScope;
  const scope = (importEqualsScope !== null ? importEqualsScope.all() : [])[i];
  seen.push(i);
  // `markLinkedReferences` skips it where nothing is emitted.
  if ((import_.flags & FLAGS_AMBIENT) !== 0) return false;
  // Another file may name it.
  const sym: Sym | null = aliases.get({ kind: DeclKind.ImportEquals, value: i });
  const isGlobal = sym !== null && files.globals.get(import_.name)?.equals(sym) === true;
  // `markImportEqualsAliasReferenced`, `markExportSpecifierAliasReferenced`, `markIdentifierAliasReferenced`
  const isExported = (import_.flags & FLAGS_EXPORT) !== 0;
  let holds: boolean = isExported && isInAppropriateContext(bound, import_.stmt);
  if (!holds) {
    const all = hir.exports;
    let found: boolean = false;
    for (let item = 0; item < all.length; item++) {
      const export_ = all[item];
      let holds: boolean =
        !export_.hasModuleSpecifier &&
        !export_.typeOnly &&
        bound.exportScope[item] === scope &&
        isInAppropriateContext(bound, export_.stmt);
      if (holds) {
        const from = export_.items.start;
        const end = (export_.items.start + export_.items.len) >>> 0;
        holds = anyFrom(from, end, i2 => {
          const s = exportSpecIdFrom(i2);
          return !hir.exportSpecs[s].typeOnly && hir.exportSpecs[s].local === import_.name;
        });
      }
      if (holds) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  let isReferenced2 = holds;
  if (!isReferenced2) {
    const all = bound.aliasIdents;
    let found: boolean = false;
    for (const [e] of all) {
      if (!bound.isUnchecked(e) && !bound.isInTypeQuery(e)) {
        const decl: Decl = { kind: DeclKind.ImportEquals, value: i };
        if (
          bound.symbol(bound.symbolOfExpr(e)).decls.some(other => equalsDecl(other, decl)) &&
          (isGlobal || modulesIsIdentifierChecked(self, file, e))
        ) {
          found = true;
          break;
        }
      }
    }
    isReferenced2 = found;
  }
  if (isReferenced2) return true;
  // `markAliasSymbolAsReferenced` of another `import =`: `markIdentifierAliasReferenced` for the first name of
  // its right side.
  const symbol = aliases.get({ kind: DeclKind.ImportEquals, value: i });
  if (symbol === null) return false;
  const value = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  const importEquals = hir.importEquals;
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, (importEquals !== null ? importEquals.all() : []).length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: boolean = false;
  for (let item = from; item < end; item++) {
    const other = item >>> 0;
    const list = bound.importEqualsScope;
    const from2 = (list !== null ? list.all() : [])[other];
    const importEquals = hir.importEquals;
    const x = (importEquals !== null ? importEquals.all() : [])[other].target;
    const x2 = x.kind === ImportEqualsTargetKind.Entity && !x.value.isEmpty() && hir.names[x.value.at(0)].text === import_.name;
    const holds =
      x2 &&
      !seen.all().includes(other) &&
      scopeIdIsSome(from2) &&
      files.resolveName(file, from2, import_.name, value)?.equals(symbol) === true;
    if (holds && modulesIsMarkedAsReferenced(self, file, aliases, other, seen)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * `checkModuleExportName` for the name of an import or an export at `pos`, where a string literal is allowed:
 * 18057.
 */
function modulesModuleExportName(self: Checker, cx: Pinned<Cx>, pos: u32): void {
  if (cx.grammar) {
    const module = moduleOptions(self, cx.file).module;
    if ((module === ModuleKind.Es2015 || module === ModuleKind.Es2020) && checkerHir(self, cx.file).kind !== FileKind.Declaration) {
      const end = stringEnd(cx.text, pos);
      if (end !== null) errorAt(self, [cx.file, pos, end >>> 0], 18057, []);
    }
  }
}

/** `checkExportDeclaration` for `export { .. }` */
function modulesExportNamed(self: Checker, cx: Pinned<Cx>, s: StmtId, exportId: ExportId, container: StatementParent): void {
  const hir = checkerHir(self, cx.file);
  const export_ = hir.exports[exportId];
  const contextError = cx.isJs ? 1474 : 1233;
  if (checkGrammarModuleElementContext(self, cx, s, container, contextError, DiagnosticClass.EarlyError)) {
    const from = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = exportSpecIdFrom(i);
      modulesResolveAliasIfUsed(self, cx, { kind: DeclKind.ExportSpec, value: item });
    }
    return;
  }
  if (!export_.hasModuleSpecifier || modulesIsInValidPosition(self, cx, s, export_.spec, true, container)) {
    const isAmbient = modulesIsAmbient(self, cx, s, container);
    // Without a name to resolve, nothing requests the module.
    const isMissing =
      !!export_.hasModuleSpecifier && (export_.items.isEmpty() || modulesModuleIsMissing(self, cx, s, export_.spec, container));
    // `checkExportSpecifier`: `checkModuleExportName` for both names. Without `from`, a string before `as` is a
    // 1003.
    const from = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    for (let i = from; i < end; i++) {
      const s = exportSpecIdFrom(i);
      if (export_.hasModuleSpecifier && hir.exportSpecs[s].localPos !== hir.exportSpecs[s].pos)
        modulesModuleExportName(self, cx, hir.exportSpecs[s].localPos);
      modulesModuleExportName(self, cx, hir.exportSpecs[s].pos);
    }
    // `checkExportSpecifier`: `checkAliasSymbol`
    const fromStart = export_.items.start;
    const end2 = (export_.items.start + export_.items.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const item = exportSpecIdFrom(i);
      if (isMissing) continue;
      checkAliasSymbol(self, cx.file, cx.aliases, { kind: DeclKind.ExportSpec, value: item }, isAmbient);
      if (!export_.hasModuleSpecifier) modulesExportSpecifier(self, cx, exportId, item, isAmbient);
    }
    const isInAmbientNamespace = !export_.hasModuleSpecifier && isAmbient;
    if (moduleIdIsSome(container.module) && !container.isAmbientModule && !isInAmbientNamespace) {
      const start = hir.stmts[s].start;
      errorAt(self, [cx.file, start, endOfStmt(self, cx.file, s)], 1194, []);
    }
  } else if (atomIsSome(export_.spec)) {
    // `resolveExternalModuleNameWorker` doesn't report anything for a specifier that isn't a string.
    const from = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    const mayBeUsed =
      (moduleIdIsSome(container.module) &&
        anyFrom(from, end, i => modulesFollowsADotSomewhere(self, cx, hir.exportSpecs[exportSpecIdFrom(i)].exported))) ||
      modulesIsImportedByName(self, cx, container, name => {
        const fromStart = export_.items.start;
        const end2 = (export_.items.start + export_.items.len) >>> 0;
        return anyFrom(fromStart, end2, i => hir.exportSpecs[exportSpecIdFrom(i)].exported === name);
      });
    if (mayBeUsed) modulesModuleIsMissing(self, cx, s, export_.spec, container);
    const fromStart = export_.items.start;
    const end2 = (export_.items.start + export_.items.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const item = exportSpecIdFrom(i);
      if (mayBeUsed) continue;
      modulesResolveAliasIfUsed(self, cx, { kind: DeclKind.ExportSpec, value: item });
    }
  }
  checkImportAttributes(self, cx, s, export_.spec, export_.typeOnly);
}

/**
 * False if `checkIdentifier` is only called for the identifier `e` when a query gets to it, as in the body of a
 * `with`.
 */
export function modulesIsIdentifierChecked(self: Checker, file: FileId, e: ExprId): boolean {
  // `MarkLinkedReferencesRecursively`
  if (self.files.options.emitsFirst) return true;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const pos = hir.exprs[e].pos;
  const export_ = hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), (n: Node): boolean => hir.withKind(n) === Kind.ExportAssignment);
  const data = hir.data(export_);
  const isInMisplacedExport = data.kind === NodeDataKind.Stmt && !isInAppropriateContext(bound, data.value);
  return isInMisplacedExport || !fileInIsInWith(hir, pos) || !isNeverChecked(self, pos);
}

/** `checkExportSpecifier` for the `export { a }` `x`, which has no module specifier */
function modulesExportSpecifier(self: Checker, cx: Pinned<Cx>, exportId: ExportId, s: ExportSpecId, isAmbient: boolean): void {
  const hir = checkerHir(self, cx.file);
  const files = self.files;
  const exportSpec = hir.exportSpecs[s];
  const { local: name, typeOnly } = exportSpec;
  // `checkAliasSymbol`: `resolveAlias`. `export { "a" }` isn't a name.
  const checkTarget = checkTargetOfExportSpecifier(self, cx.file, s);
  if (checkTarget === null) return;
  const [location, scope, resolved] = checkTarget;
  const all = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  const found = files.resolveName(cx.file, scope, name, (all | SYM_FLAGS_ALIAS) >>> 0);
  const isGlobal =
    found !== null &&
    (found.equals(files.undefinedSymbol) || found.equals(files.globalThisSymbol) || isFirstDeclaredInGlobalSourceFile(self, found));
  if (isGlobal) {
    // In TypeScript `bun run` drops the specifier.
    const isEarly = hir.isJs && !typeOnly && !hir.exports[exportId].typeOnly && !isAmbient;
    const reported = error<Node>(self, cx.file, location, 2661, [{ kind: ArgKind.Atom, value: name }], nodeToNode);
    reported.class_ = isEarly ? DiagnosticClass.EarlyError : DiagnosticClass.Semantic;
    return;
  }
  // `markLinkedReferences` skips it where nothing is emitted, and when exports are preserved verbatim.
  // `markIdentifierAliasReferenced`: a name that isn't elided is resolved again, as a value.
  if (
    resolved === null &&
    !isAmbient &&
    !typeOnly &&
    !hir.exports[exportId].typeOnly &&
    !moduleOptions(self, cx.file).verbatimModuleSyntax
  ) {
    const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
    const message = getCannotFindNameDiagnosticForName(self, cx.file, location, name);
    onFailedToResolveSymbol(self, cx.file, location, scope, name, meaning, message);
  }
}

/** `checkExportDeclaration` for `export * from` and `export * as alias from` */
function modulesExportStar(self: Checker, cx: Pinned<Cx>, s: StmtId, container: StatementParent): void {
  const files = self.files;
  const statement = checkerHir(self, cx.file).stmts[s];
  const { start: pos, kind: x } = statement;
  if (x.kind !== StmtKindTag.ExportStar) return;
  const { spec, alias, typeOnly: isTypeOnly, aliasPos } = x;
  // `checkExternalModuleExports` requests the file's exports, and `getExportsOfModuleWorker` resolves the module
  // of every `export *` among them. With an `export =` it visits what that resolves to instead of the file.
  const bound = checkerBound(self, cx.file);
  let none = atomIsNone(alias);
  if (none) {
    const list = bound.exportStars;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    none = all.some(x => x[0] === bound.fileSymbol && x[1] === s);
  }
  const isResolvedForFile = none && files.export(files.fileSymbol(cx.file), export_equals) === null;
  const contextError = cx.isJs ? 1474 : 1233;
  if (checkGrammarModuleElementContext(self, cx, s, container, contextError, DiagnosticClass.EarlyError)) {
    if (isResolvedForFile) modulesModuleIsMissing(self, cx, s, spec, container);
    modulesResolveAliasIfUsed(self, cx, { kind: DeclKind.ExportStarAs, value: s });
    return;
  }
  if (modulesIsInValidPosition(self, cx, s, spec, true, container)) {
    if (!modulesModuleIsMissing(self, cx, s, spec, container)) {
      const module = files.moduleOfSpecifier(cx.file, spec);
      if (module !== null) {
        // `hasExportAssignmentSymbol`
        if (files.export(module, export_equals) !== null) {
          const specifierUse = cx.specifier(pos, spec);
          if (specifierUse !== null) errorAt(self, [cx.file, specifierUse.pos, 0], 2498, [{ kind: ArgKind.Sym, value: module }]);
        } else {
          const isAmbient = modulesIsAmbient(self, cx, s, container);
          checkAliasSymbol(self, cx.file, cx.aliases, { kind: DeclKind.ExportStarAs, value: s }, isAmbient);
        }
      }
    }
    // `checkModuleExportName` for the name in `export * as name`, unless only 2498 is reported.
    if (atomIsSome(alias)) {
      const moduleOfSpecifier = files.moduleOfSpecifier(cx.file, spec);
      if (!(moduleOfSpecifier !== null && files.export(moduleOfSpecifier, export_equals) !== null)) {
        modulesModuleExportName(self, cx, aliasPos);
      }
    }
  } else if (atomIsSome(spec)) {
    // `resolveExternalModuleNameWorker` doesn't report anything for a specifier that isn't a string.
    const mayBeUsed =
      isResolvedForFile ||
      (moduleIdIsSome(container.module) && atomIsSome(alias) && modulesFollowsADotSomewhere(self, cx, alias)) ||
      modulesIsImportedByName(self, cx, container, name => atomIsNone(alias) || name === alias);
    if (mayBeUsed) modulesModuleIsMissing(self, cx, s, spec, container);
    else modulesResolveAliasIfUsed(self, cx, { kind: DeclKind.ExportStarAs, value: s });
  }
  checkImportAttributes(self, cx, s, spec, isTypeOnly);
}

/** `checkExportAssignment` */
function modulesExportAssignment(
  self: Checker,
  cx: Pinned<Cx>,
  s: StmtId,
  e: ExprId,
  isExportEquals: boolean,
  container: StatementParent,
): void {
  const hir = checkerHir(self, cx.file);
  const bound = checkerBound(self, cx.file);
  const files = self.files;
  const start = hir.stmts[s].start;
  let contextError: u32;
  let class_: DiagnosticClass;
  if (isExportEquals) {
    contextError = 1231;
    class_ = DiagnosticClass.TypeScriptGrammar;
  } else {
    contextError = 1258;
    class_ = DiagnosticClass.EarlyError;
  }
  if (checkGrammarModuleElementContext(self, cx, s, container, contextError, class_)) return;
  if (moduleIdIsSome(container.module) && !container.isAmbientModule) {
    const code = isExportEquals ? 1063 : 1319;
    errorAt(self, [cx.file, start, endOfStmt(self, cx.file, s)], code, []);
    return;
  }
  const isAmbient = modulesIsAmbient(self, cx, s, container);
  if (isAmbient && cx.grammar && exprIdIsSome(e) && !isEntityNameExpression(hir, e))
    errorAt(self, spanOfParenthesizedExpr(self, cx.file, e), 2714, []);
  // The rest only matters to a compiler that processes one file at a time.
  if (isAmbient || !moduleOptions(self, cx.file).isolatedModules) return;
  // `isIllegalExportDefaultInCJS`: nothing else is reported then.
  if (!isExportEquals && cx.verbatimCommonjs) {
    errorAt(self, [cx.file, start, endOfStmt(self, cx.file, s)], cx.esmSyntaxCode, []);
    return;
  }
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Ident) return;
  const name = kind.value;
  if (isParenthesized(hir, e)) return;
  const scope = arenaFewMapGet(bound.exprScope, e, u32Cmp);
  if (scope === null) return;
  const sym = files.resolveName(cx.file, scope, name, SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE);
  if (sym === null) return;
  const filesSym = files.exportSymbolOfValueSymbolIfExported(sym);
  const report = (c: Checker, equals: u32, default_: u32): void => {
    const code = isExportEquals ? equals : default_;
    errorAt(c, [cx.file, hir.exprs[e].pos, 0], code, [
      { kind: ArgKind.Atom, value: name },
      { kind: ArgKind.Bytes, value: isolatedModulesLikeFlagName(files) },
    ]);
  };
  const typeOnlyDeclaration = files.typeOnlyAliasDeclarationEx(filesSym);
  const typeOnly = typeOnlyDeclaration !== null ? typeOnlyDeclarationFile(typeOnlyDeclaration) : null;
  const flags = files.symbolFlags(filesSym);
  if (cx.isVerbatim) {
    if ((flags & SYM_FLAGS_VALUE) === 0) report(self, 1282, 1284);
    else if (typeOnly !== null) report(self, 1283, 1285);
  }
  const own = files.flags(filesSym);
  if ((own & SYM_FLAGS_VALUE) === 0) {
    const nonLocalFlags = files.symbolFlagsEx(filesSym, false, true);
    if (
      (own & SYM_FLAGS_ALIAS) !== 0 &&
      (nonLocalFlags & SYM_FLAGS_TYPE) !== 0 &&
      (nonLocalFlags & SYM_FLAGS_VALUE) === 0 &&
      typeOnly !== cx.file
    ) {
      report(self, 1291, 1292);
      return;
    }
    if (typeOnly !== null && typeOnly !== cx.file) {
      const related = pinned(typeOnlyDeclarationRelated(self, filesSym, atomText(self, name)));
      report(self, 1289, 1290);
      const last = self.reported.length - 1;
      if (self.reported.length === 0) unreachable();
      const reported = self.reported.room[last];
      reported.relatedInformation.add(related.all());
    }
  }
}

/** `getSuggestedSymbolForNonexistentSymbol` resolves the exports of `file` that are aliases. */
export function noteLookAtExportEquals(self: Checker, file: FileId): void {
  "use inline";
  if (self.task.file === file && self.discardsErrorsOfExportEquals === null) {
    const isDiscarded = self.serializationLevel >= MAX_SERIALIZATION_LEVEL;
    self.discardsErrorsOfExportEquals = isDiscarded;
  }
}

/**
 * `checkExternalModuleExports` resolves the `export =` of the file, and `getTargetOfAliasLikeExpression` checks a class
 * expression and a path that doesn't resolve. `checkExportAssignment` doesn't get to them if the statement `s` is
 * misplaced. `e` is its expression.
 */
export function isCheckedToResolveExportEquals(self: Checker, file: FileId, s: StmtId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const files = self.files;
  const kind = hir.exprs[e].kind;
  let isClass: boolean;
  if (kind.kind === ExprKindTag.Class) {
    isClass = true;
  } else if (kind.kind === ExprKindTag.Dot) {
    isClass = false;
  } else {
    return false;
  }
  if (hir.stmts[s].kind.kind !== StmtKindTag.ExportAssign) return false;
  const sym = files.export(files.fileSymbol(file), export_equals);
  if (sym === null) return false;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  let holds: boolean;
  done: {
    if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ExportExpr) {
      const of = declarationOfAliasSymbol[0];
      const at = getValueOfDecl(declarationOfAliasSymbol[1]);
      if (of === file && at === s) {
        holds = true;
        break done;
      }
    }
    holds = false;
  }
  return holds && (isClass || (isEntityNameExpression(hir, e) && files.resolveAlias(sym) === null));
}

/**
 * True if an import resolves the `export =` of `file` before `checkDeferredNodes` of `file`: the file itself has that
 * import, or a file that's checked earlier, which is in an import cycle with it then. `null` if the type of something
 * that they import may do it.
 */
export function isExportEqualsResolvedByImport(self: Checker, file: FileId): boolean | null {
  "use inline";
  return isExportEqualsResolvedByImportOf(self, file, (given: FileId): boolean => true);
}

/** `isExportEqualsResolvedByImport`, by an import of a file that `isIncluded`. */
function isExportEqualsResolvedByImportOf(checker: Checker, file: FileId, isIncluded: (a: FileId) => boolean): boolean | null {
  const files = checker.files;
  const components = files.components;
  let component2: ComponentsComponent | null;
  if (file < components.ofFile.length) {
    const at = components.ofFile[file];
    component2 = at < components.all.length ? components.all[at] : null;
  } else {
    component2 = null;
  }
  const component: Lasting<FileId[]> = component2 !== null ? component2.files : [file];
  const this_ = files.fileSymbol(file);
  let found: boolean = false;
  for (const item of component) {
    if (!(isIncluded(item) && isCheckedNoLaterThan(checker, item, file))) continue;
    const seen = new SeenAliases();
    const all = checkerHir(checker, item).specifierUses;
    let holds: boolean = false;
    for (const item2 of all) {
      const kind = item2.kind;
      if (!(kind === SpecifierKind.Import || kind === SpecifierKind.SideEffect)) {
        const it = files.moduleOfSpecifier(item, item2.spec);
        if (
          it !== null &&
          (it.equals(this_) || ((item2.kind as SpecifierKind) === SpecifierKind.ImportCall && exportsLeadToFile(checker, it, file, seen)))
        ) {
          holds = true;
          break;
        }
      }
    }
    let holds2: boolean = holds;
    if (!holds2) {
      const self = symbolsOfAliasDeclarations(checker, item);
      const decls = self.rows.keys.all();
      const syms = self.rows.values.all();
      const count = Math.min(decls.length, syms.length);
      holds2 = anyFrom(0, count, i => {
        const decl = decls[i];
        const sym = syms[i];
        return isAliasChecked(checker, item, decl) && aliasLeadsToFile(checker, item, decl, sym, file, seen);
      });
    }
    if (holds2) {
      found = true;
      break;
    }
  }
  if (found) return true;
  // The files whose declarations may have a type that resolves it.
  const ofTypes = pinned(new Vec<u32>());
  for (const item of component) {
    const seen = new SeenAliases();
    const specifierUses = checkerHir(checker, item).specifierUses;
    let holds: boolean = false;
    for (const specifierUse of specifierUses) {
      const kind = specifierUse.kind as SpecifierKind;
      if (!(kind === SpecifierKind.Import || kind === SpecifierKind.SideEffect)) {
        const it = files.moduleOfSpecifier(item, specifierUse.spec);
        if (
          it !== null &&
          (it.equals(this_) ||
            ((specifierUse.kind as SpecifierKind) === SpecifierKind.ImportCall && exportsLeadToFile(checker, it, file, seen)))
        ) {
          holds = true;
          break;
        }
      }
    }
    let holds2: boolean = holds;
    if (!holds2) {
      const self = symbolsOfAliasDeclarations(checker, item);
      const decls = self.rows.keys.all();
      const syms = self.rows.values.all();
      const count = Math.min(decls.length, syms.length);
      holds2 = anyFrom(0, count, i => {
        const decl = decls[i];
        const sym = syms[i];
        return isAliasChecked(checker, item, decl) && aliasLeadsToFile(checker, item, decl, sym, file, seen);
      });
    }
    if (!holds2) continue;
    ofTypes.push(item);
  }
  if (ofTypes.length === 0) return false;
  for (;;) {
    const count = ofTypes.length;
    for (const of of component) {
      if (!ofTypes.all().includes(of)) {
        const ofTypes2: Lasting<FileId[]> = ofTypes.all();
        const specifierUses = checkerHir(checker, of).specifierUses;
        let holds: boolean = false;
        for (const specifierUse of specifierUses) {
          const kind = specifierUse.kind;
          if (!(kind === SpecifierKind.Import || kind === SpecifierKind.SideEffect)) {
            const it = files.moduleOfSpecifier(of, specifierUse.spec);
            if (it !== null && it.file !== of && ofTypes2.includes(it.file)) {
              holds = true;
              break;
            }
          }
        }
        let holds2: boolean = holds;
        if (!holds2) {
          const self = symbolsOfAliasDeclarations(checker, of);
          const decls = self.rows.keys.all();
          const syms = self.rows.values.all();
          const count = Math.min(decls.length, syms.length);
          let holds: boolean = false;
          for (let i = 0; i < count; i++) {
            const it: Sym | null = files.aliasLinks(syms[i]).aliasTarget;
            if (it !== null && it.file !== of && ofTypes2.includes(it.file)) {
              holds = true;
              break;
            }
          }
          holds2 = holds;
        }
        if (holds2) ofTypes.push(of);
      }
    }
    if (ofTypes.length === count) break;
  }
  let holds: boolean = false;
  for (const item of component) {
    if (!(isIncluded(item) && isCheckedNoLaterThan(checker, item, file))) continue;
    const ofTypes2: Lasting<FileId[]> = ofTypes.all();
    const specifierUses = checkerHir(checker, item).specifierUses;
    let holds2: boolean = false;
    for (const specifierUse of specifierUses) {
      const kind = specifierUse.kind as SpecifierKind;
      if (!(kind === SpecifierKind.Import || kind === SpecifierKind.SideEffect)) {
        const it = files.moduleOfSpecifier(item, specifierUse.spec);
        if (it !== null && it.file !== item && ofTypes2.includes(it.file)) {
          holds2 = true;
          break;
        }
      }
    }
    let holds3 = holds2;
    if (!holds3) {
      const self = symbolsOfAliasDeclarations(checker, item);
      const decls = self.rows.keys.all();
      const syms = self.rows.values.all();
      const count = Math.min(decls.length, syms.length);
      let holds: boolean = false;
      for (let i = 0; i < count; i++) {
        const it: Sym | null = files.aliasLinks(syms[i]).aliasTarget;
        if (it !== null && it.file !== item && ofTypes2.includes(it.file)) {
          holds = true;
          break;
        }
      }
      holds3 = holds;
    }
    if (holds3) {
      holds = true;
      break;
    }
  }
  if (holds) return null;
  return false;
}

/**
 * `GetImportAttributes` for the declaration or the import type at `within`: the position of `with`, and the
 * attributes as the parser stores them, an `ExprKind.Object`.
 */
function modulesGetImportAttributes(self: Checker, file: FileId, within: TextRange): [u32, ExprId, Span<PropId>] | null {
  const hir = checkerHir(self, file);
  const list = hir.importAttributes;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  const found: [u32, u32] | null =
    all.find(([x]) => {
      return x >= within.pos && x < within.end;
    }) ?? null;
  if (found === null) return null;
  const [keyword, object] = found;
  const kind = hir.exprs[object].kind;
  if (kind.kind === ExprKindTag.Object) {
    const attributes = kind.value;
    return [keyword, object, attributes];
  }
  return null;
}

/** `IsStringLiteralLike`: the text of `e`, and whether it's `IsStringLiteral`. */
function modulesStringLiteralLike(self: Checker, file: FileId, e: ExprId): [SemaAtom, boolean] | null {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  let text: SemaAtom;
  if (kind.kind === ExprKindTag.String) {
    text = kind.value;
  } else {
    if (kind.kind === ExprKindTag.Template && kind.exprs.isEmpty()) text = fileInIdAt(hir, fileInTemplateTexts(hir, kind.exprs), 0);
    else return null;
  }
  // Parentheses make it another kind of node. A template without substitutions may be lowered to a `String`.
  const all = cowDeref_U8s(hir.text);
  const at = startOf(self, file, e);
  if (at >= all.length) return null;
  const item = all[at];
  if (item === ch('"') || item === ch("'")) return [text, true];
  if (item === ch("`")) return [text, false];
  return null;
}

/** `IsStringLiteralLike(declaration.ModuleSpecifier())` for the declaration `s`, whose module specifier is `spec`. */
function modulesSpecifierIsStringLike(self: Checker, file: FileId, s: StmtId, spec: SemaAtom): boolean {
  const hir = checkerHir(self, file);
  const within = hir.stmts[s].loc;
  const list = hir.specifierExpressions;
  const all: Lasting<u32[]> = list !== null ? list.all() : [];
  const found: u32 | null =
    all.find(item => {
      const pos = hir.exprs[item].pos;
      return pos >= within.pos && pos < within.end;
    }) ?? null;
  if (found !== null) return modulesStringLiteralLike(self, file, found) !== null;
  return atomIsSome(spec);
}

/** `checkImportAttributes` for the declaration `s`, whose module specifier is `spec`. */
function checkImportAttributes(self: Checker, cx: Pinned<Cx>, s: StmtId, spec: SemaAtom, isTypeOnly: boolean): void {
  const within = checkerHir(self, cx.file).stmts[s].loc;
  const getImportAttributes = modulesGetImportAttributes(self, cx.file, within);
  if (getImportAttributes === null) return;
  const [start, object, attributes] = getImportAttributes;
  const node = cx.file;
  const node2 = modulesEndOfImportAttributes(self, cx.file, object);
  // `getGlobalImportAttributesTypeChecked` returns `emptyObjectType` if there's no such interface, and the check
  // is skipped.
  const name = atoms(self).intern(letters("ImportAttributes"));
  const sym = getGlobalType(self, name, 0);
  if (sym !== null) {
    const source = getTypeFromImportAttributes(self, cx.file, object);
    if (source !== null) {
      // `getNullableType(importAttributesType, TypeFlagsUndefined)`
      const target = declaredType(self, sym);
      const target2 = optional(self, target);
      checkTypeAssignableTo(self, source, target2, [node, start, node2], null);
    }
  }
  // The remaining checks report with `grammarErrorOnNode`.
  if (!cx.grammar) return;
  const overrides = getResolutionModeOverride(self, [node, start, node2], attributes, isTypeOnly);
  if (isTypeOnly && overrides) return;
  // `SupportsImportAttributes`
  const kind = moduleOptions(self, cx.file).module;
  let code: u32;
  if (!((kind >= ModuleKind.Node18 && kind <= ModuleKind.NodeNext) || kind === ModuleKind.Preserve || kind === ModuleKind.EsNext)) {
    code = 2823;
  } else if (modulesSpecifierIsStringLike(self, cx.file, s, spec) && modulesEmitsCommonjs(self, cx.file)) {
    // `getEmitSyntaxForModuleSpecifierExpression`
    code = 2856;
  } else if (isTypeOnly) {
    code = 2857;
  } else if (overrides) {
    code = 1454;
  } else {
    return;
  }
  errorAt(self, [node, start, node2], code, []);
}

/** True if the check of `of` gets to `decl`, which declares an alias, and resolves it. */
function isAliasChecked(self: Checker, of: FileId, decl: Decl): boolean {
  // `checkExportDeclaration` reports `export * as a` of a module with an `export =`, and doesn't resolve it.
  if (decl.kind === DeclKind.ExportStarAs) return false;
  const statement = statementOfAliasDeclaration(checkerHir(self, of), decl);
  return statement === null || isInAppropriateContext(checkerBound(self, of), statement);
}

/** The declarations that `aliasLeadsToFile` has followed, and the files whose exports it has. */
class SeenAliases {
  readonly declarations: Pinned<HashSet<[FileId, Decl], typeof OfU32AndBindDecl>> = HashSet.default(OfU32AndBindDecl);
  readonly files: Pinned<HashSet<FileId, typeof OfFileId>> = HashSet.default(OfFileId);
}

/**
 * True if `resolveAlias` of the alias `sym`, which `decl` declares in `of`, resolves the `export =` of `file`. Both
 * are in the same import cycle.
 */
function aliasLeadsToFile(checker: Checker, of: FileId, decl: Decl, sym: Sym, file: FileId, seen: SeenAliases): boolean {
  const hir = checkerHir(checker, of);
  const files = checker.files;
  if (!seen.declarations.insert([of, decl])) return false;
  let spec: u32;
  let isNamespace: boolean;
  matched: {
    switch (decl.kind) {
      case DeclKind.ImportDefault: {
        const i = decl.value;
        spec = hir.imports[i].spec;
        isNamespace = false;
        break matched;
      }
      case DeclKind.ImportNamespace: {
        const i = decl.value;
        spec = hir.imports[i].spec;
        isNamespace = true;
        break matched;
      }
      case DeclKind.ImportSpec: {
        const i = decl.value;
        spec = hir.imports[hir.importSpecs[i].import_].spec;
        isNamespace = false;
        break matched;
      }
      case DeclKind.ExportSpec: {
        const i = decl.value;
        if (hir.exports[hir.exportSpecs[i].export_].hasModuleSpecifier) {
          spec = hir.exports[hir.exportSpecs[i].export_].spec;
          isNamespace = false;
          break matched;
        }
        break;
      }
      case DeclKind.ExportStarAs: {
        const s = decl.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ExportStar) {
          spec = kind.spec;
          isNamespace = true;
        } else {
          return false;
        }
        break matched;
      }
    }
    spec = ATOM_NONE;
    isNamespace = false;
  }
  if (atomIsSome(spec)) {
    const module = files.moduleOfSpecifier(of, spec);
    if (module !== null) {
      if (module.equals(files.fileSymbol(file))) return true;
      if (isNamespace) return exportsLeadToFile(checker, module, file, seen);
    }
  }
  // `reportNonExportedMember` compares the local of that name with what the module exports.
  const links = files.aliasLinks(sym);
  if (links.aliasTarget === null) {
    if (decl.kind === DeclKind.ImportSpec) {
      const i = decl.value;
      const module = files.moduleOfSpecifier(of, spec);
      if (module !== null && module.equals(files.fileSymbol(module.file)) && isInImportCycleWith(checker, module.file, file)) {
        let exports: boolean = pinned(files.eachExport(module)).next() !== null;
        if (!exports) {
          exports = checkerHir(checker, module.file).stmts.some(x => {
            return x.kind.kind === StmtKindTag.ExportStar;
          });
        }
        const name = hir.importSpecs[i].imported;
        let holds: boolean = exports;
        if (holds) {
          const self = symbolsOfAliasDeclarations(checker, module.file);
          const all = self.rows.keys.all();
          const syms = self.rows.values.all();
          const count = Math.min(all.length, syms.length);
          holds = anyFrom(0, count, i2 => {
            const decl = all[i2];
            const local = syms[i2];
            return (
              files.symbol(local).name === name &&
              !(decl.kind === DeclKind.ExportSpec || decl.kind === DeclKind.ExportStarAs) &&
              aliasLeadsToFile(checker, module.file, decl, local, file, seen)
            );
          });
        }
        return holds;
      }
    }
  }
  const target = links.immediateTarget;
  if (target === null) return false;
  const holds =
    !target.equals(sym) &&
    (files.flags(target) & SYM_FLAGS_ALIAS) !== 0 &&
    isSomeAnd(
      files.declarationOfAliasSymbol(target),
      declarationOfAliasSymbol =>
        isInImportCycleWith(checker, declarationOfAliasSymbol[0], file) &&
        aliasLeadsToFile(checker, declarationOfAliasSymbol[0], declarationOfAliasSymbol[1], target, file, seen),
    );
  return holds;
}

/**
 * `node.End()` of the `ImportAttributes` whose attributes are `object`. Without a `{` it returns 0, which means
 * the end of the keyword.
 */
function modulesEndOfImportAttributes(self: Checker, file: FileId, object: ExprId): u32 {
  const hir = checkerHir(self, file);
  const all = cowDeref_U8s(hir.text);
  const at = hir.exprs[object].pos;
  if (at < all.length && all[at] === ch("{")) return hir.exprs[object].end;
  return 0;
}

/** `getResolutionModeOverride`: true if `attributes`, located at `node`, specify the resolution mode. */
function getResolutionModeOverride(self: Checker, node: [FileId, u32, u32], attributes: Span<PropId>, reportErrors: boolean): boolean {
  const file = node[0];
  const hir = checkerHir(self, node[0]);
  if (attributes.len !== 1) {
    const code = 1464 as u32;
    if (reportErrors) errorAt(self, node, code, []);
    return false;
  }
  const only = hir.props[attributes.at(0)];
  const all = cowDeref_U8s(hir.text);
  const at = only.pos;
  if (!(at < all.length && (all[at] === 34 || all[at] === 39))) return false;
  const atom = propKeyName(only.key);
  const bytes = atom !== null ? atoms(self).bytes(atom) : null;
  if (!(bytes !== null && isText(bytes, "resolution-mode"))) {
    const at = only.pos;
    const code = 1463 as u32;
    if (reportErrors) errorAt(self, [file, at, 0], code, []);
    return false;
  }
  const stringLiteralLike = modulesStringLiteralLike(self, file, only.value);
  if (stringLiteralLike === null) return false;
  const value = stringLiteralLike[0];
  const atoms2 = atoms(self).bytes(value);
  if (isText(atoms2, "import") || isText(atoms2, "require")) return true;
  const start = startOf(self, file, only.value);
  const code = 1453 as u32;
  if (reportErrors) errorAt(self, [file, start, 0], code, []);
  return false;
}

/**
 * `HasResolutionModeOverride` for the declaration or the import type whose module specifier is `specifier_use`.
 * Its attributes, if any, come after that specifier and before the next one.
 */
export function hasResolutionModeOverride(self: Checker, file: FileId, specifierUse: SpecifierUse): boolean {
  const all = checkerHir(self, file).specifierUses;
  const pos = specifierUse.pos;
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    if (item.pos <= specifierUse.pos) continue;
    const key = item.pos;
    if (top === null || orderOf(key, top) < 0) {
      best = item.pos;
      top = key;
    }
  }
  const within = new TextRange(pos, best ?? 0xffffffff);
  const getImportAttributes = modulesGetImportAttributes(self, file, within);
  return getImportAttributes !== null && getResolutionModeOverride(self, [file, 0, 0], getImportAttributes[2], false);
}

/** `getNamedMembers` of the type of `module` resolves what it exports, with the `export =` of what it exports with `*`. */
function exportsLeadToFile(checker: Checker, module: Sym, file: FileId, seen: SeenAliases): boolean {
  const of = module.file;
  const files = checker.files;
  if (!module.equals(files.fileSymbol(of)) || !isInImportCycleWith(checker, of, file) || !seen.files.insert(of)) return false;
  const hir = checkerHir(checker, of);
  const all = hir.stmts;
  let found: boolean = false;
  for (const item of all) {
    const kind = item.kind;
    if (kind.kind === StmtKindTag.ExportStar) {
      const module = files.moduleOfSpecifier(of, kind.spec);
      if (module !== null && (module.equals(files.fileSymbol(file)) || exportsLeadToFile(checker, module, file, seen))) {
        found = true;
        break;
      }
    }
  }
  let holds: boolean = found;
  if (!holds) {
    const self = symbolsOfAliasDeclarations(checker, of);
    const decls = self.rows.keys.all();
    const syms = self.rows.values.all();
    const count = Math.min(decls.length, syms.length);
    holds = anyFrom(0, count, i => {
      const decl = decls[i];
      const sym = syms[i];
      return (
        (decl.kind === DeclKind.ExportSpec || decl.kind === DeclKind.ExportStarAs || decl.kind === DeclKind.ExportExpr) &&
        aliasLeadsToFile(checker, of, decl, sym, file, seen)
      );
    });
  }
  return holds;
}

/** `getTypeFromImportAttributes`. Returns `None` if a value's type is unknown. */
function getTypeFromImportAttributes(self: Checker, file: FileId, object: ExprId): TypeId | null {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[object].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const attributes = kind.value;
  const props = pinned(roomy<Pinned<Prop>>(attributes.len));
  const from = attributes.start;
  const end = (attributes.start + attributes.len) >>> 0;
  for (let i = from; i < end; i++) {
    const attribute = propIdFrom(i);
    const atom = propKeyName(hir.props[attribute].key);
    if (atom === null) return null;
    const ty = typeOfExpr(self, file, hir.props[attribute].value);
    const ty2 = regular(self, ty);
    // `members[member.Name] = member`: the last attribute with a given name wins.
    props.retain(p => p.name !== atom);
    props.push(
      new Prop(/* name */ atom, /* flags */ 0, { kind: PropSourceKind.Type, value: ty2 }, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK),
    );
  }
  const base = pinned(Shape.newIn());
  return synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      props.moved(),
      base.call.moved(),
      base.construct.moved(),
      base.index.moved(),
      base.literal,
      base.isRegular,
      base.containsWideningType,
      base.isJsLiteral,
      base.isObjectRestType,
      base.instantiationExpression,
      base.instantiationTarget,
      base.defaultOf,
      base.createdFrom,
      base.spreadRank,
      base.propertiesOf,
      base.singleSignatureArguments,
      base.hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      base.mapper,
    ),
  );
}

/** True if each of the files imports the other, directly or through other files. */
function isInImportCycleWith(self: Checker, of: FileId, file: FileId): boolean {
  "use inline";
  const component: Lasting<u32[]> = self.files.components.ofFile;
  return (of < component.length ? component[of] : null) === (file < component.length ? component[file] : null);
}

/** Removes what `isCheckedToResolveExportEquals` reported, if the first call that resolves the `export =` discards it. */
export function discardErrorsOfExportEquals(self: Checker, file: FileId): void {
  const isNeverResolved = isExportEqualsNeverResolved(self, file);
  if (!isNeverResolved && self.discardsErrorsOfExportEquals !== true) return;
  const files = self.files;
  const sym = files.export(files.fileSymbol(file), export_equals);
  if (sym !== null) {
    const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
    if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ExportExpr) {
      const of = declarationOfAliasSymbol[0];
      const s = getValueOfDecl(declarationOfAliasSymbol[1]);
      if (of === file) {
        const parentOfStmt = checkerBound(self, file).parentOfStmt(s);
        if (!(parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module)) {
          const kind = checkerHir(self, file).stmts[s].kind;
          if (kind.kind === StmtKindTag.ExportAssign) {
            const e = kind.value;
            // Nothing is discarded where an earlier file resolves it, unless that file discards it.
            if (!isNeverResolved) {
              const name: [ExprId, SemaAtom] | null = nameOfMisplacedExportEquals(self, file);
              if (
                !(name !== null && wasDiscardedByEarlierFile(self, [file, checkerHir(self, file).exprs[name[0]].pos])) &&
                isExportEqualsResolvedByImportOf(self, file, (it: FileId): boolean => it !== file) === true
              ) {
                self.discardsErrorsOfExportEquals = false;
                return;
              }
            }
            neverCheck(self, file, startOf(self, file, e), endOfExpr(self, file, e));
          }
        }
      }
    }
  }
}

/**
 * Runs after `checkSourceFile`. `checkImportType` only reads `resolution-mode` from the options and doesn't check
 * any of the values.
 */
export function neverCheckOptionsOfImportTypes(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const list = hir.importAttributes;
  if ((list !== null ? list.all() : []).length === 0) return;
  const end = hir.types.length;
  for (let node = 0; node < end; node++) {
    const options = fileInAttributesOfImportType(hir, node);
    const exprKind = options !== null ? hir.exprs[options].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) continue;
    const exprKindOptions = exprKind.value;
    const from = exprKindOptions.start;
    const end2 = (exprKindOptions.start + exprKindOptions.len) >>> 0;
    for (let i = from; i < end2; i++) {
      const exprId = hir.props[propIdFrom(i)].value;
      // 1453 is reported at a string.
      if (exprIdIsSome(exprId) && modulesStringLiteralLike(self, file, exprId) === null) {
        const start = startOf(self, file, exprId);
        neverCheck(self, file, start, endOfExpr(self, file, exprId));
      }
    }
  }
}

/**
 * For the import type `node` and those in its type arguments. `checkImportType` doesn't check the arguments, and
 * `getTypeFromImportTypeNode` gets their types unless the name isn't found or takes another number of them.
 */
export function neverCheckUnresolvedArgumentsOfImportTypes(self: Checker, file: FileId, node: TypeNodeId): void {
  const hir = checkerHir(self, file);
  // The nodes in a type node come right before it.
  const end = (node >>> 0) + 1;
  for (let inner = end - 1; inner >= 0; inner--) {
    if (hir.types[inner].pos < hir.types[node].pos) break;
    const kind = hir.types[inner].kind;
    if (kind.kind !== TypeNodeKindTag.Import) continue;
    const { spec, args, isTypeof: isTypeof2 } = kind;
    const range: [usize, usize] = args.range();
    const ids = hir.ids;
    const rangeFrom = range[0];
    const to = range[1];
    if (!(rangeFrom < to && !atomIsNone(spec))) continue;
    const first = typeNodeIdFrom(ids[rangeFrom]);
    const target = resolveImportType(self, file, inner, false);
    let areResolved: boolean;
    if (target !== null) {
      // It may be a property of an export.
      if (isTypeof2) {
        areResolved = true;
      } else {
        const symbol = aliasTargetSymbol(resolveSymbol(self, target));
        if (symbol === null) {
          areResolved = false;
        } else {
          const params = typeParamsOfSymbol(self, symbol);
          const [from2, to]: [usize, usize] = args.range();
          const count = to - from2;
          areResolved =
            listDeref<TypeId>(params).length !== 0 &&
            ((hir.isJs as boolean) ||
              (count >= minTypeArgumentCount(self, listDeref<TypeId>(params)) && count <= listDeref<TypeId>(params).length));
        }
      }
    } else {
      areResolved = false;
    }
    if (!areResolved) neverCheck(self, file, hir.types[first].pos, hir.types[inner].end);
  }
}

/** `checkImportType`: `getResolutionModeOverride` */
function modulesImportCallsAndTypes(self: Checker, cx: Pinned<Cx>): void {
  const hir = checkerHir(self, cx.file);
  const bound = checkerBound(self, cx.file);
  if (!cx.grammar || (hir.importAttributes !== null ? hir.importAttributes.all() : []).length === 0) return;
  const all = hir.types;
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    if (node.kind.kind !== TypeNodeKindTag.Import || bound.isUncheckedType(i)) continue;
    const object = fileInAttributesOfImportType(hir, i >>> 0);
    if (object !== null) {
      const kind = hir.exprs[object].kind;
      if (kind.kind === ExprKindTag.Object) {
        const attributes = kind.value;
        // The `ImportAttributes` node starts at the inner `{`, because `with` is a property of the enclosing
        // object literal.
        const end = modulesEndOfImportAttributes(self, cx.file, object);
        const node = cx.file;
        const node2 = hir.exprs[object].pos;
        getResolutionModeOverride(self, [node, node2, end], attributes, true);
      }
    }
  }
}

/**
 * True if nothing resolves the `export =` of `file` where it's misplaced. `resolveSymbol` doesn't resolve an alias that
 * is a namespace too, for the types exported beside it. `checkExternalModuleExports` calls `hasShadowedNamespace`, which
 * does, if no value is exported beside it.
 */
function isExportEqualsNeverResolved(self: Checker, file: FileId): boolean {
  const files = self.files;
  const module = files.fileSymbol(file);
  const filesExport = files.export(module, export_equals);
  const isNamespace =
    filesExport !== null &&
    holdsFor(SYM_FLAGS_NAMESPACE_MODULE | SYM_FLAGS_ALIAS, other => (files.flags(filesExport) & other) >>> 0 === other);
  if (
    !isNamespace ||
    misplacedExportEquals(self, file) === null ||
    self.discardsErrorsOfExportEquals !== null ||
    isExportEqualsResolvedByImport(self, file) === true
  )
    return false;
  const iterator = pinned(files.eachExport(module));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const name = next[0];
    const symbol = next[1];
    // `hasExportedMembersOfKind`. `getSymbolFlags` would report what an alias doesn't resolve to too early.
    // TypeScript checks the class of another one in a function, whose missing names resolve this one.
    // A file that it isn't in a cycle with is checked earlier if its import doesn't bring the file in.
    const target = (files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0 ? (files.resolveAlias(symbol) ?? symbol) : symbol;
    if (name !== export_equals && (files.flags(target) & SYM_FLAGS_VALUE) !== 0) {
      found = true;
      break;
    }
  }
  if (!found) return false;
  const all = checkerHir(self, file).stmts;
  const stmts = checkerHir(self, file).stmts;
  let found2: Stmt | null = null;
  let count = 0;
  for (const stmt of stmts) {
    if (stmt.kind.kind !== StmtKindTag.ExportAssign) continue;
    if (!(count++ >= 1)) continue;
    found2 = stmt;
    break;
  }
  if (found2 !== null) return false;
  const order = files.order;
  const to = files.rankOfFile(file);
  let found3: boolean = false;
  for (let i = 0; i < to; i++) {
    const it = order[i];
    if (!isInImportCycleWith(self, it, file) && isCheckedNoLaterThan(self, it, file)) {
      const iterator = pinned(files.module(it).imports.iter());
      let holds: boolean = false;
      for (let next: [[SemaAtom, ResolutionMode], FileId] | null = iterator.next(); next !== null; next = iterator.next()) {
        if (next[1] === file) {
          holds = true;
          break;
        }
      }
      if (holds) {
        found3 = true;
        break;
      }
    }
  }
  if (found3) return false;
  // `getExportsOfModuleWorker` resolves the aliases that are exported beside it.
  const seen = new SeenAliases();
  const eachExport: Pinned<Exports> = files.eachExport(module);
  for (let next = eachExport.next(); next !== null; next = eachExport.next()) {
    const name = next[0];
    const symbol = next[1];
    if (name === export_equals || (files.flags(symbol) & SYM_FLAGS_ALIAS) === 0) continue;
    const declarationOfAliasSymbol = files.declarationOfAliasSymbol(symbol);
    if (declarationOfAliasSymbol === null) continue;
    const of = declarationOfAliasSymbol[0];
    const decl: Decl = declarationOfAliasSymbol[1];
    if (of !== file) continue;
    if (aliasLeadsToFile(self, file, decl, symbol, file, seen)) return false;
    const hir = checkerHir(self, file);
    if (decl.kind === DeclKind.ExportExpr) {
      const s = decl.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportDefault) {
        let root: ExprId = kind.value;
        for (;;) {
          const kind = hir.exprs[root].kind;
          if (kind.kind !== ExprKindTag.Dot) break;
          root = kind.obj;
        }
        const kind2 = hir.exprs[root].kind as ExprKind;
        if (kind2.kind === ExprKindTag.Ident) {
          const name = kind2.value;
          noteLookForIdentifier(self, file, root, name);
        }
      }
    }
  }
  return self.discardsErrorsOfExportEquals === null;
}

/** The import or export statement that the alias declaration `decl` is, or is part of. */
function statementOfAliasDeclaration(hir: Pinned<FileInInArena>, decl: Decl): StmtId | null {
  let s: StmtId;
  switch (decl.kind) {
    case DeclKind.ImportDefault: {
      const x = decl.value;
      s = hir.imports[x].stmt;
      break;
    }
    case DeclKind.ImportNamespace: {
      const x = decl.value;
      s = hir.imports[x].stmt;
      break;
    }
    case DeclKind.ImportSpec: {
      const specifier = decl.value;
      s = hir.imports[hir.importSpecs[specifier].import_].stmt;
      break;
    }
    case DeclKind.ImportEquals: {
      const x = decl.value;
      const list = hir.importEquals;
      s = (list !== null ? list.all() : [])[x].stmt;
      break;
    }
    case DeclKind.ExportSpec: {
      const specifier = decl.value;
      s = hir.exports[hir.exportSpecs[specifier].export_].stmt;
      break;
    }
    case DeclKind.ExportStarAs:
      s = decl.value;
      break;
    case DeclKind.ExportExpr:
      s = decl.value;
      break;
    default:
      s = STMT_ID_NONE;
  }
  return stmtIdIsSome(s) ? s : null;
}

/** `isInAppropriateContext` of `checkGrammarModuleElementContext` for the statement `s`. */
function isInAppropriateContext(bound: Pinned<BoundInInArena>, s: StmtId): boolean {
  const parentOfStmt = bound.parentOfStmt(s);
  if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) return true;
  return false;
}

/** `getIsolatedModulesLikeFlagName` */
export function isolatedModulesLikeFlagName(files: Files): Bytes {
  "use inline";
  if (files.options.verbatimModuleSyntax) return letters("verbatimModuleSyntax");
  return letters("isolatedModules");
}

/** The start of the file's first token. The scanner skips a byte order mark and a `#!` line there like trivia. */
function firstTokenStart(text: Bytes): u32 {
  let at: usize = startsWithText(text, "\xef\xbb\xbf") ? 3 : 0;
  if (startsWithText(cut(text, at), "#!")) {
    const more = indexOfAny(cut(text, at), letters("\n\r")) ?? text.length - at;
    at += more;
  }
  return skipTrivia(text, at) >>> 0;
}

/** The position after the string literal that opens at `at`. */
function stringEnd(text: Bytes, at: usize): usize | null {
  if (at >= text.length) return null;
  const quote = text[at];
  if (quote !== ch('"') && quote !== ch("'")) return null;
  let i: usize = at + 1;
  for (;;) {
    if (i >= text.length) return null;
    const c = text[i];
    if (c === ch("\\")) {
      i += 2;
    } else {
      if (c === 10 || c === 13) return null;
      if (c === quote) return i + 1;
      i++;
    }
  }
}

/**
 * `checkExternalModuleExports` resolves the `export =` of the file, which `checkExportAssignment` doesn't get to if
 * it's misplaced.
 */
export function resolveMisplacedExportEquals(self: Checker, file: FileId): void {
  // `leaveUnvisited`
  if (self.neverChecked.length === 0 || self.discardsErrorsOfExportEquals === true) return;
  resolveMisplacedExportDefault(self, file);
  const exprId: [ExprId, SemaAtom] | null = nameOfMisplacedExportEquals(self, file);
  if (exprId === null) return;
  const root = exprId[0];
  const name = exprId[1];
  if (isExportEqualsNeverResolved(self, file)) return;
  const at = checkerHir(self, file).exprs[root].pos;
  if (wasDiscardedByEarlierFile(self, [file, at])) return;
  const isChecked = !checkerBound(self, file).isUnchecked(root);
  const from = self.reported.length;
  reportUnresolvedIdentifierIf(self, file, root, name, isChecked);
  const all = self.reported.all();
  for (let i = from; i < all.length; i++) {
    const diagnostic = all[i];
    diagnostic.isDroppedByFirst = diagnostic.file === file && diagnostic.start === at;
  }
}

/** The start of the string literal that ends at `end`. */
function stringStart(text: Bytes, end: usize): usize | null {
  if (end < 1) return null;
  let open: usize = end - 1;
  if (open >= text.length) return null;
  const quote = text[open];
  for (;;) {
    const lastPosition = lastPositionFrom(0, open, i => text[i] === quote);
    if (lastPosition === null) return null;
    open = lastPosition;
    // An odd number of backslashes escapes the quote.
    let count = 0;
    for (let i = open - 1; i >= 0; i--) {
      if (text[i] !== ch("\\")) break;
      count++;
    }
    if (count % 2 === 0) return stringEnd(text, open) === end ? open : null;
  }
}

/**
 * `getExportsOfModuleWorker` resolves a misplaced `export default` beside an `export =`, whose missing name has been
 * removed as `checkExportAssignment` doesn't get to it.
 */
function resolveMisplacedExportDefault(self: Checker, file: FileId): void {
  const files = self.files;
  const module = files.fileSymbol(file);
  if (files.export(module, export_equals) === null) return;
  const sym = files.export(module, KNOWN_default);
  if (sym === null) return;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  if (!(declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ExportExpr)) return;
  const of = declarationOfAliasSymbol[0];
  const s = getValueOfDecl(declarationOfAliasSymbol[1]);
  let holds: boolean = of !== file;
  if (!holds) {
    const parentOfStmt = checkerBound(self, file).parentOfStmt(s);
    holds = parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module;
  }
  if (holds || files.resolveAlias(sym) !== null) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.stmts[s].kind;
  if (kind.kind !== StmtKindTag.ExportDefault) return;
  const e = kind.value;
  let root: ExprId = e;
  for (;;) {
    const kind = hir.exprs[root].kind;
    if (kind.kind !== ExprKindTag.Dot) break;
    root = kind.obj;
  }
  const kind2 = hir.exprs[root].kind as ExprKind;
  if (kind2.kind !== ExprKindTag.Ident) return;
  const name = kind2.value;
  const pos = hir.exprs[root].pos;
  const scopeId = arenaFewMapGet<ExprId, ScopeId>(bound.exprScope, e, u32Cmp);
  const isFound = scopeId !== null && files.resolveName(file, scopeId, name, 0x7fffffff) !== null;
  if (name === globalThis || isFound || self.reported.all().some(x => x.file === file && x.start === pos)) return;
  const isChecked = !bound.isUnchecked(root);
  reportUnresolvedIdentifierIf(self, file, root, name, isChecked);
}

/** The start of the first token of a statement list in braces. `None` if the HIR has no statement from the list. */
function statementListStart(hir: Pinned<FileInInArena>, statements: IdList<StmtId>): u32 | null {
  const text = cowDeref_U8s(hir.text);
  const range = statements.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const first = stmtIdFrom(ids[rangeFrom]);
  let start: usize = hir.stmts[first].start;
  // The HIR drops directives, empty statements and `debugger` statements. They can precede `first`.
  for (;;) {
    const end = skipTriviaBack(text, start);
    let tokenStart: usize | null;
    if (end > 0 && text[end - 1] === ch(";")) {
      tokenStart = end - 1;
    } else if (end > 0 && (text[end - 1] === ch('"') || text[end - 1] === ch("'"))) {
      tokenStart = stringStart(text, end);
    } else {
      const start = wordStart(text, end);
      tokenStart = isText(cut(text, start, end), "debugger") ? start : null;
    }
    if (tokenStart !== null) {
      start = tokenStart;
    } else {
      return start >>> 0;
    }
  }
}

/** True if `pos` is in the class that a misplaced `export =` of `file` exports, which is only checked to resolve it. */
export function isInClassOfMisplacedExportEquals(self: Checker, file: FileId, pos: u32): boolean {
  const exportEquals: ExprId | null = misplacedExportEquals(self, file);
  return (
    exportEquals !== null &&
    checkerHir(self, file).exprs[exportEquals].kind.kind === ExprKindTag.Class &&
    pos >= startOf(self, file, exportEquals) &&
    pos < endOfExpr(self, file, exportEquals)
  );
}

/** The expression of the `export =` of `file` if it's misplaced. */
function misplacedExportEquals(self: Checker, file: FileId): ExprId | null {
  const files = self.files;
  const sym = files.export(files.fileSymbol(file), export_equals);
  if (sym === null) return null;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  if (!(declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ExportExpr)) return null;
  const of = declarationOfAliasSymbol[0];
  const s = getValueOfDecl(declarationOfAliasSymbol[1]);
  if (of !== file) return null;
  const parentOfStmt = checkerBound(self, file).parentOfStmt(s);
  if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) return null;
  const kind = checkerHir(self, file).stmts[s].kind;
  if (kind.kind === StmtKindTag.ExportAssign) {
    return kind.value;
  }
  return null;
}

/** The first identifier of the expression of the `export =` of `file` if it's misplaced and not resolved. */
function nameOfMisplacedExportEquals(self: Checker, file: FileId): [ExprId, SemaAtom] | null {
  const files = self.files;
  const sym = files.export(files.fileSymbol(file), export_equals);
  if (sym === null) return null;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  if (!(declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ExportExpr)) return null;
  const of = declarationOfAliasSymbol[0];
  const s = getValueOfDecl(declarationOfAliasSymbol[1]);
  if (of !== file || files.resolveAlias(sym) !== null) return null;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (bound.parentOfStmt(s).kind === ParentKind.File) return null;
  const kind = hir.stmts[s].kind;
  if (kind.kind !== StmtKindTag.ExportAssign) return null;
  const e = kind.value;
  let root: ExprId = e;
  for (;;) {
    const kind = hir.exprs[root].kind;
    if (kind.kind !== ExprKindTag.Dot) break;
    root = kind.obj;
  }
  const kind2 = hir.exprs[root].kind as ExprKind;
  if (kind2.kind !== ExprKindTag.Ident) return null;
  const name = kind2.value;
  const scope = arenaFewMapGet<ExprId, ScopeId>(bound.exprScope, e, u32Cmp);
  if (scope === null) return null;
  const found = files.resolveName(file, scope, name, 0x7fffffff);
  const isAlias = found !== null && (files.flags(found) & SYM_FLAGS_ALIAS) !== 0;
  return name !== globalThis && !isAlias ? [root, name] : null;
}

/**
 * Call where the check of `file` resolves an alias of something in the module `spec`, which resolves the `export =` of
 * that module.
 */
export function noteLookAtExportEqualsOfModule(self: Checker, file: FileId, spec: SemaAtom): void {
  const files = self.files;
  const module = files.moduleOfSpecifier(file, spec);
  if (module === null) return;
  if (!module.equals(files.fileSymbol(module.file))) return;
  if (module.file === file) {
    noteLookAtExportEquals(self, file);
    return;
  }
  if (isCheckedNoLaterThan(self, file, module.file)) {
    const name: [ExprId, SemaAtom] | null = nameOfMisplacedExportEquals(self, module.file);
    if (name !== null) {
      const name2 = name[0];
      const pos = checkerHir(self, module.file).exprs[name2].pos;
      noteErrorMetInLaterFile(self, module.file, pos);
    }
  }
}
