"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { SemaAtom } from "../../atom.ts";
import {
  type BoundInGrowable,
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  GrowingDeclsKind,
  ParentKind,
  type PatParent,
  PatParentKind,
  SCOPE_ID_NONE,
  SYMBOL_ID_NONE,
  type ScopeId,
  type SymbolId,
  scopeIdFrom,
  scopeIdIsNone,
  scopeIdIsSome,
} from "../index.ts";
import { hasSimpleParameterList } from "../runtime.ts";
import { scopeBoundary } from "./declarations.ts";
import {
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_TYPE_ONLY,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type ImportId,
  NameKind,
  type PatId,
  PatKindTag,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  VarKind,
  exprIdIsSome,
  fnIdSome,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  stmtIdIsSome,
} from "../../hir.ts";
import { fileInSkipTypeAssertions } from "../../hir/expr-flags.ts";
import type { FileInInArena } from "../../node.ts";

export const enum DeclarationKind {
  NoBinding,
  Var,
  Parameter,
  TopLevelFunction,
  BlockFunction,
  ImplicitBlockFunction,
  Lexical,
  BlockScopedRequire,
  Import,
  SimpleCatchParameter,
  Enum,
  Namespace,
  ImportEquals,
}

export function declarationKindBindsInTableScope(self: DeclarationKind): boolean {
  "use inline";
  return !(
    self === DeclarationKind.NoBinding ||
    self === DeclarationKind.ImplicitBlockFunction ||
    self === DeclarationKind.BlockScopedRequire
  );
}

export class DeclarationKindsDeclaration implements Value {
  constructor(
    readonly decl: Decl,
    readonly kind: DeclarationKind,
  ) {}

  isImport(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === DeclarationKind.Import || kind === DeclarationKind.ImportEquals) return true;
    return false;
  }

  static new(hir: Pinned<FileInInArena>, bound: BoundInGrowable, decl: Decl): DeclarationKindsDeclaration {
    return new DeclarationKindsDeclaration(decl, declarationKind(hir, bound, decl));
  }
}

export const enum FunctionPosition {
  TopLevel,
  Block,
  ImplicitBlock,
}

export function declarationSymbol(bound: BoundInGrowable, decl: Decl): SymbolId {
  let pat: PatId;
  switch (decl.kind) {
    case DeclKind.Var:
      pat = decl.value;
      break;
    case DeclKind.Param:
      pat = decl.value;
      break;
    case DeclKind.Require:
      pat = decl.value;
      break;
    case DeclKind.Fn: {
      const f = decl.value;
      return bound.fnSymbol.room[f];
    }
    case DeclKind.Class: {
      const c = decl.value;
      return bound.classSymbol.room[c];
    }
    case DeclKind.Enum: {
      const e = decl.value;
      return bound.enumSymbol.room[e];
    }
    case DeclKind.Module: {
      const m = decl.value;
      return bound.moduleSymbol.room[m];
    }
    case DeclKind.ImportEquals: {
      const import_ = decl.value;
      const symbols = bound.runtime.tables!.declarations.importEqualsSymbols;
      return import_ < symbols.length ? symbols.room[import_] : SYMBOL_ID_NONE;
    }
    default:
      return SYMBOL_ID_NONE;
  }
  return bound.patSymbol.room[pat];
}

export function declarationSymbol_InArena(bound: Pinned<BoundInInArena>, decl: Decl): SymbolId {
  let pat: PatId;
  switch (decl.kind) {
    case DeclKind.Var:
      pat = decl.value;
      break;
    case DeclKind.Param:
      pat = decl.value;
      break;
    case DeclKind.Require:
      pat = decl.value;
      break;
    case DeclKind.Fn: {
      const f = decl.value;
      return bound.fnSymbol[f];
    }
    case DeclKind.Class: {
      const c = decl.value;
      return bound.classSymbol[c];
    }
    case DeclKind.Enum: {
      const e = decl.value;
      const list = bound.enumSymbol;
      return (list !== null ? list.all() : [])[e];
    }
    case DeclKind.Module: {
      const m = decl.value;
      const list = bound.moduleSymbol;
      return (list !== null ? list.all() : [])[m];
    }
    case DeclKind.ImportEquals: {
      const import_ = decl.value;
      const symbols = bound.runtime.tables!.declarations.importEqualsSymbols;
      const all: Lasting<u32[]> = symbols !== null ? symbols.all() : [];
      return import_ < all.length ? all[import_] : SYMBOL_ID_NONE;
    }
    default:
      return SYMBOL_ID_NONE;
  }
  return bound.patSymbol[pat];
}

function functionCreatesBinding(hir: Pinned<FileInInArena>, f: FnId): boolean {
  "use inline";
  return (hir.fns[f].flags & FLAGS_AMBIENT) === 0 && hir.fns[f].body.kind !== FnBodyKind.None;
}

export function patternRoot(bound: BoundInGrowable, pat: PatId): PatParent {
  "use inline";
  for (;;) {
    const root = bound.patParent.room[pat];
    if (root.kind === PatParentKind.Prop || root.kind === PatParentKind.Elem) pat = root.first;
    else return root;
  }
}

function parameterFunction(bound: BoundInGrowable, pat: PatId): FnId | null {
  const root = patternRoot(bound, pat);
  if (root.kind === PatParentKind.Param) {
    const param = root.value;
    return fnIdSome(bound.paramFn.room[param]);
  }
  return null;
}

export function variableDeclaration(bound: BoundInGrowable, pat: PatId): VarDeclId | null {
  "use inline";
  const root = patternRoot(bound, pat);
  if (root.kind === PatParentKind.Var) return root.value;
  return null;
}

export function patternScope(bound: BoundInGrowable, pat: PatId): ScopeId {
  const declaration = variableDeclaration(bound, pat);
  if (declaration === null) return SCOPE_ID_NONE;
  const at = bound.varStmt.room[declaration];
  const scope = at < bound.stmtScope.length ? bound.stmtScope.room[at] : null;
  return scope ?? SCOPE_ID_NONE;
}

export function isBlockLevel(bound: BoundInGrowable, scope: ScopeId): boolean {
  "use inline";
  return scopeIdIsSome(scope) && bound.containerScope(scope) !== scope;
}

function exportsType(hir: Pinned<FileInInArena>, bound: BoundInGrowable, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  if (kind.kind !== StmtKindTag.ExportDefault) return false;
  const value = kind.value;
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
  if (kind2.kind !== ExprKindTag.Ident) return false;
  const name = kind2.value;
  const scope = bound.stmtScope.room[statement];
  if (hir.isJs || scopeIdIsNone(scope)) return false;
  const locals = bound.scopes.room[bound.containerScope(scope)].locals;
  const all = bound.globalAugmentations.all();
  const all2: Lasting<u32[]> = [locals];
  let found: boolean = false;
  const count = all.length;
  const count2 = count + 1;
  outer: for (let i = 0; i < count2; i++) {
    const symbolId = bound.findInTable(i < count ? bound.symbols.room[all[i]].exports : all2[i - count], name);
    if (symbolId === null) continue;
    const decls = bound.symbols.room[symbolId].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    for (const item of decls2) {
      if (item.kind === DeclKind.Interface || item.kind === DeclKind.Alias || item.kind === DeclKind.Module) {
        found = true;
        break outer;
      }
    }
  }
  if (!found) return false;
  let holds: boolean = false;
  const allCount = all.length;
  const count3 = allCount + 1;
  outer: for (let i = 0; i < count3; i++) {
    const symbolId = bound.findInTable(i < allCount ? bound.symbols.room[all[i]].exports : all2[i - allCount], name);
    if (symbolId === null) continue;
    const decls = bound.symbols.room[symbolId].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    for (const item of decls2) {
      if (createsBinding(hir, bound, item)) {
        holds = true;
        break outer;
      }
    }
  }
  return !holds;
}

export function createsBinding(hir: Pinned<FileInInArena>, bound: BoundInGrowable, decl: Decl): boolean {
  let i: ImportId;
  switch (decl.kind) {
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.TypeParam:
    case DeclKind.TypeLiteral:
    case DeclKind.UmdGlobal:
      return false;
    case DeclKind.Var:
    case DeclKind.Require:
    case DeclKind.Class:
    case DeclKind.Enum:
      return (bound.modifierFlags(hir, decl) & FLAGS_AMBIENT) === 0;
    case DeclKind.Fn:
      return functionCreatesBinding(hir, decl.value);
    case DeclKind.Param: {
      const pat = decl.value;
      const fnId = parameterFunction(bound, pat);
      return fnId === null || functionCreatesBinding(hir, fnId);
    }
    case DeclKind.Module:
      return bound.makesNamespaceObject(hir, decl.value);
    case DeclKind.EnumMember: {
      const m = decl.value;
      const owner = bound.enumMemberOwner.room[m];
      const list = hir.enums;
      return ((list !== null ? list.all() : [])[owner].flags & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT;
    }
    case DeclKind.ImportDefault:
      i = decl.value;
      break;
    case DeclKind.ImportNamespace:
      i = decl.value;
      break;
    case DeclKind.ImportSpec: {
      const s = decl.value;
      return !hir.importSpecs[s].typeOnly && !hir.imports[hir.importSpecs[s].import_].typeOnly;
    }
    case DeclKind.ImportEquals: {
      const i2 = decl.value;
      const holds =
        (bound.modifierFlags(hir, decl) & FLAGS_AMBIENT) === 0 &&
        ((hir.importEquals !== null ? hir.importEquals.all() : [])[i2].flags & FLAGS_TYPE_ONLY) >>> 0 !== FLAGS_TYPE_ONLY;
      return holds;
    }
    case DeclKind.ExportSpec: {
      const s = decl.value;
      return !hir.exportSpecs[s].typeOnly && !hir.exports[hir.exportSpecs[s].export_].typeOnly;
    }
    case DeclKind.ExportStarAs: {
      const s = decl.value;
      const kind = hir.stmts[s].kind;
      return !(kind.kind === StmtKindTag.ExportStar && kind.typeOnly);
    }
    case DeclKind.ExportExpr: {
      const statement = decl.value;
      return !exportsType(hir, bound, statement);
    }
    default:
      return true;
  }
  return !hir.imports[i].typeOnly;
}

function isStrictScope(hir: Pinned<FileInInArena>, bound: BoundInGrowable, scope: ScopeId): boolean {
  while (scopeIdIsSome(scope)) {
    const boundary = scopeBoundary(hir, bound.scopes.room[scope].kind);
    if (boundary[1] !== null) {
      const isStrict = boundary[1];
      return isStrict;
    }
    scope = bound.runtimeParentScope(hir, scope);
  }
  return false;
}

export function functionPosition(hir: Pinned<FileInInArena>, bound: BoundInGrowable, f: FnId): FunctionPosition {
  "use inline";
  const owner = bound.fns.room[f].owner;
  if (owner.kind === FnOwnerKind.Stmt) {
    const statement = owner.value;
    return statementPosition(hir, bound, statement);
  }
  return FunctionPosition.TopLevel;
}

export function statementPosition(hir: Pinned<FileInInArena>, bound: BoundInGrowable, statement: StmtId): FunctionPosition {
  for (;;) {
    const parentOfStmt = bound.parentOfStmt(statement);
    if (parentOfStmt.kind === ParentKind.Stmt && stmtIdIsSome(parentOfStmt.value)) {
      const parent = parentOfStmt.value;
      switch (hir.stmts[parent].kind.kind) {
        case StmtKindTag.Labeled:
          if (isStrictScope(hir, bound, bound.stmtScope.room[parent])) return FunctionPosition.ImplicitBlock;
          statement = parent;
          break;
        case StmtKindTag.Block:
        case StmtKindTag.Switch:
          return FunctionPosition.Block;
        default:
          return FunctionPosition.ImplicitBlock;
      }
    } else {
      if (parentOfStmt.kind === ParentKind.FnBody || parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module)
        return FunctionPosition.TopLevel;
      return FunctionPosition.ImplicitBlock;
    }
  }
}

function variableKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, pat: PatId): DeclarationKind {
  const declaration = variableDeclaration(bound, pat);
  if (declaration === null) return DeclarationKind.NoBinding;
  const at = bound.varStmt.room[declaration];
  const statement = at < hir.stmts.length ? hir.stmts[at] : null;
  if (statement !== null && statement.kind.kind === StmtKindTag.Try) {
    if (hir.varDecls[declaration].pat === pat) return DeclarationKind.SimpleCatchParameter;
    return DeclarationKind.Lexical;
  }
  if (bound.variableKind(hir, declaration) === VarKind.Var) return DeclarationKind.Var;
  return DeclarationKind.Lexical;
}

function requireKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, pat: PatId): DeclarationKind {
  "use inline";
  const kind = variableKind(hir, bound, pat);
  if (kind === DeclarationKind.Lexical && isBlockLevel(bound, patternScope(bound, pat))) return DeclarationKind.BlockScopedRequire;
  return kind;
}

function functionKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, f: FnId): DeclarationKind {
  const kind = hir.fns[f].kind;
  if (kind === FnKind.Expr) return DeclarationKind.Lexical;
  if (kind === FnKind.Decl) {
    switch (functionPosition(hir, bound, f)) {
      case FunctionPosition.TopLevel:
        return DeclarationKind.TopLevelFunction;
      case FunctionPosition.ImplicitBlock:
        return DeclarationKind.ImplicitBlockFunction;
      default:
        if ((hir.fns[f].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return DeclarationKind.Lexical;
        return DeclarationKind.BlockFunction;
    }
  } else {
    return DeclarationKind.NoBinding;
  }
}

export function declarationKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, decl: Decl): DeclarationKind {
  if (!createsBinding(hir, bound, decl)) return DeclarationKind.NoBinding;
  switch (decl.kind) {
    case DeclKind.Var: {
      const pat = decl.value;
      return variableKind(hir, bound, pat);
    }
    case DeclKind.Require: {
      const pat = decl.value;
      return requireKind(hir, bound, pat);
    }
    case DeclKind.Param:
      return DeclarationKind.Parameter;
    case DeclKind.Fn:
      return functionKind(hir, bound, decl.value);
    case DeclKind.Class:
      return DeclarationKind.Lexical;
    case DeclKind.ImportDefault:
    case DeclKind.ImportNamespace:
    case DeclKind.ImportSpec:
      return DeclarationKind.Import;
    case DeclKind.Enum:
      return DeclarationKind.Enum;
    case DeclKind.Module:
      return DeclarationKind.Namespace;
    case DeclKind.ImportEquals:
      return DeclarationKind.ImportEquals;
    default:
      return DeclarationKind.NoBinding;
  }
}

export function hasParameterExpressions(hir: Pinned<FileInInArena>, func: Func, pending: Pinned<Vec<PatId>>): boolean {
  pending.length = 0;
  const from = func.params.start;
  const end = (func.params.start + func.params.len) >>> 0;
  for (let i = from; i < end; i++) {
    const param = paramIdFrom(i);
    if (exprIdIsSome(hir.params[param].default_)) return true;
    pending.push(hir.params[param].pat);
  }
  while (pending.length > 0) {
    const pat = pending.pop();
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
      case PatKindTag.Ident:
        break;
      case PatKindTag.Object: {
        const props = kind.value;
        const fromStart = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = fromStart; i < end; i++) {
          const prop = patPropIdFrom(i);
          const prop2 = hir.patProps[prop];
          const isKeyComputed =
            prop2.key.kind === PropKeyKind.Computed ||
            prop2.nameKind === NameKind.ComputedString ||
            prop2.nameKind === NameKind.ComputedNumber;
          if (exprIdIsSome(prop2.default_) || isKeyComputed) return true;
          pending.push(prop2.value);
        }
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const fromStart = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = fromStart; i < end; i++) {
          const element = patElemIdFrom(i);
          if (exprIdIsSome(hir.patElems[element].default_)) return true;
          pending.push(hir.patElems[element].pat);
        }
        break;
      }
    }
  }
  return false;
}

export function forEachName(hir: Pinned<FileInInArena>, pattern: PatId, visit: (a: PatId, b: SemaAtom) => void): void {
  const pending = pinned(new Vec<u32>(64));
  pending.push(pattern);
  while (pending.length > 0) {
    const pat = pending.pop();
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        break;
      case PatKindTag.Ident: {
        const name = kind.value;
        visit(pat, name);
        break;
      }
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = end - 1; i >= from; i--) pending.push(hir.patProps[scopeIdFrom(i)].value);
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = end - 1; i >= from; i--) pending.push(hir.patElems[scopeIdFrom(i)].pat);
        break;
      }
    }
  }
}

export function needsUniqueParameters(hir: Pinned<FileInInArena>, function_: FnId): boolean {
  const kind = hir.fns[function_].kind;
  let holds: boolean;
  switch (kind) {
    case FnKind.Arrow:
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter:
    case FnKind.Constructor:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || !hasSimpleParameterList(hir, function_);
}
