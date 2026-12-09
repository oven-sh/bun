"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import {
  emptyLine,
  expandParent,
  hardLineBreak,
  inIndent,
  inSoftLineIndentOrSpace,
  maybeSpace,
  softLineIndentOrSpace,
  space,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, stmtAsAstNodes } from "../ast-nodes.ts";
import type { CommentList } from "../comments.ts";
import { stmtFmt } from "../format.ts";
import {
  asLeadingComments,
  asTrailingComments,
  commentsStayBetweenHeadAndBody,
  formatLeadingCommentsFmt,
  formatTrailingCommentsFmt,
} from "../trivia.ts";
import { FormatNodeWithoutTrailingComments } from "./index.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { isPreviousLineEmpty } from "../../text.ts";
import { type CommentsComment, withoutSemicolon } from "../../../lint/ast/comments.ts";
import { type Stmt, StmtKindTag } from "../../../lint/ast/stmt.ts";

/**
 * Prettier's `printClause`: the body of an `if`, `else`, loop or `with`. A block goes after a space. Anything else
 * goes on the next line if it doesn't fit.
 */
export class FormatStatementBody implements Value {
  constructor(
    readonly body: Stmt,
    readonly forceSpace: boolean,
    readonly trailingComments: TrailingComments,
  ) {}

  static new(body: Stmt): FormatStatementBody {
    return new FormatStatementBody(body, false, TrailingComments.All);
  }

  /** The body stays on the line: `else if`. */
  withForcedSpace(forced: boolean): FormatStatementBody {
    "use inline";
    return new FormatStatementBody(this.body, forced, this.trailingComments);
  }

  withTrailingComments(trailingComments: TrailingComments): FormatStatementBody {
    "use inline";
    return new FormatStatementBody(this.body, this.forceSpace, trailingComments);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (!f.isQuiet()) {
      this.fmtWithComments(f);
      return;
    }
    const body = this.body;
    const kind = body.kind();
    if (kind.kind === StmtKindTag.Empty) {
      stmtFmt(body, f);
      return;
    }
    if (kind.kind === StmtKindTag.Block) {
      write(f, space(), body);
      return;
    }
    if (this.forceSpace) {
      write(f, space(), body);
      return;
    }
    softLineIndentOrSpace(body).fmt(f);
  }

  /** Not inlined: `if (a) if (b) ..` is nested, and inlining would add this function's stack use to every level. */
  fmtWithComments(f: Pinned<IrFormatterFormatter>): void {
    "use noinline";
    const body = this.body;
    const content = (f2: Pinned<IrFormatterFormatter>): void => {
      if (f2.isQuiet() || this.trailingComments === TrailingComments.All) {
        stmtFmt(body, f2);
        return;
      }
      new FormatNodeWithoutTrailingComments<Stmt>(body).fmt(f2);
      if ((this.trailingComments as TrailingComments) === TrailingComments.OnSameLine) {
        const sameLine = splitAtFirstOwnLine(f2.comments().ofNode(stmtAsAstNodes(body)).trailing)[0];
        formatTrailingCommentsFmt(asTrailingComments(sameLine), f2);
        return;
      }
    };
    const firstLeadingComment = f.isQuiet() ? null : f.comments().ofNode(stmtAsAstNodes(body)).leading.first();
    const isEmpty = body.kind().kind === StmtKindTag.Empty;
    const isBlock = body.kind().kind === StmtKindTag.Block;
    if (firstLeadingComment !== null && (isEmpty || isBlock) && commentsStayBetweenHeadAndBody(f)) {
      writeSpaceBeforeBody(stmtAsAstNodes(body), f);
      content(f);
      return;
    }
    if (isEmpty) {
      write(f, maybeSpace(firstLeadingComment !== null));
      content(f);
      return;
    }
    // Prettier's `shouldPrintLeadingHardline`
    if (firstLeadingComment !== null && (firstLeadingComment.isMultilineBlock() || firstLeadingComment.hasNewlineBefore())) {
      if (isBlock) {
        write(f, hardLineBreak());
        content(f);
        return;
      }
      inIndent(f, () => {
        write(f, hardLineBreak());
        content(f);
      });
      return;
    }
    if (isBlock || this.forceSpace) {
      write(f, space());
      content(f);
      return;
    }
    if (hasLineCommentBeforeSemicolon(body, f)) expandParent().fmt(f);
    inSoftLineIndentOrSpace(f, content);
  }
}

/** Which of a body's trailing comments are printed with it. The caller prints the others. */
export const enum TrailingComments {
  All,
  /** The ones on the line where the body ends. */
  OnSameLine,
  None,
}

/**
 * `if (a) b() // comment⏎;[c].d()`: the `;` ends `b()`. oxfmt prints the comment after the `;`, and the statement
 * whose body is `b()` breaks. Not after `return` and `throw`.
 */
function hasLineCommentBeforeSemicolon(body: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet() || !flavorIsOxfmt(f.options().flavor)) return false;
  const kind = body.kind();
  if (kind.kind === StmtKindTag.Return || kind.kind === StmtKindTag.Throw) return false;
  const span = body.span();
  if (!(withoutSemicolon(f.file(), span).end < span.end)) return false;
  const iterator = pinned(
    f
      .comments()
      .commentsDirectlyBefore((span.end - 1) >>> 0)
      .iter(),
  );
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (comment.isLine() && !comment.hasNewlineBefore()) {
      found = true;
      break;
    }
  }
  return found;
}

/** Splits `comments`, which follow something, into those on its line and the rest. */
function splitAtFirstOwnLine(comments: CommentList): [CommentList, CommentList] {
  const iterator = pinned(comments.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasNewlineBefore()) break;
    count++;
  }
  return comments.splitAt(count);
}

/** Prints an empty line if there's one before `comment`, which starts its line. Otherwise a line break. */
function writeLineBreakBefore(comment: CommentsComment, f: Pinned<IrFormatterFormatter>): void {
  const start = comment.span().start;
  if (isPreviousLineEmpty(f.sourceText(), start)) {
    emptyLine().fmt(f);
    return;
  }
  hardLineBreak().fmt(f);
}

/**
 * See `commentsStayBetweenHeadAndBody`. Prints the separator between a head and `body`: a line break if the
 * body's first leading comment starts its line, otherwise a space.
 *
 * ```js
 * while (a)
 * // comment
 * {}
 * ```
 */
export function writeSpaceBeforeBody(body: AstNodes, f: Pinned<IrFormatterFormatter>): void {
  const startsOnNewLine =
    !f.isQuiet() &&
    commentsStayBetweenHeadAndBody(f) &&
    isSomeAnd(f.comments().ofNode(body).leading.first(), ofNode => ofNode.hasNewlineBefore());
  if (startsOnNewLine) {
    hardLineBreak().fmt(f);
    return;
  }
  space().fmt(f);
}

/**
 * See `commentsStayBetweenHeadAndBody`. Prints the comments between the end of a block or statement and the
 * keyword that continues it (`else`, `catch`, `finally`, `while`). The ones on the block's line trail it, and the
 * others keep their lines. Returns true if the caller still has to separate the keyword from what's before it.
 *
 * `trailing` is the block's trailing comments. `others` is the comments after them, which another node owns.
 *
 * ```js
 * if (a) {
 * } // comment
 * // comment
 * else {
 * }
 * ```
 */
export function writeCommentsBeforeKeyword(trailing: CommentList, others: CommentList, f: Pinned<IrFormatterFormatter>): boolean {
  const needsSeparator = writeRunOfCommentsBeforeKeyword(trailing, f);
  if (others.isEmpty()) return needsSeparator;
  return writeRunOfCommentsBeforeKeyword(others, f);
}

function writeRunOfCommentsBeforeKeyword(comments: CommentList, f: Pinned<IrFormatterFormatter>): boolean {
  const [sameLine, ownLine]: [CommentList, CommentList] = splitAtFirstOwnLine(comments);
  formatTrailingCommentsFmt(asTrailingComments(sameLine), f);
  const first = ownLine.first();
  if (first !== null) {
    writeLineBreakBefore(first, f);
    formatLeadingCommentsFmt(asLeadingComments(ownLine), f);
    return false;
  }
  if (sameLine.last()?.isLine() === true) {
    hardLineBreak().fmt(f);
    return false;
  }
  return true;
}

/**
 * See `commentsStayBetweenHeadAndBody`. Prints `comments`, which come before a `;` or `:` that the caller
 * prints next. The ones on the line of the preceding code trail it, and the others keep their lines. Returns true if a
 * line break has to follow the token because a line comment is waiting for the end of the line.
 *
 * ```js
 * case a
 * // comment
 * : {
 * }
 * ```
 */
export function writeCommentsBeforeToken(comments: CommentList, f: Pinned<IrFormatterFormatter>): boolean {
  const [sameLine, ownLine]: [CommentList, CommentList] = splitAtFirstOwnLine(comments);
  formatTrailingCommentsFmt(asTrailingComments(sameLine), f);
  const iterator = pinned(ownLine.intoIter());
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (f.commentsMut().markPrinted(comment)) {
      writeLineBreakBefore(comment, f);
      write(f, comment, comment.isLine() ? hardLineBreak() : null);
    }
  }
  return ownLine.isEmpty() && sameLine.last()?.isLine() === true;
}
