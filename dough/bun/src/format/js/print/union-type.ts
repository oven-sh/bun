"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import {
  type Group,
  type IfGroupBreaks,
  type Indent,
  type Line,
  align,
  group,
  hardLineBreak,
  ifGroupBreaks,
  inGroup,
  inIfGroupBreaks,
  inIndent,
  indent,
  softEmptyLine,
  softLineBreak,
  softLineBreakOrSpace,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, formatFmt, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, typeNodeAsAstNodes, typeNodeAstParent } from "../ast-nodes.ts";
import { CommentList, commentIsIndentableBlock } from "../comments.ts";
import { effectiveParent, needsParentheses as parenthesesTsTypeNeedsParentheses } from "../parentheses/ts-type.ts";
import { isUnionIndentedByParameters } from "./flow.ts";
import { commentsAfterTypeAliasOperator, commentsTrailingTypeAliasLeftSide } from "./ts-declarations.ts";
import {
  type FormatLeadingComments,
  type FormatTrailingComments,
  asLeadingComments,
  asTrailingComments,
  formatLeadingCommentsFmt,
  leadingComments as triviaLeadingComments,
  trailingComments,
} from "../trivia.ts";
import { FormatNodeWithoutTrailingComments } from "../utils/index.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import { shouldHugType, withoutLoneOperator } from "../utils/typescript.ts";
import { flavorIsOxfmt } from "../../options.ts";
import type { CommentsComment } from "../../../lint/ast/comments.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import type { Stmt } from "../../../lint/ast/stmt.ts";
import { TupleElem, TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";

/** `A | B` */
export function writeTsUnionType(ty: TypeNode, types: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  writeTsUnionTypeIn(ty, types, false, f);
}

/** `[A, B | C]` */
function isOneOfSeveralTupleElements(parent: AstNodes): boolean {
  if (parent.kind === AstNodesKind.TSTupleType) {
    const tuple = parent.value;
    const kind = tuple.kind();
    if (kind.kind === TypeKindTag.Tuple && kind.value.getLen(TupleElem) > 1) return true;
  }
  return false;
}

/**
 * Prettier's `shouldUnionTypePrintOwnComments`: `writeTsUnionTypeIn` prints the leading and trailing comments of
 * the union `ty`, inside its indentation and its parentheses. False if `ty` isn't a union.
 *
 * ```ts
 * let a:
 *   // comment
 *   | A
 *   | B;
 * ```
 */
export function unionPrintsOwnComments(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Union) return false;
  const types = kind.value;
  if (types.getLen(TypeNode) <= 1 || shouldHugType(types, f)) return false;
  const parent = effectiveParent(typeNodeAstParent(ty));
  return (
    !isOneOfSeveralTupleElements(parent) &&
    !(parent.kind === AstNodesKind.TSUnionType || parent.kind === AstNodesKind.TSIntersectionType) &&
    !(commentsStayOutsideParentheses(f) && parenthesesTsTypeNeedsParentheses(ty, f))
  );
}

/** oxfmt leaves `keyof /* comment * / (A | B)` as is. Prettier prints a union's comments inside its parentheses. */
function commentsStayOutsideParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `printUnionType`.
 *
 * ```ts
 * A | B | C
 *
 * | A
 * | B
 * | C
 * ```
 *
 * `isIndentedByParent` means `ty` is the right side of a type alias, which has already printed a line break and an
 * indentation after the `=`.
 */
export function writeTsUnionTypeIn(
  ty: TypeNode,
  types: List<TypeNode>,
  isIndentedByParent: boolean,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use noinline";
  if (types.getLen(TypeNode) === 1) {
    write(f, types.first(TypeNode));
    return;
  }
  const node: AstNodes = { kind: AstNodesKind.TSUnionType, value: ty };
  const printsOwnComments = !f.isQuiet() && unionPrintsOwnComments(ty, f);
  const skipsTrailingComments = printsOwnComments && f.context.takeSkipTrailingComments();
  const ownLeadingComments = printsOwnComments ? triviaLeadingComments(node) : null;
  const ownTrailingComments = printsOwnComments && !skipsTrailingComments ? trailingComments(node) : null;
  if (isIgnoredByCommentOfFirstOrLastType(ty, f)) {
    const typeNode = types.last(TypeNode);
    let commentsOfLastType: CommentList;
    if (typeNode !== null) {
      const last = typeNodeAsAstNodes(withoutLoneOperator(typeNode));
      commentsOfLastType = f.comments().ofNode(last).trailing;
    } else {
      commentsOfLastType = CommentList.empty();
    }
    write(f, ownLeadingComments, new FormatSuppressedNode(ty.span()), asTrailingComments(commentsOfLastType), ownTrailingComments);
    // The `)` goes on the next line.
    if (parenthesesTsTypeNeedsParentheses(ty, f) && commentsOfLastType.last()?.isLine() === true) hardLineBreak().fmt(f);
    return;
  }
  const parent = effectiveParent(typeNodeAstParent(ty));
  if (shouldHugType(types, f)) {
    f.joinWith(" | ").entriesIter<string, TypeNode, Pinned<Iter<TypeNode>>, typeof TypeNode>(types.iter(), TypeNode);
    return;
  }
  if (unionBreaksOnePerLine(f)) {
    writeUnionOnePerLine(ty, types, parent, printsOwnComments, ownTrailingComments, f);
    return;
  }
  const members = new UnionMembers(types, CommentList.empty());
  const grouped = group<[IfGroupBreaks<string>, UnionMembers]>([ifGroupBreaks("| "), members]);
  const printed: Printed = [ownLeadingComments, grouped, ownTrailingComments];
  if (parenthesesTsTypeNeedsParentheses(ty, f)) {
    group<[Indent<[Line, Printed]>, Line]>([indent<[Line, Printed]>([softLineBreak(), printed]), softLineBreak()]).fmt(f);
    return;
  }
  if (isOneOfSeveralTupleElements(parent)) {
    group<[Indent<[IfGroupBreaks<[string, Line]>, Printed]>, Line, IfGroupBreaks<string>]>([
      indent<[IfGroupBreaks<[string, Line]>, Printed]>([ifGroupBreaks<[string, Line]>(["(", softLineBreak()]), printed]),
      softLineBreak(),
      ifGroupBreaks(")"),
    ]).fmt(f);
    return;
  }
  if (isIndentedByParent || !shouldIndentUnionType(ty, parent)) {
    formatFmt(printed, f);
    return;
  }
  // With `experimentalTernaries` the type after `extends` is in parentheses that start with a line break. This is a
  // second one, and Prettier prints both.
  let isAfterLineBreak = f.options().experimentalTernaries;
  if (isAfterLineBreak) {
    done: {
      if (parent.kind === AstNodesKind.TSConditionalType) {
        const kind = parent.value.kind();
        if (kind.kind === TypeKindTag.Cond && kind.extends_.span().contains(ty.span())) {
          isAfterLineBreak = true;
          break done;
        }
      }
      isAfterLineBreak = false;
    }
  }
  const line = isAfterLineBreak ? softEmptyLine() : softLineBreak();
  group(indent<[Line, Printed]>([line, printed])).fmt(f);
}

/**
 * In oxfmt a `prettier-ignore` comment before a union applies to the whole union, as with any other node, and so does
 * one after its last type that ends the line. In Prettier an own-line one before the union applies only to the first
 * type, and one after the last type applies only to that type.
 */
function isIgnoredByCommentOfFirstOrLastType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  if (!flavorIsOxfmt(f.options().flavor) || f.isQuiet() || !f.comments().fileComments.hasIgnoreComments) return false;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Union) return false;
  const types = kind.value;
  const iterator = pinned(f.comments().ofNode({ kind: AstNodesKind.TSUnionType, value: ty }).leading.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (f.comments().isSuppressionComment(next)) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const last = types.last(TypeNode);
  if (last !== null) {
    const lastAstNodes = typeNodeAsAstNodes(withoutLoneOperator(last));
    const iterator = pinned(f.comments().ofNode(lastAstNodes).trailing.iter());
    let holds: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (f.comments().isSuppressionComment(comment) && comment.hasNewlineAfter()) {
        holds = true;
        break;
      }
    }
    return holds;
  }
  return false;
}

/**
 * oxfmt follows Prettier 3.8: a union that doesn't fit puts each type on its own line. 3.9 first tries all of them on
 * one line, after a line break.
 *
 * ```ts
 * type A =              type A =
 *   | "aaaaaaaaaa"        "aaaaaaaaaa" | "bbbbbbbbbb";
 *   | "bbbbbbbbbb";
 * ```
 */
export function unionBreaksOnePerLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * The comments that the union `ty`, whose parent is `parent`, prints before its first type, in source order:
 * - the comments after a property signature's `:`, which dangle from it in oxfmt (`a: // comment ⏎ | B | C`),
 * - the union's leading comments,
 * - its first type's leading comments that are before its first `|`.
 */
function commentsBeforeFirstType(ty: TypeNode, parent: AstNodes, f: Pinned<IrFormatterFormatter>): [CommentList, CommentList, CommentList] {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Union) {
    const empty = CommentList.empty();
    return [empty, empty, empty];
  }
  const types = kind.value;
  if (f.isQuiet()) {
    const empty = CommentList.empty();
    return [empty, empty, empty];
  }
  const signature = astNodesParent(parent);
  const afterColon =
    parent.kind === AstNodesKind.TSTypeAnnotation && signature.kind === AstNodesKind.TSPropertySignature
      ? f.comments().ofNode(signature).dangling
      : CommentList.empty();
  const first = types.first(TypeNode);
  let firstTypeComments: CommentList;
  if (first !== null) {
    const firstAstNodes = typeNodeAsAstNodes(withoutLoneOperator(first));
    const leadingComments = f.comments().ofNode(firstAstNodes).leading;
    const iterator = pinned(leadingComments.iter());
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(next.span().start < ty.span().start)) break;
      count++;
    }
    firstTypeComments = leadingComments.slice(0, count);
  } else {
    firstTypeComments = CommentList.empty();
  }
  const unionComments = f.comments().ofNode({ kind: AstNodesKind.TSUnionType, value: ty }).leading;
  return [afterColon, unionComments, firstTypeComments];
}

/**
 * oxc's `TSUnionType.write`, which is Prettier 3.8's `printUnionType`, for a union that isn't printed like an object
 * type.
 */
function writeUnionOnePerLine(
  ty: TypeNode,
  types: List<TypeNode>,
  parent: AstNodes,
  printsOwnComments: boolean,
  ownTrailingComments: FormatTrailingComments | null,
  f: Pinned<IrFormatterFormatter>,
): void {
  const needsParentheses = parenthesesTsTypeNeedsParentheses(ty, f);
  let comments: [CommentList, CommentList, CommentList];
  if (printsOwnComments) {
    comments = commentsBeforeFirstType(ty, parent, f);
  } else if (!printsOwnComments && needsParentheses) {
    // `( // comment ⏎ A | B)[]`. The union's comments are outside the parentheses.
    const firstTypeComments = commentsBeforeFirstType(ty, parent, f)[2];
    comments = [CommentList.empty(), CommentList.empty(), firstTypeComments];
  } else {
    const empty = CommentList.empty();
    comments = [empty, empty, empty];
  }
  const comments2 = comments;
  const unionComments = comments2[1];
  const isInTypeAlias = parent.kind === AstNodesKind.TSTypeAliasDeclaration;
  const all: Lasting<CommentList[]> = [comments2[0], comments2[1], comments2[2]];
  let found: boolean = false;
  outer: for (const part of all) {
    const iterator = pinned(part.intoIter());
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.hasNewlineAfter()) {
        found = true;
        break outer;
      }
    }
  }
  let isBranchOfConditionalType: boolean = false;
  if (parent.kind === AstNodesKind.TSConditionalType) {
    const kind = parent.value.kind();
    if (kind.kind === TypeKindTag.Cond && (kind.yes.span().contains(ty.span()) || kind.no.span().contains(ty.span()))) {
      isBranchOfConditionalType = true;
    }
  }
  // Comments go after the `|` that's printed before the first type, wherever they are in the source. But if one of
  // them ends its line, they all stay before the `|`, or there would be a line break between the `|` and the type.
  //
  // ```ts
  // type A = /* comment */ B | C;      type A =
  //                                      | /* comment */ B
  //                                      | C;
  // ```
  // After the `?` or `:` of a conditional type the comments go after the operator, and what follows lines up with
  // them.
  let shouldIndent: boolean;
  matched: {
    let cast: Expr;
    arm: {
      switch (parent.kind) {
        case AstNodesKind.TSTypeAssertion:
        case AstNodesKind.TSTupleType:
        case AstNodesKind.TSTypeParameterInstantiation:
          shouldIndent = false;
          break matched;
        case AstNodesKind.TSTypeAliasDeclaration: {
          const statement = parent.value;
          // A comment forces the line break after the `=`, which already comes with an indentation.
          shouldIndent = !typeAliasUnionBreaksAfterOperator(statement, ty, f);
          break matched;
        }
        case AstNodesKind.TSConditionalType:
          if (isBranchOfConditionalType) {
            shouldIndent = !found;
            break matched;
          }
          break;
        case AstNodesKind.TSAsExpression:
          cast = parent.value;
          break arm;
        case AstNodesKind.TSSatisfiesExpression:
          cast = parent.value;
          break arm;
      }
      shouldIndent = true;
      break matched;
    }
    // A line comment before `as` is printed after it, with a line break and an indentation.
    const kind = cast.kind();
    const holds =
      kind.kind === ExprKindTag.As && f.comments().hasPrintedLineCommentAfter(kind.expr.span().end)
        ? true
        : kind.kind === ExprKindTag.Satisfies && f.comments().hasPrintedLineCommentAfter(kind.expr.span().end)
          ? true
          : false;
    shouldIndent = !holds;
  }
  const startsWithLineBreak = shouldIndent && !found;
  const members = new UnionMembers(types, found ? CommentList.empty() : unionComments);
  const types2 = (f2: Pinned<IrFormatterFormatter>): void => {
    const firstSeparator = startsWithLineBreak ? softLineBreakOrSpace() : null;
    write(f2, ifGroupBreaks<[Line | null, string]>([firstSeparator, "| "]), members);
  };
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    if (needsParentheses) {
      inIndent(f2, types2);
      write(f2, softLineBreak());
      return;
    }
    if (isOneOfSeveralTupleElements(parent)) {
      inIndent(f2, () => {
        inIfGroupBreaks(f2, () => write(f2, "(", softLineBreak()));
        types2(f2);
      });
      write(f2, softLineBreak(), ifGroupBreaks(")"));
      return;
    }
    types2(f2);
  };
  // `| (A | B)`
  const isOnlyType = typeNodeAstParent(ty).kind === AstNodesKind.TSUnionType && parent.kind !== AstNodesKind.TSUnionType;
  const commentLists: Lasting<CommentList[]> = [comments2[0], comments2[1], comments2[2]];
  let holds: boolean = false;
  outer: for (const part of commentLists) {
    const iterator = pinned(part.intoIter());
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.hasNewlineBefore()) {
        holds = true;
        break outer;
      }
    }
  }
  let hasOwnLineComment = holds;
  if (!hasOwnLineComment) {
    let holds = isInTypeAlias;
    if (holds) {
      const commentLists: Lasting<CommentList[]> = [comments2[0], comments2[1], comments2[2]];
      let holds2: boolean = false;
      outer: for (const part of commentLists) {
        const iterator = pinned(part.intoIter());
        for (let it = iterator.next(); it !== null; it = iterator.next()) {
          if (it.isBlock() && !it.hasNewlineBefore() && it.hasNewlineAfter() && !isJsdoc(it)) {
            holds2 = true;
            break outer;
          }
        }
      }
      holds = holds2;
    }
    hasOwnLineComment = holds;
  }
  const breaksBeforeComments = (hasOwnLineComment || (found && isOnlyType)) && !isBranchOfConditionalType;
  const inner = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, breaksBeforeComments ? softLineBreak() : null);
    if (found) {
      for (const comments of [comments2[0], comments2[1], comments2[2]] as const) {
        formatLeadingCommentsFmt(asLeadingComments(comments), f2);
      }
    }
    inGroup(f2, content);
  };
  if (shouldIndent && !needsParentheses) {
    inGroup(f, () => {
      inIndent(f, inner);
    });
  } else {
    inGroup(f, inner);
  }
  write(f, ownTrailingComments);
}

function isJsdoc(comment: CommentsComment): boolean {
  return startsWithText(comment.text(), "/**");
}

/**
 * oxc's `alias_union_breaks_after_operator`: true if the union `ty`, which is the type alias `statement`'s type,
 * leaves the line break and the indentation to the `=`.
 *
 * - A JSDoc comment after code ends its line, or a multi-line one has its stars lined up.
 * - A comment that trails the left side ends the `=`'s line.
 */
export function typeAliasUnionBreaksAfterOperator(statement: Stmt, ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  const comments = commentsBeforeFirstType(ty, { kind: AstNodesKind.TSTypeAliasDeclaration, value: statement }, f);
  const all: Lasting<CommentList[]> = [comments[0], comments[1], comments[2]];
  let found: boolean = false;
  outer: for (const part of all) {
    const iterator = pinned(part.intoIter());
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (commentIsIndentableBlock(comment) || (isJsdoc(comment) && !comment.hasNewlineBefore() && comment.hasNewlineAfter())) {
        found = true;
        break outer;
      }
    }
  }
  if (found) return true;
  const commentsTrailingTypeAliasLeftSide2 =
    commentsAfterTypeAliasOperator(statement, f).last() ?? commentsTrailingTypeAliasLeftSide(statement, f).last();
  return commentsTrailingTypeAliasLeftSide2 !== null && commentsTrailingTypeAliasLeftSide2.hasNewlineAfter();
}

/**
 * oxc's `unionPrintsItself`: a union that a `prettier-ignore` comment applies to is copied from the source, and its
 * parent treats it like any other type.
 */
export function unionPrintsItself(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  return (
    ty.kind().kind === TypeKindTag.Union &&
    (f.isQuiet() || !(f.comments().isIgnored({ kind: AstNodesKind.TSUnionType, value: ty }) || isIgnoredByCommentOfFirstOrLastType(ty, f)))
  );
}

/**
 * True if `ty`, a property signature's type, is a union that prints the comments after the signature's `:`. See
 * `commentsBeforeFirstType`.
 */
export function unionPrintsCommentsAfterColon(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return unionBreaksOnePerLine(f) && unionPrintsOwnComments(ty, f) && unionPrintsItself(ty, f);
}

/** Prettier's `shouldIndentUnionType`. */
function shouldIndentUnionType(ty: TypeNode, parent: AstNodes): boolean {
  if (
    parent.kind === AstNodesKind.TSTypeAssertion ||
    parent.kind === AstNodesKind.TSTupleType ||
    parent.kind === AstNodesKind.TSTypeParameterInstantiation
  )
    return false;
  if (parent.kind === AstNodesKind.TSConditionalType) {
    const conditional = parent.value;
    const kind = conditional.kind();
    return !(kind.kind === TypeKindTag.Cond && (kind.yes.span().contains(ty.span()) || kind.no.span().contains(ty.span())));
  }
  return !(ty.file.isFlow && isUnionIndentedByParameters(ty));
}

/**
 * oxfmt doesn't align the comments after a union's type with it, unless that type is a union in parentheses. Prettier
 * aligns them if there are comments before the type.
 */
function trailingCommentsAreOutsideAlignment(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** The types of a union that isn't printed like an object type, and the `|` between them. */
class UnionMembers implements Value {
  constructor(
    readonly types: List<TypeNode>,
    /** The union's leading comments that are printed with the first type. */
    readonly commentsAfterFirstOperator: CommentList,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    let count = 0;
    for (const member of this.types.each(TypeNode)) {
      const i = count++;
      if (i > 0) write(f, softLineBreakOrSpace(), "| ");
      if (f.isQuiet()) {
        align(2, member).fmt(f);
        continue;
      }
      // Only the type is aligned, so that an own-line comment after it lines up with the `|`:
      //
      // ```ts
      // | A
      // // comment
      // | B
      // ```
      const member2 = withoutLoneOperator(member);
      const node = typeNodeAsAstNodes(member2);
      const hasLeadingComments = !f.comments().ofNode(node).leading.isEmpty();
      const commentsAreOutsideAlignment = trailingCommentsAreOutsideAlignment(f);
      let areTrailingCommentsAligned: boolean;
      if (commentsAreOutsideAlignment) {
        // `| (A | B /* comment */)`
        areTrailingCommentsAligned = i > 0 && member2.kind().kind === TypeKindTag.Union;
      } else {
        areTrailingCommentsAligned = hasLeadingComments;
      }
      if (areTrailingCommentsAligned) {
        align(2, member2).fmt(f);
        continue;
      }
      const commentsOfUnion: FormatLeadingComments | null = i === 0 ? asLeadingComments(this.commentsAfterFirstOperator) : null;
      const member3: FormatNodeWithoutTrailingComments<TypeNode> = new FormatNodeWithoutTrailingComments<TypeNode>(member2);
      write(
        f,
        align<[FormatLeadingComments | null, FormatNodeWithoutTrailingComments<TypeNode>]>(2, [commentsOfUnion, member3]),
        trailingComments(node),
      );
    }
  }
}

type Printed = [FormatLeadingComments | null, Group<[IfGroupBreaks<string>, UnionMembers]>, FormatTrailingComments | null];
