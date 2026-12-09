"use on demand";
"use among threads";
import { isAscii } from "../../../rust/highway.ts";
import { Vec } from "../../../rust/vec.ts";
import { type Interner, type SemaAtom, bun_bundle, feature } from "../atom.ts";
import {
  type BoundInInArena,
  ClassOwnerKind,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYMBOL_ID_NONE,
  type SymbolId,
} from "../bind/index.ts";
import { FoldError, type FoldErrorKind, FoldErrorKindTag, ThrownFoldError } from "../fold.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  type FnId,
  type ImportSpecId,
  type MemberId,
  type PatId,
  type PatPropId,
  type PropId,
  type StmtId,
  StmtKindTag,
  enumIdSome,
  exprIdSome,
  fileInIdAt,
  fnIdSome,
  importSpecIdFrom,
  patIdSome,
  stmtIdSome,
} from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../node.ts";

export function findFeatureImport(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, errors: Pinned<Vec<FoldError>>): SymbolId {
  let featureSpecifier: ImportSpecId | null = null;
  for (const part of hir.imports) {
    if (!(part.spec === bun_bundle && !part.typeOnly && bound.parentOfStmt(part.stmt).kind === ParentKind.File)) continue;
    const from = part.named.start;
    const end = (part.named.start + part.named.len) >>> 0;
    for (let i = from; i < end; i++) {
      const specifier = importSpecIdFrom(i);
      if (!!hir.importSpecs[specifier].typeOnly) continue;
      const imported = hir.importSpecs[specifier].imported;
      let error: FoldErrorKind | null;
      if (imported === feature) {
        if (featureSpecifier === null) featureSpecifier = specifier as u32 | null;
        const first = featureSpecifier!;
        error = first !== specifier ? { kind: FoldErrorKindTag.FeatureImportedTwice } : null;
      } else {
        error = { kind: FoldErrorKindTag.UnknownBundleExport, value: imported };
      }
      if (error !== null) {
        const kind = error as FoldErrorKind;
        const node: NodeData = { kind: NodeDataKind.ImportSpec, value: specifier };
        errors.push(new FoldError(kind, node));
      }
    }
  }
  return featureSpecifier !== null ? bound.declaredSymbol({ kind: DeclKind.ImportSpec, value: featureSpecifier }) : SYMBOL_ID_NONE;
}

export function findFeatureFlag(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  call: ExprId,
): SemaAtom | ThrownFoldError {
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) {
    return new ThrownFoldError(new FoldError({ kind: FoldErrorKindTag.FeatureArgumentCount }, { kind: NodeDataKind.Expr, value: call }));
  }
  const id = kind.value;
  const args = hir.calls[id].args;
  if (args.len !== 1) {
    return new ThrownFoldError(new FoldError({ kind: FoldErrorKindTag.FeatureArgumentCount }, { kind: NodeDataKind.Expr, value: call }));
  }
  const argument = fileInIdAt(hir, args, 0);
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
  if (kind2.kind !== ExprKindTag.String) {
    return new ThrownFoldError(
      new FoldError({ kind: FoldErrorKindTag.FeatureArgumentNotString }, { kind: NodeDataKind.Expr, value: argument }),
    );
  }
  const flag = kind2.value;
  if (!isAscii(atoms.bytes(flag))) {
    return new ThrownFoldError(new FoldError({ kind: FoldErrorKindTag.FeatureFlagNotAscii }, { kind: NodeDataKind.Expr, value: argument }));
  }
  if (!isInBranchCondition(hir, bound, call)) {
    return new ThrownFoldError(new FoldError({ kind: FoldErrorKindTag.FeatureOutsideCondition }, { kind: NodeDataKind.Expr, value: call }));
  }
  return flag;
}

const enum AncestorKind {
  Expr,
  Stmt,
}
type Ancestor = { readonly kind: AncestorKind.Expr; readonly value: ExprId } | { readonly kind: AncestorKind.Stmt; readonly value: StmtId };

function ancestorFromExpr(e: ExprId): Ancestor | null {
  "use inline";
  const exprId = exprIdSome(e);
  return exprId !== null ? { kind: AncestorKind.Expr, value: exprId } : null;
}

function ancestorFromStmt(stmt: StmtId): Ancestor | null {
  "use inline";
  const stmtId = stmtIdSome(stmt);
  return stmtId !== null ? { kind: AncestorKind.Stmt, value: stmtId } : null;
}

function isInBranchCondition(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): boolean {
  let child: Ancestor = { kind: AncestorKind.Expr, value: call };
  for (;;) {
    const ancestor2 = child;
    const parent = ancestor2.kind === AncestorKind.Expr ? bound.parentOfExpr(ancestor2.value) : bound.parentOfStmt(ancestor2.value);
    const ancestor = findAncestor(hir, bound, parent);
    if (ancestor === null) return false;
    const ancestor3 = child;
    if (ancestor.kind === AncestorKind.Expr && ancestor3.kind === AncestorKind.Expr) {
      const e = ancestor.value;
      const child = ancestor3.value;
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Cond && kind.test === child) return true;
    } else if (ancestor.kind === AncestorKind.Stmt && ancestor3.kind === AncestorKind.Expr) {
      const stmt = ancestor.value;
      const child = ancestor3.value;
      const kind = hir.stmts[stmt].kind;
      if (kind.kind === StmtKindTag.If && kind.test === child) return true;
    }
    child = ancestor;
  }
}

function findAncestor(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, parent: Parent): Ancestor | null {
  let prop: PatPropId;
  let prop2: PropId;
  let member: MemberId;
  arm3: {
    arm2: {
      switch (parent.kind) {
        case ParentKind.None:
        case ParentKind.File:
          return null;
        case ParentKind.Expr:
          return ancestorFromExpr(parent.value);
        case ParentKind.Stmt: {
          const stmt = parent.value;
          return ancestorFromStmt(stmt);
        }
        case ParentKind.VarInit: {
          const declaration = parent.value;
          return ancestorFromStmt(bound.varStmt[declaration]);
        }
        case ParentKind.ParamDefault: {
          const param = parent.value;
          return findFunctionOwner(hir, bound, bound.paramFn[param]);
        }
        case ParentKind.PatPropDefault:
          prop = parent.value;
          break;
        case ParentKind.PatKey:
          prop = parent.value;
          break;
        case ParentKind.PatElemDefault: {
          const element = parent.value;
          return findPatternOwner(hir, bound, hir.patElems[element].pat);
        }
        case ParentKind.Prop:
          prop2 = parent.value;
          break arm2;
        case ParentKind.PropKey:
          prop2 = parent.value;
          break arm2;
        case ParentKind.MethodKey:
          prop2 = parent.value;
          break arm2;
        case ParentKind.MemberKey:
          member = parent.value;
          break arm3;
        case ParentKind.MemberInit:
          member = parent.value;
          break arm3;
        case ParentKind.FnBody: {
          const function_ = parent.value;
          return findFunctionOwner(hir, bound, function_);
        }
        case ParentKind.EnumInit: {
          const member = parent.value;
          const list = bound.enumMemberOwner;
          const enumeration = enumIdSome((list !== null ? list.all() : [])[member]);
          if (enumeration === null) return null;
          const enums = hir.enums;
          return ancestorFromStmt((enums !== null ? enums.all() : [])[enumeration].stmt);
        }
        case ParentKind.Case: {
          const case_ = parent.value;
          return ancestorFromStmt(bound.caseStmt[case_]);
        }
        case ParentKind.ClassExtends: {
          const class_ = parent.value;
          return findClassOwner(bound, class_);
        }
        case ParentKind.ClassDecorator:
        case ParentKind.MemberDecorator:
        case ParentKind.ParamDecorator:
          return findClassOwner(bound, bound.classOfDecorator(parent));
        case ParentKind.Module: {
          const module = parent.value;
          const list = hir.modules;
          return ancestorFromStmt((list !== null ? list.all() : [])[module].stmt);
        }
      }
      return findPatternOwner(hir, bound, hir.patProps[prop].value);
    }
    return ancestorFromExpr(bound.propOwner[prop2]);
  }
  return findMemberOwner(hir, bound, member);
}

function findPatternOwner(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, pattern: PatId): Ancestor | null {
  const patId = patIdSome(pattern);
  if (patId === null) return null;
  let pattern2: PatId = patId;
  for (;;) {
    const item = bound.patParent[pattern2];
    switch (item.kind) {
      case PatParentKind.Prop:
        pattern2 = item.first;
        break;
      case PatParentKind.Elem:
        pattern2 = item.first;
        break;
      case PatParentKind.Var: {
        const declaration = item.value;
        return ancestorFromStmt(bound.varStmt[declaration]);
      }
      case PatParentKind.Param: {
        const param = item.value;
        return findFunctionOwner(hir, bound, bound.paramFn[param]);
      }
      case PatParentKind.None:
        return null;
    }
  }
}

function findFunctionOwner(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): Ancestor | null {
  const fnId = fnIdSome(function_);
  if (fnId === null) return null;
  const owner = bound.fns[fnId].owner;
  switch (owner.kind) {
    case FnOwnerKind.Expr:
      return ancestorFromExpr(owner.value);
    case FnOwnerKind.Stmt: {
      const stmt = owner.value;
      return ancestorFromStmt(stmt);
    }
    case FnOwnerKind.Member: {
      const member = owner.value;
      return findMemberOwner(hir, bound, member);
    }
    case FnOwnerKind.None:
    case FnOwnerKind.Type:
      return null;
  }
}

function findMemberOwner(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, member: MemberId): Ancestor | null {
  const item = bound.memberOwner[member];
  switch (item.kind) {
    case MemberOwnerKind.Class: {
      const class_ = item.value;
      return findClassOwner(bound, class_);
    }
    case MemberOwnerKind.Interface: {
      const interface_ = item.value;
      return ancestorFromStmt(hir.interfaces[interface_].stmt);
    }
    case MemberOwnerKind.None:
    case MemberOwnerKind.TypeLiteral:
      return null;
  }
}

function findClassOwner(bound: Pinned<BoundInInArena>, class_: ClassId): Ancestor | null {
  const classOwner = class_ < bound.classOwner.length ? bound.classOwner[class_] : null;
  if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) return ancestorFromExpr(classOwner.value);
  if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
    const stmt = classOwner.value;
    return ancestorFromStmt(stmt);
  }
  return null;
}
