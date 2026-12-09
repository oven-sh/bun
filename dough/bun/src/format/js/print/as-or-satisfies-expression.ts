"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { hardLineBreak, inGroup, inIndent, inSoftBlockIndent, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { AstNodesKind, astNodesIsCallLikeCallee, exprAsAstNodes, exprAstParent, typeNodeAsAstNodes } from "../ast-nodes.ts";
import type { CommentList } from "../comments.ts";
import { typeNodeFmt } from "../format.ts";
import { asLeadingComments, asTrailingComments } from "../trivia.ts";
import { FormatNodeWithoutTrailingComments } from "../utils/index.ts";
import { commentsOfExpression } from "../utils/typecast.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { TypeKindTag, type TypeNode } from "../../../lint/ast/ty.ts";

/** Prettier 3.9 prints `new (⏎ a as T⏎)()` like `(⏎ a as T⏎)()`. oxfmt follows 3.8, in which only `T` can break. */
function breaksAroundNewCallee(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * For oxfmt the comments around `as` and `satisfies` stay on their side of the operator, and start a line if they do
 * in the source. Prettier attaches them to the expression or to the type.
 */
function commentsStayAroundCastOperator(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * See `commentsStayAroundCastOperator`. `cast` is the whole expression. `typeAnnotation` is `null` for
 * `as const`.
 */
function writeWithCommentsInPlace(
  cast: Expr,
  expression: Expr,
  operation: string,
  typeAnnotation: TypeNode | null,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use cold";
  const typeNode = typeAnnotation !== null ? typeNodeAsAstNodes(typeAnnotation) : null;
  const afterExpression = commentsOfExpression(expression, f).trailing;
  let beforeType: CommentList;
  if (typeNode !== null) {
    beforeType = f.comments().ofNode(typeNode).leading;
  } else {
    // `const` isn't a node. A multiline comment before it trails the whole expression.
    const comments = f.comments().ofNode(exprAsAstNodes(cast)).trailing;
    const iterator = pinned(comments.iter());
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(next.span().end <= cast.span().end)) break;
      count++;
    }
    beforeType = comments.slice(0, count);
  }
  const isIgnored = typeNode !== null && f.comments().isIgnored(typeNode);
  // A union prints its own leading comments.
  const isUnion = !isIgnored && typeAnnotation !== null && typeAnnotation.kind().kind === TypeKindTag.Union;
  const expressionEnd = expression.outerSpan().end;
  const iterator = pinned(afterExpression.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.prevTokenEnd() > expressionEnd) break;
    count++;
  }
  const [beforeOperator, afterOperator]: [CommentList, CommentList] = afterExpression.splitAt(count);
  // There can't be a line break before the operator, so only block comments on the expression's line stay there. A
  // line comment is printed after the operator anyway.
  // `(a /* prettier-ignore */⏎) as T` is `a as /* prettier-ignore */ T`.
  const beforeOperatorIterator = pinned(beforeOperator.iter());
  let found: boolean = false;
  for (let next = beforeOperatorIterator.next(); next !== null; next = beforeOperatorIterator.next()) {
    if (f.comments().isSuppressionComment(next)) {
      found = true;
      break;
    }
  }
  const iterator2 = pinned(beforeOperator.iter());
  let count2 = 0;
  for (let comment = iterator2.next(); comment !== null; comment = iterator2.next()) {
    if (!(!found && !comment.hasNewlineBefore() && !comment.isMultilineBlock())) break;
    count2++;
  }
  const [gluedBefore, moved]: [CommentList, CommentList] = beforeOperator.splitAt(count2);
  // The comments on the operator's line.
  const canGlueAfter = !isUnion && moved.isEmpty() && !isIgnored;
  let gluedAfterCount: usize;
  if (canGlueAfter) {
    const iterator = pinned(afterOperator.iter());
    let count = 0;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (!!(comment.hasNewlineBefore() || (comment.isMultilineBlock() && comment.hasNewlineAfter()))) break;
      count++;
    }
    gluedAfterCount = count;
  } else {
    gluedAfterCount = 0;
  }
  const [gluedAfter, leading]: [CommentList, CommentList] = afterOperator.splitAt(gluedAfterCount);
  const x = canGlueAfter && leading.isEmpty();
  let gluedBeforeTypeCount: usize;
  if (x) {
    const iterator = pinned(beforeType.iter());
    let count = 0;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (!!(comment.hasNewlineBefore() || (comment.isMultilineBlock() && comment.hasNewlineAfter()))) break;
      count++;
    }
    gluedBeforeTypeCount = count;
  } else {
    gluedBeforeTypeCount = 0;
  }
  const [gluedBeforeType, leadingType]: [CommentList, CommentList] = beforeType.splitAt(gluedBeforeTypeCount);
  // `a as // prettier-ignore⏎T`
  const gluedBeforeIterator = pinned(gluedBefore.iter());
  const gluedAfterIterator = pinned(gluedAfter.intoIter());
  const gluedBeforeTypeIterator = pinned(gluedBeforeType.intoIter());
  let holds: boolean = false;
  outer: {
    for (let comment = gluedBeforeIterator.next(); comment !== null; comment = gluedBeforeIterator.next()) {
      if (comment.isLine()) {
        holds = true;
        break outer;
      }
    }
    for (let next = gluedAfterIterator.next(); next !== null; next = gluedAfterIterator.next()) {
      if (next.isLine()) {
        holds = true;
        break outer;
      }
    }
    for (let next = gluedBeforeTypeIterator.next(); next !== null; next = gluedBeforeTypeIterator.next()) {
      if (next.isLine()) {
        holds = true;
        break outer;
      }
    }
  }
  let holds2 = holds;
  if (!holds2) {
    let holds = !isUnion;
    if (holds) {
      const iterator = pinned(moved.iter());
      const leadingIterator = pinned(leading.intoIter());
      const leadingTypeIterator = pinned(leadingType.intoIter());
      let holds2: boolean = false;
      outer: {
        for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
          if (comment.hasNewlineAfter() && (comment.hasNewlineBefore() || comment.isMultilineBlock())) {
            holds2 = true;
            break outer;
          }
        }
        for (let comment = leadingIterator.next(); comment !== null; comment = leadingIterator.next()) {
          if (comment.hasNewlineAfter() && (comment.hasNewlineBefore() || comment.isMultilineBlock())) {
            holds2 = true;
            break outer;
          }
        }
        for (let comment = leadingTypeIterator.next(); comment !== null; comment = leadingTypeIterator.next()) {
          if (comment.hasNewlineAfter() && (comment.hasNewlineBefore() || comment.isMultilineBlock())) {
            holds2 = true;
            break outer;
          }
        }
      }
      holds = holds2;
    }
    holds2 = holds;
  }
  let isTypeOnNextLine = holds2;
  if (!isTypeOnNextLine) {
    let holds = isIgnored;
    if (holds) {
      const iterator = pinned(leadingType.iter());
      let holds2: boolean = false;
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        if (comment.hasNewlineAfter()) {
          holds2 = true;
          break;
        }
      }
      holds = holds2;
    }
    isTypeOnNextLine = holds;
  }
  const formatType = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, asLeadingComments(moved), asLeadingComments(leading), typeAnnotation === null ? asLeadingComments(leadingType) : null);
    if (typeAnnotation !== null) {
      typeNodeFmt(typeAnnotation, f2);
      return;
    }
    write(f2, "const");
  };
  write(
    f,
    new FormatNodeWithoutTrailingComments<Expr>(expression),
    asTrailingComments(gluedBefore),
    space(),
    operation,
    asTrailingComments(gluedAfter),
    asTrailingComments(gluedBeforeType),
  );
  if (isTypeOnNextLine) {
    inIndent(f, () => {
      write(f, hardLineBreak());
      formatType(f);
    });
    return;
  }
  write(f, space());
  formatType(f);
}

/**
 * Not inlined, because `a as b as c` nests as deep as it is long, and inlining would add this function's stack usage
 * to every level.
 */
function endsWithLineComment(expression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use noinline";
  const comments = commentsOfExpression(expression, f).trailing.last();
  return comments !== null && comments.isLine();
}

export function writeAsOrSatisfiesExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = e.kind();
  let expression: Expr;
  let typeAnnotation: TypeNode | null;
  let operation: string;
  switch (kind.kind) {
    case ExprKindTag.As: {
      const { expr, ty } = kind;
      expression = expr;
      typeAnnotation = ty;
      operation = "as";
      break;
    }
    case ExprKindTag.AsConst:
      expression = kind.value;
      typeAnnotation = null;
      operation = "as";
      break;
    case ExprKindTag.Satisfies: {
      const { expr, ty } = kind;
      expression = expr;
      typeAnnotation = ty;
      operation = "satisfies";
      break;
    }
    default:
      return;
  }
  const expression2 = expression;
  const typeAnnotation22 = typeAnnotation;
  const operation2 = operation;
  const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
    if (!f2.isQuiet() && commentsStayAroundCastOperator(f2)) {
      writeWithCommentsInPlace(e, expression2, operation2, typeAnnotation22, f2);
      return;
    }
    write(f2, expression2, space(), operation2);
    // Prettier's space is text, so it's still printed before a line comment that trails the expression when the
    // type starts on the next line: `a as  // comment`.
    if (!f2.isQuiet() && endsWithLineComment(expression2, f2)) write(f2, " ");
    else space().fmt(f2);
    if (typeAnnotation22 !== null) {
      typeNodeFmt(typeAnnotation22, f2);
      return;
    }
    write(f2, "const");
  };
  const parent = exprAstParent(e);
  let isCalleeOrObject: boolean;
  matched: {
    switch (parent.kind) {
      case AstNodesKind.StaticMemberExpression:
      case AstNodesKind.PrivateFieldExpression:
        isCalleeOrObject = true;
        break matched;
      case AstNodesKind.ComputedMemberExpression: {
        const member = parent.value;
        isCalleeOrObject = member.object()?.eq2(e) === true;
        break matched;
      }
      case AstNodesKind.NewExpression:
        if (!breaksAroundNewCallee(f)) {
          isCalleeOrObject = false;
          break matched;
        }
        break;
    }
    isCalleeOrObject = astNodesIsCallLikeCallee(parent, e);
  }
  if (isCalleeOrObject) {
    inGroup(f, () => {
      inSoftBlockIndent(f, formatInner);
    });
    return;
  }
  formatInner(f);
}
