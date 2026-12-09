"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { type Aim, ToRef, aim, aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Expr, ExprKindTag, OfExprExpr, getIndexOfExprKind, getNameOfExprKind, getObjOfExprKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { objectBool, objectBoolOr, objectObject, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { type Tokens, commentsAfter as tokensCommentsAfter, commentsBefore } from "../../tokens/index.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import { TsNode } from "../../types/node.ts";
import {
  CompilerOption,
  intersectionConstituents,
  isStrictCompilerOptionEnabled,
  isTypeFlagSet,
  typeConstituents,
} from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isNullableType } from "../../types/utils/predicates.ts";
import { getTypeFlags } from "../../types/utils/type-flag-utils.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isNullLiteral } from "../../utils/ast-utils.ts";
import { findVariable } from "../../utils/eslint-utils/find-variable.ts";
import { isParenthesized } from "../../utils/eslint-utils/is-parenthesized.ts";
import { isSequenceRoot } from "../../utils/estree-compat.ts";
import {
  getTextWithParentheses,
  isConditionalTest,
  isNodeEqual,
  isUndefinedIdentifier,
  reportAtLineZero,
} from "../../utils/ts-utils/nodes.ts";
import { OPERATOR_PRECEDENCE_COALESCE, getOperatorPrecedenceForNode, getWrappedCode } from "../../utils/ts-utils/precedence.ts";
import { isLogicalOrOperator } from "../../utils/ts-utils/predicates.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { query } from "../../../model/lint/ast.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using the nullish coalescing operator instead of logical assignments or chaining. */
export class PreferNullishCoalescing implements Value {
  constructor(
    readonly allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing: boolean,
    readonly ignoreBooleanCoercion: boolean,
    readonly ignoreConditionalTests: boolean,
    readonly ignoreIfStatements: boolean,
    readonly ignoreMixedLogicalExpressions: boolean,
    /** `ignorePrimitives`, as the flags of the types to ignore. */
    readonly ignorableFlags: TypeFlags,
    readonly ignoreTernaryTests: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-nullish-coalescing", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign, ExprTag.Binary, ExprTag.Cond]).withStmts([StmtTag.If]).finish();
  }

  /** True if a type that's tested for truthiness can be converted to a nullishness check. */
  isTypeEligibleForPreferNullish(ty: Type): boolean {
    // tsgolint doesn't treat `void` as nullable.
    const isNullable = ty.file.language.isOxlint
      ? (getTypeFlags(ty) & (TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN | TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED)) !== 0
      : isNullableType(ty);
    if (!isNullable || ty.isUnresolved()) return false;
    if (this.ignorableFlags === 0) return true;
    // A value of type `any` or `unknown` could be any primitive.
    if (isTypeFlagSet(ty, TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN)) return false;
    const iterator = pinned(typeConstituents(ty).iter());
    let found: boolean = false;
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      const iterator2 = pinned(intersectionConstituents(t).iter());
      let holds: boolean = false;
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
        if (isTypeFlagSet(next, this.ignorableFlags)) {
          holds = true;
          break;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return !found;
  }

  /**
   * True if a construct that uses the truthiness of `testNode` can be converted: it's in a permitted position and
   * the tested type is eligible.
   *
   * `node` is the `a || b`, `a ||= b` or `a ? a : b` to convert, or `null` for an `if` statement, whose position
   * never matters.
   */
  isTruthinessCheckEligibleForPreferNullish(node: Expr | null, testNode: Expr, walks: Pinned<Walks>): boolean {
    if (node !== null) {
      if (this.ignoreConditionalTests && askOutermost(node, walks.conditionalTests, isConditionalTest)) return false;
      // In tsgolint the parent of a parenthesized node isn't the call.
      if (this.ignoreBooleanCoercion && askOutermost(node, walks.booleanContexts, isBooleanConstructorContext)) {
        let kind = node.kind().kind === ExprKindTag.Cond;
        if (kind) {
          const parent = node.parent();
          kind = parent.kind === NodeKind.Expr && parent.value.kind().kind === ExprKindTag.Call;
        }
        if (!(kind && !(node.isParenthesized() && node.file.language.isOxlint))) return false;
      }
    }
    return this.isTypeEligibleForPreferNullish(testNode.ty());
  }

  /** `left` and `right` are `node`'s operands. */
  checkAndFixWithPreferNullishOverOr(
    cx: Pinned<Cx<PreferNullishCoalescing, Pinned<Walks>>>,
    given: [Expr, Expr, Expr],
    description: string,
    equals: string,
  ): void {
    const [node, left, right] = given;
    if (this.ignoreMixedLogicalExpressions && isInMixedLogicalExpression([node, left, right], cx.state.mixed)) return;
    if (!this.isTruthinessCheckEligibleForPreferNullish(node, left, cx.state)) return;
    const barBarOperator = node.operatorSpan();
    if (barBarOperator === null) return;
    const gone = pinned(
      cx
        .report(barBarOperator, PREFER_NULLISH_OVER_OR)
        .data("description", description)
        .data("equals", equals)
        .suggestWith(SUGGEST_NULLISH, [["equals", bytesNear(equals)]], fixer => {
          const fixes = pinned(new Vec<Pinned<Fix>>());
          // Parentheses are nodes in tsgolint.
          const isOxlint = fixer.language.isOxlint;
          const expr = nodeAsExpr(node.parent());
          const isInLogicalOr = expr !== null && isLogicalOrOperator(expr) && !(isOxlint && node.isParenthesized());
          if (isInLogicalOr) {
            // `&&` and `??` can't be mixed without parentheses.
            const kind = left.kind();
            let fix: Pinned<Fix>;
            if (
              kind.kind === ExprKindTag.Binary &&
              (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) &&
              !isLogicalOrOperator(kind.left) &&
              !(isOxlint && left.isParenthesized())
            ) {
              const rightOfLeft = kind.right;
              fix = fixerInsertBefore(fixer, rightOfLeft, "(");
            } else if (isOxlint) {
              fix = fixerInsertBefore(fixer, left.outerSpan(), "(");
            } else {
              fix = fixerInsertBefore(fixer, left, "(");
            }
            fixes.push(fix);
            fixes.push(pinned(fixerInsertAfter(fixer, right, ")")));
          }
          // tsgolint also parenthesizes an operand that's a logical expression.
          const all: Lasting<[Expr, boolean][]> = [
            [left, !isInLogicalOr],
            [right, true],
          ];
          for (const [it, isChecked] of all) {
            if (isOxlint && isChecked && equals === "" && !it.isParenthesized()) {
              const binaryOp = it.binaryOp();
              if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish))
                fixes.pushAll(pinned(fixerInsertBefore(fixer, it, "(")), pinned(fixerInsertAfter(fixer, it, ")")));
            }
          }
          fixes.push(pinned(fixerReplace(fixer, barBarOperator, ["??", equals].join(""))));
          return fixes;
        }),
    );
    gone.drop();
  }

  /**
   * Returns the left operand of the `??` that can replace a conditional expression or an `if` statement, or `null`
   * if there's no such replacement.
   *
   * `node` is as in `isTruthinessCheckEligibleForPreferNullish`, and `test` is its test.
   */
  getNullishCoalescingLeftNode(
    node: Expr | null,
    test: Expr,
    nonNullishNode: Expr,
    nodesInsideTestExpression: Pinned<Vec<Expr>>,
    operator: NullishCheckOperator,
    walks: Pinned<Walks>,
  ): Expr | null {
    if (nodesInsideTestExpression.length === 0) {
      const kind = test.kind();
      const nullishCoalescingLeftNode = operator === NullishCheckOperator.Not && kind.kind === ExprKindTag.Unary ? kind.operand : test;
      const isFixable =
        areNodesSimilarMemberAccess(nullishCoalescingLeftNode, nonNullishNode) &&
        this.isTruthinessCheckEligibleForPreferNullish(node, nullishCoalescingLeftNode, walks);
      return isFixable ? nullishCoalescingLeftNode : null;
    }
    let nullishCoalescingLeftNode: Expr | null = null;
    let hasNullCheck: boolean = false;
    let hasUndefinedCheck: boolean = false;
    // The test may only contain `null`, `undefined` and the identifier.
    for (const testNode of nodesInsideTestExpression.all()) {
      if (isNullLiteral(testNode)) {
        hasNullCheck = true;
      } else if (isUndefinedIdentifier(testNode)) {
        hasUndefinedCheck = true;
      } else if (areNodesSimilarMemberAccess(testNode, nonNullishNode)) {
        // The first one has at least the optional chaining operators the others need:
        // `a?.b?.c !== undefined && a.b.c !== null ? a.b.c : 'foo'`.
        if (nullishCoalescingLeftNode === null) nullishCoalescingLeftNode = testNode;
      } else {
        return null;
      }
    }
    if (nullishCoalescingLeftNode === null) return null;
    let isFixable: boolean;
    if (hasUndefinedCheck === hasNullCheck) {
      // Both are checked, or neither.
      isFixable = hasUndefinedCheck;
    } else {
      if (operator === NullishCheckOperator.EqEq || operator === NullishCheckOperator.NotEq) {
        isFixable = true;
      } else {
        // For an `if`, tsgolint uses the type of the assignment target at the assignment.
        const isAssignedTo = node === null && test.file.language.isOxlint;
        const checkedNode = isAssignedTo ? nonNullishNode : nullishCoalescingLeftNode;
        const flags = getTypeFlags(checkedNode.ty());
        if ((flags & (TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN)) !== 0) isFixable = false;
        else if (hasUndefinedCheck && (flags & TYPE_FLAGS_NULL) === 0) isFixable = true;
        else isFixable = hasNullCheck && (flags & TYPE_FLAGS_UNDEFINED) === 0;
      }
    }
    return isFixable ? nullishCoalescingLeftNode : null;
  }

  checkConditionalExpression(node: Expr, cx: Pinned<Cx<PreferNullishCoalescing, Pinned<Walks>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Cond) return;
    const { test, yes, no } = kind;
    const operatorAndNodesInsideTestExpression = getOperatorAndNodesInsideTestExpression(test);
    if (operatorAndNodesInsideTestExpression[1] === null) return;
    const nodesInsideTestExpression = operatorAndNodesInsideTestExpression[0];
    const operator = operatorAndNodesInsideTestExpression[1];
    let nonNullishBranch: Expr;
    let nullishBranch: Expr;
    if (operator === NullishCheckOperator.Truthy || operator === NullishCheckOperator.NotEq || operator === NullishCheckOperator.NotEqEq) {
      nonNullishBranch = yes;
      nullishBranch = no;
    } else {
      nonNullishBranch = no;
      nullishBranch = yes;
    }
    const nullishBranch2 = nullishBranch;
    const nullishCoalescingLeftNode = this.getNullishCoalescingLeftNode(
      node,
      test,
      nonNullishBranch,
      nodesInsideTestExpression,
      operator,
      cx.state,
    );
    if (nullishCoalescingLeftNode === null) return;
    const gone = pinned(
      cx
        .report(node, PREFER_NULLISH_OVER_TERNARY)
        .data("equals", "")
        .suggestWith(SUGGEST_NULLISH, [["equals", NOTHING]], (fixer: File): Pinned<Fix> => {
          const nullishBranchText = getTextWithParentheses(nullishBranch2);
          const parenthesized = isParenthesized(nullishBranch2);
          const rightOperandReplacement: Cow<Bytes, Pinned<Buf>> = parenthesized
            ? { kind: CowKind.Borrowed, value: nullishBranchText }
            : getWrappedCode(nullishBranchText, getOperatorPrecedenceForNode(nullishBranch2), OPERATOR_PRECEDENCE_COALESCE);
          const leftOperand: Bytes = getTextWithParentheses(nullishCoalescingLeftNode);
          return fixerReplace<Expr, Pinned<Buf>>(fixer, node, concat(leftOperand, letters(" ?? "), cowDeref_U8s(rightOperandReplacement)));
        }),
    );
    gone.drop();
  }

  checkIfStatement(node: Stmt, cx: Pinned<Cx<PreferNullishCoalescing, Pinned<Walks>>>): void {
    const kind = node.kind();
    if (!(kind.kind === StmtKindTag.If && kind.no === null)) return;
    const { test, yes: consequent } = kind;
    const consequentKind = consequent.kind();
    let statement: Stmt;
    let isConsequentNodeBlockStatement: boolean;
    if (consequentKind.kind === StmtKindTag.Block) {
      const body = consequentKind.value;
      const only = body.first(Stmt);
      const len = body.getLen(Stmt);
      if (only !== null && len === 1) {
        statement = only;
        isConsequentNodeBlockStatement = true;
      } else {
        return;
      }
    } else {
      statement = consequent;
      isConsequentNodeBlockStatement = false;
    }
    const statement2 = statement;
    const isConsequentNodeBlockStatement2 = isConsequentNodeBlockStatement;
    const kind2 = statement2.kind();
    if (kind2.kind !== StmtKindTag.Expr) return;
    const assignmentExpression = kind2.value;
    const assignmentExpressionKind = assignmentExpression.kind();
    if (assignmentExpressionKind.kind !== ExprKindTag.Assign) return;
    const { target: nullishCoalescingLeftNode, value: nullishCoalescingRightNode } = assignmentExpressionKind;
    if (!isMemberAccessLike(nullishCoalescingLeftNode)) return;
    const operatorAndNodesInsideTestExpression = getOperatorAndNodesInsideTestExpression(test);
    if (!(
      operatorAndNodesInsideTestExpression[1] !== null &&
      (operatorAndNodesInsideTestExpression[1] === NullishCheckOperator.Not ||
        operatorAndNodesInsideTestExpression[1] === NullishCheckOperator.EqEq ||
        operatorAndNodesInsideTestExpression[1] === NullishCheckOperator.EqEqEq)
    ))
      return;
    const nodesInsideTestExpression = operatorAndNodesInsideTestExpression[0];
    const operator = operatorAndNodesInsideTestExpression[1];
    const isFixable =
      this.getNullishCoalescingLeftNode(null, test, nullishCoalescingLeftNode, nodesInsideTestExpression, operator, cx.state) !== null;
    if (!isFixable) return;
    const gone = pinned(
      cx
        .report(node, PREFER_NULLISH_OVER_ASSIGNMENT)
        .data("equals", "=")
        .suggestWith(SUGGEST_NULLISH, [["equals", letters("=")]], (fixer: File): Pinned<Fix> => {
          const separator = isConsequentNodeBlockStatement2 ? 10 : ch(" ");
          // tsgolint keeps the source text from the first comment before the assignment on, and drops everything
          // after it.
          const isOxlint = fixer.language.isOxlint;
          const first = commentsBefore(fixer, assignmentExpression).next();
          const text =
            first !== null && isOxlint
              ? pinned(Buf.of(slice(fixer, Span.before(first.raw.start, assignmentExpression.span()))))
              : pinned(formatComments(pinned(commentsBefore(fixer, assignmentExpression)), separator));
          text.add(getTextWithParentheses(nullishCoalescingLeftNode));
          text.addShort(0x203d3f3f20n, 5);
          text.add(getTextWithParentheses(nullishCoalescingRightNode));
          text.push(ch(";"));
          if (isConsequentNodeBlockStatement2 && !isOxlint) {
            const commentsAfter = pinned(formatComments(pinned(tokensCommentsAfter(fixer, statement2)), 10));
            if ((commentsAfter.length > 0 ? commentsAfter.pop() : null) !== null) {
              text.push(ch(" "));
              text.add(commentsAfter.bytes());
            }
          }
          return fixerReplace<Stmt, Pinned<Buf>>(fixer, node, text);
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): PreferNullishCoalescing {
    const options2 = optionsObject(options, 0);
    const ignoresAllPrimitives = objectBool(options2, "ignorePrimitives") === true;
    const ignorePrimitives = objectObject(options2, "ignorePrimitives");
    let ignorableFlags: TypeFlags = 0;
    const all: Lasting<[string, u32][]> = [
      ["bigint", TYPE_FLAGS_BIG_INT_LIKE],
      ["boolean", TYPE_FLAGS_BOOLEAN_LIKE],
      ["number", TYPE_FLAGS_NUMBER_LIKE],
      ["string", TYPE_FLAGS_STRING_LIKE],
    ];
    for (const [primitive, flags] of all) {
      if (ignoresAllPrimitives || objectBoolOr(ignorePrimitives, primitive, false)) ignorableFlags = (ignorableFlags | flags) >>> 0;
    }
    return new PreferNullishCoalescing(
      /* allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing */ objectBoolOr(
        options2,
        "allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing",
        false,
      ),
      /* ignoreBooleanCoercion */ objectBoolOr(options2, "ignoreBooleanCoercion", false),
      /* ignoreConditionalTests */ objectBoolOr(options2, "ignoreConditionalTests", true),
      /* ignoreIfStatements */ objectBoolOr(options2, "ignoreIfStatements", false),
      /* ignoreMixedLogicalExpressions */ objectBoolOr(options2, "ignoreMixedLogicalExpressions", false),
      ignorableFlags,
      /* ignoreTernaryTests */ objectBoolOr(options2, "ignoreTernaryTests", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Assign, ExprTag.Binary]);
    const compilerOptions = typesCompilerOptions(file);
    if (
      !isStrictCompilerOptionEnabled(compilerOptions, CompilerOption.StrictNullChecks) &&
      !this.allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing
    )
      on = on.finish();
    if (!this.ignoreTernaryTests) on = on.withExprs([ExprTag.Cond]);
    if (!this.ignoreIfStatements) on = on.withStmts([StmtTag.If]);
    return on.copy();
  }

  start(given: File): Pinned<Walks> | null {
    return Walks.default();
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferNullishCoalescing, Pinned<Walks>>>): void {
    switch (node.tag()) {
      case ExprTag.Assign: {
        const kind = node.kind();
        if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.Or) {
          this.checkAndFixWithPreferNullishOverOr(cx, [node, kind.target, kind.value], "assignment", "=");
          return;
        }
        return;
      }
      case ExprTag.Binary: {
        const kind = node.kind();
        if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or) {
          this.checkAndFixWithPreferNullishOverOr(cx, [node, kind.left, kind.right], "or", "");
          return;
        }
        return;
      }
      case ExprTag.Cond:
        this.checkConditionalExpression(node, cx);
        return;
      default:
        return;
    }
  }

  onStmt(node: Stmt, cx: Pinned<Cx<PreferNullishCoalescing, Pinned<Walks>>>): void {
    this.checkIfStatement(node, cx);
  }

  finish(cx: Pinned<Cx<PreferNullishCoalescing, Pinned<Walks>>>): void {
    reportAtLineZero(cx, NO_STRICT_NULL_CHECK);
  }
}

const NO_STRICT_NULL_CHECK: Message = Message.new(
  "noStrictNullCheck",
  "This rule requires the `strictNullChecks` compiler option to be turned on to function correctly.",
);

const PREFER_NULLISH_OVER_ASSIGNMENT: Message = Message.new(
  "preferNullishOverAssignment",
  "Prefer using nullish coalescing operator (`??{{ equals }}`) instead of an assignment expression, as it is simpler to read.",
);

const PREFER_NULLISH_OVER_OR: Message = Message.new(
  "preferNullishOverOr",
  "Prefer using nullish coalescing operator (`??{{ equals }}`) instead of a logical {{ description }} (`||{{ equals }}`), as it is a safer operator.",
);

const PREFER_NULLISH_OVER_TERNARY: Message = Message.new(
  "preferNullishOverTernary",
  "Prefer using nullish coalescing operator (`??{{ equals }}`) instead of a ternary expression, as it is simpler to read.",
);

const SUGGEST_NULLISH: Message = Message.new("suggestNullish", "Fix to nullish coalescing operator (`??{{ equals }}`).");

/** How a test checks for `null` and `undefined`. */
const enum NullishCheckOperator {
  /** `a` */
  Truthy,
  /** `!a` */
  Not,
  NotEq,
  NotEqEq,
  EqEq,
  EqEqEq,
}

/** A `ChainExpression`, an `Identifier` or a `MemberExpression`. */
function isMemberAccessLike(node: Expr): boolean {
  if (node.isChainRoot()) return true;
  const kind = node.kind();
  return kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index;
}

function isNullLiteralOrUndefinedIdentifier(node: Expr): boolean {
  "use inline";
  return isNullLiteral(node) || isUndefinedIdentifier(node);
}

/** The operator and operands of a `BinaryExpression`. A `LogicalExpression` or a `SequenceExpression` isn't one. */
function asBinaryExpression(node: Expr): [BinOp, Expr, Expr] | null {
  const kind = node.kind();
  if (
    kind.kind === ExprKindTag.Binary &&
    (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.Comma)
  )
    return null;
  if (kind.kind === ExprKindTag.Binary) return [kind.op, kind.left, kind.right];
  return null;
}

function isBuiltInBooleanCall(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const expression = node.value;
  const kind = expression.kind();
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  // tsgolint doesn't treat a parenthesized callee as an identifier.
  let holds: boolean =
    call.callee().isIdent("Boolean") &&
    !(call.callee().isParenthesized() && expression.file.language.isOxlint) &&
    !call.args().isEmpty(Expr);
  if (holds) {
    if (expression.file.language.isOxlint) {
      // tsgolint requires every declaration of the callee's symbol to be in a declaration file.
      const callSymbol = call.callee().tsSymbol();
      if (callSymbol !== null) {
        const file = callSymbol.file;
        const declarations = query(file, q => q.declarations(callSymbol.id));
        holds = declarations.every(x => TsNode.of(file, x).getSourceFile().isDeclarationFile());
      } else {
        holds = true;
      }
    } else {
      holds = findVariable(nodeScope(node), "Boolean") === null;
    }
  }
  return holds;
}

/** typescript-go's `IsLogicalExpression`: a `&&`, `||` or `??` behind any number of `!`. */
function isLogicalExpression(node: Expr): boolean {
  for (;;) {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not)) break;
    node = kind.operand;
  }
  const binaryOp = node.binaryOp();
  if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish)) return true;
  return false;
}

function isBooleanConstructorContext(node: Expr): boolean {
  const isOxlint = node.file.language.isOxlint;
  for (;;) {
    const parent = node.parent();
    if (parent.kind !== NodeKind.Expr) return false;
    const expression = parent.value;
    const kind = expression.kind();
    let defersToParent: boolean;
    switch (kind.kind) {
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          defersToParent = true;
          break;
        }
        if (kind.op === BinOp.Comma) {
          defersToParent = kind.right.eq2(node) && isSequenceRoot(expression);
          break;
        }
        defersToParent = false;
        break;
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        defersToParent = yes.eq2(node) || no.eq2(node);
        break;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) {
          // tsgolint calls `ast.IsLogicalExpression` on the parent, which looks through `!`.
          defersToParent = isOxlint && isLogicalExpression(expression);
          break;
        }
        defersToParent = false;
        break;
      default:
        defersToParent = false;
    }
    if (!defersToParent) return isBuiltInBooleanCall(parent);
    node = expression;
  }
}

/** True if `isConditionalTest` and `isBooleanConstructorContext` return the same for `at` as for `parent`. */
function defersToParent(at: Node, parent: Node): boolean {
  if (!(at.kind === NodeKind.Expr && parent.kind === NodeKind.Expr)) return false;
  const at2 = at.value;
  const parent2 = parent.value;
  const kind = parent2.kind();
  if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) return true;
  if (kind.kind === ExprKindTag.Cond) return !kind.test.eq2(at2);
  return false;
}

/**
 * Returns `ask(node)`, where `ask` is one of those two functions. It calls `ask` on the outermost expression that has
 * the same answer and caches the result, because walking up from each link of `a || a || ..` takes quadratic time.
 */
function askOutermost(node: Expr, known: Pinned<AncestorMemo<boolean>>, ask: (a: Expr) => boolean): boolean {
  const decide = (at: Node, parent: Node): boolean | null => {
    if (at.kind === NodeKind.Expr) {
      const at2 = at.value;
      if (!at2.withJsdocCast().eq2(at2)) return false;
    }
    if (defersToParent(at, parent)) return null;
    if (at.kind === NodeKind.Expr) return ask(at.value);
    return false;
  };
  return known.find({ kind: NodeKind.Expr, value: node }, decide) ?? false;
}

/**
 * Cached `isMixedLogicalExpression`. The answer is the same for every `||` in a chain of nested `||` operands, so
 * it's computed once, for the outermost one.
 */
function isInMixedLogicalExpression(given: [Expr, Expr, Expr], known: Pinned<AncestorMemo<boolean>>): boolean {
  const [node, left, right] = given;
  if (!isLogicalOrOperator(node)) return isMixedLogicalExpression(node, left, right);
  const decide = (at: Node, parent: Node): boolean | null => {
    if (at.kind === NodeKind.Expr && parent.kind === NodeKind.Expr) {
      const at2 = at.value;
      const parent2 = parent.value;
      if (at2.withJsdocCast().eq2(at2) && isLogicalOrOperator(parent2)) return null;
    }
    if (at.kind === NodeKind.Expr) {
      const at2 = at.value;
      const kind = at2.kind();
      if (kind.kind === ExprKindTag.Binary) return isMixedLogicalExpression(at2, kind.left, kind.right);
      return false;
    }
    return false;
  };
  return known.find({ kind: NodeKind.Expr, value: node }, decide) ?? false;
}

/** Cached results of walking up from earlier nodes. */
export class Walks implements Value {
  constructor(
    /** `isConditionalTest` */
    readonly conditionalTests: Inline<Pinned<AncestorMemo<boolean>>>,
    /** `isBooleanConstructorContext` */
    readonly booleanContexts: Inline<Pinned<AncestorMemo<boolean>>>,
    /** `isInMixedLogicalExpression` */
    readonly mixed: Inline<Pinned<AncestorMemo<boolean>>>,
  ) {}

  moved(): Walks {
    return new Walks(this.conditionalTests.moved(), this.booleanContexts.moved(), this.mixed.moved());
  }

  static default(): Walks {
    "use inline";
    return new Walks(AncestorMemo.default(), AncestorMemo.default(), AncestorMemo.default());
  }
}

/** `left` and `right` are the operands of `node`, which is an `a || b` or an `a ||= b`. */
function isMixedLogicalExpression(node: Expr, left: Expr, right: Expr): boolean {
  const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
  const queue = pinned(new Vec<Expr>());
  // In tsgolint the parent of an `a ||= b` operand is a `ParenthesizedExpression`, which isn't a logical expression,
  // so tsgolint only searches below the `||=`.
  if (isLogicalOrOperator(node) || !node.file.language.isOxlint) {
    const expr = nodeAsExpr(node.parent());
    if (expr !== null && node.withJsdocCast().eq2(node)) queue.push(expr);
  }
  queue.pushAll(left.withJsdocCast(), right.withJsdocCast());
  let next: usize = 0;
  for (;;) {
    if (next >= queue.length) break;
    const current = queue.room[next];
    next++;
    if (!seen.insert(current)) continue;
    const kind = current.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) return true;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or) {
      const { left, right } = kind;
      // Also search the operands, to catch `a || b || c && d`.
      const expr = nodeAsExpr(current.parent());
      if (expr !== null && current.withJsdocCast().eq2(current)) queue.push(expr);
      queue.pushAll(left.withJsdocCast(), right.withJsdocCast());
    }
  }
  return false;
}

/**
 * True if two nodes access the same members in the same order, ignoring optional chaining: `a.b.c`, `a?.b.c`,
 * `a.b?.c`, `(a?.b).c` and `(a.b)?.c` are similar.
 */
function areNodesSimilarMemberAccess(a: Expr, b: Expr): boolean {
  if (a.file.language.isOxlint) return tsgolintAreNodesSimilarMemberAccess(a, b);
  for (;;) {
    const next = a.withJsdocCast();
    const nextWithJsdocCast = b.withJsdocCast();
    a = next;
    b = nextWithJsdocCast;
    const kind = a.kind();
    const kind2 = b.kind();
    let lhs: Expr;
    let lhs2: Expr;
    if (kind.kind === ExprKindTag.Dot && kind2.kind === ExprKindTag.Dot) {
      const { obj: a, name } = kind;
      const { obj: b, name: other } = kind2;
      if (startsWithText(name.bytes(), "#") || startsWithText(other.bytes(), "#") || !name.name.eq2(other.name)) return false;
      lhs = a;
      lhs2 = b;
    } else if (kind.kind === ExprKindTag.Index && kind2.kind === ExprKindTag.Index) {
      const { obj: a, index } = kind;
      const b = kind2.obj;
      if (!isNodeEqual(index, kind2.index)) return false;
      lhs = a;
      lhs2 = b;
    } else if (
      (kind.kind === ExprKindTag.Dot && kind2.kind === ExprKindTag.Index) ||
      (kind.kind === ExprKindTag.Index && kind2.kind === ExprKindTag.Dot)
    ) {
      const a = getObjOfExprKind(kind);
      const name =
        kind.kind === ExprKindTag.Dot && kind2.kind === ExprKindTag.Index
          ? getNameOfExprKind(kind)
          : kind.kind === ExprKindTag.Index && kind2.kind === ExprKindTag.Dot
            ? getNameOfExprKind(kind2)
            : unreachable();
      const b = getObjOfExprKind(kind2);
      const index =
        kind.kind === ExprKindTag.Dot && kind2.kind === ExprKindTag.Index
          ? getIndexOfExprKind(kind2)
          : kind.kind === ExprKindTag.Index && kind2.kind === ExprKindTag.Dot
            ? getIndexOfExprKind(kind)
            : unreachable();
      if (startsWithText(name.bytes(), "#") || index.asString()?.eq2(name.name) !== true) return false;
      lhs = a;
      lhs2 = b;
    } else {
      return isNodeEqual(a, b);
    }
    a = lhs;
    b = lhs2;
  }
}

/** tsgolint's `getPropertyNameFromAccess`: the name of `a.b`, `a.#b`, `a['b']` and ``a`b```. Empty for anything else. */
function tsgolintGetPropertyNameFromAccess(node: Expr): Bytes {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) return kind.name.bytes();
  if (kind.kind === ExprKindTag.Index) {
    const index = kind.index;
    if (!index.isParenthesized()) {
      const kind = index.kind();
      if (kind.kind === ExprKindTag.String) return kind.value.bytes();
      if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        const value = template.asStatic();
        if (value !== null) return value.bytes();
        return NOTHING;
      }
      return NOTHING;
    }
  }
  return NOTHING;
}

/**
 * tsgolint's `isNodeEqual` for two nodes, not counting the parentheses around them. Inside them, a parenthesized node
 * never equals anything, and neither do two `a.#b`, two `true` or two `a!`. `a?.b` equals `a.b`, and `a.b` doesn't
 * equal `a[b]`.
 */
function tsgolintIsNodeEqual(a: Expr, b: Expr): boolean {
  for (;;) {
    const kind = a.kind();
    const kind2 = b.kind();
    let lhs: Expr;
    let lhs2: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.This:
          if (kind2.kind === ExprKindTag.This) return true;
          break;
        case ExprKindTag.Null:
          if (kind2.kind === ExprKindTag.Null) return true;
          break;
        case ExprKindTag.Ident:
          if (kind2.kind === ExprKindTag.Ident) return kind.value.eq2(kind2.value);
          break;
        case ExprKindTag.String:
          if (kind2.kind === ExprKindTag.String) return kind.value.eq2(kind2.value);
          break;
        case ExprKindTag.BigInt:
          if (kind2.kind === ExprKindTag.BigInt) return kind.value.eq2(kind2.value);
          break;
        case ExprKindTag.Number:
          if (kind2.kind === ExprKindTag.Number) {
            const a = kind.value;
            const b = kind2.value;
            return a === b;
          }
          break;
        case ExprKindTag.Template:
          if (kind2.kind === ExprKindTag.Template) {
            const a = kind.value;
            const b = kind2.value;
            const a2 = a.asStatic();
            const b2 = b.asStatic();
            if (a2 !== null && b2 !== null && a2.eq2(b2)) return true;
            return false;
          }
          break;
        case ExprKindTag.Dot:
          if (kind2.kind === ExprKindTag.Dot) {
            const { obj: a, name } = kind;
            const { obj: b, name: other } = kind2;
            if (startsWithText(name.bytes(), "#") || !name.name.eq2(other.name)) return false;
            lhs = a;
            lhs2 = b;
            break matched;
          }
          break;
        case ExprKindTag.Index:
          if (kind2.kind === ExprKindTag.Index) {
            const { obj: a, index } = kind;
            const { obj: b, index: other } = kind2;
            if (index.isParenthesized() || other.isParenthesized() || !tsgolintIsNodeEqual(index, other)) return false;
            lhs = a;
            lhs2 = b;
            break matched;
          }
          break;
      }
      return false;
    }
    a = lhs;
    b = lhs2;
    if (a.isParenthesized() || b.isParenthesized()) return false;
  }
}

/**
 * tsgolint's `areNodesSimilarMemberAccess`. It strips one `!` from each node, compares accesses by name, and compares
 * those without a name with `tsgolintIsNodeEqual`.
 */
function tsgolintAreNodesSimilarMemberAccess(a: Expr, b: Expr): boolean {
  const a2: Gc<Ref<Expr>> = new Ref<Expr>(a);
  const b2: Gc<Ref<Expr>> = new Ref<Expr>(b);
  for (;;) {
    const next = a2.value.withJsdocCast();
    const nextWithJsdocCast = b2.value.withJsdocCast();
    a2.value = next;
    b2.value = nextWithJsdocCast;
    const all: Lasting<Aim<Expr>[]> = [new ToRef<Expr>(a2), new ToRef<Expr>(b2)];
    for (let i = 0; i < all.length; i++) {
      const node = all[i];
      const kind = aimed<Expr>(node).kind();
      if (kind.kind === ExprKindTag.NonNull) {
        const operand = kind.value;
        // Stripping one `!` from `a!!` or `(a)!` leaves a node that never equals anything.
        if (aimed<Expr>(node).nonNullCount() > 1 || operand.isParenthesized()) return false;
        aim<Expr>(node, operand);
      }
    }
    const kind = a2.value.kind();
    const kind2 = b2.value.kind();
    if (!(
      (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) &&
      (kind2.kind === ExprKindTag.Dot || kind2.kind === ExprKindTag.Index)
    ))
      return tsgolintIsNodeEqual(a2.value, b2.value);
    const aObject = kind.obj;
    const bObject = kind2.obj;
    const aName = tsgolintGetPropertyNameFromAccess(a2.value);
    const bName = tsgolintGetPropertyNameFromAccess(b2.value);
    const kind3 = a2.value.kind();
    const kind4 = b2.value.kind();
    if (aName.length !== 0 && bName.length !== 0) {
      if (!isSame(aName, bName)) return false;
    } else if (kind3.kind === ExprKindTag.Index && kind4.kind === ExprKindTag.Index) {
      const aIndex = kind3.index;
      const bIndex = kind4.index;
      if (!(!aIndex.isParenthesized() && !bIndex.isParenthesized() && tsgolintIsNodeEqual(aIndex, bIndex))) return false;
    } else if (kind3.kind === ExprKindTag.Dot && kind4.kind === ExprKindTag.Dot) {
      if (!isSame(aName, bName)) return false;
    } else {
      return false;
    }
    a2.value = aObject;
    b2.value = bObject;
  }
}

/** `test` is the test of a conditional expression or an `if` statement. */
function getOperatorAndNodesInsideTestExpression(test: Expr): [Pinned<Vec<Expr>>, NullishCheckOperator | null] {
  if (isMemberAccessLike(test)) return [new Vec<Expr>(64), NullishCheckOperator.Truthy];
  const kind = test.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) {
    if (isMemberAccessLike(kind.operand)) return [new Vec<Expr>(64), NullishCheckOperator.Not];
  }
  if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or)) {
    const logical = kind.op;
    const { left, right } = kind;
    // tsgolint doesn't treat a parenthesized operand as a comparison.
    if ((left.isParenthesized() || right.isParenthesized()) && test.file.language.isOxlint) return [new Vec<Expr>(64), null];
    const left2 = asBinaryExpression(left);
    const right2 = asBinaryExpression(right);
    if (!(left2 !== null && right2 !== null)) return [new Vec<Expr>(64), null];
    if (
      (isNullLiteralOrUndefinedIdentifier(left2[1]) && isNullLiteralOrUndefinedIdentifier(left2[2])) ||
      (isNullLiteralOrUndefinedIdentifier(right2[1]) && isNullLiteralOrUndefinedIdentifier(right2[2]))
    )
      return [new Vec<Expr>(64), null];
    let strict: BinOp;
    let loose: BinOp;
    let strictOperator: NullishCheckOperator;
    let looseOperator: NullishCheckOperator;
    if (logical === BinOp.Or) {
      strict = BinOp.EqEqEq;
      loose = BinOp.EqEq;
      strictOperator = NullishCheckOperator.EqEqEq;
      looseOperator = NullishCheckOperator.EqEq;
    } else {
      strict = BinOp.NotEqEq;
      loose = BinOp.NotEq;
      strictOperator = NullishCheckOperator.NotEqEq;
      looseOperator = NullishCheckOperator.NotEq;
    }
    const operator =
      left2[0] === strict && right2[0] === strict
        ? strictOperator
        : ((left2[0] === strict || right2[0] === strict) && (left2[0] === loose || right2[0] === loose)) ||
            (left2[0] === loose && right2[0] === loose)
          ? looseOperator
          : null;
    const exprs = pinned(new Vec<Expr>(64));
    exprs.push(left2[1]);
    exprs.push(left2[2]);
    exprs.push(right2[1]);
    exprs.push(right2[2]);
    return [exprs, operator];
  }
  const binaryExpression = asBinaryExpression(test);
  if (binaryExpression !== null) {
    const [op, left, right] = binaryExpression;
    let operator: NullishCheckOperator | null;
    switch (op) {
      case BinOp.EqEq:
        operator = NullishCheckOperator.EqEq;
        break;
      case BinOp.NotEq:
        operator = NullishCheckOperator.NotEq;
        break;
      case BinOp.EqEqEq:
        operator = NullishCheckOperator.EqEqEq;
        break;
      case BinOp.NotEqEq:
        operator = NullishCheckOperator.NotEqEq;
        break;
      default:
        operator = null;
    }
    const exprs = pinned(new Vec<Expr>(64));
    exprs.push(left);
    exprs.push(right);
    return [exprs, operator];
  }
  return [new Vec<Expr>(64), null];
}

/** Each comment's source text, followed by `separator`. */
function formatComments(comments: Pinned<Tokens>, separator: u8): Buf {
  const out = pinned(new Buf());
  const iterator = pinned(comments.copy());
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    out.add(comment.text());
    out.push(separator);
  }
  return out.moved();
}
