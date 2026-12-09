"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { type Aim, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Vec, chunkByList, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { u32AndU32CmpOrd2 } from "../../common/answers.ts";
import { type BoundInGrowable, ClassOwnerKind, type FnOwner, FnOwnerKind, MemberOwnerKind, ParentKind, PatParentKind } from "./index.ts";
import { fillIn as parentsFillIn } from "./parents.ts";
import {
  type ExprId,
  ExprKindTag,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  IdList,
  type PatId,
  type PatPropId,
  type PropId,
  type StmtId,
  StmtKindTag,
  fnIdIsNone,
  fnIdIsSome,
} from "../hir.ts";
import type { FileInInArena } from "../node.ts";
import { sharedSortUnstableByKey } from "../util.ts";

/** Fills in `b` as `bindForLintIn` describes. Returns false if the file needs the binder. */
export function fillIn(f: Pinned<FileInInArena>, b: BoundInGrowable): boolean {
  if (!parentsFillIn(f, b, true) || !functions(f, b)) return false;
  if (56 < b.exprKindCounts.length && b.exprKindCounts.room[56] > 0) Yields.new(f, b).list();
  return true;
}

/** The end of the function that `owner` owns. */
function endOf(f: Pinned<FileInInArena>, owner: FnOwner): u32 {
  switch (owner.kind) {
    case FnOwnerKind.Expr: {
      const e = owner.value;
      return e < f.exprs.length ? f.exprs[e].end : 0;
    }
    case FnOwnerKind.Stmt: {
      const s = owner.value;
      return s < f.stmts.length ? f.stmts[s].loc.end : 0;
    }
    case FnOwnerKind.Member: {
      const m = owner.value;
      return m < f.members.length ? f.members[m].loc.end : 0;
    }
    case FnOwnerKind.Type: {
      const t = owner.value;
      return t < f.types.length ? f.types[t].end : 0;
    }
    case FnOwnerKind.None:
      return 0;
  }
}

/**
 * The position from which the source text is inside the function. That's after its decorators and
 * its name, which can be computed.
 */
function startOf(f: Pinned<FileInInArena>, func: Func): u32 {
  "use inline";
  const at = func.typeParams.start;
  const kind = func.kind;
  if (kind === FnKind.Arrow || kind === FnKind.StaticBlock) return func.start;
  if (at < f.typeParams.length) {
    const first = f.typeParams[at];
    if (!func.typeParams.isEmpty()) return first.start;
  }
  return func.anchor;
}

/**
 * Fills in `FnInfo.enclosing` and `FnInfo.returns`. On entry, `b.ids` has the file's `return`
 * statements.
 *
 * A function comes after the functions nested in it, so anything in its range that no earlier
 * function has claimed is directly in it. Returns false if the lists aren't in that order.
 */
function functions(f: Pinned<FileInInArena>, b: BoundInGrowable): boolean {
  const fns = b.fns.all();
  const ids = b.ids;
  // A linked list of the functions that no function has claimed yet. This is the last one, and
  // each one's `enclosing` temporarily points to the one before it.
  let open: FnId = FN_ID_NONE;
  // The unclaimed `return` statements are `ids[..pending]`. Those at `ids[read..found]` end after
  // every function seen so far.
  const found = ids.length;
  let pending: usize = 0;
  let read: usize = 0;
  // The end of the last `return` statement read.
  let lastReturn: u32 = 0;
  const all = f.fns;
  for (let i = 0; i < all.length; i++) {
    const func = all[i];
    const start = startOf(f, func);
    const end = endOf(f, fns[i].owner);
    for (;;) {
      if (!(open < f.fns.length && open < fns.length)) break;
      const inner = f.fns[open];
      if (inner.start < start) break;
      if (endOf(f, fns[open].owner) > end) return false;
      const old = fns[open].enclosing;
      fns[open] = fns[open].withEnclosing(i >>> 0);
      open = old;
    }
    const at = open;
    if (at < fns.length && endOf(f, fns[at].owner) > start) return false;
    const old = open;
    open = i >>> 0;
    fns[i] = fns[i].withEnclosing(old);
    if (func.body.kind !== FnBodyKind.Block) continue;
    while (read < found) {
      const at = ids.room[read];
      if (at >= f.stmts.length) break;
      const statement = f.stmts[at];
      if (statement.loc.end > end) break;
      if (!(statement.start >= start || statement.loc.end <= start)) break;
      // `return function () {}` ends where the function ends.
      if (statement.loc.end < lastReturn) return false;
      lastReturn = statement.loc.end;
      ids.room[pending] = ids.room[read];
      pending += 1;
      read += 1;
    }
    let count = 0;
    for (let i2 = pending - 1; i2 >= 0; i2--) {
      const s = ids.room[i2];
      if (!(s < f.stmts.length && f.stmts[s].start >= start)) break;
      count++;
    }
    const first = pending - count;
    if (first < pending) {
      fns[i] = fns[i].withReturns(IdList.new<StmtId>(ids.length, (pending - first) >>> 0));
      ids.addFromWithin(first, pending);
      pending = first;
    }
  }
  for (;;) {
    if (open >= fns.length) break;
    const old = fns[open].enclosing;
    fns[open] = fns[open].withEnclosing(FN_ID_NONE);
    open = old;
  }
  return true;
}

/** A node on the path up from a `yield`. */
const enum AncestorKind {
  Expr,
  Stmt,
  Pat,
}
type Ancestor =
  | { readonly kind: AncestorKind.Expr; readonly value: ExprId }
  | { readonly kind: AncestorKind.Stmt; readonly value: StmtId }
  | { readonly kind: AncestorKind.Pat; readonly value: PatId };

const enum NextKind {
  At,
  /** The function that the `yield` belongs to, or `NONE` if there isn't one. */
  Is,
}
type Next = { readonly kind: NextKind.At; readonly value: Ancestor } | { readonly kind: NextKind.Is; readonly value: FnId };

/** Fills in `FnInfo.yields` with what `forEachYieldExpression` finds. */
class Yields implements Value {
  constructor(
    readonly f: Pinned<FileInInArena>,
    readonly b: BoundInGrowable,
    /** For each node that a walk has passed through, the function where that walk ended. */
    readonly fnOfExpr: Inline<Pinned<Vec<FnId | null>>>,
    readonly fnOfStmt: Inline<Pinned<Vec<FnId | null>>>,
    readonly fnOfPat: Inline<Pinned<Vec<FnId | null>>>,
  ) {}

  static new(f: Pinned<FileInInArena>, b: BoundInGrowable): Yields {
    "use inline";
    return new Yields(
      f,
      b,
      /* fnOfExpr */ vecOf<u32 | null>(filled<u32 | null>(f.exprs.length, null)),
      /* fnOfStmt */ vecOf<u32 | null>(filled<u32 | null>(f.stmts.length, null)),
      /* fnOfPat */ vecOf<u32 | null>(filled<u32 | null>(f.pats.length, null)),
    );
  }

  list(this: Pinned<Yields>): void {
    const f = this.f;
    const found = pinned(new Vec<[u32, u32]>());
    const passed = pinned(new Vec<Ancestor>());
    const all = f.exprs;
    for (let i = 0; i < all.length; i++) {
      if (all[i].kind.kind === ExprKindTag.Yield) {
        const function_ = this.functionOf(i >>> 0, passed);
        if (fnIdIsSome(function_)) found.push([function_, i >>> 0]);
      }
    }
    sharedSortUnstableByKey(found.all(), (it: [FnId, u32]): [u32, u32] => [it[0], it[1]], u32AndU32CmpOrd2);
    for (const yieldsOfFn of chunkByList(found.all(), (a, b) => a[0] === b[0])) {
      const at = yieldsOfFn[0][0];
      if (at < this.b.fns.length) {
        this.b.fns.room[at] = this.b.fns.room[at].withYields(IdList.new<ExprId>(this.b.ids.length, yieldsOfFn.length));
        for (const item of yieldsOfFn) this.b.ids.push(item[1]);
      }
    }
  }

  /**
   * Walks up from `e` to its function. Each node is only walked through once, because a later
   * walk that reaches it reuses the cached result.
   */
  functionOf(this: Pinned<Yields>, e: ExprId, passed: Pinned<Vec<Ancestor>>): FnId {
    let at: Ancestor = { kind: AncestorKind.Expr, value: e };
    let function_: FnId;
    for (;;) {
      let known: Aim<FnId | null> | null;
      switch (at.kind) {
        case AncestorKind.Expr: {
          const it = at.value;
          known = it < this.fnOfExpr.length ? oneOf(this.fnOfExpr.room, it) : null;
          break;
        }
        case AncestorKind.Stmt: {
          const it = at.value;
          known = it < this.fnOfStmt.length ? oneOf(this.fnOfStmt.room, it) : null;
          break;
        }
        case AncestorKind.Pat: {
          const it = at.value;
          known = it < this.fnOfPat.length ? oneOf(this.fnOfPat.room, it) : null;
          break;
        }
      }
      if (known === null) {
        function_ = FN_ID_NONE;
        break;
      }
      if (known !== null && aimed<u32 | null>(known) !== null) {
        const function2 = aimed<u32 | null>(known)!;
        function_ = function2;
        break;
      }
      const unknown_ = known as Aim<u32 | null>;
      // A placeholder until the walk ends.
      aim<u32 | null>(unknown_, FN_ID_NONE);
      passed.push(at);
      const above = this.above(at);
      if (above.kind === NextKind.At) {
        const above2 = above.value;
        at = above2;
      } else {
        function_ = above.value;
        break;
      }
    }
    for (const ancestor of passed.drainFrom(0)) {
      switch (ancestor.kind) {
        case AncestorKind.Expr: {
          const it = ancestor.value;
          this.fnOfExpr.room[it] = function_;
          break;
        }
        case AncestorKind.Stmt: {
          const it = ancestor.value;
          this.fnOfStmt.room[it] = function_;
          break;
        }
        case AncestorKind.Pat: {
          const it = ancestor.value;
          this.fnOfPat.room[it] = function_;
          break;
        }
      }
    }
    return function_;
  }

  above(this: Pinned<Yields>, at: Ancestor): Next {
    const { f, b } = this;
    switch (at.kind) {
      case AncestorKind.Expr: {
        const e = at.value;
        const parentOfExpr = b.parentOfExpr(e);
        let p: PatPropId;
        let p2: PropId;
        arm2: {
          switch (parentOfExpr.kind) {
            case ParentKind.Expr: {
              const above = parentOfExpr.value;
              return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: above } };
            }
            case ParentKind.Stmt:
              return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: parentOfExpr.value } };
            case ParentKind.VarInit: {
              const d = parentOfExpr.value;
              const s = d < b.varStmt.length ? b.varStmt.room[d] : null;
              return s !== null ? { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: s } } : NOWHERE;
            }
            case ParentKind.Case: {
              const c = parentOfExpr.value;
              const s = c < b.caseStmt.length ? b.caseStmt.room[c] : null;
              return s !== null ? { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: s } } : NOWHERE;
            }
            case ParentKind.ParamDefault: {
              const p = parentOfExpr.value;
              const func = p < b.paramFn.length ? b.paramFn.room[p] : null;
              return func !== null ? { kind: NextKind.Is, value: func } : NOWHERE;
            }
            case ParentKind.PatPropDefault:
              p = parentOfExpr.value;
              break;
            case ParentKind.PatKey:
              p = parentOfExpr.value;
              break;
            case ParentKind.PatElemDefault: {
              const p = parentOfExpr.value;
              return p < f.patElems.length ? { kind: NextKind.At, value: { kind: AncestorKind.Pat, value: f.patElems[p].pat } } : NOWHERE;
            }
            case ParentKind.Prop:
              p2 = parentOfExpr.value;
              break arm2;
            case ParentKind.PropKey:
              p2 = parentOfExpr.value;
              break arm2;
            case ParentKind.MethodKey:
              p2 = parentOfExpr.value;
              break arm2;
            case ParentKind.MemberKey: {
              const m = parentOfExpr.value;
              const memberOwner = m < b.memberOwner.length ? b.memberOwner.room[m] : null;
              if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
                const c = memberOwner.value;
                const classOwner = c < b.classOwner.length ? b.classOwner.room[c] : null;
                if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
                  return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: classOwner.value } };
                }
                if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
                  return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: classOwner.value } };
                }
                return NOWHERE;
              }
              return NOWHERE;
            }
            case ParentKind.MemberInit: {
              const m = parentOfExpr.value;
              const memberOwner = m < b.memberOwner.length ? b.memberOwner.room[m] : null;
              if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
                const c = memberOwner.value;
                const classOwner = c < b.classOwner.length ? b.classOwner.room[c] : null;
                if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
                  return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: classOwner.value } };
                }
                if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
                  return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: classOwner.value } };
                }
                return NOWHERE;
              }
              return NOWHERE;
            }
            case ParentKind.ClassExtends: {
              const c = parentOfExpr.value;
              const classOwner = c < b.classOwner.length ? b.classOwner.room[c] : null;
              if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
                return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: classOwner.value } };
              }
              if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
                return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: classOwner.value } };
              }
              return NOWHERE;
            }
            case ParentKind.ClassDecorator: {
              const c = parentOfExpr.value;
              const classOwner = c < b.classOwner.length ? b.classOwner.room[c] : null;
              if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
                return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: classOwner.value } };
              }
              if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
                return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: classOwner.value } };
              }
              return NOWHERE;
            }
            case ParentKind.MemberDecorator: {
              const m = parentOfExpr.value;
              // "visits only the computed name of a method, an accessor or a constructor"
              if (m < f.members.length) {
                const member = f.members[m];
                if (fnIdIsNone(member.func)) {
                  const memberOwner = m < b.memberOwner.length ? b.memberOwner.room[m] : null;
                  if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
                    const c = memberOwner.value;
                    const classOwner = c < b.classOwner.length ? b.classOwner.room[c] : null;
                    if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
                      return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: classOwner.value } };
                    }
                    if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
                      return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: classOwner.value } };
                    }
                    return NOWHERE;
                  }
                  return NOWHERE;
                }
              }
              return NOWHERE;
            }
            case ParentKind.FnBody: {
              const func = parentOfExpr.value;
              // Anything but the expression body is a parameter's decorator.
              const fnBody = func < f.fns.length ? f.fns[func].body : null;
              if (fnBody !== null && fnBody.kind === FnBodyKind.Expr) {
                const body = fnBody.value;
                if (body === e) return { kind: NextKind.Is, value: func };
              }
              return NOWHERE;
            }
            case ParentKind.ParamDecorator:
            case ParentKind.EnumInit:
            case ParentKind.Module:
            case ParentKind.File:
            case ParentKind.None:
              return NOWHERE;
          }
          return p < f.patProps.length ? { kind: NextKind.At, value: { kind: AncestorKind.Pat, value: f.patProps[p].value } } : NOWHERE;
        }
        return p2 < b.propOwner.length ? { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: b.propOwner.room[p2] } } : NOWHERE;
        break;
      }
      case AncestorKind.Stmt: {
        const s = at.value;
        const parentOfStmt = b.parentOfStmt(s);
        if (
          s >= f.stmts.length ||
          (s < f.stmts.length &&
            (f.stmts[s].kind.kind === StmtKindTag.Enum ||
              f.stmts[s].kind.kind === StmtKindTag.Interface ||
              f.stmts[s].kind.kind === StmtKindTag.Module ||
              f.stmts[s].kind.kind === StmtKindTag.TypeAlias ||
              f.stmts[s].kind.kind === StmtKindTag.Fn))
        )
          return NOWHERE;
        if (parentOfStmt.kind === ParentKind.Stmt) {
          const above = parentOfStmt.value;
          return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: above } };
        }
        if (parentOfStmt.kind === ParentKind.FnBody) {
          const func = parentOfStmt.value;
          // "visits a static block like any statement"
          const fnInfo = func < b.fns.length ? b.fns.room[func] : null;
          if (
            func < f.fns.length &&
            f.fns[func].kind === FnKind.StaticBlock &&
            fnInfo !== null &&
            fnInfo.owner.kind === FnOwnerKind.Member
          ) {
            const m = fnInfo.owner.value;
            const memberOwner = m < b.memberOwner.length ? b.memberOwner.room[m] : null;
            if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
              const c = memberOwner.value;
              // `forEachYieldExpression` doesn't descend into types.
              const classOwner = c < b.classOwner.length ? b.classOwner.room[c] : null;
              if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
                return { kind: NextKind.At, value: { kind: AncestorKind.Expr, value: classOwner.value } };
              }
              if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
                return { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: classOwner.value } };
              }
              return NOWHERE;
            }
            return NOWHERE;
          }
          return { kind: NextKind.Is, value: func };
        }
        return NOWHERE;
      }
      case AncestorKind.Pat: {
        const p = at.value;
        const patParent = p < b.patParent.length ? b.patParent.room[p] : null;
        if (patParent !== null && (patParent.kind === PatParentKind.Prop || patParent.kind === PatParentKind.Elem)) {
          const above = patParent.first;
          return { kind: NextKind.At, value: { kind: AncestorKind.Pat, value: above } };
        }
        if (patParent !== null && patParent.kind === PatParentKind.Var) {
          const d = patParent.value;
          const s = d < b.varStmt.length ? b.varStmt.room[d] : null;
          return s !== null ? { kind: NextKind.At, value: { kind: AncestorKind.Stmt, value: s } } : NOWHERE;
        }
        if (patParent !== null && patParent.kind === PatParentKind.Param) {
          const param = patParent.value;
          const func = param < b.paramFn.length ? b.paramFn.room[param] : null;
          return func !== null ? { kind: NextKind.Is, value: func } : NOWHERE;
        }
        return NOWHERE;
      }
    }
    unreachable();
  }
}

const NOWHERE: Next = { kind: NextKind.Is, value: FN_ID_NONE };
