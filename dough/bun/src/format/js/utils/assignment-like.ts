"use on demand";
"use among threads";
import { trimAsciiStart } from "../../../../rust/buf.ts";
import { cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import {
  group,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inGroup,
  inIndent,
  inIndentIfGroupBreaks,
  inSoftLineIndentOrSpace,
  indent,
  lineSuffixBoundary,
  softEmptyLine,
  softLineBreak,
  softLineBreakOrSpace,
  sourceText,
  space,
} from "../../ir/builders.ts";
import { type GroupId, textWidthIsMultiline } from "../../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  exprAsAstNodes,
  exprAsChainElement,
  exprAstParent,
  expressionStatementIsArrowFunctionBody,
  memberAsAstNodes,
  patAsAstNodes,
  propAsAstNodes,
} from "../ast-nodes.ts";
import { CommentList, commentIsIndentableBlock } from "../comments.ts";
import { exprArgument, exprArrowFunction, exprExpression, exprTest } from "../fields.ts";
import { type ExprOptions, ExprOptionsKind, FormatExpr, FormatTypeAnnotation, exprFmt } from "../format.ts";
import { expressionNeedsParentheses } from "../parentheses/expression.ts";
import { FormatJsArrowFunctionExpressionOptions, FunctionCacheMode } from "../print/arrow-function-expression.ts";
import { BinaryLikeExpression } from "../print/binary-like-expression.ts";
import { writeCommentsBetweenModifiers } from "../print/class.ts";
import { FormatDecorators } from "../print/decorators.ts";
import { writeVarianceSign } from "../print/flow.ts";
import { formatBindingPropertyValueFmt } from "../print/patterns.ts";
import { type FormatTypeArguments, typeArguments } from "../print/type-parameters.ts";
import { sourceTextSpanWidth, sourceTextTextFor } from "../source-text.ts";
import { asTrailingComments, formatLeadingCommentsFmt, formatTrailingCommentsFmt, leadingComments, trailingComments } from "../trivia.ts";
import { shouldBreak } from "./experimental-ternary.ts";
import { FormatNodeWithoutTrailingComments2 } from "./index.ts";
import { isMemberCallChain } from "./member-chain/index.ts";
import { FormatKey, KeyParentKind, formatComputedOrPropertyKey, writeMemberName } from "./object.ts";
import { unOpAsStr, unOpIsKeyword, unOpIsUpdate } from "./operators.ts";
import { FormatLiteralStringToken, StringLiteralParentKind } from "./string.ts";
import { FormatSuppressedNode } from "./suppressed.ts";
import { commentsOfOutermostNode, hasComments, hasLeadingOwnLineComment, isCastTarget } from "./typecast.ts";
import { flavorIsOxfmt, quotePropertiesIsConsistent } from "../../options.ts";
import { FnBodyKind, type Key, KeyKindTag, type Member, Modifier, Prop } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag, assignOpText } from "../../../lint/ast/expr.ts";
import type { List } from "../../../lint/ast/index.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../../lint/ast/pat.ts";
import type { VarDecl } from "../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import {
  BinOp,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_DEFINITE,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  PropKind,
} from "../../../sema/hir.ts";

export const enum AssignmentLikeKind {
  VariableDeclarator,
  AssignmentExpression,
  ObjectProperty,
  BindingProperty,
  PropertyDefinition,
  AccessorProperty,
}
export type AssignmentLike =
  | { readonly kind: AssignmentLikeKind.VariableDeclarator; readonly value: VarDecl }
  | { readonly kind: AssignmentLikeKind.AssignmentExpression; readonly value: Expr }
  | { readonly kind: AssignmentLikeKind.ObjectProperty; readonly value: Prop }
  | { readonly kind: AssignmentLikeKind.BindingProperty; readonly value: PatProp }
  | { readonly kind: AssignmentLikeKind.PropertyDefinition; readonly value: Member }
  | { readonly kind: AssignmentLikeKind.AccessorProperty; readonly value: Member };

/** Where an assignment breaks if it doesn't fit on the line. */
export const enum AssignmentLikeLayout {
  /** Breaks in the right side first, then after the operator. */
  Fluid,
  /** Breaks after the operator first. */
  BreakAfterOperator,
  /** Never breaks after the operator. */
  NeverBreakAfterOperator,
  /** The middle of `a = b = c = d`: each assignment is on its own line. */
  Chain,
  /** The last assignment of such a chain. */
  ChainTail,
  /** Breaks in the left side first, which is a complex destructuring pattern or type. */
  BreakLeftHandSide,
  /** The last assignment of a chain, whose right side is a chain of arrow functions. */
  ChainTailArrowFunction,
}

/**
 * oxfmt keeps a comment on its side of the `=` or `:`, and a line comment on the operator's line stays there, with
 * what follows on the next line. Prettier attaches it to one of the two sides, and prints it at the end of the line
 * that side ends on.
 *
 * ```js
 * const a = // comment      const a = 1; // comment
 *   1;
 * ```
 *
 * The comments that stay right after the operator are attached to the assignment as dangling comments.
 */
function commentsStayAroundOperator(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * A name is short if it's less than this much wider than the indentation. Breaking after the operator would then gain
 * next to nothing.
 */
const MIN_OVERLAP_FOR_BREAK: u32 = 3;

/**
 * The printed width of the computed `key`, with its brackets, if it's a single piece of text, with no group in it and
 * nothing that can break. Only such a key can be short. Prettier checks that `cleanDoc(keyDoc)` is a string.
 *
 * oxfmt measures the source text in the brackets, whatever it is, without the comments around it.
 */
function computedKeyWidth(key: Key, f: Pinned<IrFormatterFormatter>): usize | null {
  if (flavorIsOxfmt(f.options().flavor)) return sourceTextSpanWidth(f.sourceText(), key.innerSpan(f.file())) + 2;
  const span = key.span(f.file());
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Computed) {
    const e = kind.value;
    // A comment in the brackets is a separate piece.
    if (!f.isQuiet() && hasComments(e, f)) return null;
    const expressionWidth = plainExpressionWidth(e, f);
    return expressionWidth !== null ? expressionWidth + 2 : null;
  }
  // A template is printed with a `lineSuffixBoundary`.
  const all = sourceTextTextFor(f.sourceText(), span);
  const isTemplate = 1 <= all.length && startsWithText(trimAsciiStart(cut(all, 1)), "`");
  return !isTemplate ? sourceTextSpanWidth(f.sourceText(), span) : null;
}

/**
 * `{ a /* comment * /: b }`: in Prettier a name with a comment is more than one piece of text, so it isn't short. oxfmt
 * only looks at the name.
 */
function commentsMakeNameLong(key: Key, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet() || flavorIsOxfmt(f.options().flavor)) return false;
  const comments = f.comments().ofName(key.innerSpan(f.file()).start);
  return !comments.leading.isEmpty() || !comments.trailing.isEmpty();
}

/**
 * See [`computed_key_width`]: `a`, `1`, `-1`, `!a`, `typeof a`, `a++`, `a!`, `await a`, `a as T`,
 * `a<T>`. Not `a.b`, `a()`, `` `a` ``, `[]`.
 */
function plainExpressionWidth(e: Expr, f: Pinned<IrFormatterFormatter>): usize | null {
  let width: usize = 0;
  let current = e;
  for (;;) {
    if (!current.eq2(e) && expressionNeedsParentheses(current, f)) width += 2;
    const kind = current.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.This:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
        return width + sourceTextSpanWidth(f.sourceText(), current.span());
      case ExprKindTag.ImportMeta:
        return width + "import.meta".length;
      case ExprKindTag.NewTarget:
        return width + "new.target".length;
      case ExprKindTag.Unary: {
        if (hasComments(kind.operand, f)) return null;
        const { op, operand } = kind;
        width += unOpAsStr(op).length + bitOf(unOpIsKeyword(op));
        expr = operand;
        break;
      }
      case ExprKindTag.NonNull: {
        const inner = kind.value;
        const more = current.nonNullCount();
        width += more;
        expr = inner;
        break;
      }
      case ExprKindTag.Await: {
        const argument = kind.value;
        width += "await ".length;
        expr = argument;
        break;
      }
      case ExprKindTag.As: {
        if (current.isAngleBracketAssertion()) return null;
        const { expr: expr2, ty } = kind;
        const x = " as ".length;
        const typeWidth = plainTypeWidth(ty, f);
        if (typeWidth === null) return null;
        width += x + typeWidth;
        expr = expr2;
        break;
      }
      case ExprKindTag.AsConst: {
        if (current.isAngleBracketAssertion()) return null;
        const inner = kind.value;
        width += " as const".length;
        expr = inner;
        break;
      }
      case ExprKindTag.Satisfies: {
        const { expr: expr2, ty } = kind;
        const x = " satisfies ".length;
        const typeWidth = plainTypeWidth(ty, f);
        if (typeWidth === null) return null;
        width += x + typeWidth;
        expr = expr2;
        break;
      }
      case ExprKindTag.Instantiation: {
        const expr2 = kind.expr;
        const typeArgumentsWidth = plainTypeArgumentsWidth(kind.typeArgs, f);
        if (typeArgumentsWidth === null) return null;
        width += typeArgumentsWidth;
        expr = expr2;
        break;
      }
      default:
        // An operand with comments is in a group.
        return null;
    }
    current = expr;
  }
}

/**
 * See [`computed_key_width`]: `any`, `"a"`, `A.B`, `A<B>`, `A[]`, `A[B]`, `keyof A`, `typeof a`. Not `A | B`, `[A]`,
 * `{}`, `` `a` ``. The width is that of the type's source text.
 */
function plainTypeWidth(ty: TypeNode, f: Pinned<IrFormatterFormatter>): usize | null {
  const rest = pinned(new Vec<TypeNode>(64));
  rest.push(ty);
  while (rest.length > 0) {
    const current = rest.pop();
    const kind = current.kind();
    switch (kind.kind) {
      case TypeKindTag.Array: {
        const inner = kind.value;
        rest.push(inner);
        continue;
      }
      case TypeKindTag.Keyof: {
        const inner = kind.value;
        rest.push(inner);
        continue;
      }
      case TypeKindTag.Readonly: {
        const inner = kind.value;
        rest.push(inner);
        continue;
      }
      case TypeKindTag.IndexedAccess:
        rest.pushAll(kind.obj, kind.index);
        continue;
      case TypeKindTag.UniqueSymbol:
        continue;
      case TypeKindTag.Ref: {
        const args = kind.args;
        if (!args.isEmpty(TypeNode)) {
          if (plainTypeArgumentsWidth(args, f) === null) return null;
          continue;
        }
        break;
      }
      case TypeKindTag.Typeof: {
        const args = kind.args;
        if (!args.isEmpty(TypeNode)) {
          if (plainTypeArgumentsWidth(args, f) === null) return null;
          continue;
        }
        continue;
      }
      case TypeKindTag.Import: {
        const args = kind.args;
        if (!args.isEmpty(TypeNode)) {
          if (plainTypeArgumentsWidth(args, f) === null) return null;
          continue;
        }
        continue;
      }
    }
    if (nameOrLiteralTypeWidth(current, f) === null) return null;
  }
  return sourceTextSpanWidth(f.sourceText(), ty.span());
}

/** `<A>`: a single type argument that's a name, a keyword or a literal is printed without a group. */
function plainTypeArgumentsWidth(arguments_: List<TypeNode>, f: Pinned<IrFormatterFormatter>): usize | null {
  const len = arguments_.getLen(TypeNode);
  const ty = arguments_.first(TypeNode);
  if (len === 1 && ty !== null) {
    const nameOrLiteralTypeWidth2 = nameOrLiteralTypeWidth(ty, f);
    if (nameOrLiteralTypeWidth2 === null) return null;
    return nameOrLiteralTypeWidth2 + 2;
  }
  return null;
}

function nameOrLiteralTypeWidth(ty: TypeNode, f: Pinned<IrFormatterFormatter>): usize | null {
  const kind = ty.kind();
  let isNameOrLiteral: boolean;
  switch (kind.kind) {
    case TypeKindTag.Keyword:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
      isNameOrLiteral = true;
      break;
    case TypeKindTag.StringLit:
      isNameOrLiteral = !startsWithText(sourceTextTextFor(f.sourceText(), ty.span()), "`");
      break;
    case TypeKindTag.Ref:
      isNameOrLiteral = kind.args.isEmpty(TypeNode);
      break;
    default:
      isNameOrLiteral = false;
  }
  return isNameOrLiteral ? sourceTextSpanWidth(f.sourceText(), ty.span()) : null;
}

/** A class property's decorators, modifiers, name, `?`, `!` and type. */
function writePropertyDefinitionLeft(member: Member, f: Pinned<IrFormatterFormatter>): void {
  const modifiers = member.modifiers();
  if (!modifiers.isEmpty(Modifier)) {
    FormatDecorators.fromMember(member).fmt(f);
    writeCommentsBetweenModifiers(member, f);
    let sum: u32 = 0;
    for (const modifier of modifiers.each(Modifier)) sum = (sum | modifier.flag()) >>> 0;
    const all: Lasting<[u32, string][]> = [
      [FLAGS_AMBIENT, "declare "],
      [FLAGS_PUBLIC, "public "],
      [FLAGS_PROTECTED, "protected "],
      [FLAGS_PRIVATE, "private "],
      [FLAGS_STATIC, "static "],
      [FLAGS_ABSTRACT, "abstract "],
      [FLAGS_OVERRIDE, "override "],
      [FLAGS_READONLY, "readonly "],
      [FLAGS_ACCESSOR, "accessor "],
    ];
    for (const [flag, keyword] of all) if ((sum & flag) >>> 0 === flag) write(f, keyword);
    if ((sum & (FLAGS_IN | FLAGS_OUT)) !== 0) writeVarianceSign(modifiers, f);
  }
  const key = member.key();
  if (key !== null && key.isComputed()) formatComputedOrPropertyKey(key, memberAsAstNodes(member), f);
  else if (key !== null) writeMemberName(key, { kind: KeyParentKind.Member, value: member }, f);
  const flags = member.flags();
  const x = (flags & FLAGS_OPTIONAL) !== 0 ? "?" : null;
  const x2 = (flags & FLAGS_DEFINITE) !== 0 ? "!" : null;
  const ty = member.ty();
  write(f, x, x2, ty !== null ? new FormatTypeAnnotation(ty) : null);
}

/**
 * `let a /* comment * /⏎: T`: in oxfmt the comment trails `a` and stays before the type annotation. In Prettier it
 * leads the type annotation.
 */
function commentsBetweenNameAndType(declarator: VarDecl, f: Pinned<IrFormatterFormatter>): CommentList {
  const ty = declarator.ty();
  if (!(ty !== null && !f.isQuiet())) return CommentList.empty();
  const comments = f.comments().ofNode(patAsAstNodes(declarator.pat())).trailing;
  const iterator = pinned(comments.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(next.span().start < ty.span().start)) break;
    count++;
  }
  return comments.slice(0, count);
}

/** A left side that's a name without comments. See `AssignmentLike.name_on_the_left`. */
const enum NameOnTheLeftKind {
  /** Copied from the source. */
  At,
  /** An assignment target, which can need parentheses. */
  Target,
}
type NameOnTheLeft =
  { readonly kind: NameOnTheLeftKind.At; readonly value: Span } | { readonly kind: NameOnTheLeftKind.Target; readonly value: Expr };

function nameOnTheLeftFmt(self: NameOnTheLeft, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (self.kind === NameOnTheLeftKind.At) {
    const span = self.value;
    sourceText(span).fmt(f);
    return;
  }
  const target = self.value;
  exprFmt(target, f);
}

/**
 * Returns what `AssignmentLike.write_left` would print and return, if that's only a name and can be determined
 * without printing it.
 */
function assignmentLikeNameOnTheLeft(self: AssignmentLike, f: Pinned<IrFormatterFormatter>): [NameOnTheLeft, boolean] | null {
  if (!f.isQuiet()) return null;
  let key: Key;
  switch (self.kind) {
    case AssignmentLikeKind.VariableDeclarator: {
      const declarator = self.value;
      const id = declarator.pat();
      const isName = id.tag() === PatTag.Ident && declarator.ty() === null && !declarator.isDefinite();
      return isName ? [{ kind: NameOnTheLeftKind.At, value: id.span() }, false] : null;
    }
    case AssignmentLikeKind.AssignmentExpression: {
      const assignment = self.value;
      const target = assignment.left();
      if (!(target !== null && target.tag() === ExprTag.Ident)) return null;
      return [{ kind: NameOnTheLeftKind.Target, value: target }, false];
    }
    case AssignmentLikeKind.ObjectProperty: {
      const property = self.value;
      const propertyKey = property.key();
      if (propertyKey === null) return null;
      key = propertyKey;
      break;
    }
    case AssignmentLikeKind.BindingProperty: {
      const property = self.value;
      const propertyKey = property.key();
      if (propertyKey === null) return null;
      key = propertyKey;
      break;
    }
    case AssignmentLikeKind.PropertyDefinition:
    case AssignmentLikeKind.AccessorProperty:
      return null;
  }
  if (key.kind.kind !== KeyKindTag.Ident || quotePropertiesIsConsistent(f.options().quoteProperties)) return null;
  const span = key.span(f.file());
  const textWidthForBreak = saturatingAddU32(f.options().indentWidth, MIN_OVERLAP_FOR_BREAK);
  // Text is never wider than its byte length.
  const isShort = span.len() < textWidthForBreak || f.stringWidth(sourceTextTextFor(f.sourceText(), span)) < textWidthForBreak;
  return [{ kind: NameOnTheLeftKind.At, value: span }, isShort];
}

/** Returns true if the left side is a short name. */
function assignmentLikeWriteLeft(self: AssignmentLike, f: Pinned<IrFormatterFormatter>): boolean {
  const textWidthForBreak = f.options().indentWidth + MIN_OVERLAP_FOR_BREAK;
  switch (self.kind) {
    case AssignmentLikeKind.VariableDeclarator: {
      const declarator = self.value;
      const id = declarator.pat();
      const ty = declarator.ty();
      const definite = declarator.isDefinite() ? "!" : null;
      // In Prettier the type annotation is part of the name. So it's copied along with an ignored name, and
      // the name's trailing comments come after it.
      if (ty !== null && !f.isQuiet() && f.comments().isIgnored(patAsAstNodes(id))) {
        const span = Span.new(id.span().start, ty.span().end);
        write(f, leadingComments(patAsAstNodes(id)), new FormatSuppressedNode(span));
      } else {
        write(
          f,
          new FormatNodeWithoutTrailingComments2<Pat>(id),
          asTrailingComments(commentsBetweenNameAndType(declarator, f)),
          definite,
          ty !== null ? new FormatTypeAnnotation(ty) : null,
        );
      }
      if (!f.isQuiet()) formatTrailingCommentsFmt(trailingComments(patAsAstNodes(id)), f);
      return false;
    }
    case AssignmentLikeKind.AssignmentExpression: {
      const assignment = self.value;
      write(f, assignment.left());
      return false;
    }
    case AssignmentLikeKind.ObjectProperty: {
      const property = self.value;
      const key = property.key();
      if (property.kind() === PropKind.Shorthand) {
        write(f, property.value());
        return false;
      }
      if (key !== null && key.isComputed()) {
        write(f, "[", FormatKey.new(key, propAsAstNodes(property)), "]");
        const keyWidth = computedKeyWidth(key, f);
        return keyWidth !== null && keyWidth < textWidthForBreak;
      }
      if (key !== null) {
        return (
          writeMemberName(key, { kind: KeyParentKind.Property, value: property }, f) < textWidthForBreak && !commentsMakeNameLong(key, f)
        );
      }
      return false;
    }
    case AssignmentLikeKind.BindingProperty: {
      const property = self.value;
      const node: AstNodes = { kind: AstNodesKind.BindingProperty, value: property };
      const key = property.key();
      if (property.isShorthand()) {
        formatBindingPropertyValueFmt(property, f);
        return false;
      }
      if (key !== null && key.isComputed()) {
        write(f, "[", FormatKey.new(key, node), "]");
        const keyWidth = computedKeyWidth(key, f);
        return keyWidth !== null && keyWidth < textWidthForBreak;
      }
      if (key !== null) {
        return writeMemberName(key, { kind: KeyParentKind.Node, value: node }, f) < textWidthForBreak && !commentsMakeNameLong(key, f);
      }
      return false;
    }
    case AssignmentLikeKind.PropertyDefinition: {
      const property = self.value;
      writePropertyDefinitionLeft(property, f);
      return false;
    }
    case AssignmentLikeKind.AccessorProperty: {
      const property = self.value;
      writePropertyDefinitionLeft(property, f);
      return false;
    }
  }
}

function assignmentLikeWriteOperator(self: AssignmentLike, f: Pinned<IrFormatterFormatter>): void {
  switch (self.kind) {
    case AssignmentLikeKind.AssignmentExpression: {
      const assignment = self.value;
      const op = assignment.assignOp();
      if (op !== undefined && op === null) {
        write(f, " =");
        return;
      }
      if (op !== undefined) {
        write(f, space(), assignOpText(op));
        return;
      }
      return;
    }
    case AssignmentLikeKind.ObjectProperty:
    case AssignmentLikeKind.BindingProperty:
      write(f, ":");
      return;
    case AssignmentLikeKind.VariableDeclarator:
    case AssignmentLikeKind.PropertyDefinition:
    case AssignmentLikeKind.AccessorProperty:
      write(f, " =");
      return;
  }
}

/**
 * `right` is `AssignmentLike.get_right_expression`.
 * `fluidGroupId` is, in the fluid layout, the id of the group with the line break after the operator.
 */
function assignmentLikeWriteRight(
  self: AssignmentLike,
  right: Expr | null,
  f: Pinned<IrFormatterFormatter>,
  layout: AssignmentLikeLayout,
  fluidGroupId: GroupId | null,
): void {
  if (self.kind === AssignmentLikeKind.BindingProperty) {
    const property = self.value;
    formatBindingPropertyValueFmt(property, f);
    return;
  }
  if (right !== null) {
    const holds =
      f.options().experimentalTernaries &&
      right.tag() === ExprTag.Cond &&
      layout !== AssignmentLikeLayout.BreakAfterOperator &&
      self.kind !== AssignmentLikeKind.AccessorProperty;
    if (holds && !isCastTarget(right, f) && (f.isQuiet() || !f.comments().isIgnored(exprAsAstNodes(right)))) {
      // Prettier's `isOnSameLineAsAssignment`.
      // The conditional prints its own indentation, so its comments go outside it.
      if (!f.isQuiet()) formatLeadingCommentsFmt(leadingComments(exprAsAstNodes(right)), f);
      if (shouldBreak(right, f)) {
        indent(right).fmt(f);
        return;
      }
      // After the line break that follows the operator, Prettier's `softline` is a second
      // one.
      const lineBreak = (f2: Pinned<IrFormatterFormatter>): void => {
        if (fluidGroupId !== null) {
          write(
            f2,
            ifGroupBreaks(softEmptyLine()).withWithGroupId(fluidGroupId),
            ifGroupFitsOnLine(softLineBreak()).withWithGroupId(fluidGroupId),
          );
          return;
        }
        if (fluidGroupId === null && (layout as AssignmentLikeLayout) === AssignmentLikeLayout.ChainTail) {
          // The chain is broken if this group is.
          softEmptyLine().fmt(f2);
          return;
        }
        softLineBreak().fmt(f2);
      };
      inGroup(f, () => {
        inIndent(f, () => {
          lineBreak(f);
          write(f, right);
        });
      });
      return;
    }
  }
  if (right !== null && right.tag() === ExprTag.Fn && !isCastTarget(right, f)) {
    withAssignmentLayout(right, layout).fmt(f);
    return;
  }
  if (right !== null) exprFmt(right, f);
}

/**
 * Prettier's `chooseLayout`.
 *
 * `rightExpression` is `AssignmentLike.get_right_expression`.
 */
function assignmentLikeLayout(
  self: AssignmentLike,
  rightExpression: Expr | null,
  isLeftShort: boolean,
  leftMayBreak: boolean,
  f: Pinned<IrFormatterFormatter>,
): AssignmentLikeLayout {
  // Prettier then sees a `ParenthesizedExpression` on the right side, whatever is inside.
  const isTypeCast = rightExpression !== null && isCastTarget(rightExpression, f);
  if (rightExpression !== null) {
    const layout = assignmentLikeChainFormattingLayout(self, rightExpression, isTypeCast, f);
    if (layout !== null) return layout;
    // `a = b = c = d`
    if (
      rightExpression.tag() === ExprTag.Assign &&
      !isTypeCast &&
      exprAsAstNodes(rightExpression).kind === AstNodesKind.AssignmentExpression
    ) {
      const value = rightExpression.right();
      if (value !== null && value.tag() === ExprTag.Assign && !isCastTarget(value, f)) return AssignmentLikeLayout.BreakAfterOperator;
    }
    if (hasLeadingCommentThatBreaksAfterOperator(rightExpression, f) || !assignmentLikeCommentsAfterOperator(self, f).isEmpty())
      return AssignmentLikeLayout.BreakAfterOperator;
    if (rightExpression.tag() === ExprTag.Call && !isTypeCast) {
      const astNodes = exprAsAstNodes(rightExpression);
      if (astNodes.kind === AstNodesKind.CallExpression) {
        const call = astNodes.value;
        const callee = call.callee();
        if (callee !== null && callee.tag() === ExprTag.Ident && isText(callee.text(), "require"))
          return AssignmentLikeLayout.NeverBreakAfterOperator;
      }
    }
  }
  // A pattern property's right side isn't an expression.
  if (self.kind === AssignmentLikeKind.BindingProperty) {
    const property = self.value;
    if (!f.isQuiet()) {
      const value: AstNodes =
        property.default() !== null
          ? { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatProp, value: property } }
          : patAsAstNodes(property.value());
      const iterator = pinned(f.comments().ofNode(value).leading.iter());
      let found: boolean = false;
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        if (comment.hasNewlineAfter() || commentIsIndentableBlock(comment)) {
          found = true;
          break;
        }
      }
      if (found) return AssignmentLikeLayout.BreakAfterOperator;
    }
  }
  if (assignmentLikeShouldBreakLeftHandSide(self, leftMayBreak && !isTypeCast)) return AssignmentLikeLayout.BreakLeftHandSide;
  if (!isTypeCast && rightExpression !== null && shouldBreakAfterOperator(rightExpression, isLeftShort, f))
    return AssignmentLikeLayout.BreakAfterOperator;
  if (!leftMayBreak) {
    let holds = isLeftShort;
    if (!holds) {
      if (rightExpression !== null) {
        let holds2 = !isTypeCast;
        if (holds2) {
          switch (rightExpression.tag()) {
            case ExprTag.Class:
            case ExprTag.Template:
            case ExprTag.TaggedTemplate:
            case ExprTag.True:
            case ExprTag.False:
            case ExprTag.Number:
              holds2 = true;
              break;
            default:
              holds2 = false;
          }
        }
        holds = holds2;
      } else {
        holds = false;
      }
    }
    if (holds) return AssignmentLikeLayout.NeverBreakAfterOperator;
  }
  return AssignmentLikeLayout.Fluid;
}

function assignmentLikeGetRightExpression(self: AssignmentLike): Expr | null {
  switch (self.kind) {
    case AssignmentLikeKind.VariableDeclarator:
      return self.value.init();
    case AssignmentLikeKind.AssignmentExpression:
      return self.value.right();
    case AssignmentLikeKind.ObjectProperty:
      return self.value.value();
    case AssignmentLikeKind.PropertyDefinition:
      return self.value.init();
    case AssignmentLikeKind.AccessorProperty:
      return self.value.init();
    case AssignmentLikeKind.BindingProperty:
      return null;
  }
}

/** No operator and no right side: `let a`, `{ a }`. */
function assignmentLikeHasOnlyLeftHandSide(self: AssignmentLike): boolean {
  switch (self.kind) {
    case AssignmentLikeKind.AssignmentExpression:
      return false;
    case AssignmentLikeKind.VariableDeclarator: {
      const declarator = self.value;
      return declarator.init() === null;
    }
    case AssignmentLikeKind.PropertyDefinition: {
      const property = self.value;
      return property.init() === null;
    }
    case AssignmentLikeKind.AccessorProperty: {
      const property = self.value;
      return property.init() === null;
    }
    case AssignmentLikeKind.BindingProperty:
      // The value of `{ a = 1 }` includes the name.
      return self.value.isShorthand();
    case AssignmentLikeKind.ObjectProperty: {
      const property = self.value;
      return property.kind() === PropKind.Shorthand;
    }
  }
}

/**
 * Prettier's `isAssignment` chains: `a = b = c`.
 *
 * `isTypeCast` means `rightExpression` is in a type cast's parentheses.
 */
function assignmentLikeChainFormattingLayout(
  self: AssignmentLike,
  rightExpression: Expr,
  isTypeCast: boolean,
  f: Pinned<IrFormatterFormatter>,
): AssignmentLikeLayout | null {
  if (self.kind !== AssignmentLikeKind.AssignmentExpression) return null;
  const assignment = self.value;
  if (isCastTarget(assignment, f)) return null;
  // Anything else is in neither a declarator nor an assignment.
  const assignmentParent = assignment.parent();
  if (assignmentParent.kind !== NodeKind.VarDecl) {
    if (assignmentParent.kind !== NodeKind.Expr || assignmentParent.value.tag() !== ExprTag.Assign) return null;
  }
  const rightIsTail = isTypeCast || rightExpression.tag() !== ExprTag.Assign;
  const parent = exprAstParent(assignment);
  if (parent.kind === AstNodesKind.VariableDeclarator) {
    if (rightIsTail) return null;
  } else if (parent.kind === AstNodesKind.AssignmentExpression) {
    if (rightIsTail) {
      const astNodes = astNodesParent(parent);
      if (!!(astNodes.kind === AstNodesKind.ExpressionStatement && !expressionStatementIsArrowFunctionBody(astNodes.value))) return null;
    }
  } else {
    return null;
  }
  if (!rightIsTail) return AssignmentLikeLayout.Chain;
  let isArrowChain = !isTypeCast;
  if (isArrowChain) {
    const arrow = exprArrowFunction(rightExpression);
    if (arrow !== null) {
      const body = arrow.body();
      isArrowChain = body.kind === FnBodyKind.Expr && exprArrowFunction(body.value) !== null && !isCastTarget(body.value, f);
    } else {
      isArrowChain = false;
    }
  }
  return isArrowChain ? AssignmentLikeLayout.ChainTailArrowFunction : AssignmentLikeLayout.ChainTail;
}

function assignmentLikeShouldBreakLeftHandSide(self: AssignmentLike, leftMayBreak: boolean): boolean {
  if (assignmentLikeIsComplexDestructuring(self)) return true;
  if (self.kind !== AssignmentLikeKind.VariableDeclarator) return false;
  const declarator = self.value;
  const ty = declarator.ty();
  return (
    (ty !== null && isComplexTypeAnnotation(ty)) || (leftMayBreak && isSomeAnd(declarator.init(), init => exprArrowFunction(init) !== null))
  );
}

/**
 * Prettier's `isComplexDestructuringTarget`: an object pattern with more than two properties,
 * one of which has a value or a default.
 */
function assignmentLikeIsComplexDestructuring(self: AssignmentLike): boolean {
  switch (self.kind) {
    case AssignmentLikeKind.VariableDeclarator: {
      const declarator = self.value;
      if (declarator.pat().tag() !== PatTag.Object) return false;
      const declarator2 = self.value;
      const kind = declarator2.pat().kind();
      if (kind.kind === PatKindTag.Object) {
        const props = kind.value;
        return (
          props.getLen(PatProp) > 2 &&
          props.some(PatProp, property => !property.isRest() && (!property.isShorthand() || property.default() !== null))
        );
      }
      return false;
    }
    case AssignmentLikeKind.AssignmentExpression: {
      const assignment = self.value;
      const left = assignment.left();
      const expr = left !== null && left.tag() === ExprTag.Object && left.isAssignmentTarget() ? left : null;
      const exprKind = expr !== null ? expr.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Object) {
        const props = exprKind.value;
        if (!(props.getLen(Prop) > 2)) return false;
        const found = props.some(Prop, property => {
          const kind = property.kind();
          if (kind === PropKind.Spread) return false;
          if (kind === PropKind.Shorthand) {
            const expr = property.value();
            return expr !== null && expr.tag() === ExprTag.Assign;
          }
          return true;
        });
        return found;
      }
      return false;
    }
    default:
      return false;
  }
}

/** Something to format, paired with a span it doesn't know itself. */
export class WithSpan implements Value {
  constructor(readonly first: FormatTypeArguments) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    this.first.fmt(f);
  }
}

/** `a = /** @type {T} * / (⏎/**⏎ * comment⏎ * /⏎b)`: oxfmt looks at all comments before `b`. */
function blockCommentInParenthesesOfCastBreaks(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * True if a leading comment of `right`, an assignment's right side, ends its line, or is a block comment whose lines
 * all start with `*`. The right side then starts on its own line.
 */
function hasLeadingCommentThatBreaksAfterOperator(right: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  if (hasLeadingOwnLineComment(right, f)) return true;
  const iterator = pinned(commentsOfOutermostNode(right, f).leading.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (commentIsIndentableBlock(next)) {
      found = true;
      break;
    }
  }
  if (found) return true;
  if (!(blockCommentInParenthesesOfCastBreaks(f) && isCastTarget(right, f))) return false;
  const ofNode = pinned(f.comments().ofNode(exprAsChainElement(right)).leading.iter());
  let found2: boolean = false;
  for (let next = ofNode.next(); next !== null; next = ofNode.next()) {
    if (commentIsIndentableBlock(next)) {
      found2 = true;
      break;
    }
  }
  return found2;
}

/** Prettier's `shouldBreakAfterOperator`. */
function shouldBreakAfterOperator(right: Expr, isLeftShort: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  // `null` if it's neither a binary nor a logical expression.
  const tag = right.tag();
  switch (tag) {
    case ExprTag.Binary: {
      const f2 = (e: Expr): boolean | null => {
        const binaryOp = e.binaryOp();
        if (binaryOp === null) return null;
        if (binaryOp === BinOp.Comma) return null;
        if (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish) {
          return BinaryLikeExpression.new(e)?.shouldInlineLogicalExpression(f) !== true;
        }
        return true;
      };
      return f2(right) ?? true;
    }
    case ExprTag.Cond: {
      if (f.options().experimentalTernaries) {
        const kind = right.kind();
        if (kind.kind === ExprKindTag.Cond) {
          const { yes, no } = kind;
          if (yes.tag() === ExprTag.Cond || no.tag() === ExprTag.Cond) return true;
        }
        // `/** @type {T} */ (a || b) ? c : d`: the test is in parentheses.
        return false;
      }
      const expr = exprTest(right);
      if (expr !== null && isCastTarget(expr, f)) return false;
      const rightTest = exprTest(right);
      let x: boolean | null;
      if (rightTest !== null) {
        const f2 = (e: Expr): boolean | null => {
          const binaryOp = e.binaryOp();
          if (binaryOp === null) return null;
          if (binaryOp === BinOp.Comma) return null;
          if (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish) {
            return BinaryLikeExpression.new(e)?.shouldInlineLogicalExpression(f) !== true;
          }
          return true;
        };
        x = f2(rightTest);
      } else {
        x = null;
      }
      return x ?? false;
    }
    case ExprTag.Class: {
      const class_ = right.asClass();
      if (class_ === null) return false;
      const iterator = class_.modifiers().iter();
      let found: Expr | null = null;
      for (const modifier of class_.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        found = decorator;
        break;
      }
      return found !== null;
    }
  }
  if (isLeftShort) return false;
  const innerExpression = getInnermostExpression(right, f);
  return (
    (innerExpression.tag() === ExprTag.String && !isCastTarget(innerExpression, f)) ||
    isPoorlyBreakableMemberOrCallChain(innerExpression, f)
  );
}

/** The `a()` in `void !!(await a())`. */
function getInnermostExpression(current: Expr, f: Pinned<IrFormatterFormatter>): Expr {
  for (;;) {
    const tag = current.tag();
    let inner: Expr | null;
    matched: {
      if (isCastTarget(current, f)) {
        inner = null;
        break matched;
      }
      switch (tag) {
        case ExprTag.Unary: {
          const unOp = current.unaryOp();
          if (unOp !== null && unOpIsUpdate(unOp)) {
            inner = null;
            break matched;
          }
          inner = exprArgument(current);
          break matched;
        }
        case ExprTag.Await:
        case ExprTag.Yield:
          inner = exprArgument(current);
          break matched;
        case ExprTag.NonNull:
          if (!current.isChainRoot()) {
            // All of `a?.b!` is a `ChainExpression`.
            inner = exprExpression(current);
            break matched;
          }
          break;
      }
      inner = null;
    }
    if (inner !== null) current = inner;
    else return current;
  }
}

export function assignmentLikeFmt(self: AssignmentLike, f: Pinned<IrFormatterFormatter>): void {
  if (assignmentLikeHasOnlyLeftHandSide(self)) {
    assignmentLikeWriteLeft(self, f);
    return;
  }
  const rightExpression = assignmentLikeGetRightExpression(self);
  const name = assignmentLikeNameOnTheLeft(self, f);
  if (name !== null) {
    const [name2, isShort] = name;
    const layout = assignmentLikeLayout(self, rightExpression, isShort, false, f);
    const content = (f2: Pinned<IrFormatterFormatter>): void => {
      nameOnTheLeftFmt(name2, f2);
      assignmentLikeWriteOperator(self, f2);
      assignmentLikeWriteAfterOperator(self, rightExpression, layout, f2);
    };
    if (assignmentLikeLayoutHasGroupAroundIt(layout, true)) {
      inGroup(f, content);
      return;
    }
    content(f);
    return;
  }
  // Whether there's a group around everything, and one around the left side, depends on the layout, which depends
  // on the left side's output.
  const outerGroup = f.reserveTag();
  const leftGroup = f.reserveTag();
  const isLeftShort = assignmentLikeWriteLeft(self, f);
  const all = f.elements();
  const from = leftGroup + 1;
  const left: Lasting<FormatElement[]> = from <= all.length ? subarray(all, from) : [];
  const isLeftText = left.length <= 12 && left.every(x => isTextOnOneLine(x));
  const leftMayBreak = !isLeftText && f.elementsFrom(leftGroup + 1).mayDirectlyBreak(f.options().flavor);
  const commentsAfterOperator = assignmentLikeCommentsAfterOperator(self, f);
  const hasLineCommentOnOperatorLine =
    !commentsAfterOperator.isEmpty() ||
    (!f.isQuiet() && commentsStayAroundOperator(f) && f.comments().hasPrintedLineCommentAfter(assignmentLikeLeftEnd(self, f)));
  const rightExpressionLayout = assignmentLikeLayout(self, rightExpression, isLeftShort, leftMayBreak, f);
  const layout =
    (rightExpressionLayout === AssignmentLikeLayout.Fluid || rightExpressionLayout === AssignmentLikeLayout.NeverBreakAfterOperator) &&
    hasLineCommentOnOperatorLine &&
    !(rightExpression !== null && isRequireCall(rightExpression))
      ? AssignmentLikeLayout.BreakAfterOperator
      : rightExpressionLayout;
  // A group of text at the start of a group makes no difference: see `Formatter.isAtStartOfGroup`.
  if (layout !== AssignmentLikeLayout.BreakLeftHandSide && !(isLeftText && assignmentLikeLayoutHasGroupAroundIt(layout, false)))
    f.groupFrom(leftGroup, false);
  assignmentLikeWriteOperator(self, f);
  formatTrailingCommentsFmt(asTrailingComments(commentsAfterOperator), f);
  // Without its own group, the line break follows the outer group, which the line comment breaks.
  const followsLineComment = hasLineCommentOnOperatorLine && layout === AssignmentLikeLayout.BreakAfterOperator;
  if (followsLineComment) {
    const right = (f2: Pinned<IrFormatterFormatter>): void => {
      assignmentLikeWriteRight(self, rightExpression, f2, layout, null);
    };
    inSoftLineIndentOrSpace(f, right);
  } else {
    assignmentLikeWriteAfterOperator(self, rightExpression, layout, f);
  }
  if (followsLineComment || assignmentLikeLayoutHasGroupAroundIt(layout, isLeftText)) f.groupFrom(outerGroup, false);
}

/** `require("a")` */
function isRequireCall(e: Expr): boolean {
  if (e.tag() !== ExprTag.Call) return false;
  const astNodes = exprAsAstNodes(e);
  if (astNodes.kind === AstNodesKind.CallExpression) {
    const call = astNodes.value;
    const callee = call.callee();
    if (callee !== null && callee.tag() === ExprTag.Ident && isText(callee.text(), "require")) return true;
  }
  return false;
}

function assignmentLikeNode(self: AssignmentLike): AstNodes {
  switch (self.kind) {
    case AssignmentLikeKind.VariableDeclarator: {
      const declarator = self.value;
      return { kind: AstNodesKind.VariableDeclarator, value: declarator };
    }
    case AssignmentLikeKind.AssignmentExpression: {
      const assignment = self.value;
      return exprAsAstNodes(assignment);
    }
    case AssignmentLikeKind.ObjectProperty: {
      const property = self.value;
      return propAsAstNodes(property);
    }
    case AssignmentLikeKind.BindingProperty: {
      const property = self.value;
      return { kind: AstNodesKind.BindingProperty, value: property };
    }
    case AssignmentLikeKind.PropertyDefinition: {
      const member = self.value;
      return memberAsAstNodes(member);
    }
    case AssignmentLikeKind.AccessorProperty: {
      const member = self.value;
      return memberAsAstNodes(member);
    }
  }
}

/** See `commentsStayAroundOperator`. */
function assignmentLikeCommentsAfterOperator(self: AssignmentLike, f: Pinned<IrFormatterFormatter>): CommentList {
  if (!f.isQuiet() && commentsStayAroundOperator(f)) return f.comments().ofNode(assignmentLikeNode(self)).dangling;
  return CommentList.empty();
}

/** The end of the left side. */
function assignmentLikeLeftEnd(self: AssignmentLike, f: Pinned<IrFormatterFormatter>): u32 {
  switch (self.kind) {
    case AssignmentLikeKind.VariableDeclarator: {
      const declarator = self.value;
      const ty = declarator.ty();
      return ty !== null ? ty.span().end : declarator.pat().span().end;
    }
    case AssignmentLikeKind.AssignmentExpression: {
      const assignment = self.value;
      const left = assignment.left();
      return left !== null ? left.span().end : 0;
    }
    case AssignmentLikeKind.ObjectProperty: {
      const property = self.value;
      const key = property.key();
      return key !== null ? key.span(f.file()).end : 0;
    }
    case AssignmentLikeKind.BindingProperty: {
      const property = self.value;
      const key = property.key();
      return key !== null ? key.span(f.file()).end : 0;
    }
    case AssignmentLikeKind.PropertyDefinition: {
      const member = self.value;
      const ty = member.ty();
      if (ty !== null) return ty.span().end;
      const key = member.key();
      return key !== null ? key.span(f.file()).end : 0;
    }
    case AssignmentLikeKind.AccessorProperty: {
      const member = self.value;
      const ty = member.ty();
      if (ty !== null) return ty.span().end;
      const key = member.key();
      return key !== null ? key.span(f.file()).end : 0;
    }
  }
}

/** True if `element` is text without a line break, or a space. */
function isTextOnOneLine(element: FormatElement): boolean {
  if (element.kind === FormatElementKind.Token || element.kind === FormatElementKind.Space) return true;
  if (element.kind === FormatElementKind.SourceText || element.kind === FormatElementKind.OwnedText) {
    const text = element.value;
    return !textWidthIsMultiline(text.width);
  }
  return false;
}

/** True if there's a group around the assignment. `isLeftText` means the left side is only text on one line. */
function assignmentLikeLayoutHasGroupAroundIt(self: AssignmentLikeLayout, isLeftText: boolean): boolean {
  "use inline";
  // Everything that can break is in the group after the operator, which fits if and only if a group around
  // the text and it fits.
  if (
    self === AssignmentLikeLayout.Chain ||
    self === AssignmentLikeLayout.ChainTail ||
    self === AssignmentLikeLayout.ChainTailArrowFunction
  )
    return false;
  if (self === AssignmentLikeLayout.BreakAfterOperator) return !isLeftText;
  return true;
}

/** `rightExpression` is `AssignmentLike.get_right_expression`. */
function assignmentLikeWriteAfterOperator(
  self: AssignmentLike,
  rightExpression: Expr | null,
  layout: AssignmentLikeLayout,
  f: Pinned<IrFormatterFormatter>,
): void {
  const right = (f2: Pinned<IrFormatterFormatter>): void => {
    assignmentLikeWriteRight(self, rightExpression, f2, layout, null);
  };
  // The chain starts with a line break.
  switch (layout) {
    case AssignmentLikeLayout.Fluid: {
      const groupId = f.groupId("assignment_like");
      const right = (f2: Pinned<IrFormatterFormatter>): void => {
        assignmentLikeWriteRight(self, rightExpression, f2, layout, groupId);
      };
      write(f, group(indent(softLineBreakOrSpace())).withGroupId(groupId), lineSuffixBoundary());
      inIndentIfGroupBreaks(f, right, groupId);
      return;
    }
    case AssignmentLikeLayout.BreakAfterOperator:
      {
        inGroup(f, () => {
          inSoftLineIndentOrSpace(f, right);
        });
      }
      return;
    case AssignmentLikeLayout.NeverBreakAfterOperator:
      {
        write(f, space());
        right(f);
      }
      return;
    case AssignmentLikeLayout.ChainTailArrowFunction:
      right(f);
      return;
    case AssignmentLikeLayout.BreakLeftHandSide:
      {
        write(f, space());
        inGroup(f, right);
      }
      return;
    case AssignmentLikeLayout.Chain:
      {
        write(f, softLineBreakOrSpace());
        right(f);
      }
      return;
    default:
      {
        inSoftLineIndentOrSpace(f, right);
      }
      return;
  }
}

/** `expression`, which gets the layout passed down if it's an arrow function. */
function withAssignmentLayout(expression: Expr, layout: AssignmentLikeLayout | null): FormatExpr {
  const func = exprArrowFunction(expression);
  const options: ExprOptions =
    func !== null
      ? { kind: ExprOptionsKind.Arrow, value: new FormatJsArrowFunctionExpressionOptions(layout, null, FunctionCacheMode.NoCache) }
      : { kind: ExprOptionsKind.None };
  return FormatExpr.withOptions(expression, options);
}

/**
 * Prettier's `isPoorlyBreakableMemberOrCallChain`: a chain that starts with a name or `this`, and
 * has no calls, or only calls with no argument or one short argument.
 */
function isPoorlyBreakableMemberOrCallChain(expression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const tag = expression.tag();
  if (!(tag === ExprTag.Call || tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.NonNull)) return false;
  const threshold = Math.trunc(f.options().lineWidth / 4);
  let isChain: boolean = false;
  const callExpressions = pinned(new Vec<Expr>(64));
  let current = expression;
  outer: for (;;) {
    // Prettier sees a `ParenthesizedExpression`.
    if (isCastTarget(current, f)) return false;
    const tag = current.tag();
    let next: Expr | null;
    switch (tag) {
      case ExprTag.NonNull:
        next = current.operand();
        break;
      case ExprTag.Call: {
        // One call that can break is enough, and most can.
        const call = current.asCall();
        const arguments_ = call !== null ? call.args() : null;
        const expr: [usize, Expr | null] | null = arguments_ !== null ? [arguments_.getLen(Expr), arguments_.first(Expr)] : null;
        if (!(expr !== null && (expr[0] === 0 || expr[1] === null))) {
          done2: {
            if (expr !== null && expr[0] === 1 && expr[1] !== null) {
              const argument = expr[1];
              if (argument.tag() !== ExprTag.Spread && isShortArgument(argument, threshold, f)) break done2;
            }
            return false;
          }
        }
        isChain = true;
        callExpressions.push(current);
        next = current.callee();
        break;
      }
      case ExprTag.Dot:
      case ExprTag.Index:
        isChain = true;
        next = current.object();
        break;
      case ExprTag.Ident:
      case ExprTag.This:
        break outer;
      default:
        next = null;
    }
    if (next !== null) current = next;
    else return false;
  }
  if (!isChain) return false;
  if (callExpressions.length === 0) return true;
  const firstCall = callExpressions.room[0];
  if (commentInCallChainMakesItBreakable(f) && f.comments().hasCommentInSpan(firstCall.span())) return false;
  for (const callExpression of callExpressions.all()) {
    const call = callExpression.asCallLike();
    if (call === null) continue;
    if (isComplexTypeArguments(callExpression, call.typeArgs(), f)) return false;
  }
  // Prettier's `printCallExpression`: only a call of a member can be a member chain. Every call is checked: in
  // `a.b().c()()` that catches the second from the right.
  const checkedCalls: Lasting<Expr[]> = onlyLastCallCanBeMemberChain(f)
    ? 1 <= callExpressions.length
      ? subarray(callExpressions.room, 0, 1)
      : []
    : callExpressions.all();
  let found: boolean = false;
  for (const checkedCall of checkedCalls) {
    const callee = checkedCall.callee();
    if (callee !== null) {
      const astNodes = exprAsAstNodes(callee);
      if (
        (astNodes.kind === AstNodesKind.StaticMemberExpression ||
          astNodes.kind === AstNodesKind.ComputedMemberExpression ||
          astNodes.kind === AstNodesKind.PrivateFieldExpression ||
          (astNodes.kind === AstNodesKind.CallExpression && onlyLastCallCanBeMemberChain(f))) &&
        isMemberCallChain(checkedCall, f)
      ) {
        found = true;
        break;
      }
    }
  }
  return !found;
}

/**
 * `a = await b.c("d")!.e("f")!.g("h")!.i!()`: oxfmt only checks if the last call is a member chain, which a call of
 * `x!` isn't, so it breaks the line after the `=`. A call of a call is one: `a = b.c().d()(e)`.
 */
function onlyLastCallCanBeMemberChain(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * In oxfmt a chain with a comment anywhere in it isn't poorly breakable. Prettier only looks at the comments around a
 * lone argument.
 */
function commentInCallChainMakesItBreakable(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** Prettier's `isShortCallArgument`/`isLoneShortArgument`. */
export function isShortArgument(argument: Expr, threshold: u32, f: Pinned<IrFormatterFormatter>): boolean {
  if (!f.isQuiet() && hasComments(argument, f)) return false;
  let node = exprAsAstNodes(argument);
  while (node.kind === AstNodesKind.UnaryExpression) {
    const operand = exprArgument(argument);
    if (operand !== null && !(!f.isQuiet() && hasComments(operand, f))) {
      const next = exprAsAstNodes(operand);
      argument = operand;
      node = next;
    } else {
      return false;
    }
  }
  // Prettier uses a JavaScript string's `length`, oxfmt a Rust string's.
  const isOxfmt = flavorIsOxfmt(f.options().flavor);
  switch ((node as AstNodes).kind) {
    case AstNodesKind.IdentifierReference: {
      const text = argument.text();
      return (isOxfmt ? text.length : wtf8LenUtf16(text)) <= threshold;
    }
    case AstNodesKind.RegExpLiteral: {
      const kind = argument.kind();
      if (kind.kind === ExprKindTag.Regex) {
        const regex = kind.value;
        const text = regex.pattern();
        if ((isOxfmt ? text.length : wtf8LenUtf16(text)) <= threshold) return true;
      }
      return false;
    }
    case AstNodesKind.StringLiteral: {
      const text = FormatLiteralStringToken.new(argument.text(), false, StringLiteralParentKind.Expression).cleanText(f);
      if (isOxfmt) return text.width() <= threshold;
      const text2 = cowDeref_U8s(text.text);
      return (isOxfmt ? text2.length : wtf8LenUtf16(text2)) <= threshold;
    }
    case AstNodesKind.TemplateLiteral: {
      const kind = argument.kind();
      if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        const raw = template.raw(0);
        if (
          template.quasiCount() === 1 &&
          (isOxfmt ? raw.length : wtf8LenUtf16(raw)) <= threshold &&
          indexOfAny(raw, letters("\r\n")) === null
        )
          return true;
      }
      return false;
    }
    case AstNodesKind.CallExpression: {
      const call = argument.asCallLike();
      if (call === null) return false;
      const callee = call.callee();
      const holds = call.args().isEmpty(Expr) && callee.kind().kind === ExprKindTag.Ident;
      return holds && holdsFor(callee.text(), text => (isOxfmt ? text.length : wtf8LenUtf16(text)) <= Math.max(threshold - 2, 0));
    }
    case AstNodesKind.ThisExpression:
    case AstNodesKind.NullLiteral:
    case AstNodesKind.BigIntLiteral:
    case AstNodesKind.BooleanLiteral:
    case AstNodesKind.NumericLiteral:
      return true;
    default:
      return false;
  }
}

/** Prettier's `isComplexTypeArguments`, for the type arguments of the call `owner`. */
function isComplexTypeArguments(owner: Expr, params: List<TypeNode>, f: Pinned<IrFormatterFormatter>): boolean {
  const span = params.angleBracketsSpan();
  if (span === null) return false;
  if (params.getLen(TypeNode) > 1) return true;
  const param = params.first(TypeNode);
  if (param !== null) {
    const kind = param.kind();
    if (kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection || kind.kind === TypeKindTag.Object) return true;
  }
  return f.speculateWillBreak(new WithSpan(typeArguments(params, { kind: NodeKind.Expr, value: owner })));
}

/** Prettier's `isComplexTypeAnnotation`: `A<B<C>, D>`. */
function isComplexTypeAnnotation(ty: TypeNode): boolean {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Ref) return false;
  const args = kind.args;
  if (!(args.getLen(TypeNode) > 1)) return false;
  const found = args.some(TypeNode, argument => {
    const kind = argument.kind();
    return kind.kind === TypeKindTag.Cond ? true : kind.kind === TypeKindTag.Ref ? !kind.args.isEmpty(TypeNode) : false;
  });
  return found;
}
