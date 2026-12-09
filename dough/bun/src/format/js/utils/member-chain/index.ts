"use on demand";
"use among threads";
import { type Bytes, cut, isAsciiUpper, startsWithText } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned, reversePart } from "../../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfAny } from "../../../../bun-core/string/immutable.ts";
import {
  captureVariant,
  emptyLine,
  expandParent,
  hardLineBreak,
  inGroup,
  inIndent,
  inLabelled,
  writeBestFitting,
} from "../../../ir/builders.ts";
import { type FormatElement, type IrFormatterFormatter, formatElementWillBreak, formatterFmt_AstStmtStmt } from "../../../ir/formatter.ts";
import { expressionNeedsParentheses } from "../../parentheses/expression.ts";
import { sourceTextLinesAfter, sourceTextTextFor } from "../../source-text.ts";
import { isCallExpression, isMemberExpression } from "../call-expression.ts";
import { isLongCurriedCall } from "../index.ts";
import {
  CallExpressionPosition,
  type ChainMember,
  ChainMemberKind,
  chainMemberComments,
  chainMemberExpr,
  chainMemberIsComputedExpression,
  chainMemberLeadingComments,
} from "./chain-member.ts";
import { FormatMemberChainGroup, shouldInsertEmptyLineAfter } from "./groups.ts";
import { SimpleArgument } from "./simple-argument.ts";
import { isCastTarget } from "../typecast.ts";
import { HtmlRoot, flavorIsOxfmt } from "../../../options.ts";
import type { CommentsComment } from "../../../../lint/ast/comments.ts";
import { type Call, Expr, type ExprKind, ExprKindTag, getIndexOfExprKind, getNameOfExprKind } from "../../../../lint/ast/expr.ts";
import { StmtTag } from "../../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../../lint/ast/walk.ts";
import { Span } from "../../../../lint/span.ts";
import { Chain, ExprTag } from "../../../../sema/hir.ts";

class MemberChain implements Value {
  constructor(
    /** The links, first to last. */
    readonly members: Lasting<ChainMember[]>,
    /** Where each group ends in `members`. The first group is the head, the others are the tail. */
    readonly groupEnds: Lasting<u32[]>,
  ) {}

  /** `members` are the links of the chain that ends with the call `root`, first to last. */
  static new(root: Expr, members: Lasting<ChainMember[]>, f: Pinned<IrFormatterFormatter>): MemberChain {
    const headEnd = getSplitIndexOfHeadAndTailGroups(members, f);
    const groupEnds = pinned(new Vec<u32>(64));
    groupEnds.push(headEnd >>> 0);
    pushEndsOfRemainingGroups(members, headEnd, groupEnds, f);
    const memberChain = new MemberChain(members, groupEnds.all());
    // The first group of the tail may belong to the head.
    if (memberChain.tailLen() === 0 || !memberChain.shouldMergeTailWithHead(root, f)) return memberChain;
    return new MemberChain(members, subarray(memberChain.groupEnds, 1));
  }

  group(index: usize): Lasting<ChainMember[]> {
    let x: u32 | null;
    if (index >= 1) {
      const at = index - 1;
      x = at < this.groupEnds.length ? this.groupEnds[at] : null;
    } else {
      x = null;
    }
    const start = x ?? 0;
    const end = index < this.groupEnds.length ? this.groupEnds[index] : start;
    return start <= end && end <= this.members.length ? subarray(this.members, start, end) : [];
  }

  head(): Lasting<ChainMember[]> {
    return this.group(0);
  }

  tailLen(): usize {
    return Math.max(this.groupEnds.length - 1, 0);
  }

  shouldMergeTailWithHead(root: Expr, f: Pinned<IrFormatterFormatter>): boolean {
    const all = this.group(1);
    if (all.length === 0) return false;
    const firstMember = all[0];
    if (
      laysOutByCommentPosition(f)
        ? !f.isQuiet() && hasCommentInMemberForOxfmt(firstMember, f)
        : hasLeadingComment(firstMember, f) || hasTrailingComment(firstMember, f)
    )
      return false;
    const hasComputedProperty = chainMemberIsComputedExpression(firstMember);
    const head = this.head();
    const item = head.length === 1 ? head[0] : null;
    if (head.length === 1 && item !== null && item.kind === ChainMemberKind.Node) {
      const node = item.value;
      const tag = node.tag();
      if (tag === ExprTag.Ident) {
        const name = node.text();
        // A name that's shorter than the indentation: the `.` wouldn't even be to the right of it.
        if (hasComputedProperty || isFactory(name)) return true;
        let options = name.length <= f.options().indentWidth;
        if (options) {
          const parent = root.parent();
          options = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr;
        }
        return options && !isWholeExpressionInHtml(f);
      }
      if (tag === ExprTag.This) return true;
      return false;
    }
    // Prettier also looks at the name in `[]`.
    const head2 = this.head();
    let chainMember: [ChainMember, ExprKind] | null;
    if (head2.length > 0) {
      const member = head2[head2.length - 1];
      chainMember = [member, chainMemberExpr(member).kind()];
    } else {
      chainMember = null;
    }
    let name: Bytes;
    done: {
      if (chainMember !== null && chainMember[0].kind === ChainMemberKind.StaticMember && chainMember[1].kind === ExprKindTag.Dot) {
        const name2 = getNameOfExprKind(chainMember[1]);
        if (!startsWithText(name2.bytes(), "#")) {
          name = name2.bytes();
          break done;
        }
      }
      if (chainMember === null || chainMember[0].kind !== ChainMemberKind.ComputedMember || chainMember[1].kind !== ExprKindTag.Index)
        return false;
      const index = getIndexOfExprKind(chainMember[1]);
      if (index.kind().kind !== ExprKindTag.Ident || !nameInBracketsCanBeFactory(f)) return false;
      name = index.text();
    }
    return hasComputedProperty || isFactory(name);
  }

  /**
   * Returns which groups of the tail keep an empty line before them, and true if one of those lines is after a call,
   * which forces the chain to break. An empty line after the head, if the head doesn't end with a call, is only kept
   * if the chain breaks.
   */
  findEmptyLines(f: Pinned<IrFormatterFormatter>): [Pinned<Vec<boolean>>, boolean] {
    if (laysOutByCommentPosition(f)) {
      const end = this.groupEnds.length;
      const needsEmptyLine = pinned(new Vec<boolean>(64));
      let count = 0;
      for (let i = 0; i < end; i++) {
        const group = this.group(i);
        if (!(count++ >= 1)) continue;
        needsEmptyLine.push(needsEmptyLineBeforeForOxfmt(group, f));
      }
      const breaksChain = needsEmptyLine.all().some(other => other === true);
      return [needsEmptyLine, breaksChain];
    }
    let hasEmptyLineAfterCall: boolean = false;
    const all = this.head();
    let previous: ChainMember | null = all.length > 0 ? all[all.length - 1] : null;
    const end = this.groupEnds.length;
    const needsEmptyLine = pinned(new Vec<boolean>(64));
    let count = 0;
    let count2 = 0;
    for (let i = 0; i < end; i++) {
      const group = this.group(i);
      if (!(count2++ >= 1)) continue;
      const i2 = count++;
      let needsEmptyLine2: boolean;
      if (previous !== null && previous.kind === ChainMemberKind.CallExpression) {
        const isFollowedByEmptyLine = shouldInsertEmptyLineAfter(previous.expression, f);
        hasEmptyLineAfterCall ||= isFollowedByEmptyLine;
        needsEmptyLine2 = isFollowedByEmptyLine;
      } else {
        if (previous !== null && previous.kind === ChainMemberKind.Node && isCallExpression(previous.value, f)) {
          // Not after a call at the head of the chain: `fn()\n\n.bar()` prints as `fn().bar()`.
          needsEmptyLine2 = false;
        } else if (previous !== null) {
          needsEmptyLine2 = i2 === 0 && shouldInsertEmptyLineAfter(chainMemberExpr(previous), f);
        } else {
          needsEmptyLine2 = false;
        }
      }
      previous = group.length > 0 ? group[group.length - 1] : null;
      needsEmptyLine.push(needsEmptyLine2);
    }
    return [needsEmptyLine, hasEmptyLineAfterCall];
  }

  /**
   * Prettier's `shouldMerge`'s counterpart `shouldNotWrap`, and the complexity checks.
   *
   * `formatted` is each group's output.
   */
  groupsShouldBreak(formatted: Lasting<(FormatElement | null)[]>, f: Pinned<IrFormatterFormatter>): boolean {
    const all = this.members;
    const vec = pinned(new Vec<Call>());
    for (const item of all) {
      let call: Call | null;
      if (item.kind === ChainMemberKind.CallExpression) {
        call = item.expression.asCallLike();
      } else {
        if (item.kind === ChainMemberKind.Node && isCallExpression(item.value, f)) call = item.value.asCallLike();
        else call = null;
      }
      if (call === null) continue;
      vec.push(call);
    }
    let callExpressions = vec.all();
    let callsCount: i32 = 0;
    let hasFunctionLikeArgument: boolean = false;
    let hasComplexArgs: boolean = false;
    for (;;) {
      const left = callExpressions;
      if (left.length > 0) callExpressions = subarray(left, 1);
      if (left.length === 0) break;
      const call = left[0];
      callsCount = (callsCount + 1) | 0;
      if (callExpressions.length > 0) {
        hasFunctionLikeArgument = hasFunctionLikeArgument || call.args().some(Expr, arg => arg.asFn() !== null);
      }
      hasComplexArgs = hasComplexArgs || !call.args().every(Expr, arg => SimpleArgument.new(arg, f).isSimple());
      if (callsCount > 2 && hasComplexArgs) return true;
    }
    if (!(formatted.length >= 1 && formatted.length > 0)) return false;
    const head = formatted[0];
    const tail = subarray(formatted, 1);
    const last = formatted[formatted.length - 1];
    const chainMember = this.members.length > 0 ? this.members[this.members.length - 1] : null;
    const endsWithCall = chainMember !== null && chainMember.kind === ChainMemberKind.CallExpression;
    if (
      (tail.length !== 0 && head !== null && formatElementWillBreak(head, f)) ||
      (hasFunctionLikeArgument && endsWithCall && last !== null && formatElementWillBreak(last, f))
    )
      return true;
    let found: boolean = false;
    let count = 0;
    for (let i = tail.length - 1; i >= 0; i--) {
      if (!(count++ >= 1)) continue;
      const group = tail[i];
      if (group !== null && formatElementWillBreak(group, f)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Prettier's `nodeHasComment`. */
  hasComment(f: Pinned<IrFormatterFormatter>): boolean {
    if (f.isQuiet()) return false;
    if (laysOutByCommentPosition(f)) return this.members.some(x => hasCommentInMemberForOxfmt(x, f));
    if (this.members.length === 0) return false;
    const allButLast = subarray(this.members, 0, this.members.length - 1);
    if (anyFrom(1, allButLast.length, i => hasLeadingComment(allButLast[i], f)) || allButLast.some(x => hasTrailingComment(x, f)))
      return true;
    const all = this.group(2);
    return all.length > 0 && hasLeadingComment(all[0], f);
  }

  write(root: Expr, f: Pinned<IrFormatterFormatter>): void {
    const hasComment = this.hasComment(f);
    const [needsEmptyLine, hasEmptyLineAfterCall]: [Pinned<Vec<boolean>>, boolean] = this.findEmptyLines(f);
    if (this.tailLen() <= 1 && !hasComment && !hasEmptyLineAfterCall) {
      const content = (f2: Pinned<IrFormatterFormatter>): void => {
        const end = this.groupEnds.length;
        for (let i = 0; i < end; i++) {
          const group = this.group(i);
          new FormatMemberChainGroup(group).fmt(f2);
        }
      };
      if (isLongCurriedCall(root, f)) {
        content(f);
        return;
      }
      inGroup(f, content);
      return;
    }
    // The groups are inspected and then printed in two layouts. They're formatted in order because of the comments.
    const end = this.groupEnds.length;
    const formatted = pinned(new Vec<FormatElement | null>(192));
    formatted.reserve(end);
    for (let i = 0; i < end; i++) {
      const group = this.group(i);
      formatted.push(f.intern(new FormatMemberChainGroup(group)));
    }
    const formatOneLine = (f2: Pinned<IrFormatterFormatter>): void => {
      for (const group of formatted.all()) if (group !== null) f2.writeElement(group);
    };
    const formatTail = (f2: Pinned<IrFormatterFormatter>): void => {
      const formatElements = formatted.all();
      const all = needsEmptyLine.all();
      const count = Math.min(formatElements.length - 1, all.length);
      for (let i = 0; i < count; i++) {
        const group = formatElements[1 + i];
        const needsEmptyLine = all[i];
        if (needsEmptyLine) emptyLine().fmt(f2);
        else hardLineBreak().fmt(f2);
        if (group !== null) f2.writeElement(group);
      }
    };
    const formatExpanded = (f2: Pinned<IrFormatterFormatter>): void => {
      if (formatted.length > 0) {
        const head = formatted.room[0];
        if (head !== null) f2.writeElement(head);
      }
      inIndent(f2, formatTail);
    };
    const formatContent = (f2: Pinned<IrFormatterFormatter>): void => {
      if (hasComment || hasEmptyLineAfterCall || this.groupsShouldBreak(formatted.all(), f2)) {
        inGroup(f2, formatExpanded);
        return;
      }
      const hasEmptyLineBeforeTail = needsEmptyLine.length > 0 && needsEmptyLine.room[0] === true;
      const lastGroupBreaks =
        formatted.length > 0 && holdsFor(formatted.room[formatted.length - 1], last => last !== null && formatElementWillBreak(last, f2));
      if (hasEmptyLineBeforeTail || lastGroupBreaks) expandParent().fmt(f2);
      writeBestFitting(f2, [captureVariant(f2, formatOneLine), captureVariant(f2, formatExpanded)]);
    };
    inLabelled(f, formatContent);
  }
}

/** Prints the call `callExpression`, whose callee is a member access. */
export function writeMemberChain(callExpression: Expr, f: Pinned<IrFormatterFormatter>): void {
  const members = pinned(new Vec<ChainMember>(160));
  const hasInnerCall = pushChainMembers(callExpression, members, f);
  if (
    !hasSingleGroupAfterHead(hasInnerCall, f) ||
    (laysOutByCommentPosition(f) && members.all().some(x => needsEmptyLineBeforeForOxfmt([x], f)))
  ) {
    reversePart(members.room, 0, members.length);
    MemberChain.new(callExpression, members.all(), f).write(callExpression, f);
    return;
  }
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    const all = members.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const member = all[i];
      formatterFmt_AstStmtStmt(member, f2);
    }
  };
  if (isLongCurriedCall(callExpression, f)) {
    content(f);
    return;
  }
  inGroup(f, content);
}

/**
 * Returns the head of the member chain that ends with the call `callExpression`. The head is printed first. Each link
 * after it is printed with its comments directly before it.
 */
export function headOfMemberChain(callExpression: Expr, f: Pinned<IrFormatterFormatter>): Expr | null {
  const members = pinned(new Vec<ChainMember>(160));
  pushChainMembers(callExpression, members, f);
  const chainMember = members.length > 0 ? members.room[members.length - 1] : null;
  if (chainMember !== null && chainMember.kind === ChainMemberKind.Node) return chainMember.value;
  return null;
}

/**
 * The code is parsed as a statement here, but Prettier has no such node: its root is a `JsExpressionRoot` or an
 * `NGRoot`.
 */
function isWholeExpressionInHtml(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  const root = f.options().inHtml.root;
  return !(root === HtmlRoot.None || root === HtmlRoot.Program || root === HtmlRoot.VueEventBinding);
}

/** `a[B].c().d()`: to Prettier `B` looks like a factory, so `.c()` stays on its line. oxfmt only looks at `a.B`. */
function nameInBracketsCanBeFactory(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * A group ends before a member access that follows a call, and after a comment. Without either, a
 * chain has at most one group after the head, and no call that an empty line could follow.
 */
function hasSingleGroupAfterHead(hasInnerCall: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  return !hasInnerCall && f.isQuiet();
}

function hasLeadingComment(member: ChainMember, f: Pinned<IrFormatterFormatter>): boolean {
  return !f.isQuiet() && !chainMemberComments(member, f).leading.isEmpty();
}

/** `a! /* comment * / !`: the comment dangles from `a!!`. In Prettier it trails the inner `a!`, which is also a link. */
function hasTrailingComment(member: ChainMember, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  const comments = chainMemberComments(member, f);
  return !comments.trailing.isEmpty() || (member.kind === ChainMemberKind.TSNonNullExpression && !comments.dangling.isEmpty());
}

/** oxfmt lays out a chain by where the comments are, not by which nodes own them. */
function laysOutByCommentPosition(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** True if only whitespace and comments are between `expression` and `comment`, which comes after it. */
function isDirectlyAfter(comment: CommentsComment, expression: Expr): boolean {
  "use inline";
  return comment.prevTokenEnd() === expression.span().end;
}

/**
 * oxfmt's `has_comment_in_member`: `member` is `.b` and has a comment between its object and its name, or a comment
 * after it that ends the line.
 */
function hasCommentInMemberForOxfmt(member: ChainMember, f: Pinned<IrFormatterFormatter>): boolean {
  if (member.kind !== ChainMemberKind.StaticMember) return false;
  const expression = member.value;
  const object = expression.object();
  const nameStart = expression.memberNameStart();
  if (!(object !== null && nameStart !== null)) return false;
  if (f.comments().hasCommentInSpan(Span.after(object.span(), nameStart))) return true;
  const iterator = pinned(chainMemberComments(member, f).trailing.iter());
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (!(!comment.hasNewlineBefore() && isDirectlyAfter(comment, expression))) break;
    if (comment.isLine() || comment.hasNewlineAfter()) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * oxfmt's `needs_empty_line_before`: `group` starts with `.b`, and there's an empty line between the object and the
 * `.`, or between the object and the first comment before the name.
 */
function needsEmptyLineBeforeForOxfmt(group: Lasting<ChainMember[]>, f: Pinned<IrFormatterFormatter>): boolean {
  const chainMember = group.length > 0 ? group[0] : null;
  if (!(chainMember !== null && chainMember.kind === ChainMemberKind.StaticMember)) return false;
  const expression = chainMember.value;
  const object = expression.object();
  const nameStart = expression.memberNameStart();
  if (!(object !== null && nameStart !== null)) return false;
  // Not after a call at the head of the chain: `fn()\n\n.bar()` prints as `fn().bar()`.
  const kind = object.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const tag = call.callee().tag();
    if (!(tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.Call)) return false;
  }
  const between = Span.after(object.span(), nameStart);
  const comment = f.isQuiet() ? null : f.comments().commentsInSpan(between).first();
  const end = comment !== null ? comment.span().start : nameStart;
  let start: u32 = between.start;
  for (;;) {
    const lineBreak = indexOfAny(sourceTextTextFor(f.sourceText(), Span.new(start, end)), letters("\r\n"));
    if (lineBreak === null) break;
    start = (start + (lineBreak >>> 0)) >>> 0;
    if (sourceTextLinesAfter(f.sourceText(), start) > 1) return true;
    start = (start + 1) >>> 0;
  }
  return false;
}

/**
 * True if a group of the chain ends after `member`, which `next` follows, so that a comment stays after the link it
 * follows in the source. In oxfmt that's any comment directly after `member`, even one that starts a line.
 */
function isFollowedByComment(member: ChainMember, next: ChainMember | null, f: Pinned<IrFormatterFormatter>): boolean {
  if (!laysOutByCommentPosition(f)) return hasTrailingComment(member, f);
  const firstBeforeNext =
    next !== null
      ? next.kind === ChainMemberKind.StaticMember
        ? chainMemberLeadingComments(next, f).first()
        : next.kind === ChainMemberKind.ComputedMember
          ? chainMemberComments(next, f).dangling.first()
          : null
      : null;
  const comment = chainMemberComments(member, f).trailing.first();
  const all: Lasting<CommentsComment[]> = comment !== null ? [comment] : [];
  const comments2: Lasting<CommentsComment[]> = firstBeforeNext !== null ? [firstBeforeNext] : [];
  let found: boolean = false;
  outer: {
    for (const item of all) {
      if (isDirectlyAfter(item, chainMemberExpr(member))) {
        found = true;
        break outer;
      }
    }
    for (const item of comments2) {
      if (isDirectlyAfter(item, chainMemberExpr(member))) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

function isComputedArrayMemberAccess(member: ChainMember): boolean {
  if (member.kind === ChainMemberKind.ComputedMember) {
    const expression = member.value;
    const kind = expression.kind();
    if (kind.kind === ExprKindTag.Index && kind.index.kind().kind === ExprKindTag.Number) return true;
  }
  return false;
}

/**
 * The index where the head ends. The head is the first member, the calls and `[0]`s right after it, and, unless it
 * starts with a call, the member accesses up to the last one before a call: `a()()`, `a[0][1]`, the `this.a.b` in
 * `this.a.b.c()`.
 */
function getSplitIndexOfHeadAndTailGroups(members: Lasting<ChainMember[]>, f: Pinned<IrFormatterFormatter>): usize {
  const x = positionFrom(1, members.length, i => {
    const member = members[i];
    return (
      !(member.kind === ChainMemberKind.CallExpression || member.kind === ChainMemberKind.TSNonNullExpression) &&
      (member.kind === ChainMemberKind.ComputedMember ? !isComputedArrayMemberAccess(member) : true)
    );
  });
  const nonCallOrArrayMemberAccessStart = x !== null ? x + 1 : members.length;
  if (members.length > 0) {
    const chainMember = members[0];
    const holds =
      chainMember.kind === ChainMemberKind.CallExpression
        ? true
        : chainMember.kind === ChainMemberKind.Node
          ? isCallExpression(chainMember.value, f)
          : false;
    if (holds) return nonCallOrArrayMemberAccessStart;
  }
  const rest: Lasting<ChainMember[]> =
    nonCallOrArrayMemberAccessStart <= members.length ? subarray(members, nonCallOrArrayMemberAccessStart) : [];
  const x2 = positionFrom(0, rest.length, i => {
    const member = rest[i];
    return !(member.kind === ChainMemberKind.StaticMember || member.kind === ChainMemberKind.ComputedMember);
  });
  const memberEnd = x2 !== null ? Math.max(x2 - 1, 0) : rest.length;
  return nonCallOrArrayMemberAccessStart + memberEnd;
}

/**
 * Pushes the end of each group after the head. Each group is some member accesses and the calls after them.
 *
 * `start` is where the head ends in `members`.
 */
function pushEndsOfRemainingGroups(
  members: Lasting<ChainMember[]>,
  start: usize,
  groupEnds: Pinned<Vec<u32>>,
  f: Pinned<IrFormatterFormatter>,
): void {
  let hasSeenCallExpression: boolean = false;
  let groupStart: usize = start;
  for (let i = start; i < members.length; i++) {
    const member = members[i];
    matched: {
      switch (member.kind) {
        case ChainMemberKind.ComputedMember:
          if (isComputedArrayMemberAccess(member)) break matched;
          if (hasSeenCallExpression) break;
          break matched;
        case ChainMemberKind.StaticMember:
          if (hasSeenCallExpression) break;
          break matched;
        case ChainMemberKind.CallExpression:
          hasSeenCallExpression = true;
          break matched;
        default:
          break matched;
      }
      // `[0]` belongs with what's before it.
      groupEnds.push(i >>> 0);
      groupStart = i;
      hasSeenCallExpression = false;
    }
    // So that the comment stays after the link it follows in the source.
    if (!f.isQuiet()) {
      const at = i + 1;
      if (isFollowedByComment(member, at < members.length ? members[at] : null, f)) {
        groupEnds.push(((i >>> 0) + 1) >>> 0);
        groupStart = i + 1;
        hasSeenCallExpression = false;
      }
    }
  }
  if (groupStart < members.length) groupEnds.push(members.length);
}

/**
 * A name that starts with a capital letter, or consists of `_` and `$`, is likely a factory or a namespace:
 * `Object.keys(a)`, `_.map(a)`, `$.ajax()`.
 */
function isFactory(name: Bytes): boolean {
  if (name.length > 0 && (name[0] === ch("_") || name[0] === ch("$"))) {
    const rest = cut(name, 1);
    return rest.every(x => x === 95 || x === 36);
  }
  if (name.length > 0) {
    const first = name[0];
    return isAsciiUpper(first);
  }
  return false;
}

/**
 * True if the call `expression` is printed as a member chain that can break before each group: it has more than one
 * group after the head, or a comment between its links.
 */
export function isMemberCallChain(expression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const members = pinned(new Vec<ChainMember>(160));
  if (hasSingleGroupAfterHead(pushChainMembers(expression, members, f), f)) return false;
  reversePart(members.room, 0, members.length);
  const chain = MemberChain.new(expression, members.all(), f);
  return chain.tailLen() > 1 || chain.hasComment(f);
}

/** `a.#b().c()`: in oxfmt `a.#b` isn't a link of the chain. It, or the call of it, is the head of the chain. */
function startsChain(member: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return member.isPrivateMember() && flavorIsOxfmt(f.options().flavor);
}

/**
 * Appends the links of the chain that ends with the call `root`, last to first. Returns true if there's another call
 * among them. The chain starts where something needs parentheses.
 */
function pushChainMembers(root: Expr, members: Pinned<Vec<ChainMember>>, f: Pinned<IrFormatterFormatter>): boolean {
  members.push({ isChainMember: true, kind: ChainMemberKind.CallExpression, expression: root, position: CallExpressionPosition.End });
  const hasTypeCasts = f.comments().hasTypeCastComments();
  let hasInnerCall: boolean = false;
  let next = root.callee();
  for (;;) {
    const expression = next;
    next = null;
    if (expression === null) break;
    const tag = expression.tag();
    const isLink = tag === ExprTag.Call || tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.NonNull;
    // A link's parent is another link, where it never needs parentheses unless an optional chain ends with it.
    if (
      (hasTypeCasts && isCastTarget(expression, f)) ||
      ((!isLink || (((tag as ExprTag) === ExprTag.NonNull || expression.chain() !== Chain.No) && expression.isChainRoot())) &&
        expressionNeedsParentheses(expression, f))
    ) {
      members.push({ isChainMember: true, kind: ChainMemberKind.Node, value: expression });
      break;
    }
    let chainMember: ChainMember;
    matched: {
      switch (tag) {
        case ExprTag.Call: {
          const callee = expression.callee();
          if (callee !== null && ((isMemberExpression(callee, f) && !startsChain(callee, f)) || isCallExpression(callee, f))) {
            next = expression.callee();
            hasInnerCall = true;
            chainMember = {
              isChainMember: true,
              kind: ChainMemberKind.CallExpression,
              expression,
              position: CallExpressionPosition.Middle,
            };
            break matched;
          }
          break;
        }
        case ExprTag.Dot:
          if (!startsChain(expression, f)) {
            next = expression.object();
            chainMember = { isChainMember: true, kind: ChainMemberKind.StaticMember, value: expression };
            break matched;
          }
          break;
        case ExprTag.Index:
          next = expression.object();
          chainMember = { isChainMember: true, kind: ChainMemberKind.ComputedMember, value: expression };
          break matched;
        case ExprTag.NonNull:
          next = expression.operand();
          chainMember = { isChainMember: true, kind: ChainMemberKind.TSNonNullExpression, value: expression };
          break matched;
      }
      chainMember = { isChainMember: true, kind: ChainMemberKind.Node, value: expression };
    }
    members.push(chainMember);
  }
  return hasInnerCall;
}
