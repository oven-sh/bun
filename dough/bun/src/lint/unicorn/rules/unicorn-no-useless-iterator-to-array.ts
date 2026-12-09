"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { getInnerExpression, getMemberExpr, isMethodCall, isNewExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { TO_ARRAY_BIT } from "../../tables.ts";
import { TYPED_ARRAYS, outermostWrapper } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary `.toArray()` on iterators. */
export class NoUselessIteratorToArray implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-iterator-to-array", Kind.Problem).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return NO_USELESS_ITERATOR_TO_ARRAY_ON;
  }

  static new(given: Lasting<Json[]>): NoUselessIteratorToArray {
    return new NoUselessIteratorToArray();
  }

  narrow(file: File): On {
    if (mentionsBit(file, TO_ARRAY_BIT)) return NO_USELESS_ITERATOR_TO_ARRAY_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessIteratorToArray>>): void {
    const call = e.asCall();
    if (!(call !== null && call.args().isEmpty(Expr))) return;
    const member = plainMethodCallee(call);
    if (member === null) return;
    const object = member.object();
    const property = member.memberName();
    if (!(object !== null && property !== null)) return;
    if (!property.name.is("toArray")) return;
    const toArray = outermostWrapper(e);
    const problem = toArray !== null ? problemOf(toArray) : null;
    if (problem === null) return;
    // `.toArray`
    // `()`
    const fix = (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
      pinned(fixerRemove(fixer, Span.after(object.outerSpan(), member.span().end))),
      pinned(fixerRemove(fixer, Span.after(call.callee().outerSpan(), e.span().end))),
    ];
    const problem2 = problem;
    switch (problem2.kind) {
      case ProblemKind.IterableAccepting: {
        const { description, isSafe } = problem2;
        const report = pinned(cx.report(property, ITERABLE_ACCEPTING).data("description", description));
        let reportLives = true;
        try {
          if (isSafe) {
            reportLives = false;
            report.fix(fix).drop();
          } else {
            reportLives = false;
            report.suggest(REMOVE_TO_ARRAY, fix).drop();
          }
        } finally {
          if (reportLives) report.drop();
        }
        break;
      }
      case ProblemKind.ForOf:
        cx.report(property, FOR_OF).fix(fix).drop();
        break;
      case ProblemKind.YieldStar:
        cx.report(property, YIELD_STAR).fix(fix).drop();
        break;
      case ProblemKind.Spread:
        cx.report(property, SPREAD).fix(fix).drop();
        break;
      case ProblemKind.IteratorMethod: {
        const method = problem2.value;
        cx.report(property, ITERATOR_METHOD).data("method", method).suggest(REMOVE_TO_ARRAY, fix).drop();
        break;
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ITERABLE_ACCEPTING: Message = Message.new("", "`{{description}}` accepts an iterable, `.toArray()` is unnecessary.");
const FOR_OF: Message = Message.new("", "`for\xe2\x80\xa6of` can iterate over an iterable, `.toArray()` is unnecessary.");
const YIELD_STAR: Message = Message.new("", "`yield*` can delegate to an iterable, `.toArray()` is unnecessary.");
const SPREAD: Message = Message.new("", "Spread works on iterables, `.toArray()` is unnecessary.");
const ITERATOR_METHOD: Message = Message.new("", "`Iterator` has a `.{{method}}()` method, `.toArray()` is unnecessary.");
const REMOVE_TO_ARRAY: Message = Message.new("", "Remove `.toArray()`.");

/** The `a.method` in `a.method(..)`, if neither has a `?.` and the name isn't computed. */
function plainMethodCallee(call: Call): Expr | null {
  const it = getMemberExpr(call.callee());
  return it !== null && it.tag() === ExprTag.Dot && !it.isOptional() && !call.isOptional() ? it : null;
}

/** The problem with a `.toArray()` call, and whether removing it is safe. */
const enum ProblemKind {
  /** `new Set(..)`, `Array.from(..)` */
  IterableAccepting,
  ForOf,
  YieldStar,
  Spread,
  IteratorMethod,
}
type Problem =
  | { readonly kind: ProblemKind.IterableAccepting; readonly description: Pinned<Buf>; readonly isSafe: boolean }
  | { readonly kind: ProblemKind.ForOf }
  | { readonly kind: ProblemKind.YieldStar }
  | { readonly kind: ProblemKind.Spread }
  | { readonly kind: ProblemKind.IteratorMethod; readonly value: Name };

/** `toArray` is a `.toArray()` call including its outermost wrapper, such as `as T`. */
function problemOf(toArray: Expr): Problem | null {
  const toArrayParent = toArray.parent();
  if (toArrayParent.kind === NodeKind.Stmt) {
    const parent = toArrayParent.value;
    const kind = parent.kind();
    return kind.kind === StmtKindTag.ForOf && kind.expr.eq2(toArray) ? { kind: ProblemKind.ForOf } : null;
  }
  if (toArrayParent.kind !== NodeKind.Expr) return null;
  const parent = toArrayParent.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.New: {
      const new_ = kind.value;
      const args = new_.args().first(Expr);
      if (args !== null && args.eq2(toArray)) {
        const isIterableAccepting =
          isNewExpression(new_, ["Map", "WeakMap", "Set", "WeakSet"], 1, 1) || isNewExpression(new_, TYPED_ARRAYS, 1, null);
        const name = getInnerExpression(new_.callee()).asIdent();
        if (!(name !== null && isIterableAccepting)) return null;
        const description = pinned(concat(letters("new "), name.bytes(), letters("(\xe2\x80\xa6)")));
        return { kind: ProblemKind.IterableAccepting, description, isSafe: true };
      }
      break;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const args = call.args().first(Expr);
      if (args !== null && args.eq2(toArray)) {
        const isSafe =
          isMethodCall(call, ["Array"], ["from"], 1, null) ||
          isMethodCall(call, TYPED_ARRAYS, ["from"], 1, null) ||
          isMethodCall(call, ["Object"], ["fromEntries"], 1, null);
        const methodsOfPromise = "allSettled";
        const methodsOfPromise2 = "any";
        const methodsOfPromise3 = "race";
        if (!isSafe && !isMethodCall(call, ["Promise"], ["all", methodsOfPromise, methodsOfPromise2, methodsOfPromise3], 1, 1)) return null;
        const callee = plainMethodCallee(call);
        if (callee === null) return null;
        const calleeObject = callee.object();
        if (calleeObject === null) return null;
        const object2 = getInnerExpression(calleeObject).asIdent();
        if (object2 === null) return null;
        const method = callee.memberName();
        if (method === null) return null;
        const description = pinned(concat(object2.bytes(), letters("."), method.bytes(), letters("(\xe2\x80\xa6)")));
        return { kind: ProblemKind.IterableAccepting, description, isSafe };
      }
      break;
    }
    case ExprKindTag.Yield:
      if (kind.star) return { kind: ProblemKind.YieldStar };
      break;
    case ExprKindTag.Spread:
      if (parent.jsxContainerSpan() === null) {
        const list = nodeAsExpr(parent.parent());
        if (list === null) return null;
        const tag = list.tag();
        return tag === ExprTag.Array || tag === ExprTag.Call || tag === ExprTag.New ? { kind: ProblemKind.Spread } : null;
      }
      break;
    case ExprKindTag.Dot: {
      const name = kind.name;
      // `iterator.toArray().every(fn)`
      let callee = parent;
      for (;;) {
        const parent = callee.parent();
        if (parent.kind !== NodeKind.Expr) break;
        const wrapper = parent.value;
        const tag = wrapper.tag();
        let holds: boolean;
        switch (tag) {
          case ExprTag.As:
          case ExprTag.AsConst:
          case ExprTag.Satisfies:
          case ExprTag.NonNull:
          case ExprTag.Instantiation:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) break;
        callee = wrapper;
      }
      const expr = nodeAsExpr(callee.parent());
      if (expr === null) return null;
      const call = expr.asCall();
      const call2 = call !== null ? (plainMethodCallee(call)?.eq2(parent) === true ? call : null) : null;
      if (call2 === null) return null;
      const bytes = name.bytes();
      let arrayParameterIndex: usize;
      if (
        (isText(bytes, "every") || isText(bytes, "find") || isText(bytes, "forEach") || isText(bytes, "some")) &&
        call2.args().getLen(Expr) <= 1
      ) {
        arrayParameterIndex = 2;
      } else if (isText(bytes, "reduce") && call2.args().getLen(Expr) === 2) {
        arrayParameterIndex = 3;
      } else {
        return null;
      }
      const args = call2.args().first(Expr);
      const callback = args !== null ? getInnerExpression(args).asFn() : null;
      // The array is passed to the callback.
      return !(callback !== null && callback.params().getLen(Param) > arrayParameterIndex)
        ? { kind: ProblemKind.IteratorMethod, value: name.name }
        : null;
    }
  }
  return null;
}

const NO_USELESS_ITERATOR_TO_ARRAY_ON: Pinned<On> = On.new().methodCalls(["toArray"]);
