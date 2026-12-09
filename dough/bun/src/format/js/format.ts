"use on demand";
"use among threads";
import { holdsFor, isSomeAnd } from "../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { softBlockIndent, sourceText, space } from "../ir/builders.ts";
import { type IrFormatterFormatter, write as formatterWrite } from "../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesAsExpression,
  astNodesRaw,
  astNodesSpan,
  astNodesSpanWithDecorators,
  exprAsChainElement,
  exprAstParent,
  innerOfStmt,
  memberAsAstNodes,
  paramAsAstNodes,
  patAsAstNodes,
  propAsAstNodes,
  stmtAsAstNodes,
  tupleElemAsAstNodes,
  typeNodeAsAstNodes,
  varDeclAsAstNodes,
} from "./ast-nodes.ts";
import { type CommentList, type OwnedComments, commentLooksLikeTypeCast } from "./comments.ts";
import { exprArrowFunction } from "./fields.ts";
import {
  chainExpressionNeedsParentheses,
  needsParentheses as parenthesesExpressionNeedsParentheses,
  sourceTextNeedsItsParentheses,
} from "./parentheses/expression.ts";
import { needsParentheses as parenthesesTsTypeNeedsParentheses } from "./parentheses/ts-type.ts";
import { writeArrayExpression } from "./print/array-expression.ts";
import {
  FormatJsArrowFunctionExpressionOptions,
  FunctionCacheMode,
  writeArrowFunctionExpression,
} from "./print/arrow-function-expression.ts";
import { writeAsOrSatisfiesExpression } from "./print/as-or-satisfies-expression.ts";
import { writeBinaryLikeExpression } from "./print/binary-like-expression.ts";
import { writeBlockStatement } from "./print/block-statement.ts";
import {
  writeCallExpression as printCallLikeExpressionWriteCallExpression,
  writeImportExpression,
  writeNewExpression as printCallLikeExpressionWriteNewExpression,
} from "./print/call-like-expression/index.ts";
import { writeClass, writeMember } from "./print/class.ts";
import {
  writeExportAllDeclaration,
  writeExportDefaultExpression,
  writeExportNamedDeclaration,
  writeExportSpecifier,
  writeExportedDeclaration,
} from "./print/export-declarations.ts";
import {
  writeArrayAssignmentTarget,
  writeAssignmentExpression as printExpressionsWriteAssignmentExpression,
  writeAwaitExpression,
  writeChainExpression,
  writeConditionalExpression as printExpressionsWriteConditionalExpression,
  writeMetaProperty,
  writeObjectAssignmentTarget,
  writeObjectExpression,
  writeProperty,
  writeTsTypeAssertion,
  writeUnaryExpression as printExpressionsWriteUnaryExpression,
  writeUpdateExpression,
  writeYieldExpression,
} from "./print/expressions.ts";
import {
  isDirectlyInFunctionType,
  writeArrayType,
  writeExpressionWithBraces,
  writeIndexedAccessType,
  writeNullableTypeOrTypeOperator,
  writeTypeCastExpression,
} from "./print/flow.ts";
import { writeCalledFunctionWithComments, writeFunction } from "./print/function.ts";
import { writeTsFunctionType } from "./print/function-type.ts";
import { writeImportDeclaration, writeImportSpecifier } from "./print/import-declaration.ts";
import { writeTsIntersectionType } from "./print/intersection-type.ts";
import { ignoredJsxGetsNoParentheses } from "./print/jsx/element.ts";
import { writeJsxElement, writeJsxSpreadChild, writeJsxText } from "./print/jsx/index.ts";
import {
  writeBigIntLiteral,
  writeNumericLiteral as printLiteralsWriteNumericLiteral,
  writeRegExpLiteral,
  writeStringLiteral as printLiteralsWriteStringLiteral,
} from "./print/literals.ts";
import { writeTsMappedType } from "./print/mapped-type.ts";
import { writeMemberExpression as printMemberExpressionWriteMemberExpression } from "./print/member-expression.ts";
import { writeFormalParameter } from "./print/parameters.ts";
import { writeArrayPatternElement, writeBindingPattern, writeBindingProperty } from "./print/patterns.ts";
import { endsBeforeSemicolon, writeDirective } from "./print/program.ts";
import { writeReturnStatement, writeThrowStatement } from "./print/return-or-throw-statement.ts";
import { OptionalSemicolon } from "./print/semicolon.ts";
import { writeSequenceExpression } from "./print/sequence-expression.ts";
import {
  followsTypeCastComment,
  ignoredStatementNeedsSemicolon,
  writeBreakStatement,
  writeContinueStatement,
  writeDoWhileStatement,
  writeEmptyStatement,
  writeExpressionStatement,
  writeForInStatement,
  writeForOfStatement,
  writeForStatement,
  writeIfStatement,
  writeLabeledStatement,
  writeWhileStatement,
  writeWithStatement,
} from "./print/statements.ts";
import { writeSwitchCase, writeSwitchStatement } from "./print/switch-statement.ts";
import { writeTaggedTemplateExpression, writeTemplateLiteral, writeTsTemplateLiteralType } from "./print/template.ts";
import { writeTryStatement } from "./print/try-statement.ts";
import {
  writeTsEnumDeclaration,
  writeTsEnumMember,
  writeTsExportAssignment,
  writeTsImportEqualsDeclaration,
  writeTsInterfaceDeclaration,
  writeTsModuleDeclaration,
  writeTsNamespaceExportDeclaration,
  writeTsTypeAliasDeclaration,
} from "./print/ts-declarations.ts";
import {
  writeTsConditionalType,
  writeTsImportType,
  writeTsLiteralType,
  writeTsTypeLiteral,
  writeTsTypePredicate,
  writeTsTypeQuery,
  writeTsTypeReference,
} from "./print/ts-types.ts";
import { writeTsTupleElement, writeTsTupleType } from "./print/tuple-type.ts";
import { typeArguments, writeTsTypeParameter } from "./print/type-parameters.ts";
import { unionPrintsOwnComments, writeTsUnionType } from "./print/union-type.ts";
import { writeVariableDeclaration, writeVariableDeclarator } from "./print/variable-declaration.ts";
import { writePlaceholder } from "./settled/index.ts";
import { sourceTextByteAt } from "./source-text.ts";
import { asLeadingComments, asTrailingComments, formatLeadingCommentsFmt, formatTrailingCommentsFmt } from "./trivia.ts";
import { unOpIsUpdate } from "./utils/operators.ts";
import { FormatSuppressedNode } from "./utils/suppressed.ts";
import { writeTypeCasts } from "./utils/typecast.ts";
import { flavorIsOxfmt, semicolonsIsAlways } from "../options.ts";
import { comment as astCommentsComment, withoutSemicolon } from "../../lint/ast/comments.ts";
import {
  type EnumMember,
  type ExportSpec,
  type ImportSpec,
  type Member,
  Modifier,
  type Param,
  type Prop,
  type TypeParam,
} from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import type { Ident } from "../../lint/ast/name.ts";
import { nodeAsStmt } from "../../lint/ast/node.ts";
import type { Pat, PatElem, PatProp } from "../../lint/ast/pat.ts";
import { type Case, type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../lint/ast/stmt.ts";
import { type TupleElem, TypeKindTag, type TypeNode, TypeTag } from "../../lint/ast/ty.ts";
import { NodeKind } from "../../lint/ast/walk.ts";
import { Span } from "../../lint/span.ts";
import { BinOp, type ExprId, ExprTag, FnKind } from "../../sema/hir.ts";

/**
 * Returns the span from Prettier's `locStart` to its `locEnd`. It includes the decorators before an `export` and
 * excludes the `;` of a JavaScript statement.
 */
function spanForComments(node: AstNodes, f: Pinned<IrFormatterFormatter>): Span {
  const span = astNodesSpanWithDecorators(node);
  switch (node.kind) {
    case AstNodesKind.ExpressionStatement:
    case AstNodesKind.Directive:
    case AstNodesKind.ImportDeclaration:
    case AstNodesKind.ExportDefaultDeclaration:
    case AstNodesKind.ExportNamedDeclaration:
    case AstNodesKind.ExportAllDeclaration:
    case AstNodesKind.ReturnStatement:
    case AstNodesKind.ThrowStatement:
    case AstNodesKind.DoWhileStatement:
    case AstNodesKind.BreakStatement:
    case AstNodesKind.ContinueStatement:
    case AstNodesKind.DebuggerStatement:
    case AstNodesKind.VariableDeclaration:
    case AstNodesKind.PropertyDefinition:
    case AstNodesKind.AccessorProperty:
    case AstNodesKind.MethodDefinition:
      // These end where their last body ends. If that body is an empty statement, its `;` is the statement itself and
      // stays in the span.
      return withoutSemicolon(f.file(), span);
    case AstNodesKind.IfStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
    case AstNodesKind.ForStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
    case AstNodesKind.ForInStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
    case AstNodesKind.ForOfStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
    case AstNodesKind.WhileStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
    case AstNodesKind.WithStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
    case AstNodesKind.LabeledStatement: {
      const statement = node.value;
      if (endsBeforeSemicolon(statement)) return withoutSemicolon(f.file(), span);
      break;
    }
  }
  return span;
}

export function writeTrailingCommentsOf(node: AstNodes, f: Pinned<IrFormatterFormatter>): void {
  formatTrailingCommentsFmt(asTrailingComments(f.comments().ofNode(node).trailing), f);
}

/**
 * Writes `node` with the comments it owns: Prettier's `printComments`. `write` writes the node itself. If the node is
 * ignored, its source text is copied instead.
 */
export function formatNode(node: AstNodes, f: Pinned<IrFormatterFormatter>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
  "use inline";
  if (f.isQuiet()) {
    write(f);
    return;
  }
  formatNodeWithComments(node, f, write);
}

function formatNodeWithComments(node: AstNodes, f: Pinned<IrFormatterFormatter>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
  const skipTrailing = f.context.takeSkipTrailingComments();
  const owned = f.comments().ofNode(node);
  if (owned.isIgnored) {
    formatIgnoredNode(node, owned, skipTrailing, f, f2 => {
      writeIgnoredNode(node, f2);
    });
    return;
  }
  formatLeadingCommentsFmt(asLeadingComments(owned.leading), f);
  f.inScope(astNodesSpanWithDecorators(node), write);
  if (!skipTrailing) {
    formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f);
  }
}

/**
 * Writes an ignored node with the comments it owns. `writeSourceText` copies the node, and marks the comments in the
 * copied text as printed.
 *
 * A comment that the node owns can be inside the node. It's copied with the node, so it isn't printed here:
 *
 * ```js
 * a
 * // prettier-ignore
 * .b;
 * ```
 *
 * A dangling comment can be outside the node: Prettier moves this one into the empty body, copies the body, and then
 * throws because the comment wasn't printed. Here it's printed before the body.
 *
 * ```js
 * class A // prettier-ignore
 * {}
 * ```
 */
function formatIgnoredNode(
  node: AstNodes,
  owned: OwnedComments,
  skipTrailing: boolean,
  f: Pinned<IrFormatterFormatter>,
  writeSourceText: (a: Pinned<IrFormatterFormatter>) => void,
): void {
  "use cold";
  const nodeStart = astNodesSpanWithDecorators(node).start;
  const iterator = pinned(owned.leading.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(next.span().start < nodeStart)) break;
    count++;
  }
  const [beforeNode, inNode]: [CommentList, CommentList] = owned.leading.splitAt(count);
  formatLeadingCommentsFmt(asLeadingComments(beforeNode), f);
  const ownedIterator = pinned(owned.dangling.iter());
  let count2 = 0;
  for (let next = ownedIterator.next(); next !== null; next = ownedIterator.next()) {
    if (!(next.span().start < nodeStart)) break;
    count2++;
  }
  formatLeadingCommentsFmt(asLeadingComments(owned.dangling.slice(0, count2)), f);
  writeSourceText(f);
  // This only prints the ones that weren't copied.
  formatTrailingCommentsFmt(asTrailingComments(inNode), f);
  if (!skipTrailing) {
    formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f);
  }
}

/**
 * Writes a node whose own printer prints its leading and trailing comments (Prettier's `willPrintOwnComments`). This
 * only handles `prettier-ignore`.
 */
function formatNodeWithoutComments(
  node: AstNodes,
  f: Pinned<IrFormatterFormatter>,
  write: (a: Pinned<IrFormatterFormatter>) => void,
): void {
  "use inline";
  if (f.isQuiet() || !f.comments().isIgnored(node)) {
    write(f);
    return;
  }
  const owned = f.comments().ofNode(node);
  formatIgnoredNode(node, owned, false, f, f2 => {
    writeIgnoredNode(node, f2);
  });
}

/** Writes a name or a key, which is a token here and a node for Prettier, with the comments it owns. */
export function formatName(span: Span, f: Pinned<IrFormatterFormatter>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
  formatNameOrCopy(false, span, f, write);
}

/** The name at `span`, copied from the source, for a caller that writes the name's comments itself. */
export function nameWithoutComments(span: Span): NameWithoutComments {
  return new NameWithoutComments(span);
}

export class NameWithoutComments implements Value {
  constructor(readonly span: Span) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { span } = this;
    f.trackCursor(span, f2 => {
      sourceText(span).fmt(f2);
    });
  }
}

/**
 * `formatName` for a name that Prettier prints like any other node, so a `prettier-ignore` comment applies to it:
 * `import /* prettier-ignore * / *  as a from /* prettier-ignore * / 'b'`, `a./* prettier-ignore * / \u{62}`. Don't use
 * it for a property key.
 */
export function formatIgnorableName(span: Span, f: Pinned<IrFormatterFormatter>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
  formatNameOrCopy(true, span, f, write);
}

function formatNameOrCopy(
  canBeIgnored: boolean,
  span: Span,
  f: Pinned<IrFormatterFormatter>,
  write: (a: Pinned<IrFormatterFormatter>) => void,
): void {
  "use inline";
  if (f.isQuiet()) {
    write(f);
    return;
  }
  const owned = f.comments().ofName(span.start);
  formatLeadingCommentsFmt(asLeadingComments(owned.leading), f);
  f.trackCursor(span, f2 => {
    if (canBeIgnored && owned.isIgnored) {
      new FormatSuppressedNode(span).fmt(f2);
      return;
    }
    write(f2);
  });
  formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f);
}

/**
 * Prettier's `printIgnored`: copies the source text of `node`, adding the parentheses and the `;` it needs in its
 * position. This is the only place that writes an ignored node.
 */
export function writeIgnoredNode(node: AstNodes, f: Pinned<IrFormatterFormatter>): void {
  // `<T>`. The handle in these two is the node that has the type parameters or arguments.
  if (node.kind === AstNodesKind.TSTypeParameterDeclaration || node.kind === AstNodesKind.TSTypeParameterInstantiation) {
    const span = astNodesSpan(node);
    f.trackCursor(span, f2 => {
      new FormatSuppressedNode(span).fmt(f2);
    });
    return;
  }
  const expr = astNodesAsExpression(node);
  if (expr !== null) {
    writeSuppressedExpression(expr, false, f);
    return;
  }
  const nodeRaw = astNodesRaw(node);
  let statement: Stmt | null;
  matched: {
    switch (node.kind) {
      case AstNodesKind.CatchClause:
      case AstNodesKind.TSInterfaceBody:
      case AstNodesKind.TSEnumBody:
      case AstNodesKind.TSModuleBlock:
        statement = null;
        break matched;
    }
    if (nodeRaw.kind === NodeKind.Stmt) {
      statement = nodeRaw.value;
      break matched;
    }
    switch (node.kind) {
      case AstNodesKind.Function: {
        const func = node.value;
        statement = nodeAsStmt(func.owner());
        break matched;
      }
      case AstNodesKind.Class: {
        const class_ = node.value;
        statement = nodeAsStmt(class_.owner());
        break matched;
      }
    }
    statement = null;
  }
  if (statement !== null) {
    writeIgnoredStatement(statement, spanForComments(node, f), f);
    return;
  }
  const raw2 = astNodesRaw(node);
  if (node.kind !== AstNodesKind.TSTypeAnnotation) {
    if (raw2.kind === NodeKind.Type) {
      writeSuppressedType(raw2.value, f);
      return;
    }
  }
  const span = astNodesSpan(node);
  f.trackCursor(span, f2 => {
    new FormatSuppressedNode(span).fmt(f2);
  });
}

/**
 * A name that's a node in ESTree but not here, with the comments around it: the `b` of `a.b`, the name of a function,
 * a label.
 */
export class FormatIdentifier implements Value {
  constructor(readonly span: Span) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    formatIgnorableName(this.span, f, f2 => {
      sourceText(this.span).fmt(f2);
    });
  }
}

/** `ident`, copied from the source. */
export function identifier(ident: Ident): FormatIdentifier {
  "use inline";
  return new FormatIdentifier(ident.span());
}

/**
 * Options for writing a function or arrow function, which depend on its position. See `print/function.rs` and
 * `print/arrow_function_expression.rs`.
 */
export const enum ExprOptionsKind {
  None,
  Function,
  Arrow,
}
export type ExprOptions =
  | { readonly kind: ExprOptionsKind.None }
  | { readonly kind: ExprOptionsKind.Function; readonly value: FunctionCacheMode }
  | { readonly kind: ExprOptionsKind.Arrow; readonly value: FormatJsArrowFunctionExpressionOptions };

/** An expression, with options, or without the `ChainExpression` that ESTree has around it. */
export class FormatExpr implements Value {
  constructor(
    readonly expr: Expr,
    readonly options: ExprOptions,
    /** The `ChainExpression` has already been handled. */
    readonly isInChainExpression: boolean,
  ) {}

  static withOptions(expr: Expr, options: ExprOptions): FormatExpr {
    return new FormatExpr(expr, options, false);
  }

  /**
   * `ChainExpression.expression`: `expr` is a whole optional chain, and this formats it as the member access or call
   * inside the `ChainExpression`.
   */
  static inChainExpression(expr: Expr): FormatExpr {
    return new FormatExpr(expr, { kind: ExprOptionsKind.None }, true);
  }

  /** Steps 4 to 6. */
  writeInParentheses(isChainExpression: boolean, f: Pinned<IrFormatterFormatter>): void {
    const needsParentheses = isChainExpression
      ? chainExpressionNeedsParentheses(this.expr, f)
      : parenthesesExpressionNeedsParentheses(this.expr, f);
    if (needsParentheses) formatterWrite(f, "(");
    if (isChainExpression) writeChainExpression(this.expr, f);
    else writeExpressionAfterStackCheck(this.expr, this.options, f);
    if (needsParentheses) formatterWrite(f, ")");
  }

  fmtWithComments(isChainExpression: boolean, f: Pinned<IrFormatterFormatter>): void {
    "use cold";
    const writeTarget = (f2: Pinned<IrFormatterFormatter>): void => {
      this.fmtWithoutTypeCasts(isChainExpression, f2);
    };
    if (this.isInChainExpression || !writeTypeCasts(this.expr, f, writeTarget)) writeTarget(f);
  }

  /** Writes the expression with the comments it owns, inside any type cast parentheses. */
  fmtWithoutTypeCasts(isChainExpression: boolean, f: Pinned<IrFormatterFormatter>): void {
    const expr = this.expr;
    const span = this.expr.span();
    const node = exprAsChainElement(expr);
    // typescript-estree has a `ChainExpression` around an optional chain, which can't own comments. The comments
    // belong to the member access or the call in it, so they're printed inside its parentheses. Babel has no such
    // node, so there they're printed outside. oxfmt prints them outside too, because its `ChainExpression` prints
    // them: `(/* comment */ a?.b).c` is `/* comment */ (a?.b).c`.
    const hasChainExpressionNode = !f.context.hasBabelTree && !flavorIsOxfmt(f.options().flavor);
    if (hasChainExpressionNode ? isChainExpression : this.isInChainExpression) {
      this.writeInParentheses(isChainExpression, f);
      return;
    }
    // A JSX element prints its comments together with its parentheses. Prettier copies an ignored element without
    // them: `((<a   />) /* prettier-ignore */, b)`
    if (
      (node.kind === AstNodesKind.JSXElement || node.kind === AstNodesKind.JSXFragment) &&
      !(ignoredJsxGetsNoParentheses(f) && f.comments().isIgnored(node))
    ) {
      f.trackCursor(span, f2 => {
        this.writeInParentheses(false, f2);
      });
      return;
    }
    if (writeCalledFunctionWithComments(expr, this.options, f)) return;
    const skipTrailing = f.context.takeSkipTrailingComments();
    const owned = f.comments().ofNode(node);
    if (owned.isIgnored) {
      formatIgnoredNode(node, owned, skipTrailing, f, f2 => {
        writeSuppressedExpression(expr, isChainExpression, f2);
      });
      return;
    }
    if (typeCastCommentGoesIntoAddedParentheses(expr, owned.leading, f)) {
      const [outside, inside]: [CommentList, CommentList] = owned.leading.splitAt(owned.leading.len() - 1);
      formatLeadingCommentsFmt(asLeadingComments(outside), f);
      formatterWrite(f, "(");
      formatLeadingCommentsFmt(asLeadingComments(inside), f);
      f.inScope(span, f2 => {
        writeExpressionAfterStackCheck(expr, this.options, f2);
      });
      formatterWrite(f, ")");
    } else {
      formatLeadingCommentsFmt(asLeadingComments(owned.leading), f);
      f.inScope(span, f2 => {
        this.writeInParentheses(isChainExpression, f2);
      });
    }
    if (!skipTrailing) {
      formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f);
    }
  }

  /** True if this is ESTree's `ChainExpression`. */
  isChainExpression(): boolean {
    "use inline";
    const holds =
      !this.isInChainExpression &&
      holdsFor(this.expr.tag(), tag => tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.Call || tag === ExprTag.NonNull);
    return holds && this.expr.isChainRoot();
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (!f.context.hasStackLeft()) return;
    const isChainExpression = this.isChainExpression();
    if (f.isQuiet()) {
      this.writeInParentheses(isChainExpression, f);
      return;
    }
    this.fmtWithComments(isChainExpression, f);
  }
}

/**
 * `(/** @type {T} * / () => {})();`: for oxfmt a comment that looks like a type cast stays directly before its `(`,
 * which here is the `(` of the parameters. Prettier prints it before the parentheses around the function.
 */
function typeCastCommentGoesIntoAddedParentheses(expr: Expr, leadingComments: CommentList, f: Pinned<IrFormatterFormatter>): boolean {
  const holds =
    flavorIsOxfmt(f.options().flavor) &&
    isSomeAnd(leadingComments.last(), comment => commentLooksLikeTypeCast(comment) && comment.nextTokenStart() === expr.span().start);
  return (
    holds &&
    exprArrowFunction(expr) !== null &&
    sourceTextByteAt(f.sourceText(), expr.span().start) === ch("(") &&
    parenthesesExpressionNeedsParentheses(expr, f)
  );
}

/**
 * `a as B // prettier-ignore ⏎ && c`: both tools print `(a as B)`, just as they do when formatting it.
 *
 * `a as B // prettier-ignore ⏎ ? c : d`: oxfmt doesn't add parentheses around an operand of a conditional expression
 * that's ignored by a trailing comment.
 */
function addsParenthesesToIgnoredExpression(expr: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const comments = f.comments().ofNode(exprAsChainElement(expr)).trailing;
  let holds: boolean = flavorIsOxfmt(f.options().flavor) && exprAstParent(expr).kind === AstNodesKind.ConditionalExpression;
  if (holds) {
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (f.comments().isSuppressionComment(next)) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  return !holds;
}

/** Prettier's `printIgnored` for an expression, with the parentheses it needs. */
function writeSuppressedExpression(expr: Expr, isChainExpression: boolean, f: Pinned<IrFormatterFormatter>): void {
  const span = expr.span();
  const needsParentheses = isChainExpression ? chainExpressionNeedsParentheses(expr, f) : parenthesesExpressionNeedsParentheses(expr, f);
  const kind = expr.kind();
  const startsStatement =
    kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Fn || kind.kind === ExprKindTag.Class || kind.kind === ExprKindTag.Ident;
  // `{`, `function` and `class` start a statement, and the source parentheses may wrap more than this expression:
  // `({} // .. ⏎ .a)`.
  const needsParentheses2 =
    (needsParentheses && (addsParenthesesToIgnoredExpression(expr, f) || expr.isParenthesized() || startsStatement)) ||
    sourceTextNeedsItsParentheses(expr, f);
  const exprKind = expr.kind();
  let isDecoratedClass: boolean = false;
  if (exprKind.kind === ExprKindTag.Class) {
    const class_ = exprKind.value;
    const iterator = class_.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    if (found !== null) isDecoratedClass = true;
  }
  const isDecoratedClass2 = isDecoratedClass;
  // A class expression with decorators gets its own lines.
  f.trackCursor(span, f2 => {
    formatterWrite(f2, needsParentheses2 ? "(" : null);
    if (isDecoratedClass2) softBlockIndent(new FormatSuppressedNode(span)).fmt(f2);
    else new FormatSuppressedNode(span).fmt(f2);
    formatterWrite(f2, needsParentheses2 ? ")" : null);
  });
}

export function exprFmt(self: Expr, f: Pinned<IrFormatterFormatter>): void {
  formatExpression(self, f);
}

/**
 * Same as `FormatExpr` without options, with a fast path for the common case: no comments, no parentheses, and not a
 * whole optional chain.
 */
function formatExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  if (!f.isQuiet()) {
    formatExpressionSlowPath(e, f);
    return;
  }
  const tag = e.tag();
  // Nearly half of all expressions are names. The names that can need parentheses have 3 to 9 letters. They're only
  // longer if they're written with escapes or are placeholders for an expression in a template.
  if (tag === ExprTag.Ident) {
    const span = e.span();
    const mayNeedParentheses = span.len() >= 3 && (span.len() <= 9 || span.len() >= 35 || !f.isPlainSource(span));
    if (mayNeedParentheses && parenthesesExpressionNeedsParentheses(e, f)) {
      formatExpressionSlowPath(e, f);
      return;
    }
    sourceText(span).fmt(f);
    return;
  }
  if (!f.context.hasStackLeft()) return;
  const exprTag = tag as ExprTag;
  const isChainExpression =
    (exprTag === ExprTag.Dot || exprTag === ExprTag.Index || exprTag === ExprTag.Call || exprTag === ExprTag.NonNull) && e.isChainRoot();
  if (isChainExpression || parenthesesExpressionNeedsParentheses(e, f)) {
    formatExpressionSlowPath(e, f);
    return;
  }
  writeExpressionOf(tag, e, { kind: ExprOptionsKind.None }, f);
}

function formatExpressionSlowPath(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  FormatExpr.withOptions(e, { kind: ExprOptionsKind.None }).fmt(f);
}

/** Writes every `!` of `x!!`, which is one expression, along with the comments between them, which dangle from it. */
export class FormatNonNullMarks implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const self2 = this.value;
    const all = self2.file.hir.nonNullEnds;
    const x = all.length === 0;
    let ends: Lasting<[ExprId, u32][]>;
    if (x) {
      ends = all;
    } else {
      const first = partitionPoint(all, 0, all.length, it => it[0] < self2.id);
      const count = partitionPoint(all, first, all.length, it => it[0] === self2.id);
      ends = subarray(all, first, first + count);
    }
    const start = self2.span().start;
    const vec = pinned(new Vec<Span>());
    vec.reserve(ends.length);
    for (const end of ends) vec.push(Span.new(start, end[1]));
    let inner = vec.all();
    if (inner.length > 0) {
      let comments = f.comments().ofNode(exprAsChainElement(this.value)).dangling;
      for (;;) {
        const left = inner;
        if (left.length > 0) inner = subarray(left, 1);
        if (left.length === 0) break;
        const nextEnd = inner.length > 0 ? inner[0].end : this.value.span().end;
        const iterator = pinned(comments.iter());
        let count = 0;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (!(next.span().start < nextEnd)) break;
          count++;
        }
        const [beforeNextMark, rest]: [CommentList, CommentList] = comments.splitAt(count);
        formatterWrite(f, "!", asTrailingComments(beforeNextMark));
        comments = rest;
      }
    }
    formatterWrite(f, "!");
  }
}

/**
 * Step 5 for an expression.
 *
 * This only dispatches. Each function it calls has its own stack frame, sized for that kind, and the kinds written
 * inline here need no frame at all.
 *
 * It checks the stack because some callers get here without going through `FormatExpr` or `formatExpression`,
 * such as the guard of a Flow `match` case.
 */
export function writeExpression(e: Expr, options: ExprOptions, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (f.context.hasStackLeft()) writeExpressionAfterStackCheck(e, options, f);
}

function writeExpressionAfterStackCheck(e: Expr, options: ExprOptions, f: Pinned<IrFormatterFormatter>): void {
  writeExpressionOf(e.tag(), e, options, f);
}

/** `tag` is `e.tag()`. */
function writeExpressionOf(tag: ExprTag, e: Expr, options: ExprOptions, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  switch (tag) {
    case ExprTag.Missing:
      return;
    case ExprTag.Ident:
    case ExprTag.PrivateIdentifier:
      sourceText(e.span()).fmt(f);
      return;
    case ExprTag.This:
      formatterWrite(f, "this");
      return;
    case ExprTag.Super:
      formatterWrite(f, "super");
      return;
    case ExprTag.Null:
      formatterWrite(f, "null");
      return;
    case ExprTag.True:
      formatterWrite(f, "true");
      return;
    case ExprTag.False:
      formatterWrite(f, "false");
      return;
    case ExprTag.Number:
      writeNumericLiteral(e, f);
      return;
    case ExprTag.String:
      writeStringLiteral(e, f);
      return;
    case ExprTag.Dot:
    case ExprTag.Index:
      writeMemberExpression(e, f);
      return;
    case ExprTag.Call:
      writeCallExpression(e, f);
      return;
    case ExprTag.New:
      writeNewExpression(e, f);
      return;
    case ExprTag.Fn:
      writeFunctionExpression(e, options, f);
      return;
    case ExprTag.Object:
      writeObject(e, f);
      return;
    case ExprTag.Array:
      writeArray(e, f);
      return;
    case ExprTag.Unary:
      writeUnaryExpression(e, f);
      return;
    case ExprTag.Binary:
      writeBinaryExpression(e, f);
      return;
    case ExprTag.Assign:
      writeAssignmentExpression(e, f);
      return;
    case ExprTag.Cond:
      writeConditionalExpression(e, f);
      return;
    default:
      writeLessCommonExpression(e, f);
      return;
  }
}

function writeNumericLiteral(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  printLiteralsWriteNumericLiteral(e, f);
}

function writeStringLiteral(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (e.isJsxText()) {
    writeJsxText(e, f);
    return;
  }
  printLiteralsWriteStringLiteral(e, f);
}

function writeMemberExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  printMemberExpressionWriteMemberExpression(e, f);
}

function writeCallExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const call = e.asCall();
  if (call !== null) printCallLikeExpressionWriteCallExpression(e, call, f);
}

function writeNewExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const call = e.asCallLike();
  if (call !== null && !(f.file().isFlow && writeExpressionWithBraces(e, call, f))) printCallLikeExpressionWriteNewExpression(e, call, f);
}

function writeFunctionExpression(e: Expr, options: ExprOptions, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const func = e.asFn();
  if (func === null) return;
  const isArrow = func.isArrow();
  if (isArrow && options.kind === ExprOptionsKind.Arrow) {
    const options2 = options.value;
    writeArrowFunctionExpression(e, func, options2, f);
    return;
  }
  if (isArrow) {
    writeArrowFunctionExpression(e, func, FormatJsArrowFunctionExpressionOptions.default(), f);
    return;
  }
  if (!isArrow && options.kind === ExprOptionsKind.Function) {
    const options2 = options.value;
    writeFunction(func, options2, f);
    return;
  }
  writeFunction(func, FunctionCacheMode.NoCache, f);
}

function writeObject(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Object) return;
  const props = kind.value;
  if (e.isAssignmentTarget()) {
    writeObjectAssignmentTarget(e, props, f);
    return;
  }
  writeObjectExpression(e, props, f);
}

function writeArray(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Array) return;
  const elements = kind.value;
  if (e.isAssignmentTarget()) {
    writeArrayAssignmentTarget(e, elements, f);
    return;
  }
  writeArrayExpression(e, elements, f);
}

function writeUnaryExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const op = e.unaryOp();
  const operand = e.operand();
  if (!(op !== null && operand !== null)) return;
  if (unOpIsUpdate(op)) {
    writeUpdateExpression(op, operand, f);
    return;
  }
  printExpressionsWriteUnaryExpression(op, operand, f);
}

function writeBinaryExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const binaryOp = e.binaryOp();
  if (binaryOp !== null && binaryOp === BinOp.Comma) {
    writeSequenceExpression(e, f);
    return;
  }
  writeBinaryLikeExpression(e, f);
}

function writeAssignmentExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  printExpressionsWriteAssignmentExpression(e, f);
}

function writeConditionalExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  printExpressionsWriteConditionalExpression(e, f);
}

/** Handles the kinds that `writeExpression` doesn't dispatch directly. */
function writeLessCommonExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.BigInt:
      writeBigIntLiteral(e, f);
      return;
    case ExprKindTag.Regex: {
      const regex = kind.value;
      writeRegExpLiteral(e, regex, f);
      return;
    }
    case ExprKindTag.Template: {
      const template = kind.value;
      writeTemplateLiteral(e, template, f);
      return;
    }
    case ExprKindTag.TaggedTemplate: {
      const call = kind.value;
      writeTaggedTemplateExpression(e, call, f);
      return;
    }
    case ExprKindTag.Class: {
      const class_ = kind.value;
      writeClass(class_, f);
      return;
    }
    case ExprKindTag.Spread: {
      if (e.jsxContainerSpan() !== null) {
        writeJsxSpreadChild(e, f);
        return;
      }
      const argument = kind.value;
      formatterWrite(f, "...", argument);
      return;
    }
    case ExprKindTag.Await: {
      const argument = kind.value;
      writeAwaitExpression(e, argument, f);
      return;
    }
    case ExprKindTag.Yield:
      writeYieldExpression(kind.value, kind.star, f);
      return;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      if (e.isAngleBracketAssertion()) {
        if (f.file().isFlow) {
          writeTypeCastExpression(e, f);
          return;
        }
        writeTsTypeAssertion(e, f);
        return;
      }
      writeAsOrSatisfiesExpression(e, f);
      return;
    case ExprKindTag.Satisfies:
      writeAsOrSatisfiesExpression(e, f);
      return;
    case ExprKindTag.NonNull: {
      const expression = kind.value;
      formatterWrite(f, expression, new FormatNonNullMarks(e));
      return;
    }
    case ExprKindTag.Instantiation:
      formatterWrite(f, kind.expr, typeArguments(kind.typeArgs, { kind: NodeKind.Expr, value: e }));
      return;
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      writeJsxElement(e, jsx, f);
      return;
    }
    case ExprKindTag.ImportCall:
      writeImportExpression(e, kind.args, f);
      return;
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      writeMetaProperty(e, f);
      return;
    default:
      return;
  }
}

export function stmtFmt(self: Stmt, f: Pinned<IrFormatterFormatter>): void {
  formatStatement(self, f);
}

function formatStatement(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  if (!f.context.hasStackLeft()) return;
  if (f.isQuiet()) {
    writeStatement(statement, f);
    return;
  }
  formatStatementWithComments(statement, f);
}

function formatStatementWithComments(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  // The `AstNodes` of a function or class declaration is backed by the function or class, not by the statement.
  const tag = statement.tag();
  const isBackedByStatement = !(tag === StmtTag.Fn || tag === StmtTag.Class);
  if (isBackedByStatement && !f.comments().isOwner({ kind: NodeKind.Stmt, value: statement })) {
    f.context.takeSkipTrailingComments();
    f.inScope(statement.span(), f2 => {
      writeStatement(statement, f2);
    });
  } else {
    formatNodeWithComments(stmtAsAstNodes(statement), f, f2 => {
      writeStatement(statement, f2);
    });
  }
  if (f.context.commentsWithoutPrinter.length !== 0) writeCommentsWithoutPrinter(statement.span(), f);
}

/**
 * Writes the comments inside `span` (a statement or a class member) that weren't printed in the first pass. See
 * `formatWithMarks`.
 */
function writeCommentsWithoutPrinter(span: Span, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  const ids = pinned(f.context.commentsWithoutPrinter.taken());
  // The ids are in source order.
  const first = partitionPoint(ids.room, 0, ids.length, given => astCommentsComment(f.file(), given).span().start < span.start);
  const end = partitionPoint(ids.room, 0, ids.length, given => astCommentsComment(f.file(), given).span().start < span.end);
  const all: Lasting<u32[]> = first <= end && end <= ids.length ? subarray(ids.room, first, end) : [];
  for (const id of all) {
    const comment = f
      .comments()
      .all()
      .slice(id, id + 1);
    formatTrailingCommentsFmt(asTrailingComments(comment), f);
  }
  f.context.commentsWithoutPrinter.become(ids);
}

/** True if `statement` is in the head of a `for`, not its body. */
export function isInHeadOfFor(statement: Stmt): boolean {
  const parent = statement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    switch (kind.kind) {
      case StmtKindTag.For: {
        const body = kind.body;
        if (statement.span().end <= body.span().start) return true;
        break;
      }
      case StmtKindTag.ForIn: {
        const body = kind.body;
        if (statement.span().end <= body.span().start) return true;
        break;
      }
      case StmtKindTag.ForOf: {
        const body = kind.body;
        if (statement.span().end <= body.span().start) return true;
        break;
      }
    }
  }
  return false;
}

/**
 * Prettier's `printIgnored` for a statement. `span` is the statement's span without its `;`, which is printed
 * according to the options.
 */
function writeIgnoredStatement(statement: Stmt, span: Span, f: Pinned<IrFormatterFormatter>): void {
  if (ignoredNodeTerminatorFollowsSemi(f)) {
    writeIgnoredStatementWithoutTerminator(statement, span, f);
    return;
  }
  const kind = statement.kind();
  let hasSemicolon: boolean;
  switch (kind.kind) {
    case StmtKindTag.Var:
      if (statement.isExported() && span.start < statement.spanWithoutExport().start) {
        // `export var a` is an `ExportNamedDeclaration`.
        hasSemicolon = span.end < statement.span().end;
        break;
      }
      if (isInHeadOfFor(statement)) {
        // Prettier adds one in the head of a `for` too: `for (/* prettier-ignore */ const a; of b)`.
        hasSemicolon = false;
        break;
      }
      hasSemicolon = true;
      break;
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
    case StmtKindTag.Debugger:
      hasSemicolon = true;
      break;
    default:
      hasSemicolon = span.end < statement.span().end;
  }
  const hasSemicolon2 = hasSemicolon;
  if (semicolonsIsAlways(f.options().semicolons)) {
    f.trackCursor(span, f2 => {
      formatterWrite(f2, new FormatSuppressedNode(span), hasSemicolon2 ? ";" : null);
    });
    return;
  }
  const needsLeadingSemicolon = ignoredStatementNeedsSemicolon(statement, span.start, f);
  f.trackCursor(span, f2 => {
    formatterWrite(f2, needsLeadingSemicolon ? ";" : null, new FormatSuppressedNode(span));
  });
}

/**
 * For oxfmt the `;` at the end of a statement or class member isn't covered by a `prettier-ignore` comment. It's
 * printed or omitted as for any other statement. Prettier only adds one to a statement that has one, and copies
 * members, type aliases and functions without a body verbatim.
 *
 * The exception is a declaration that's ignored after its `export`, which oxfmt copies along with its `;`. See
 * `isIgnoredWithItsSemicolon` in `print/export_declarations.rs`.
 */
export function ignoredNodeTerminatorFollowsSemi(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** See `ignoredNodeTerminatorFollowsSemi`. `span` is the same as for `writeIgnoredStatement`. */
function writeIgnoredStatementWithoutTerminator(statement: Stmt, span: Span, f: Pinned<IrFormatterFormatter>): void {
  const content = endsWithTerminator(statement) ? withoutSemicolon(f.file(), Span.new(span.start, statement.span().end)) : span;
  if (semicolonsIsAlways(f.options().semicolons)) {
    const terminator: string | null = endsWithTerminator(statement) ? ";" : null;
    f.trackCursor(content, f2 => {
      formatterWrite(f2, new FormatSuppressedNode(content), terminator);
    });
    return;
  }
  // If a type cast comment comes first, the `;` was already printed before it: see
  // `semicolonGoesBeforeIgnoredStatementCastComment`.
  const needsLeadingSemicolon = ignoredStatementNeedsSemicolon(statement, content.start, f) && !followsTypeCastComment(content.start, f);
  f.trackCursor(content, f2 => {
    formatterWrite(f2, needsLeadingSemicolon ? ";" : null, new FormatSuppressedNode(content));
  });
}

/** True if `statement` ends with a `;` when semicolons are enabled. */
function endsWithTerminator(statement: Stmt): boolean {
  // The `;` after the declaration in the head of a loop is a separator.
  if (isInHeadOfFor(statement)) return false;
  let last = statement;
  for (;;) {
    const kind = last.kind();
    let stmt: Stmt;
    switch (kind.kind) {
      case StmtKindTag.If: {
        const yes = kind.yes;
        const no = kind.no;
        stmt = no ?? yes;
        break;
      }
      case StmtKindTag.For:
        stmt = kind.body;
        break;
      case StmtKindTag.ForIn:
        stmt = kind.body;
        break;
      case StmtKindTag.ForOf:
        stmt = kind.body;
        break;
      case StmtKindTag.While:
        stmt = kind.body;
        break;
      case StmtKindTag.With:
        stmt = kind.body;
        break;
      case StmtKindTag.Labeled:
        stmt = kind.body;
        break;
      case StmtKindTag.TypeAlias:
      case StmtKindTag.ImportEquals:
      case StmtKindTag.ExportAssign:
      case StmtKindTag.ExportAsNamespace:
        return true;
      case StmtKindTag.Fn: {
        const func = kind.value;
        return !func.hasBody();
      }
      default:
        return endsBeforeSemicolon(last);
    }
    last = stmt;
  }
}

/**
 * `ExportNamedDeclaration.declaration`, `ExportDefaultDeclaration.declaration`: the statement
 * without its `export`.
 */
export class FormatDeclaration implements Value {
  constructor(readonly value: Stmt) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    formatNode(innerOfStmt(this.value), f, f2 => {
      writeDeclaration(this.value, f2);
    });
  }
}

/** Step 5 for a statement. */
function writeStatement(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  const tag = statement.tag();
  const isDeclaration = !(tag === StmtTag.ExportNamed || tag === StmtTag.ExportDefault || tag === StmtTag.ExportStar);
  if (isDeclaration && !statement.modifiers().isEmpty(Modifier) && statement.isExported()) {
    writeExportedDeclaration(statement, f);
    return;
  }
  writeDeclaration(statement, f);
}

/** Step 5 for a statement, without its `export`. */
export function writeDeclaration(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Empty:
      writeEmptyStatement(statement, f);
      return;
    case StmtKindTag.Debugger:
      if (f.options().isReduced) {
        writePlaceholder(f);
        new OptionalSemicolon().fmt(f);
        return;
      }
      formatterWrite(f, "debugger", new OptionalSemicolon());
      return;
    case StmtKindTag.Expr: {
      const expression = kind.value;
      if (expression.tag() === ExprTag.String && statement.directive() !== null) {
        writeDirective(statement, f);
        return;
      }
      const expression2 = kind.value;
      writeExpressionStatement(statement, expression2, f);
      return;
    }
    case StmtKindTag.Var: {
      const declarations = kind.value;
      writeVariableDeclaration(statement, declarations, f);
      return;
    }
    case StmtKindTag.Fn: {
      const func = kind.value;
      writeFunction(func, FunctionCacheMode.NoCache, f);
      return;
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      writeClass(class_, f);
      return;
    }
    case StmtKindTag.Interface: {
      const interface_ = kind.value;
      writeTsInterfaceDeclaration(statement, interface_, f);
      return;
    }
    case StmtKindTag.TypeAlias: {
      const alias = kind.value;
      writeTsTypeAliasDeclaration(statement, alias, f);
      return;
    }
    case StmtKindTag.Enum: {
      const declaration = kind.value;
      writeTsEnumDeclaration(statement, declaration, f);
      return;
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      writeTsModuleDeclaration(statement, module, f);
      return;
    }
    case StmtKindTag.Return: {
      const argument = kind.value;
      writeReturnStatement(statement, argument, f);
      return;
    }
    case StmtKindTag.If: {
      const { test, yes } = kind;
      const no = kind.no;
      writeIfStatement(statement, test, yes, no, f);
      return;
    }
    case StmtKindTag.For: {
      const init = kind.init;
      const test = kind.test;
      const update = kind.update;
      writeForStatement(statement, init, test, update, kind.body, f);
      return;
    }
    case StmtKindTag.ForIn:
      writeForInStatement(statement, kind.left, kind.expr, kind.body, f);
      return;
    case StmtKindTag.ForOf:
      writeForOfStatement(statement, kind.left, kind.expr, kind.body, kind.isAwait, f);
      return;
    case StmtKindTag.While:
      writeWhileStatement(statement, kind.test, kind.body, f);
      return;
    case StmtKindTag.DoWhile:
      writeDoWhileStatement(statement, kind.body, kind.test, f);
      return;
    case StmtKindTag.Block: {
      const body = kind.value;
      writeBlockStatement(statement, body, f);
      return;
    }
    case StmtKindTag.With:
      writeWithStatement(statement, kind.object, kind.body, f);
      return;
    case StmtKindTag.Switch:
      writeSwitchStatement(statement, kind.expr, kind.cases, f);
      return;
    case StmtKindTag.Try: {
      const block = kind.block;
      const param = kind.param;
      const handler = kind.handler;
      const finalizer = kind.finalizer;
      writeTryStatement(statement, block, param, handler, finalizer, f);
      return;
    }
    case StmtKindTag.Throw: {
      const argument = kind.value;
      writeThrowStatement(statement, argument, f);
      return;
    }
    case StmtKindTag.Break:
      writeBreakStatement(statement, f);
      return;
    case StmtKindTag.Continue:
      writeContinueStatement(statement, f);
      return;
    case StmtKindTag.Labeled:
      writeLabeledStatement(statement, kind.body, f);
      return;
    case StmtKindTag.Import: {
      const import_ = kind.value;
      writeImportDeclaration(statement, import_, f);
      return;
    }
    case StmtKindTag.ImportEquals: {
      const import_ = kind.value;
      writeTsImportEqualsDeclaration(statement, import_, f);
      return;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      writeExportNamedDeclaration(statement, export_, f);
      return;
    }
    case StmtKindTag.ExportStar:
      writeExportAllDeclaration(statement, f);
      return;
    case StmtKindTag.ExportDefault: {
      const expression = kind.value;
      writeExportDefaultExpression(statement, expression, f);
      return;
    }
    case StmtKindTag.ExportAssign: {
      const expression = kind.value;
      writeTsExportAssignment(expression, f);
      return;
    }
    case StmtKindTag.ExportAsNamespace:
      writeTsNamespaceExportDeclaration(statement, f);
      return;
  }
}

export function typeNodeFmt(self: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (!f.context.hasStackLeft()) return;
  if (f.isQuiet()) {
    writeTypeInParentheses(self, f);
    return;
  }
  formatTypeWithComments(self, f);
}

function writeTypeInParentheses(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  const tag = ty.tag();
  if (tag === TypeTag.Keyword || tag === TypeTag.BoolLit) {
    sourceText(ty.span()).fmt(f);
    return;
  }
  // No other kind of type ever needs parentheses.
  const typeTag = tag as TypeTag;
  let mayNeedParentheses: boolean;
  switch (typeTag) {
    case TypeTag.Fn:
    case TypeTag.Infer:
    case TypeTag.Union:
    case TypeTag.Intersection:
    case TypeTag.Cond:
    case TypeTag.Keyof:
    case TypeTag.Readonly:
    case TypeTag.UniqueSymbol:
    case TypeTag.Typeof:
    case TypeTag.Import:
      mayNeedParentheses = true;
      break;
    case TypeTag.Unique:
      // Flow's `renders T` writes its own.
      mayNeedParentheses = !f.file().isFlow;
      break;
    case TypeTag.Ref:
      // In Flow, as the return type of an arrow function: `(): (A<{ b: () => void }>) => c`.
      mayNeedParentheses = f.file().isFlow;
      break;
    default:
      mayNeedParentheses = false;
  }
  const needsParentheses = mayNeedParentheses && parenthesesTsTypeNeedsParentheses(ty, f);
  if (needsParentheses) formatterWrite(f, "(");
  writeType(ty, f);
  if (needsParentheses) formatterWrite(f, ")");
}

/** Prettier's `printIgnored` for a type, with the parentheses it needs. */
function writeSuppressedType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  const needsParentheses = parenthesesTsTypeNeedsParentheses(ty, f);
  f.trackCursor(ty.span(), f2 => {
    formatterWrite(f2, needsParentheses ? "(" : null, new FormatSuppressedNode(ty.span()), needsParentheses ? ")" : null);
  });
}

function formatTypeWithComments(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  const write = (f2: Pinned<IrFormatterFormatter>): void => {
    writeTypeInParentheses(ty, f2);
  };
  if (unionPrintsOwnComments(ty, f)) {
    formatNodeWithoutComments(typeNodeAsAstNodes(ty), f, f2 => {
      f2.trackCursor(ty.span(), write);
    });
    return;
  }
  formatNodeWithComments(typeNodeAsAstNodes(ty), f, write);
}

function writeType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  const kind = ty.kind();
  switch (kind.kind) {
    case TypeKindTag.Error:
      if (f.file().isFlow && writeNullableTypeOrTypeOperator(ty, f)) return;
      new FormatSuppressedNode(ty.span()).fmt(f);
      return;
    case TypeKindTag.Unique: {
      if (f.file().isFlow && writeNullableTypeOrTypeOperator(ty, f)) return;
      const operand = kind.value;
      formatterWrite(f, "unique", space(), operand);
      return;
    }
    case TypeKindTag.Heritage:
      formatterWrite(f, kind.expr, typeArguments(kind.args, { kind: NodeKind.Type, value: ty }));
      return;
    case TypeKindTag.Keyword:
    case TypeKindTag.BoolLit:
      sourceText(ty.span()).fmt(f);
      return;
    case TypeKindTag.Ref:
      writeTsTypeReference(ty, kind.name, kind.args, f);
      return;
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
      writeTsLiteralType(ty, f);
      return;
    case TypeKindTag.Template:
      writeTsTemplateLiteralType(ty, f);
      return;
    case TypeKindTag.Array: {
      const element = kind.value;
      if (f.file().isFlow) {
        writeArrayType(ty, element, f);
        return;
      }
      const element2 = kind.value;
      formatterWrite(f, element2, "[]");
      return;
    }
    case TypeKindTag.Tuple: {
      const elements = kind.value;
      writeTsTupleType(ty, elements, f);
      return;
    }
    case TypeKindTag.Union: {
      const types = kind.value;
      writeTsUnionType(ty, types, f);
      return;
    }
    case TypeKindTag.Intersection: {
      const types = kind.value;
      writeTsIntersectionType(ty, types, f);
      return;
    }
    case TypeKindTag.Fn: {
      const func = kind.value;
      writeTsFunctionType(ty, func, f);
      return;
    }
    case TypeKindTag.Object: {
      const members = kind.value;
      writeTsTypeLiteral(ty, members, f);
      return;
    }
    case TypeKindTag.Cond:
      writeTsConditionalType(ty, f);
      return;
    case TypeKindTag.Infer: {
      const param = kind.value;
      formatterWrite(f, "infer", space(), param);
      return;
    }
    case TypeKindTag.Mapped: {
      const mapped = kind.value;
      writeTsMappedType(ty, mapped, f);
      return;
    }
    case TypeKindTag.IndexedAccess: {
      const { obj, index } = kind;
      if (f.file().isFlow) {
        writeIndexedAccessType(ty, obj, index, f);
        return;
      }
      formatterWrite(f, kind.obj, "[", kind.index, "]");
      return;
    }
    case TypeKindTag.Keyof: {
      const operand = kind.value;
      formatterWrite(f, "keyof", space(), operand);
      return;
    }
    case TypeKindTag.Readonly: {
      const operand = kind.value;
      formatterWrite(f, "readonly", space(), operand);
      return;
    }
    case TypeKindTag.UniqueSymbol: {
      // `unique /* comment */ symbol`
      const comments = f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling;
      formatterWrite(f, "unique", space(), asLeadingComments(comments), "symbol");
      return;
    }
    case TypeKindTag.Typeof:
      writeTsTypeQuery(ty, kind.expr, kind.args, f);
      return;
    case TypeKindTag.Import:
      writeTsImportType(ty, f);
      return;
    case TypeKindTag.Predicate:
      writeTsTypePredicate(ty, f);
      return;
  }
}

/** ESTree's `TSTypeAnnotation` around `ty`, which is written after `mark` and a space. */
function formatTypeAnnotation(mark: string | null, ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  const write = (f2: Pinned<IrFormatterFormatter>): void => {
    formatterWrite(f2, mark, mark !== null ? space() : null, ty);
  };
  if (f.isQuiet()) {
    const tag = ty.tag();
    let startsWithText: boolean;
    switch (tag) {
      case TypeTag.Keyword:
      case TypeTag.BoolLit:
      case TypeTag.Ref:
      case TypeTag.StringLit:
      case TypeTag.NumberLit:
      case TypeTag.Object:
      case TypeTag.Tuple:
        startsWithText = true;
        break;
      default:
        startsWithText = false;
    }
    // These start with text, so the space is always printed.
    if (mark !== null && mark === ":" && startsWithText) {
      formatterWrite(f, ": ", ty);
      return;
    }
    write(f);
    return;
  }
  if (f.file().isFlow && isDirectlyInFunctionType(ty)) {
    write(f);
    return;
  }
  const node: AstNodes = { kind: AstNodesKind.TSTypeAnnotation, value: ty };
  if (!f.comments().ofNode(node).leading.isEmpty() && !omitsSpaceBeforeTypeAnnotationComment(ty, f)) space().fmt(f);
  formatNode(node, f, write);
}

/**
 * `const a /* comment * / : T = 1` is `const a/* comment * / : T = 1` for oxfmt, and
 * `class A { b() /* comment * / : T {} }` has `b()/* comment * / : T {}`. This doesn't apply in
 * `function a(b /* comment * / : T) /* comment * / : T {}`, that is, after a parameter's name or pattern, or after the
 * parameters of a function declared with `function`.
 */
function omitsSpaceBeforeTypeAnnotationComment(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  if (!flavorIsOxfmt(f.options().flavor)) return false;
  const parent = ty.parent();
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    // The `a` of `[a: string]: T` is a parameter in the tree.
    return (
      paramAsAstNodes(param).kind !== AstNodesKind.FormalParameter || isSomeAnd(param.func(), func => func.kind() === FnKind.IndexSignature)
    );
  }
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    const kind = func.kind();
    return !(kind === FnKind.Decl || kind === FnKind.Expr);
  }
  return true;
}

/** `: T` */
export class FormatTypeAnnotation implements Value {
  constructor(readonly value: TypeNode) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    formatTypeAnnotation(":", this.value, f);
  }

  span(): Span {
    return this.value.annotationSpan();
  }
}

/** The `T` of `a is T`. */
export class FormatTypeOfPredicate implements Value {
  constructor(readonly value: TypeNode) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    formatTypeAnnotation(null, this.value, f);
  }
}

export function formatReturnTypeOfFunctionTypeFmt(self: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  formatTypeAnnotation("=>", self, f);
}

export function paramFmt(self: Param, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode(paramAsAstNodes(self), f, f2 => {
    writeFormalParameter(self, f2);
  });
}

export function propFmt(self: Prop, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode(propAsAstNodes(self), f, f2 => {
    writeProperty(self, f2);
  });
}

export function varDeclFmt(self: VarDecl, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode(varDeclAsAstNodes(self), f, f2 => {
    writeVariableDeclarator(self, f2);
  });
}

export function memberFmt(self: Member, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode(memberAsAstNodes(self), f, f2 => {
    writeMember(self, f2);
  });
  if (f.context.commentsWithoutPrinter.length !== 0) writeCommentsWithoutPrinter(self.span(), f);
}

export function enumMemberFmt(self: EnumMember, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode({ kind: AstNodesKind.TSEnumMember, value: self }, f, (f2: Pinned<IrFormatterFormatter>): void => {
    writeTsEnumMember(self, f2);
  });
}

export function exportSpecFmt(self: ExportSpec, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode({ kind: AstNodesKind.ExportSpecifier, value: self }, f, (f2: Pinned<IrFormatterFormatter>): void => {
    writeExportSpecifier(self, f2);
  });
}

export function importSpecFmt(self: ImportSpec, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode({ kind: AstNodesKind.ImportSpecifier, value: self }, f, (f2: Pinned<IrFormatterFormatter>): void => {
    writeImportSpecifier(self, f2);
  });
}

export function typeParamFmt(self: TypeParam, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode({ kind: AstNodesKind.TSTypeParameter, value: self }, f, (f2: Pinned<IrFormatterFormatter>): void => {
    writeTsTypeParameter(self, f2);
  });
}

export function patPropFmt(self: PatProp, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode({ kind: AstNodesKind.BindingProperty, value: self }, f, (f2: Pinned<IrFormatterFormatter>): void => {
    writeBindingProperty(self, f2);
  });
}

export function caseFmt(self: Case, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode({ kind: AstNodesKind.SwitchCase, value: self }, f, (f2: Pinned<IrFormatterFormatter>): void => {
    writeSwitchCase(self, f2);
  });
}

export function patFmt(self: Pat, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  formatNode(patAsAstNodes(self), f, f2 => {
    writeBindingPattern(self, f2);
  });
}

export function patElemFmt(self: PatElem, f: Pinned<IrFormatterFormatter>): void {
  writeArrayPatternElement(self, f);
}

export function tupleElemFmt(self: TupleElem, f: Pinned<IrFormatterFormatter>): void {
  // An element that's only a type is formatted as that type.
  if (self.getName() === null && !self.isRest() && !self.isOptional()) {
    typeNodeFmt(self.ty(), f);
    return;
  }
  formatNode(tupleElemAsAstNodes(self), f, f2 => {
    writeTsTupleElement(self, f2);
  });
}
