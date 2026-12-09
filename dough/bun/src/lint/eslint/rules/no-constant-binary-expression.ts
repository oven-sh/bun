"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Call, Expr, ExprKindTag, binOpText } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBool, objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import {
  Constants,
  isConstant,
  isConstantIn,
  isEcmascriptGlobal,
  isGlobalReference,
  isLiteral,
  isReferenceToGlobalVariable,
} from "../../utils/ast-utils.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { staticValueIsNullish, staticValueIsTruthy } from "../../utils/eslint-utils/static-value.ts";
import { BinOp, Chain, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow expressions where the operation doesn't affect the value. */
export class NoConstantBinaryExpression implements Value {
  constructor(
    readonly checkRelationalComparisons: boolean | null,
    /** `allowLiteralToggle`, which only `bun lint` has. */
    readonly allowLiteralToggle: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-constant-binary-expression", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([
      BinOp.And,
      BinOp.Or,
      BinOp.Nullish,
      BinOp.EqEq,
      BinOp.NotEq,
      BinOp.EqEqEq,
      BinOp.NotEqEq,
      BinOp.Lt,
      BinOp.Le,
      BinOp.Gt,
      BinOp.Ge,
    ]);
  }

  static new(options: Lasting<Json[]>): NoConstantBinaryExpression {
    "use inline";
    return new NoConstantBinaryExpression(
      objectBool(optionsObject(options, 0), "checkRelationalComparisons"),
      objectBoolOr(optionsObject(options, 0), "allowLiteralToggle", false),
    );
  }

  start(given: File): Pinned<Constants> | null {
    return Constants.default();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withBinaries([BinOp.And, BinOp.Or, BinOp.Nullish, BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq]));
    // It's on by default in oxlint.
    if (this.checkRelationalComparisons ?? file.language.isOxlint) return on.withBinaries([BinOp.Lt, BinOp.Le, BinOp.Gt, BinOp.Ge]);
    return on.copy();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoConstantBinaryExpression, Pinned<Constants>>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    let mayBeConstant: boolean;
    switch (op) {
      case BinOp.And:
      case BinOp.Or:
        if (this.allowLiteralToggle && isToggle(left)) {
          mayBeConstant = false;
          break;
        }
        // This is already the full check for these operators.
        mayBeConstant = isConstantIn(left, true, cx.state);
        break;
      case BinOp.Nullish: {
        const tag = left.tag();
        mayBeConstant = !(tag === ExprTag.Dot || tag === ExprTag.Index);
        break;
      }
      case BinOp.Lt:
      case BinOp.Le:
      case BinOp.Gt:
      case BinOp.Ge:
        mayBeConstant = mayBeStaticLiteral(left) && mayBeStaticLiteral(right);
        break;
      default: {
        const all: Lasting<Expr[]> = [left, right];
        mayBeConstant = all.some(x => mayBeNullOrBoolean(x) || mayBeAlwaysNew(x));
      }
    }
    if (mayBeConstant) NoConstantBinaryExpression.check(e, [op, left, right], cx);
  }

  static check(e: Expr, given: [BinOp, Expr, Expr], cx: Pinned<Cx<NoConstantBinaryExpression, Pinned<Constants>>>): void {
    "use noinline";
    const [op, left, right] = given;
    // oxlint reports the whole expression.
    let leftTarget: Expr;
    let rightTarget: Expr;
    if (cx.base.file.language.isOxlint) {
      leftTarget = e;
      rightTarget = e;
    } else {
      leftTarget = left;
      rightTarget = right;
    }
    switch (op) {
      case BinOp.And:
      case BinOp.Or:
        cx.report(leftTarget, CONSTANT_SHORT_CIRCUIT)
          .data("property", "truthiness")
          .data("operator", binOpText(op))
          .hint(whyShortCircuit(op, left))
          .drop();
        return;
      case BinOp.Nullish:
        if (hasConstantNullishness(left, false)) {
          cx.report(leftTarget, CONSTANT_SHORT_CIRCUIT)
            .data("property", "nullishness")
            .data("operator", binOpText(op))
            .hint(whyShortCircuit(op, left))
            .drop();
          return;
        }
        return;
      case BinOp.EqEq:
      case BinOp.NotEq:
      case BinOp.EqEqEq:
      case BinOp.NotEqEq: {
        const binOp = op as BinOp;
        const isStrict = binOp === BinOp.EqEqEq || binOp === BinOp.NotEqEq;
        if (isConstantOperand(left, right, isStrict)) {
          cx.report(rightTarget, CONSTANT_BINARY_OPERAND)
            .data("operator", binOpText(op))
            .data("otherSide", "left")
            .hint(SAME_RESULT)
            .drop();
          return;
        }
        if (isConstantOperand(right, left, isStrict)) {
          cx.report(leftTarget, CONSTANT_BINARY_OPERAND)
            .data("operator", binOpText(op))
            .data("otherSide", "right")
            .hint(SAME_RESULT)
            .drop();
          return;
        }
        if (isStrict) {
          if (isAlwaysNew(left)) {
            // Both are objects, which `==` compares by reference too.
            cx.report(leftTarget, ALWAYS_NEW).drop();
            return;
          }
          if (isAlwaysNew(right)) {
            cx.report(rightTarget, ALWAYS_NEW).drop();
            return;
          }
          return;
        }
        if (isAlwaysNew(left) && isAlwaysNew(right)) {
          cx.report(leftTarget, BOTH_ALWAYS_NEW).drop();
          return;
        }
        return;
      }
      case BinOp.Lt:
      case BinOp.Le:
      case BinOp.Gt:
      case BinOp.Ge:
        if (isStaticLiteral(left) && isStaticLiteral(right)) {
          cx.report(e, CONSTANT_RELATIONAL_COMPARISON).data("operator", binOpText(op)).drop();
          return;
        }
        return;
      default:
        return;
    }
  }
}

const CONSTANT_BINARY_OPERAND: Message = Message.new(
  "constantBinaryOperand",
  "Unexpected constant binary expression. Compares constantly with the {{otherSide}}-hand side of the `{{operator}}`.",
);

const CONSTANT_SHORT_CIRCUIT: Message = Message.new(
  "constantShortCircuit",
  "Unexpected constant {{property}} on the left-hand side of a `{{operator}}` expression.",
);

const ALWAYS_NEW: Message = Message.new(
  "alwaysNew",
  "Unexpected comparison to newly constructed object. These two values can never be equal.",
);

const BOTH_ALWAYS_NEW: Message = Message.new(
  "bothAlwaysNew",
  "Unexpected comparison of two newly constructed objects. These two values can never be equal.",
);

const CONSTANT_RELATIONAL_COMPARISON: Message = Message.new(
  "constantRelationalComparison",
  "Unexpected constant relational comparison. Both sides of the `{{operator}}` are literal values.",
);

function isOxlint(e: Expr): boolean {
  return e.file.language.isOxlint;
}

/** True if `e` refers to a global variable. oxlint finds the reference wherever it is. */
function refersToGlobal(e: Expr): boolean {
  "use inline";
  if (isOxlint(e)) return isGlobalReference(e);
  return isReferenceToGlobalVariable(e);
}

/** True if `e` is an identifier with one of `names` that refers to the global variable. */
function isGlobal(e: Expr, names: Lasting<string[]>): boolean {
  return e.asIdent()?.isAny(names) === true && refersToGlobal(e);
}

/** For oxlint the name alone is enough. */
function noConstantBinaryExpressionIsUndefined(e: Expr): boolean {
  "use inline";
  return e.isIdent("undefined") && (isOxlint(e) || refersToGlobal(e));
}

/** oxlint looks through type assertions. */
function inner(e: Expr): Expr {
  "use inline";
  if (isOxlint(e)) return e.skipTypeWrappers();
  return e;
}

/** oxlint doesn't look inside parentheses around the operand that the other one is compared with. */
function oxlintIsHiddenByParentheses(e: Expr): boolean {
  "use inline";
  return isOxlint(e) && e.isParenthesized();
}

/**
 * True for a `CallExpression` whose callee is one of these global functions. An optional call is a `ChainExpression`
 * in ESLint.
 */
function isCallOfGlobal(call: Call, names: Lasting<string[]>): boolean {
  return call.chain() === Chain.No && isGlobal(call.callee(), names);
}

/** True for `Boolean()`, or `Boolean(x)` where the truthiness of `x` is constant. */
function isConstantBooleanCall(call: Call): boolean {
  if (!isCallOfGlobal(call, ["Boolean"])) return false;
  const args = call.args().first(Expr);
  return args === null || isConstant(args, true);
}

/** This rule's own `isNullOrUndefined` in ESLint, which knows that `undefined` can be redefined. */
function isNullOrUndefined(e: Expr): boolean {
  const tag = e.tag();
  let isNullishLiteral: boolean;
  switch (tag) {
    case ExprTag.Null:
      isNullishLiteral = true;
      break;
    case ExprTag.Unary:
      isNullishLiteral = e.unaryOp() === UnOp.Void;
      break;
    case ExprTag.Ident:
      isNullishLiteral = noConstantBinaryExpressionIsUndefined(e);
      break;
    default:
      isNullishLiteral = false;
  }
  return isNullishLiteral && !oxlintIsHiddenByParentheses(e);
}

/** ESLint's `hasConstantNullishness`: `e` is always nullish or never. With `nonNullish`, never. */
function hasConstantNullishness(e: Expr, nonNullish: boolean): boolean {
  // A loop instead of recursion, here and below, because `a = a = ..` can be nested tens of thousands deep.
  for (;;) {
    if (nonNullish && isNullOrUndefined(e)) return false;
    // oxlint doesn't know the last two.
    e = inner(e);
    const functions = "String";
    const functions2 = "Number";
    const functions3 = "Symbol";
    const functions4 = "BigInt";
    const known = isOxlint(e) ? 3 : 5;
    const kind = e.kind();
    let lhs: Expr;
    let lhs2: boolean;
    switch (kind.kind) {
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.New:
      case ExprKindTag.Template:
      case ExprKindTag.Unary:
        return true;
      case ExprKindTag.Call: {
        const call = kind.value;
        const all: Lasting<string[]> = ["Boolean", functions, functions2, functions3, functions4];
        return isCallOfGlobal(call, known <= 5 ? subarray(all, 0, known) : []);
      }
      case ExprKindTag.Binary: {
        const op = kind.op;
        const right = kind.right;
        switch (op) {
          case BinOp.Nullish:
            lhs = right;
            lhs2 = true;
            break;
          case BinOp.And:
          case BinOp.Or:
            return false;
          case BinOp.Comma:
            lhs = right;
            lhs2 = nonNullish;
            break;
          default:
            // The result is a number or a string.
            return true;
        }
        break;
      }
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const value = kind.value;
        if (op === null) {
          lhs = value;
          lhs2 = nonNullish;
        } else {
          if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) return false;
          return true;
        }
        break;
      }
      case ExprKindTag.Ident:
        return noConstantBinaryExpressionIsUndefined(e);
      default:
        return isLiteral(e);
    }
    e = lhs;
    nonNullish = lhs2;
  }
}

/** ESLint's `isStaticBoolean`: `e` is a boolean that never changes. */
function isStaticBoolean(e: Expr): boolean {
  const tag = e.tag();
  if (!(tag === ExprTag.True || tag === ExprTag.False || tag === ExprTag.Call || tag === ExprTag.Unary)) return false;
  const kind = e.kind();
  if (oxlintIsHiddenByParentheses(e)) return false;
  switch (kind.kind) {
    case ExprKindTag.True:
    case ExprKindTag.False:
      return true;
    case ExprKindTag.Call: {
      const call = kind.value;
      return isConstantBooleanCall(call);
    }
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Not) return isConstant(kind.operand, true);
      break;
  }
  return false;
}

/** ESLint's `hasConstantLooseBooleanComparison`: `e == true` always gives the same result. */
function hasConstantLooseBooleanComparison(e: Expr): boolean {
  for (;;) {
    const kind = e.kind();
    let expr: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Object:
        case ExprKindTag.Class:
        case ExprKindTag.Fn:
          return true;
        case ExprKindTag.Array: {
          const elements = kind.value;
          // `[x]` could be `[0]` or `[1]`.
          if (elements.isEmpty(Expr)) return true;
          let count = 0;
          for (const it of elements.each(Expr)) {
            const tag = it.tag();
            if (!!(tag === ExprTag.Missing || tag === ExprTag.Spread)) continue;
            count++;
          }
          return count > 1;
        }
        case ExprKindTag.Unary: {
          const op = kind.op;
          const operand = kind.operand;
          if (op === UnOp.Void || op === UnOp.Typeof) return true;
          if (op === UnOp.Not) return isConstant(operand, true);
          return false;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          return isConstantBooleanCall(call);
        }
        case ExprKindTag.Ident:
          return noConstantBinaryExpressionIsUndefined(e);
        case ExprKindTag.Template:
          return kind.value.getExprs().isEmpty(Expr);
        case ExprKindTag.Assign:
          if (kind.op === 255) {
            expr = kind.value;
            break matched;
          }
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            expr = kind.right;
            break matched;
          }
          break;
      }
      return isLiteral(e);
    }
    e = expr;
  }
}

/**
 * ESLint's `hasConstantStrictBooleanComparison`: `e === true` always gives the same result,
 * because `e` is never a boolean or always the same.
 */
function hasConstantStrictBooleanComparison(e: Expr): boolean {
  for (;;) {
    const kind = e.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.New:
      case ExprKindTag.Template:
        return true;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const right = kind.right;
        switch (op) {
          case BinOp.Comma:
            expr = right;
            break;
          case BinOp.Add:
          case BinOp.Sub:
          case BinOp.Mul:
          case BinOp.Div:
          case BinOp.Rem:
          case BinOp.BitOr:
          case BinOp.BitXor:
          case BinOp.BitAnd:
          case BinOp.Pow:
          case BinOp.Shl:
          case BinOp.Shr:
          case BinOp.UShr:
            return true;
          default:
            return false;
        }
        break;
      }
      case ExprKindTag.Unary: {
        const op = kind.op;
        const operand = kind.operand;
        if (op === UnOp.Delete) return false;
        if (op === UnOp.Not) return isConstant(operand, true);
        // The result is a string or a number.
        return true;
      }
      case ExprKindTag.Ident:
        return noConstantBinaryExpressionIsUndefined(e);
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const value = kind.value;
        if (op === null) {
          expr = value;
        } else {
          if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) return false;
          return true;
        }
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        const functions = "Number";
        const functions2 = "BigInt";
        const functions3 = "Symbol";
        const known = isOxlint(e) ? 2 : 4;
        const all: Lasting<string[]> = ["String", functions, functions2, functions3];
        return isCallOfGlobal(call, known <= 4 ? subarray(all, 0, known) : []) || isConstantBooleanCall(call);
      }
      default:
        return isLiteral(e);
    }
    e = expr;
  }
}

/** ESLint's `isAlwaysNew`: `e` always results in a newly constructed object. */
function isAlwaysNew(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.Ident:
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.Call:
    case ExprTag.Unary:
    case ExprTag.String:
    case ExprTag.Number:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
      return false;
  }
  // Every expression whose value `e` could evaluate to.
  const open = pinned(new Vec<Expr>(64));
  open.push(e);
  while (open.length > 0) {
    const e = open.pop();
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.Regex:
        continue;
      case ExprKindTag.New: {
        const call = kind.value;
        // A constructor that isn't built in could return a sentinel object.
        const callee = call.callee();
        const ident = callee.asIdent();
        const isBuiltIn = ident !== null && isEcmascriptGlobal(ident.bytes());
        if (!isBuiltIn || !refersToGlobal(callee)) return false;
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          open.push(kind.right);
          continue;
        }
        break;
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          open.push(kind.value);
          continue;
        }
        break;
      case ExprKindTag.Cond: {
        const yes = kind.yes;
        open.pushAll(kind.no, yes);
        continue;
      }
    }
    return false;
  }
  return true;
}

/**
 * ESLint's `findBinaryExpressionConstantOperand`: `b` makes the result of comparing it with `a`
 * constant.
 */
function isConstantOperand(a: Expr, b: Expr, isStrict: boolean): boolean {
  "use inline";
  return (
    (isNullOrUndefined(a) && hasConstantNullishness(b, false)) ||
    (isStaticBoolean(a) && (isStrict ? hasConstantStrictBooleanComparison(b) : hasConstantLooseBooleanComparison(b)))
  );
}

/** ESLint's `isStaticLiteral`. */
function isStaticLiteral(e: Expr): boolean {
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.Call) return false;
  const e2 = inner(e);
  const kind = e2.kind();
  switch (kind.kind) {
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Minus || kind.op === UnOp.Plus || kind.op === UnOp.BitNot) return isLiteral(inner(kind.operand));
      break;
    case ExprKindTag.Ident:
      return isGlobal(e2, ["undefined"]);
    case ExprKindTag.Template:
      return kind.value.getExprs().isEmpty(Expr);
  }
  return isLiteral(e2);
}

/** `true`, `false`, `0` or `1`. In front of `&&` or `||` it's how people switch a piece of code off or on for a while. */
function isToggle(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) return true;
  if (kind.kind === ExprKindTag.Number) {
    const value = kind.value;
    return value === 0 || value === 1;
  }
  return false;
}

/** Cheap pre-check: by its kind and name, `e` could satisfy `isNullOrUndefined` or `isStaticBoolean`. */
function mayBeNullOrBoolean(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
      return true;
    case ExprTag.Unary: {
      const unaryOp = e.unaryOp();
      if (unaryOp !== null && (unaryOp === UnOp.Void || unaryOp === UnOp.Not)) return true;
      return false;
    }
    case ExprTag.Ident:
      return e.isIdent("undefined");
    case ExprTag.Call:
      return e.callee()?.isIdent("Boolean") === true;
    default:
      return false;
  }
}

/** Same for `isAlwaysNew`. */
function mayBeAlwaysNew(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  let holds: boolean;
  switch (tag) {
    case ExprTag.Ident:
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.Call:
    case ExprTag.Unary:
    case ExprTag.String:
    case ExprTag.Number:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds;
}

/** Same for `isStaticLiteral`. */
function mayBeStaticLiteral(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.Call) return false;
  if (tag === ExprTag.Ident) return e.isIdent("undefined");
  return true;
}

/** The hint for a `&&`, `||` or `??` that always picks the same side. `left` is its left side. */
function whyShortCircuit(op: BinOp, left: Expr): string {
  const staticValue2 = getStaticValue(left, nodeScope({ kind: NodeKind.Expr, value: left }));
  const tag = left.tag();
  let isObject: boolean;
  switch (tag) {
    case ExprTag.Object:
    case ExprTag.Array:
    case ExprTag.Fn:
    case ExprTag.Class:
    case ExprTag.New:
      isObject = true;
      break;
    default:
      isObject = false;
  }
  const value: [boolean, boolean] | null =
    staticValue2 !== null ? [staticValueIsTruthy(staticValue2), staticValueIsNullish(staticValue2)] : isObject ? [true, false] : null;
  if (op === BinOp.Or && value !== null && value[0]) return "The left side is always truthy, so the right side is never used.";
  if (op === BinOp.Or && value !== null && !value[0]) return "The left side is always falsy, so the result is always the right side.";
  if (op === BinOp.And && value !== null && value[0]) return "The left side is always truthy, so the result is always the right side.";
  if (op === BinOp.And && value !== null && !value[0]) return "The left side is always falsy, so the right side is never used.";
  if (op === BinOp.Nullish && value !== null && value[1])
    return "The left side is always null or undefined, so the result is always the right side.";
  if (op === BinOp.Nullish) return "The left side is never null or undefined, so the right side is never used.";
  return "The left side is always truthy or always falsy. Are parentheses missing?";
}

const SAME_RESULT: string = "The result is always the same. Are parentheses missing?";
