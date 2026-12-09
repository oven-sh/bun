"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isText, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orNull } from "../../../../rust/core.ts";
import { Vec, isSameList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { pushCodepointWtf8Joined, utf8LossyLenUtf16, wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { jsonStringifyAlloc } from "../../../bun-core/string/index.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { AssertionKind, type Ast, type Node as RegexAstNode, type RegexAstKind, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { equalTokens } from "../../utils/ast-utils.ts";
import { getPropertyName } from "../../utils/eslint-utils/get-property-name.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import {
  type StaticValue,
  staticValueAsNumber,
  staticValueAsRegex,
  staticValueAsStr,
  staticValueIsNullish,
} from "../../utils/eslint-utils/static-value.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import {
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNION,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforce using `String#startsWith` and `String#endsWith` over other equivalent methods of
 * checking substrings.
 */
export class PreferStringStartsEndsWith implements Value {
  constructor(readonly allowSingleElementEquality: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-string-starts-ends-with", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Binary, ExprTag.Call]);
  }

  /**
   * `foo[0] === "a"`, `foo.charAt(0) === "a"`, `foo[foo.length - 1] === "a"`,
   * `foo.charAt(foo.length - 1) === "a"`
   */
  checkSingleElement(it: Pinned<Comparison>, indexNode: Expr, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    if (this.allowSingleElementEquality || !isEqualityComparison(it.op) || !isStringType(it.object)) return;
    let side: Side;
    if (isLastIndexExpression(indexNode, it.object, false)) side = Side.End;
    else if (preferStringStartsEndsWithIsNumber(indexNode, 0)) side = Side.Start;
    else return;
    const side2 = side;
    const gone = pinned(
      cx.report(it.node, sideMessage(side2)).fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        // Anything else can change the behavior.
        const isValid = isCharacter(it.right) && (side2 === Side.Start || isLastIndexExpression(indexNode, it.object, true));
        return isValid ? it.fixWithRightOperand(fixer, side2) : null;
      }),
    );
    gone.drop();
  }

  /** `foo.indexOf('bar') === 0` */
  static checkIndexOf(it: Pinned<Comparison>, call: Call, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    if (
      call.args().getLen(Expr) !== 1 ||
      !isEqualityComparison(it.op) ||
      !preferStringStartsEndsWithIsNumber(it.right, 0) ||
      !isStringType(it.object)
    )
      return;
    cx.report(it.node, PREFER_STARTS_WITH)
      .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => it.fixWithArgument(fixer, Side.Start))
      .drop();
  }

  /** `foo.lastIndexOf('bar') === foo.length - 3`, `foo.lastIndexOf(bar) === foo.length - bar.length` */
  static checkLastIndexOf(it: Pinned<Comparison>, call: Call, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    const argument = call.args().first(Expr);
    if (!(argument !== null && call.args().getLen(Expr) === 1)) return;
    const kind = it.right.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub)) return;
    const { left, right } = kind;
    if (
      !isEqualityComparison(it.op) ||
      !isLengthExpression(left, it.object, false) ||
      !isLengthExpression(right, argument, false) ||
      !isStringType(it.object)
    )
      return;
    const gone = pinned(
      cx.report(it.node, PREFER_ENDS_WITH).fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        const isValid = isLengthExpression(left, it.object, true) && isLengthExpression(right, argument, true);
        return isValid ? it.fixWithArgument(fixer, Side.End) : null;
      }),
    );
    gone.drop();
  }

  /** `foo.match(/^bar/) === null`, `foo.match(/bar$/) === null` */
  static checkMatch(it: Pinned<Comparison>, call: Call, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    const argument = call.args().first(Expr);
    if (!(argument !== null && call.args().getLen(Expr) === 1)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const op = it.op;
    const isLoose = op === BinOp.EqEq || op === BinOp.NotEq;
    // `match` never returns `undefined`, so tsgolint skips `=== undefined`.
    const isNullish = isOxlint ? tsgolintIsNullish(it.right, isLoose, false) : preferStringStartsEndsWithIsNull(it.right);
    if (!isNullish || !isStringType(it.object)) return;
    const regExp = parseRegExp(argument);
    if (regExp === null) return;
    const [side, text] = regExp;
    // typescript-eslint reports the call, tsgolint the comparison.
    const reported = isOxlint ? it.node : it.left;
    const gone = pinned(
      cx.report(reported, sideMessage(side)).fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
        let argumentRange = argument.span();
        if (isOxlint) {
          // tsgolint also fixes what only looks like `null` and like a `RegExp`.
          if (!tsgolintIsNullish(it.right, isLoose, true) || tsgolintParseRegExp(argument, true) === null) return null;
          argumentRange = argument.outerSpan();
        }
        const fixes = pinned(roomy<Pinned<Fix>>(4));
        if (!isNegative(it.op)) fixes.push(pinned(fixerInsertBefore(fixer, it.node, "!")));
        fixes.push(pinned(fixerReplace(fixer, getPropertyRange(it.member, it.object), sideAccess(side, it.member.isOptional()))));
        fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, argumentRange, jsonStringifyAlloc(text.bytes())));
        fixes.push(pinned(fixerRemove(fixer, it.afterLeft())));
        return fixes;
      }),
    );
    gone.drop();
  }

  /**
   * `foo.slice(0, 3) === 'bar'`, `foo.slice(-3) === 'bar'`, `foo.slice(-3, foo.length) === 'bar'`,
   * `foo.substring(0, 3) === 'bar'`, `foo.substring(foo.length - 3) === 'bar'`,
   * `foo.substring(foo.length - 3, foo.length) === 'bar'`
   */
  static checkSlice(it: Pinned<Comparison>, call: Call, negativeIndexSupported: boolean, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    if (!isEqualityComparison(it.op) || !isStringType(it.object)) return;
    // `foo.slice(-bar.length) === bar`, `foo.slice(foo.length - bar.length) === bar`
    // `foo.slice(0, bar.length) === bar`
    // `foo.slice(foo.length - bar.length, foo.length) === bar`, `foo.slice(-bar.length, 0) === bar`
    const args = call.args();
    const len = args.getLen(Expr);
    const start = args.first(Expr);
    const end = args.get(1, Expr);
    const side: Side | null =
      len === 1 && start !== null && isLengthAheadOfEnd(start, it.right, it.object, false)
        ? Side.End
        : len === 2 &&
            start !== null &&
            end !== null &&
            preferStringStartsEndsWithIsNumber(start, 0) &&
            isLengthExpression(end, it.right, false)
          ? Side.Start
          : len === 2 &&
              start !== null &&
              end !== null &&
              (isLengthExpression(end, it.object, false) || preferStringStartsEndsWithIsNumber(end, 0)) &&
              isLengthAheadOfEnd(start, it.right, it.object, false)
            ? Side.End
            : null;
    if (side === null) return;
    const gone = pinned(
      cx.report(it.node, sideMessage(side)).fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        // `==` converts a right side that isn't a string.
        const op = it.op;
        if ((op === BinOp.EqEq || op === BinOp.NotEq) && it.right.tag() !== ExprTag.String) return null;
        // tsgolint also fixes what only looks like the lengths, and `foo.slice(-bar.length, 0)`, which is empty.
        if (it.node.file.language.isOxlint) {
          const len = args.getLen(Expr);
          const start = args.first(Expr);
          const end = args.get(1, Expr);
          const holds =
            (len === 1 && start !== null && isLengthAheadOfEnd(start, it.right, it.object, true)
              ? Side.End
              : len === 2 &&
                  start !== null &&
                  end !== null &&
                  preferStringStartsEndsWithIsNumber(start, 0) &&
                  isLengthExpression(end, it.right, true)
                ? Side.Start
                : len === 2 &&
                    start !== null &&
                    end !== null &&
                    (isLengthExpression(end, it.object, true) || preferStringStartsEndsWithIsNumber(end, 0)) &&
                    isLengthAheadOfEnd(start, it.right, it.object, true)
                  ? Side.End
                  : null) !== side ||
            (side === Side.End && isSomeAnd(args.get(1, Expr), expr => !isLengthExpression(expr, it.object, true)));
          if (holds) return null;
        }
        // The code is likely a mistake if the lengths differ, or if it relies on `substring` treating a negative
        // index as 0.
        let isValid: boolean;
        if (side === Side.Start) {
          const node = args.get(1, Expr);
          if (node === null) return null;
          isValid = isLengthExpression(node, it.right, true);
        } else {
          const expr = args.first(Expr);
          if (expr === null) return null;
          const kind = expr.kind();
          if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub) {
            const { left, right } = kind;
            isValid = isLengthExpression(left, it.object, true) && isLengthExpression(right, it.right, true);
          } else if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
            const operand = kind.operand;
            isValid = negativeIndexSupported && isLengthExpression(operand, it.right, true);
          } else {
            isValid = false;
          }
        }
        return isValid ? it.fixWithRightOperand(fixer, side) : null;
      }),
    );
    gone.drop();
  }

  checkBinaryExpression(node: Expr, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { op, left, right } = kind;
    const left2 = left.withJsdocCast();
    const right2 = right.withJsdocCast();
    const isOxlint = cx.base.file.language.isOxlint;
    // A `LogicalExpression` or a `SequenceExpression`. tsgolint only listens to the four equality operators.
    if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma || (isOxlint && !isEqualityComparison(op)))
      return;
    const kind2 = left2.kind();
    if (kind2.kind === ExprKindTag.Index) {
      const { obj, index } = kind2;
      this.checkSingleElement(new Comparison(node, op, left2, right2, /* member */ left2, obj), index.withJsdocCast(), cx);
      return;
    }
    if (kind2.kind !== ExprKindTag.Call) return;
    const call = kind2.value;
    const callee = call.callee().withJsdocCast();
    const calleeKind = callee.kind();
    let object: Expr;
    let name: Bytes;
    if (callee.isChainRoot() && !isOxlint) return;
    switch (calleeKind.kind) {
      case ExprKindTag.Dot: {
        const obj = calleeKind.obj;
        if (isOxlint) {
          const calleeName = tsgolintPropertyName(callee);
          if (calleeName !== null) {
            object = obj;
            name = calleeName;
          } else {
            // `(a?.b)()` calls a `ChainExpression`. tsgolint has parentheses there, which it skips.
            return;
          }
          break;
        }
        const { obj: obj2, name: name2 } = calleeKind;
        // The `name` of a `PrivateIdentifier` has no `#`.
        const rest = stripPrefix(name2.bytes(), "#");
        object = obj2;
        name = rest ?? name2.bytes();
        break;
      }
      case ExprKindTag.Index: {
        const obj = calleeKind.obj;
        if (isOxlint) {
          const calleeName = tsgolintPropertyName(callee);
          if (calleeName !== null) {
            object = obj;
            name = calleeName;
          } else {
            return;
          }
          break;
        }
        const { obj: obj2, index } = calleeKind;
        if (isStaticMemberAccessOfValue_ExprExprStr(callee, ["slice", "substring"]))
          PreferStringStartsEndsWith.checkSlice(
            new Comparison(node, op, left2, right2, /* member */ callee, obj2),
            call,
            index.isIdent("slice"),
            cx,
          );
        return;
      }
      default:
        return;
    }
    const it = pinned(new Comparison(node, op, left2, right2, /* member */ callee, object));
    if (isText(name, "charAt")) {
      const indexNode = call.args().first(Expr);
      if (indexNode !== null && call.args().getLen(Expr) === 1) {
        this.checkSingleElement(it, indexNode, cx);
        return;
      }
      return;
    }
    if (isText(name, "indexOf")) {
      PreferStringStartsEndsWith.checkIndexOf(it, call, cx);
      return;
    }
    if (isText(name, "lastIndexOf")) {
      PreferStringStartsEndsWith.checkLastIndexOf(it, call, cx);
      return;
    }
    if (isText(name, "match")) {
      PreferStringStartsEndsWith.checkMatch(it, call, cx);
      return;
    }
    if (isText(name, "slice")) {
      PreferStringStartsEndsWith.checkSlice(it, call, true, cx);
      return;
    }
    if (isText(name, "substring")) PreferStringStartsEndsWith.checkSlice(it, call, false, cx);
  }

  /** `/^bar/.test(foo)`, `/bar$/.test(foo)` */
  checkTestCall(callNode: Expr, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    const kind = callNode.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const callee = call.callee();
    const isOxlint = cx.base.file.language.isOxlint;
    let obj: Expr;
    if (isOxlint) {
      // tsgolint's `callMemberCallee` and `getPropertyName`: also `/a/["test"]` and `(/a/?.test)`, not `#test`.
      const calleeObj = callee.object();
      const name = tsgolintPropertyName(callee);
      if (calleeObj !== null && name !== null && isText(name, "test")) obj = calleeObj;
      else return;
    } else {
      const kind = callee.kind();
      if (kind.kind !== ExprKindTag.Dot) return;
      const obj2 = kind.obj;
      if (!kind.name.name.isAny(["test", "#test"]) || callee.isChainRoot()) return;
      obj = obj2;
    }
    const argNode = call.args().first(Expr);
    if (!(argNode !== null && call.args().getLen(Expr) === 1)) return;
    const obj2 = obj.withJsdocCast();
    const regExp = parseRegExp(obj2);
    if (regExp === null) return;
    const [side, text] = regExp;
    const gone = pinned(
      cx
        .report(callNode, sideMessage(side))
        .claims(callNode)
        .fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
          // tsgolint also fixes what only looks like a `RegExp`, and has `(...a).startsWith("a")` for `...a`.
          if (isOxlint && (tsgolintParseRegExp(obj2, true) === null || argNode.kind().kind === ExprKindTag.Spread)) return null;
          const kind = argNode.kind();
          let needsParen: boolean;
          switch (kind.kind) {
            case ExprKindTag.True:
            case ExprKindTag.False:
            case ExprKindTag.Null:
              // tsgolint parenthesizes `null`, but not `a?.b`.
              needsParen = isOxlint;
              break;
            case ExprKindTag.String:
            case ExprKindTag.Number:
            case ExprKindTag.BigInt:
            case ExprKindTag.Regex:
            case ExprKindTag.Template:
            case ExprKindTag.Ident:
              needsParen = false;
              break;
            case ExprKindTag.Dot:
            case ExprKindTag.Index:
            case ExprKindTag.Call:
              needsParen = !isOxlint && argNode.isChainRoot();
              break;
            default:
              needsParen = true;
          }
          // tsgolint leaves the `)` of `(a)` behind. Here both parentheses stay, so no new ones are needed.
          const needsParen3 = needsParen && !(isOxlint && argNode.isParenthesized());
          const arg = isOxlint ? argNode.outerSpan() : argNode.span();
          const fixes = pinned(vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, Span.new(callNode.span().start, arg.start)))]));
          if (needsParen3) {
            fixes.push(pinned(fixerInsertBefore(fixer, arg, "(")));
            fixes.push(pinned(fixerInsertAfter(fixer, arg, ")")));
          }
          const all = sideAccess(side, callee.isOptional());
          const search = pinned(jsonStringifyAlloc(text.bytes()));
          fixes.push(fixerInsertAfter<Span, Pinned<Buf>>(fixer, arg, concat(bytesNear(all), letters("("), search.bytes())));
          return fixes;
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): PreferStringStartsEndsWith {
    "use inline";
    return new PreferStringStartsEndsWith(objectStr(optionsObject(options, 0), "allowSingleElementEquality") === "always");
  }

  onExpr(expr: Expr, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    "use inline";
    const tag = expr.tag();
    if (tag === ExprTag.Binary) {
      this.checkBinaryExpression(expr, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkTestCall(expr, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_ENDS_WITH: Message = Message.new("preferEndsWith", "Use the 'String#endsWith' method instead.");
const PREFER_STARTS_WITH: Message = Message.new("preferStartsWith", "Use 'String#startsWith' method instead.");

const enum Side {
  Start,
  End,
}

function sideMessage(self: Side): Message {
  "use inline";
  if (self === Side.Start) return PREFER_STARTS_WITH;
  return PREFER_ENDS_WITH;
}

/** `.startsWith`, `?.endsWith` */
function sideAccess(self: Side, isOptional: boolean): string {
  "use inline";
  if (self === Side.Start && !isOptional) return ".startsWith";
  if (self === Side.Start && isOptional) return "?.startsWith";
  if (self === Side.End && !isOptional) return ".endsWith";
  return "?.endsWith";
}

function staticValue(node: Expr): StaticValue | null {
  return getStaticValue(node, fileScope(node.file));
}

function isStringType(node: Expr): boolean {
  const objectType = node.ty();
  // No other type is named `string`, so this avoids printing the names of the rest.
  const canBeString = TYPE_FLAGS_STRING_LIKE | TYPE_FLAGS_TYPE_PARAMETER | TYPE_FLAGS_UNION | TYPE_FLAGS_INTERSECTION;
  if (!objectType.hasFlags(canBeString)) return false;
  const buffer = pinned(getTypeName(objectType));
  return isText(buffer.bytes(), "string");
}

function preferStringStartsEndsWithIsNull(node: Expr): boolean {
  const staticValue2 = staticValue(node);
  return staticValue2 !== null && staticValueIsNullish(staticValue2);
}

function preferStringStartsEndsWithIsNumber(node: Expr, value: number): boolean {
  let evaluated: number | null;
  if (node.file.language.isOxlint) {
    evaluated = tsgolintStaticNumber(node);
  } else {
    const staticValue2 = staticValue(node);
    evaluated = staticValue2 !== null ? staticValueAsNumber(staticValue2) : null;
  }
  return evaluated !== null && evaluated === value;
}

/** True if `node` is a string of one UTF-16 code unit. */
function isCharacter(node: Expr): boolean {
  if (node.file.language.isOxlint) {
    const text = tsgolintStaticString(node, true);
    return text !== null && utf8LossyLenUtf16(text) === 1;
  }
  const evaluated = staticValue(node);
  if (evaluated === null) return false;
  const text = staticValueAsStr(evaluated);
  return text !== null && wtf8LenUtf16(text) === 1;
}

function isEqualityComparison(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.EqEq || op === BinOp.EqEqEq || op === BinOp.NotEq || op === BinOp.NotEqEq) return true;
  return false;
}

function isNegative(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.NotEq || op === BinOp.NotEqEq) return true;
  return false;
}

/** The maximum number of variables to follow to their initializers. `const a = b, b = a` would never end. */
const MAX_INITIALIZERS: usize = 8;

/**
 * The expression tsgolint evaluates instead of the identifier `node`: the variable's initializer, even if the variable
 * is reassigned. With `forFix`, only for a variable that's never reassigned.
 */
function tsgolintInitializer(node: Expr, forFix: boolean): Expr | null {
  if (forFix) {
    const it = node.symbol();
    if (it === null || it.hasModifyingReferences() || it.declarationCount() !== 1) return null;
  }
  const tsSymbol = node.tsSymbol();
  if (tsSymbol === null) return null;
  const valueDeclaration = tsSymbol.valueDeclaration();
  if (valueDeclaration === null) return null;
  const ast = valueDeclaration.toAst();
  if (ast === null) return null;
  if (ast.kind === NodeKind.VarDecl) return ast.value.init();
  return null;
}

/** tsgolint's `staticNumber`: a numeric literal, optionally after `-`. */
function tsgolintStaticNumber(node: Expr): number | null {
  let isNegated: boolean = false;
  for (;;) {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus)) break;
    node = kind.operand;
    isNegated = !isNegated;
  }
  const it = node.asNumber();
  return it !== null ? (isNegated ? -it : it) : null;
}

/** tsgolint's `staticString`: a string, a template without substitutions, or a variable initialized with one. */
function tsgolintStaticString(node: Expr, forFix: boolean): Bytes | null {
  for (let i = 0; i < MAX_INITIALIZERS; i++) {
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.String:
        return kind.value.bytes();
      case ExprKindTag.Template: {
        const template = kind.value;
        const templateStatic = template.asStatic();
        if (templateStatic === null) return null;
        return templateStatic.bytes();
      }
      case ExprKindTag.Ident: {
        const initializer = tsgolintInitializer(node, forFix);
        if (initializer === null) return null;
        node = initializer;
        break;
      }
      default:
        return null;
    }
  }
  return null;
}

/**
 * tsgolint's `getNullishKind`: `null`, or a variable initialized with it. With `isLoose`, which is for `==` and `!=`,
 * also `void` and anything named `undefined`.
 */
function tsgolintIsNullish(node: Expr, isLoose: boolean, forFix: boolean): boolean {
  for (let i = 0; i < MAX_INITIALIZERS; i++) {
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Null:
        // With `forFix`, not an `undefined` that the file declares, unless its type is `null` or `undefined`.
        return true;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Void) return isLoose;
        break;
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (name.is("undefined"))
          return isLoose && !(forFix && node.symbol() !== null && !node.ty().hasFlags(TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED));
        const initializer = tsgolintInitializer(node, forFix);
        if (initializer !== null) node = initializer;
        else return false;
        continue;
      }
    }
    return false;
  }
  return false;
}

/**
 * tsgolint's `getPropertyName`: the name's source text, including the `#` of a private name. For a computed member,
 * the key if it's a string or a template without substitutions.
 */
function tsgolintPropertyName(node: Expr): Bytes | null {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) return kind.name.bytes();
  if (kind.kind === ExprKindTag.Index) {
    const kind2 = kind.index.kind();
    if (kind2.kind === ExprKindTag.String) return kind2.value.bytes();
    if (kind2.kind === ExprKindTag.Template) {
      const template = kind2.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      return templateStatic.bytes();
    }
    return null;
  }
  return null;
}

/**
 * tsgolint's `isSameTokens`: the same text ignoring whitespace. Only ASCII whitespace is ignored here. With `forFix`
 * the tokens have to be the same too, which `"a b"` and `"ab"` aren't, nor `x as T` and `xasT`.
 */
function tsgolintIsSameTokens(left: Expr, right: Expr, forFix: boolean): boolean {
  const text = left.text();
  const rightText = right.text();
  const all = pinned(new Vec<u8>());
  for (const item of text) {
    switch (item) {
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 32:
        continue;
    }
    all.push(item);
  }
  const vec = pinned(new Vec<u8>());
  for (const item of rightText) {
    switch (item) {
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 32:
        continue;
    }
    vec.push(item);
  }
  return isSameList<u8>(all.all(), vec.all(), (x, y) => x === y) && (!forFix || equalTokens(left.file, left, right));
}

/**
 * tsgolint's `isLengthExpression`. It measures a string the way Go does, so a lone surrogate counts as three. With
 * `forFix` the number also has to be the real length, and `foo?.length` only counts if `foo` is a string.
 */
function tsgolintIsLengthExpression(node: Expr, expectedObject: Expr, forFix: boolean): boolean {
  const object = node.object();
  if (object !== null) {
    const propertyName = tsgolintPropertyName(node);
    if (
      propertyName !== null &&
      isText(propertyName, "length") &&
      tsgolintIsSameTokens(object, expectedObject, forFix) &&
      !(forFix && node.isOptional() && !isStringType(object))
    )
      return true;
  }
  const evaluatedLength = tsgolintStaticNumber(node);
  if (evaluatedLength === null) return false;
  const it = tsgolintStaticString(expectedObject, forFix);
  return it !== null && evaluatedLength === utf8LossyLenUtf16(it) && (!forFix || evaluatedLength === wtf8LenUtf16(it));
}

/**
 * True if `node` is the length of the string `expectedObjectNode`: its `length` property or, for a string with a
 * known value, the number. `forFix` excludes what tsgolint only reports because the text matches.
 */
function isLengthExpression(node: Expr, expectedObjectNode: Expr, forFix: boolean): boolean {
  if (node.file.language.isOxlint) return tsgolintIsLengthExpression(node, expectedObjectNode, forFix);
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
    const obj = kind.obj;
    if (!node.isChainRoot()) {
      const cow = getPropertyName(node, fileScope(node.file));
      return cow !== null && isText(cowDeref_U8s(cow), "length") && equalTokens(node.file, obj, expectedObjectNode);
    }
  }
  const staticValue2 = staticValue(node);
  const evaluatedLength = staticValue2 !== null ? staticValueAsNumber(staticValue2) : null;
  if (evaluatedLength === null) return false;
  const it = staticValue(expectedObjectNode);
  if (it === null) return false;
  const text = staticValueAsStr(it);
  return text !== null && evaluatedLength === wtf8LenUtf16(text);
}

/** True if `node` is `-substring.length` or `parentString.length - substring.length`. */
function isLengthAheadOfEnd(node: Expr, substring: Expr, parentString: Expr, forFix: boolean): boolean {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) return isLengthExpression(kind.operand, substring, forFix);
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub) {
    const { left, right } = kind;
    return isLengthExpression(left, parentString, forFix) && isLengthExpression(right, substring, forFix);
  }
  return false;
}

/** `foo.length - 1` */
function isLastIndexExpression(node: Expr, expectedObjectNode: Expr, forFix: boolean): boolean {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub) {
    const { left, right } = kind;
    if (isLengthExpression(left, expectedObjectNode, forFix) && preferStringStartsEndsWithIsNumber(right, 1)) return true;
  }
  return false;
}

/** The `[foo]` in `obj[foo]` or the `.foo` in `(obj).foo`. */
function getPropertyRange(node: Expr, object: Expr): Span {
  return Span.new(skipTrivia(node.file.hir.text, object.outerSpan().end), node.span().end);
}

/** Returns the only string that `pattern` matches apart from its `^` or `$`, if there's exactly one. */
function parseRegExpText(pattern: Bytes, unicode: boolean): Pinned<Buf> | null {
  const mode = new Mode(unicode, false);
  const ast: Pinned<Ast> | null = orNull(() => parsePattern(pattern, mode, Options.default()), ThrownValidatorSyntaxError);
  if (ast === null) return null;
  const kind: RegexAstKind = ast.pattern().kind();
  if (kind.kind !== RegexAstKindKind.Pattern) return null;
  const alternatives = kind.alternatives;
  if (alternatives.len() !== 1) return null;
  const node: RegexAstNode | null = alternatives.first();
  if (node === null) return null;
  const nodeKind: RegexAstKind = node.kind();
  if (nodeKind.kind !== RegexAstKindKind.Alternative) return null;
  const elements = nodeKind.elements;
  const chars = pinned(elements.iter());
  const elementsNode = elements.first();
  if (elementsNode === null) return null;
  const elementsNodeKind = elementsNode.kind();
  if (elementsNodeKind.kind === RegexAstKindKind.Assertion && elementsNodeKind.value.kind === AssertionKind.Start) chars.next();
  else chars.nextBack();
  const iterator = pinned(chars.clone());
  let found: boolean = true;
  for (let c = iterator.next(); c !== null; c = iterator.next()) {
    const kind = c.kind();
    const x = kind.kind === RegexAstKindKind.Character ? kind.value : null;
    if (x === null) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  const text = pinned(new Buf());
  for (let c = chars.next(); c !== null; c = chars.next()) {
    const kind = c.kind();
    const x = kind.kind === RegexAstKindKind.Character ? kind.value : null;
    if (x === null) continue;
    pushCodepointWtf8Joined(text, x);
  }
  return text;
}

/**
 * True if tsgolint's `parseRegExpText` accepts `content`, a pattern without its `^` or `$`. It has no regular
 * expression parser, so it gives up at every character that can be special, even where it isn't.
 */
function tsgolintAcceptsPattern(content: Bytes): boolean {
  let isEscaped: boolean = false;
  for (const byte of content) {
    const notRead = isEscaped ? letters("dDwWsSbBcxukpP123456789") : letters(".*+?|^$[](){}");
    if (containsChar(notRead, byte)) return false;
    isEscaped = !isEscaped && byte === ch("\\");
  }
  return !isEscaped;
}

/** The string tsgolint's `parseRegExpText` returns for `content`, which `tsgolintAcceptsPattern` has accepted. */
function tsgolintPatternText(content: Bytes): Buf {
  const text = pinned(new Buf(content.length));
  let isEscaped: boolean = false;
  for (const byte of content) {
    if (isEscaped) {
      let x: u8;
      switch (byte) {
        case ch("n"):
          x = 10;
          break;
        case ch("r"):
          x = 13;
          break;
        case ch("t"):
          x = 9;
          break;
        case ch("v"):
          x = 11;
          break;
        case ch("f"):
          x = 12;
          break;
        case ch("0"):
          x = 0;
          break;
        default:
          x = byte;
      }
      text.push(x);
    } else if (byte !== ch("\\")) {
      text.push(byte);
    }
    isEscaped = !isEscaped && byte === ch("\\");
  }
  return text.moved();
}

/**
 * tsgolint's `parseRegExp`: a literal, `new RegExp` with one or two strings, or a variable initialized with one of
 * these. It accepts anything named `RegExp`, and it counts a `$` at the end of the pattern even after a `\`. `forFix`
 * excludes a `RegExp` that the file declares.
 */
function tsgolintParseRegExp(node: Expr, forFix: boolean): [Side, Pinned<Buf>] | null {
  // tsgolint doesn't skip parentheses here.
  for (let i = 0; i < MAX_INITIALIZERS; i++) {
    const kind = node.kind();
    let pattern: Bytes;
    let flags: Bytes;
    switch (kind.kind) {
      case ExprKindTag.Regex: {
        const regex = kind.value;
        pattern = regex.pattern();
        flags = regex.flags();
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (call.callee().isIdent("RegExp") && !call.callee().isParenthesized() && !(forFix && call.callee().symbol() !== null)) {
          const args = call.args();
          const argument = args.first(Expr);
          if (argument === null) return null;
          const argumentString = argument.asString();
          if (!(argumentString !== null && !argument.isParenthesized())) return null;
          const argumentStringPattern = argumentString.bytes();
          const argsFlags = args.get(1, Expr);
          if (argsFlags !== null) {
            const argsFlagsString = argsFlags.asString();
            if (!(argsFlagsString !== null && !argsFlags.isParenthesized())) return null;
            pattern = argumentStringPattern;
            flags = argsFlagsString.bytes();
          } else {
            pattern = argumentStringPattern;
            flags = NOTHING;
          }
          break;
        }
        return null;
      }
      case ExprKindTag.Ident: {
        const initializer = tsgolintInitializer(node, forFix);
        if (initializer === null) return null;
        node = initializer;
        continue;
      }
      default:
        return null;
    }
    if (indexOfAny(flags, letters("imgy")) !== null) return null;
    const content2 = stripPrefix(pattern, "^");
    const content3 = stripSuffix(pattern, "$");
    let side: Side;
    let content: Bytes;
    if (content2 !== null && content3 === null) {
      side = Side.Start;
      content = content2;
    } else if (content2 === null && content3 !== null) {
      side = Side.End;
      content = content3;
    } else {
      return null;
    }
    return tsgolintAcceptsPattern(content) ? [side, tsgolintPatternText(content)] : null;
  }
  return null;
}

/** Returns what `node` matches, if it's a `RegExp` for a string at the start or the end. */
function parseRegExp(node: Expr): [Side, Pinned<Buf>] | null {
  if (node.file.language.isOxlint) return tsgolintParseRegExp(node, false);
  const evaluated = staticValue(node);
  if (evaluated === null) return null;
  const regex = staticValueAsRegex(evaluated);
  if (regex === null) return null;
  const [source, flags] = regex;
  const isStartsWith = startsWithText(source, "^");
  // A `$` after an even number of backslashes, with something before them.
  const before = stripSuffix(source, "$");
  let isEndsWith: boolean;
  if (before !== null) {
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (before[i] !== ch("\\")) break;
      count++;
    }
    isEndsWith = count % 2 === 0 && count < before.length;
  } else {
    isEndsWith = false;
  }
  if (isStartsWith === isEndsWith || indexOfAny(flags, letters("im")) !== null) return null;
  const text = parseRegExpText(source, containsChar(flags, ch("u")));
  if (text === null) return null;
  return [isStartsWith ? Side.Start : Side.End, text];
}

/** A comparison whose left side is `member`, or a call of it. */
class Comparison implements Value {
  unused: u8 = 0;

  constructor(
    /** The `BinaryExpression`. */
    readonly node: Expr,
    readonly op: BinOp,
    readonly left: Expr,
    readonly right: Expr,
    /** The `MemberExpression`. */
    readonly member: Expr,
    readonly object: Expr,
  ) {}

  /**
   * The span of the operator and the right side. tsgolint and typescript-eslint also remove the `)` of
   * `(foo.indexOf(bar)) === 0`, which leaves code that doesn't parse.
   */
  afterLeft(this: Pinned<Comparison>): Span {
    return Span.new((this.node.file.language.isOxlint ? this.left.outerSpan() : this.left.span()).end, this.node.span().end);
  }

  /** `foo.slice(0, 3) === 'bar'` → `foo.startsWith('bar')` */
  fixWithRightOperand(this: Pinned<Comparison>, fixer: File, side: Side): Vec<Pinned<Fix>> {
    const file = this.node.file;
    const propertyRange = getPropertyRange(this.member, this.object);
    const node = this.node.span();
    const right = this.right.span();
    let right2 = right;
    const access = sideAccess(side, this.member.isOptional());
    const fixes = pinned(roomy<Pinned<Fix>>(4));
    if (isNegative(this.op)) fixes.push(pinned(fixerInsertBefore(fixer, node, "!")));
    if (file.language.isOxlint) {
      // `(a, b)` is only one argument if it keeps its parentheses.
      const kind = this.right.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) right2 = this.right.outerSpan();
      // tsgolint also removes the `)` of `(foo[0]) === 'a'` and of `(foo?.slice)(0, 3) === 'bar'`.
      if (this.left.isParenthesized() || this.member.isParenthesized()) {
        const call = pinned(concat(letters("("), slice(file, right2), letters(")")));
        const endOfLeft = this.left.span().end;
        if (propertyRange.end === endOfLeft) {
          fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, propertyRange, concat(bytesNear(access), call.bytes())));
        } else {
          fixes.push(pinned(fixerReplace(fixer, propertyRange, access)));
          const afterMember = this.member.outerSpan().end;
          fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(afterMember, endOfLeft), call));
        }
        fixes.push(pinned(fixerRemove(fixer, this.afterLeft())));
        return fixes.moved();
      }
    }
    fixes.push(pinned(fixerReplace(fixer, Span.new(propertyRange.start, right2.start), [access, "("].join(""))));
    fixes.push(pinned(fixerReplace(fixer, Span.new(right2.end, node.end), ")")));
    return fixes.moved();
  }

  /** `foo.indexOf('bar') === 0` → `foo.startsWith('bar')` */
  fixWithArgument(this: Pinned<Comparison>, fixer: File, side: Side): Vec<Pinned<Fix>> {
    const fixes = pinned(roomy<Pinned<Fix>>(3));
    if (isNegative(this.op)) fixes.push(pinned(fixerInsertBefore(fixer, this.node, "!")));
    fixes.push(pinned(fixerReplace(fixer, getPropertyRange(this.member, this.object), sideAccess(side, this.member.isOptional()))));
    fixes.push(pinned(fixerRemove(fixer, this.afterLeft())));
    return fixes.moved();
  }
}
