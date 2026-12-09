"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../../rust/core.ts";
import { allFrom, anyFrom, either } from "../../../../rust/lists.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import { type Func, type Key, KeyKindTag, Member, Param, Prop, TypeParam, getValueOfKeyKind, getValueOfKeyKind_2 } from "../../ast/decl.ts";
import { Expr, ExprKindTag, binOpText, unOpText } from "../../ast/expr.ts";
import { type Iter, type List, hasBom, ident, slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { PatKindTag } from "../../ast/pat.ts";
import { type EntityName, TupleElem, TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { isReferenceToGlobalFunction } from "../../index.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensAfter, tokensBefore, tokensBetween2, tokensIn } from "../../tokens/index.ts";
import { intersectionConstituents, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { getTypeFlags, isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { isSpecificId } from "../../utils/ast-utils.ts";
import { FixOrSuggest, getFixOrSuggest } from "../../utils/ts-utils/nodes.ts";
import {
  OperatorPrecedence,
  getOperatorPrecedence,
  getOperatorPrecedenceForNode,
  operatorPrecedenceCmp,
  tsOperatorKind,
  tsSyntaxKind,
} from "../../utils/ts-utils/precedence.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { query } from "../../../model/lint/ast.ts";
import {
  LiteralValueKind,
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BIG_INT_LITERAL,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_BOOLEAN_LITERAL,
  TYPE_FLAGS_INSTANTIABLE_NON_PRIMITIVE,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_OBJECT,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_STRING_LITERAL,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, Chain, ExprTag, Keyword, MemberKind, type Name as SemaHirName, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforce using concise optional chain expressions instead of chained logical ands, negated logical ors, or empty
 * objects.
 */
export class PreferOptionalChain implements Value {
  constructor(
    readonly allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing: boolean,
    /**
     * The type flags a "loose boolean" operand may have, from `checkAny`, `checkBigInt`, `checkBoolean`,
     * `checkNumber`, `checkString` and `checkUnknown`.
     */
    readonly allowedFlags: TypeFlags,
    readonly requireNullish: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-optional-chain", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Binary]);
  }

  isValidFalseBooleanCheckType(node: Expr, disallowFalseyLiteral: boolean): boolean {
    const ty = node.ty();
    if (ty.isUnresolved()) return false;
    // tsgolint checks the options once per chain, in `tsgolintShouldSkipByType`.
    const isOxlint = node.file.language.isOxlint;
    // The test narrows these out, but `?.` doesn't.
    const iterator = pinned(unionConstituents(ty).iter());
    let found: boolean = true;
    for (let ty = iterator.next(); ty !== null; ty = iterator.next()) {
      const iterator2 = pinned(intersectionConstituents(ty).iter());
      let holds: boolean = true;
      for (let part = iterator2.next(); part !== null; part = iterator2.next()) {
        const flags = getTypeFlags(part);
        if (!(!(disallowFalseyLiteral && isFalsyLiteralType(part, flags)) && (isOxlint || (flags & this.allowedFlags) !== 0))) {
          holds = false;
          break;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  /** `gatherLogicalOperands` for the `BinaryExpression` `operand`, which is `left op right`. */
  static getBinaryOperand(operator: BinOp, operand: Expr, op: BinOp, left: Expr, right: Expr): Operand {
    const isNegated = op === BinOp.NotEq || op === BinOp.NotEqEq;
    const value = getComparisonValueType(right);
    let comparedExpression: Expr;
    let comparedValue: ComparisonValueType | null;
    let isYoda: boolean;
    if (value !== null) {
      comparedExpression = left;
      comparedValue = value;
      isYoda = false;
    } else {
      comparedExpression = right;
      comparedValue = getComparisonValueType(left);
      isYoda = true;
    }
    if (comparedValue === ComparisonValueType.UndefinedStringLiteral) {
      const kind = comparedExpression.kind();
      if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof)) return { kind: OperandKind.Invalid };
      const argument = kind.operand;
      // `typeof window === 'undefined'`, which tsgolint accepts.
      if (!operand.file.language.isOxlint) {
        const kind = argument.kind();
        if (kind.kind === ExprKindTag.Ident) {
          const name = kind.value;
          if (isReferenceToGlobalFunction(name, argument)) return { kind: OperandKind.Invalid };
        }
      }
      return {
        kind: OperandKind.Valid,
        value: new ValidOperand(
          /* comparedName */ comparedOf(argument),
          isNegated ? NullishComparisonType.NotStrictEqualUndefined : NullishComparisonType.StrictEqualUndefined,
          isYoda,
          /* node */ operand,
          /* hasComplementaryCheck */ false,
        ),
      };
    }
    if (isNegated !== (operator === BinOp.Or)) {
      const comparisonType: NullishComparisonType | null =
        op === BinOp.NotEq && comparedValue !== null
          ? NullishComparisonType.NotEqualNullOrUndefined
          : op === BinOp.EqEq && comparedValue !== null
            ? NullishComparisonType.EqualNullOrUndefined
            : op === BinOp.NotEqEq && comparedValue !== null && comparedValue === ComparisonValueType.Null
              ? NullishComparisonType.NotStrictEqualNull
              : op === BinOp.EqEqEq && comparedValue !== null && comparedValue === ComparisonValueType.Null
                ? NullishComparisonType.StrictEqualNull
                : op === BinOp.NotEqEq && comparedValue !== null && comparedValue === ComparisonValueType.Undefined
                  ? NullishComparisonType.NotStrictEqualUndefined
                  : op === BinOp.EqEqEq && comparedValue !== null && comparedValue === ComparisonValueType.Undefined
                    ? NullishComparisonType.StrictEqualUndefined
                    : null;
      if (comparisonType !== null) {
        return {
          kind: OperandKind.Valid,
          value: new ValidOperand(
            /* comparedName */ comparedOf(comparedExpression),
            comparisonType,
            isYoda,
            /* node */ operand,
            /* hasComplementaryCheck */ false,
          ),
        };
      }
    }
    let comparisonType: ComparisonType;
    switch (op) {
      case BinOp.EqEq:
        comparisonType = ComparisonType.Equal;
        break;
      case BinOp.EqEqEq:
        comparisonType = ComparisonType.StrictEqual;
        break;
      case BinOp.NotEq:
        comparisonType = ComparisonType.NotEqual;
        break;
      case BinOp.NotEqEq:
        comparisonType = ComparisonType.NotStrictEqual;
        break;
      default:
        return { kind: OperandKind.Invalid };
    }
    const memberBasedExpression = isMemberBasedExpression(left);
    const rightIsMemberBasedExpression = isMemberBasedExpression(right);
    let comparedName: Expr;
    let comparisonValue: Expr;
    let yoda: Yoda;
    if (memberBasedExpression && !rightIsMemberBasedExpression) {
      comparedName = left;
      comparisonValue = right;
      yoda = Yoda.No;
    } else if (!memberBasedExpression && rightIsMemberBasedExpression) {
      comparedName = right;
      comparisonValue = left;
      yoda = Yoda.Yes;
    } else {
      if (memberBasedExpression && rightIsMemberBasedExpression && operand.file.language.isOxlint) {
        // tsgolint 7.0 skips it because the fix would change when the other side is evaluated.
        return { kind: OperandKind.Invalid };
      }
      if (memberBasedExpression && rightIsMemberBasedExpression) {
        comparedName = left;
        comparisonValue = right;
        yoda = Yoda.Unknown;
      } else {
        return { kind: OperandKind.Invalid };
      }
    }
    return { kind: OperandKind.Last, value: new LastChainOperand(comparedName, comparisonType, comparisonValue, yoda, /* node */ operand) };
  }

  /** `gatherLogicalOperands` for one operand of `operator`. */
  getOperand(operator: BinOp, operand: Expr, areMoreOperands: boolean): Operand {
    // tsgolint's `parseOperand`: `(a || b).c && (a || b).c.d`
    if (operand.file.language.isOxlint) {
      const kind = tsgolintBaseExpression(operand).kind();
      if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or)) return { kind: OperandKind.Invalid };
    }
    const kind = operand.kind();
    let comparedName: Expr;
    let comparisonType: NullishComparisonType;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Binary: {
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            // Mixed logical expressions are ignored.
            return { kind: OperandKind.Invalid };
          }
          const op = kind.op;
          const { left, right } = kind;
          if (op !== BinOp.Comma) return PreferOptionalChain.getBinaryOperand(operator, operand, op, left, right);
          break;
        }
        case ExprKindTag.Unary:
          switch (kind.op) {
            case UnOp.Not:
              comparedName = kind.operand;
              comparisonType = NullishComparisonType.NotBoolean;
              break matched;
            case UnOp.Plus:
            case UnOp.Minus:
            case UnOp.BitNot:
            case UnOp.Typeof:
            case UnOp.Void:
            case UnOp.Delete:
              return { kind: OperandKind.Invalid };
          }
          break;
      }
      comparedName = operand;
      comparisonType = NullishComparisonType.Boolean;
    }
    const disallowFalseyLiteral = comparisonType === NullishComparisonType.NotBoolean ? operator === BinOp.Or : operator === BinOp.And;
    if (areMoreOperands && !this.isValidFalseBooleanCheckType(comparedName, disallowFalseyLiteral)) return { kind: OperandKind.Invalid };
    return {
      kind: OperandKind.Valid,
      value: new ValidOperand(
        comparedOf(comparedName),
        comparisonType,
        /* isYoda */ false,
        /* node */ operand,
        /* hasComplementaryCheck */ false,
      ),
    };
  }

  /** tsgolint's `shouldSkipByType`: an option excludes the type of the first operand's base expression. */
  tsgolintShouldSkipByType(node: Expr): boolean {
    const types = unionConstituents(tsgolintBaseExpression(node).ty());
    if (this.requireNullish) {
      const flags = NULLISH_FLAGS;
      const iterator = pinned(types.iter());
      let found: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (isTypeFlagSet(next, flags)) {
          found = true;
          break;
        }
      }
      if (found) return false;
    }
    const checked =
      TYPE_FLAGS_ANY |
      TYPE_FLAGS_UNKNOWN |
      TYPE_FLAGS_STRING_LIKE |
      TYPE_FLAGS_NUMBER_LIKE |
      TYPE_FLAGS_BOOLEAN_LIKE |
      TYPE_FLAGS_BIG_INT_LIKE;
    const flags = (checked & ~this.allowedFlags) >>> 0;
    const iterator = pinned(types.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isTypeFlagSet(next, flags)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * tsgolint's `shouldStopAtStrictNullishCheck`. After `f() !== null` or `a[i] !== undefined`, where the type has
   * both `null` and `undefined` or neither, it stops looking at the logical expression.
   */
  tsgolintShouldStopAtStrictNullishCheck(previous: ValidOperand): boolean {
    const comparisonType = previous.comparisonType;
    if (
      !(comparisonType === NullishComparisonType.NotStrictEqualNull || comparisonType === NullishComparisonType.NotStrictEqualUndefined) ||
      tsgolintIsTypeofCheck(previous)
    )
      return false;
    const tested = comparedExpr(previous.comparedName);
    const tag = tested.tag();
    let isCall: boolean;
    if (tag === ExprTag.Call || tag === ExprTag.New) isCall = true;
    else if (tag === ExprTag.Index) isCall = false;
    else return false;
    const [hasNull, hasUndefined, isAny]: [boolean, boolean, boolean] = tsgolintNullableTypes(tested);
    const isIncomplete = hasNull && hasUndefined;
    const isMismatched = !hasNull && !hasUndefined;
    const allowsUnsafeFixes = this.allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing;
    return !isAny && (isMismatched || (isIncomplete && (isCall || !allowsUnsafeFixes)));
  }

  /**
   * More of tsgolint's `validateAndChainForReporting` and `validateOrChainForReporting`. Returns true if it skips
   * the whole chain.
   */
  tsgolintSkipsChain(cx: Pinned<Cx<PreferOptionalChain, Comparer>>, operator: BinOp, chain: Lasting<ValidOperand[]>): boolean {
    const allowsUnsafeFixes = this.allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing;
    if (!(chain.length > 0 && chain.length > 0)) return false;
    const first = chain[0];
    const last = chain[chain.length - 1];
    if (operator === BinOp.And) {
      const tested = comparedExpr(first.comparedName);
      // The first tested expression is `void`, has a type that an option excludes, or is `"a" | "b"`.
      if (first.comparisonType === NullishComparisonType.Boolean) {
        const iterator = pinned(unionConstituents(tested.ty()).iter());
        let found: boolean = false;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (isTypeFlagSet(next, TYPE_FLAGS_VOID)) {
            found = true;
            break;
          }
        }
        if (found || this.tsgolintShouldSkipByType(tested) || (!allowsUnsafeFixes && tsgolintWouldChangeReturnType(tested))) return true;
      }
      // `typeof a !== 'undefined' && a.f()`, where `a` is neither `null` nor `undefined`.
      const holds =
        chain.length === 2 &&
        !first.hasComplementaryCheck &&
        !last.hasComplementaryCheck &&
        comparedExpr(last.comparedName).kind().kind === ExprKindTag.Call;
      if (holds && chain.some(x => tsgolintIsTypeofCheck(x) && !includesType(comparedExpr(x.comparedName), NULLISH_FLAGS))) return true;
      return !allowsUnsafeFixes && tsgolintHasIncompleteNullishCheck(chain);
    }
    // `!a.f || a.f() == null`
    let found: boolean = false;
    for (let item = 0; item < chain.length; item++) {
      const negated = chain[item];
      if (negated.comparisonType === NullishComparisonType.NotBoolean) {
        const from = item + 1;
        let holds: boolean = false;
        for (let i = from; i < chain.length; i++) {
          const other = chain[i];
          if (other.comparisonType !== NullishComparisonType.NotBoolean) {
            const kind = comparedExpr(other.comparedName).kind();
            if (
              kind.kind === ExprKindTag.Call &&
              cx.state.compareNodes(negated.comparedName, comparedOf(kind.value.callee())) === NodeComparisonResult.Equal
            ) {
              holds = true;
              break;
            }
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
    }
    if (found || allowsUnsafeFixes) return found;
    // After `typeof a === 'undefined'` it accepts neither `!a.b` nor `a.b === null`.
    if (
      tsgolintIsTypeofCheck(first) &&
      anyFrom(1, chain.length, i => {
        const it = chain[i];
        const comparisonType = it.comparisonType;
        return (
          comparisonType === NullishComparisonType.Boolean ||
          comparisonType === NullishComparisonType.NotBoolean ||
          (comparisonType === NullishComparisonType.StrictEqualNull && tsgolintIsAccessExpression(comparedExpr(it.comparedName)))
        );
      })
    ) {
      return true;
    }
    // `validateOrChainNullishChecks` also rejects `a === null || a.b === null` where no type has `null`.
    const all: Lasting<NullishComparisonType[]> = [NullishComparisonType.StrictEqualNull];
    let holds = chain.some(x => {
      return all.includes(x.comparisonType);
    });
    if (holds) {
      const nullishComparisonTypes: Lasting<NullishComparisonType[]> = [
        NullishComparisonType.StrictEqualUndefined,
        NullishComparisonType.EqualNullOrUndefined,
        NullishComparisonType.NotBoolean,
      ];
      holds = !chain.some(x => {
        return nullishComparisonTypes.includes(x.comparisonType);
      });
    }
    return holds && !chain.some(x => x.hasComplementaryCheck) && !tsgolintStrictCheckRequiresSuggestion(chain);
  }

  /**
   * `checkNullishAndReport` on the result of `getReportDescriptor`. `chain` is the operands plus `lastChain`, if
   * there is one. `node` is the whole logical expression. `isTruncated` means tsgolint ended the chain before the
   * last operand that continues it, so there's no fix or suggestion.
   */
  reportChain(
    cx: Pinned<Cx<PreferOptionalChain, Comparer>>,
    node: Expr,
    operator: BinOp,
    chain: Lasting<ValidOperand[]>,
    hasLastChain: boolean,
    isTruncated: boolean,
  ): void {
    if (chain.length === 0) return;
    const lastOperand = chain[chain.length - 1];
    const maybeNullish = subarray(chain, 0, chain.length - 1);
    if (
      this.requireNullish &&
      (cx.base.file.language.isOxlint
        ? tsgolintShouldSkipForRequireNullish(operator, chain)
        : !maybeNullish.some(x => isMaybeNullish(x.node)))
    )
      return;
    // tsgolint skips `!a || !a.b` where `b` is a `boolean`.
    if (
      cx.base.file.language.isOxlint &&
      operator === BinOp.Or &&
      !this.allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing &&
      chain.some(x => {
        const comparisonType = x.comparisonType;
        return (
          (comparisonType === NullishComparisonType.Boolean || comparisonType === NullishComparisonType.NotBoolean) &&
          tsgolintWouldChangeReturnType(comparedExpr(x.comparedName))
        );
      })
    ) {
      return;
    }
    const isOxlint = cx.base.file.language.isOxlint;
    const nullishComparisonType = chain.length > 0 ? chain[0].comparisonType : NullishComparisonType.Other;
    // tsgolint skips `!a || a.b === null`.
    if (
      isOxlint &&
      !isTruncated &&
      operator === BinOp.Or &&
      nullishComparisonType === NullishComparisonType.NotBoolean &&
      lastOperand.comparisonType === NullishComparisonType.StrictEqualNull
    )
      return;
    // It also skips a chain that starts with an optional chain, except `a?.b != null && a.b.c` and more than two
    // operands of `||`.
    let holds: boolean = isOxlint && chain.length > 0 && tsgolintContainsOptionalChain(comparedExpr(chain[0].comparedName));
    if (holds) {
      if (operator === BinOp.And) {
        // Not `typeof a?.b !== 'undefined' && a?.b.c`.
        holds =
          (nullishComparisonType === NullishComparisonType.Boolean ||
            nullishComparisonType === NullishComparisonType.NotStrictEqualNull ||
            nullishComparisonType === NullishComparisonType.NotStrictEqualUndefined) &&
          !(chain.length > 0 && tsgolintIsTypeofCheck(chain[0]));
      } else {
        holds = chain.length === 2;
      }
    }
    if (holds) return;
    if (isOxlint && operator === BinOp.And && chain.length === 2) {
      const firstOperand = chain[0];
      const secondOperand = chain[1];
      if (tsgolintSkipsOptionalExtension(firstOperand, secondOperand)) return;
    }
    // It also skips a chain that tests `a!`.
    if (
      isOxlint &&
      !this.allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing &&
      chain.some(x => x.node.tag() === ExprTag.NonNull)
    )
      return;
    // It also skips anything in JSX, where `a && a.b` can be `false` or `null`.
    if (isOxlint && cx.base.file.hasExprs([ExprTag.Jsx])) {
      const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
      let found: boolean = false;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        if (it.kind === NodeKind.Expr && it.value.tag() === ExprTag.Jsx) {
          found = true;
          break;
        }
      }
      if (found) return;
    }
    if (isOxlint && this.tsgolintSkipsChain(cx, operator, chain)) return;
    // An optional chain adds `undefined` to the type, which is only safe if the difference can't be observed.
    const comparisonType = lastOperand.comparisonType;
    let useSuggestionFixer: boolean;
    matched: {
      if (this.allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing) {
        useSuggestionFixer = false;
        break matched;
      }
      switch (comparisonType) {
        case NullishComparisonType.StrictEqualUndefined:
          if (isOxlint && operator === BinOp.Or) {
            // tsgolint fixes a chain that ends in a comparison, except `a === undefined || a.b === undefined`.
            useSuggestionFixer = tsgolintStrictCheckRequiresSuggestion(chain);
            break matched;
          }
          break;
        case NullishComparisonType.Boolean:
          if (isOxlint && operator === BinOp.Or) {
            // After `a == null || a.b` it fixes if a type is `any`, or has both `null` and `undefined`.
            useSuggestionFixer = !chain.some(x => {
              const [hasNull, hasUndefined, isAny]: [boolean, boolean, boolean] = tsgolintNullableTypes(comparedExpr(x.comparedName));
              return isAny || (hasNull && hasUndefined);
            });
            break matched;
          }
          break;
      }
      if (isOxlint && hasLastChain) {
        useSuggestionFixer = operator === BinOp.Or && tsgolintStrictCheckRequiresSuggestion(chain);
        break matched;
      }
      switch (comparisonType) {
        case NullishComparisonType.Boolean:
          if (
            isOxlint &&
            operator === BinOp.And &&
            chain.length > 0 &&
            holdsFor(chain[0], it => tsgolintIsTypeofCheck(it) && !it.hasComplementaryCheck)
          ) {
            // After `typeof a !== 'undefined'` it fixes if a type has `undefined`.
            useSuggestionFixer = !chain.some(x => includesType(comparedExpr(x.comparedName), TYPE_FLAGS_UNDEFINED));
            break matched;
          }
          if (isOxlint && operator === BinOp.And) {
            if (
              (nullishComparisonType === NullishComparisonType.NotEqualNullOrUndefined ||
                nullishComparisonType === NullishComparisonType.NotStrictEqualNull ||
                nullishComparisonType === NullishComparisonType.NotStrictEqualUndefined) &&
              !(chain.length > 0 && includesType(comparedExpr(chain[0].comparedName), 0))
            ) {
              // It only suggests `a?.b` for `a != null && a.b`.
              useSuggestionFixer = true;
              break matched;
            }
          }
          break;
      }
      if (hasLastChain) {
        useSuggestionFixer = true;
        break matched;
      }
      switch (comparisonType) {
        case NullishComparisonType.EqualNullOrUndefined:
        case NullishComparisonType.NotEqualNullOrUndefined:
        case NullishComparisonType.StrictEqualUndefined:
        case NullishComparisonType.NotStrictEqualUndefined:
          useSuggestionFixer = false;
          break matched;
        case NullishComparisonType.NotBoolean:
          if (operator === BinOp.Or) {
            useSuggestionFixer = false;
            break matched;
          }
          break;
      }
      useSuggestionFixer = !chain.some(x => includesType(x.node, TYPE_FLAGS_UNDEFINED));
    }
    // tsgolint's fix keeps the `typeof` check of an undeclared name, because `a?.b` would throw without it.
    let fixed: Lasting<ValidOperand[]>;
    done: {
      if (chain.length >= 1) {
        const typeofCheck = chain[0];
        const rest = subarray(chain, 1);
        let holds: boolean =
          isOxlint && operator === BinOp.And && tsgolintIsTypeofCheck(typeofCheck) && rest.some(x => !tsgolintIsTypeofCheck(x));
        if (holds) {
          const tsSymbol = comparedExpr(typeofCheck.comparedName).tsSymbol();
          if (tsSymbol !== null) {
            const file = tsSymbol.file;
            const declarations = query(file, q => q.declarations(tsSymbol.id));
            const tsSymbolFile = tsSymbol.file;
            const declarations2 = query(tsSymbolFile, q => q.declarations(tsSymbol.id));
            holds = declarations2.length === 0;
          } else {
            holds = true;
          }
        }
        if (holds) {
          fixed = rest;
          break done;
        }
      }
      fixed = chain;
    }
    // tsgolint's `a?.b === null || !a.b.c` is `false` where `!a || a.b === null || !a.b.c` is `true`.
    const fixOrSuggest = isTruncated ? FixOrSuggest.None : useSuggestionFixer ? FixOrSuggest.Suggest : FixOrSuggest.Fix;
    const reportRange = getReportRange(cx.base.file, fixed, node.span());
    // oxlint reports the whole logical expression.
    const gone = pinned(
      getFixOrSuggest(
        pinned(cx.report(isOxlint ? node.span() : reportRange, PREFER_OPTIONAL_CHAIN)),
        fixOrSuggest,
        OPTIONAL_CHAIN_SUGGEST,
        (fixer): Pinned<Fix> | null => {
          const newCode = getNewCode(fixer, chain);
          if (newCode === null) return null;
          return fixChain(fixer, node.span(), reportRange, newCode);
        },
      ),
    );
    gone.drop();
  }

  /** `newChainSeed` is what the next chain starts with. Returns true if there was a chain of more than one operand. */
  maybeReportThenReset(
    cx: Pinned<Cx<PreferOptionalChain, Comparer>>,
    node: Expr,
    operator: BinOp,
    subChain: Pinned<SubChain>,
    newChainSeed: Lasting<ValidOperand[]>,
  ): boolean {
    const lastChain = subChain.lastChain;
    subChain.lastChain = null;
    const isChain = subChain.len + bitOf(lastChain !== null) > 1;
    if (isChain) {
      if (lastChain !== null) subChain.operands.push(lastChain);
      this.reportChain(cx, node, operator, subChain.operands.all(), lastChain !== null, false);
    }
    subChain.operands.length = 0;
    subChain.operands.add(newChainSeed);
    subChain.len = bitOf(newChainSeed.length !== 0);
    return isChain;
  }

  /** Returns true if tsgolint stops looking at the whole logical expression. */
  analyzeChain(
    cx: Pinned<Cx<PreferOptionalChain, Comparer>>,
    node: Expr,
    operator: BinOp,
    chain: Lasting<ValidOperand[]>,
    lastChainOperand: LastChainOperand | null,
  ): boolean {
    if (chain.length + bitOf(lastChainOperand !== null) <= 1) return false;
    const isOxlint = cx.base.file.language.isOxlint;
    const stopsAtCalls = isOxlint && !this.allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing;
    // tsgolint's `buildOrChains` builds one chain. Its `buildAndChains` stops at `shouldStopAtStrictNullishCheck`.
    const buildsOneChain = isOxlint && operator === BinOp.Or;
    const stopsAtStrictChecks = isOxlint && operator === BinOp.And;
    let subChain: Pinned<SubChain> = SubChain.default();
    let i: usize = 0;
    for (;;) {
      const at = i;
      if (at >= chain.length) break;
      const operand = chain[at];
      const lastOperand = subChain.operands.length > 0 ? subChain.operands.room[subChain.operands.length - 1] : null;
      let previous: ValidOperand | null;
      if (i >= 1) {
        const at = i - 1;
        previous = at < chain.length ? chain[at] : null;
      } else {
        previous = null;
      }
      const holds =
        stopsAtStrictChecks &&
        !(
          operand.comparisonType === NullishComparisonType.NotBoolean ||
          operand.comparisonType === NullishComparisonType.StrictEqualUndefined
        );
      if (holds && previous !== null && this.tsgolintShouldStopAtStrictNullishCheck(previous)) {
        this.maybeReportThenReset(cx, node, operator, subChain, []);
        return true;
      }
      const count = analyzeOperand(cx.state, operator, i, chain);
      // tsgolint's `validateOrChainForReporting`: whether `a == null || a.b === null` is a chain depends on `a`'s
      // type.
      let count2: usize | null;
      done: {
        if (subChain.operands.length > 0) {
          const first = subChain.operands.room[0];
          const holds =
            buildsOneChain &&
            stopsAtCalls &&
            operand.comparisonType === NullishComparisonType.StrictEqualNull &&
            i + 1 === chain.length &&
            lastChainOperand === null &&
            (first.comparisonType === NullishComparisonType.EqualNullOrUndefined ||
              first.comparisonType === NullishComparisonType.StrictEqualNull ||
              first.comparisonType === NullishComparisonType.StrictEqualUndefined);
          if (holds && !tsgolintIsTypeofCheck(first)) {
            const tested = comparedExpr(first.comparedName);
            const [hasNull, hasUndefined, isAny]: [boolean, boolean, boolean] = tsgolintNullableTypes(tested);
            const isUnsafe = isAny || (hasNull && hasUndefined);
            count2 = tsgolintIsAccessExpression(tested) || !isUnsafe ? 1 : null;
            break done;
          }
        }
        count2 = count;
      }
      if (count2 === null) {
        const continuesChain =
          lastOperand !== null &&
          cx.state.compareNodes(lastOperand.comparedName, operand.comparedName) === NodeComparisonResult.Subset &&
          !(stopsAtCalls && tsgolintStopsChainAfter(operator, lastOperand, operand.comparisonType));
        const first = subChain.operands.length > 0 ? subChain.operands.room[0].comparisonType : NullishComparisonType.Other;
        // tsgolint's `validateOrChainNullishChecks` ends the chain at `a.b === null` where `a.b` can also be
        // `undefined` and more of the chain follows: `!a || a.b === null || !a.b.c`.
        if (
          continuesChain &&
          buildsOneChain &&
          stopsAtCalls &&
          first === NullishComparisonType.NotBoolean &&
          operand.comparisonType === NullishComparisonType.StrictEqualNull &&
          subChain.operands.length > 0 &&
          !tsgolintIsAccessExpression(comparedExpr(subChain.operands.room[0].comparedName))
        ) {
          const nullableTypes = tsgolintNullableTypes(comparedExpr(operand.comparedName));
          if (nullableTypes[0] && nullableTypes[1]) {
            const at = i + 1;
            if (at < chain.length && cx.state.compareNodes(operand.comparedName, chain[at].comparedName) === NodeComparisonResult.Subset) {
              subChain.push(operand);
              this.reportChain(cx, node, operator, subChain.operands.all(), false, true);
              return true;
            }
          }
        }
        if (continuesChain && cx.base.file.language.isOxlint && tsgolintSkipsChainBefore(operator, first, operand)) {
          if (buildsOneChain) return true;
          subChain = SubChain.default();
        } else {
          let holds = continuesChain;
          if (holds) {
            const comparisonType = operand.comparisonType;
            if (
              (operator === BinOp.And && comparisonType === NullishComparisonType.StrictEqualUndefined) ||
              (operator === BinOp.Or && comparisonType === NullishComparisonType.NotStrictEqualUndefined)
            ) {
              // `a && a.b && typeof a.b.c === "undefined"`: tsgolint ends the chain before it.
              holds = !cx.base.file.language.isOxlint;
            } else if (operator === BinOp.Or && comparisonType === NullishComparisonType.Boolean) {
              // tsgolint accepts `a == null || a.b`. After more tests it leaves `a.b.c` unchanged.
              holds =
                isOxlint &&
                first !== NullishComparisonType.NotBoolean &&
                subChain.operands.length === 1 &&
                !(lastOperand !== null && lastOperand.hasComplementaryCheck);
            } else {
              // `foo == null || foo.bar === undefined` isn't an operand of a chain, but it can end one.
              if (
                comparisonType === NullishComparisonType.StrictEqualUndefined ||
                comparisonType === NullishComparisonType.NotStrictEqualUndefined
              ) {
                holds = true;
              } else {
                holds = false;
              }
            }
          }
          if (holds) subChain.lastChain = operand;
        }
        const wasChain = this.maybeReportThenReset(cx, node, operator, subChain, []);
        if (wasChain && buildsOneChain) return true;
        i++;
        continue;
      }
      const to = i + count2;
      const validatedOperands: Lasting<ValidOperand[]> = i <= to && to <= chain.length ? subarray(chain, i, to) : [];
      i += count2;
      if (validatedOperands.length === 0) continue;
      const lastValidated = validatedOperands[validatedOperands.length - 1];
      const operand2: ValidOperand = new ValidOperand(
        operand.comparedName,
        operand.comparisonType,
        operand.isYoda,
        operand.node,
        /* hasComplementaryCheck */ count2 === 2,
      );
      let result: NodeComparisonResult;
      if (lastOperand === null) {
        // The first operand of a chain.
        result = NodeComparisonResult.Subset;
      } else if (lastOperand !== null && stopsAtCalls && tsgolintStopsChainAfter(operator, lastOperand, operand2.comparisonType)) {
        result = NodeComparisonResult.Invalid;
      } else {
        if (lastOperand === null) unreachable();
        result = cx.state.compareNodes(lastOperand.comparedName, lastValidated.comparedName);
      }
      // `foo && foo`
      switch (result) {
        case NodeComparisonResult.Subset:
          subChain.push(operand2);
          break;
        case NodeComparisonResult.Invalid: {
          const wasChain = this.maybeReportThenReset(cx, node, operator, subChain, validatedOperands);
          if (wasChain && buildsOneChain) return true;
          break;
        }
        default:
          break;
      }
      // The second half of `a[0] !== undefined && a[0] !== null` also follows a strict check.
      if (stopsAtStrictChecks && count2 === 2 && this.tsgolintShouldStopAtStrictNullishCheck(operand2)) {
        this.maybeReportThenReset(cx, node, operator, subChain, []);
        return true;
      }
    }
    if (
      stopsAtStrictChecks &&
      lastChainOperand !== null &&
      chain.length > 0 &&
      this.tsgolintShouldStopAtStrictNullishCheck(chain[chain.length - 1])
    ) {
      this.maybeReportThenReset(cx, node, operator, subChain, []);
      return true;
    }
    // tsgolint 7.0 also accepts a comparison of the chain's last tested expression: `a && a.b && a.b === 1`. After
    // `||` it only does if that's compared with `null` or `undefined`.
    let acceptsEqual: boolean = isOxlint && subChain.operands.length >= 2;
    if (acceptsEqual) {
      if (subChain.operands.length > 0) {
        const it = subChain.operands.room[subChain.operands.length - 1];
        const it2 =
          operator === BinOp.And ||
          holdsFor(
            it.comparisonType,
            comparisonType =>
              comparisonType === NullishComparisonType.StrictEqualNull ||
              comparisonType === NullishComparisonType.StrictEqualUndefined ||
              comparisonType === NullishComparisonType.EqualNullOrUndefined,
          );
        acceptsEqual = it2;
      } else {
        acceptsEqual = false;
      }
    }
    if (subChain.operands.length > 0) {
      const lastOperand = subChain.operands.room[subChain.operands.length - 1];
      if (lastChainOperand !== null && !(stopsAtCalls && tsgolintStopsChainAfter(operator, lastOperand, NullishComparisonType.Other))) {
        const operandSubset = resolveOperandSubset(cx.state, lastOperand, lastChainOperand, acceptsEqual);
        if (operandSubset !== null) {
          const [comparedName, comparisonValue, isYoda] = operandSubset;
          if (isValidLastChainOperand(operator, comparisonValue, lastChainOperand.comparisonType)) {
            subChain.lastChain = new ValidOperand(
              comparedOf(comparedName),
              NullishComparisonType.Other,
              isYoda,
              lastChainOperand.node,
              /* hasComplementaryCheck */ false,
            );
          } else if (isOxlint) {
            // `a && a.b && a.b.c !== 1`: tsgolint skips the whole chain.
            return buildsOneChain;
          }
        }
      }
    }
    return this.maybeReportThenReset(cx, node, operator, subChain, []) && buildsOneChain;
  }

  /** `foo && foo.bar`, `!foo || !foo.bar` */
  checkLogicalChain(node: Expr, operator: BinOp, left: Expr, right: Expr, cx: Pinned<Cx<PreferOptionalChain, Comparer>>): void {
    // The parent handles it as one of its own operands.
    const parent = node.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === operator && node.withJsdocCast().eq2(node)) return;
    }
    const operands = pinned(flattenLogicalOperands(operator, left, right));
    const all = operands.all();
    if (!anyFrom(1, all.length, i => testsMemberOrCall(all[i]))) return;
    const currentChain = pinned(new Vec<ValidOperand>(256));
    const exprs = operands.all();
    for (let i = 0; i < exprs.length; i++) {
      const operand = exprs[i];
      const operand2 = this.getOperand(operator, operand, i + 1 < operands.length);
      let lastChainOperand: LastChainOperand | null;
      switch (operand2.kind) {
        case OperandKind.Valid: {
          const operand = operand2.value;
          currentChain.push(operand);
          continue;
        }
        case OperandKind.Last:
          lastChainOperand = operand2.value;
          break;
        case OperandKind.Invalid:
          lastChainOperand = null;
          break;
      }
      if (this.analyzeChain(cx, node, operator, currentChain.all(), lastChainOperand)) return;
      currentChain.length = 0;
    }
    this.analyzeChain(cx, node, operator, currentChain.all(), null);
  }

  /** `(foo ?? {}).bar`, `(foo || {}).bar` */
  checkEmptyObjectFallback(node: Expr, left: Expr, right: Expr, cx: Pinned<Cx<PreferOptionalChain, Comparer>>): void {
    const kind = right.kind();
    if (!(kind.kind === ExprKindTag.Object && kind.value.isEmpty(Prop))) return;
    const nodeParent = node.parent();
    if (nodeParent.kind !== NodeKind.Expr) return;
    const parent = nodeParent.value;
    const parentKind = parent.kind();
    let property: Span;
    let isComputed: boolean;
    let chain: Chain;
    if (parentKind.kind === ExprKindTag.Dot) {
      const { name, chain: chain2 } = parentKind;
      property = name.span();
      isComputed = false;
      chain = chain2;
    } else if (parentKind.kind === ExprKindTag.Index) {
      const { index, chain: chain2 } = parentKind;
      property = index.span();
      isComputed = true;
      chain = chain2;
    } else {
      return;
    }
    const property22 = property;
    const isComputed2 = isComputed;
    if (chain === Chain.Start || (this.requireNullish && !isMaybeNullish(left))) return;
    const gone = pinned(
      cx.report(parent, PREFER_OPTIONAL_CHAIN).suggest(OPTIONAL_CHAIN_SUGGEST, (fixer: File): Pinned<Fix> => {
        const leftPrecedence = getOperatorPrecedence(tsSyntaxKind(left), tsOperatorKind(node), false);
        let open: Bytes;
        let close: Bytes;
        if (operatorPrecedenceCmp(leftPrecedence, OperatorPrecedence.LeftHandSide) < 0) {
          open = letters("(");
          close = letters(")");
        } else {
          open = NOTHING;
          close = NOTHING;
        }
        let openBracket: Bytes;
        let closeBracket: Bytes;
        if (isComputed2) {
          openBracket = letters("[");
          closeBracket = letters("]");
        } else {
          openBracket = NOTHING;
          closeBracket = NOTHING;
        }
        const property = slice(fixer, property22);
        return fixerReplace<Expr, Pinned<Buf>>(
          fixer,
          parent,
          concat(open, left.text(), close, letters("?."), openBracket, property, closeBracket),
        );
      }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): PreferOptionalChain {
    const options2 = optionsObject(options, 0);
    let allowedFlags: TypeFlags = NULLISH_FLAGS | TYPE_FLAGS_OBJECT;
    const all: Lasting<[string, u32][]> = [
      ["checkAny", TYPE_FLAGS_ANY],
      ["checkUnknown", TYPE_FLAGS_UNKNOWN],
      ["checkString", TYPE_FLAGS_STRING_LIKE],
      ["checkNumber", TYPE_FLAGS_NUMBER_LIKE],
      ["checkBoolean", TYPE_FLAGS_BOOLEAN_LIKE],
      ["checkBigInt", TYPE_FLAGS_BIG_INT_LIKE],
    ];
    for (const [option, flags] of all) if (objectBoolOr(options2, option, true)) allowedFlags = (allowedFlags | flags) >>> 0;
    return new PreferOptionalChain(
      objectBoolOr(options2, "allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing", false),
      allowedFlags,
      objectBoolOr(options2, "requireNullish", false),
    );
  }

  start(given: File): Comparer | null {
    return new Comparer(init());
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferOptionalChain, Comparer>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { op, left, right } = kind;
    if (op === BinOp.And || op === BinOp.Or) this.checkLogicalChain(node, op, left, right, cx);
    if (op === BinOp.Or || op === BinOp.Nullish) this.checkEmptyObjectFallback(node, left, right, cx);
  }
}

const OPTIONAL_CHAIN_SUGGEST: Message = Message.new("optionalChainSuggest", "Change to an optional chain.");

const PREFER_OPTIONAL_CHAIN: Message = Message.new(
  "preferOptionalChain",
  "Prefer using an optional chain expression instead, as it's more concise and easier to read.",
);

const NULLISH_FLAGS: TypeFlags = TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED;

const MAYBE_UNDEFINED_FLAGS: TypeFlags =
  TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN | TYPE_FLAGS_INSTANTIABLE_NON_PRIMITIVE | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID;

const enum NodeComparisonResult {
  /** The two nodes are comparably the same. */
  Equal,
  /** The left node is a subset of the right node. */
  Subset,
  /** The left node is not the same or is a superset of the right node. */
  Invalid,
}

/** An ESTree expression. ESTree has two nodes for the root of an optional chain. */
const enum ComparedKind {
  /** The `ChainExpression` around the expression. */
  Chain,
  /** The expression itself. For the root of a chain, that's the node inside the `ChainExpression`. */
  Expr,
}
type Compared = { readonly kind: ComparedKind.Chain; readonly value: Expr } | { readonly kind: ComparedKind.Expr; readonly value: Expr };

/** ESTree's `node.type`, as far as a comparison distinguishes them. */
const enum EsType {
  /**
   * A type that creates a new value or changes one each time it's evaluated. Comparing it with anything is
   * `Invalid`.
   */
  Incomparable,
  As,
  Await,
  Binary,
  Call,
  Chain,
  Conditional,
  Identifier,
  Import,
  Instantiation,
  Literal,
  Logical,
  Member,
  MetaProperty,
  NonNull,
  PrivateIdentifier,
  Satisfies,
  Sequence,
  Spread,
  Super,
  TaggedTemplate,
  Template,
  This,
  TypeAssertion,
  Unary,
}

/** `e` as its parent's child. */
function comparedOf(e: Expr): Compared {
  return comparedInCast(e.withJsdocCast());
}

/** `e` as the child of an `As`, an `AsConst` or a `Satisfies`, which can be a JSDoc cast. */
function comparedInCast(e: Expr): Compared {
  "use inline";
  if (e.isChainRoot()) return { kind: ComparedKind.Chain, value: e };
  return { kind: ComparedKind.Expr, value: e };
}

function comparedExpr(self: Compared): Expr {
  return self.value;
}

function comparedEsType(self: Compared): EsType {
  if (self.kind === ComparedKind.Chain) return EsType.Chain;
  const e = self.value;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Missing:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.New:
    case ExprKindTag.Assign:
    case ExprKindTag.Yield:
    case ExprKindTag.Jsx:
      return EsType.Incomparable;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
        return EsType.Incomparable;
      return EsType.Unary;
    case ExprKindTag.Ident:
      return EsType.Identifier;
    case ExprKindTag.PrivateIdentifier:
      return EsType.PrivateIdentifier;
    case ExprKindTag.This:
      return EsType.This;
    case ExprKindTag.Super:
      return EsType.Super;
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
      return EsType.Literal;
    case ExprKindTag.Template:
      return EsType.Template;
    case ExprKindTag.TaggedTemplate:
      return EsType.TaggedTemplate;
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return EsType.Member;
    case ExprKindTag.Call:
      return EsType.Call;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) return EsType.Logical;
      if (kind.op === BinOp.Comma) return EsType.Sequence;
      return EsType.Binary;
    case ExprKindTag.Cond:
      return EsType.Conditional;
    case ExprKindTag.Spread:
      return EsType.Spread;
    case ExprKindTag.Await:
      return EsType.Await;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      if (e.isAngleBracketAssertion()) return EsType.TypeAssertion;
      return EsType.As;
    case ExprKindTag.Satisfies:
      return EsType.Satisfies;
    case ExprKindTag.NonNull:
      return EsType.NonNull;
    case ExprKindTag.Instantiation:
      return EsType.Instantiation;
    case ExprKindTag.ImportCall:
      return EsType.Import;
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return EsType.MetaProperty;
  }
}

/** The `expression` of a `TSNonNullExpression`. */
function comparedNonNullOperand(self: Compared): Compared | null {
  "use inline";
  if (self.kind === ComparedKind.Expr) {
    const kind = self.value.kind();
    if (kind.kind === ExprKindTag.NonNull) {
      const operand = kind.value;
      return comparedOf(operand);
    }
    return null;
  }
  return null;
}

/**
 * `isValidChainExpressionToLookThrough` for the `ChainExpression` around `e`. False for `(a?.b).c` and `(a?.b)()`,
 * where the parentheses change the meaning.
 */
function isValidChainExpressionToLookThrough(e: Expr): boolean {
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Expr) return true;
  const parent = parent2.value;
  const kind = parent.kind();
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return !kind.obj.eq2(e);
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return !call.callee().eq2(e);
  }
  return true;
}

const enum PropertyKind {
  Name,
  Computed,
}
type Property =
  { readonly kind: PropertyKind.Name; readonly value: Ident } | { readonly kind: PropertyKind.Computed; readonly value: Expr };

/** The `object` and `property` of a `MemberExpression`. */
function asMemberExpression(e: Expr): [Expr, Property] | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot) return [kind.obj, { kind: PropertyKind.Name, value: kind.name }];
  if (kind.kind === ExprKindTag.Index) return [kind.obj, { kind: PropertyKind.Computed, value: kind.index }];
  return null;
}

function isPrivateIdentifier(property: Property): boolean {
  "use inline";
  if (property.kind === PropertyKind.Name) {
    const name = property.value;
    if (startsWithText(name.bytes(), "#")) return true;
  }
  return false;
}

/** `compareArrays` */
function allEqual<T_, U extends { next(more: TClass): T_ | null; copy(): U }, TClass extends { fromRaw(file: File, id: u32): T_ }>(
  a: U,
  b: U,
  isEqual: (a: T_, b: T_) => boolean,
  classOfT: TClass,
): boolean {
  const a2 = pinned(a.copy());
  const b2 = pinned(b.copy());
  for (;;) {
    const a = a2.next(classOfT);
    const b = b2.next(classOfT);
    if (a === null && b === null) return true;
    if (!(a !== null && b !== null && isEqual(a, b))) return false;
  }
}

/** `compareArrays` */
function allEqual2<U>(a: Lasting<U[]>, b: Lasting<U[]>, isEqual: (a: U, b: U) => boolean): boolean {
  for (;;) {
    const left = a;
    if (left.length > 0) a = subarray(left, 1);
    const leftA = left.length > 0 ? left[0] : null;
    const left2 = b;
    if (left2.length > 0) b = subarray(left2, 1);
    if (leftA === null && left2.length === 0) return true;
    if (leftA !== null && left2.length > 0) {
      const b = left2[0];
      if (isEqual(leftA, b)) continue;
    }
    return false;
  }
}

function compareEntityNames(a: EntityName, b: EntityName): boolean {
  let len: boolean = a.len() === b.len();
  if (len) {
    const file = a.file;
    const [from, to]: [usize, usize] = a.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    const file2 = b.file;
    const [from2, to2]: [usize, usize] = b.names.range();
    const names2: Lasting<SemaHirName[]> = from2 <= to2 && to2 <= file2.hir.names.length ? subarray(file2.hir.names, from2, to2) : [];
    const count = Math.min(names.length, names2.length);
    len = allFrom(0, count, i => {
      const name = names[i];
      const name2 = names2[i];
      const a = ident(file, name.text, name.pos());
      const b = ident(file2, name2.text, name2.pos());
      return a.name.eq2(b.name);
    });
  }
  return len;
}

/** Compares the `exprName` of two `TSTypeQuery` nodes. */
function compareTypeQueryNames(a: Expr, b: Expr): boolean {
  for (;;) {
    const kind = a.kind();
    const kind2 = b.kind();
    if (kind.kind === ExprKindTag.Ident && kind2.kind === ExprKindTag.Ident) return kind.value.eq2(kind2.value);
    if (kind.kind === ExprKindTag.This && kind2.kind === ExprKindTag.This) return true;
    if (kind.kind === ExprKindTag.Dot && kind2.kind === ExprKindTag.Dot && kind.name.name.eq2(kind2.name.name)) {
      const leftA = kind.obj;
      const leftB = kind2.obj;
      a = leftA;
      b = leftB;
    } else {
      return false;
    }
  }
}

/** Returns whether a number in a type has a `-`, which makes it a `UnaryExpression`, and its `raw`. */
function signedLiteral(ty: TypeNode): [boolean, Bytes] {
  "use inline";
  const text = ty.text();
  const raw = stripPrefix(text, "-");
  if (raw !== null) return [true, trimAsciiStart(raw)];
  return [false, text];
}

/** The `typeAnnotation` of a `TSTypeOperator`. It's `null` for `unique symbol`, whose `symbol` isn't a node here. */
function asTypeOperator(ty: TypeNode): TypeNode | null | undefined {
  "use inline";
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Keyof || kind.kind === TypeKindTag.Readonly) return kind.value;
  if (kind.kind === TypeKindTag.UniqueSymbol) return null;
  return undefined;
}

/** Counts `node`'s member accesses and calls, down to the expression the first one is applied to. */
function chainLength(node: Compared): u32 {
  let e = comparedExpr(node);
  let length: u32 = 0;
  for (;;) {
    const kind = e.kind();
    let expr2: Expr;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        expr2 = kind.obj.withJsdocCast();
        break;
      case ExprKindTag.Index:
        expr2 = kind.obj.withJsdocCast();
        break;
      case ExprKindTag.Call:
        expr2 = kind.value.callee().withJsdocCast();
        break;
      case ExprKindTag.NonNull:
        e = kind.value;
        continue;
      default:
        return length;
    }
    e = expr2;
    length = (length + 1) >>> 0;
  }
}

/** `compareNodes` */
export class Comparer implements Value {
  constructor(readonly stack: StackCheck) {}

  /**
   * Returns whether `a` is equal to or a subset of `b`.
   *
   * Upstream compares `a` with every prefix of the chain `b`, and recursively compares their prefixes. Equal chains
   * have the same [length](chain_length), and a subset is never longer than its superset. So the lengths tell which
   * comparisons can succeed: one per link of `b`, which this does in a loop.
   */
  compareNodes(a: Compared, b: Compared): NodeComparisonResult {
    if (!isSafeToRecurse(this.stack)) return NodeComparisonResult.Invalid;
    const lengthA = chainLength(a);
    const lengthB = chainLength(b);
    let lengthA2: u32 = lengthA;
    let lengthB2: u32 = lengthB;
    // True once links have been removed from `b`. Then `a` is a subset of the whole `b` if it matches the rest at
    // all.
    let isShortened: boolean = false;
    // If `mustBeEqual`, the rest of `a` and `b` has to be equal. If it is, the result is `ifEqual`, which is how
    // the links already removed from both compare.
    let mustBeEqual: boolean = false;
    let ifEqual = NodeComparisonResult.Equal;
    for (;;) {
      if (lengthA2 > lengthB2 || (mustBeEqual && lengthA2 !== lengthB2)) return NodeComparisonResult.Invalid;
      const typeA = comparedEsType(a);
      const typeB = comparedEsType(b);
      if (typeA === EsType.Incomparable || typeB === EsType.Incomparable) return NodeComparisonResult.Invalid;
      if (typeA !== typeB) {
        if (a.kind === ComparedKind.Chain) {
          const e = a.value;
          if (isValidChainExpressionToLookThrough(e)) {
            a = { kind: ComparedKind.Expr, value: e } as Compared;
            continue;
          }
        }
        if (b.kind === ComparedKind.Chain) {
          const e = b.value;
          if (isValidChainExpressionToLookThrough(e)) {
            b = { kind: ComparedKind.Expr, value: e } as Compared;
            continue;
          }
        }
        const expression = comparedNonNullOperand(a);
        if (expression !== null) {
          a = expression;
          continue;
        }
        const expression2 = comparedNonNullOperand(b);
        if (expression2 !== null) {
          b = expression2;
          continue;
        }
        // tsgolint's `isNodePrefixOf`: `(a as T) && (a as T).b`
        const esType2 = typeA;
        const isAssertionForTsgolint =
          (esType2 === EsType.As || esType2 === EsType.TypeAssertion) && comparedExpr(a).file.language.isOxlint;
        const holds =
          mustBeEqual ||
          !(
            isAssertionForTsgolint ||
            holdsFor(
              typeA,
              esType2 =>
                esType2 === EsType.Call || esType2 === EsType.Identifier || esType2 === EsType.Member || esType2 === EsType.MetaProperty,
            )
          );
        if (holds) return NodeComparisonResult.Invalid;
        if (b.kind !== ComparedKind.Expr) return NodeComparisonResult.Invalid;
        const longer = b.value;
        const memberExpression = asMemberExpression(longer);
        const kind = longer.kind();
        if (memberExpression !== null) {
          const property = memberExpression[1];
          if (isPrivateIdentifier(property)) return NodeComparisonResult.Invalid;
        }
        let shorter: Expr;
        if (memberExpression !== null) {
          const object = memberExpression[0];
          shorter = object;
        } else if (memberExpression === null && kind.kind === ExprKindTag.Call) {
          shorter = kind.value.callee();
        } else {
          return NodeComparisonResult.Invalid;
        }
        const next = comparedOf(shorter);
        const next2 = Math.max(lengthB2 - 1, 0);
        b = next;
        lengthB2 = next2;
        isShortened = true;
        continue;
      }
      if (a.kind === ComparedKind.Chain && b.kind === ComparedKind.Chain) {
        b = { kind: ComparedKind.Expr, value: b.value } as Compared;
        continue;
      }
      if (!(a.kind === ComparedKind.Expr && b.kind === ComparedKind.Expr)) return NodeComparisonResult.Invalid;
      const comparedNodeA = a.value;
      const nodeB = b.value;
      const kind = comparedNodeA.kind();
      const nodeBKind = nodeB.kind();
      if (kind.kind === ExprKindTag.Call && nodeBKind.kind === ExprKindTag.Call) {
        const callA = kind.value;
        const callB = nodeBKind.value;
        // `foo() && foo()(bar)`
        // `foo.bar && foo.bar.baz`
        if (lengthA2 < lengthB2) {
          const next = comparedOf(callB.callee());
          const next2 = (lengthB2 - 1) >>> 0;
          b = next;
          lengthB2 = next2;
          isShortened = true;
          continue;
        }
        if (!this.compareArrays(callA.args(), callB.args()) || !this.compareTypeLists(callA.typeArgs(), callB.typeArgs()))
          return NodeComparisonResult.Invalid;
        const next = comparedOf(callA.callee());
        const next2 = comparedOf(callB.callee());
        a = next;
        b = next2;
      } else if (
        (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) &&
        (nodeBKind.kind === ExprKindTag.Dot || nodeBKind.kind === ExprKindTag.Index)
      ) {
        const memberExpression = asMemberExpression(comparedNodeA);
        const expression = asMemberExpression(nodeB);
        if (!(memberExpression !== null && expression !== null)) return NodeComparisonResult.Invalid;
        const [objectA, propertyA] = memberExpression;
        const [objectB, propertyB] = expression;
        if (isPrivateIdentifier(propertyB)) return NodeComparisonResult.Invalid;
        if (lengthA2 < lengthB2) {
          const next = comparedOf(objectB);
          const next2 = (lengthB2 - 1) >>> 0;
          b = next;
          lengthB2 = next2;
          isShortened = true;
          continue;
        }
        done3: {
          if (propertyA.kind === PropertyKind.Name && propertyB.kind === PropertyKind.Name) {
            const nameA = propertyA.value;
            const nameB = propertyB.value;
            if (nameA.name.eq2(nameB.name)) break done3;
          }
          if (propertyA.kind === PropertyKind.Computed && propertyB.kind === PropertyKind.Computed) {
            const indexA = propertyA.value;
            const indexB = propertyB.value;
            const result = this.compareNodes(comparedOf(indexA), comparedOf(indexB));
            if (result === NodeComparisonResult.Invalid || (mustBeEqual && (result as NodeComparisonResult) !== NodeComparisonResult.Equal))
              return NodeComparisonResult.Invalid;
            if (!mustBeEqual) ifEqual = result as NodeComparisonResult;
          } else {
            return NodeComparisonResult.Invalid;
          }
        }
        const next = comparedOf(objectA);
        const next2 = comparedOf(objectB);
        a = next;
        b = next2;
      } else {
        if (kind.kind === ExprKindTag.NonNull && nodeBKind.kind === ExprKindTag.NonNull) {
          const operandA = kind.value;
          const operandB = nodeBKind.value;
          const next = comparedOf(operandA);
          const next2 = comparedOf(operandB);
          a = next;
          b = next2;
          mustBeEqual = true;
          continue;
        }
        const compareSameType = this.compareSameType(comparedNodeA, nodeB);
        if (compareSameType === NodeComparisonResult.Invalid) return NodeComparisonResult.Invalid;
        if (isShortened) return NodeComparisonResult.Subset;
        return ifEqual;
      }
      const next = Math.max(lengthB2 - 1, 0);
      lengthA2 = Math.max(lengthA2 - 1, 0);
      lengthB2 = next;
      mustBeEqual = true;
    }
  }

  isEqual(a: Expr, b: Expr): boolean {
    "use inline";
    return this.compareNodes(comparedOf(a), comparedOf(b)) === NodeComparisonResult.Equal;
  }

  isEqualInCast(a: Expr, b: Expr): boolean {
    return this.compareNodes(comparedInCast(a), comparedInCast(b)) === NodeComparisonResult.Equal;
  }

  compareArrays(a: List<Expr>, b: List<Expr>): boolean {
    return allEqual(pinned(a.iter()), pinned(b.iter()), (a: Expr, b: Expr): boolean => this.isEqual(a, b), Expr);
  }

  /**
   * Compares two nodes of the same type. The type is neither `ChainExpression` nor incomparable, and the nodes
   * aren't links of a chain.
   */
  compareSameType(a: Expr, b: Expr): NodeComparisonResult {
    const kind = a.kind();
    const kind2 = b.kind();
    let isEqual: boolean;
    matched: {
      let a2: Expr;
      let typeA: TypeNode;
      let b2: Expr;
      let typeB: TypeNode;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Ident:
            if (kind2.kind === ExprKindTag.Ident) {
              isEqual = kind.value.eq2(kind2.value);
              break matched;
            }
            break;
          case ExprKindTag.PrivateIdentifier:
            if (kind2.kind === ExprKindTag.PrivateIdentifier) {
              isEqual = kind.value.eq2(kind2.value);
              break matched;
            }
            break;
          case ExprKindTag.Regex:
            // Each regex literal's `value` is a different object.
            isEqual = false;
            break matched;
        }
        if (kind2.kind === ExprKindTag.Regex) {
          isEqual = false;
          break matched;
        }
        switch (kind.kind) {
          case ExprKindTag.Null:
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Number:
          case ExprKindTag.String:
          case ExprKindTag.BigInt:
            isEqual = isSame(a.text(), b.text());
            break matched;
          case ExprKindTag.Template:
            if (kind2.kind === ExprKindTag.Template) {
              const a = kind.value;
              const b = kind2.value;
              // The expressions aren't compared.
              let quasiCount = a.quasiCount() === b.quasiCount();
              if (quasiCount) {
                const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, a.quasiCount()]);
                const from = ref.value[0];
                const end = ref.value[1];
                quasiCount = allFrom(from, end, i => {
                  const cooked = a.cooked(i);
                  const cooked2 = b.cooked(i);
                  return cooked === null || cooked2 === null ? cooked === null && cooked2 === null : cooked.eq2(cooked2);
                });
              }
              isEqual = quasiCount;
              break matched;
            }
            break;
          case ExprKindTag.This:
            if (kind2.kind === ExprKindTag.This) {
              isEqual = true;
              break matched;
            }
            break;
          case ExprKindTag.Super:
            if (kind2.kind === ExprKindTag.Super) {
              isEqual = true;
              break matched;
            }
            break;
          case ExprKindTag.ImportMeta:
            if (kind2.kind === ExprKindTag.ImportMeta) {
              isEqual = true;
              break matched;
            }
            break;
          case ExprKindTag.NewTarget:
            if (kind2.kind === ExprKindTag.NewTarget) {
              isEqual = true;
              break matched;
            }
            break;
          case ExprKindTag.AsConst:
            if (kind2.kind === ExprKindTag.AsConst) {
              isEqual = this.isEqualInCast(kind.value, kind2.value);
              break matched;
            }
            break;
          case ExprKindTag.Await:
            if (kind2.kind === ExprKindTag.Await) {
              // The operators aren't compared either.
              isEqual = this.isEqual(kind.value, kind2.value);
              break matched;
            }
            break;
          case ExprKindTag.Spread:
            if (kind2.kind === ExprKindTag.Spread) {
              isEqual = this.isEqual(kind.value, kind2.value);
              break matched;
            }
            break;
          case ExprKindTag.Unary:
            if (kind2.kind === ExprKindTag.Unary) {
              isEqual = this.isEqual(kind.operand, kind2.operand);
              break matched;
            }
            break;
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Comma) {
              const all = a.sequence().all();
              const sequence = b.sequence().all();
              const list = pinned(vecOf(all));
              const list2 = pinned(vecOf(sequence));
              isEqual = allEqual2(list.all(), list2.all(), (a, b) => this.isEqual(a, b));
              break matched;
            }
            if (kind2.kind === ExprKindTag.Binary) {
              const { left: leftA, right: rightA } = kind;
              const { left: leftB, right: rightB } = kind2;
              isEqual = this.isEqual(leftA, leftB) && this.isEqual(rightA, rightB);
              break matched;
            }
            break;
          case ExprKindTag.Cond:
            if (kind2.kind === ExprKindTag.Cond) {
              const { test: testA, yes: yesA, no: noA } = kind;
              const { test: testB, yes: yesB, no: noB } = kind2;
              isEqual = this.isEqual(testA, testB) && this.isEqual(yesA, yesB) && this.isEqual(noA, noB);
              break matched;
            }
            break;
          case ExprKindTag.ImportCall:
            if (kind2.kind === ExprKindTag.ImportCall) {
              isEqual = this.compareArrays(kind.args, kind2.args);
              break matched;
            }
            break;
          case ExprKindTag.TaggedTemplate:
            if (kind2.kind === ExprKindTag.TaggedTemplate) {
              const a = kind.value;
              const b = kind2.value;
              isEqual = this.isEqual(a.callee(), b.callee()) && this.compareTypeLists(a.typeArgs(), b.typeArgs());
              if (isEqual) {
                const a2 = a.template();
                const b2 = b.template();
                isEqual = a2 !== null && b2 !== null && this.isEqual(a2, b2);
              }
              break matched;
            }
            break;
          case ExprKindTag.As:
            if (kind2.kind === ExprKindTag.As) {
              const a = kind.expr;
              const b = kind2.expr;
              if (a.file.language.isOxlint) {
                // tsgolint's `areNodesStructurallyEqual` doesn't compare the types.
                isEqual = this.isEqualInCast(a, b);
                break matched;
              }
            }
            if (kind2.kind === ExprKindTag.As) {
              const { expr: a, ty: typeA2 } = kind;
              const { expr: b, ty: typeB2 } = kind2;
              a2 = a;
              typeA = typeA2;
              b2 = b;
              typeB = typeB2;
              break arm;
            }
            break;
          case ExprKindTag.Satisfies:
            if (kind2.kind === ExprKindTag.Satisfies) {
              const { expr: a, ty: typeA2 } = kind;
              const { expr: b, ty: typeB2 } = kind2;
              a2 = a;
              typeA = typeA2;
              b2 = b;
              typeB = typeB2;
              break arm;
            }
            break;
          case ExprKindTag.Instantiation:
            if (kind2.kind === ExprKindTag.Instantiation) {
              const { expr: a, typeArgs: typeArgsA } = kind;
              const { expr: b, typeArgs: typeArgsB } = kind2;
              isEqual = this.isEqual(a, b) && this.compareTypeLists(typeArgsA, typeArgsB);
              break matched;
            }
            break;
        }
        isEqual = false;
        break matched;
      }
      isEqual = this.isEqualInCast(a2, b2) && this.compareTypes(typeA, typeB);
    }
    if (isEqual) return NodeComparisonResult.Equal;
    return NodeComparisonResult.Invalid;
  }

  /** Also compares two `TSTypeParameterInstantiation` or `null`. */
  compareTypeLists(a: List<TypeNode>, b: List<TypeNode>): boolean {
    return allEqual(pinned(a.iter()), pinned(b.iter()), (a: TypeNode, b: TypeNode): boolean => this.compareTypes(a, b), TypeNode);
  }

  compareOptionalTypes(a: TypeNode | null, b: TypeNode | null): boolean {
    "use inline";
    if (a === null && b === null) return true;
    if (a !== null && b !== null) return this.compareTypes(a, b);
    return false;
  }

  /**
   * `compareByVisiting` for types. It only compares what's a node in ESTree, so `keyof T` equals `readonly T`, and
   * `(a: A) => R` equals `(a?: B) => R`.
   */
  compareTypes(a: TypeNode, b: TypeNode): boolean {
    if (!isSafeToRecurse(this.stack)) return false;
    const operandA = asTypeOperator(a);
    const operandB = asTypeOperator(b);
    if (operandA !== undefined && operandB !== undefined) {
      if (operandA === null && operandB === null) return true;
      if (operandA !== null && operandB !== null) return this.compareTypes(operandA, operandB);
      if (!((operandA !== null && operandB === null) || (operandA === null && operandB !== null))) unreachable();
      const operand = operandA !== null && operandB === null ? operandA : operandA === null && operandB !== null ? operandB : unreachable();
      return operand.isKeyword(Keyword.Symbol);
    }
    const kind = a.kind();
    const kind2 = b.kind();
    switch (kind.kind) {
      case TypeKindTag.Keyword:
        if (kind2.kind === TypeKindTag.Keyword) return kind.value === kind2.value;
        break;
      case TypeKindTag.Ref:
        if (kind2.kind === TypeKindTag.Ref) {
          const { name: nameA, args: argsA } = kind;
          const { name: nameB, args: argsB } = kind2;
          return compareEntityNames(nameA, nameB) && this.compareTypeLists(argsA, argsB);
        }
        break;
      case TypeKindTag.StringLit:
        if (kind2.kind === TypeKindTag.StringLit) {
          const valueA = kind.value;
          const valueB = kind2.value;
          const starts = startsWithText(a.text(), "`");
          const startsWithText2 = startsWithText(b.text(), "`");
          if (starts && startsWithText2) return valueA.eq2(valueB);
          if (!starts && !startsWithText2) return isSame(a.text(), b.text());
          return false;
        }
        break;
      case TypeKindTag.BoolLit:
        if (kind2.kind === TypeKindTag.BoolLit) return kind.value === kind2.value;
        break;
      case TypeKindTag.NumberLit:
      case TypeKindTag.BigIntLit:
        if (kind2.kind === TypeKindTag.NumberLit || kind2.kind === TypeKindTag.BigIntLit) {
          const literal = signedLiteral(a);
          const signedLiteral2 = signedLiteral(b);
          return literal[0] === signedLiteral2[0] && isSame(literal[1], signedLiteral2[1]);
        }
        break;
      case TypeKindTag.Template:
        if (kind2.kind === TypeKindTag.Template) {
          // The types aren't compared.
          const a2 = a.asTemplate();
          const b2 = b.asTemplate();
          if (a2 !== null && b2 !== null) {
            let quasiCount = a2.quasiCount() === b2.quasiCount();
            if (quasiCount) {
              const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, a2.quasiCount()]);
              const from = ref.value[0];
              const end = ref.value[1];
              quasiCount = allFrom(from, end, i => {
                const cooked = a2.cooked(i);
                const cooked2 = b2.cooked(i);
                return cooked === null || cooked2 === null ? cooked === null && cooked2 === null : cooked.eq2(cooked2);
              });
            }
            return quasiCount;
          }
          return false;
        }
        break;
      case TypeKindTag.Array:
        if (kind2.kind === TypeKindTag.Array) return this.compareTypes(kind.value, kind2.value);
        break;
      case TypeKindTag.Tuple:
        if (kind2.kind === TypeKindTag.Tuple) {
          const a = kind.value;
          const b = kind2.value;
          return allEqual(
            pinned(a.iter()),
            pinned(b.iter()),
            (a: TupleElem, b: TupleElem): boolean => this.compareTupleElements(a, b),
            TupleElem,
          );
        }
        break;
      case TypeKindTag.Union:
        if (kind2.kind === TypeKindTag.Union) return this.compareTypeLists(kind.value, kind2.value);
        break;
      case TypeKindTag.Intersection:
        if (kind2.kind === TypeKindTag.Intersection) return this.compareTypeLists(kind.value, kind2.value);
        break;
      case TypeKindTag.Fn:
        if (kind2.kind === TypeKindTag.Fn) {
          const a = kind.value;
          const b = kind2.value;
          return a.kind() === b.kind() && this.compareFunctionTypes(a, b);
        }
        break;
      case TypeKindTag.Object:
        if (kind2.kind === TypeKindTag.Object) {
          const a = kind.value;
          const b = kind2.value;
          return allEqual(pinned(a.iter()), pinned(b.iter()), (a: Member, b: Member): boolean => this.compareMembers(a, b), Member);
        }
        break;
      case TypeKindTag.Cond:
        if (kind2.kind === TypeKindTag.Cond) {
          const { check_: checkA, extends_: extendsA, yes: yesA, no: noA } = kind;
          const { check_: checkB, extends_: extendsB, yes: yesB, no: noB } = kind2;
          return (
            this.compareTypes(checkA, checkB) &&
            this.compareTypes(extendsA, extendsB) &&
            this.compareTypes(yesA, yesB) &&
            this.compareTypes(noA, noB)
          );
        }
        break;
      case TypeKindTag.Infer:
        if (kind2.kind === TypeKindTag.Infer) return this.compareTypeParameters(kind.value, kind2.value);
        break;
      case TypeKindTag.Mapped:
        if (kind2.kind === TypeKindTag.Mapped) {
          const a = kind.value;
          const b = kind2.value;
          return (
            a.param().getName().name.eq2(b.param().getName().name) &&
            this.compareOptionalTypes(a.param().constraint(), b.param().constraint()) &&
            this.compareOptionalTypes(a.nameType(), b.nameType()) &&
            this.compareOptionalTypes(a.ty(), b.ty())
          );
        }
        break;
      case TypeKindTag.IndexedAccess:
        if (kind2.kind === TypeKindTag.IndexedAccess) {
          const { obj: objectA, index: indexA } = kind;
          const { obj: objectB, index: indexB } = kind2;
          return this.compareTypes(objectA, objectB) && this.compareTypes(indexA, indexB);
        }
        break;
      case TypeKindTag.Typeof:
        if (kind2.kind === TypeKindTag.Typeof) {
          const { expr: nameA, args: argsA } = kind;
          const { expr: nameB, args: argsB } = kind2;
          return compareTypeQueryNames(nameA, nameB) && this.compareTypeLists(argsA, argsB);
        }
        break;
      case TypeKindTag.Import:
        if (kind2.kind === TypeKindTag.Import) {
          const { name: nameA, args: argsA, isTypeof: isTypeofA } = kind;
          const { name: nameB, args: argsB, isTypeof: isTypeofB } = kind2;
          const file = a.file;
          // The `options` are an `ObjectExpression`.
          let holds = isTypeofA === isTypeofB;
          if (holds) {
            const span = a.importSourceSpan();
            const bytes = span !== null ? slice(file, span) : null;
            const importSourceSpan = b.importSourceSpan();
            const bytes2 = importSourceSpan !== null ? slice(file, importSourceSpan) : null;
            holds = bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2);
          }
          return (
            holds &&
            a.importAttributes() === null &&
            b.importAttributes() === null &&
            compareEntityNames(nameA, nameB) &&
            this.compareTypeLists(argsA, argsB)
          );
        }
        break;
      case TypeKindTag.Predicate:
        if (kind2.kind === TypeKindTag.Predicate) {
          const paramA = kind.param;
          const typeA = kind.ty;
          const paramB = kind2.param;
          const typeB = kind2.ty;
          return paramA.eq2(paramB) && this.compareOptionalTypes(typeA, typeB);
        }
        break;
    }
    return false;
  }

  compareTupleElements(a: TupleElem, b: TupleElem): boolean {
    let isRest = a.isRest() === b.isRest();
    if (isRest) {
      const name = a.getName();
      const name2 = name !== null ? name.name : null;
      const name3 = b.getName();
      const name4 = name3 !== null ? name3.name : null;
      isRest = name2 === null || name4 === null ? name2 === null && name4 === null : name2.eq2(name4);
    }
    return isRest && (a.getName() !== null || a.isOptional() === b.isOptional()) && this.compareTypes(a.ty(), b.ty());
  }

  compareTypeParameters(a: TypeParam, b: TypeParam): boolean {
    return (
      a.getName().name.eq2(b.getName().name) &&
      this.compareOptionalTypes(a.constraint(), b.constraint()) &&
      this.compareOptionalTypes(a.default(), b.default())
    );
  }

  /** An `Identifier` is compared by name. Only a `RestElement`'s type is compared. */
  compareParameters(a: Param, b: Param): boolean {
    const kind = a.pat().kind();
    const kind2 = b.pat().kind();
    if (!(kind.kind === PatKindTag.Ident && kind2.kind === PatKindTag.Ident)) return false;
    const nameA = kind.value;
    const nameB = kind2.value;
    return nameA.eq2(nameB) && a.isRest() === b.isRest() && (!a.isRest() || this.compareOptionalTypes(a.ty(), b.ty()));
  }

  /** Compares `typeParameters`, `params` and `returnType`. */
  compareFunctionTypes(a: Func, b: Func): boolean {
    let equal = allEqual(
      pinned(a.typeParams().iter()),
      pinned(b.typeParams().iter()),
      (a: TypeParam, b: TypeParam): boolean => this.compareTypeParameters(a, b),
      TypeParam,
    );
    if (equal) {
      const thisParam = a.thisParam();
      const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator: Pinned<Iter<Param>> = a.params().intoIter();
      const thisParam2 = b.thisParam();
      const params: Lasting<Param[]> = thisParam2 !== null ? [thisParam2] : [];
      const iterator2: Pinned<Iter<Param>> = b.params().intoIter();
      const vec = pinned(new Vec<Param>());
      vec.add(all);
      for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
      const vec2 = pinned(new Vec<Param>());
      vec2.add(params);
      for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) vec2.push(next);
      equal = allEqual2(vec.all(), vec2.all(), (a, b) => this.compareParameters(a, b));
    }
    return equal && this.compareOptionalTypes(a.returnType(), b.returnType());
  }

  /** `computed` isn't compared. */
  compareKeys(file: File, a: Key, b: Key): boolean {
    const kind = a.kind;
    const kind2 = b.kind;
    if (kind.kind === KeyKindTag.Ident && kind2.kind === KeyKindTag.Ident) return kind.value.eq2(kind2.value);
    if (kind.kind === KeyKindTag.Computed && kind2.kind === KeyKindTag.Computed) return this.isEqual(kind.value, kind2.value);
    if (
      (kind.kind === KeyKindTag.Ident && kind2.kind === KeyKindTag.Computed) ||
      (kind.kind === KeyKindTag.Computed && kind2.kind === KeyKindTag.Ident)
    ) {
      const name =
        kind.kind === KeyKindTag.Ident && kind2.kind === KeyKindTag.Computed
          ? getValueOfKeyKind(kind)
          : kind.kind === KeyKindTag.Computed && kind2.kind === KeyKindTag.Ident
            ? getValueOfKeyKind(kind2)
            : unreachable();
      const e =
        kind.kind === KeyKindTag.Ident && kind2.kind === KeyKindTag.Computed
          ? getValueOfKeyKind_2(kind2)
          : kind.kind === KeyKindTag.Computed && kind2.kind === KeyKindTag.Ident
            ? getValueOfKeyKind_2(kind)
            : unreachable();
      return e.asIdent()?.eq2(name) === true;
    }
    if (
      kind.kind === KeyKindTag.Ident ||
      kind.kind === KeyKindTag.Computed ||
      kind2.kind === KeyKindTag.Ident ||
      kind2.kind === KeyKindTag.Computed
    )
      return false;
    return isSame(slice(file, a.innerSpan(file)), slice(file, b.innerSpan(file)));
  }

  /** Compares two members of a `TSTypeLiteral`. */
  compareMembers(a: Member, b: Member): boolean {
    // All three are a `TSMethodSignature`.
    const kind = a.kind();
    const kind2 = b.kind();
    if (
      (kind === MemberKind.Getter || kind === MemberKind.Setter ? MemberKind.Method : kind) !==
      (kind2 === MemberKind.Getter || kind2 === MemberKind.Setter ? MemberKind.Method : kind2)
    )
      return false;
    const keyA = a.key();
    const keyB = b.key();
    if (!((keyA === null && keyB === null) || (keyA !== null && keyB !== null && this.compareKeys(a.file, keyA, keyB)))) return false;
    const a2 = a.func();
    const b2 = b.func();
    return a2 === null && b2 === null
      ? this.compareOptionalTypes(a.ty(), b.ty())
      : a2 !== null && b2 !== null && this.compareFunctionTypes(a2, b2);
  }
}

const enum Yoda {
  Yes,
  No,
  Unknown,
}

const enum ComparisonValueType {
  Null,
  Undefined,
  UndefinedStringLiteral,
}

const enum NullishComparisonType {
  /** `x != null`, `x != undefined` */
  NotEqualNullOrUndefined,
  /** `x == null`, `x == undefined` */
  EqualNullOrUndefined,
  /** `x !== null` */
  NotStrictEqualNull,
  /** `x === null` */
  StrictEqualNull,
  /** `x !== undefined`, `typeof x !== 'undefined'` */
  NotStrictEqualUndefined,
  /** `x === undefined`, `typeof x === 'undefined'` */
  StrictEqualUndefined,
  /** `!x` */
  NotBoolean,
  /** `x` */
  Boolean,
  /** None of the above: the `ComparisonType` of a reported `LastChainOperand`. */
  Other,
}

const enum ComparisonType {
  NotEqual,
  Equal,
  NotStrictEqual,
  StrictEqual,
}

class ValidOperand implements Value {
  constructor(
    readonly comparedName: Compared,
    readonly comparisonType: NullishComparisonType,
    readonly isYoda: boolean,
    readonly node: Expr,
    /**
     * The next operand tests the same expression for the other of `null` and `undefined` and isn't in the chain:
     * `x !== null && x !== undefined`.
     */
    readonly hasComplementaryCheck: boolean,
  ) {}
}

class LastChainOperand implements Value {
  constructor(
    readonly comparedName: Expr,
    readonly comparisonType: ComparisonType,
    readonly comparisonValue: Expr,
    readonly yoda: Yoda,
    readonly node: Expr,
  ) {}
}

const enum OperandKind {
  Valid,
  Last,
  Invalid,
}
type Operand =
  | { readonly kind: OperandKind.Valid; readonly value: ValidOperand }
  | { readonly kind: OperandKind.Last; readonly value: LastChainOperand }
  | { readonly kind: OperandKind.Invalid };

/** Flattens `left operator right` into its operands, recursing into operands with the same operator. */
function flattenLogicalOperands(operator: BinOp, left: Expr, right: Expr): Vec<Expr> {
  const operands = pinned(new Vec<Expr>(96));
  const stack = pinned(new Vec<Expr>(96));
  stack.push(right);
  stack.push(left);
  while (stack.length > 0) {
    const current = stack.pop();
    const current2 = current.withJsdocCast();
    const kind = current2.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === operator) {
      const { left, right } = kind;
      stack.push(right);
      stack.push(left);
    } else {
      operands.push(current2);
    }
  }
  return operands.moved();
}

/** True if `operand` tests a member access or a call. Another operand can only be a subset of one of those. */
function testsMemberOrCall(operand: Expr): boolean {
  const kind = operand.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary: {
      if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.Comma) return false;
      const { left, right } = kind;
      return isMemberOrCall(left) || isMemberOrCall(right);
    }
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Not) return isMemberOrCall(kind.operand);
      break;
  }
  return isMemberOrCall(operand);
}

function isMemberOrCall(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) e = kind.operand;
  for (;;) {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.NonNull) break;
    e = kind.value;
  }
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.Call) return true;
  return false;
}

function getComparisonValueType(node: Expr): ComparisonValueType | null {
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Null:
      return ComparisonValueType.Null;
    case ExprKindTag.String:
      if (kind.value.is("undefined")) return ComparisonValueType.UndefinedStringLiteral;
      break;
    case ExprKindTag.Ident: {
      const name = kind.value;
      if (name.is("undefined")) return ComparisonValueType.Undefined;
      break;
    }
  }
  return null;
}

/** True for a `MemberExpression`. The root of an optional chain isn't one. */
function isMemberExpression(node: Expr): boolean {
  "use inline";
  const tag = node.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && !node.isChainRoot();
}

function isMemberBasedExpression(node: Expr): boolean {
  if (isMemberExpression(node)) return true;
  const kind = node.kind();
  return kind.kind === ExprKindTag.Call && isMemberExpression(kind.value.callee()) && !node.isChainRoot();
}

/** True for `false`, `''`, `0` or `0n`. `flags` are `ty`'s flags. */
function isFalsyLiteralType(ty: Type, flags: TypeFlags): boolean {
  if ((flags & TYPE_FLAGS_BOOLEAN_LITERAL) !== 0) return ty.intrinsicName() === "false";
  if ((flags & (TYPE_FLAGS_STRING_LITERAL | TYPE_FLAGS_NUMBER_LITERAL | TYPE_FLAGS_BIG_INT_LITERAL)) === 0) return false;
  const literalValue = ty.value();
  if (literalValue !== null && literalValue.kind === LiteralValueKind.String) return literalValue.value.length === 0;
  if (literalValue !== null && literalValue.kind === LiteralValueKind.Number) return literalValue.value === 0;
  if (literalValue !== null && literalValue.kind === LiteralValueKind.BigInt) {
    const base10 = literalValue.base10;
    return isText(base10, "0");
  }
  return false;
}

function includesType(node: Expr, typeFlag: TypeFlags): boolean {
  const typeFlag2 = (typeFlag | TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN) >>> 0;
  const iterator = pinned(unionConstituents(node.ty()).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, typeFlag2)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * tsgolint's `wouldChangeReturnType`: `node`'s type includes a literal type, as `boolean` does, and neither `null` nor
 * `undefined`.
 */
function tsgolintWouldChangeReturnType(node: Expr): boolean {
  const literal = TYPE_FLAGS_BOOLEAN_LITERAL | TYPE_FLAGS_NUMBER_LITERAL | TYPE_FLAGS_STRING_LITERAL | TYPE_FLAGS_BIG_INT_LITERAL;
  const types = unionConstituents(node.ty());
  const iterator = pinned(types.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, literal)) {
      found = true;
      break;
    }
  }
  if (!found) return false;
  const typesIterator = pinned(types.iter());
  let holds: boolean = false;
  for (let next = typesIterator.next(); next !== null; next = typesIterator.next()) {
    if (isTypeFlagSet(next, NULLISH_FLAGS)) {
      holds = true;
      break;
    }
  }
  return !holds;
}

/**
 * When the converted chain short-circuits, the operand after it compares `undefined`. tsgolint 7.0 skips the whole
 * chain if that comparison decides differently than the chain did: `a && a.b && a.b.c == null`,
 * `!a || !a.b || a.b.c != null`. `operand` extends the chain's last expression but isn't part of the chain. `first` is
 * the comparison type of the chain's first operand.
 */
function tsgolintSkipsChainBefore(operator: BinOp, first: NullishComparisonType, operand: ValidOperand): boolean {
  const kind = operand.node.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { left, right } = kind;
    const leftKind = left.kind();
    let holds: boolean = leftKind.kind === ExprKindTag.Unary && leftKind.op === UnOp.Typeof;
    if (!holds) {
      const kind = right.kind();
      holds = kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof;
    }
    if (holds) return false;
  }
  switch (operand.comparisonType) {
    case NullishComparisonType.EqualNullOrUndefined:
    case NullishComparisonType.StrictEqualUndefined:
    case NullishComparisonType.NotStrictEqualNull:
      if (operator === BinOp.And) return true;
      break;
    case NullishComparisonType.NotEqualNullOrUndefined:
    case NullishComparisonType.NotStrictEqualUndefined:
    case NullishComparisonType.StrictEqualNull:
      if (operator === BinOp.Or) return true;
      break;
    case NullishComparisonType.Boolean:
      if (operator === BinOp.Or) return first === NullishComparisonType.NotBoolean;
      break;
  }
  return false;
}

/** tsgolint's `containsOptionalChain`, for the tested expression. */
function tsgolintContainsOptionalChain(node: Expr): boolean {
  for (;;) {
    if (node.isOptional()) return true;
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) node = kind.obj;
    else if (kind.kind === ExprKindTag.Call) node = kind.value.callee();
    else return false;
  }
}

/** tsgolint's `parseOperand` and `getBaseIdentifier`: the expression that `node`'s accesses and calls start from. */
function tsgolintBaseExpression(node: Expr): Expr {
  for (;;) {
    const kind = node.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        expr = kind.obj;
        break;
      case ExprKindTag.Index:
        expr = kind.obj;
        break;
      case ExprKindTag.Call:
        expr = kind.value.callee();
        break;
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      case ExprKindTag.As:
        expr = kind.expr;
        break;
      case ExprKindTag.AsConst:
        expr = kind.value;
        break;
      default:
        return node;
    }
    node = expr;
  }
}

/** tsgolint's `IsAccessExpression` */
function tsgolintIsAccessExpression(node: Expr): boolean {
  "use inline";
  const tag = node.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.Call) return true;
  return false;
}

/** tsgolint's `OperandTypeTypeofCheck`: `typeof x !== 'undefined'`, `typeof x === 'undefined'`. */
function tsgolintIsTypeofCheck(operand: ValidOperand): boolean {
  const kind = operand.node.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { left, right } = kind;
    if (
      getComparisonValueType(left) === ComparisonValueType.UndefinedStringLiteral ||
      getComparisonValueType(right) === ComparisonValueType.UndefinedStringLiteral
    )
      return true;
  }
  return false;
}

/** tsgolint's `TypeInfo`: whether `node`'s type includes `null`, `undefined`, and `any` or `unknown`. */
function tsgolintNullableTypes(node: Expr): [boolean, boolean, boolean] {
  const types = unionConstituents(node.ty());
  const flags = TYPE_FLAGS_NULL;
  const iterator = pinned(types.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, flags)) {
      found = true;
      break;
    }
  }
  const flags2 = TYPE_FLAGS_UNDEFINED;
  const typesIterator = pinned(types.iter());
  let holds: boolean = false;
  for (let next = typesIterator.next(); next !== null; next = typesIterator.next()) {
    if (isTypeFlagSet(next, flags2)) {
      holds = true;
      break;
    }
  }
  const flags3 = TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN;
  const iterator2 = pinned(types.iter());
  let holds2: boolean = false;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (isTypeFlagSet(next, flags3)) {
      holds2 = true;
      break;
    }
  }
  return [found, holds, holds2];
}

/** tsgolint's `shouldSkipForRequireNullish` */
function tsgolintShouldSkipForRequireNullish(operator: BinOp, chain: Lasting<ValidOperand[]>): boolean {
  if (operator === BinOp.Or && chain.length > 0 && chain[0].comparisonType === NullishComparisonType.NotBoolean) return true;
  for (let i = 0; i < chain.length; i++) {
    const operand = chain[i];
    if (operand.comparisonType !== NullishComparisonType.Boolean) return false;
    if (operator === BinOp.And && i + 1 < chain.length && isMaybeNullish(comparedExpr(operand.comparedName))) return false;
  }
  return true;
}

/**
 * tsgolint's `hasIncompleteNullishCheck`. Before its last operand, an `&&` chain tests with `!==` for only `null` or
 * only `undefined`, and the type of the first tested expression doesn't rule out the other one. An optional chain
 * tests for both.
 */
function tsgolintHasIncompleteNullishCheck(chain: Lasting<ValidOperand[]>): boolean {
  if (chain.length === 0) return false;
  const last = chain[chain.length - 1];
  const before = subarray(chain, 0, chain.length - 1);
  // A trailing `x !== null && x !== undefined` puts its second half after the chain.
  const guards = last.hasComplementaryCheck || tsgolintIsTypeofCheck(last) ? chain : before;
  let testsNull: boolean = false;
  let testsUndefined: boolean = false;
  for (let i = 0; i < guards.length; i++) {
    const operand = guards[i];
    const testsBoth = operand.hasComplementaryCheck && i + 1 < chain.length;
    const comparisonType = operand.comparisonType;
    if (comparisonType === NullishComparisonType.NotStrictEqualNull && !testsBoth) {
      testsNull = true;
    } else if (comparisonType === NullishComparisonType.NotStrictEqualUndefined && !testsBoth && !tsgolintIsTypeofCheck(operand)) {
      testsUndefined = true;
    } else {
      return false;
    }
  }
  if (testsNull === testsUndefined) return false;
  if (
    guards.length < chain.length &&
    (last.comparisonType === NullishComparisonType.NotEqualNullOrUndefined ||
      tsgolintContainsOptionalChain(comparedExpr(last.comparedName)))
  )
    return false;
  if (guards.length === 0) return false;
  const first = guards[0];
  const nullableTypes = tsgolintNullableTypes(comparedExpr(first.comparedName));
  if (nullableTypes[2] || (nullableTypes[0] && nullableTypes[1])) return true;
  if (!nullableTypes[0] && !nullableTypes[1]) return false;
  const hasNull = nullableTypes[0];
  return hasNull !== testsNull;
}

/**
 * tsgolint's `compareNodes` doesn't extend a chain past `f()`, because each `f()` is a separate call.
 * `shouldAllowCallChainExtension` allows it again where both operands are tested the same way: `f() && f().a`,
 * `!f() || !f().a`, `f() == null || f().a == null`.
 */
function tsgolintStopsChainAfter(operator: BinOp, previous: ValidOperand, next: NullishComparisonType): boolean {
  const e = comparedExpr(previous.comparedName);
  const kind = e.kind();
  if (!(kind.kind === ExprKindTag.Call && kind.value.callee().asIdent() !== null && !tsgolintContainsOptionalChain(e))) return false;
  const nullishComparisonType = previous.comparisonType;
  let holds: boolean;
  if (
    (operator === BinOp.And && nullishComparisonType === NullishComparisonType.Boolean && next === NullishComparisonType.Boolean) ||
    (operator === BinOp.Or && nullishComparisonType === NullishComparisonType.NotBoolean && next === NullishComparisonType.NotBoolean)
  ) {
    holds = true;
  } else if (operator === BinOp.Or) {
    const holds2 =
      (nullishComparisonType === NullishComparisonType.StrictEqualNull ||
        nullishComparisonType === NullishComparisonType.StrictEqualUndefined ||
        nullishComparisonType === NullishComparisonType.EqualNullOrUndefined) &&
      (next === NullishComparisonType.StrictEqualNull ||
        next === NullishComparisonType.StrictEqualUndefined ||
        next === NullishComparisonType.EqualNullOrUndefined);
    holds = holds2;
  } else {
    holds = false;
  }
  return !holds;
}

/**
 * tsgolint's `validateAndChainForReporting` for two operands of `&&`. It skips `a && a.b?.c`, where the part the
 * second operand adds has a `?.`. It reports `a && a?.b`, unless that's compared with something.
 */
function tsgolintSkipsOptionalExtension(first: ValidOperand, second: ValidOperand): boolean {
  const links = Math.max(chainLength(second.comparedName) - chainLength(first.comparedName), 0);
  let e: Expr = comparedExpr(second.comparedName);
  let left: u32 = links;
  let hasOptional: boolean = false;
  outer: while (left > 0) {
    const more = e.isOptional();
    hasOptional ||= more;
    const kind = e.kind();
    let expr2: Expr;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        expr2 = kind.obj;
        break;
      case ExprKindTag.Index:
        expr2 = kind.obj;
        break;
      case ExprKindTag.Call:
        expr2 = kind.value.callee();
        break;
      case ExprKindTag.NonNull:
        e = kind.value;
        continue;
      default:
        break outer;
    }
    e = expr2;
    left = (left - 1) >>> 0;
  }
  // `isRedundantCheck` also requires the shared part to have its `?.` in the same positions, so not `a.b && a?.b?.c`.
  const shared = comparedExpr(first.comparedName);
  let shared2: Expr = shared;
  let isSameOptional: boolean = true;
  for (;;) {
    for (;;) {
      const kind = e.kind();
      if (kind.kind !== ExprKindTag.NonNull) break;
      e = kind.value;
    }
    for (;;) {
      const kind = shared2.kind();
      if (kind.kind !== ExprKindTag.NonNull) break;
      shared2 = kind.value;
    }
    const more = e.isOptional() === shared2.isOptional();
    isSameOptional &&= more;
    const kind = e.kind();
    const kind2 = shared2.kind();
    let lhs: Expr;
    let lhs2: Expr;
    if (
      (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) &&
      (kind2.kind === ExprKindTag.Dot || kind2.kind === ExprKindTag.Index)
    ) {
      const a = kind.obj;
      const b = kind2.obj;
      lhs = a;
      lhs2 = b;
    } else if (kind.kind === ExprKindTag.Call && kind2.kind === ExprKindTag.Call) {
      const a = kind.value;
      const b = kind2.value;
      lhs = a.callee();
      lhs2 = b.callee();
    } else {
      break;
    }
    e = lhs;
    shared2 = lhs2;
  }
  if (!hasOptional) return false;
  if (links === 1) return second.comparisonType === NullishComparisonType.Other || !isSameOptional;
  return true;
}

/**
 * tsgolint's `strictCheckRequiresSuggestion`. The chain tests with `===` for only `null` or only `undefined`, and the
 * tested types don't include the other one. An optional chain tests for both.
 */
function tsgolintStrictCheckRequiresSuggestion(chain: Lasting<ValidOperand[]>): boolean {
  const testsNull = chain.some(x => {
    const comparisonType = x.comparisonType;
    return (
      comparisonType === NullishComparisonType.StrictEqualNull ||
      (comparisonType as NullishComparisonType) === NullishComparisonType.NotStrictEqualNull
    );
  });
  const testsUndefined = chain.some(x => {
    const comparisonType = x.comparisonType;
    return (
      comparisonType === NullishComparisonType.StrictEqualUndefined || comparisonType === NullishComparisonType.NotStrictEqualUndefined
    );
  });
  if (
    chain.some(x => {
      const comparisonType = x.comparisonType;
      return (
        comparisonType === NullishComparisonType.EqualNullOrUndefined || comparisonType === NullishComparisonType.NotEqualNullOrUndefined
      );
    }) ||
    testsNull === testsUndefined
  ) {
    return false;
  }
  let isAnyNullable: boolean = false;
  for (const operand of chain) {
    const types = unionConstituents(comparedExpr(operand.comparedName).ty());
    const flags = TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN;
    const iterator = pinned(types.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isTypeFlagSet(next, flags)) {
        found = true;
        break;
      }
    }
    if (found) return false;
    const flags2 = TYPE_FLAGS_NULL;
    const typesIterator = pinned(types.iter());
    let holds: boolean = false;
    for (let next = typesIterator.next(); next !== null; next = typesIterator.next()) {
      if (isTypeFlagSet(next, flags2)) {
        holds = true;
        break;
      }
    }
    const flags3 = TYPE_FLAGS_UNDEFINED;
    const iterator2 = pinned(types.iter());
    let holds2: boolean = false;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (isTypeFlagSet(next, flags3)) {
        holds2 = true;
        break;
      }
    }
    if (!(!holds && !holds2)) {
      if (holds && holds2) return false;
      if (holds === testsNull) isAnyNullable = true;
      else return false;
    }
  }
  return isAnyNullable;
}

/** tsgolint's `isOrChainComparisonSafe`, which looks at the syntax and not at the type. */
function tsgolintIsOrChainComparisonSafe(comparisonValue: Expr, comparisonType: ComparisonType): boolean {
  const tag = comparisonValue.tag();
  const isUndefined = isSpecificId(comparisonValue, "undefined");
  let isLiteral: boolean;
  switch (tag) {
    case ExprTag.Number:
    case ExprTag.String:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Object:
    case ExprTag.Array:
      isLiteral = true;
      break;
    default:
      isLiteral = false;
  }
  switch (comparisonType) {
    case ComparisonType.NotStrictEqual:
      return isLiteral || tag === ExprTag.Null;
    case ComparisonType.StrictEqual:
      return isUndefined;
    case ComparisonType.NotEqual:
      return isLiteral;
    default:
      return isUndefined || tag === ExprTag.Null;
  }
}

/** `isValidAndLastChainOperand`, `isValidOrLastChainOperand` */
function isValidLastChainOperand(operator: BinOp, comparisonValue: Expr, comparisonType: ComparisonType): boolean {
  const isOxlint = comparisonValue.file.language.isOxlint;
  if (operator === BinOp.Or && isOxlint) return tsgolintIsOrChainComparisonSafe(comparisonValue, comparisonType);
  // tsgolint's `isSafeTrailingComparisonValue` uses the type unchanged and treats `void` as `undefined`.
  let ty: Type;
  let maybeUndefined: u32;
  let undefined_: u32;
  if (isOxlint) {
    ty = comparisonValue.ty();
    maybeUndefined = TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID;
    undefined_ = TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID;
  } else {
    ty = getConstrainedTypeAtLocation(comparisonValue);
    maybeUndefined = MAYBE_UNDEFINED_FLAGS;
    undefined_ = TYPE_FLAGS_UNDEFINED;
  }
  const types = unionConstituents(ty);
  const isEquality = comparisonType === ComparisonType.Equal || comparisonType === ComparisonType.StrictEqual;
  const isStrict = comparisonType === ComparisonType.StrictEqual || comparisonType === ComparisonType.NotStrictEqual;
  // An `||` chain ends with the negation of what an `&&` chain ends with.
  const x = isEquality === (operator === BinOp.And);
  if (x && !isStrict) {
    const flags = (maybeUndefined | TYPE_FLAGS_NULL) >>> 0;
    const iterator = pinned(types.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isTypeFlagSet(next, flags)) {
        found = true;
        break;
      }
    }
    return !found;
  }
  if (x && isStrict) {
    const iterator = pinned(types.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isTypeFlagSet(next, maybeUndefined)) {
        found = true;
        break;
      }
    }
    return !found;
  }
  if (!x && isStrict) {
    const iterator = pinned(types.iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isTypeFlagSet(next, undefined_)) {
        found = false;
        break;
      }
    }
    return found;
  }
  const flags = (undefined_ | TYPE_FLAGS_NULL) >>> 0;
  const iterator = pinned(types.iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isTypeFlagSet(next, flags)) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * `analyzeAndChainOperand` and `analyzeOrChainOperand` for `chain[index]`. Returns how many operands, starting there,
 * form one unit of the chain, or `null` if it can't be part of a chain.
 */
function analyzeOperand(comparer: Comparer, operator: BinOp, index: usize, chain: Lasting<ValidOperand[]>): usize | null {
  if (index >= chain.length) return null;
  const operand = chain[index];
  const at = index + 1;
  const nextOperand = at < chain.length ? chain[at] : null;
  const name = comparedExpr(operand.comparedName);
  const isOxlint = name.file.language.isOxlint;
  // `x !== null && x !== undefined`
  // If the type includes the one of `null` and `undefined` that isn't tested, an optional chain would behave
  // differently.
  switch (operand.comparisonType) {
    case NullishComparisonType.Boolean:
    case NullishComparisonType.NotEqualNullOrUndefined:
      if (operator === BinOp.And) return 1;
      break;
    case NullishComparisonType.NotBoolean:
    case NullishComparisonType.EqualNullOrUndefined:
      if (operator === BinOp.Or) return 1;
      break;
    case NullishComparisonType.NotStrictEqualNull:
      if (operator === BinOp.And) {
        if (
          nextOperand !== null &&
          nextOperand.comparisonType === NullishComparisonType.NotStrictEqualUndefined &&
          comparer.compareNodes(operand.comparedName, nextOperand.comparedName) === NodeComparisonResult.Equal
        )
          return 2;
        if (nextOperand !== null && (isOxlint || !includesType(name, TYPE_FLAGS_UNDEFINED))) return 1;
        return null;
      }
      break;
    case NullishComparisonType.NotStrictEqualUndefined:
      if (operator === BinOp.And) {
        if (
          nextOperand !== null &&
          nextOperand.comparisonType === NullishComparisonType.NotStrictEqualNull &&
          comparer.compareNodes(operand.comparedName, nextOperand.comparedName) === NodeComparisonResult.Equal
        )
          return 2;
        if (isOxlint && nextOperand !== null) return 1;
        if (includesType(name, TYPE_FLAGS_NULL)) return null;
        // tsgolint checks this for the whole chain, in `tsgolintHasIncompleteNullishCheck`.
        return 1;
      }
      break;
    case NullishComparisonType.StrictEqualNull:
      if (operator === BinOp.Or) {
        if (
          nextOperand !== null &&
          nextOperand.comparisonType === NullishComparisonType.StrictEqualUndefined &&
          comparer.compareNodes(operand.comparedName, nextOperand.comparedName) === NodeComparisonResult.Equal
        )
          return 2;
        if (includesType(name, TYPE_FLAGS_UNDEFINED)) return null;
        return 1;
      }
      break;
    case NullishComparisonType.StrictEqualUndefined:
      if (operator === BinOp.Or) {
        if (
          nextOperand !== null &&
          nextOperand.comparisonType === NullishComparisonType.StrictEqualNull &&
          comparer.compareNodes(operand.comparedName, nextOperand.comparedName) === NodeComparisonResult.Equal
        )
          return 2;
        if (includesType(name, TYPE_FLAGS_NULL)) return null;
        return 1;
      }
      break;
  }
  return null;
}

/**
 * `resolveOperandSubset`: the `comparedName`, the `comparisonValue` and `isYoda`. `null` unless `previousOperand` is
 * a subset of exactly one side of the comparison.
 */
function resolveOperandSubset(
  comparer: Comparer,
  previousOperand: ValidOperand,
  lastChainOperand: LastChainOperand,
  acceptsEqual: boolean,
): [Expr, Expr, boolean] | null {
  const { comparedName: name, comparisonValue: value } = lastChainOperand;
  const result = comparer.compareNodes(previousOperand.comparedName, comparedOf(name));
  const isNameSubset =
    result === NodeComparisonResult.Subset || (acceptsEqual && (result as NodeComparisonResult) === NodeComparisonResult.Equal);
  if (lastChainOperand.yoda !== Yoda.Unknown) return isNameSubset ? [name, value, (lastChainOperand.yoda as Yoda) === Yoda.Yes] : null;
  const compareNodes = comparer.compareNodes(previousOperand.comparedName, comparedOf(value));
  const x =
    compareNodes === NodeComparisonResult.Subset || (acceptsEqual && (compareNodes as NodeComparisonResult) === NodeComparisonResult.Equal);
  if (isNameSubset && !x) return [name, value, false];
  if (!isNameSubset && x) return [value, name, true];
  return null;
}

/** `getReportRange`: from `chain`'s first operand to its last, plus the adjacent parentheses inside `boundary`. */
function getReportRange(file: File, chain: Lasting<ValidOperand[]>, boundary: Span): Span {
  if (!(chain.length > 0 && chain.length > 0)) return boundary;
  const first = chain[0];
  const last = chain[chain.length - 1];
  const start = first.node.span().start;
  const end = last.node.span().end;
  let start2: u32 = start;
  let end2: u32 = end;
  const iterator = pinned(tokensBefore(file, Span.empty(start2)));
  for (let token: TokensToken | null = iterator.next(); token !== null; token = iterator.next()) {
    if (!token.isPunctuator("(") || token.raw.start < boundary.start) break;
    start2 = token.raw.start;
  }
  const iterator2 = pinned(tokensAfter(file, Span.empty(end2)));
  for (let token: TokensToken | null = iterator2.next(); token !== null; token = iterator2.next()) {
    if (!token.isPunctuator(")") || token.raw.end > boundary.end) break;
    end2 = token.raw.end;
  }
  return Span.new(start2, end2);
}

const enum PartTextKind {
  Node,
  /** In brackets. */
  Computed,
  Call,
}
type PartText =
  | { readonly kind: PartTextKind.Node; readonly value: Span }
  | { readonly kind: PartTextKind.Computed; readonly value: Span }
  | { readonly kind: PartTextKind.Call; readonly typeArguments: Span | null; readonly arguments_: Span };

class FlattenedChain implements Value {
  constructor(
    readonly nonNull: boolean,
    readonly optional: boolean,
    readonly precedence: OperatorPrecedence,
    readonly requiresDot: boolean,
    readonly text: PartText,
  ) {}

  withOptional(value: boolean): FlattenedChain {
    "use inline";
    return new FlattenedChain(this.nonNull, /* optional */ value, this.precedence, this.requiresDot, this.text);
  }
}

/** `flattenChainExpression`. `null` if a call's parentheses can't be found. */
function flattenChainExpression(node: Expr, parts: Pinned<Vec<FlattenedChain>>): true | null {
  const first = parts.length;
  // From the last part to the first.
  outer: for (;;) {
    const kind = node.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Call: {
        const call = kind.value;
        const typeArguments = call.typeArgs().angleBracketsSpan();
        const end = node.span().end;
        if (end < 1) return null;
        const closingParen = Span.new(end - 1, node.span().end);
        const after = typeArguments ?? call.callee().span();
        const iterator = pinned(tokensBetween2(node.file, after, closingParen));
        let openingParen: TokensToken | null = null;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (next.isPunctuator("(")) {
            openingParen = next;
            break;
          }
        }
        if (openingParen === null) return null;
        parts.push(
          new FlattenedChain(/* nonNull */ false, call.isOptional(), OperatorPrecedence.Invalid, /* requiresDot */ false, {
            kind: PartTextKind.Call,
            typeArguments,
            arguments_: openingParen.span().to(closingParen),
          }),
        );
        expr = call.callee().withJsdocCast();
        break;
      }
      case ExprKindTag.Dot: {
        const { obj, name, chain } = kind;
        parts.push(
          new FlattenedChain(
            obj.tag() === ExprTag.NonNull && !obj.isChainRoot(),
            /* optional */ chain === Chain.Start,
            OperatorPrecedence.Primary,
            /* requiresDot */ true,
            { kind: PartTextKind.Node, value: name.span() },
          ),
        );
        expr = obj.withJsdocCast();
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index, chain } = kind;
        parts.push(
          new FlattenedChain(
            obj.tag() === ExprTag.NonNull && !obj.isChainRoot(),
            /* optional */ chain === Chain.Start,
            OperatorPrecedence.Invalid,
            /* requiresDot */ false,
            { kind: PartTextKind.Computed, value: index.span() },
          ),
        );
        expr = obj.withJsdocCast();
        break;
      }
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      default:
        parts.push(
          new FlattenedChain(/* nonNull */ false, /* optional */ false, getOperatorPrecedenceForNode(node), /* requiresDot */ false, {
            kind: PartTextKind.Node,
            value: node.span(),
          }),
        );
        break outer;
    }
    node = expr;
  }
  if (first > parts.length) return null;
  reversePart(parts.room, first, parts.length);
  return true;
}

/** The operator of a `UnaryExpression`. */
function unaryOperator(node: Expr): string | null {
  const kind = node.kind();
  if (
    kind.kind === ExprKindTag.Unary &&
    (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
  )
    return null;
  if (kind.kind === ExprKindTag.Unary) return unOpText(kind.op);
  return null;
}

/** Returns the optional chain that's equivalent to `chain`'s operands. */
function getNewCode(file: File, chain: Lasting<ValidOperand[]>): Pinned<Buf> | null {
  // Each operand appends the parts that the operands before it don't have, after a `?.`.
  const parts = pinned(new Vec<FlattenedChain>());
  const nextOperand = pinned(new Vec<FlattenedChain>());
  let known: usize = 0;
  for (const current of chain) {
    if (flattenChainExpression(comparedExpr(current.comparedName), nextOperand) === null) return null;
    known = parts.length;
    const all = nextOperand.drainFrom(0);
    const count = all.length - known;
    for (let i = 0; i < count; i++) {
      let part = all[known + i];
      part = part.withOptional(either(part.optional, i === 0 && known > 0));
      parts.push(part);
    }
  }
  // tsgolint 7.0: if only a name is tested, every access after it becomes optional, except a call at the end.
  // `a && a.b.c()` becomes `a?.b?.c()`.
  // Not after `a == null ||`, because `generateOrChainFixAndReport` doesn't do this.
  const isFilled =
    file.language.isOxlint &&
    known === 1 &&
    chain.length > 0 &&
    chain[chain.length - 1].comparisonType === NullishComparisonType.Boolean &&
    holdsFor(
      chain.length > 0 &&
        holdsFor(
          chain[0].comparisonType,
          comparisonType =>
            comparisonType === NullishComparisonType.EqualNullOrUndefined ||
            comparisonType === NullishComparisonType.StrictEqualNull ||
            comparisonType === NullishComparisonType.StrictEqualUndefined,
        ),
      it => !it,
    );
  const flattenedChain = parts.length > 0 ? parts.room[parts.length - 1] : null;
  const endsWithCall = flattenedChain !== null && flattenedChain.text.kind === PartTextKind.Call;
  const filled: [usize, usize] = isFilled ? [1, parts.length - bitOf(endsWithCall)] : [0, 0];
  const newCode = pinned(new Buf());
  const all = parts.all();
  for (let i = 0; i < all.length; i++) {
    const part = all[i];
    if (part.optional) {
      newCode.addShort(0x2e3fn, 2);
    } else if (i >= filled[0] && i < filled[1]) {
      newCode.add(part.nonNull ? letters("!?.") : letters("?."));
    } else {
      if (part.nonNull) newCode.push(ch("!"));
      if (part.requiresDot) newCode.push(ch("."));
    }
    const text = part.text;
    switch (text.kind) {
      case PartTextKind.Node: {
        const span = text.value;
        if (part.precedence !== OperatorPrecedence.Invalid && operatorPrecedenceCmp(part.precedence, OperatorPrecedence.Member) < 0) {
          newCode.push(ch("("));
          newCode.add(slice(file, span));
          newCode.push(ch(")"));
          break;
        }
        const textSpan = text.value;
        newCode.add(slice(file, textSpan));
        break;
      }
      case PartTextKind.Computed: {
        const span = text.value;
        newCode.push(ch("["));
        newCode.add(slice(file, span));
        newCode.push(ch("]"));
        break;
      }
      case PartTextKind.Call: {
        const { typeArguments, arguments_ } = text;
        newCode.add(typeArguments !== null ? slice(file, typeArguments) : NOTHING);
        newCode.add(slice(file, arguments_));
        break;
      }
    }
  }
  if (chain.length === 0) return null;
  const lastOperand = chain[chain.length - 1];
  const kind = lastOperand.node.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { op, left, right } = kind;
    if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma)) {
      // Keep the comparison at the end: `x && x.a != null`, `x && typeof x.a !== 'undefined'`
      let tested: Expr;
      let other: Expr;
      if (lastOperand.isYoda) {
        tested = right;
        other = left;
      } else {
        tested = left;
        other = right;
      }
      const testedCode = pinned(new Buf());
      const operator = unaryOperator(tested);
      if (operator !== null) {
        testedCode.addText(operator);
        testedCode.push(ch(" "));
      }
      testedCode.add(newCode.bytes());
      let left2: Bytes;
      let right2: Bytes;
      if (lastOperand.isYoda) {
        left2 = other.text();
        right2 = testedCode.bytes();
      } else {
        left2 = testedCode.bytes();
        right2 = other.text();
      }
      return concat(left2, letters(" "), bytesNear(binOpText(op)), letters(" "), right2);
    }
  }
  if (lastOperand.comparisonType === NullishComparisonType.NotBoolean) {
    newCode.insert(0, ch("!"));
    return newCode;
  }
  return newCode;
}

/** Converts `offset` to an index into ESLint's text. */
function indexOf(file: File, offset: u32): u32 {
  const start = hasBom(file) ? 3 : 0;
  return wtf8LenUtf16(slice(file, Span.new(start, offset)));
}

/** Replaces `reportRange`, which is inside `node`, with `newCode`. */
function fixChain(fixer: File, node: Span, reportRange: Span, newCode: Pinned<Buf>): Fix {
  let unclosedParens: i32 = 0;
  const iterator = pinned(tokensIn(fixer, reportRange));
  for (let token = iterator.next(); token !== null; token = iterator.next()) {
    if (token.isPunctuator("(")) unclosedParens = (unclosedParens + 1) | 0;
    else if (token.isPunctuator(")")) unclosedParens = (unclosedParens - 1) | 0;
  }
  if (unclosedParens <= 0 || reportRange.end >= node.end) return fixerReplace<Span, Pinned<Buf>>(fixer, reportRange, newCode);
  let openParensOutsideRange: usize = 0;
  const unmatchedCloseParens = pinned(new Vec<u32>(64));
  const iterator2 = pinned(tokensIn(fixer, Span.new(reportRange.end, node.end)));
  for (let token = iterator2.next(); token !== null; token = iterator2.next()) {
    if (token.isPunctuator("(")) {
      openParensOutsideRange++;
    } else if (token.isPunctuator(")")) {
      if (openParensOutsideRange >= 1) {
        const rest = openParensOutsideRange - 1;
        openParensOutsideRange = rest;
      } else {
        unmatchedCloseParens.push(token.raw.start);
      }
    }
  }
  // Like upstream, this uses indices into the whole text as indices into the node's text, and drops the part of the
  // node before the range.
  const leftCode = pinned(Buf.of(slice(fixer, node)));
  const all = unmatchedCloseParens.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const paren = all[i];
    const index = indexOf(fixer, paren);
    const from = wtf8OffsetOfUtf16Index(leftCode.bytes(), index);
    const to = wtf8OffsetOfUtf16Index(leftCode.bytes(), (index + 1) >>> 0);
    leftCode.cut(from, to);
  }
  const rest = wtf8OffsetOfUtf16Index(leftCode.bytes(), indexOf(fixer, reportRange.end));
  newCode.add(rest <= leftCode.length ? cut(leftCode.room, rest, leftCode.length) : NOTHING);
  return fixerReplace<Span, Pinned<Buf>>(fixer, node, newCode);
}

/** The operands that may become one optional chain. */
class SubChain implements Value {
  constructor(
    /** `subChain.flat()` */
    readonly operands: Inline<Pinned<Vec<ValidOperand>>>,
    /** `subChain.length`: `x !== null && x !== undefined` at the start counts as one. */
    public len: usize,
    public lastChain: ValidOperand | null,
  ) {}

  static default(): SubChain {
    return new SubChain(new Vec<ValidOperand>(256), 0, null);
  }

  push(this: Pinned<SubChain>, operand: ValidOperand): void {
    "use inline";
    this.operands.push(operand);
    this.len++;
  }
}

/** True if `node`'s type includes `null` or `undefined`. */
function isMaybeNullish(node: Expr): boolean {
  const iterator = pinned(unionConstituents(node.ty()).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, NULLISH_FLAGS)) {
      found = true;
      break;
    }
  }
  return found;
}
