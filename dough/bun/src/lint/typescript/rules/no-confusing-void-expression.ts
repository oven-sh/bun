"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { endOfTokenBefore, slice } from "../../ast/index.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { firstToken } from "../../tokens/index.ts";
import { getCallSignaturesOfType, isIntrinsicVoidType, isTypeFlagSet, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation_TsNode } from "../../types/utils/index.ts";
import { isSequenceRoot } from "../../utils/estree-compat.ts";
import { getParentFunctionNode } from "../../utils/ts-utils/nodes.ts";
import { TYPE_FLAGS_ANY, TYPE_FLAGS_VOID_LIKE } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require expressions of type void to appear in statement position. */
export class NoConfusingVoidExpression implements Value {
  constructor(
    readonly ignoreArrowShorthand: boolean,
    readonly ignoreVoidOperator: boolean,
    readonly ignoreVoidReturningFunctions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-confusing-void-expression", Kind.Problem)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await, ExprTag.Call, ExprTag.TaggedTemplate]);
  }

  /**
   * Returns the void expression's closest invalid ancestor. Anything but an `ExpressionStatement` is invalid, except
   * for expressions that can be used for short-circuiting, whose parents are checked instead.
   */
  findInvalidAncestor(node: Expr): InvalidAncestor | null {
    for (;;) {
      if (!node.withJsdocCast().eq2(node)) return { kind: InvalidAncestorKind.Other };
      const parent = node.parent();
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          const kind = parent2.kind();
          matched2: {
            switch (kind.kind) {
              case ExprKindTag.Binary:
                if (kind.op === BinOp.Comma) {
                  // For tsgolint every comma's right operand is invalid, even in the middle of a sequence.
                  const isInvalid = kind.right.eq2(node) && (node.file.language.isOxlint || isSequenceRoot(parent2));
                  return isInvalid ? { kind: InvalidAncestorKind.Other } : null;
                }
                if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
                  if (kind.right.eq2(node)) {
                    node = parent2;
                    break matched2;
                  }
                }
                break;
              case ExprKindTag.Cond: {
                const { yes, no } = kind;
                if (yes.eq2(node) || no.eq2(node)) {
                  node = parent2;
                  break matched2;
                }
                break;
              }
              case ExprKindTag.Unary:
                if (kind.op === UnOp.Void && this.ignoreVoidOperator) return null;
                break;
            }
            return { kind: InvalidAncestorKind.Other };
          }
          continue;
        }
        case NodeKind.Stmt: {
          const parent2 = parent.value;
          const kind = parent2.kind();
          if (kind.kind === StmtKindTag.Expr) return null;
          if (kind.kind === StmtKindTag.Return && kind.value !== null) {
            const argument = kind.value;
            return { kind: InvalidAncestorKind.ReturnStatement, first: parent2, second: argument };
          }
          return { kind: InvalidAncestorKind.Other };
        }
        case NodeKind.Func: {
          const parent2 = parent.value;
          if (parent2.isArrow()) {
            return !this.ignoreArrowShorthand ? { kind: InvalidAncestorKind.ArrowFunctionExpression, value: parent2 } : null;
          }
          break;
        }
      }
      return { kind: InvalidAncestorKind.Other };
    }
  }

  checkArrowFunction(node: Expr, arrowFunction: Func, cx: Pinned<Cx<NoConfusingVoidExpression>>): void {
    if (this.ignoreVoidReturningFunctions && isVoidReturningFunctionNode(arrowFunction)) return;
    if (this.ignoreVoidOperator) {
      cx.report(node, INVALID_VOID_EXPR_ARROW_WRAP_VOID)
        .fix((fixer: File): Pinned<Fix> => wrapVoidFix(fixer, node))
        .drop();
      return;
    }
    const gone = pinned(
      cx.report(node, INVALID_VOID_EXPR_ARROW).fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        const arrowFunctionBody = arrowFunction.body();
        if (arrowFunctionBody.kind !== FnBodyKind.Expr) return null;
        const body = arrowFunctionBody.value;
        if (!canFix(body, arrowFunction)) return null;
        const arrowToken = arrowFunction.arrowSpan();
        if (arrowToken === null) return null;
        const body2 = body.span();
        const whole = arrowFunction.estreeSpan();
        // For tsgolint a node begins where the previous token ends.
        if (fixer.language.isOxlint) {
          const text = slice(fixer, Span.new(endOfTokenBefore(fixer, body2.start), body2.end));
          return vecOf<Pinned<Fix>>([
            fixerReplace<Span, Pinned<Buf>>(fixer, Span.after(arrowToken, whole.end), concat(letters("{ "), text, letters("; }"))),
          ]);
        }
        return vecOf<Pinned<Fix>>([
          pinned(fixerReplace(fixer, arrowToken.between(body2), " { ")),
          pinned(fixerReplace(fixer, Span.new(body2.end, whole.end), "; }")),
        ]);
      }),
    );
    gone.drop();
  }

  checkReturnStatement(node: Expr, statement: Stmt, returnValue: Expr, cx: Pinned<Cx<NoConfusingVoidExpression>>): void {
    if (this.ignoreVoidReturningFunctions) {
      const functionNode2 = getParentFunctionNode(statement);
      if (functionNode2 !== null && isVoidReturningFunctionNode(functionNode2)) return;
    }
    if (this.ignoreVoidOperator) {
      cx.report(node, INVALID_VOID_EXPR_RETURN_WRAP_VOID)
        .fix((fixer: File): Pinned<Fix> => wrapVoidFix(fixer, node))
        .drop();
      return;
    }
    if (isFinalReturn(statement)) {
      // Remove the `return` keyword.
      // tsgolint only touches the keyword, so another rule's fix to the rest still applies.
      const gone = pinned(
        cx
          .report(node, INVALID_VOID_EXPR_RETURN_LAST)
          .fix((fixer: File): Pinned<Fix> | null =>
            canFix(returnValue, getParentFunctionNode(statement))
              ? fixer.language.isOxlint
                ? pinned(fixerReplace(fixer, keywordOf(statement), tsgolintPrefix(returnValue)))
                : pinned(fixerReplace<Stmt, Pinned<Buf>>(fixer, statement, newReturnStmtText(returnValue, ";")))
              : null,
          ),
      );
      gone.drop();
      return;
    }
    // Move it before the `return` keyword.
    const gone = pinned(
      cx.report(node, INVALID_VOID_EXPR_RETURN).fix((fixer: File): Pinned<Fix> => {
        let newReturnStmtText2: Pinned<Buf> = fixer.language.isOxlint
          ? tsgolintReturnStmtText(statement, returnValue, "; return;")
          : newReturnStmtText(returnValue, "; return;");
        // `if (cond) return console.error();`
        if (!isInBlockStatement(statement)) newReturnStmtText2 = concat(letters("{ "), newReturnStmtText2.bytes(), letters(" }"));
        return fixerReplace<Stmt, Pinned<Buf>>(fixer, statement, newReturnStmtText2);
      }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): NoConfusingVoidExpression {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoConfusingVoidExpression(
      objectBoolOr(options2, "ignoreArrowShorthand", false),
      objectBoolOr(options2, "ignoreVoidOperator", false),
      objectBoolOr(options2, "ignoreVoidReturningFunctions", false),
    );
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoConfusingVoidExpression>>): void {
    const invalidAncestor = this.findInvalidAncestor(node);
    if (invalidAncestor === null) return;
    if (!isVoidLikeAt(node)) return;
    switch (invalidAncestor.kind) {
      case InvalidAncestorKind.ArrowFunctionExpression: {
        const arrowFunction = invalidAncestor.value;
        this.checkArrowFunction(node, arrowFunction, cx);
        return;
      }
      case InvalidAncestorKind.ReturnStatement: {
        const { first: statement, second: returnValue } = invalidAncestor;
        this.checkReturnStatement(node, statement, returnValue, cx);
        return;
      }
      case InvalidAncestorKind.Other:
        if (this.ignoreVoidOperator) {
          cx.report(node, INVALID_VOID_EXPR_WRAP_VOID)
            .suggest(VOID_EXPR_WRAP_VOID, (fixer: File): Pinned<Fix> => wrapVoidFix(fixer, node))
            .drop();
          return;
        }
        cx.report(node, INVALID_VOID_EXPR).drop();
        return;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const INVALID_VOID_EXPR: Message = Message.new(
  "invalidVoidExpr",
  "Placing a void expression inside another expression is forbidden. Move it to its own statement instead.",
);

const INVALID_VOID_EXPR_ARROW: Message = Message.new(
  "invalidVoidExprArrow",
  "Returning a void expression from an arrow function shorthand is forbidden. Please add braces to the arrow function.",
);

const INVALID_VOID_EXPR_ARROW_WRAP_VOID: Message = Message.new(
  "invalidVoidExprArrowWrapVoid",
  "Void expressions returned from an arrow function shorthand must be marked explicitly with the `void` operator.",
);

const INVALID_VOID_EXPR_RETURN: Message = Message.new(
  "invalidVoidExprReturn",
  "Returning a void expression from a function is forbidden. Please move it before the `return` statement.",
);

const INVALID_VOID_EXPR_RETURN_LAST: Message = Message.new(
  "invalidVoidExprReturnLast",
  "Returning a void expression from a function is forbidden. Please remove the `return` statement.",
);

const INVALID_VOID_EXPR_RETURN_WRAP_VOID: Message = Message.new(
  "invalidVoidExprReturnWrapVoid",
  "Void expressions returned from a function must be marked explicitly with the `void` operator.",
);

const INVALID_VOID_EXPR_WRAP_VOID: Message = Message.new(
  "invalidVoidExprWrapVoid",
  "Void expressions used inside another expression must be moved to its own statement or marked explicitly with the `void` operator.",
);

const VOID_EXPR_WRAP_VOID: Message = Message.new("voidExprWrapVoid", "Mark with an explicit `void` operator.");

const enum InvalidAncestorKind {
  ArrowFunctionExpression,
  /** With its argument. */
  ReturnStatement,
  Other,
}
type InvalidAncestor =
  | { readonly kind: InvalidAncestorKind.ArrowFunctionExpression; readonly value: Func }
  | { readonly kind: InvalidAncestorKind.ReturnStatement; readonly first: Stmt; readonly second: Expr }
  | { readonly kind: InvalidAncestorKind.Other };

/** Checks the call itself: `/** @type {number} * / (f())` is still a void expression inside another expression. */
function isVoidLikeAt(node: Expr): boolean {
  "use inline";
  return isTypeFlagSet(getConstrainedTypeAtLocation_TsNode(node.tsNode()), TYPE_FLAGS_VOID_LIKE);
}

function wrapVoidFix(fixer: File, node: Expr): Fix {
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, concat(letters("void "), node.text()));
}

/** True if the `return` statement is the last statement of a function body. */
function isFinalReturn(node: Stmt): boolean {
  const parent = node.parent();
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    if (func.kind() !== FnKind.StaticBlock) {
      const bodyStatements = func.bodyStatements();
      const stmt = bodyStatements !== null ? bodyStatements.last(Stmt) : null;
      return stmt !== null && stmt.eq(node);
    }
  }
  return false;
}

/** True if the statement's parent in ESLint is a `BlockStatement`. */
function isInBlockStatement(node: Stmt): boolean {
  const parent = node.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    if (parent2.kind().kind === StmtKindTag.Block) return true;
    return false;
  }
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    return func.kind() !== FnKind.StaticBlock;
  }
  return false;
}

/** True if the node, at the start of a line, would prevent semicolon insertion at the end of the previous line. */
function isPreventingAsi(node: Expr): boolean {
  const startToken = firstToken(node.file, node);
  if (startToken === null) return false;
  const bytes = startToken.value();
  return (
    (bytes.length === 1 && bytes[0] === ch("(")) ||
    (bytes.length === 1 && bytes[0] === ch("[")) ||
    (bytes.length === 1 && bytes[0] === ch("`"))
  );
}

/** Returns `return_value` as a statement, followed by `after`. */
function newReturnStmtText(returnValue: Expr, after: string): Buf {
  const text = pinned(new Buf());
  if (isPreventingAsi(returnValue)) text.push(ch(";"));
  text.add(returnValue.text());
  text.addText(after);
  return text.moved();
}

/**
 * tsgolint's replacement for the `return` statement: everything after the keyword, preceded by a `;` if it begins with
 * a `(` or a `[`, and followed by `after`.
 */
function tsgolintReturnStmtText(statement: Stmt, returnValue: Expr, after: string): Buf {
  const rest = slice(statement.file, Span.after(keywordOf(statement), statement.span().end));
  return concat(bytesNear(tsgolintPrefix(returnValue)), rest, bytesNear(after));
}

/** The span of the `return` keyword. */
function keywordOf(statement: Stmt): Span {
  "use inline";
  const start = statement.span().start;
  return Span.new(start, (start + ("return".length >>> 0)) >>> 0);
}

function tsgolintPrefix(returnValue: Expr): string {
  const at = returnValue.outerSpan().start;
  const first = at < returnValue.file.hir.text.length ? returnValue.file.hir.text[at] : null;
  if (first !== null && (first === 40 || first === 91)) return ";";
  return "";
}

function functionDeclarationAllowsEmptyReturn(functionNode: Func): boolean {
  const returnType = functionNode.returnType();
  if (returnType === null) return true;
  const declaredReturnType = returnType.ty();
  const resolvedReturnType = functionNode.isAsync() ? (declaredReturnType.getAwaitedType() ?? declaredReturnType) : declaredReturnType;
  const iterator = pinned(unionConstituents(resolvedReturnType).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, TYPE_FLAGS_ANY | TYPE_FLAGS_VOID_LIKE)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `target_node` is the `return` statement's argument or the arrow function's body. */
function canFix(targetNode: Expr, functionNode: Func | null): boolean {
  "use inline";
  // tsgolint doesn't check the function's declared return type.
  return (
    isVoidLikeAt(targetNode) &&
    (targetNode.file.language.isOxlint || (functionNode !== null && functionDeclarationAllowsEmptyReturn(functionNode)))
  );
}

function includesVoid(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isIntrinsicVoidType(next)) {
      found = true;
      break;
    }
  }
  return found;
}

function isFunctionReturnTypeIncludesVoid(functionType: Type, isOxlint: boolean): boolean {
  // tsgolint asks the checker, which returns the signatures of every constituent of an intersection.
  if (isOxlint) {
    const iterator = pinned(functionType.getCallSignatures().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (includesVoid(next.getReturnType())) {
        found = true;
        break;
      }
    }
    return found;
  }
  return getCallSignaturesOfType(functionType)
    .all()
    .some(x => includesVoid(x.getReturnType()));
}

function isVoidReturningFunctionNode(functionNode: Func): boolean {
  const returnType = functionNode.returnType();
  if (returnType !== null) return includesVoid(returnType.ty());
  // Declarations and methods have no contextual type.
  const kind = functionNode.kind();
  const owner = functionNode.owner();
  if ((kind === FnKind.Arrow || kind === FnKind.Expr) && owner.kind === NodeKind.Expr) {
    const expression = owner.value;
    const isOxlint = expression.file.language.isOxlint;
    const functionType = expression.tsNode().getContextualType();
    if (functionType === null) return false;
    const iterator = pinned(unionConstituents(functionType).iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isFunctionReturnTypeIncludesVoid(next, isOxlint)) {
        found = true;
        break;
      }
    }
    return found;
  }
  return false;
}
