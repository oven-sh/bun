"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, endOfTokenBefore, slice } from "../../ast/index.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerKeepsComments, fixerReplace } from "../../fix.ts";
import {
  getInnerExpression,
  getInnerExpressionUnlessChain,
  getMemberExpr,
  isMethodCall,
  isNewExpression,
  staticPropertyName,
} from "../../oxlint/ast-util.ts";
import { Codegen } from "../../oxlint/codegen.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import { TYPED_ARRAYS } from "../unicorn.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary spread. */
export class NoUselessSpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-spread", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Spread]).props();
  }

  static new(given: Lasting<Json[]>): NoUselessSpread {
    return new NoUselessSpread();
  }

  start(given: File): Pinned<IdSet<Expr>> | null {
    return IdSet.new();
  }

  onExpr(spread: Expr, cx: Pinned<Cx<NoUselessSpread, Pinned<IdSet<Expr>>>>): void {
    const argument = spread.operand();
    const parent = spread.parent();
    if (argument !== null && parent.kind === NodeKind.Expr) {
      const list = parent.value;
      if (spread.jsxContainerSpan() === null) unicornNoUselessSpreadCheck(new Spread(spread.span().start, argument, list), cx);
    }
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoUselessSpread, Pinned<IdSet<Expr>>>>): void {
    if (prop.kind() === PropKind.Spread && !prop.isJsxAttribute()) {
      const argument = prop.value();
      const parent = prop.parent();
      if (argument !== null && parent.kind === NodeKind.Expr) {
        const list = parent.value;
        unicornNoUselessSpreadCheck(new Spread(prop.span().start, argument, list), cx);
      }
    }
  }
}

const USELESS_SPREAD: Message = Message.new("", "Using a spread operator here creates a new {{noun}} unnecessarily.");

const ITERABLE_TO_ARRAY: Message = Message.new(
  "",
  "`{{ctor_name}}` accepts an iterable, so it's unnecessary to convert the iterable to an array.",
);

/** `...argument` in `list`, which is an array, an object, a call or a `new`. */
class Spread implements Value {
  constructor(
    readonly start: u32,
    readonly argument: Expr,
    readonly list: Expr,
  ) {}

  /** The `...`. */
  dots(): Span {
    "use inline";
    return Span.new(this.start, (this.start + 3) >>> 0);
  }

  span(): Span {
    return Span.new(this.start, this.argument.outerSpan().end);
  }

  argumentText(): Bytes {
    return slice(this.argument.file, this.argument.outerSpan());
  }
}

/**
 * Returns `fix` unless it drops a comment. The printer doesn't emit comments, and the text between the brackets and
 * the elements is removed too.
 */
function keepingComments(fixer: File, fix: Pinned<Fix>): Pinned<Fix> | null {
  return fixerKeepsComments(fixer, fix) ? fix : null;
}

/** True if `...literal` in `list` is reported regardless of `list`'s other elements. */
function isUselessSpreadInList(literal: ExprTag, list: ExprTag): boolean {
  if (literal === ExprTag.Object) return list === ExprTag.Object;
  if (literal === ExprTag.Array) {
    if (list === ExprTag.Array || list === ExprTag.Call || list === ExprTag.New) return true;
    return false;
  }
  return false;
}

function unicornNoUselessSpreadCheck(spread: Spread, cx: Pinned<Cx<NoUselessSpread, Pinned<IdSet<Expr>>>>): void {
  "use noinline";
  const { argument, list } = spread;
  if (isUselessSpreadInList(argument.tag(), list.tag())) {
    if (!list.isAssignmentTarget()) checkUselessSpreadInList(spread, cx);
    return;
  }
  // The rest only applies to `[...argument]` and `{...argument}`.
  const kind = list.kind();
  let isArray: boolean;
  if (kind.kind === ExprKindTag.Array && kind.value.getLen(Expr) === 1) isArray = true;
  else if (kind.kind === ExprKindTag.Object && kind.value.getLen(Prop) === 1) isArray = false;
  else return;
  const parent = list.parent();
  let outerList: Node;
  if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Spread && parent.value.jsxContainerSpan() === null) {
    outerList = parent.value.parent();
  } else if (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Spread && !parent.value.isJsxAttribute()) {
    outerList = parent.value.parent();
  } else {
    outerList = { kind: NodeKind.File, value: cx.base.file };
  }
  // Then it's reported as `...list` instead.
  if (outerList.kind === NodeKind.Expr && isUselessSpreadInList(list.tag(), outerList.value.tag())) return;
  if (!(isArray && checkUselessIterableToArray(spread, cx))) checkUselessClone(spread, isArray, cx);
}

function checkUselessSpreadInList(spread: Spread, cx: Pinned<Cx<NoUselessSpread, Pinned<IdSet<Expr>>>>): void {
  const { argument, list } = spread;
  const noun = argument.tag() === ExprTag.Object ? "object" : "array";
  const tag = list.tag();
  const help =
    tag === ExprTag.Object || tag === ExprTag.Array
      ? "Consider removing the spread operator."
      : "Pass arguments directly instead of spreading an array.";
  const report = pinned(cx.report(spread.dots(), USELESS_SPREAD).data("noun", noun).helpString(help));
  let reportLives = true;
  try {
    const kind = argument.kind();
    const listKind = list.kind();
    if (kind.kind === ExprKindTag.Object && listKind.kind === ExprKindTag.Object) {
      const inner = kind.value;
      const outer = listKind.value;
      reportLives = false;
      const gone = pinned(
        report.fix(fixer => {
          const properties = pinned(new Vec<Prop>(96));
          for (const property of outer.each(Prop)) {
            if (property.value()?.eq2(argument) === true) {
              for (const prop of inner.each(Prop)) properties.push(prop);
            } else {
              properties.push(property);
            }
          }
          const codegen = pinned(Codegen.default());
          codegen.code.push(ch("("));
          codegen.printObjectExpression(properties.all());
          codegen.code.push(ch(")"));
          return keepingComments(fixer, fixerReplace(fixer, list, codegen.code));
        }),
      );
      gone.drop();
    } else if (kind.kind === ExprKindTag.Array && listKind.kind === ExprKindTag.Array && listKind.value.getLen(Expr) === 1) {
      reportLives = false;
      report.fix(fixer => keepingComments(fixer, fixerReplace(fixer, list, argument.text()))).drop();
    } else if (kind.kind === ExprKindTag.Array && listKind.kind === ExprKindTag.Array) {
      const outer = listKind.value;
      reportLives = false;
      const gone = pinned(
        report.fix((fixer): Pinned<Fix> | null => {
          if (cx.state.contains(list)) return null;
          const elements = elementsOfSpreadArrays(outer);
          if (elements === null) {
            cx.state.insert(list);
            return null;
          }
          const codegen = pinned(Codegen.default());
          codegen.code.push(ch("["));
          const all = elements.all();
          for (let i = 0; i < all.length; i++) {
            const element = all[i];
            const isLast = i + 1 === elements.length;
            const isMissing = element.isMissing();
            if (isMissing && isLast) codegen.code.push(ch(","));
            else if (!isMissing) codegen.printExpression(element);
            if (!isLast) codegen.code.addShort(0x202cn, 2);
          }
          codegen.code.push(ch("]"));
          return keepingComments(fixer, fixerReplace(fixer, list, codegen.code));
        }),
      );
      gone.drop();
    } else if (kind.kind === ExprKindTag.Array) {
      const elements = kind.value;
      reportLives = false;
      const gone = pinned(
        report.fix(fixer => {
          const brackets = argument.span();
          // A hole's position is its comma.
          const first = elements.first(Expr);
          const last = elements.last(Expr);
          let span: Span | null;
          if (first !== null && last !== null) {
            const start = first.isMissing() ? skipTrivia(fixer.hir.text, (brackets.start + 1) >>> 0) : first.outerSpan().start;
            const end = last.isMissing() ? endOfTokenBefore(fixer, Math.max(brackets.end - 1, 0)) : last.outerSpan().end;
            span = Span.new(start, end);
          } else {
            span = null;
          }
          return keepingComments(fixer, fixerReplace(fixer, spread.span(), span !== null ? slice(fixer, span) : NOTHING));
        }),
      );
      gone.drop();
    } else {
      reportLives = false;
      report.drop();
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/** The arrays' elements, if every element of `list` is `...[..]`. */
function elementsOfSpreadArrays(list: List<Expr>): Pinned<Vec<Expr>> | null {
  const all = pinned(new Vec<Expr>());
  for (const spread of list.each(Expr)) {
    const kind = spread.kind();
    if (kind.kind !== ExprKindTag.Spread) return null;
    const array = kind.value;
    const arrayKind = array.kind();
    if (arrayKind.kind !== ExprKindTag.Array) return null;
    const elements = arrayKind.value;
    if (array.isParenthesized()) return null;
    for (const element of elements.each(Expr)) all.push(element);
  }
  return all;
}

/** `spread` is the only element of an array. */
function checkUselessIterableToArray(spread: Spread, cx: Pinned<Cx<NoUselessSpread, Pinned<IdSet<Expr>>>>): boolean {
  const array = spread.list;
  const arrayParent = array.parent();
  if (arrayParent.kind === NodeKind.Stmt) {
    const parent = arrayParent.value;
    const kind = parent.kind();
    const isIterated = kind.kind === StmtKindTag.ForOf && kind.expr.eq2(array);
    if (isIterated) {
      cx.report(spread.dots(), USELESS_SPREAD)
        .data("noun", "array")
        .helpString("`for\xe2\x80\xa6of` can iterate over iterable, it's unnecessary to convert to an array.")
        .drop();
    }
    return isIterated;
  }
  if (arrayParent.kind !== NodeKind.Expr) return false;
  const parent = arrayParent.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Yield:
      if (kind.star && !array.isParenthesized()) {
        cx.report(spread.dots(), USELESS_SPREAD)
          .data("noun", "array")
          .helpString("`yield*` can delegate to another iterable, so it's unnecessary to convert the iterable to an array.")
          .drop();
        return true;
      }
      break;
    case ExprKindTag.New: {
      const new_ = kind.value;
      const args = new_.args().first(Expr);
      if (args !== null && args.eq2(array)) {
        const acceptsIterable =
          isNewExpression(new_, ["Map", "WeakMap", "Set", "WeakSet"], 1, 1) || isNewExpression(new_, TYPED_ARRAYS, 1, null);
        if (acceptsIterable) {
          const ctorName = new_.callee().asIdent();
          if (ctorName !== null) {
            const gone = pinned(
              cx
                .report(spread.dots(), ITERABLE_TO_ARRAY)
                .data("ctor_name", ctorName)
                .fix(fixer => keepingComments(fixer, fixerReplace(fixer, array.outerSpan(), spread.argumentText()))),
            );
            gone.drop();
          }
        }
        return acceptsIterable;
      }
      break;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const args = call.args().first(Expr);
      if (args !== null && args.eq2(array)) {
        const acceptsIterable =
          isMethodCall(call, ["Promise"], ["all", "allSettled", "any", "race"], 1, 1) ||
          isArrayFrom(call) ||
          isMethodCall(call, ["Object"], ["fromEntries"], 1, 1);
        if (acceptsIterable) {
          const methodName = getMethodName(call);
          if (methodName !== null) {
            const gone = pinned(
              cx
                .report(spread.dots(), ITERABLE_TO_ARRAY)
                .data("ctor_name", methodName)
                .fix(fixer => keepingComments(fixer, fixerReplace(fixer, array, spread.argumentText()))),
            );
            gone.drop();
          }
        }
        return acceptsIterable;
      }
      break;
    }
  }
  return false;
}

function getMethodName(call: Call): Pinned<Buf> | null {
  const callee = getMemberExpr(call.callee());
  if (callee === null) return null;
  const calleeObject = callee.object();
  const expr = calleeObject !== null && !calleeObject.isParenthesized() ? calleeObject : null;
  const object = expr !== null ? expr.asIdent() : null;
  const bytes = object !== null ? object.bytes() : letters("unknown");
  const propertyName = staticPropertyName(callee);
  if (propertyName === null) return null;
  return concat(bytes, letters("."), propertyName.bytes());
}

/** The source text of what `target` calls or awaits, without `target`'s own parentheses. `null` if it's too long. */
function diagnosticName(target: Expr): Bytes | null {
  const span = target.span();
  let at = target;
  let span2 = span;
  // Parentheses and a whole optional chain are nodes in oxlint.
  outer: while (!at.isChainRoot() && span2.equals(at.span())) {
    const kind = at.kind();
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Call:
          at = kind.value.callee();
          break matched;
        case ExprKindTag.Await:
          at = kind.value;
          break matched;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            span2 = Span.new(Math.max(span2.start - 1, 0), (span2.end + 1) >>> 0);
            break outer;
          }
          break;
      }
      break;
    }
    span2 = at.outerSpan();
  }
  const snippet = slice(target.file, span2);
  return snippet.length <= 50 && !containsChar(snippet, 10) ? snippet : null;
}

/** `spread` is the only element of an array or an object. */
function checkUselessClone(spread: Spread, isArray: boolean, cx: Pinned<Cx<NoUselessSpread, Pinned<IdSet<Expr>>>>): void {
  const target = getInnerExpression(spread.argument);
  let wanted: ValueHint;
  let noun: string;
  if (isArray) {
    wanted = ValueHint.NewArray;
    noun = "array";
  } else {
    wanted = ValueHint.NewObject;
    noun = "object";
  }
  const noun2 = noun;
  const tag = target.tag();
  if (tag === ExprTag.Array || tag === ExprTag.Object || constEval(spread.argument) !== wanted || spread.list.isAssignmentTarget()) return;
  const help = (): string => {
    const targetDiagnosticName = diagnosticName(target);
    const name = targetDiagnosticName !== null ? `\`${asUtf8(targetDiagnosticName)}\`` : null;
    const name2 = name ?? "This expression";
    return `${name2} returns a new ${noun2}. Spreading it into an ${noun2} expression to create a new ${noun2} is redundant.`;
  };
  const gone = pinned(
    cx
      .report(spread.dots(), USELESS_SPREAD)
      .data("noun", noun2)
      .helpWith(help)
      .fix(fixer => {
        const kind = target.kind();
        const hasHoles =
          kind.kind === ExprKindTag.New && kind.value.args().getLen(Expr) === 1 && getInnerExpression(kind.value.callee()).isIdent("Array");
        // `[...new Array(1)]` has no holes.
        const suffix = hasHoles ? letters(".fill()") : NOTHING;
        return keepingComments(fixer, fixerReplace<Expr, Pinned<Buf>>(fixer, spread.list, concat(spread.argumentText(), suffix)));
      }),
  );
  gone.drop();
}

const enum ValueHint {
  NewObject,
  NewArray,
  /** `[...it]` doesn't copy it but converts it to an array. */
  NewTypedArray,
  /** An iterable that isn't an array. */
  NewIterable,
  /** A promise of a new array. */
  Promise,
  Unknown,
}

/** What's known about `e`'s value. For `a ? b : c`, what's known about both `b` and `c`. */
function constEval(e: Expr): ValueHint {
  const pending = pinned(new Vec<Expr>(64));
  pending.push(e);
  let known: ValueHint | null = null;
  while (pending.length > 0) {
    const e = pending.pop();
    const hint = caught(() => constEvalUnlessConditional(e), ThrownExprExprs2);
    if (hint instanceof ThrownExprExprs2) {
      const branches = hint.error;
      pending.add([branches[0], branches[1]]);
      continue;
    }
    const known2 = known;
    if (known2 === null) {
      known = hint as ValueHint | null;
    } else if (!(known2 !== null && known2 === hint && hint !== ValueHint.Promise)) {
      // Two promises give `Unknown`.
      return ValueHint.Unknown;
    }
  }
  return known ?? ValueHint.Unknown;
}

/** `Err` holds the `b` and `c` of an `a ? b : c`. */
function constEvalUnlessConditional(e: Expr): ValueHint {
  let at = e;
  let isAwaited: boolean = false;
  for (;;) {
    const inner = getInnerExpressionUnlessChain(at);
    if (inner === null) return ValueHint.Unknown;
    const kind = inner.kind();
    let hint: ValueHint;
    switch (kind.kind) {
      case ExprKindTag.Await:
        at = kind.value;
        isAwaited = true;
        continue;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          at = kind.right;
          continue;
        }
        hint = ValueHint.Unknown;
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (isArrayReduce(call)) {
          const initialValue = call.args().get(1, Expr);
          if (initialValue === null) return ValueHint.Unknown;
          const operand = initialValue.operand();
          const spread = operand !== null && initialValue.tag() === ExprTag.Spread ? operand : null;
          at = spread ?? initialValue;
          continue;
        }
        const call2 = kind.value;
        hint = constEvalCall(call2);
        break;
      }
      case ExprKindTag.Cond:
        throw new ThrownExprExprs2([kind.yes, kind.no]);
      case ExprKindTag.Array:
        hint = ValueHint.NewArray;
        break;
      case ExprKindTag.Object:
        hint = ValueHint.NewObject;
        break;
      case ExprKindTag.New: {
        const new_ = kind.value;
        hint = constEvalNew(new_);
        break;
      }
      default:
        hint = ValueHint.Unknown;
    }
    return isAwaited && hint === ValueHint.Promise ? ValueHint.NewArray : hint;
  }
}

function constEvalNew(new_: Call): ValueHint {
  if (isNewExpression(new_, ["Array"], null, null)) return ValueHint.NewArray;
  if (isNewExpression(new_, TYPED_ARRAYS, 1, null)) return ValueHint.NewTypedArray;
  if (isNewExpression(new_, ["Map", "WeakMap", "Set", "WeakSet"], null, 1)) return ValueHint.NewIterable;
  if (isNewExpression(new_, ["Object"], null, null)) return ValueHint.NewObject;
  return ValueHint.Unknown;
}

function constEvalCall(call: Call): ValueHint {
  const isTypedArrayFrom = isMethodCall(call, TYPED_ARRAYS, ["from"], 1, 1);
  if (isTypedArrayFrom || isTypedArrayMethod(call)) return ValueHint.NewTypedArray;
  if (returnsNewArray(call)) return ValueHint.NewArray;
  if (isMethodCall(call, ["Promise"], ["all", "allSettled"], 1, 1)) return ValueHint.Promise;
  if (isMethodCall(call, ["Object"], ["fromEntries", "create"], 1, 1)) return ValueHint.NewObject;
  return ValueHint.Unknown;
}

/** `a.map(..)` and the like, which return a new array when called on an array. */
function isFunctionalArrayMethod(call: Call): boolean {
  return isMethodCall(call, null, FUNCTIONAL_ARRAY_METHODS, null, null);
}

const FUNCTIONAL_ARRAY_METHODS: Lasting<string[]> = [
  "concat",
  "copyWithin",
  "filter",
  "flat",
  "flatMap",
  "map",
  "slice",
  "splice",
  "toReversed",
  "toSorted",
  "toSpliced",
  "with",
];

/** Such a method called on a typed array, which returns a new typed array. */
function isTypedArrayMethod(call: Call): boolean {
  for (;;) {
    const memberExpr = getMemberExpr(call.callee());
    const object = memberExpr !== null ? memberExpr.object() : null;
    if (!(object !== null && isFunctionalArrayMethod(call))) return false;
    // Loop instead of recursing, because a chain of such calls can be arbitrarily long.
    const innerExpressionUnlessChain = getInnerExpressionUnlessChain(object);
    const inner = innerExpressionUnlessChain !== null ? innerExpressionUnlessChain.asCall() : null;
    if (inner !== null && isFunctionalArrayMethod(inner)) call = inner;
    else return isSafeToRecurse(init()) && constEval(object) === ValueHint.NewTypedArray;
  }
}

function returnsNewArray(call: Call): boolean {
  return (
    isMethodCall(call, null, ["split"], null, null) ||
    isMethodCall(call, ["Array"], ["from", "of"], null, null) ||
    isFunctionalArrayMethod(call) ||
    isMethodCall(call, ["Object"], ["keys", "values", "entries"], null, null)
  );
}

/** `Array.from(x)`, `Int8Array.from(x)` */
function isArrayFrom(call: Call): boolean {
  return isMethodCall(call, ["Array"], ["from"], 1, 1) || isMethodCall(call, TYPED_ARRAYS, ["from"], 1, 1);
}

/** `a.reduce(f, initialValue)` */
function isArrayReduce(call: Call): boolean {
  return isMethodCall(call, null, ["reduce"], 2, 2);
}

class ThrownExprExprs2 {
  constructor(readonly error: [Expr, Expr]) {}
}
