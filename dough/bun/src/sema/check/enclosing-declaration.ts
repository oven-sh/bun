"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { u32Cmp, u32Hash } from "../../common/answers.ts";
import { type FxHasher } from "../../model/rustc-hash.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  ParentKind,
  PatParentKind,
  SCOPE_ID_NONE,
  type ScopeId,
  ScopeKindTag,
  scopeIdIsSome,
} from "../bind/index.ts";
import { NOWHERE } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir } from "./index.ts";
import {
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  type FnId,
  FnKind,
  type ImportId,
  type MemberId,
  type PatId,
  type PropId,
  PropKind,
  type StmtId,
  StmtKindTag,
  ThrownExprId,
  VAR_DECL_ID_NONE,
  type VarDeclId,
  arenaFewMapGet,
  caseIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fnIdIsNone,
  fnIdIsSome,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  varDeclIdIsNone,
} from "../hir.ts";
import { type FileId } from "../program.ts";

/** `enclosingDeclaration` */
export class Enclosing implements Value {
  constructor(
    readonly file: FileId,
    /**
     * The scope where name resolution starts: the declaration's locals, or those of the innermost enclosing node that
     * has locals.
     */
    readonly scope: ScopeId,
    /** Set if the enclosing declaration is this variable declaration. */
    readonly variable: VarDeclId,
    /**
     * Nonzero if the enclosing declaration is a synthetic block that `enterNewScope` created for a signature's
     * parameters or type parameters. The other fields then describe what encloses the block. Blocks are numbered from
     * 1.
     */
    readonly fakeScope: u32,
  ) {}

  withFakeScope(value: u32): Enclosing {
    "use inline";
    return new Enclosing(this.file, this.scope, this.variable, /* fakeScope */ value);
  }

  eq(other: Enclosing): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  equals(enclosing: Enclosing): boolean {
    return (
      this.file === enclosing.file &&
      this.scope === enclosing.scope &&
      this.variable === enclosing.variable &&
      this.fakeScope === enclosing.fakeScope
    );
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.file, state);
    u32Hash(this.scope, state);
    u32Hash(this.variable, state);
    state.writeU32(this.fakeScope);
  }

  isNone(): boolean {
    return this.file === NOWHERE[0];
  }

  static atScope(file: FileId, scope: ScopeId): Enclosing {
    return new Enclosing(file, scope, /* variable */ VAR_DECL_ID_NONE, /* fakeScope */ 0);
  }
}

/** `enclosingDeclaration == nil`: only the globals are in scope. */
export const ENCLOSING_NONE: Enclosing = new Enclosing(
  /* file */ NOWHERE[0],
  SCOPE_ID_NONE,
  /* variable */ VAR_DECL_ID_NONE,
  /* fakeScope */ 0,
);

/** Falls back to the file scope for a scope the binder didn't record. */
export function orFileScope(scope: ScopeId): ScopeId {
  "use inline";
  if (scopeIdIsSome(scope)) return scope;
  return 0;
}

/** The scope of the enum that contains `m`, or `NONE` if the binder didn't reach `m`, so it has no owner. */
function scopeOfEnumMember(bound: Pinned<BoundInInArena>, m: EnumMemberId): ScopeId {
  const list = bound.enumScope;
  const all: Lasting<u32[]> = list !== null ? list.all() : [];
  const enumMemberOwner = bound.enumMemberOwner;
  const at = (enumMemberOwner !== null ? enumMemberOwner.all() : [])[m];
  const scope: ScopeId | null = at < all.length ? all[at] : null;
  return scope ?? SCOPE_ID_NONE;
}

/** `IsFunctionLikeDeclaration(enclosingDeclaration)` */
export function isFunctionLikeDeclaration(self: Checker, at: Enclosing): boolean {
  if (!(at.fakeScope === 0 && varDeclIdIsNone(at.variable) && scopeIdIsSome(at.scope))) return false;
  const kind = checkerBound(self, at.file).scopes[at.scope].kind;
  if (kind.kind === ScopeKindTag.Fn) {
    const f = kind.value;
    switch (checkerHir(self, at.file).fns[f].kind) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        return true;
    }
  }
  return false;
}

function enclosingScopeOfFunction(self: Checker, file: FileId, f: FnId): ScopeId {
  if (fnIdIsNone(f)) return 0;
  return orFileScope(checkerBound(self, file).fns[f].scope);
}

/** For a child of the statement `s` that isn't itself a statement. */
function enclosingScopeOfStatement(self: Checker, file: FileId, s: StmtId): ScopeId {
  // The loop header is in the scope the loop creates, like its body.
  const kind = checkerHir(self, file).stmts[s].kind;
  let inside: StmtId;
  matched: {
    switch (kind.kind) {
      case StmtKindTag.For: {
        const body = kind.body;
        if (stmtIdIsSome(body)) {
          inside = body;
          break matched;
        }
        break;
      }
      case StmtKindTag.ForIn: {
        const body = kind.body;
        if (stmtIdIsSome(body)) {
          inside = body;
          break matched;
        }
        break;
      }
      case StmtKindTag.ForOf: {
        const body = kind.body;
        if (stmtIdIsSome(body)) {
          inside = body;
          break matched;
        }
        break;
      }
    }
    inside = s;
  }
  return orFileScope(checkerBound(self, file).scopeOfStmt(inside));
}

function enclosingScopeOfVariable(self: Checker, file: FileId, d: VarDeclId): ScopeId {
  const bound = checkerBound(self, file);
  const s = bound.varStmt[d];
  if (stmtIdIsNone(s)) return 0;
  const kind = checkerHir(self, file).stmts[s].kind;
  let scope: ScopeId;
  if (kind.kind === StmtKindTag.Try && kind.param === d && stmtIdIsSome(kind.handler)) {
    // The variable of a `catch` clause is in the scope the clause creates, like its block.
    scope = bound.scopeOfStmt(kind.handler);
  } else {
    scope = bound.scopeOfStmt(s);
  }
  return orFileScope(scope);
}

/** For the computed property name `[e]`. */
function enclosingScopeOfComputedName(self: Checker, file: FileId, e: ExprId): ScopeId {
  // For a member of a class or an interface.
  const computedName = arenaFewMapGet(checkerBound(self, file).exprScope, e, u32Cmp);
  if (computedName !== null) return computedName;
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  switch (parentOfExpr.kind) {
    case ParentKind.MemberKey:
      return enclosingScopeOfMember(self, file, parentOfExpr.value);
    case ParentKind.PropKey:
      return enclosingScopeOfProperty(self, file, parentOfExpr.value);
    case ParentKind.MethodKey:
      return enclosingScopeOfProperty(self, file, parentOfExpr.value);
    case ParentKind.PatKey: {
      const p = parentOfExpr.value;
      return enclosingScopeOfPat(self, file, checkerHir(self, file).patProps[p].value);
    }
    default:
      return 0;
  }
}

/** For the expression `e`, and for the name of a property access `e`. */
export function enclosingScopeOfExpr(self: Checker, file: FileId, e: ExprId): ScopeId {
  // Most expressions reach the node that determines their scope within this many steps, so nothing is cached for
  // them. In a chain like `a + a + ..`, each operand's distance is the length of the rest of the chain.
  let at: ExprId = e;
  let steps: usize = 0;
  const passed = pinned(new Vec<u32>());
  let scope: ScopeId;
  for (;;) {
    if (steps >= UNCACHED_STEPS) {
      const k = at;
      const known = self.scopesInsideExprs.lookUp([file, k]);
      if (known !== undefined) {
        scope = known;
        break;
      }
      passed.push(at);
    }
    const scope2 = enclosingScopeOrOuterExpr(self, file, at, at !== e);
    if (!(scope2 instanceof ThrownExprId)) {
      scope = scope2;
      break;
    }
    at = scope2.error;
    steps++;
  }
  if (passed.length !== 0) {
    const known = self.scopesInsideExprs;
    for (const item of passed.all()) known.insert([file, item], scope);
  }
  return scope;
}

const UNCACHED_STEPS: usize = 32;

/**
 * Returns the scope if `at`'s parent determines it, otherwise the expression enclosing `at`. `isAncestor` is true
 * if the query is about an expression inside `at`, not `at` itself.
 */
function enclosingScopeOrOuterExpr(self: Checker, file: FileId, at: ExprId, isAncestor: boolean): ScopeId | ThrownExprId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // The operand of `typeof` in a type.
  if (bound.isInTypeQuery(at)) {
    const scope = arenaFewMapGet(bound.exprScope, at, u32Cmp);
    if (scope !== null) return orFileScope(scope);
  }
  const parentOfExpr = bound.parentOfExpr(at);
  let scopeId: ScopeId;
  switch (parentOfExpr.kind) {
    case ParentKind.Expr: {
      const outer = parentOfExpr.value;
      if (exprIdIsSome(outer)) return new ThrownExprId(outer);
      scopeId = 0;
      break;
    }
    case ParentKind.Prop: {
      const p = parentOfExpr.value;
      if (exprIdIsSome(bound.propOwner[p])) return new ThrownExprId(bound.propOwner[p]);
      scopeId = 0;
      break;
    }
    case ParentKind.PropKey: {
      const p = parentOfExpr.value;
      if (exprIdIsSome(bound.propOwner[p])) return new ThrownExprId(bound.propOwner[p]);
      scopeId = enclosingScopeOfComputedName(self, file, at);
      break;
    }
    case ParentKind.Stmt: {
      const s = parentOfExpr.value;
      if (stmtIdIsSome(s)) {
        scopeId = enclosingScopeOfStatement(self, file, s);
        break;
      }
      scopeId = 0;
      break;
    }
    case ParentKind.VarInit:
      scopeId = enclosingScopeOfVariable(self, file, parentOfExpr.value);
      break;
    case ParentKind.ParamDefault: {
      const p = parentOfExpr.value;
      scopeId = enclosingScopeOfFunction(self, file, bound.paramFn[p]);
      break;
    }
    case ParentKind.PatPropDefault: {
      const p = parentOfExpr.value;
      scopeId = enclosingScopeOfPat(self, file, hir.patProps[p].value);
      break;
    }
    case ParentKind.PatElemDefault: {
      const p = parentOfExpr.value;
      scopeId = enclosingScopeOfPat(self, file, hir.patElems[p].pat);
      break;
    }
    case ParentKind.PatKey:
    case ParentKind.MemberKey:
    case ParentKind.MethodKey:
      scopeId = enclosingScopeOfComputedName(self, file, at);
      break;
    case ParentKind.MemberInit:
      scopeId = enclosingScopeOfMember(self, file, parentOfExpr.value);
      break;
    case ParentKind.FnBody:
      scopeId = enclosingScopeOfFunction(self, file, parentOfExpr.value);
      break;
    case ParentKind.EnumInit:
      scopeId = orFileScope(scopeOfEnumMember(bound, parentOfExpr.value));
      break;
    case ParentKind.Case: {
      const c = parentOfExpr.value;
      const s = bound.caseStmt[c];
      if (stmtIdIsNone(s)) return 0;
      // The clauses are in the scope the case block creates, like their statements.
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.Switch) {
        const cases = kind.cases;
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        let first: u32 | null = null;
        for (let i = from; i < end; i++) {
          const c = caseIdFrom(i);
          const list = hir.cases[c].body;
          const range = hir.cases[c].body.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          if (rangeFrom < to) {
            first = stmtIdFrom(ids[rangeFrom]);
            break;
          }
        }
        if (first !== null) return orFileScope(bound.scopeOfStmt(first));
      }
      scopeId = orFileScope(bound.scopeOfStmt(s));
      break;
    }
    case ParentKind.ClassExtends: {
      const c = parentOfExpr.value;
      // The expression's own `node.Parent` is the `ExpressionWithTypeArguments`, which isn't inside the
      // expression.
      const baseExpression = arenaFewMapGet(bound.exprScope, at, u32Cmp);
      scopeId = orFileScope(baseExpression !== null && isAncestor ? baseExpression : bound.classScope[c]);
      break;
    }
    case ParentKind.ClassDecorator: {
      const c = parentOfExpr.value;
      scopeId = orFileScope(bound.classScope[c]);
      break;
    }
    case ParentKind.MemberDecorator:
      scopeId = enclosingScopeOfMember(self, file, parentOfExpr.value);
      break;
    case ParentKind.ParamDecorator: {
      const p = parentOfExpr.value;
      scopeId = enclosingScopeOfFunction(self, file, bound.paramFn[p]);
      break;
    }
    case ParentKind.Module: {
      const m = parentOfExpr.value;
      const list = bound.moduleScope;
      scopeId = orFileScope((list !== null ? list.all() : [])[m]);
      break;
    }
    case ParentKind.File:
    case ParentKind.None:
      scopeId = 0;
      break;
  }
  return scopeId;
}

/** For the name `pat` of a variable, a parameter or a binding element. */
export function enclosingScopeOfPat(self: Checker, file: FileId, pat: PatId): ScopeId {
  const bound = checkerBound(self, file);
  let at: PatId = pat;
  for (;;) {
    const item = bound.patParent[at];
    switch (item.kind) {
      case PatParentKind.Prop:
        at = item.first;
        break;
      case PatParentKind.Elem:
        at = item.first;
        break;
      case PatParentKind.Var:
        return enclosingScopeOfVariable(self, file, item.value);
      case PatParentKind.Param: {
        const p = item.value;
        return enclosingScopeOfFunction(self, file, bound.paramFn[p]);
      }
      case PatParentKind.None:
        return 0;
    }
  }
}

/** For the name and the initializer of the member `m` of a class, an interface or a type literal. */
export function enclosingScopeOfMember(self: Checker, file: FileId, m: MemberId): ScopeId {
  const func = checkerHir(self, file).members[m].func;
  if (fnIdIsSome(func)) return enclosingScopeOfFunction(self, file, func);
  return orFileScope(checkerBound(self, file).memberScope[m]);
}

/** For the name of the property `p` of an object literal, or of the JSX attribute `p`. */
export function enclosingScopeOfProperty(self: Checker, file: FileId, p: PropId): ScopeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const prop = hir.props[p];
  const kind = prop.kind;
  if ((kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) && exprIdIsSome(prop.value)) {
    const kind2 = hir.exprs[prop.value].kind;
    if (kind2.kind === ExprKindTag.Fn) return enclosingScopeOfFunction(self, file, kind2.value);
  }
  const owner = bound.propOwner[p];
  if (exprIdIsNone(owner)) return 0;
  return enclosingScopeOfExpr(self, file, owner);
}

/** For the name of the declaration `decl`. */
export function enclosingScopeOfDeclaration(self: Checker, file: FileId, decl: Decl): ScopeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let scope: ScopeId;
  matched: {
    let i: ImportId;
    switch (decl.kind) {
      case DeclKind.Class: {
        const c = decl.value;
        scope = bound.classScope[c];
        break matched;
      }
      case DeclKind.Fn: {
        const f = decl.value;
        scope = bound.fns[f].scope;
        break matched;
      }
      case DeclKind.Alias: {
        const a = decl.value;
        scope = bound.aliasScope[a];
        break matched;
      }
      case DeclKind.Interface: {
        const i2 = decl.value;
        scope = bound.interfaceScope[i2];
        break matched;
      }
      case DeclKind.TypeParam: {
        const p = decl.value;
        scope = bound.typeParamScope[p];
        break matched;
      }
      case DeclKind.Enum: {
        const e = decl.value;
        const list = bound.enumScope;
        scope = (list !== null ? list.all() : [])[e];
        break matched;
      }
      case DeclKind.EnumMember:
        scope = scopeOfEnumMember(bound, decl.value);
        break matched;
      case DeclKind.Module: {
        const m = decl.value;
        const list = bound.moduleScope;
        scope = (list !== null ? list.all() : [])[m];
        break matched;
      }
      case DeclKind.ImportEquals: {
        const i2 = decl.value;
        const list = bound.importEqualsScope;
        scope = (list !== null ? list.all() : [])[i2];
        break matched;
      }
      case DeclKind.ExportSpec: {
        const spec = decl.value;
        scope = bound.exportScope[hir.exportSpecs[spec].export_];
        break matched;
      }
      case DeclKind.ExportStarAs:
        scope = bound.scopeOfStmt(decl.value);
        break matched;
      case DeclKind.ExportExpr:
        scope = bound.scopeOfStmt(decl.value);
        break matched;
      case DeclKind.UmdGlobal:
        scope = bound.scopeOfStmt(decl.value);
        break matched;
      case DeclKind.ImportDefault:
        i = decl.value;
        break;
      case DeclKind.ImportNamespace:
        i = decl.value;
        break;
      case DeclKind.ImportSpec: {
        const spec = decl.value;
        scope = bound.importScope[hir.importSpecs[spec].import_];
        break matched;
      }
      default:
        scope = SCOPE_ID_NONE;
        break matched;
    }
    scope = bound.importScope[i];
  }
  return orFileScope(scope);
}
