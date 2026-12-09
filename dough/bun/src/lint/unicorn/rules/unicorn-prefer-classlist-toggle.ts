"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression, getMemberExpr, plain, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isSameInnerExpression } from "../../oxlint/same-expression.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefers the use of `element.classList.toggle(className, condition)` over conditional add/remove patterns. */
export class PreferClasslistToggle implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-classlist-toggle", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]).withStmts([StmtTag.If]);
  }

  static new(given: Lasting<Json[]>): PreferClasslistToggle {
    return new PreferClasslistToggle();
  }

  start(file: File): true | null {
    "use inline";
    return (findName(file, "classList") !== null && findName(file, "add") !== null && findName(file, "remove") !== null) || null;
  }

  onStmt(ifStmt: Stmt, cx: Pinned<Cx<PreferClasslistToggle>>): void {
    const kind = ifStmt.kind();
    if (kind.kind === StmtKindTag.If && kind.no !== null) {
      const { test, yes } = kind;
      const no = kind.no;
      const consequent = extractSingleExpressionFromStatement(yes);
      if (consequent !== null) {
        const alternate = extractSingleExpressionFromStatement(no);
        if (alternate !== null) {
          const addRemovePair = identifyAddRemovePair(consequent, alternate);
          if (addRemovePair !== null) {
            const [addCall, isAddFirst] = addRemovePair;
            const gone = pinned(
              cx.report(ifStmt, PREFER_CLASSLIST_TOGGLE).fix((fixer): Pinned<Fix> | null => {
                const member = getMemberExpr(addCall.callee());
                if (member === null) return null;
                const buf = toggle(member, addCall, test, isAddFirst, ";");
                if (buf === null) return null;
                return fixerReplace<Stmt, Pinned<Buf>>(fixer, ifStmt, buf);
              }),
            );
            gone.drop();
          }
        }
      }
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferClasslistToggle>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Cond) return;
    const { test, yes: consequent, no: alternate } = kind;
    const addRemovePair = identifyAddRemovePair(consequent, alternate);
    if (addRemovePair !== null) {
      const [addCall, isAddFirst] = addRemovePair;
      const gone = pinned(
        cx.report(consequent.outerSpan().to(alternate.outerSpan()), PREFER_CLASSLIST_TOGGLE).fix((fixer): Pinned<Fix> | null => {
          const member = getMemberExpr(addCall.callee());
          if (member === null) return null;
          const buf = toggle(member, addCall, test, isAddFirst, "");
          if (buf === null) return null;
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, buf);
        }),
      );
      gone.drop();
    }
    // `a.classList[b ? "add" : "remove"](c)`
    const plain2 = plain(e);
    const node = plain2 !== null ? plain2.parent() : null;
    if (node !== null && node.kind === NodeKind.Expr) {
      const parent = node.value;
      if (parent.tag() === ExprTag.Index) {
        const parentPlain = plain(parent);
        const node = parentPlain !== null ? parentPlain.parent() : null;
        if (node !== null && node.kind === NodeKind.Expr) {
          const grandParent = node.value;
          checkComputedMemberCall(grandParent, cx);
        }
      }
    }
  }
}

const PREFER_CLASSLIST_TOGGLE: Message = Message.new("", "Prefer `classList.toggle()` over `classList.add()` and `classList.remove()`");

/**
 * Prints `object.toggle(class, test)`, where `member` is `object.add`. Uses `!(test)` if `add` is in the `else`
 * branch.
 */
function toggle(member: Expr, call: Call, test: Expr, isAddFirst: boolean, end: string): Pinned<Buf> | null {
  let not: Bytes;
  let close: Bytes;
  if (isAddFirst) {
    not = NOTHING;
    close = letters(")");
  } else {
    not = letters("!(");
    close = letters("))");
  }
  const classNameArg = call.args().first(Expr);
  if (classNameArg === null) return null;
  const memberObject = member.object();
  if (memberObject === null) return null;
  return concat(source(memberObject), letters(".toggle("), source(classNameArg), letters(", "), not, source(test), close, bytesNear(end));
}

function source(it: Expr): Bytes {
  "use inline";
  return slice(it.file, it.outerSpan());
}

/** The `e` in `e;` or `{ e; }`. */
function extractSingleExpressionFromStatement(stmt: Stmt): Expr | null {
  const kind = stmt.kind();
  let stmt2: Stmt;
  if (kind.kind === StmtKindTag.Block && kind.value.getLen(Stmt) === 1) {
    const body = kind.value;
    const stmt = body.first(Stmt);
    if (stmt === null) return null;
    stmt2 = stmt;
  } else {
    stmt2 = stmt;
  }
  const kind2 = stmt2.kind();
  if (kind2.kind === StmtKindTag.Expr) return kind2.value;
  return null;
}

/** The call, the `a.classList` and the name in `a.classList.name(b)`. */
function asClasslistCall(expr: Expr): [Call, Expr, Name] | null {
  if (expr.isParenthesized()) return null;
  const call = expr.asCall();
  if (call === null) return null;
  const member = asStaticMember(call.callee());
  if (member === null) return null;
  const kind = member.kind();
  if (kind.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = kind;
  const classlist = asStaticMember(obj);
  if (classlist === null) return null;
  let holds: boolean = call.args().getLen(Expr) === 1 && !call.isOptional() && !member.isOptional();
  if (holds) {
    const args = call.args().first(Expr);
    if (args === null) return null;
    holds = args.tag() !== ExprTag.Spread;
  }
  let isPlainClasslistCall = holds;
  if (isPlainClasslistCall) {
    const kind = classlist.kind();
    isPlainClasslistCall = kind.kind === ExprKindTag.Dot && kind.name.name.is("classList");
  }
  return isPlainClasslistCall ? [call, classlist, name.name] : null;
}

function asStaticMember(it: Expr): Expr | null {
  const innerExpression = getInnerExpression(it);
  return !innerExpression.isChainRoot() && !innerExpression.isPrivateMember() ? innerExpression : null;
}

/** The `add` call, and whether it comes first. */
function identifyAddRemovePair(first: Expr, second: Expr): [Call, boolean] | null {
  const classlistCall = asClasslistCall(first);
  if (classlistCall === null) return null;
  const [classlistCallFirst, firstClasslist, firstName] = classlistCall;
  const call = asClasslistCall(second);
  if (call === null) return null;
  const [callSecond, secondClasslist, secondName] = call;
  const bytes = firstName.bytes();
  const secondNameBytes = secondName.bytes();
  let isAddFirst: boolean;
  if (isText(bytes, "add") && isText(secondNameBytes, "remove")) isAddFirst = true;
  else if (isText(bytes, "remove") && isText(secondNameBytes, "add")) isAddFirst = false;
  else return null;
  const left = classlistCallFirst.args().first(Expr);
  if (left === null) return null;
  const right = callSecond.args().first(Expr);
  if (right === null) return null;
  let sameInnerExpression = isSameInnerExpression(left, right);
  if (sameInnerExpression) {
    const left = firstClasslist.object();
    if (left === null) return null;
    const right = secondClasslist.object();
    if (right === null) return null;
    sameInnerExpression = isSameInnerExpression(left, right);
  }
  return sameInnerExpression ? [isAddFirst ? classlistCallFirst : callSecond, isAddFirst] : null;
}

function checkComputedMemberCall(e: Expr, cx: Pinned<Cx<PreferClasslistToggle>>): void {
  const it = e.asCall();
  if (!(it !== null && it.args().getLen(Expr) === 1 && !it.isOptional())) return;
  const computed = getMemberExpr(it.callee());
  if (!(computed !== null && !computed.isOptional())) return;
  const kind = computed.kind();
  if (kind.kind !== ExprKindTag.Index) return;
  const { obj, index } = kind;
  const indexKind = index.kind();
  if (indexKind.kind !== ExprKindTag.Cond) return;
  const { test, yes, no } = indexKind;
  const string2 = getInnerExpression(yes).asString();
  const bytes = string2 !== null ? string2.bytes() : null;
  const string3 = getInnerExpression(no).asString();
  const bytes2 = string3 !== null ? string3.bytes() : null;
  let isAddFirst: boolean;
  if (bytes !== null && isText(bytes, "add") && bytes2 !== null && isText(bytes2, "remove")) isAddFirst = true;
  else if (bytes !== null && isText(bytes, "remove") && bytes2 !== null && isText(bytes2, "add")) isAddFirst = false;
  else return;
  const isAddFirst2 = isAddFirst;
  // `a.classList`, `(a?.["classList"])`
  const classlist = getInnerExpression(obj);
  const holds = index.isParenthesized() || isSomeAnd(it.args().first(Expr), args => args.tag() === ExprTag.Spread);
  if (holds || !(classlist.tag() === ExprTag.Dot || classlist.isChainRoot()) || staticPropertyName(classlist)?.is("classList") !== true)
    return;
  const gone = pinned(
    cx.report(e, PREFER_CLASSLIST_TOGGLE).fix((fixer): Pinned<Fix> | null => {
      const buf = toggle(computed, it, test, isAddFirst2, "");
      if (buf === null) return null;
      return fixerReplace<Expr, Pinned<Buf>>(fixer, e, buf);
    }),
  );
  gone.drop();
}
