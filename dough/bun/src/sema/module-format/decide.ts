"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Records, sortRecords } from "../../../rust/records.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type BoundInInArena, DeclKind, ParentKind, type SymbolId, symbolIdCmp } from "../bind/index.ts";
import { BindingTag, CommonJsVariable } from "../bind/runtime.ts";
import { hasWrittenTopLevelAwait } from "../file-analysis/top-level-await.ts";
import { type Decisions, FoldError, FoldErrorKindTag } from "../fold.ts";
import {
  EXPORT_ASSIGNMENT,
  FLAGS_AMBIENT,
  FnBodyKind,
  type PatId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  VarKind,
  exprIdCmp,
  patElemIdFrom,
  patPropIdFrom,
  stmtIdFrom,
  stmtIdIsSome,
} from "../hir.ts";
import { fileInHasUseStrictDirective_InArena, findTranspiledMark, isMarkedAsCommonjs } from "../hir/runtime-syntax.ts";
import type { ImportScan } from "../import-sites.ts";
import { isRuntimeImport } from "../import-sites/statements.ts";
import {
  COMMON_JS_EVIDENCE_EXPORTS,
  COMMON_JS_EVIDENCE_MODULE,
  COMMON_JS_EVIDENCE_WITH_STATEMENT,
  type CommonJsEvidence,
  EsmSyntax,
  FormatByDeclaredType,
  FormatDecision,
  ModuleFormat,
  internalBitFlagsDefault,
} from "../module-format.ts";
import { fileEsmSyntax, statementEsmSyntax } from "./esm-syntax.ts";
import { findMainModuleComparison } from "./main-module.ts";
import { hasLiveThisOfFile } from "./this-of-file.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";

class VariableUses implements Value {
  constructor(
    public evidence: CommonJsEvidence,
    public usesRequireOrPath: boolean,
  ) {}

  moved(): VariableUses {
    return new VariableUses(this.evidence, this.usesRequireOrPath);
  }

  static default(): VariableUses {
    return new VariableUses(internalBitFlagsDefault(), false);
  }
}

export function findMarkedFormat(text: Bytes): ModuleFormat | null {
  "use inline";
  const mark = findTranspiledMark(text);
  if (mark === null) return null;
  return isMarkedAsCommonjs(cut(text, mark[0], mark[1])) ? ModuleFormat.CommonJs : ModuleFormat.Esm;
}

export function findFormatBySyntax(hir: Pinned<FileInInArena>): ModuleFormat | null {
  const format = findMarkedFormat(cowDeref_U8s(hir.text));
  if (format !== null) return format;
  let writtenTopLevelAwait = hasWrittenTopLevelAwait(hir);
  if (!writtenTopLevelAwait) {
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    writtenTopLevelAwait = anyFrom(from, to, i => statementEsmSyntax(hir, stmtIdFrom(all[i])) === EsmSyntax.ExportOrTopLevelAwait);
  }
  return writtenTopLevelAwait ? ModuleFormat.Esm : null;
}

export function decideModuleFormat(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  scan: Pinned<ImportScan>,
): FormatDecision {
  const format = findFormatBySyntax(hir);
  if (format !== null) return new FormatDecision(FormatByDeclaredType.decidedByText(format), null);
  const uses = pinned(findVariableUses(hir, bound, decisions, scan));
  const self = uses.evidence | findRedeclaredVariableEvidence(hir, bound, decisions);
  const evidence = self | findStatementEvidence(hir, bound, decisions);
  if (evidence !== 0) {
    const firstRuntimeImport = scan.firstRuntimeImport;
    const error =
      firstRuntimeImport !== null
        ? new FoldError(
            { kind: FoldErrorKindTag.ImportStatementInCommonJs, value: evidence },
            { kind: NodeDataKind.Stmt, value: hir.imports[firstRuntimeImport].stmt },
          )
        : null;
    return new FormatDecision(FormatByDeclaredType.decidedByText(ModuleFormat.CommonJs), error);
  }
  if (fileEsmSyntax(hir) === EsmSyntax.None && hasLiveThisOfFile(hir, decisions))
    return new FormatDecision(FormatByDeclaredType.decidedByText(ModuleFormat.CommonJs), null);
  const hasWeakEvidence =
    uses.usesRequireOrPath ||
    scan.hasImportEqualsRequire ||
    fileInHasUseStrictDirective_InArena(hir, { kind: FnBodyKind.Block, value: hir.body });
  const commonjs = fileEsmSyntax(hir) === EsmSyntax.None ? ModuleFormat.CommonJs : ModuleFormat.Esm;
  const formats = new FormatByDeclaredType(
    hasWeakEvidence && !hasRuntimeImportStatement(hir) ? ModuleFormat.CommonJs : ModuleFormat.Esm,
    commonjs,
    ModuleFormat.Esm,
  );
  return new FormatDecision(formats, null);
}

function findVariableUses(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  scan: Pinned<ImportScan>,
): VariableUses {
  const uses = pinned(VariableUses.default());
  const all = bound.identBindings();
  for (const [ident, binding] of all) {
    if (binding.kind !== BindingTag.CommonJs) continue;
    const variable = binding.value;
    const isLive = !decisions.isDeadExpr(ident);
    switch (variable) {
      case CommonJsVariable.Module: {
        const comparison = findMainModuleComparison(hir, bound, ident);
        if (comparison !== null) {
          const more = !decisions.isDeadExpr(comparison);
          uses.usesRequireOrPath ||= more;
        } else if (isLive && searchBy(scan.moduleRequireObjects, x => exprIdCmp(x, ident)) instanceof ThrownUsize) {
          uses.evidence |= COMMON_JS_EVIDENCE_MODULE;
        }
        break;
      }
      case CommonJsVariable.Exports:
        if (isLive) uses.evidence |= COMMON_JS_EVIDENCE_EXPORTS;
        break;
      default:
        uses.usesRequireOrPath ||= isLive;
        break;
    }
  }
  return uses.moved();
}

function findRedeclaredVariableEvidence(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
): CommonJsEvidence {
  const redeclared = bound.runtime.redeclaredCommonjsVariables();
  let evidence: CommonJsEvidence = 0;
  if (redeclared.length === 0 || fileEsmSyntax(hir) !== EsmSyntax.None) return evidence;
  const declaring = pinned(findScopesThatDeclare(hir, bound, decisions, redeclared));
  const end = hir.exprs.length;
  for (let index = 0; index < end; index++) {
    if (!bound.isEvaluatedIdent(index) || decisions.isDeadExpr(index)) continue;
    const binding = bound.binding(index);
    if (binding.kind !== BindingTag.Symbol) continue;
    const symbol = binding.value;
    const found = searchBy(redeclared, x => symbolIdCmp(x[0], symbol));
    if (!!(found instanceof ThrownUsize)) continue;
    if (bound.isAppendedSymbol(symbol)) continue;
    const all = declaring.all();
    let declaringScope: Pinned<DeclaringScope> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      if (it.symbol === symbol) {
        const pos = hir.exprs[index].pos;
        if (pos >= it.start && pos < it.end) {
          declaringScope = it;
          break;
        }
      }
    }
    if (declaringScope === null || declaringScope.isTakenForVariableOfFile) evidence |= evidenceOf(redeclared[found][1]);
  }
  for (const item of declaring.all()) if (item.isTakenForVariableOfFile && item.hasLiveDeclaration) evidence |= evidenceOf(item.variable);
  return evidence;
}

function evidenceOf(variable: CommonJsVariable): CommonJsEvidence {
  "use inline";
  switch (variable) {
    case CommonJsVariable.Module:
      return COMMON_JS_EVIDENCE_MODULE;
    case CommonJsVariable.Exports:
      return COMMON_JS_EVIDENCE_EXPORTS;
    default:
      return 0;
  }
}

class DeclaringScope implements Value {
  constructor(
    public symbol: SymbolId,
    public variable: CommonJsVariable,
    public start: u32,
    public end: u32,
    public hasLiveDeclaration: boolean,
    public isTakenForVariableOfFile: boolean,
  ) {}

  moved(): DeclaringScope {
    return new DeclaringScope(this.symbol, this.variable, this.start, this.end, this.hasLiveDeclaration, this.isTakenForVariableOfFile);
  }

  become(this: Pinned<DeclaringScope>, other: DeclaringScope): void {
    this.symbol = other.symbol;
    this.variable = other.variable;
    this.start = other.start;
    this.end = other.end;
    this.hasLiveDeclaration = other.hasLiveDeclaration;
    this.isTakenForVariableOfFile = other.isTakenForVariableOfFile;
  }
}

function findScopesThatDeclare(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  redeclared: Lasting<[SymbolId, CommonJsVariable][]>,
): Records<DeclaringScope> {
  const scopes = pinned(new Records<DeclaringScope>());
  const declaredAtTop = pinned(new Vec<u32>());
  for (const [symbol2] of redeclared) {
    if (!bound.symbol(symbol2).decls.some(x => x.kind !== DeclKind.Var)) continue;
    declaredAtTop.push(symbol2);
  }
  const varDecls = hir.varDecls;
  for (let index = 0; index < varDecls.length; index++) {
    const declaration = varDecls[index];
    const statement = bound.varStmt[index];
    const isVariable = declaration.kind === VarKind.Var && (declaration.flags & FLAGS_AMBIENT) === 0 && stmtIdIsSome(statement);
    if (!isVariable) continue;
    for (const [symbol, variable] of redeclared) {
      if (!declares(hir, bound, declaration.pat, symbol)) continue;
      const scope = findScopeBelowFile(hir, bound, statement);
      if (scope === null) {
        declaredAtTop.push(symbol);
        continue;
      }
      const start = hir.stmts[scope].start;
      const isLive = !decisions.isDeadStmt(statement);
      const known = scopes.all().find(item => item.symbol === symbol && item.start === start) ?? null;
      if (known !== null) {
        known.hasLiveDeclaration ||= isLive;
      } else {
        scopes.push(
          new DeclaringScope(
            symbol,
            variable,
            start,
            hir.stmts[scope].loc.end,
            /* hasLiveDeclaration */ isLive,
            /* isTakenForVariableOfFile */ false,
          ),
        );
      }
    }
  }
  sortRecords(scopes.room, 0, scopes.length, (x, y) => orderOf(x.start, y.start));
  for (const [symbol] of redeclared) {
    if (!declaredAtTop.all().includes(symbol)) {
      const known = scopes.all().find(item => item.symbol === symbol) ?? null;
      if (known !== null) known.isTakenForVariableOfFile = true;
    }
  }
  return scopes.moved();
}

function findScopeBelowFile(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, statement: StmtId): StmtId | null {
  for (;;) {
    const parentOfStmt = bound.parentOfStmt(statement);
    if (parentOfStmt.kind !== ParentKind.Stmt) {
      if (parentOfStmt.kind === ParentKind.Case) {
        const case_ = parentOfStmt.value;
        return bound.caseStmt[case_];
      }
      return null;
    }
    const parent = parentOfStmt.value;
    const kind = hir.stmts[parent].kind;
    if (kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile) statement = parent;
    else return parent;
  }
}

function declares(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, pattern: PatId, symbol: SymbolId): boolean {
  const kind = hir.pats[pattern].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
      return false;
    case PatKindTag.Ident:
      return bound.declaredSymbol({ kind: DeclKind.Var, value: pattern }) === symbol;
    case PatKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      return anyFrom(from, end, i => declares(hir, bound, hir.patProps[patPropIdFrom(i)].value, symbol));
    }
    case PatKindTag.Array: {
      const elements = kind.value;
      const from = elements.start;
      const end = (elements.start + elements.len) >>> 0;
      return anyFrom(from, end, i => declares(hir, bound, hir.patElems[patElemIdFrom(i)].pat, symbol));
    }
  }
}

function findStatementEvidence(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions>): CommonJsEvidence {
  "use inline";
  let evidence: CommonJsEvidence = 0;
  if (hasLiveExportAssignment(hir, bound, decisions)) evidence |= COMMON_JS_EVIDENCE_MODULE;
  if (hasWithStatement(hir, bound)) evidence |= COMMON_JS_EVIDENCE_WITH_STATEMENT;
  return evidence;
}

function hasWithStatement(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): boolean {
  const all = hir.stmts;
  return anyFrom(0, all.length, i => {
    const statement = all[i];
    return statement.kind.kind === StmtKindTag.With && bound.parentOfStmt(i >>> 0).kind !== ParentKind.None;
  });
}

function hasLiveExportAssignment(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions>): boolean {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = (hir.rareSyntax & EXPORT_ASSIGNMENT) === 0 ? 0 : hir.stmts.length;
  let found: boolean = false;
  outer: {
    for (let i = from; i < to; i++) {
      const stmt = stmtIdFrom(all[i]);
      if (hir.stmts[stmt].kind.kind !== StmtKindTag.ExportAssign) continue;
      if (!decisions.isDeadStmt(stmt)) {
        found = true;
        break outer;
      }
    }
    for (let item = 0; item < count; item++) {
      if (hir.stmts[item].kind.kind !== StmtKindTag.ExportAssign) continue;
      const parentOfStmt = bound.parentOfStmt(item);
      if (!(parentOfStmt.kind === ParentKind.Module && bound.makesNamespaceObject(hir, parentOfStmt.value))) continue;
      if (!decisions.isDeadStmt(item)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

function hasRuntimeImportStatement(hir: Pinned<FileInInArena>): boolean {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const stmt = stmtIdFrom(all[i]);
    const kind = hir.stmts[stmt].kind;
    if (kind.kind === StmtKindTag.Import && isRuntimeImport(hir, kind.value)) {
      found = true;
      break;
    }
  }
  return found;
}
