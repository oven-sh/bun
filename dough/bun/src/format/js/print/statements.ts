"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import {
  type BlockIndent,
  type Group,
  type Line,
  type LineSuffixBoundary,
  type Space,
  emptyLine,
  group,
  hardLineBreak,
  inGroup,
  inSoftBlockIndent,
  lineSuffixBoundary,
  maybeSpace,
  softBlockIndent,
  softLineBreak,
  softLineBreakOrSpace,
  space,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astParent, stmtAsAstNodes } from "../ast-nodes.ts";
import { CommentList, type OwnedComments, commentLooksLikeTypeCast } from "../comments.ts";
import { exprFmt, identifier, nameWithoutComments, stmtFmt } from "../format.ts";
import { expressionNeedsParentheses } from "../parentheses/expression.ts";
import { canAvoidParentheses } from "./parameters.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { sourceTextByteAt } from "../source-text.ts";
import {
  asLeadingComments,
  asTrailingComments,
  commentsStayBetweenHeadAndBody,
  danglingComments,
  formatDanglingCommentsFmt,
} from "../trivia.ts";
import { ExpressionLeftSide } from "../utils/expression.ts";
import { FormatNodeWithoutTrailingComments } from "../utils/index.ts";
import { binOpIsLogical } from "../utils/operators.ts";
import {
  FormatStatementBody,
  TrailingComments,
  writeCommentsBeforeKeyword,
  writeCommentsBeforeToken,
  writeSpaceBeforeBody,
} from "../utils/statement-body.ts";
import { commentsOfExpression, hasComments, isCastTarget } from "../utils/typecast.ts";
import { HtmlRoot, flavorIsOxfmt, semicolonsIsAsNeeded } from "../../options.ts";
import { isPreviousLineEmpty } from "../../text.ts";
import type { CommentsComment } from "../../../lint/ast/comments.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { body } from "../../../lint/ast/index.ts";
import { Stmt, StmtKindTag } from "../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { UnOp } from "../../../sema/hir.ts";

/** `;`, which is only printed where a statement is required: Prettier's `isMeaningfulEmptyStatement`. */
export function writeEmptyStatement(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  switch (astParent(statement).kind) {
    case AstNodesKind.DoWhileStatement:
    case AstNodesKind.IfStatement:
    case AstNodesKind.WhileStatement:
    case AstNodesKind.ForStatement:
    case AstNodesKind.ForInStatement:
    case AstNodesKind.ForOfStatement:
    case AstNodesKind.WithStatement:
    case AstNodesKind.LabeledStatement:
      write(f, ";");
      return;
  }
}

/** True if `statement` comes after the end of another statement, not after the head of one. */
function canFollowAStatement(statement: Stmt): boolean {
  const parent = astParent(statement);
  let holds: boolean;
  switch (parent.kind) {
    case AstNodesKind.IfStatement:
    case AstNodesKind.DoWhileStatement:
    case AstNodesKind.WhileStatement:
    case AstNodesKind.ForStatement:
    case AstNodesKind.ForInStatement:
    case AstNodesKind.ForOfStatement:
    case AstNodesKind.WithStatement:
    case AstNodesKind.LabeledStatement:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds && statement.directive() === null;
}

/**
 * Without semicolons, true if a `(` printed before `e`, which `expressionStatementNeedsSemicolon` doesn't know
 * about, needs a `;` before it because `e` starts a statement. Prettier doesn't print one.
 */
export function parenthesisBeforeNeedsSemicolon(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const inHtml = f.options().inHtml;
  if (!semicolonsIsAsNeeded(f.options().semicolons) || inHtml.isInlineEventHandler || inHtml.root === HtmlRoot.VueEventBinding)
    return false;
  let top = e;
  for (;;) {
    const parent = top.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        if (parent2.kind().kind === ExprKindTag.Cond) return false;
        const parent3 = parent.value;
        const left = ExpressionLeftSide.from(parent3).left();
        if (left !== null && left.expr.eq2(top)) {
          top = parent3;
          continue;
        }
        break;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        const kind = statement.kind();
        return (
          kind.kind === StmtKindTag.Expr &&
          kind.value.eq2(top) &&
          canFollowAStatement(statement) &&
          !expressionStatementNeedsSemicolon(statement, top, f)
        );
      }
    }
    // The outer conditional prints its own `(` before this one.
    return false;
  }
}

/**
 * Without semicolons, true if the statement has to start with a `;` so it isn't parsed as a continuation of the
 * previous line: it starts with `(`, `[`, `` ` ``, `+`, `-`, `/` or `<`.
 */
export function expressionStatementNeedsSemicolon(statement: Stmt, expression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (!canFollowAStatement(statement)) return false;
  // `a => {}` starts with a name.
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Fn) {
    const func = kind.value;
    if (func.isArrow()) return !canAvoidParentheses(func, f);
  }
  if (kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.Yield) return false;
  const iterator = pinned(ExpressionLeftSide.from(expression).iter());
  let found: boolean = false;
  for (let current = iterator.iteratorNext(); current !== null; current = iterator.iteratorNext()) {
    let holds: boolean;
    block: {
      const e = current.expr;
      // `/** @type {T} */ (a).b` keeps its parentheses.
      if (f.comments().hasTypeCastComments() && e.isParenthesized()) {
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(e.parens());
        let holds2: boolean = false;
        for (;;) {
          const left = ref.value;
          if (left.length === 0) break;
          ref.value = subarray(left, 1);
          const item = left[0];
          if (f.comments().isCastParenthesis(item.start)) {
            holds2 = true;
            break;
          }
        }
        if (holds2) {
          holds = true;
          break block;
        }
      }
      if (current.isAssignmentTarget) {
        const kind = e.kind();
        if (
          kind.kind === ExprKindTag.Array ||
          kind.kind === ExprKindTag.As ||
          kind.kind === ExprKindTag.AsConst ||
          kind.kind === ExprKindTag.Satisfies
        ) {
          holds = true;
        } else {
          holds = false;
        }
        break block;
      }
      let needsParentheses = expressionNeedsParentheses(e, f);
      if (!needsParentheses) {
        const kind = e.kind();
        switch (kind.kind) {
          case ExprKindTag.Array:
          case ExprKindTag.Regex:
          case ExprKindTag.Jsx:
          case ExprKindTag.Template:
            needsParentheses = true;
            break;
          case ExprKindTag.As:
          case ExprKindTag.AsConst:
            needsParentheses = e.isAngleBracketAssertion();
            break;
          case ExprKindTag.Fn:
            needsParentheses = kind.value.isArrow();
            break;
          case ExprKindTag.Unary: {
            const op = kind.op;
            if (op === UnOp.Plus || op === UnOp.Minus) needsParentheses = true;
            else needsParentheses = false;
            break;
          }
          default:
            needsParentheses = false;
        }
      }
      holds = needsParentheses;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Like `expressionStatementNeedsSemicolon`, for a statement that is copied verbatim from the source starting at
 * `start`. The copied text can start with a parenthesis that the printer would have dropped. Prettier's output for
 * `a = b⏎// prettier-ignore⏎(c).d()` calls `b`.
 */
export function ignoredStatementNeedsSemicolon(statement: Stmt, start: u32, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Expr) return false;
  const expression = kind.value;
  return (
    expressionStatementNeedsSemicolon(statement, expression, f) ||
    (sourceTextByteAt(f.sourceText(), start) === ch("(") && canFollowAStatement(statement))
  );
}

/** True if the last comment before the token at `position` looks like a type cast, with or without a `(` after it. */
export function followsTypeCastComment(position: u32, f: Pinned<IrFormatterFormatter>): boolean {
  const commentsComment2 = f.comments().commentsDirectlyBefore(position).last();
  return commentsComment2 !== null && commentLooksLikeTypeCast(commentsComment2);
}

/** Prettier's `isSingleJsxExpressionStatementInMarkdown`: a Markdown code block that contains only JSX. */
function isSingleJsxStatementInMarkdown(statement: Stmt, expression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const holds = f.options().isInMarkdown && expression.kind().kind === ExprKindTag.Jsx;
  return holds && astParent(statement).kind === AstNodesKind.Program && body(f.file()).getLen(Stmt) === 1;
}

/**
 * Prettier's `shouldPrintSemicolon` for a statement that's the whole value of an HTML attribute. Returns `null` if it
 * isn't, so the statement ends like any other.
 */
function semicolonForOnlyStatementInHtml(statement: Stmt, expression: Expr, f: Pinned<IrFormatterFormatter>): boolean | null {
  const inHtml = f.options().inHtml;
  const holds =
    !(inHtml.isInlineEventHandler || inHtml.root === HtmlRoot.VueEventBinding) ||
    body(f.file()).getLen(Stmt) !== 1 ||
    astParent(statement).kind !== AstNodesKind.Program;
  if (holds) return null;
  if (inHtml.isInlineEventHandler) return false;
  // `unwrapVueEventBindingTsNode`
  let expression2 = expression;
  for (;;) {
    const kind = expression2.kind();
    if (!(
      kind.kind === ExprKindTag.As ||
      kind.kind === ExprKindTag.Satisfies ||
      kind.kind === ExprKindTag.Instantiation ||
      kind.kind === ExprKindTag.AsConst ||
      kind.kind === ExprKindTag.NonNull
    ))
      break;
    const expr =
      kind.kind === ExprKindTag.As
        ? kind.expr
        : kind.kind === ExprKindTag.Satisfies
          ? kind.expr
          : kind.kind === ExprKindTag.Instantiation
            ? kind.expr
            : kind.kind === ExprKindTag.AsConst
              ? kind.value
              : kind.kind === ExprKindTag.NonNull
                ? kind.value
                : unreachable();
    expression2 = expr;
  }
  // A function, or a path to one, which Vue calls.
  const kind = expression2.kind();
  const holds2 =
    kind.kind === ExprKindTag.Fn || kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index
      ? true
      : kind.kind === ExprKindTag.Ident
        ? !isText(expression2.text(), "undefined")
        : false;
  return holds2;
}

export function writeExpressionStatement(statement: Stmt, expression: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (isSingleJsxStatementInMarkdown(statement, expression, f)) {
    exprFmt(expression, f);
    return;
  }
  const semicolonInHtml = semicolonForOnlyStatementInHtml(statement, expression, f);
  // Before a type cast comment, `FormatStatements` has already printed the `;`.
  if (
    semicolonsIsAsNeeded(f.options().semicolons) &&
    semicolonInHtml === null &&
    expressionStatementNeedsSemicolon(statement, expression, f) &&
    !followsTypeCastComment(statement.span().start, f)
  )
    write(f, ";");
  exprFmt(expression, f);
  if (semicolonInHtml === null) {
    new OptionalSemicolon().fmt(f);
    return;
  }
  if (semicolonInHtml !== null && semicolonInHtml) write(f, ";");
}

export function writeDoWhileStatement(statement: Stmt, body: Stmt, test: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  // oxfmt keeps the comments before the `while` on their lines. Comments on the line of a non-block body break the
  // group: `do⏎  a; // comment⏎while (b);`
  const commentsStay = !f.isQuiet() && commentsStayBetweenHeadAndBody(f);
  const kind = body.kind();
  const trailingComments = !commentsStay
    ? TrailingComments.All
    : commentsStay && kind.kind === StmtKindTag.Block
      ? TrailingComments.None
      : TrailingComments.OnSameLine;
  const formatBody = FormatStatementBody.new(body).withTrailingComments(trailingComments);
  group<[string, FormatStatementBody]>(["do", formatBody]).fmt(f);
  const needsSeparator =
    !commentsStay ||
    writeCommentsBeforeKeyword(
      f.comments().ofNode(stmtAsAstNodes(body)).trailing,
      f.comments().ofNode({ kind: AstNodesKind.DoWhileStatement, value: statement }).dangling,
      f,
    );
  const bodyKind = body.kind();
  if (needsSeparator) {
    if (needsSeparator && bodyKind.kind === StmtKindTag.Block) space().fmt(f);
    else hardLineBreak().fmt(f);
  }
  write(f, "while", space(), "(", new FormatCondition(test), ")", new OptionalSemicolon());
}

/** `!(a || b)` or `!!(a || b)` */
function isNegatedLogicalExpression(test: Expr): boolean {
  const argument = logicalNotArgument(test);
  if (argument === null) return false;
  const argument2 = logicalNotArgument(argument) ?? argument;
  const kind = argument2.kind();
  if (kind.kind === ExprKindTag.Binary) {
    if (binOpIsLogical(kind.op)) return true;
  }
  return false;
}

function logicalNotArgument(e: Expr): Expr | null {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) return kind.operand;
  return null;
}

/** Prettier 3.9 prints `if (!(` on one line. oxfmt follows 3.8, which breaks after `if (`. */
function hugsNegatedCondition(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `shouldInlineCondition`: a negated logical expression starts right after the statement's `(`, so its
 * operands are indented the same as without the `!`.
 */
function shouldInlineCondition(test: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return isNegatedLogicalExpression(test) && hugsNegatedCondition(f) && !hasComments(test, f) && !isCastTarget(test, f);
}

/**
 * Prettier's `printIfOrWhileConditionOrWithStatementObject`: the content of the parentheses of an `if`, `while`, `do`
 * or `with`.
 */
class FormatCondition implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const test = this.value;
    if (shouldInlineCondition(test, f)) {
      exprFmt(test, f);
      return;
    }
    group(softBlockIndent(test)).fmt(f);
  }
}

function writeWhileOrWithStatement(keyword: string, test: Expr, body: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  group<[string, Space, string, FormatCondition, string, FormatStatementBody]>([
    keyword,
    space(),
    "(",
    new FormatCondition(test),
    ")",
    FormatStatementBody.new(body),
  ]).fmt(f);
}

export function writeWhileStatement(statement: Stmt, test: Expr, body: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  writeWhileOrWithStatement("while", test, body, f);
}

export function writeWithStatement(statement: Stmt, object: Expr, body: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  writeWhileOrWithStatement("with", object, body, f);
}

/** An item in a `for` head: a declaration without its `;`, or an expression. */
export class FormatForHead implements Value {
  constructor(readonly value: Stmt) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    const kind = this.value.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const expression = kind.value;
      exprFmt(expression, f);
      return;
    }
    stmtFmt(this.value, f);
  }

  comments(f: Pinned<IrFormatterFormatter>): OwnedComments {
    const kind = this.value.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const expression = kind.value;
      return commentsOfExpression(expression, f);
    }
    return f.comments().ofNode(stmtAsAstNodes(this.value));
  }
}

/** True if the token before `comment` is the one-byte `token`. */
function followsToken(comment: CommentsComment, token: u8, f: Pinned<IrFormatterFormatter>): boolean {
  const prevTokenEnd = comment.prevTokenEnd();
  const lastByte: u32 | null = prevTokenEnd >= 1 ? prevTokenEnd - 1 : null;
  return (lastByte !== null ? sourceTextByteAt(f.sourceText(), lastByte) : null) === token;
}

/** `comments` follow a `;` in a `for` head. Returns the ones on the `;`'s line, if the line ends after them. */
function commentsEndingLineOfSemicolon(comments: CommentList, f: Pinned<IrFormatterFormatter>): CommentList {
  const comment = comments.first();
  if (comment !== null && followsToken(comment, ch(";"), f)) return comments.splitAtEndOfLine()[0];
  return CommentList.empty();
}

/**
 * See `commentsStayBetweenHeadAndBody`. Prints the content of a `for`'s parentheses when it has comments. Each
 * comment stays on its side of the two `;`. `dangling` holds the comments where the `for` has no initializer, test or
 * update.
 *
 * ```js
 * for (a; /* comment * /; /* comment * /);
 * for (
 *   a
 *   // comment
 *   ;
 *   b; // comment
 *   c
 * );
 * ```
 */
function writeForHeadWithCommentsInPlace(
  given: [Stmt | null, Expr | null, Expr | null],
  dangling: CommentList,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use cold";
  const [init, test, update] = given;
  const source = f.sourceText();
  const iterator = pinned(dangling.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!followsToken(next, ch("("), f)) break;
    count++;
  }
  const danglingIterator = pinned(dangling.iter());
  let count2 = 0;
  for (let next = danglingIterator.nextBack(); next !== null; next = danglingIterator.nextBack()) {
    if (sourceTextByteAt(source, next.nextTokenStart()) !== ch(")")) break;
    count2++;
  }
  const [inInit, rest]: [CommentList, CommentList] = dangling.splitAt(count);
  const [inTest, inUpdate]: [CommentList, CommentList] = rest.splitAt(Math.max(rest.len() - count2, 0));
  const isEmpty = init === null && test === null && update === null;
  const separator = !isEmpty ? softLineBreakOrSpace() : null;
  const init2 = init !== null ? new FormatForHead(init) : null;
  if (init2 !== null) new FormatNodeWithoutTrailingComments<FormatForHead>(init2).fmt(f);
  let beforeSemicolon: CommentList;
  let afterSemicolon: CommentList;
  if (init2 !== null) {
    const trailing = init2.comments(f).trailing;
    // `a; /* comment */ // comment⏎b`: comments that end the `;`'s line trail `a`.
    const iterator = pinned(trailing.iter());
    let count2: usize | null = null;
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (followsToken(next, ch(";"), f)) {
        count2 = count;
        break;
      }
      count++;
    }
    const splitAt = trailing.splitAt(count2 ?? trailing.len());
    beforeSemicolon = splitAt[0];
    afterSemicolon = splitAt[1];
  } else {
    beforeSemicolon = inInit;
    afterSemicolon = CommentList.empty();
  }
  writeCommentsBeforeToken(beforeSemicolon, f);
  const beforeTest = test !== null ? commentsOfExpression(test, f).leading : inTest;
  write(f, ";", asTrailingComments(afterSemicolon), asTrailingComments(commentsEndingLineOfSemicolon(beforeTest, f)), separator);
  if (test !== null) new FormatNodeWithoutTrailingComments<Expr>(test).fmt(f);
  let beforeSemicolon2: CommentList;
  let afterSemicolon2: CommentList;
  if (test !== null) {
    const trailing = commentsOfExpression(test, f).trailing;
    const iterator = pinned(trailing.iter());
    let count2: usize | null = null;
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (followsToken(next, ch(";"), f)) {
        count2 = count;
        break;
      }
      count++;
    }
    const splitAt = trailing.splitAt(count2 ?? trailing.len());
    beforeSemicolon2 = splitAt[0];
    afterSemicolon2 = splitAt[1];
  } else {
    beforeSemicolon2 = inTest;
    afterSemicolon2 = CommentList.empty();
  }
  writeCommentsBeforeToken(beforeSemicolon2, f);
  const beforeUpdate = update !== null ? commentsOfExpression(update, f).leading : inUpdate;
  write(f, ";", asTrailingComments(afterSemicolon2), asTrailingComments(commentsEndingLineOfSemicolon(beforeUpdate, f)));
  if (update !== null) {
    write(f, separator, update);
    return;
  }
  writeCommentsBeforeToken(inUpdate, f);
}

export function writeForStatement(
  statement: Stmt,
  init: Stmt | null,
  test: Expr | null,
  update: Expr | null,
  body: Stmt,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use noinline";
  const formatBody = FormatStatementBody.new(body);
  const node: AstNodes = { kind: AstNodesKind.ForStatement, value: statement };
  const dangling = f.isQuiet() ? CommentList.empty() : f.comments().ofNode(node).dangling;
  if (
    !f.isQuiet() &&
    commentsStayBetweenHeadAndBody(f) &&
    f.comments().hasCommentInSpan(Span.before(statement.span().start, body.span()))
  ) {
    const head = (f2: Pinned<IrFormatterFormatter>): void => {
      writeForHeadWithCommentsInPlace([init, test, update], dangling, f2);
    };
    inGroup(f, () => {
      write(f, "for (");
      inGroup(f, () => {
        inSoftBlockIndent(f, head);
      });
      write(f, ")", formatBody);
    });
    return;
  }
  // A comment in a head with nothing to attach to goes above the loop.
  if (!dangling.isEmpty()) write(f, danglingComments(node), softLineBreak());
  if (init === null && test === null && update === null) {
    group<[string, Space, string, FormatStatementBody]>(["for", space(), "(;;)", formatBody]).fmt(f);
    return;
  }
  group<
    [
      string,
      Space,
      string,
      Group<BlockIndent<[FormatForHead | null, string, Line, Expr | null, string, Line | null, Expr | null]>>,
      string,
      FormatStatementBody,
    ]
  >([
    "for",
    space(),
    "(",
    group(
      softBlockIndent([
        init !== null ? new FormatForHead(init) : null,
        ";",
        softLineBreakOrSpace(),
        test,
        ";",
        update !== null ? softLineBreakOrSpace() : null,
        update,
      ]),
    ),
    ")",
    formatBody,
  ]).fmt(f);
}

/**
 * See `commentsStayBetweenHeadAndBody`: a line comment in the head of a `for (a in b)`, which doesn't break, is
 * printed before the `)`. Prettier prints it after the `{`.
 */
function boundaryBeforeParenthesis(f: Pinned<IrFormatterFormatter>): LineSuffixBoundary | null {
  "use inline";
  return !f.isQuiet() && commentsStayBetweenHeadAndBody(f) ? lineSuffixBoundary() : null;
}

export function writeForInStatement(statement: Stmt, left: Stmt, right: Expr, body: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  group<[string, Space, string, FormatForHead, Space, string, Space, Expr, LineSuffixBoundary | null, string, FormatStatementBody]>([
    "for",
    space(),
    "(",
    new FormatForHead(left),
    space(),
    "in",
    space(),
    right,
    boundaryBeforeParenthesis(f),
    ")",
    FormatStatementBody.new(body),
  ]).fmt(f);
}

export function writeForOfStatement(
  statement: Stmt,
  left: Stmt,
  right: Expr,
  body: Stmt,
  isAwait: boolean,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use noinline";
  group<
    [
      string,
      [Space, string] | null,
      Space,
      string,
      FormatForHead,
      Space,
      string,
      Space,
      Expr,
      LineSuffixBoundary | null,
      string,
      FormatStatementBody,
    ]
  >([
    "for",
    isAwait ? [space(), "await"] : null,
    space(),
    "(",
    new FormatForHead(left),
    space(),
    "of",
    space(),
    right,
    boundaryBeforeParenthesis(f),
    ")",
    FormatStatementBody.new(body),
  ]).fmt(f);
}

export function writeIfStatement(
  statement: Stmt,
  test: Expr,
  consequent: Stmt,
  alternate: Stmt | null,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use noinline";
  // `if (a) b; // comment⏎else c;`: oxfmt prints the comment outside the group, so it doesn't break the group. A
  // `prettier-ignore` comment stays with the statement it applies to.
  const commentsStay = !f.isQuiet() && commentsStayBetweenHeadAndBody(f);
  const consequentNode = stmtAsAstNodes(consequent);
  const movesTrailingComments = commentsStay && alternate !== null && !f.comments().isIgnored(consequentNode);
  group<[string, FormatCondition, string, FormatStatementBody]>([
    "if (",
    new FormatCondition(test),
    ")",
    FormatStatementBody.new(consequent).withTrailingComments(movesTrailingComments ? TrailingComments.None : TrailingComments.All),
  ]).fmt(f);
  if (alternate === null) return;
  const isElseIf2 = alternate.kind().kind === StmtKindTag.If;
  const formatAlternate = FormatStatementBody.new(alternate).withForcedSpace(isElseIf2);
  const isAfterCommentsThatStay = writeUpToElse(statement, consequent, movesTrailingComments, f);
  write(f, "else", isAfterCommentsThatStay ? lineSuffixBoundary() : null, group(formatAlternate));
}

/**
 * Prints what's between the consequent and the `else`. Returns true if the comments there stay in place.
 *
 * Not inlined: `if (a) {} else if (b) {} else ..` is nested, and inlining would add this function's stack use to every
 * level.
 */
function writeUpToElse(statement: Stmt, consequent: Stmt, movesTrailingComments: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  "use noinline";
  const isConsequentBlock = consequent.kind().kind === StmtKindTag.Block;
  // The comments between the consequent and the `else`.
  const node: AstNodes = { kind: AstNodesKind.IfStatement, value: statement };
  const comments = f.isQuiet() ? CommentList.empty() : f.comments().ofNode(node).dangling;
  if (!f.isQuiet() && commentsStayBetweenHeadAndBody(f)) {
    const trailing = movesTrailingComments ? f.comments().ofNode(stmtAsAstNodes(consequent)).trailing : CommentList.empty();
    const needsSeparator = writeCommentsBeforeKeyword(trailing, comments, f);
    if (needsSeparator) {
      if (needsSeparator && isConsequentBlock) space().fmt(f);
      else hardLineBreak().fmt(f);
    }
    return true;
  }
  if (!isConsequentBlock) hardLineBreak().fmt(f);
  const first = comments.first();
  const last = comments.last();
  if (first !== null && last !== null) {
    const start = first.span().start;
    if (isPreviousLineEmpty(f.sourceText(), start)) emptyLine().fmt(f);
    else if (!first.hasNewlineBefore()) write(f, " ");
    else if (isConsequentBlock) hardLineBreak().fmt(f);
    formatDanglingCommentsFmt(danglingComments(node), f);
    if (last.isLine() || last.hasNewlineAfter()) hardLineBreak().fmt(f);
    else space().fmt(f);
  } else if (isConsequentBlock) {
    space().fmt(f);
  }
  return false;
}

function writeJump(keyword: string, statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  write(f, keyword);
  const label = statement.label();
  if (label !== null) write(f, space(), identifier(label));
  new OptionalSemicolon().fmt(f);
}

export function writeContinueStatement(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  writeJump("continue", statement, f);
}

export function writeBreakStatement(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  writeJump("break", statement, f);
}

export function writeLabeledStatement(statement: Stmt, body: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const label = statement.label();
  if (label === null) return;
  const hasLeadingComments = !f.isQuiet() && !f.comments().ofNode(stmtAsAstNodes(body)).leading.isEmpty();
  const isOnlySemicolon = body.kind().kind === StmtKindTag.Empty && !hasLeadingComments;
  if (f.isQuiet() || !commentsStayBetweenHeadAndBody(f)) {
    write(f, identifier(label), ":", maybeSpace(!isOnlySemicolon), body);
    return;
  }
  // `a // comment⏎: b;` prints as `a: // comment⏎b;`
  const labelComments = f.comments().ofName(label.span().start);
  write(f, asLeadingComments(labelComments.leading), nameWithoutComments(label.span()));
  const followsLineComment = writeCommentsBeforeToken(labelComments.trailing, f);
  write(f, ":", followsLineComment ? hardLineBreak() : null);
  if (!isOnlySemicolon) writeSpaceBeforeBody(stmtAsAstNodes(body), f);
  stmtFmt(body, f);
}
