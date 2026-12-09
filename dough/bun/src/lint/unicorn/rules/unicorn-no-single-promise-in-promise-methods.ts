"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAncestors, nodeAsExpr } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression, getMemberExpr, isComputed, isMethodCall, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string] = ["all", "any", "race"];
const ON_TABLE_15: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2]];
const ON_TABLE_15_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_15);

/** Disallow passing single-element arrays to `Promise` methods. */
export class NoSinglePromiseInPromiseMethods implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-single-promise-in-promise-methods", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return NO_SINGLE_PROMISE_IN_PROMISE_METHODS_ON;
  }

  static new(given: Lasting<Json[]>): NoSinglePromiseInPromiseMethods {
    return new NoSinglePromiseInPromiseMethods();
  }

  narrow(file: File): On {
    if (mentionsBit(file, PROMISE_BIT) && ON_TABLE_15_BITS.some(x => mentionsBit(file, x)))
      return NO_SINGLE_PROMISE_IN_PROMISE_METHODS_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoSinglePromiseInPromiseMethods>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (call.isOptional() || !isMethodCall(call, ["Promise"], ON_TABLE_15, 1, 1)) return;
    const it = getMemberExpr(call.callee());
    if (!(it !== null && !it.isOptional() && !isComputed(it))) return;
    const propertyInfo = staticPropertyInfo(it);
    const args = call.args().first(Expr);
    const exprKind = args !== null ? getInnerExpression(args).kind() : null;
    if (!(propertyInfo !== null && exprKind !== null && exprKind.kind === ExprKindTag.Array)) return;
    const [span, methodName] = propertyInfo;
    const elements = exprKind.value;
    const first = elements.first(Expr);
    if (!(first !== null && elements.getLen(Expr) === 1)) return;
    const tag = first.tag();
    if (tag === ExprTag.Spread || tag === ExprTag.Missing) return;
    const gone = pinned(
      cx
        .report(span, NO_SINGLE_PROMISE)
        .data("method_name", methodName)
        .fix((fixer: File): Pinned<Fix> | null => {
          const isAll = methodName.is("all");
          const iterator = nodeAncestors({ kind: NodeKind.Expr, value: e });
          const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: e }));
          let astNodeNode: Node | null = null;
          for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
            if (it.kind === NodeKind.Expr) {
              switch (it.value.tag()) {
                case ExprTag.As:
                case ExprTag.AsConst:
                case ExprTag.Satisfies:
                case ExprTag.NonNull:
                case ExprTag.Instantiation:
                  continue;
              }
            }
            astNodeNode = it;
            break;
          }
          const awaited = astNodeNode !== null ? nodeAsExpr(astNodeNode) : null;
          const awaited2 = awaited !== null && awaited.tag() === ExprTag.Await ? awaited : null;
          if ((awaited2 === null && isAll) || !isFixable(e)) return null;
          const element = slice(fixer, first.outerSpan());
          return awaited2 !== null && isAll && !isAwaitValueDiscarded(awaited2)
            ? fixerReplace<Expr, Pinned<Buf>>(fixer, awaited2, concat(letters("[await "), element, letters("]")))
            : awaited2 !== null
              ? fixerReplace<Expr, Bytes>(fixer, e, element)
              : fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("Promise.resolve("), element, letters(")")));
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_SINGLE_PROMISE: Message = Message.new("", "Wrapping single-element array with `Promise.{{method_name}}()` is unnecessary.");
const NO_SINGLE_PROMISE_IN_PROMISE_METHODS_ON: Pinned<On> = On.new().methodCalls(ON_TABLE_15);

function isFixable(call: Expr): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: call }));
  let outer: Node | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.kind === NodeKind.Expr) {
      switch (it.value.tag()) {
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          continue;
      }
    }
    if (!(it.kind === NodeKind.Expr && it.value.tag() === ExprTag.Await)) {
      outer = it;
      break;
    }
  }
  if (outer !== null && outer.kind === NodeKind.VarDecl) return false;
  if (outer !== null && outer.kind === NodeKind.Stmt) {
    const stmt = outer.value;
    return stmt.tag() !== StmtTag.Return;
  }
  if (outer !== null && outer.kind === NodeKind.Expr) {
    const e = outer.value;
    // A default value in a pattern isn't an assignment.
    const tag = e.tag();
    if (tag === ExprTag.Call) return false;
    if (tag === ExprTag.Assign) return e.isAssignmentTarget();
    return true;
  }
  return true;
}

/** `awaited` is the `await` of the call. */
function isAwaitValueDiscarded(awaited: Expr): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: awaited }));
  let outer: Node | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.kind === NodeKind.Expr) {
      switch (it.value.tag()) {
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          continue;
      }
    }
    if (!(it.kind === NodeKind.Expr && it.value.tag() === ExprTag.Await)) {
      outer = it;
      break;
    }
  }
  if (outer !== null && outer.kind === NodeKind.Stmt) {
    const stmt = outer.value;
    if (stmt.tag() === StmtTag.Expr) return true;
  }
  return false;
}
