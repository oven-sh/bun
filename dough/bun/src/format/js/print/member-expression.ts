"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type LineSuffixBoundary, inGroup, inIndent, lineSuffixBoundary, softLineBreak, sourceText } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAsChainElement } from "../ast-nodes.ts";
import { CommentList } from "../comments.ts";
import { identifier, nameWithoutComments } from "../format.ts";
import { sourceTextByteAt } from "../source-text.ts";
import { type FormatTrailingComments, asLeadingComments, asTrailingComments } from "../trivia.ts";
import { stripChainElementWrappers } from "../utils/call-expression.ts";
import { FormatComputedMemberExpressionWithoutObject } from "../utils/member-chain/chain-member.ts";
import { isCastTarget, isCastTargetThatHidesItsKind } from "../utils/typecast.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { nodeParent } from "../../../lint/ast/node.ts";
import { type Node, NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { ExprTag } from "../../../sema/hir.ts";

/** `a.b`, `a?.b`, `a.#b`, `a[b]`, `a?.[b]`. Prettier's `printMemberExpression`. */
export function writeMemberExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  const object = e.object();
  if (object === null) return;
  if (e.tag() === ExprTag.Index) {
    write(f, object, boundaryAfterObject(f), new FormatComputedMemberExpressionWithoutObject(e));
    return;
  }
  writeStaticMemberExpression(e, object, f);
}

/**
 * Prettier keeps a comment at the end of the object's line there. oxfmt, like Prettier 3.8, moves it after the member:
 * `a // comment` with `.b` on the next line becomes `a.b // comment`.
 */
function boundaryAfterObject(f: Pinned<IrFormatterFormatter>): LineSuffixBoundary | null {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor) ? lineSuffixBoundary() : null;
}

function writeStaticMemberExpression(e: Expr, object: Expr, f: Pinned<IrFormatterFormatter>): void {
  const start = f.elements().length;
  write(f, object, boundaryAfterObject(f));
  writePropertyAfterObject(e, object, start, f);
}

/** Not inlined: `a.b.c.d` nests as deep as it is long, and inlining would add this function's stack use to every level. */
function writePropertyAfterObject(e: Expr, object: Expr, start: usize, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const comments = commentsOnLinesBeforeProperty(e, f);
  const lookup = (f2: Pinned<IrFormatterFormatter>): void => {
    if (comments.isEmpty()) {
      writeLookup(e, f2);
      return;
    }
    writeLookupAfterItsComments(e, f2);
  };
  if (comments.isEmpty() && shouldInline(e, object, start, f)) {
    lookup(f);
    return;
  }
  inGroup(f, () => {
    inIndent(f, () => {
      write(f, softLineBreak(), asLeadingComments(comments), !comments.isEmpty() ? softLineBreak() : null);
      lookup(f);
    });
  });
}

/**
 * Prettier attaches an own-line comment in `a.b` or `a[b]` to the member access, so it's printed before `a`. oxfmt
 * leaves it in place.
 *
 * ```js
 * a                // comment
 *   // comment     a.b;
 *   .b;
 * ```
 */
export function commentsInMemberAccessStay(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * See `commentsInMemberAccessStay`. Returns the comments on `member`'s property if one of them ends its line.
 * They're printed before the `.`. Skips `a.#b`, which oxfmt never breaks.
 */
function commentsOnLinesBeforeProperty(member: Expr, f: Pinned<IrFormatterFormatter>): CommentList {
  if (f.isQuiet() || !commentsInMemberAccessStay(f) || member.isPrivateMember()) return CommentList.empty();
  const memberNameStart = member.memberNameStart();
  const comments = memberNameStart !== null ? f.comments().ofName(memberNameStart).leading : null;
  let commentList: CommentList | null;
  if (comments !== null) {
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.hasNewlineAfter()) {
        found = true;
        break;
      }
    }
    commentList = found ? comments : null;
  } else {
    commentList = null;
  }
  return commentList ?? CommentList.default();
}

/** `member`'s `.b` or `?.b`. Prettier's `printMemberLookup`. */
export function writeLookup(member: Expr, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) {
    writeLookupWithoutComments(member, f);
    return;
  }
  const property = member.memberName();
  if (property === null) return;
  const operator = member.isOptional() ? "?." : ".";
  write(f, operator, identifier(property));
}

/**
 * `writeLookup` for when the name's leading comments were already printed before the `.`, as oxfmt does. A
 * `prettier-ignore` comment among them then no longer applies to the name.
 */
export function writeLookupAfterItsComments(member: Expr, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) {
    writeLookupWithoutComments(member, f);
    return;
  }
  const start = member.memberNameStart();
  if (start === null) return;
  const operator = member.isOptional() ? "?." : ".";
  // The member access ends with the name.
  const name = nameWithoutComments(Span.new(start, member.span().end));
  const trailingComments: FormatTrailingComments = asTrailingComments(f.comments().ofName(start).trailing);
  write(f, operator, name, trailingComments);
}

/** `member`'s `.b` or `?.b` when there are no comments. */
function writeLookupWithoutComments(member: Expr, f: Pinned<IrFormatterFormatter>): void {
  const start = member.memberNameStart();
  if (start === null) return;
  // The member access ends with the name.
  const name = Span.new(start, member.span().end);
  // Usually nothing is between the operator and the name, so both are one slice of the source text.
  let operator: string;
  let isBeforeName: boolean;
  if (member.isOptional()) {
    const count = 1 as u32;
    const holds =
      (name.start >= count ? sourceTextByteAt(f.sourceText(), name.start - count) : null) === ch(".") &&
      holdsFor(2, count => (name.start >= count ? sourceTextByteAt(f.sourceText(), name.start - count) : null) === ch("?"));
    operator = "?.";
    isBeforeName = holds;
  } else {
    const count = 1 as u32;
    operator = ".";
    isBeforeName = (name.start >= count ? sourceTextByteAt(f.sourceText(), name.start - count) : null) === ch(".");
  }
  if (isBeforeName) {
    sourceText(Span.new((name.start - (operator.length >>> 0)) >>> 0, name.end)).fmt(f);
    return;
  }
  write(f, operator, sourceText(name));
}

function isMember(node: AstNodes): boolean {
  "use inline";
  if (
    node.kind === AstNodesKind.StaticMemberExpression ||
    node.kind === AstNodesKind.ComputedMemberExpression ||
    node.kind === AstNodesKind.PrivateFieldExpression
  )
    return true;
  return false;
}

/**
 * True if there's never a line break between the object and the `.`, however long the line is.
 *
 * `objectStart` is where the object's elements start in the formatter's buffer.
 */
function shouldInline(e: Expr, object: Expr, objectStart: usize, f: Pinned<IrFormatterFormatter>): boolean {
  const isPrivate = e.isPrivateMember();
  if (isPrivate && neverBreaksBeforePrivateName(f)) return true;
  // Fast path: the rest boils down to this check unless the member accesses and `!`s around `e` are inside one of a
  // few node kinds.
  let outer = e.parent();
  for (;;) {
    const node = outer;
    if (!(node.kind === NodeKind.Expr && node.value.tag() === ExprTag.NonNull)) break;
    outer = nodeParent(outer);
  }
  // In that case Prettier sees `e` inside a type cast's parentheses.
  const node = outer;
  const node2 = node;
  let holds: boolean = false;
  if (node2.kind === NodeKind.Expr) {
    const tag = node2.value.tag();
    if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.NonNull) holds = true;
  }
  const isInMember = holds && !isCastTargetThatHidesItsKind(e, f);
  if (!isInMember && !isPrivate && object.tag() === ExprTag.Ident && !isCastTarget(object, f)) return true;
  let steps: u32 = 0;
  for (;;) {
    const node = outer;
    done2: {
      if (node.kind === NodeKind.Expr) {
        const tag = node.value.tag();
        if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.NonNull) break done2;
      }
      break;
    }
    outer = nodeParent(outer);
    steps = (steps + 1) >>> 0;
    if (steps === LONG_CHAIN) {
      const answer = cachedAnswerForObject(object, f);
      if (answer !== null) {
        f.context.longMemberChain = [e, answer];
        return answer;
      }
    }
  }
  const answer = shouldInlineIn(e, object, objectStart, outer, isInMember, f);
  if (steps >= LONG_CHAIN) f.context.longMemberChain = [e, answer];
  return answer;
}

/**
 * With this many member accesses and `!`s around an expression, the walk up the chain is cached instead of repeated
 * for each one.
 */
const LONG_CHAIN: u32 = 16;

/**
 * Returns the answer `shouldInline` cached for the last member access of a long chain, if `object` is that access
 * or an `[..]` or `!` applied to it. The walk up from there passes through `object`'s parent, so it ends at the same
 * node, unless a `ChainExpression` is in between.
 */
function cachedAnswerForObject(object: Expr, f: Pinned<IrFormatterFormatter>): boolean | null {
  const longMemberChain = f.context.longMemberChain;
  if (longMemberChain === null) return null;
  const [last, answer] = longMemberChain;
  let at = object;
  for (;;) {
    if (at.isChainRoot()) return null;
    if (at.eq2(last)) return answer;
    const tag = at.tag();
    let expr: Expr;
    switch (tag) {
      case ExprTag.Index: {
        const atObject = at.object();
        if (atObject === null) return null;
        expr = atObject;
        break;
      }
      case ExprTag.Dot:
        if (at.isPrivateMember()) {
          const atObject = at.object();
          if (atObject === null) return null;
          expr = atObject;
          break;
        }
        return null;
      case ExprTag.NonNull: {
        const operand = at.operand();
        if (operand === null) return null;
        expr = operand;
        break;
      }
      default:
        return null;
    }
    at = expr;
  }
}

/**
 * `outer` is the first ancestor of `e` that's neither a member access nor a `!`. `isInMember` means `e`, with the
 * `!`s after it, is inside a member access.
 */
function shouldInlineIn(
  e: Expr,
  object: Expr,
  objectStart: usize,
  outer: Node,
  isInMember: boolean,
  f: Pinned<IrFormatterFormatter>,
): boolean {
  // In Prettier a type cast's parentheses are a node, and not one of the kinds that matter here.
  if (f.comments().hasTypeCastComments()) {
    let inner = e;
    for (;;) {
      if (isCastTargetThatHidesItsKind(inner, f)) return false;
      const innerParent = inner.parent();
      if (innerParent.kind === NodeKind.Expr) {
        const it = innerParent.value;
        const tag = it.tag();
        if (tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.NonNull) {
          inner = it;
          continue;
        }
      }
      break;
    }
  }
  switch (outer.kind) {
    case NodeKind.Expr: {
      const tag = outer.value.tag();
      if (!(tag === ExprTag.Assign || tag === ExprTag.New)) return false;
      break;
    }
    case NodeKind.VarDecl:
      if (isInMember) return false;
      break;
    case NodeKind.Stmt:
    case NodeKind.Prop:
    case NodeKind.Func:
      return false;
  }
  const parent = astNodesParent(exprAsChainElement(e));
  let firstNonWrapperParent = parent;
  while (firstNonWrapperParent.kind === AstNodesKind.TSNonNullExpression || firstNonWrapperParent.kind === AstNodesKind.ChainExpression) {
    firstNonWrapperParent = astNodesParent(firstNonWrapperParent);
  }
  if (!isMember(firstNonWrapperParent)) {
    const astNodes = firstNonWrapperParent as AstNodes;
    if (
      (astNodes.kind === AstNodesKind.AssignmentExpression || astNodes.kind === AstNodesKind.VariableDeclarator) &&
      !isCastTarget(object, f)
    ) {
      const kind = stripChainElementWrappers(object).kind();
      if (
        (kind.kind === ExprKindTag.Call && !kind.value.args().isEmpty(Expr)) ||
        (isMemberChainOrMemberOfOne(object, f) && f.elementsFrom(objectStart).hasLabel())
      )
        return true;
    }
  }
  // Babel, which Prettier uses to parse JavaScript, has no `ChainExpression`.
  const isJavascript = f.context.hasBabelTree || looksThroughChainExpression(f);
  let firstNonMemberParent = parent;
  for (;;) {
    if (!(isMember(firstNonMemberParent) || firstNonMemberParent.kind === AstNodesKind.TSNonNullExpression)) {
      const node = firstNonMemberParent as AstNodes;
      if (!(isJavascript && node.kind === AstNodesKind.ChainExpression)) break;
    }
    firstNonMemberParent = astNodesParent(firstNonMemberParent);
  }
  const astNodes = firstNonMemberParent as AstNodes;
  switch (astNodes.kind) {
    case AstNodesKind.AssignmentExpression: {
      const assignment = astNodes.value;
      const left = assignment.left();
      return !(left !== null && left.kind().kind === ExprKindTag.Ident);
    }
    case AstNodesKind.TSTypeQuery:
      // `a.b` of `a.b.c`
      // In Prettier a type cast's parentheses are a node, which is neither of those.
      // `typeof a.b.c` has a `TSQualifiedName`.
      return true;
    case AstNodesKind.NewExpression: {
      const new_ = astNodes.value;
      // Prettier's `shouldInlineNewExpressionCallee`: `e` is on the callee's left edge.
      let child = e;
      let ancestor = parent;
      for (;;) {
        const astNodes = ancestor;
        switch (astNodes.kind) {
          case AstNodesKind.NewExpression:
            return new_.callee()?.eq2(child) === true;
          case AstNodesKind.ChainExpression:
            break;
          case AstNodesKind.TSNonNullExpression:
            child = astNodes.value;
            break;
          case AstNodesKind.StaticMemberExpression: {
            const it = astNodes.value;
            if (it.object()?.eq2(child) === true) {
              child = it;
              break;
            }
            return false;
          }
          case AstNodesKind.ComputedMemberExpression: {
            const it = astNodes.value;
            if (it.object()?.eq2(child) === true) {
              child = it;
              break;
            }
            return false;
          }
          case AstNodesKind.PrivateFieldExpression: {
            const it = astNodes.value;
            if (it.object()?.eq2(child) === true) {
              child = it;
              break;
            }
            return false;
          }
          default:
            return false;
        }
        ancestor = astNodesParent(ancestor);
      }
      break;
    }
    default:
      return false;
  }
}

/** oxfmt looks through a `ChainExpression` to find a member expression's parent, in TypeScript too. */
function looksThroughChainExpression(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** oxfmt never lets `a.#b` break. Prettier treats it like any other member expression. */
function neverBreaksBeforePrivateName(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `a.b().c!.d`: in Prettier the doc for `a.b().c!` has no label. oxfmt looks at how it starts. */
function nonNullMarkKeepsLabel(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * True if `object`'s output carries the label of its left edge: it's a call of a member, which may be printed as a
 * member chain, or a member of such a call.
 */
function isMemberChainOrMemberOfOne(object: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  for (;;) {
    const kind = object.kind();
    switch (kind.kind) {
      case ExprKindTag.Dot:
        object = kind.obj;
        continue;
      case ExprKindTag.Index:
        object = kind.obj;
        continue;
      case ExprKindTag.NonNull: {
        const operand = kind.value;
        if (nonNullMarkKeepsLabel(f)) {
          object = operand;
          continue;
        }
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        const callKind = call.callee().kind();
        if (callKind.kind === ExprKindTag.Dot || callKind.kind === ExprKindTag.Index) return true;
        return false;
      }
    }
    return false;
  }
}
