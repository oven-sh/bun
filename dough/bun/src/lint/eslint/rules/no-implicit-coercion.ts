"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { BOOLEAN_BIT } from "./tables.ts";
import { type Fix, fixerKeepsComments, fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { tokenBefore } from "../../tokens/index.ts";
import { canTokensBeAdjacent, isMemberAccessOfAny, isStringLiteral } from "../../utils/ast-utils.ts";
import { BinOp, Chain, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow shorthand type conversions. */
export class NoImplicitCoercion implements Value {
  constructor(
    /** `!!foo` */
    public checksDoubleNegation: boolean,
    /** `~foo.indexOf(bar)` */
    readonly checksIndexOf: boolean,
    /** `+foo` */
    readonly checksUnaryPlus: boolean,
    /** `-(-foo)` */
    readonly checksDoubleMinus: boolean,
    /** `1 * foo` */
    readonly checksMultiplication: boolean,
    /** `foo - 0` */
    readonly checksSubtraction: boolean,
    /** `"" + foo`, `foo += ""` */
    readonly checksConcatenation: boolean,
    /** `` `${foo}` `` */
    readonly checksTemplates: boolean,
    /** The `string` option. Without it oxlint doesn't check templates. */
    readonly checksStrings: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-implicit-coercion", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withUnaries([UnOp.Not, UnOp.BitNot, UnOp.Plus, UnOp.Minus])
      .withBinaries([BinOp.Mul, BinOp.Sub, BinOp.Add])
      .withExprs([ExprTag.Assign, ExprTag.Template]);
  }

  checkUnary(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    "use noinline";
    const op = e.unaryOp();
    const operand = e.operand();
    if (!(op !== null && operand !== null)) return;
    const isNumeric2 = cx.base.file.language.isOxlint ? isAlreadyNumeric : isNumeric;
    switch (op) {
      case UnOp.Not:
        if (this.checksDoubleNegation) {
          // For oxc the operand of `!(!a)` is the parentheses.
          const inner = operandOf(operand, UnOp.Not);
          if (inner !== null && !(cx.base.file.language.isOxlint && operand.isParenthesized())) {
            const remedy = isBooleanAvailable(e) ? Remedy.Fix : Remedy.Suggestion;
            noImplicitCoercionReport(e, callOf("Boolean", inner).bytes(), remedy, cx);
            return;
          }
          return;
        }
        break;
      case UnOp.BitNot:
        if (this.checksIndexOf) {
          const call = operand.asCall();
          if (call !== null && isMemberAccessOfAny(call.callee(), ["indexOf", "lastIndexOf"])) {
            // `foo?.indexOf(bar) !== -1` is true if `foo` is nullish.
            const comparison = operand.isInOptionalChain() ? letters(" >= 0") : letters(" !== -1");
            noImplicitCoercionReport(e, concat(operand.text(), comparison).bytes(), Remedy.Nothing, cx);
            return;
          }
          return;
        }
        break;
      case UnOp.Plus:
        if (this.checksUnaryPlus && !isNumeric2(operand)) {
          noImplicitCoercionReport(e, callOf("Number", operand).bytes(), Remedy.Suggestion, cx);
          return;
        }
        break;
      case UnOp.Minus:
        if (this.checksDoubleMinus) {
          const inner = operandOf(operand, UnOp.Minus);
          if (inner !== null && !isNumeric2(inner)) {
            noImplicitCoercionReport(e, callOf("Number", inner).bytes(), Remedy.Suggestion, cx);
            return;
          }
          return;
        }
        break;
    }
  }

  checkBinary(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    "use noinline";
    const op = e.binaryOp();
    const left = e.left();
    const right = e.right();
    if (!(op !== null && left !== null && right !== null)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    switch (op) {
      case BinOp.Mul:
        if (this.checksMultiplication && isOxlint) {
          const operand = operandForOxlint(e, left, right);
          if (operand !== null) {
            noImplicitCoercionReport(e, callOf("Number", operand).bytes(), Remedy.Suggestion, cx);
            // For oxlint `(0)` isn't a `0`.
            return;
          }
          return;
        }
        if (this.checksMultiplication) {
          if ((noImplicitCoercionIsNumber(left, 1) || noImplicitCoercionIsNumber(right, 1)) && !isMultiplyByFractionOfOne(e, right)) {
            const operand = getNonNumericOperand(left, right);
            if (operand !== null) {
              noImplicitCoercionReport(e, callOf("Number", operand).bytes(), Remedy.Suggestion, cx);
              return;
            }
          }
          return;
        }
        break;
      case BinOp.Sub:
        if (isOxlint && (right.isParenthesized() || isAlreadyNumeric(left))) return;
        if (this.checksSubtraction && noImplicitCoercionIsNumber(right, 0) && !isNumeric(left)) {
          noImplicitCoercionReport(e, callOf("Number", left).bytes(), Remedy.Suggestion, cx);
          return;
        }
        break;
      case BinOp.Add:
        if (this.checksConcatenation) {
          let operand: Expr;
          if (isEmptyString(left) && !isStringType(right)) operand = right;
          else if (isEmptyString(right) && !isStringType(left)) operand = left;
          else return;
          noImplicitCoercionReport(e, callOf("String", operand).bytes(), Remedy.Suggestion, cx);
          return;
        }
        break;
    }
  }

  checkAssignment(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    "use noinline";
    const assignOp = e.assignOp();
    if (assignOp !== undefined && assignOp === BinOp.Add) {
      const target = e.left();
      const value = e.right();
      if (target !== null && value !== null && isEmptyString(value)) {
        const code = target.text();
        // oxlint has no fix here.
        const remedy = cx.base.file.language.isOxlint ? Remedy.Nothing : Remedy.Suggestion;
        noImplicitCoercionReport(e, concat(code, letters(" = String("), code, letters(")")).bytes(), remedy, cx);
      }
    }
  }

  checkTemplate(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    "use noinline";
    const template = e.asTemplate();
    if (template === null) return;
    if (template.getExprs().getLen(Expr) === 1) {
      const operand = template.getExprs().first(Expr);
      if (operand !== null) {
        const i = 0 as usize;
        const cooked = template.cooked(i);
        if (cooked !== null && cooked.bytes().length === 0) {
          const i2 = 1 as usize;
          const templateCooked = template.cooked(i2);
          if (templateCooked !== null && templateCooked.bytes().length === 0 && !isStringType(operand)) {
            const parent = e.parent();
            if (!(parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate)) {
              noImplicitCoercionReport(e, callOf("String", operand).bytes(), Remedy.Suggestion, cx);
            }
          }
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoImplicitCoercion {
    const object = optionsObject(options, 0);
    const allowed = pinned(objectStrings(object, "allow"));
    return new NoImplicitCoercion(
      /* checksDoubleNegation */ objectBoolOr(object, "boolean", true) && !allowed.all().includes("!!"),
      /* checksIndexOf */ objectBoolOr(object, "boolean", true) && !allowed.all().includes("~"),
      /* checksUnaryPlus */ objectBoolOr(object, "number", true) && !allowed.all().includes("+"),
      /* checksDoubleMinus */ objectBoolOr(object, "number", true) && !allowed.all().includes("- -"),
      /* checksMultiplication */ objectBoolOr(object, "number", true) && !allowed.all().includes("*"),
      /* checksSubtraction */ objectBoolOr(object, "number", true) && !allowed.all().includes("-"),
      /* checksConcatenation */ objectBoolOr(object, "string", true) && !allowed.all().includes("+"),
      /* checksTemplates */ objectBoolOr(object, "disallowTemplateShorthand", false),
      /* checksStrings */ objectBoolOr(object, "string", true),
    );
  }

  narrow(this: Pinned<NoImplicitCoercion>, file: File): On {
    let on: Pinned<On> = On.new();
    if (this.checksDoubleNegation) on = on.withUnaries([UnOp.Not]);
    if (this.checksIndexOf) on = on.withUnaries([UnOp.BitNot]);
    if (this.checksUnaryPlus) on = on.withUnaries([UnOp.Plus]);
    if (this.checksDoubleMinus) on = on.withUnaries([UnOp.Minus]);
    if (this.checksMultiplication) on = on.withBinaries([BinOp.Mul]);
    if (this.checksSubtraction) on = on.withBinaries([BinOp.Sub]);
    if (this.checksConcatenation) on = on.withBinaries([BinOp.Add]).withExprs([ExprTag.Assign]);
    if (this.checksTemplates && (this.checksStrings || !file.language.isOxlint)) on = on.withExprs([ExprTag.Template]);
    return on.copy();
  }

  onExpr(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Assign) {
      const assignOp = e.assignOp();
      if (assignOp !== undefined && assignOp === BinOp.Add) {
        this.checkAssignment(e, cx);
        return;
      }
    }
    if (tag === ExprTag.Template) this.checkTemplate(e, cx);
  }

  /** Fast path: one operand has to be a `1`, a `0` or an empty string. */
  onBinary(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    let mayCoerce: boolean;
    if (op === BinOp.Add) {
      const all: Lasting<Expr[]> = [left, right];
      mayCoerce = all.some(x => {
        const tag = x.tag();
        return tag === ExprTag.String || tag === ExprTag.Template;
      });
    } else if (op === BinOp.Sub) {
      mayCoerce = right.tag() === ExprTag.Number;
    } else {
      mayCoerce = left.tag() === ExprTag.Number || right.tag() === ExprTag.Number;
    }
    if (mayCoerce) this.checkBinary(e, cx);
  }

  onUnary(this: Pinned<NoImplicitCoercion>, e: Expr, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
    const unary2 = e.asUnary();
    if (unary2 === null) return;
    const [op, operand] = unary2;
    const mayCoerce =
      op === UnOp.Not || op === UnOp.Minus ? operand.unaryOp() === op : op === UnOp.BitNot ? operand.tag() === ExprTag.Call : true;
    if (mayCoerce) this.checkUnary(e, cx);
  }

  start(this: Pinned<NoImplicitCoercion>, given: File): true | null {
    return true;
  }
}

const IMPLICIT_COERCION: Message = Message.new(
  "implicitCoercion",
  "Unexpected implicit coercion encountered. Use `{{recommendation}}` instead.",
);

const USE_RECOMMENDATION: Message = Message.new("useRecommendation", "Use `{{recommendation}}` instead.");

/** The kind of change offered along with the message. */
const enum Remedy {
  Nothing,
  Suggestion,
  Fix,
}

/** True for a `Literal` whose value is `value`. */
function noImplicitCoercionIsNumber(e: Expr, value: number): boolean {
  const number2 = e.asNumber();
  return number2 !== null && number2 === value;
}

/** `node.type === "BinaryExpression"` */
function isBinaryExpression(e: Expr): boolean {
  const op = e.binaryOp();
  return op !== null && !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma);
}

/** Returns the function's name if `e` is a `CallExpression` of an identifier. `f?.()` is a `ChainExpression`. */
function calledName(e: Expr): Name | null {
  const call = e.asCall();
  if (!(call !== null && call.chain() === Chain.No)) return null;
  return call.callee().asIdent();
}

/** Returns the operand if `e` is the unary operator `op`. */
function operandOf(e: Expr, op: UnOp): Expr | null {
  const operand = e.operand();
  return operand !== null && e.unaryOp() === op ? operand : null;
}

/** ESLint's `isMultiplyByFractionOfOne`: the `a * 1` of `a * 1 / b`, which reads as `a * (1 / b)`. */
function isMultiplyByFractionOfOne(e: Expr, right: Expr): boolean {
  if (!(noImplicitCoercionIsNumber(right, 1) && !e.isParenthesized())) return false;
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Div && kind.left.eq2(e)) return true;
  }
  return false;
}

/** ESLint's `isNumeric`: a number, or a call to `Number`, `parseInt` or `parseFloat`. */
function isNumeric(e: Expr): boolean {
  return e.tag() === ExprTag.Number || calledName(e)?.isAny(["Number", "parseInt", "parseFloat"]) === true;
}

/** `*`, `/`, `%`, `-`, `**`: the operators whose result oxlint knows is a number. */
function isArithmetic(op: BinOp): boolean {
  "use inline";
  switch (op) {
    case BinOp.Mul:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Sub:
    case BinOp.Pow:
      return true;
    default:
      return false;
  }
}

/**
 * oxlint's `isAlreadyNumeric`, which it uses instead of `isNumeric`. It also accepts a `bigint`, which `Number()`
 * would change.
 */
function isAlreadyNumeric(e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.BigInt:
      return true;
    case ExprKindTag.Binary:
      return isArithmetic(kind.op);
    case ExprKindTag.Unary: {
      const op = kind.op;
      if (op === UnOp.Plus || op === UnOp.Minus) return true;
      return false;
    }
    default:
      return isNumeric(e);
  }
}

/** oxlint's `is_part_of_larger_binary_expression`. Parentheses are a separate node for it. */
function isOperandOfArithmetic(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const op = parent2.binaryOp();
    if (op !== null && isArithmetic(op)) return true;
  }
  return false;
}

/** Returns what oxlint treats as the operand of `1 * a` and `a * 1`. */
function operandForOxlint(e: Expr, left: Expr, right: Expr): Expr | null {
  "use inline";
  if (noImplicitCoercionIsNumber(left, 1) && !isAlreadyNumeric(right)) return right;
  return noImplicitCoercionIsNumber(right, 1) && !isAlreadyNumeric(left) && !isOperandOfArithmetic(e) ? left : null;
}

/** ESLint's `getNonNumericOperand`. */
function getNonNumericOperand(left: Expr, right: Expr): Expr | null {
  "use inline";
  let found: Expr | null = null;
  for (const item of [right, left] as const) {
    if (!isBinaryExpression(item) && !isNumeric(item)) {
      found = item;
      break;
    }
  }
  return found;
}

/** ESLint's `isStringType`. */
function isStringType(e: Expr): boolean {
  return isStringLiteral(e) || calledName(e)?.is("String") === true;
}

/** ESLint's `isEmptyString`. */
function isEmptyString(e: Expr): boolean {
  const tag = e.tag();
  if (!(tag === ExprTag.String || tag === ExprTag.Template)) return false;
  const kind = e.kind();
  if (kind.kind === ExprKindTag.String) return kind.value.bytes().length === 0;
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    const templateStatic = template.asStatic();
    return templateStatic !== null && templateStatic.bytes().length === 0;
  }
  return false;
}

/**
 * Returns `callee(operand)`. ESLint's `getOperandText` wraps a sequence, whose commas would otherwise separate
 * arguments. oxlint doesn't.
 */
function callOf(callee: string, operand: Expr): Buf {
  const kind = operand.kind();
  let open: string;
  let close: string;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && !operand.file.language.isOxlint) {
    open = "((";
    close = "))";
  } else {
    open = "(";
    close = ")";
  }
  return concat(bytesNear(callee), bytesNear(open), operand.text(), bytesNear(close));
}

/** True if `Boolean` at `node` is the global variable. */
function isBooleanAvailable(node: Expr): boolean {
  return (
    (!mentionsBit(node.file, BOOLEAN_BIT) || nodeScope({ kind: NodeKind.Expr, value: node }).resolve("Boolean") === null) &&
    global(node.file, letters("Boolean")) !== null
  );
}

/**
 * Returns the first token of `recommendation` if it starts with a call to one of the three functions, otherwise all of
 * it.
 */
function firstTokenOf(recommendation: Bytes): Bytes {
  let found: Bytes | null = null;
  for (const item of [letters("Boolean"), letters("Number"), letters("String")] as const) {
    const rest = stripPrefixBytes(recommendation, item);
    if (rest !== null && startsWithText(rest, "(")) {
      found = item;
      break;
    }
  }
  return found ?? recommendation;
}

function fix(fixer: File, node: Expr, recommendation: Bytes): Fix {
  // `canTokensBeAdjacent` tokenizes a whole text, which for each link of `!!!!..a` is the rest of the chain, so it
  // only gets the first token. oxlint doesn't look at the previous token.
  const needsSpace =
    !fixer.language.isOxlint &&
    isSomeAnd(
      tokenBefore(fixer, node),
      before => before.raw.end === node.span().start && !canTokensBeAdjacent(before, firstTokenOf(recommendation)),
    );
  if (needsSpace) return fixerReplace<Expr, Pinned<Buf>>(fixer, node, concat(letters(" "), recommendation));
  return fixerReplace<Expr, Bytes>(fixer, node, recommendation);
}

/** Returns the type that `node` converts its operand to, for oxlint's message. */
function typeOfCoercion(node: Expr): string {
  const unaryOp = node.unaryOp();
  const binaryOp = node.binaryOp();
  if (unaryOp !== null && (unaryOp === UnOp.Not || unaryOp === UnOp.BitNot)) return "boolean";
  if (unaryOp !== null || (binaryOp !== null && (binaryOp === BinOp.Mul || binaryOp === BinOp.Sub))) return "number";
  return "string";
}

function noImplicitCoercionReport(node: Expr, recommendation: Bytes, remedy: Remedy, cx: Pinned<Cx<Pinned<NoImplicitCoercion>>>): void {
  // `"BinaryExpression:exit"`
  let report: Pinned<Report> = cx
    .report(node, IMPLICIT_COERCION)
    .onExit(node.tag() === ExprTag.Binary)
    .data<Pinned<Buf>>("recommendation", Buf.of(recommendation));
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      const kind = typeOfCoercion(node);
      reportLives = false;
      const next = pinned(
        report
          .data("type", kind)
          .helpString(
            kind === "boolean"
              ? "Use `Boolean(value)` instead"
              : kind === "number"
                ? "Use `Number(value)` instead"
                : "Use `String(value)` instead",
          ),
      );
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    // ESLint's suggestion is a fix in oxlint.
    const remedy2 = remedy === Remedy.Suggestion && cx.base.file.language.isOxlint ? Remedy.Fix : remedy;
    // The fix only copies the operand, so the comment in `!!(a /* b */)` would be dropped. ESLint and oxlint drop it.
    const keepingComments = (fixer: File): Pinned<Fix> | null => {
      const fixerFix = pinned(fix(fixer, node, recommendation));
      return fixerKeepsComments(fixer, fixerFix) ? fixerFix : null;
    };
    switch (remedy2) {
      case Remedy.Nothing:
        reportLives = false;
        report.drop();
        break;
      case Remedy.Suggestion:
        reportLives = false;
        report.suggestWith(USE_RECOMMENDATION, [["recommendation", recommendation]], keepingComments).drop();
        break;
      default:
        reportLives = false;
        report.fix(keepingComments).drop();
        break;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
