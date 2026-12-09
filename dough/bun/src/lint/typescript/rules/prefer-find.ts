"use on demand";
"use among threads";
import { type Bytes, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, floatOf, letters, rawEquals } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensAfter } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { intersectionConstituents, isIntrinsicNullType, isIntrinsicUndefinedType, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { getStaticValue as getStaticValueGetStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { type StaticValue, StaticValueKind, staticValueToJsNumber, staticValueToJsString } from "../../utils/eslint-utils/static-value.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { isAssignee } from "../../utils/ts-utils/nodes.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { NODE_FLAGS_CONST } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, Chain, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/**
 * Enforce the use of Array.prototype.find() over Array.prototype.filter() followed by [0] when
 * looking for a single result.
 */
export class PreferFind implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-find", LintRuleKind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.Index]);
  }

  /** `whole` is `object[0]` or `object.at(0)`. */
  static report(cx: Pinned<Cx<PreferFind>>, whole: Expr, object: Expr, filterExpressions: Pinned<Vec<FilterExpressionData>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // unicorn's rule reports the same problem on the `filter` call, which is `object`.
    const gone = pinned(
      cx
        .report(whole, PREFER_FIND)
        .claims(object)
        .suggest(PREFER_FIND_SUGGESTION, (fixer): Pinned<Vec<Pinned<Fix>>> | null => {
          // tsgolint also suggests `a.find(f) = 1` and `a.find(f)++`, which don't parse.
          if (isOxlint && (isAssignee(whole) || isAssignmentTarget(whole))) return null;
          // The `.` of `(..).at(0)`, the `[` of `(..)[0]` or `(..)["at"](0)`, the `?.` of `(..)?.at(0)`.
          const iterator = pinned(tokensAfter(fixer, object));
          let token: TokensToken | null = null;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (!next.is(")")) {
              token = next;
              break;
            }
          }
          if (!(token !== null && (token.is(".") || token.is("[") || token.is("?.")))) return null;
          const all = filterExpressions.all();
          const fixes = pinned(new Vec<Pinned<Fix>>());
          fixes.reserve(all.length);
          for (const item of all) {
            const find = item.isBracketSyntaxForFilter ? '"find"' : "find";
            fixes.push(pinned(fixerReplace(fixer, item.filterNode, find)));
          }
          fixes.push(pinned(fixerRemove(fixer, Span.new(token.raw.start, whole.span().end))));
          // No suggestion for `(filtered.at)(0)`.
          if (isOxlint && whole.callee()?.isParenthesized() === true) return null;
          return fixes;
        }),
    );
    gone.drop();
  }

  /** `filtered.at(0)` */
  checkCall(node: Expr, cx: Pinned<Cx<PreferFind>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const argument = call.args().first(Expr);
    const len = call.args().getLen(Expr);
    if (!(argument !== null && len === 1)) return;
    const callee = call.callee();
    const calleeKind = callee.kind();
    if (!(calleeKind.kind === ExprKindTag.Dot || calleeKind.kind === ExprKindTag.Index)) return;
    const object = calleeKind.obj;
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint only checks the call's own `?.`, as in `a.at?.(0)`, and skips parentheses around the callee.
    const isAt = isOxlint
      ? !call.isOptional() && tsgolintIsStaticMemberAccessOfValue(callee, letters("at"))
      : !callee.isOptional() && !callee.isChainRoot() && isStaticMemberAccessOfValue_ExprExprStr(callee, ["at"]);
    if (!isAt) return;
    const filterExpressions = pinned(new Vec<FilterExpressionData>(64));
    if (!parseArrayFilterExpressions(object, filterExpressions)) return;
    let isZero: boolean;
    if (isOxlint) {
      const tsgolintStaticValue = tsgolintGetStaticValue(argument, pinned(IdSet.new<TsSymbol>()));
      isZero = tsgolintStaticValue !== null && tsgolintIsTreatedAsZeroByArrayAt(tsgolintStaticValue);
    } else {
      const staticValue = getStaticValueGetStaticValue(argument, fileScope(cx.base.file));
      isZero = staticValue !== null && isTreatedAsZeroByArrayAt(staticValue);
    }
    if (isZero) PreferFind.report(cx, node, object, filterExpressions);
  }

  /** `filtered[0]` */
  checkMember(node: Expr, cx: Pinned<Cx<PreferFind>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Index) return;
    const { obj: object, index } = kind;
    if (kind.chain === Chain.Start) return;
    const filterExpressions = pinned(new Vec<FilterExpressionData>(64));
    if (!parseArrayFilterExpressions(object, filterExpressions)) return;
    let isZero: boolean;
    if (cx.base.file.language.isOxlint) {
      const tsgolintStaticValue = tsgolintGetStaticValue(index, pinned(IdSet.new<TsSymbol>()));
      isZero = tsgolintStaticValue !== null && tsgolintIsTreatedAsZeroByMemberAccess(tsgolintStaticValue);
    } else {
      const staticValue = getStaticValueGetStaticValue(index, fileScope(cx.base.file));
      isZero = staticValue !== null && isTreatedAsZeroByMemberAccess(staticValue);
    }
    if (isZero) PreferFind.report(cx, node, object, filterExpressions);
  }

  static new(given: Lasting<Json[]>): PreferFind {
    return new PreferFind();
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferFind>>): void {
    "use inline";
    const tag = node.tag();
    if (tag === ExprTag.Call) {
      this.checkCall(node, cx);
      return;
    }
    if (tag === ExprTag.Index) this.checkMember(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_FIND: Message = Message.new("preferFind", "Prefer .find(...) instead of .filter(...)[0].");
const PREFER_FIND_SUGGESTION: Message = Message.new("preferFindSuggestion", "Use .find(...) instead of .filter(...)[0].");

class FilterExpressionData implements Value {
  constructor(
    /** The `filter` in `.filter(..)` or the `'filter'` in `['filter'](..)`. */
    readonly filterNode: Span,
    readonly isBracketSyntaxForFilter: boolean,
  ) {}
}

/** True if the type is a possibly nullable array or tuple, or a union of those. */
function isArrayish(ty: Type): boolean {
  let isAtLeastOneArrayishComponent: boolean = false;
  const iterator = pinned(unionConstituents(ty).intoIter());
  for (let unionPart = iterator.next(); unionPart !== null; unionPart = iterator.next()) {
    if (isIntrinsicNullType(unionPart) || isIntrinsicUndefinedType(unionPart)) continue;
    // The checker doesn't treat `T[] & S[]` as an array type.
    const iterator2 = pinned(intersectionConstituents(unionPart).iter());
    let found: boolean = true;
    for (let intersectionPart = iterator2.next(); intersectionPart !== null; intersectionPart = iterator2.next()) {
      if (!(intersectionPart.isArrayType() || intersectionPart.isTupleType())) {
        found = false;
        break;
      }
    }
    if (!found) return false;
    isAtLeastOneArrayishComponent = true;
  }
  return isAtLeastOneArrayishComponent;
}

/**
 * Collects the `Array.prototype.filter` calls that produce `node`'s value. A ternary can have several. Returns false
 * if `node` can have any other value.
 */
function parseArrayFilterExpressions(node: Expr, found: Pinned<Vec<FilterExpressionData>>): boolean {
  for (;;) {
    node = node.withJsdocCast();
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          // Only the last expression of `(a, b, [1, 2, 3].filter(condition))[0]` matters.
          node = kind.right;
          continue;
        }
        break;
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        if (!parseArrayFilterExpressions(yes, found)) return false;
        node = no;
        continue;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        if (!call.isOptional()) {
          const callee = call.callee();
          const isOxlint = node.file.language.isOxlint;
          // ESLint wraps the callee of `(a?.filter)()` in a `ChainExpression`. tsgolint skips the parentheses.
          if (!isOxlint && callee.isChainRoot()) return false;
          const kind = callee.kind();
          let object: Expr;
          let filterNode: Span;
          let isBracketSyntaxForFilter: boolean;
          if (kind.kind === ExprKindTag.Dot) {
            const { obj, name } = kind;
            object = obj;
            filterNode = name.span();
            isBracketSyntaxForFilter = false;
          } else if (kind.kind === ExprKindTag.Index) {
            const { obj, index } = kind;
            object = obj;
            filterNode = index.span();
            isBracketSyntaxForFilter = true;
          } else {
            return false;
          }
          const isFilter = isOxlint
            ? tsgolintIsStaticMemberAccessOfValue(callee, letters("filter"))
            : isStaticMemberAccessOfValue_ExprExprStr(callee, ["filter"]);
          if (!isFilter || !isArrayish(getConstrainedTypeAtLocation(object))) return false;
          found.push(new FilterExpressionData(filterNode, isBracketSyntaxForFilter));
          return true;
        }
        break;
      }
    }
    return false;
  }
}

/** True if `Array.prototype.at` converts `value` to index 0. */
function isTreatedAsZeroByArrayAt(value: StaticValue): boolean {
  "use inline";
  if (value.kind === StaticValueKind.Symbol) return false;
  const asNumber = staticValueToJsNumber(value);
  return asNumber !== null && (!rawEquals(asNumber, asNumber) || Math.trunc(+asNumber) === 0);
}

/** True if `array[value]` is the first element. */
function isTreatedAsZeroByMemberAccess(value: StaticValue): boolean {
  "use inline";
  const cow = staticValueToJsString(value);
  return cow !== null && isText(cowDeref_U8s(cow), "0");
}

/**
 * tsgolint's `staticValue`. There's no symbol variant because the rule treats a symbol like an expression without a
 * static value. For a bigint the rule only needs to know whether it's zero.
 */
const enum TsgolintStaticValueKind {
  String,
  Number,
  Boolean,
  Null,
  Undefined,
  BigInt,
}
type TsgolintStaticValue =
  | { readonly kind: TsgolintStaticValueKind.String; readonly value: Bytes }
  | { readonly kind: TsgolintStaticValueKind.Number; readonly value: number }
  | { readonly kind: TsgolintStaticValueKind.Boolean; readonly value: boolean }
  | { readonly kind: TsgolintStaticValueKind.Null }
  | { readonly kind: TsgolintStaticValueKind.Undefined }
  | { readonly kind: TsgolintStaticValueKind.BigInt; readonly isZero: boolean };

/** tsgolint's `toNumber` */
function tsgolintToNumber(value: TsgolintStaticValue): number | null {
  switch (value.kind) {
    case TsgolintStaticValueKind.Number:
      return value.value;
    case TsgolintStaticValueKind.String:
      return jsStringToNumber(value.value);
    case TsgolintStaticValueKind.Boolean:
      return bitOf(value.value) as number;
    case TsgolintStaticValueKind.Null:
      return 0;
    case TsgolintStaticValueKind.Undefined:
      return floatOf(0x7ff8000000000000n);
    case TsgolintStaticValueKind.BigInt:
      return null;
  }
}

/**
 * tsgolint's `getStaticValue`, which differs from eslint-utils': it recognizes `undefined`, `NaN` and `Infinity` by
 * their text, follows a variable only if the checker symbol's value declaration is a `const` with an initializer, and
 * evaluates only the operators `+`, `-`, `as`, `<T>` and `!`.
 */
function tsgolintGetStaticValue(node: Expr, visited: Pinned<IdSet<TsSymbol>>): TsgolintStaticValue | null {
  if (!isSafeToRecurse(init())) return null;
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.String: {
      const text = kind.value;
      return { kind: TsgolintStaticValueKind.String, value: text.bytes() };
    }
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      return { kind: TsgolintStaticValueKind.String, value: templateStatic.bytes() };
    }
    case ExprKindTag.Number: {
      const n = kind.value;
      return { kind: TsgolintStaticValueKind.Number, value: n };
    }
    case ExprKindTag.True:
      return { kind: TsgolintStaticValueKind.Boolean, value: true };
    case ExprKindTag.False:
      return { kind: TsgolintStaticValueKind.Boolean, value: false };
    case ExprKindTag.Null:
      return { kind: TsgolintStaticValueKind.Null };
    case ExprKindTag.BigInt: {
      const nodeDigits = node.text();
      let digits: Bytes;
      if (
        nodeDigits.length >= 2 &&
        nodeDigits[0] === ch("0") &&
        (nodeDigits[1] === ch("x") ||
          nodeDigits[1] === ch("X") ||
          nodeDigits[1] === ch("o") ||
          nodeDigits[1] === ch("O") ||
          nodeDigits[1] === ch("b") ||
          nodeDigits[1] === ch("B"))
      ) {
        const digits2 = cut(nodeDigits, 2);
        digits = digits2;
      } else {
        digits = nodeDigits;
      }
      const isZero = digits.every(x => x === 48 || x === 95 || x === 110);
      return { kind: TsgolintStaticValueKind.BigInt, isZero };
    }
    case ExprKindTag.Ident: {
      const name = kind.value;
      const bytes = name.bytes();
      if (isText(bytes, "undefined")) return { kind: TsgolintStaticValueKind.Undefined };
      if (isText(bytes, "NaN")) return { kind: TsgolintStaticValueKind.Number, value: floatOf(0x7ff8000000000000n) };
      if (isText(bytes, "Infinity")) return { kind: TsgolintStaticValueKind.Number, value: floatOf(0x7ff0000000000000n) };
      const nodeSymbol = node.tsSymbol();
      if (nodeSymbol === null) return null;
      if (visited.contains(nodeSymbol)) return null;
      // tsgolint's `getConstInitializer`
      const declaration = nodeSymbol.valueDeclaration();
      if (declaration === null) return null;
      if (declaration.kind() !== SemaNodeKind.VariableDeclaration || (declaration.flags() & NODE_FLAGS_CONST) === 0) return null;
      const initializer = declaration.initializer();
      if (initializer === null) return null;
      const astNodeNode = initializer.toAst();
      if (astNodeNode === null) return null;
      const initializer2 = nodeAsExpr(astNodeNode);
      if (initializer2 === null) return null;
      visited.insert(nodeSymbol);
      const value = tsgolintGetStaticValue(initializer2, visited);
      visited.remove(nodeSymbol);
      return value;
    }
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Minus || kind.op === UnOp.Plus) {
        const op = kind.op;
        const operand = tsgolintGetStaticValue(kind.operand, visited);
        if (operand === null) return null;
        if (op === UnOp.Minus && operand.kind === TsgolintStaticValueKind.BigInt) return operand;
        if (op === UnOp.Minus) {
          const tsgolint = tsgolintToNumber(operand);
          if (tsgolint === null) return null;
          return { kind: TsgolintStaticValueKind.Number, value: -tsgolint };
        }
        const tsgolint = tsgolintToNumber(operand);
        if (tsgolint === null) return null;
        return { kind: TsgolintStaticValueKind.Number, value: tsgolint };
      }
      break;
    case ExprKindTag.As:
      return tsgolintGetStaticValue(kind.expr, visited);
    case ExprKindTag.AsConst: {
      const expr = kind.value;
      return tsgolintGetStaticValue(expr, visited);
    }
    case ExprKindTag.NonNull: {
      const expr = kind.value;
      return tsgolintGetStaticValue(expr, visited);
    }
  }
  return null;
}

/**
 * tsgolint's `isStaticMemberAccessOfValue`. `value` must not be the property name that a number, a boolean, `null` or
 * `undefined` converts to.
 */
function tsgolintIsStaticMemberAccessOfValue(node: Expr, value: Bytes): boolean {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) return isSame(kind.name.bytes(), value);
  if (kind.kind === ExprKindTag.Index) {
    const getStaticValue = tsgolintGetStaticValue(kind.index, pinned(IdSet.new<TsSymbol>()));
    if (getStaticValue !== null && getStaticValue.kind === TsgolintStaticValueKind.String) {
      const name = getStaticValue.value;
      if (isSame(name, value)) return true;
    }
    return false;
  }
  return false;
}

/** tsgolint's `isTreatedAsZeroByArrayAt` */
function tsgolintIsTreatedAsZeroByArrayAt(value: TsgolintStaticValue): boolean {
  "use inline";
  const asNumber = tsgolintToNumber(value);
  return asNumber !== null && (!rawEquals(asNumber, asNumber) || Math.trunc(+asNumber) === 0);
}

/** tsgolint's `isTreatedAsZeroByMemberAccess` */
function tsgolintIsTreatedAsZeroByMemberAccess(value: TsgolintStaticValue): boolean {
  switch (value.kind) {
    case TsgolintStaticValueKind.String: {
      const text = value.value;
      return isText(text, "0");
    }
    case TsgolintStaticValueKind.Number:
      return value.value === 0;
    case TsgolintStaticValueKind.BigInt:
      return value.isZero;
    default:
      return false;
  }
}
