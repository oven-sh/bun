"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag, assignOpText, binOpText } from "../../ast/expr.ts";
import { nodeAsStmt, nodeEq } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { isSameMemberExpression } from "../../oxlint/same-expression.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { TokenKind, commentsIn, firstToken, skipTrivia, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  getBinaryOperatorPrecedence,
  getPrecedence,
  isLogicalExpression,
  isNullLiteral,
  isParenthesised,
  isReferenceToGlobalVariable,
  isSameReference as astUtilsIsSameReference,
} from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow logical assignment operator shorthand. */
export class LogicalAssignmentOperators implements Value {
  constructor(
    readonly isNever: boolean,
    readonly checkIf: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("logical-assignment-operators", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).withBinaries([BinOp.And, BinOp.Or, BinOp.Nullish]).withStmts([StmtTag.If]);
  }

  /** ESLint's `createConditionalFixer`. `fix` returns nothing if there are comments in the way. */
  static report(
    cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>,
    descriptor: Pinned<Descriptor>,
    fix: (a: File) => Pinned<Vec<Pinned<Fix>>>,
  ): void {
    const operator = assignOpText(descriptor.operator);
    const report = pinned(cx.report(descriptor.node, descriptor.message).data("operator", operator));
    let reportLives = true;
    try {
      if (descriptor.shouldBeFixed) {
        reportLives = false;
        report.fix(fix).drop();
        return;
      }
      reportLives = false;
      report.suggestWith(descriptor.suggestion, [["operator", bytesNear(operator)]], fix).drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  /** `"never"`: `a ||= b` */
  checkLogicalAssignment(assignment: Expr, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    "use noinline";
    const kind = assignment.kind();
    if (!(kind.kind === ExprKindTag.Assign && kind.op !== 255)) return;
    const op = kind.op as BinOp;
    const { target, value } = kind;
    if (!isLogical(op)) return;
    const descriptor = pinned(
      new Descriptor(
        /* node */ assignment.span(),
        /* message */ UNEXPECTED,
        /* suggestion */ SEPARATE,
        /* operator */ op,
        /* shouldBeFixed */ cannotBeGetter(target, cx.state),
      ),
    );
    LogicalAssignmentOperators.report(cx, descriptor, (fixer): Pinned<Vec<Pinned<Fix>>> => {
      const operatorToken = assignment.operatorSpan();
      if (operatorToken === null) return new Vec<Pinned<Fix>>();
      if (commentsIn(fixer, assignment).next() !== null) return new Vec<Pinned<Fix>>();
      const operator = bytesNear(binOpText(op));
      const fixes = pinned(
        vecOf<Pinned<Fix>>([
          pinned(fixerReplace(fixer, operatorToken, "=")),
          fixerInsertAfter<Span, Pinned<Buf>>(fixer, operatorToken, concat(letters(" "), target.text(), letters(" "), operator)),
        ]),
      );
      const hasLowerPrecedence = getPrecedence(value) <= getBinaryOperatorPrecedence(op);
      const isMixed = op === BinOp.Nullish && isLogicalExpression(value);
      if (!isParenthesised(value) && (hasLowerPrecedence || isMixed)) {
        fixes.push(pinned(fixerInsertBefore(fixer, value, "(")));
        fixes.push(pinned(fixerInsertAfter(fixer, value, ")")));
      }
      return fixes;
    });
  }

  /** `a = a || b` */
  checkAssignment(assignment: Expr, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    "use noinline";
    const assignOp = assignment.assignOp();
    const target = assignment.left();
    const value = assignment.right();
    if (!(assignOp !== undefined && assignOp === null && target !== null && value !== null)) return;
    const binaryOp = value.binaryOp();
    const op = binaryOp !== null && isLogical(binaryOp) ? binaryOp : null;
    const left = value.left();
    if (!(op !== null && left !== null)) return;
    let left2 = left;
    // Find the leftmost operand of consecutive expressions with the same operator, unless parentheses make the
    // evaluation order explicit, and the expression whose left side it is.
    let parent = value;
    while (!left2.isParenthesized()) {
      const kind = left2.kind();
      if (kind.kind !== ExprKindTag.Binary) break;
      const { op: inner, left: next } = kind;
      if (inner !== op) break;
      parent = left2;
      left2 = next;
    }
    if (!isSameReference(target, left2) || isAssignmentTarget(assignment)) return;
    const descriptor = pinned(
      new Descriptor(
        /* node */ assignment.span(),
        /* message */ ASSIGNMENT,
        /* suggestion */ USE_LOGICAL_OPERATOR,
        /* operator */ op,
        /* shouldBeFixed */ cannotBeGetter(target, cx.state),
      ),
    );
    LogicalAssignmentOperators.report(cx, descriptor, (fixer): Pinned<Vec<Pinned<Fix>>> => {
      const assignmentOperator = assignment.operatorSpan();
      const logicalOperator = parent.operatorSpan();
      if (!(assignmentOperator !== null && logicalOperator !== null)) return new Vec<Pinned<Fix>>();
      if (commentsIn(fixer, assignment).next() !== null) return new Vec<Pinned<Fix>>();
      const firstRightOperandToken = skipTrivia(fixer.hir.text, logicalOperator.end);
      return vecOf<Pinned<Fix>>([
        pinned(fixerInsertBefore(fixer, assignmentOperator, binOpText(op))),
        pinned(fixerRemove(fixer, Span.new(parent.span().start, firstRightOperandToken))),
      ]);
    });
  }

  /** `a || (a = b)` */
  checkLogical(logical: Expr, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    "use noinline";
    const op = logical.binaryOp();
    const left = logical.left();
    const right = logical.right();
    if (!(op !== null && left !== null && right !== null)) return;
    const assignment = stripTypeWrappersForOxlint(right);
    const assignOp = assignment.assignOp();
    const target = assignment.left();
    if (!(assignOp !== undefined && assignOp === null && target !== null)) return;
    if (!isReference(left) || !isSameReference(left, target)) return;
    const descriptor = pinned(
      new Descriptor(
        /* node */ logical.span(),
        /* message */ LOGICAL,
        /* suggestion */ CONVERT_LOGICAL,
        /* operator */ op,
        /* shouldBeFixed */ cannotBeGetter(left, cx.state) || accessesSingleProperty(left, cx.state),
      ),
    );
    LogicalAssignmentOperators.report(cx, descriptor, (fixer): Pinned<Vec<Pinned<Fix>>> => {
      const operatorToken = right.operatorSpan();
      if (operatorToken === null) return new Vec<Pinned<Fix>>();
      if (commentsIn(fixer, logical).next() !== null) return new Vec<Pinned<Fix>>();
      const fixes = pinned(roomy<Pinned<Fix>>(5));
      if (!isParenthesised(logical) && requiresOuterParenthesis(logical)) {
        fixes.push(pinned(fixerInsertBefore(fixer, logical, "(")));
        fixes.push(pinned(fixerInsertAfter(fixer, logical, ")")));
      }
      fixes.push(pinned(fixerRemove(fixer, Span.new(logical.span().start, right.span().start))));
      fixes.push(pinned(fixerRemove(fixer, Span.new(right.span().end, logical.span().end))));
      fixes.push(pinned(fixerInsertBefore(fixer, operatorToken, binOpText(op))));
      return fixes;
    });
  }

  /** `if (a) a = b` */
  checkIfStatement(ifNode: Stmt, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    const kind = ifNode.kind();
    if (!(kind.kind === StmtKindTag.If && kind.no === null)) return;
    const { test, yes } = kind;
    const yesKind = yes.kind();
    let body: Stmt;
    let hasBody: boolean;
    if (yesKind.kind === StmtKindTag.Block) {
      const statements = yesKind.value;
      const only = statements.first(Stmt);
      const len = statements.getLen(Stmt);
      if (only !== null && len === 1) {
        body = only;
        hasBody = true;
      } else {
        return;
      }
    } else {
      body = yes;
      hasBody = false;
    }
    const body2 = body;
    const hasBody22 = hasBody;
    const expression = body2.asExpr();
    if (expression === null) return;
    const expressionKind = expression.kind();
    if (!(expressionKind.kind === ExprKindTag.Assign && expressionKind.op === 255)) return;
    const target = expressionKind.target;
    const existence = getExistence(test);
    if (existence === null) return;
    const [reference, operator] = existence;
    if (!isSameReference(reference, target)) return;
    const op = test.binaryOp();
    const isLogicalTest = op !== null && isLogical(op);
    const descriptor = pinned(
      new Descriptor(
        ifNode.span(),
        /* message */ IF,
        /* suggestion */ CONVERT_IF,
        operator,
        /* shouldBeFixed */ cannotBeGetter(reference, cx.state) || (!isLogicalTest && accessesSingleProperty(reference, cx.state)),
      ),
    );
    LogicalAssignmentOperators.report(cx, descriptor, (fixer): Pinned<Vec<Pinned<Fix>>> => {
      const operatorToken = expression.operatorSpan();
      const firstBodyToken = firstToken(fixer, body2);
      if (!(operatorToken !== null && firstBodyToken !== null)) return new Vec<Pinned<Fix>>();
      if (commentsIn(fixer, ifNode).next() !== null) return new Vec<Pinned<Fix>>();
      // The assignment must not continue the previous statement.
      const previous = tokenBefore(fixer, ifNode);
      if (previous !== null && !previous.is(";") && !previous.is("{")) {
        const kind = firstBodyToken.raw.kind;
        if (!(kind === TokenKind.Identifier || kind === TokenKind.Keyword)) return new Vec<Pinned<Fix>>();
      }
      const fixes = pinned(
        vecOf([
          pinned(fixerInsertBefore(fixer, operatorToken, binOpText(operator))),
          pinned(fixerRemove(fixer, Span.new(ifNode.span().start, body2.span().start))),
          pinned(fixerRemove(fixer, Span.new(body2.span().end, ifNode.span().end))),
        ]),
      );
      if (hasBody22) {
        const after = tokenAfter(fixer, expression);
        if (after !== null && !after.is(";")) fixes.push(pinned(fixerInsertAfter(fixer, ifNode, ";")));
      }
      return fixes;
    });
  }

  static new(options: Lasting<Json[]>): LogicalAssignmentOperators {
    "use inline";
    const isNever = optionsStr(options, 0) === "never";
    return new LogicalAssignmentOperators(isNever, !isNever && objectBoolOr(optionsObject(options, 1), "enforceForIfStatements", false));
  }

  narrow(given: File): On {
    if (this.isNever) return On.new().withExprs([ExprTag.Assign]);
    let on: Pinned<On> = On.new().withExprs([ExprTag.Assign]).withBinaries([BinOp.And, BinOp.Or, BinOp.Nullish]);
    if (this.checkIf) on = on.withStmts([StmtTag.If]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onExpr(expr: Expr, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    const op = expr.assignOp();
    if (this.isNever && op !== undefined && op !== null && isLogical(op)) {
      this.checkLogicalAssignment(expr, cx);
      return;
    }
    if (!this.isNever && op !== undefined && op === null) {
      const right = expr.right();
      const binOp = right !== null ? right.binaryOp() : null;
      if (binOp !== null && isLogical(binOp)) this.checkAssignment(expr, cx);
    }
  }

  onBinary(expr: Expr, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    const right = expr.right();
    if (right !== null) {
      const assignOp = stripTypeWrappersForOxlint(right).assignOp();
      if (assignOp !== undefined && assignOp === null) this.checkLogical(expr, cx);
    }
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>>): void {
    this.checkIfStatement(stmt, cx);
  }
}

const ASSIGNMENT: Message = Message.new("assignment", "Assignment (=) can be replaced with operator assignment ({{operator}}).");
const USE_LOGICAL_OPERATOR: Message = Message.new("useLogicalOperator", "Convert this assignment to use the operator {{ operator }}.");
const LOGICAL: Message = Message.new("logical", "Logical expression can be replaced with an assignment ({{ operator }}).");

const CONVERT_LOGICAL: Message = Message.new(
  "convertLogical",
  "Replace this logical expression with an assignment with the operator {{ operator }}.",
);

const IF: Message = Message.new("if", "'if' statement can be replaced with a logical operator assignment with operator {{ operator }}.");
const CONVERT_IF: Message = Message.new("convertIf", "Replace this 'if' statement with a logical assignment with operator {{ operator }}.");
const UNEXPECTED: Message = Message.new("unexpected", "Unexpected logical operator assignment ({{operator}}) shorthand.");
const SEPARATE: Message = Message.new("separate", "Separate the logical assignment into an assignment with a logical operator.");
const PRECEDENCE_OF_ASSIGNMENT_EXPR: i32 = 1;

function isLogical(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
  return false;
}

/** True for `undefined` or `void 0`. */
function logicalAssignmentOperatorsIsUndefined(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (name.is("undefined")) return isReferenceToGlobalVariable(e);
  }
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) {
    const number2 = kind.operand.asNumber();
    return number2 !== null && number2 === 0;
  }
  return false;
}

/** Returns `e`. For oxlint, type-only wrappers are stripped: `a as T`, `a!`. */
function stripTypeWrappersForOxlint(e: Expr): Expr {
  "use inline";
  if (e.file.language.isOxlint) return getInnerExpression(e);
  return e;
}

/** ESLint's `isSameReference`, oxlint's `is_same_expression_reference`. */
function isSameReference(a: Expr, b: Expr): boolean {
  if (!a.file.language.isOxlint) return astUtilsIsSameReference(a, b, false);
  const a2 = stripTypeWrappersForOxlint(a);
  const b2 = stripTypeWrappersForOxlint(b);
  const a3 = a2.asIdent();
  const b3 = b2.asIdent();
  if (a3 !== null && b3 !== null) return a3.eq2(b3);
  const tag = a2.tag();
  const holds =
    (tag === ExprTag.Dot || tag === ExprTag.Index) &&
    !a2.isChainRoot() &&
    holdsFor(b2.tag(), tag => (tag === ExprTag.Dot || tag === ExprTag.Index) && !b2.isChainRoot());
  return holds && isSameMemberExpression(a2, b2);
}

/** True for an `Identifier` or a `MemberExpression`. An optional chain is neither. */
function isReference(e: Expr): boolean {
  const e2 = stripTypeWrappersForOxlint(e);
  const kind = e2.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return !name.is("undefined");
  }
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return !e2.isInOptionalChain();
  return false;
}

/** Orders the two operands of a comparison: the one treated as the reference first, then the other. */
function referenceFirst(left: Expr, right: Expr): [Expr, Expr] {
  "use inline";
  if (isReference(left)) return [left, right];
  return [right, left];
}

/** Returns the `arg` of `Boolean(arg)`. */
function booleanCastArgument(e: Expr): Expr | null {
  const call = e.asCall();
  if (call === null) return null;
  const isCast =
    !e.isInOptionalChain() &&
    call.callee().isIdent("Boolean") &&
    call.args().getLen(Expr) === 1 &&
    isReferenceToGlobalVariable(call.callee());
  const args = call.args().first(Expr);
  return args !== null && isCast ? args : null;
}

/**
 * Returns the value whose existence a condition tests, and the equivalent operator:
 * - `value`, `Boolean(value)`, `!!value`
 * - `!value`, `!Boolean(value)`
 * - `value == null`, `value === undefined || value === null`
 */
function getExistence(expression: Expr): [Expr, BinOp] | null {
  const kind = expression.kind();
  let base: Expr;
  let truthiness: BinOp;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) {
    base = kind.operand;
    truthiness = BinOp.Or;
  } else {
    base = expression;
    truthiness = BinOp.And;
  }
  if (isReference(base)) return [base, truthiness];
  const baseKind = base.kind();
  if (baseKind.kind === ExprKindTag.Unary && baseKind.op === UnOp.Not) {
    const operand = baseKind.operand;
    if (isReference(operand)) return [operand, BinOp.And];
  }
  const argument = booleanCastArgument(base);
  if (argument !== null && isReference(argument)) return [argument, truthiness];
  const binary = expression.asBinary();
  if (binary === null) return null;
  const [op, left, right] = binary;
  const leftKind = left.kind();
  const rightKind = right.kind();
  if (op === BinOp.EqEq) {
    const [reference, nullish]: [Expr, Expr] = referenceFirst(left, right);
    return isReference(reference) && (isNullLiteral(nullish) || logicalAssignmentOperatorsIsUndefined(nullish))
      ? [reference, BinOp.Nullish]
      : null;
  }
  if (
    op === BinOp.Or &&
    leftKind.kind === ExprKindTag.Binary &&
    leftKind.op === BinOp.EqEqEq &&
    rightKind.kind === ExprKindTag.Binary &&
    rightKind.op === BinOp.EqEqEq
  ) {
    const { left: firstLeft, right: firstRight } = leftKind;
    const { left: secondLeft, right: secondRight } = rightKind;
    const [first, firstNullish]: [Expr, Expr] = referenceFirst(firstLeft, firstRight);
    const [second, secondNullish]: [Expr, Expr] = referenceFirst(secondLeft, secondRight);
    return isSameReference(first, second) &&
      ((isNullLiteral(firstNullish) && logicalAssignmentOperatorsIsUndefined(secondNullish)) ||
        (logicalAssignmentOperatorsIsUndefined(firstNullish) && isNullLiteral(secondNullish)))
      ? [first, BinOp.Nullish]
      : null;
  }
  return null;
}

/** True if `e` is in the body of a `with` statement, in non-strict code. */
function isInsideWithBlock(e: Expr, withBlocks: Pinned<AncestorMemo<true>>): boolean {
  const isBodyOfWith = (inner: Node, ancestor: Node): true | null => {
    const stmt = nodeAsStmt(ancestor);
    if (stmt === null) return null;
    const kind = stmt.kind();
    return kind.kind === StmtKindTag.With && nodeEq({ kind: NodeKind.Stmt, value: kind.body }, inner) ? true : null;
  };
  return withBlocks.find({ kind: NodeKind.Expr, value: e }, isBodyOfWith) !== null && !fileScope(e.file).isStrict();
}

/** True if reading `e` can't call a getter. */
function cannotBeGetter(e: Expr, withBlocks: Pinned<AncestorMemo<true>>): boolean {
  "use inline";
  return e.tag() === ExprTag.Ident && !isInsideWithBlock(e, withBlocks);
}

/** True if evaluating `e` reads a single property. */
function accessesSingleProperty(e: Expr, withBlocks: Pinned<AncestorMemo<true>>): boolean {
  if (isInsideWithBlock(e, withBlocks)) return e.tag() === ExprTag.Ident;
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const tag = kind.obj.tag();
    return tag === ExprTag.Ident || tag === ExprTag.Super || tag === ExprTag.This;
  }
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    const tag = obj.tag();
    const holds =
      (tag === ExprTag.Ident || tag === ExprTag.Super || tag === ExprTag.This) &&
      holdsFor(index.tag(), tag => !(tag === ExprTag.Dot || tag === ExprTag.Index));
    return holds && !index.isInOptionalChain();
  }
  return false;
}

/** True if an assignment that replaces `logical` needs parentheses. */
function requiresOuterParenthesis(logical: Expr): boolean {
  const parent = logical.parent();
  switch (parent.kind) {
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      return parent2.tag() !== StmtTag.Expr;
    }
    case NodeKind.Func:
      // The body of an arrow function.
      return false;
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const precedence = getPrecedence(parent2);
      return precedence === -1 || PRECEDENCE_OF_ASSIGNMENT_EXPR < precedence;
    }
    default:
      return true;
  }
}

/** A report, with the name of the change for when it's only a suggestion. */
class Descriptor implements Value {
  constructor(
    readonly node: Span,
    readonly message: Message,
    readonly suggestion: Message,
    readonly operator: BinOp,
    public shouldBeFixed: boolean,
  ) {}
}
