"use on demand";
"use among threads";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";

/** The result of `parseThenCall`. */
export class ThenCall implements Value {
  constructor(
    readonly object: Expr,
    readonly onRejected: Expr | null,
  ) {}
}

/** The result of `parseCatchCall`. */
export class CatchCall implements Value {
  constructor(
    readonly object: Expr,
    readonly onRejected: Expr | null,
  ) {}
}

/** The result of `parseFinallyCall`. */
export class FinallyCall implements Value {
  constructor(readonly object: Expr) {}
}

/**
 * If the call `node` is `object.methodName(..)`, returns the object and the first two arguments. A spread argument
 * and everything after it are `null`.
 */
function parseMethodCall(node: Expr, methodName: string): [Expr, [Expr | null, Expr | null]] | null {
  const call = node.asCall();
  if (call === null) return null;
  const callee = call.callee();
  // `(a?.b)()` calls a `ChainExpression`.
  if (callee.isChainRoot()) return null;
  const kind = callee.kind();
  if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return null;
  const obj = kind.obj;
  if (!isStaticMemberAccessOfValue_ExprExprStr(callee, [methodName])) return null;
  const all: Pinned<Vec<Expr>> = new Vec<Expr>();
  for (const argument of call.args().each(Expr)) {
    if (argument.kind().kind === ExprKindTag.Spread) break;
    all.push(argument);
  }
  let arguments_ = all.all();
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  const expr = left.length > 0 ? left[0] : null;
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  return [obj, [expr, left2.length > 0 ? left2[0] : null]];
}

/** `parseThenCall(node, context)`: the parts of what looks like `promise.then(..)`. The object's type isn't checked. */
export function parseThenCall(node: Expr): ThenCall | null {
  const methodCall = parseMethodCall(node, "then");
  if (methodCall === null) return null;
  const object = methodCall[0];
  const onRejected = methodCall[1][1];
  return new ThenCall(object, onRejected);
}

/** `parseCatchCall(node, context)`: the parts of what looks like `promise.catch(..)`. */
export function parseCatchCall(node: Expr): CatchCall | null {
  const methodCall = parseMethodCall(node, "catch");
  if (methodCall === null) return null;
  const object = methodCall[0];
  const onRejected = methodCall[1][0];
  return new CatchCall(object, onRejected);
}

/** `parseFinallyCall(node, context)`: the parts of what looks like `promise.finally(..)`. */
export function parseFinallyCall(node: Expr): FinallyCall | null {
  "use inline";
  const methodCall = parseMethodCall(node, "finally");
  if (methodCall === null) return null;
  const object = methodCall[0];
  return new FinallyCall(object);
}
