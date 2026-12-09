"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsFunc } from "../../ast/node.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression, getMemberExpr, isComputed, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallows returning values wrapped in `Promise.resolve` or `Promise.reject` in an async function or a
 * `Promise#then`/`catch`/`finally` callback.
 */
export class NoUselessPromiseResolveReject implements Value {
  constructor(readonly allowReject: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-promise-resolve-reject", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["resolve", "reject"]);
  }

  static new(options: Lasting<Json[]>): NoUselessPromiseResolveReject {
    "use inline";
    return new NoUselessPromiseResolveReject(objectBoolOr(optionsObject(options, 0), "allowReject", false));
  }

  start(file: File): State | null {
    let name = findName(file, "Promise") !== null;
    if (name) {
      const all: Lasting<string[]> = [METHODS[0], METHODS[1]];
      name = all.some(x => findName(file, x) !== null);
    }
    return name
      ? new State([fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1])], AncestorMemo.default(), AncestorMemo.default())
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessPromiseResolveReject, State>>): void {
    this.check(e, cx);
  }

  check(e: Expr, cx: Pinned<Cx<NoUselessPromiseResolveReject, State>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberName = call.callee().memberName();
    if (memberName !== null) {
      const name = memberName.name;
      if (!(name.eq2(cx.state.methods[0]) || name.eq2(cx.state.methods[1]))) return;
    }
    const memberExpr = getMemberExpr(call.callee());
    const expr = memberExpr !== null ? memberExpr.asDot() : null;
    if (expr === null) return;
    const [obj, name] = expr;
    const bytes = name.bytes();
    let isReject: boolean;
    if (isText(bytes, "resolve")) isReject = false;
    else if (isText(bytes, "reject") && !this.allowReject) isReject = true;
    else return;
    const isReject2 = isReject;
    if (!getInnerExpression(obj).isIdent("Promise") || e.isChainRoot()) return;
    const parent = e.parent();
    let isYield: boolean;
    switch (parent.kind) {
      case NodeKind.Func: {
        const func = parent.value;
        if (func.isArrow()) {
          const body = func.body();
          if (body.kind === FnBodyKind.Expr && body.value.eq2(e)) {
            isYield = false;
            break;
          }
        }
        return;
      }
      case NodeKind.Stmt: {
        const stmt = parent.value;
        if (stmt.tag() === StmtTag.Return) {
          isYield = false;
          break;
        }
        const parentStmt = parent.value;
        if (parentStmt.tag() === StmtTag.Expr && isOnlyStatementOfFunction(parentStmt)) {
          isYield = false;
          break;
        }
        return;
      }
      case NodeKind.Expr: {
        const outer = parent.value;
        const kind = outer.kind();
        if (kind.kind === ExprKindTag.Yield && !kind.star) {
          isYield = true;
          break;
        }
        return;
      }
      default:
        return;
    }
    const isYield2 = isYield;
    const function_ = cx.state.nearestFunction.find({ kind: NodeKind.Expr, value: e }, (given, parent) => asFunction(parent));
    if (function_ === null) return;
    if (!function_.isAsync() && !isPromiseCallback(function_)) return;
    const preferred = isYield2 ? "yield" : "return";
    const report = pinned(cx.report(e, isReject2 ? REJECT : RESOLVE).data("preferred", preferred));
    const isInTryStatement = cx.state.isInTryStatement;
    const gone = pinned(
      report.fix((fixer): Pinned<Fix> | null => {
        const args = call.args().first(Expr);
        const argument = args !== null && call.args().getLen(Expr) === 1 ? args : null;
        if (call.args().getLen(Expr) > 1 || (argument !== null && argument.tag() === ExprTag.Spread)) return null;
        if (isReject2) {
          const isInTryStatement2 = isInTryStatement.find({ kind: NodeKind.Expr, value: e }, (given, parent) => {
            if (parent.kind === NodeKind.Stmt) {
              const stmt = parent.value;
              if (stmt.tag() === StmtTag.Try) return true;
            }
            return asFunction(parent) !== null ? false : null;
          });
          if (isInTryStatement2 === true || (isYield2 && !isValueOfYieldDiscarded(e, parent))) return null;
        }
        const argText = argument !== null ? slice(fixer, argument.outerSpan()) : NOTHING;
        const isArrowFunctionBody = parent.kind === NodeKind.Func;
        if (isReject2) {
          const error = argText.length === 0 ? letters("undefined") : argText;
          if (parent.kind === NodeKind.Expr) {
            const outer = parent.value;
            // `=> Promise.reject(error)` -> `=> { throw error; }`
            return fixerReplace<Span, Pinned<Buf>>(fixer, outer.outerSpan(), concat(letters("throw "), error));
          }
          if (parent.kind === NodeKind.Func) {
            return fixerReplace<Span, Pinned<Buf>>(fixer, e.outerSpan(), concat(letters("{ throw "), error, letters("; }")));
          }
          return fixerReplace<Node, Pinned<Buf>>(fixer, parent, concat(letters("throw "), error, letters(";")));
        }
        if (argument !== null) {
          if (argument.tag() === ExprTag.Object && !argument.isParenthesized()) {
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("("), argText, letters(")")));
          }
          return fixerReplace<Expr, Bytes>(fixer, e, argText);
        }
        if (isArrowFunctionBody) {
          // `=> Promise.resolve()` -> `=> {}`
          return pinned(fixerReplace(fixer, e, "{}"));
        }
        // Everything after the `return` or the `yield`.
        const start =
          parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return
            ? (parent.value.span().start + 6) >>> 0
            : parent.kind === NodeKind.Expr
              ? (parent.value.span().start + 5) >>> 0
              : e.span().start;
        return pinned(fixerRemove(fixer, Span.new(start, e.span().end)));
      }),
    );
    gone.drop();
  }
}

const RESOLVE: Message = Message.new("", "Prefer `{{preferred}} value` over `{{preferred}} Promise.resolve(value)`.");
const REJECT: Message = Message.new("", "Prefer `throw error` over `{{preferred}} Promise.reject(error)`.");

export class State implements Value {
  constructor(
    /** `resolve`, `reject` */
    readonly methods: [Name, Name],
    readonly nearestFunction: Pinned<AncestorMemo<Func>>,
    /** Caches whether a node is inside a `try` statement in the same function. */
    readonly isInTryStatement: Pinned<AncestorMemo<boolean>>,
  ) {}
}

const METHODS: [string, string] = ["resolve", "reject"];

function asFunction(node: Node): Func | null {
  const func = nodeAsFunc(node);
  return func !== null && func.kind() !== FnKind.StaticBlock ? func : null;
}

/** Directives don't count. */
function isOnlyStatementOfFunction(stmt: Stmt): boolean {
  const parent = stmt.parent();
  if (parent.kind !== NodeKind.Func) return false;
  const func = parent.value;
  if (func.kind() === FnKind.StaticBlock) return false;
  const statements = func.bodyStatements();
  if (statements !== null) {
    const len = statements.getLen(Stmt);
    const before = len >= 2 ? statements.get(len - 2, Stmt) : null;
    return statements.last(Stmt)?.eq(stmt) === true && (before === null || before.directive() !== null);
  }
  return false;
}

/**
 * `e` is the operand of the `yield` expression `parent`. True if `e`'s grandparent is an expression statement or
 * parentheses, counting parentheses as parents.
 */
function isValueOfYieldDiscarded(e: Expr, parent: Node): boolean {
  let x: usize;
  if (e.isParenthesized()) {
    const rest = e.parens();
    x = rest.length;
  } else {
    x = 0;
  }
  if (x === 0 && parent.kind === NodeKind.Expr) {
    const outer = parent.value;
    if (outer.isParenthesized()) return true;
    const outerParent = outer.parent();
    return outerParent.kind === NodeKind.Stmt && outerParent.value.tag() === StmtTag.Expr;
  }
  if (x === 1) return false;
  return true;
}

/** `promise.then(function)`, `promise.catch(function.bind(this))` */
function isPromiseCallback(function_: Func): boolean {
  const owner = function_.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  let current = owner.value;
  for (;;) {
    const currentParent = current.parent();
    if (currentParent.kind !== NodeKind.Expr) return false;
    const parent = currentParent.value;
    if (current.isChainRoot()) return false;
    const call = parent.asCall();
    if (call !== null) {
      const member = getMemberExpr(call.callee());
      const expr = member !== null && !isComputed(member) ? member : null;
      const method = expr !== null ? staticPropertyName(expr) : null;
      if (method === null) return false;
      const len = call.args().getLen(Expr);
      const holds =
        len === 1
          ? method.isAny(["then", "catch", "finally"])
          : len === 2
            ? method.is("then") && isSomeAnd(call.args().first(Expr), args => args.tag() !== ExprTag.Spread)
            : false;
      return holds;
    }
    // `current.bind(..)`
    const parent2 = parent.parent();
    if (
      parent2.kind === NodeKind.Expr &&
      parent2.value.tag() === ExprTag.Call &&
      !parent.isChainRoot() &&
      staticPropertyName(parent)?.is("bind") === true
    ) {
      current = parent2.value;
    } else {
      return false;
    }
  }
}
