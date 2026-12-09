"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { subarray } from "dough";
import {
  KNOWN_defineProperty,
  KNOWN_set,
  KNOWN_undefined,
  type SemaAtom,
  callee,
  length,
  meta_dir,
  meta_dirname,
  meta_filename,
  path,
  require,
  resolve,
  url,
} from "../../atom.ts";
import { AssignmentTargetKind, type BoundInGrowable, ParentKind } from "../index.ts";
import { BinOp, type ExprId, ExprKindTag, PatKindTag, type StmtId, StmtKindTag, UnOp, exprIdFrom, exprIdIsSome } from "../../hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../hir/expr-flags.ts";
import type { FileInInArena } from "../../node.ts";

export function findOutermostCast(hir: Pinned<FileInInArena>, bound: BoundInGrowable, e: ExprId): ExprId {
  let outermost: ExprId = e;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(outermost);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) === null) break;
    outermost = parent;
  }
  return outermost;
}

export function isObjectOfElement(hir: Pinned<FileInInArena>, bound: BoundInGrowable, object: ExprId): boolean {
  const object2 = findOutermostCast(hir, bound, object);
  const parentOfExpr = bound.parentOfExpr(object2);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const parent = parentOfExpr.value;
    if (exprIdIsSome(parent)) {
      const kind = hir.exprs[parent].kind;
      if (kind.kind === ExprKindTag.Index && kind.obj === object2) return true;
      return false;
    }
  }
  return false;
}

export function isObjectOfOwnMemberOfArguments(hir: Pinned<FileInInArena>, bound: BoundInGrowable, object: ExprId): boolean {
  const object2 = findOutermostCast(hir, bound, object);
  const parentOfExpr = bound.parentOfExpr(object2);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const access = parentOfExpr.value;
  const exprKind = access < hir.exprs.length ? hir.exprs[access].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
    const { obj, name } = exprKind;
    return obj === object2 && (name === length || name === callee);
  }
  if (exprKind !== null && exprKind.kind === ExprKindTag.Index) {
    const { obj, index } = exprKind;
    return obj === object2 && hir.exprs[index].kind.kind === ExprKindTag.Number;
  }
  return false;
}

export function isObjectOfRead(hir: Pinned<FileInInArena>, bound: BoundInGrowable, object: ExprId): boolean {
  const object2 = findOutermostCast(hir, bound, object);
  const parentOfExpr = bound.parentOfExpr(object2);
  if (!(parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value))) return false;
  const access = parentOfExpr.value;
  const kind = hir.exprs[access].kind;
  if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return false;
  if (kind.obj !== object2) return false;
  const access2 = findOutermostCast(hir, bound, access);
  if (bound.getAssignmentTarget(hir, access2) !== null) return false;
  const boundParentOfExpr = bound.parentOfExpr(access2);
  if (boundParentOfExpr.kind !== ParentKind.Expr) return true;
  const user = boundParentOfExpr.value;
  const exprKind = user < hir.exprs.length ? hir.exprs[user].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete) return false;
  if (exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.TaggedTemplate)) {
    const call = exprKind.value;
    return hir.calls[call].callee !== access2;
  }
  return true;
}

function isConditionOrUnused(hir: Pinned<FileInInArena>, node: ExprId, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Expr:
      return true;
    case StmtKindTag.If:
      return node === kind.test;
    case StmtKindTag.While:
      return node === kind.test;
    case StmtKindTag.DoWhile:
      return node === kind.test;
    case StmtKindTag.For: {
      const { test, update } = kind;
      return node === test || node === update;
    }
    default:
      return false;
  }
}

/** Returns true if the code around `value` tests it and passes it nowhere. */
function isOnlyTested(hir: Pinned<FileInInArena>, bound: BoundInGrowable, value: ExprId): boolean {
  let node: ExprId = value;
  for (;;) {
    node = findOutermostCast(hir, bound, node);
    const parentOfExpr = bound.parentOfExpr(node);
    if (!(parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value))) {
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const statement = parentOfExpr.value;
        return isConditionOrUnused(hir, node, statement);
      }
      return false;
    }
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) return true;
        break;
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.EqEqEq:
          case BinOp.NotEqEq:
            return true;
          case BinOp.EqEq:
          case BinOp.NotEq: {
            const { left, right } = kind;
            // Beside a string or a number, `==` converts the object.
            const other = node === left ? right : left;
            const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, other)].kind;
            if (kind2.kind === ExprKindTag.Null || (kind2.kind === ExprKindTag.Ident && kind2.value === KNOWN_undefined)) return true;
            return false;
          }
          case BinOp.In: {
            const right = kind.right;
            return node === right;
          }
          case BinOp.And:
          case BinOp.Comma: {
            const left = kind.left;
            if (node === left) return true;
            node = parent;
            continue;
          }
          case BinOp.Or:
          case BinOp.Nullish:
            node = parent;
            continue;
        }
        break;
      case ExprKindTag.Cond: {
        const test = kind.test;
        if (node === test) return true;
        node = parent;
        continue;
      }
    }
    return false;
  }
}

/** Returns true if the code around `import.meta` writes a member that holds the path of the file. */
export function writesImportMetaPath(hir: Pinned<FileInInArena>, bound: BoundInGrowable, importMeta: ExprId): boolean {
  const object = findOutermostCast(hir, bound, importMeta);
  const parentOfExpr = bound.parentOfExpr(object);
  if (!(parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value))) return false;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    const isTarget = left.length > 0 && left[0] === object;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    const name = left2.length > 0 ? hir.exprs[left2[0]].kind : null;
    const key = fileInMemberKey(hir, hir.calls[call].callee);
    let defines: boolean = false;
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const name = getValueOfMemberKey(key[1]);
      if (name === KNOWN_defineProperty || name === KNOWN_set) defines = true;
    }
    return isTarget && defines && !(name !== null && name.kind === ExprKindTag.String && !holdsPath(name.value));
  }
  const key = fileInMemberKey(hir, user);
  let isPath: boolean;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const obj = key[0];
    const name = getValueOfMemberKey(key[1]);
    isPath = obj === object && holdsPath(name);
  } else if (key !== null && key[1].kind === MemberKeyKind.Computed) {
    const obj = key[0];
    isPath = obj === object;
  } else {
    isPath = false;
  }
  const access = findOutermostCast(hir, bound, user);
  const boundParentOfExpr = bound.parentOfExpr(access);
  let isDeleted: boolean = false;
  if (boundParentOfExpr.kind === ParentKind.Expr) {
    const user = boundParentOfExpr.value;
    const exprKind = user < hir.exprs.length ? hir.exprs[user].kind : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete) isDeleted = true;
  }
  return isPath && (isDeleted || storesPath(hir, bound, access));
}

function holdsPath(name: SemaAtom): boolean {
  "use inline";
  if (name === url || name === path || name === meta_dir || name === meta_dirname || name === meta_filename) return true;
  return false;
}

function storesPath(hir: Pinned<FileInInArena>, bound: BoundInGrowable, member: ExprId): boolean {
  // Bun fills in every path, so `??=` and `||=` store nothing.
  const assignmentTarget = bound.getAssignmentTarget(hir, member);
  if (
    (assignmentTarget !== null &&
      assignmentTarget.kind === AssignmentTargetKind.Assign &&
      assignmentTarget.value !== 255 &&
      ((assignmentTarget.value as BinOp) === BinOp.Nullish || (assignmentTarget.value as BinOp) === BinOp.Or)) ||
    assignmentTarget === null
  )
    return false;
  if (assignmentTarget !== null && assignmentTarget.kind === AssignmentTargetKind.Assign && assignmentTarget.value === 255)
    return !storesOwnValue(hir, bound, member);
  return true;
}

/** `import.meta.url = import.meta.url` */
function storesOwnValue(hir: Pinned<FileInInArena>, bound: BoundInGrowable, member: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(member);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const assignment = parentOfExpr.value;
  const kind = hir.exprs[assignment].kind;
  if (kind.kind !== ExprKindTag.Assign) return false;
  const { target, value } = kind;
  if (target !== member) return false;
  const f = (member: ExprId): MemberKey | null => {
    const exprId = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, member));
    if (exprId === null) return null;
    const [object, key] = exprId;
    const object2 = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    return object2.kind === ExprKindTag.ImportMeta ? key : null;
  };
  const targetF = f(target);
  const f2 = (member: ExprId): MemberKey | null => {
    const exprId = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, member));
    if (exprId === null) return null;
    const [object, key] = exprId;
    const object2 = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    return object2.kind === ExprKindTag.ImportMeta ? key : null;
  };
  const f22 = f2(value);
  return (
    targetF !== null &&
    targetF.kind === MemberKeyKind.Name &&
    f22 !== null &&
    f22.kind === MemberKeyKind.Name &&
    targetF.value === f22.value
  );
}

/** Returns true if the file stores to or defines a member that is named as a path of `import.meta`. */
export function mayWritePathUnderAlias(hir: Pinned<FileInInArena>, bound: BoundInGrowable): boolean {
  const end = hir.exprs.length;
  let found: boolean = false;
  for (let item = 0; item < end; item++) {
    let holds: boolean;
    block: {
      const key = fileInMemberKey(hir, item);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) {
        holds = false;
        break block;
      }
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (name === KNOWN_defineProperty || name === KNOWN_set) {
        const parentOfExpr = bound.parentOfExpr(item);
        if (parentOfExpr.kind === ParentKind.Expr) {
          const call = parentOfExpr.value;
          const kind = hir.exprs[call].kind;
          if (kind.kind === ExprKindTag.Call) {
            const call = kind.value;
            const range = hir.calls[call].args.range();
            const all = hir.ids;
            const [from, to] = range;
            holds = hir.calls[call].callee === item;
            if (holds) {
              const from2 = from + 1;
              const exprKind = from2 < to ? hir.exprs[exprIdFrom(all[from2])].kind : null;
              holds = exprKind !== null && exprKind.kind === ExprKindTag.String && holdsPath(exprKind.value);
            }
            break block;
          }
        }
      }
      const object2 = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
      const holds2 =
        holdsPath(name) && holdsFor(object2, exprKind => !(exprKind.kind === ExprKindTag.This || exprKind.kind === ExprKindTag.ImportMeta));
      holds = holds2 && bound.parentOfExpr(item).kind !== ParentKind.None && storesPath(hir, bound, findOutermostCast(hir, bound, item));
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

export function mayModifyImportMeta(hir: Pinned<FileInInArena>, bound: BoundInGrowable, importMeta: ExprId): boolean {
  const object = findOutermostCast(hir, bound, importMeta);
  const parentOfExpr = bound.parentOfExpr(object);
  if (!(parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value))) {
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr.value;
      return hir.pats[hir.varDecls[declaration].pat].kind.kind !== PatKindTag.Object;
    }
    return !isOnlyTested(hir, bound, object);
  }
  const access = parentOfExpr.value;
  const kind = hir.exprs[access].kind;
  let name: SemaAtom | null;
  if (kind.kind === ExprKindTag.Dot && kind.obj === object) name = kind.name;
  else if (kind.kind === ExprKindTag.Index && kind.obj === object) name = null;
  else return !isOnlyTested(hir, bound, object);
  const access2 = findOutermostCast(hir, bound, access);
  if (bound.getAssignmentTarget(hir, access2) !== null) return true;
  const boundParentOfExpr = bound.parentOfExpr(access2);
  if (boundParentOfExpr.kind !== ParentKind.Expr) return false;
  const user = boundParentOfExpr.value;
  const exprKind = user < hir.exprs.length ? hir.exprs[user].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete) return true;
  if (exprKind !== null && exprKind.kind === ExprKindTag.TaggedTemplate) {
    const call = exprKind.value;
    return hir.calls[call].callee === access2;
  }
  if (exprKind !== null && exprKind.kind === ExprKindTag.Call) {
    const call = exprKind.value;
    if (hir.calls[call].callee === access2) return !(name !== null && holdsFor(name, name2 => name2 === require || name2 === resolve));
  }
  return false;
}
