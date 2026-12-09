"use on demand";
"use among threads";
import { cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, subarray } from "dough";
import {
  type BlockIndent,
  type FormatWith,
  type IfGroupBreaks,
  type Line,
  type Space,
  blockIndent,
  emptyLine,
  formatWith,
  group,
  hardLineBreak,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inBlockIndent,
  inGroup,
  inIndent,
  indent as buildersIndent,
  softBlockIndent,
  softLineBreak,
  softLineBreakOrSpace,
  softLineIndentOrSpace,
  sourceText,
  space,
  writeWith,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, type Memoized, memoized, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAstParent, memberAsAstNodes, paramAsAstNodes } from "../ast-nodes.ts";
import { Marker } from "../attach/index.ts";
import { FormatSeparatedIter, FormatSeparatedOptions } from "../builders.ts";
import { CommentList } from "../comments.ts";
import {
  FormatTypeAnnotation,
  exprFmt,
  formatName,
  formatNode,
  identifier,
  ignoredNodeTerminatorFollowsSemi,
  nameWithoutComments,
} from "../format.ts";
import { needsParentheses } from "../parentheses/expression.ts";
import { FormatDecorators } from "./decorators.ts";
import { writeClass as printFlowWriteClass, writeObjectTypeMember } from "./flow.ts";
import { FormatFunctionBody, writeParametersAndReturnType } from "./function.ts";
import { writeAccessorKeyword } from "./function-type.ts";
import { FormatFormalParameters } from "./parameters.ts";
import { FormatStatements } from "./program.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { writeTsSignature } from "./ts-types.ts";
import {
  type FormatTSTypeParameters,
  FormatTSTypeParametersOptions,
  typeArguments,
  typeParameters as printTypeParametersTypeParameters,
} from "./type-parameters.ts";
import { sourceTextByteAt, sourceTextLinesAfter, sourceTextTextFor } from "../source-text.ts";
import {
  DanglingIndentMode,
  type FormatDanglingComments,
  FormatDanglingCommentsKind,
  type FormatTrailingComments,
  asLeadingComments,
  asTrailingComments,
  danglingComments,
  formatDanglingCommentsFmt,
  formatDanglingCommentsWithBlockIndent,
  formatLeadingCommentsFmt,
  formatTrailingCommentsFmt,
  leadingComments as triviaLeadingComments,
  trailingComments,
} from "../trivia.ts";
import { AssignmentLikeKind, assignmentLikeFmt } from "../utils/assignment-like.ts";
import { FormatNodeWithoutTrailingComments, FormatNodeWithoutTrailingComments2 } from "../utils/index.ts";
import { formatComputedOrPropertyKey, keyRequiresQuotes } from "../utils/object.ts";
import { writeSpaceBeforeBody } from "../utils/statement-body.ts";
import { FormatLiteralStringToken, StringLiteralParentKind } from "../utils/string.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import { commentsOfExpression, hasCommentsThatCount, isChainExpressionWithoutComments } from "../utils/typecast.ts";
import {
  FormatTrailingCommas,
  QuoteProperties,
  Semicolons,
  TrailingSeparator,
  flavorIsOxfmt,
  formatTrailingCommasTrailingSeparator,
  quotePropertiesIsConsistent,
  quoteStyleAsStr,
  semicolonsIsAsNeeded,
} from "../../options.ts";
import { isPreviousLineEmpty } from "../../text.ts";
import { withoutSemicolon } from "../../../lint/ast/comments.ts";
import { type Class, type Func, KeyKindTag, Member, Modifier, Param, TypeParam } from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import { Stmt, StmtTag } from "../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  type Flags,
  MemberKind,
} from "../../../sema/hir.ts";

const NEEDS_SEMICOLON_TABLE: Lasting<u32[]> = [FLAGS_STATIC, FLAGS_PUBLIC, FLAGS_PROTECTED, FLAGS_PRIVATE, FLAGS_READONLY];

function hasModifier(member: Member, flag: Flags): boolean {
  return member.modifiers().some(Modifier, modifier => modifier.flag() === flag);
}

/** The `{ .. }` of a class. Prettier's `printClassBody`. */
function writeClassBody(class_: Class, f: Pinned<IrFormatterFormatter>): void {
  if (class_.members().isEmpty(Member)) {
    const comments = formatDanglingCommentsWithBlockIndent(danglingComments({ kind: AstNodesKind.ClassBody, value: class_ }));
    write(f, "{", comments, "}");
    return;
  }
  const isConsistent = quotePropertiesIsConsistent(f.options().quoteProperties);
  if (isConsistent) {
    let found: boolean = false;
    for (const member of class_.members().each(Member)) {
      const kind = member.kind();
      if (kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
        const key = member.key();
        if (key !== null && keyRequiresQuotes(key, memberAsAstNodes(member), f)) {
          found = true;
          break;
        }
      }
    }
    f.context.pushQuoteNeeded(found);
  }
  const members = (f2: Pinned<IrFormatterFormatter>): void => {
    let iter = class_.members().collect(Member).all();
    let isFirst: boolean = true;
    for (;;) {
      const left = iter;
      if (left.length > 0) iter = subarray(left, 1);
      if (left.length === 0) break;
      const element = left[0];
      if (isFirst) isFirst = false;
      else if (!isFirst && hasEmptyLineBefore(element, f2)) emptyLine().fmt(f2);
      else hardLineBreak().fmt(f2);
      const nextElement = iter.length > 0 ? iter[0] : null;
      new FormatClassElementWithSemicolon(element, nextElement).fmt(f2);
    }
  };
  write(f, "{");
  inBlockIndent(f, members);
  write(f, "}");
  if (isConsistent) f.context.popQuoteNeeded();
}

/** True if there's an empty line between `element` and the member before it. */
function hasEmptyLineBefore(element: Member, f: Pinned<IrFormatterFormatter>): boolean {
  const span = element.span();
  // `a() {}⏎// comment⏎;⏎⏎b() {}`: the comment leads `b`, and the empty line is after the comment.
  const hasComments = !f.isQuiet() && f.comments().isOwner({ kind: NodeKind.Member, value: element });
  if (hasComments) {
    const ofNode = f.comments().ofNode(memberAsAstNodes(element)).leading.first();
    const commentBeforeStraySemicolon = ofNode !== null && ofNode.nextTokenStart() !== span.start ? ofNode : null;
    if (commentBeforeStraySemicolon !== null) return isPreviousLineEmpty(f.sourceText(), commentBeforeStraySemicolon.span().start);
  }
  // `a = 1 ⏎ ⏎ ;[b] = 2`: the `;` ends the previous member, so this one follows it on the same line.
  const followsSemicolon = span.start !== 0 && sourceTextByteAt(f.sourceText(), (span.start - 1) >>> 0) === ch(";");
  return !followsSemicolon && f.linesBefore(span) > 1;
}

/** A member of a class, an interface or a type literal. */
export function writeMember(member: Member, f: Pinned<IrFormatterFormatter>): void {
  switch (memberAsAstNodes(member).kind) {
    case AstNodesKind.MethodDefinition:
      writeMethodDefinition(member, f);
      return;
    case AstNodesKind.PropertyDefinition:
      assignmentLikeFmt({ kind: AssignmentLikeKind.PropertyDefinition, value: member }, f);
      return;
    case AstNodesKind.AccessorProperty:
      assignmentLikeFmt({ kind: AssignmentLikeKind.AccessorProperty, value: member }, f);
      return;
    case AstNodesKind.StaticBlock:
      writeStaticBlock(member, f);
      return;
    case AstNodesKind.TSIndexSignature:
      writeTsIndexSignature(member, f);
      return;
    default:
      writeTsSignature(member, f);
      return;
  }
}

/**
 * True if the last modifier printed before `member`'s name must be on the same line as the name. With a line break
 * after it, it would be parsed as a member name. A line break is fine after `static`, `get`, `set` and `*`.
 */
function lastModifierMustStayOnNameLine(member: Member): boolean {
  const function_ = member.func();
  const kind = member.kind();
  if (kind === MemberKind.Getter || kind === MemberKind.Setter || (function_ !== null && function_.isGenerator())) return false;
  if (function_ !== null && function_.isAsync()) return true;
  let sum: u32 = 0;
  for (const modifier of member.modifiers().each(Modifier)) sum = (sum | modifier.flag()) >>> 0;
  // Checked from the last modifier printed to the first. `IN` and `OUT` are Flow's `+` and `-`.
  if ((sum & (FLAGS_IN | FLAGS_OUT)) !== 0) return false;
  if ((sum & (FLAGS_ABSTRACT | FLAGS_OVERRIDE | FLAGS_READONLY | FLAGS_ACCESSOR)) !== 0) return true;
  return (sum & FLAGS_STATIC) === 0 && (sum & (FLAGS_AMBIENT | FLAGS_PUBLIC | FLAGS_PROTECTED | FLAGS_PRIVATE)) !== 0;
}

/**
 * In `static // comment⏎async a() {}` the modifiers aren't nodes, so the comment is attached to the name as a leading
 * comment. Prettier and oxfmt print `static async // comment⏎a() {}`, which declares a field `async` and a method that
 * is neither static nor async. This prints those comments before the first modifier instead. The code that prints the
 * name skips them because they're already marked as printed.
 */
export function writeCommentsBetweenModifiers(member: Member, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) return;
  const key = member.key();
  if (!(key !== null && !key.isComputed())) return;
  const comments = f.comments().ofName(key.innerSpan(f.file()).start).leading;
  const iterator = pinned(comments.iter());
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (comment.hasNewlineAfter() || comment.isMultilineBlock()) {
      found = true;
      break;
    }
  }
  if (found && lastModifierMustStayOnNameLine(member)) {
    formatLeadingCommentsFmt(asLeadingComments(comments), f);
  }
}

function writeMethodDefinition(member: Member, f: Pinned<IrFormatterFormatter>): void {
  const value = member.func();
  if (value === null) return;
  if (!member.modifiers().isEmpty(Modifier)) {
    FormatDecorators.fromMember(member).fmt(f);
    writeCommentsBetweenModifiers(member, f);
    const all: Lasting<[u32, string][]> = [
      [FLAGS_PUBLIC, "public "],
      [FLAGS_PROTECTED, "protected "],
      [FLAGS_PRIVATE, "private "],
      [FLAGS_STATIC, "static "],
      [FLAGS_ABSTRACT, "abstract "],
      [FLAGS_OVERRIDE, "override "],
    ];
    for (const [flag, keyword] of all) {
      // An error, and not in typescript-estree's tree.
      const isDropped = flag === FLAGS_OVERRIDE && member.constructorKeyword() !== null && !constructorKeepsOverride(f);
      if (hasModifier(member, flag) && !isDropped) write(f, keyword);
    }
  }
  writeAccessorKeyword(member.kind(), f);
  write(f, value.isAsync() ? "async " : null, value.isGenerator() ? "*" : null);
  const node: AstNodes = { kind: AstNodesKind.MethodDefinition, value: member };
  const key = member.key();
  const keyword = member.constructorKeyword();
  if (keyword !== null) writeConstructorKeyword(keyword, f);
  else if (key !== null && keyword === null) formatComputedOrPropertyKey(key, node, f);
  write(f, (member.flags() & FLAGS_OPTIONAL) !== 0 ? "?" : null);
  // `a(/* prettier-ignore */) {}`: typescript-estree has a `FunctionExpression` here, which is copied up to its end.
  const function_: AstNodes = { kind: AstNodesKind.Function, value };
  if (!f.isQuiet() && f.comments().isIgnored(function_)) {
    formatNode(function_, f, given => {});
    return;
  }
  formatGroupedParametersWithReturnTypeForMethod(value, f);
  if (value.hasBody()) {
    new FormatFunctionBody(value).fmt(f);
    return;
  }
  new OptionalSemicolon().fmt(f);
}

function constructorKeepsOverride(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `constructor`, which can be written as a string, and is quoted like any other name. */
function writeConstructorKeyword(keyword: Ident, f: Pinned<IrFormatterFormatter>): void {
  const span = keyword.span();
  const source = sourceTextTextFor(f.sourceText(), span);
  if (startsWithText(source, '"') || startsWithText(source, "'")) {
    // Not `"\x63onstructor"`.
    const to = Math.max(source.length - 1, 0);
    const isName = 1 <= to && to <= source.length && isText(cut(source, 1, to), "constructor");
    let holds = isName;
    if (holds) {
      switch (f.options().quoteProperties) {
        case QuoteProperties.AsNeeded:
          holds = true;
          break;
        case QuoteProperties.Preserve:
          holds = false;
          break;
        default:
          holds = !f.context.isQuoteNeeded();
          break;
      }
    }
    const isUnquoted = holds;
    formatName(span, f, f2 => {
      if (isUnquoted) {
        sourceText(span.shrink(1, 1)).fmt(f2);
        return;
      }
      FormatLiteralStringToken.new(source, false, StringLiteralParentKind.Expression).fmt(f2);
    });
    return;
  }
  if (f.context.isQuoteNeeded()) {
    const quote = quoteStyleAsStr(f.options().quoteStyle);
    formatName(span, f, f2 => {
      write(f2, quote, sourceText(span), quote);
    });
    return;
  }
  identifier(keyword).fmt(f);
}

/** `static { ; }` is `static {}` for Prettier. oxfmt breaks the line between the braces. */
function blockOfEmptyStatementsIsEmpty(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** `static { .. }` */
function writeStaticBlock(member: Member, f: Pinned<IrFormatterFormatter>): void {
  write(f, "static", space(), "{");
  const func = member.func();
  const body = func !== null ? func.bodyStatements() : null;
  const body2 =
    body !== null
      ? !(blockOfEmptyStatementsIsEmpty(f) ? body.every(Stmt, stmt => stmt.tag() === StmtTag.Empty) : body.isEmpty(Stmt))
        ? body
        : null
      : null;
  if (body2 !== null) {
    if (body2.every(Stmt, stmt => stmt.tag() === StmtTag.Empty)) {
      // `static {⏎;⏎// comment⏎}` is `static {⏎}⏎// comment` for oxfmt.
      const comments = f.comments().ofNode({ kind: AstNodesKind.StaticBlock, value: member }).dangling;
      write(f, hardLineBreak(), "}", asTrailingComments(comments));
      return;
    }
  }
  if (body2 !== null) {
    blockIndent(new FormatStatements(body2)).fmt(f);
  } else {
    formatDanglingCommentsFmt(
      formatDanglingCommentsWithBlockIndent(danglingComments({ kind: AstNodesKind.StaticBlock, value: member })),
      f,
    );
  }
  write(f, "}");
}

/** `[key: string]: T` */
function writeTsIndexSignature(member: Member, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow) {
    writeObjectTypeMember(member, f);
    return;
  }
  const signature = member.func();
  if (signature === null) return;
  const node: AstNodes = { kind: AstNodesKind.TSIndexSignature, value: member };
  const all: Lasting<[u32, string][]> = [
    [FLAGS_STATIC, "static"],
    [FLAGS_READONLY, "readonly"],
  ];
  for (const [flag, keyword] of all) if (hasModifier(member, flag)) write(f, keyword, space());
  // With one parameter it's more like a computed name than a list, so there's no trailing comma.
  const trailingSeparator =
    signature.params().getLen(Param) > 1
      ? formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f.options())
      : TrailingSeparator.Disallowed;
  const parameters = formatWith(f2 => {
    const room = pinned(f2.joinWith(softLineBreakOrSpace()));
    const vec = pinned(new Vec<FormatIndexSignatureName>());
    for (const param of signature.params().each(Param)) vec.push(new FormatIndexSignatureName(param));
    const entries = pinned(
      new FormatSeparatedIter<Lasting<FormatIndexSignatureName[]>, FormatIndexSignatureName>(
        /* next */ null,
        /* inner */ vec.all(),
        /* separator */ ",",
        FormatSeparatedOptions.default(),
      ).withTrailingSeparator(trailingSeparator),
    );
    for (let entry = entries.iteratorNext(); entry !== null; entry = entries.iteratorNext()) room.entry(entry);
  });
  const isClass = astNodesParent(node).kind === AstNodesKind.ClassBody;
  const grouped = group(softBlockIndent(parameters));
  const returnType = signature.returnType();
  write(f, "[", grouped, "]", returnType !== null ? new FormatTypeAnnotation(returnType) : null, isClass ? new OptionalSemicolon() : null);
}

/** The `key: string` of an index signature. */
class FormatIndexSignatureName implements Value {
  constructor(readonly value: Param) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const param = this.value;
    formatNode(paramAsAstNodes(param), f, f2 => {
      const x = param.isRest() ? "..." : null;
      const pat = param.pat();
      const paramX = param.isOptional() ? "?" : null;
      const ty = param.ty();
      write(f2, x, pat, paramX, ty !== null ? new FormatTypeAnnotation(ty) : null);
      // An error.
      const default_ = param.default();
      if (default_ !== null) {
        write(f2, space(), "=", space(), default_);
        return;
      }
    });
  }
}

/** `a = class extends (⏎ b.C<D> ⏎) {}`. For Prettier the parentheses are around `b.C`, and `<D>` comes after them. */
function superClassTypeArgumentsAreInParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** The types after `implements`, or after the `extends` of an interface. */
class FormatClassImplements implements Value {
  constructor(readonly value: List<TypeNode>) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const room = pinned(f.joinWith(softLineBreakOrSpace()));
    room.entriesWithTrailingSeparator<Line, TypeNode, Pinned<Iter<TypeNode>>, typeof TypeNode>(
      this.value.iter(),
      ",",
      TrailingSeparator.Disallowed,
      TypeNode,
    );
  }
}

/**
 * Returns the dangling comments of `node` that have `marker`: Prettier's
 * `printDanglingComments(path, options, { marker })`.
 */
export function danglingCommentsWithMarker(node: AstNodes, marker: Marker, f: Pinned<IrFormatterFormatter>): CommentList {
  const comments = f.comments().ofNode(node).dangling;
  const iterator = pinned(comments.iter());
  let count = 0;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    const attachment = f.comments().attachment(comment);
    if (!!(attachment !== null && attachment.marker === marker)) break;
    count++;
  }
  const commentsIterator = pinned(comments.iter());
  let count2 = 0;
  let count3 = 0;
  for (let comment = commentsIterator.next(); comment !== null; comment = commentsIterator.next()) {
    if (!(count3++ >= count)) continue;
    const attachment = f.comments().attachment(comment);
    if (!(attachment !== null && attachment.marker === marker)) break;
    count2++;
  }
  return comments.slice(count, count + count2);
}

/** A class declaration or expression. */
export function writeClass(class_: Class, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const owner = class_.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const iterator = class_.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    if (found !== null && needsParentheses(e, f)) {
      if (exprAstParent(e).kind === AstNodesKind.ExportDefaultDeclaration && decoratorsInExportStartALine(f)) {
        write(f, buildersIndent<[Line, FormatClass]>([emptyLine(), new FormatClass(class_)]), softLineBreak());
        return;
      }
      softBlockIndent(new FormatClass(class_)).fmt(f);
      return;
    }
  }
  new FormatClass(class_).fmt(f);
}

/**
 * Prettier's `printDecorators` starts with a line break in an `export`, even right after the line break that follows
 * the parenthesis of `export default (@a class {})`.
 */
function decoratorsInExportStartALine(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

class FormatClass implements Value {
  constructor(readonly value: Class) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const class_ = this.value;
    if (class_.file.isFlow && printFlowWriteClass(class_, f)) return;
    const node: AstNodes = { kind: AstNodesKind.Class, value: class_ };
    const parent = astNodesParent(node);
    const isExpression = class_.owner().kind === NodeKind.Expr;
    const superClass = class_.extends();
    const implements_ = class_.implements();
    // An exported class's decorators are written with the `export`, because they can come before it.
    if (isExpression || !(parent.kind === AstNodesKind.ExportNamedDeclaration || parent.kind === AstNodesKind.ExportDefaultDeclaration)) {
      const decorators = pinned(new Vec<Expr>(64));
      for (const modifier of class_.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        decorators.push(decorator);
      }
      new FormatDecorators(decorators.all(), node).fmt(f);
    }
    const all: Lasting<[u32, string][]> = [
      [FLAGS_AMBIENT, "declare"],
      [FLAGS_ABSTRACT, "abstract"],
    ];
    for (const [flag, keyword] of all) {
      if (class_.modifiers().some(Modifier, modifier => modifier.flag() === flag)) write(f, keyword, space());
    }
    write(f, "class");
    // The trailing comments of the name and of the type parameters are indented.
    const head = (f2: Pinned<IrFormatterFormatter>): void => {
      const id = class_.getName();
      if (id !== null) {
        const comments = f2.comments().ofName(id.span().start);
        write(
          f2,
          space(),
          asLeadingComments(comments.leading),
          nameWithoutComments(id.span()),
          buildersIndent<FormatTrailingComments>(asTrailingComments(comments.trailing)),
        );
      }
      if (!class_.typeParams().isEmpty(TypeParam)) {
        const options = new FormatTSTypeParametersOptions(f2.groupId("type_parameters"), false);
        const typeParameters = printTypeParametersTypeParameters(class_.typeParams(), { kind: NodeKind.Class, value: class_ }).withOptions(
          options,
        );
        write(
          f2,
          new FormatNodeWithoutTrailingComments2<FormatTSTypeParameters>(typeParameters),
          buildersIndent<FormatTrailingComments>(
            trailingComments({ kind: AstNodesKind.TSTypeParameterDeclaration, value: { kind: NodeKind.Class, value: class_ } }),
          ),
        );
        return;
      }
    };
    const groupMode = shouldGroup(class_, parent, f);
    const formatHeritageClauses = (f2: Pinned<IrFormatterFormatter>): void => {
      if (superClass !== null) {
        const formatExtends = space();
        const formatExtends2 = new FormatSuperClass(class_, superClass);
        if (groupMode) {
          write(f2, softLineBreakOrSpace(), group<[string, Space, FormatSuperClass]>(["extends", formatExtends, formatExtends2]));
        } else {
          write(f2, space(), ["extends", formatExtends, formatExtends2]);
        }
      }
      // Prettier's `printHeritageClauses`
      if (!implements_.isEmpty(TypeNode)) {
        const comments = f2.isQuiet() ? CommentList.empty() : danglingCommentsWithMarker(node, Marker.Implements, f2);
        const formatComments: FormatDanglingComments = {
          isFormatDanglingComments: true,
          kind: FormatDanglingCommentsKind.Comments,
          comments,
          indent: DanglingIndentMode.None,
        };
        const implements2 = new FormatClassImplements(implements_);
        if (hasMultipleHeritage(class_)) {
          write(f2, softLineBreakOrSpace());
          writeWith(f2, f3 => {
            if (keepsEmptyLinesBeforeImplements(f3)) {
              writeCommentsWithEmptyLines(comments, f3);
              return;
            }
            write(f3, formatComments, !comments.isEmpty() ? hardLineBreak() : null);
          });
          write(f2, "implements", group(softLineIndentOrSpace(implements2)));
          return;
        }
        // `class // comment⏎implements A {}`: Prettier 3.9.9 prints `class implements // commentA {}`.
        let areBeforeImplements = commentsAreBeforeImplements(f2);
        if (!areBeforeImplements) {
          const iterator = pinned(comments.iter());
          let found: boolean = false;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (next.isLine()) {
              found = true;
              break;
            }
          }
          areBeforeImplements = found;
        }
        const areBeforeKeyword = areBeforeImplements;
        const formatInner = (f3: Pinned<IrFormatterFormatter>): void => {
          const last = comments.last();
          if (last !== null && areBeforeKeyword) {
            formatDanglingCommentsFmt(formatComments, f3);
            if (last.isLine() || last.hasNewlineAfter()) hardLineBreak().fmt(f3);
            else space().fmt(f3);
            write(f3, "implements", space(), implements2);
            return;
          }
          write(f3, "implements", space(), formatComments, implements2);
        };
        if (groupMode) {
          write(f2, softLineBreakOrSpace());
          inGroup(f2, formatInner);
          return;
        }
        write(f2, space());
        formatInner(f2);
        return;
      }
    };
    if (groupMode) {
      const heritageId = f.groupId("heritageGroup");
      inGroup(
        f,
        () => {
          head(f);
          inIndent(f, formatHeritageClauses);
        },
        heritageId,
      );
      // Putting the `{` on its own line separates the members from a broken head.
      if (!class_.members().isEmpty(Member)) ifGroupBreaks(hardLineBreak()).withWithGroupId(heritageId).fmt(f);
    } else {
      head(f);
      formatHeritageClauses(f);
    }
    writeSpaceBeforeBody({ kind: AstNodesKind.ClassBody, value: class_ }, f);
    formatNode({ kind: AstNodesKind.ClassBody, value: class_ }, f, (f2: Pinned<IrFormatterFormatter>): void => {
      writeClassBody(class_, f2);
    });
  }
}

/** `class A extends B /* comment * /⏎<C> {}` is `B<C> /* comment * /` for Prettier and `B /* comment * /<C>` for oxfmt. */
function superClassCommentsWrapTypeArguments(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** The part after `extends`: the super class with its type arguments. The super class's comments go around both. */
class FormatSuperClass implements Value {
  constructor(
    readonly class_: Class,
    readonly extends_: Expr,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { class_, extends_ } = this;
    // A JSX element writes its own comments, and so does the content of a `ChainExpression`.
    const comments =
      !f.isQuiet() &&
      superClassCommentsWrapTypeArguments(f) &&
      extends_.tag() !== ExprTag.Jsx &&
      !isChainExpressionWithoutComments(extends_, f)
        ? commentsOfExpression(extends_, f)
        : null;
    const typeArguments2 = typeArguments(class_.extendsArgs(), { kind: NodeKind.Class, value: class_ });
    const areTypeArgumentsInParentheses = superClassTypeArgumentsAreInParentheses(f);
    const content = formatWith(f2 => {
      if (comments !== null) new FormatNodeWithoutTrailingComments<Expr>(extends_).fmt(f2);
      else exprFmt(extends_, f2);
      if (areTypeArgumentsInParentheses) {
        typeArguments2.fmt(f2);
        return;
      }
    });
    // They're written here, so `extends` doesn't write them again.
    if (comments !== null) {
      // `extends a⏎// prettier-ignore⏎.b`: the comment leads `a.b`, and is copied with it.
      const iterator = pinned(comments.leading.iter());
      let count = 0;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!!(comments.isIgnored && next.span().start >= extends_.span().start)) break;
        count++;
      }
      const leadingComments = comments.leading.slice(0, count);
      formatLeadingCommentsFmt(asLeadingComments(leadingComments), f);
    }
    // Prettier's `printSuperClass`.
    if (astNodesParent({ kind: AstNodesKind.Class, value: class_ }).kind === AstNodesKind.AssignmentExpression) {
      const content2 = pinned(memoized(content));
      group<[IfGroupBreaks<[string, BlockIndent<Pinned<Memoized<FormatWith>>>, string]>, IfGroupBreaks<Pinned<Memoized<FormatWith>>>]>([
        ifGroupBreaks(["(", softBlockIndent(content2), ")"]),
        ifGroupFitsOnLine(content2),
      ]).fmt(f);
    } else {
      content.fmt(f);
    }
    if (!areTypeArgumentsInParentheses) typeArguments2.fmt(f);
    if (comments !== null) {
      formatTrailingCommentsFmt(asTrailingComments(comments.trailing), f);
    }
  }
}

/** Prettier's `hasMultipleHeritage`. */
function hasMultipleHeritage(class_: Class): boolean {
  return bitOf(class_.extends() !== null) + class_.implements().getLen(TypeNode) > 1;
}

/** `class /* comment * / implements A {}` is `class implements /* comment * / A {}` for Prettier. */
function commentsAreBeforeImplements(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `class A extends B⏎// comment⏎⏎implements C {}`: oxfmt keeps the empty line after the comment. */
function keepsEmptyLinesBeforeImplements(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** Writes each of `comments` on its own line, keeping the empty lines after them. */
function writeCommentsWithEmptyLines(comments: CommentList, f: Pinned<IrFormatterFormatter>): void {
  const end = comments.len();
  for (let index = 0; index < end; index++) {
    const comments2 = comments.slice(index, index + 1);
    const comment = comments2.first();
    const isNextLineEmpty = comment !== null && sourceTextLinesAfter(f.sourceText(), comment.span().end) > 1;
    formatDanglingCommentsFmt(
      { isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Comments, comments: comments2, indent: DanglingIndentMode.None },
      f,
    );
    if (isNextLineEmpty) emptyLine().fmt(f);
    else hardLineBreak().fmt(f);
  }
}

/**
 * Prettier's `shouldPrintClassInGroupMode`: true if the class head is a group that can break before `extends` and
 * `implements`.
 */
function shouldGroup(class_: Class, parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  const superClass = class_.extends();
  const implements_ = class_.implements();
  if (hasMultipleHeritage(class_)) return true;
  if (!f.isQuiet()) {
    const comments = f.comments();
    const typeParameters: AstNodes = {
      kind: AstNodesKind.TSTypeParameterDeclaration,
      value: { kind: NodeKind.Class, value: class_ },
    };
    const name = class_.getName();
    if (
      (name !== null && !comments.ofName(name.span().start).trailing.isEmpty()) ||
      !comments.ofNode(typeParameters).trailing.isEmpty() ||
      (superClass !== null && hasCommentsThatCount(superClass, f))
    )
      return true;
  }
  const first = implements_.first(TypeNode);
  if (superClass !== null) {
    if (!(parent.kind !== AstNodesKind.AssignmentExpression && class_.extendsArgs().isEmpty(TypeNode))) return false;
    let e = superClass;
    // Prettier's `isMemberExpression(stripChainElementWrappers(e))`.
    for (;;) {
      const kind = e.kind();
      if (kind.kind !== ExprKindTag.NonNull) break;
      e = kind.value;
    }
    const kind = e.kind();
    return kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index;
  }
  if (superClass === null && first !== null) {
    const kind = first.kind();
    if (kind.kind === TypeKindTag.Heritage) {
      const expr = kind.expr;
      if (!kind.args.isEmpty(TypeNode)) return false;
      let e = expr;
      for (;;) {
        const kind = e.kind();
        if (kind.kind !== ExprKindTag.NonNull) break;
        e = kind.value;
      }
      const kind2 = e.kind();
      return kind2.kind === ExprKindTag.Dot || kind2.kind === ExprKindTag.Index;
    }
    if (kind.kind === TypeKindTag.Ref) {
      const name = kind.name;
      return kind.args.isEmpty(TypeNode) && name.len() > 1;
    }
    return false;
  }
  return false;
}

/** A member of a class and the `;` after it. */
class FormatClassElementWithSemicolon implements Value {
  constructor(
    readonly element: Member,
    readonly nextElement: Member | null,
  ) {}

  /**
   * Prettier's `shouldPrintSemicolonAfterClassProperty`: true if the property `element` still needs a `;` with
   * `semi: false`.
   */
  needsSemicolon(): boolean {
    const element = this.element;
    // `static;`, `get;`, `set;`
    let holds: boolean = element.init() === null && element.ty() === null;
    if (holds) {
      const key = element.key();
      if (key !== null) {
        const kind = key.kind;
        done3: {
          if (kind.kind === KeyKindTag.Ident) {
            const name = kind.value;
            const bytes = name.bytes();
            if (isText(bytes, "static") || isText(bytes, "get") || isText(bytes, "set")) {
              holds = true;
              break done3;
            }
          }
          holds = false;
        }
      } else {
        holds = false;
      }
    }
    if (holds) return true;
    const next = this.nextElement;
    if (next === null) return false;
    if (NEEDS_SEMICOLON_TABLE.some(x => hasModifier(next, x))) return false;
    // What follows would be parsed as the rest of this property: `in`, `[a]`, `*a() {}`.
    const isComputed = next.key()?.isComputed() === true;
    const key = next.key();
    if (key !== null) {
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident) {
        const name = kind.value;
        const bytes = name.bytes();
        if (isText(bytes, "in") || isText(bytes, "instanceof")) return true;
      }
    }
    // Flow's `+a`, `-a`
    if (
      next.kind() === MemberKind.Property &&
      (hasModifier(next, FLAGS_IN) || hasModifier(next, FLAGS_OUT)) &&
      !hasModifier(next, FLAGS_AMBIENT)
    )
      return true;
    switch (memberAsAstNodes(next).kind) {
      case AstNodesKind.PropertyDefinition:
        return isComputed;
      case AstNodesKind.MethodDefinition: {
        const value = next.func();
        return (
          value !== null &&
          !value.isAsync() &&
          holdsFor(next.kind(), kind => !(kind === MemberKind.Getter || kind === MemberKind.Setter)) &&
          (isComputed || value.isGenerator())
        );
      }
      case AstNodesKind.TSIndexSignature:
        return true;
      default:
        return false;
    }
  }

  /** See `ignoredNodeTerminatorFollowsSemi`. */
  writeIgnoredWithoutTerminator(f: Pinned<IrFormatterFormatter>): void {
    const span = this.element.span();
    const kind = this.element.kind();
    const hasTerminator =
      kind === MemberKind.Property || kind === MemberKind.IndexSignature || isSomeAnd(this.element.func(), func => !func.hasBody());
    const content = hasTerminator ? withoutSemicolon(f.file(), span) : span;
    const terminator =
      hasTerminator &&
      (f.options().semicolons === Semicolons.Always || (this.element.kind() === MemberKind.Property && this.needsSemicolon()));
    const node = memberAsAstNodes(this.element);
    write(f, triviaLeadingComments(node), new FormatSuppressedNode(content), terminator ? ";" : null, trailingComments(node));
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const node = memberAsAstNodes(this.element);
    const isIgnored = !f.isQuiet() && f.comments().isIgnored(node);
    if (isIgnored && ignoredNodeTerminatorFollowsSemi(f)) {
      this.writeIgnoredWithoutTerminator(f);
      return;
    }
    const needsSemi =
      this.element.kind() === MemberKind.Property && (f.options().semicolons === Semicolons.Always ? !isIgnored : this.needsSemicolon());
    const isAddedAfterComments = semicolonsIsAsNeeded(f.options().semicolons) && neededSemicolonIsAfterComments(f);
    if (!needsSemi || f.isQuiet() || isAddedAfterComments) {
      // The `;` is part of the member, so the comments that trail the member come after it.
      write(f, this.element, needsSemi ? ";" : null);
      return;
    }
    write(f, new FormatNodeWithoutTrailingComments<Member>(this.element), ";", trailingComments(node));
  }
}

/**
 * Without semicolons, Prettier's `printClassBody` adds the `;` that's needed after the member and its comments:
 * `static /* comment * /;`. oxfmt prints `static; /* comment * /`
 */
function neededSemicolonIsAfterComments(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `printMethodValue`: the type parameters, the parameters and the return type of a
 * method.
 */
export function formatGroupedParametersWithReturnTypeForMethod(func: Func, f: Pinned<IrFormatterFormatter>): void {
  // typescript-estree has a `FunctionExpression` in a method, which starts here.
  if (!f.isQuiet()) formatLeadingCommentsFmt(triviaLeadingComments({ kind: AstNodesKind.Function, value: func }), f);
  printTypeParametersTypeParameters(func.typeParams(), { kind: NodeKind.Func, value: func }).fmt(f);
  inGroup(f, f2 => {
    const formatParameters = pinned(memoized(new FormatFormalParameters(func)));
    const returnType = func.returnType();
    const formatReturnType = pinned(memoized(returnType !== null ? new FormatTypeAnnotation(returnType) : null));
    if (shouldBreakFunctionParameters(func)) {
      write(f2, group(formatParameters).withShouldExpand(true), formatReturnType);
      return;
    }
    writeParametersAndReturnType(func, formatParameters, formatReturnType, f2);
  });
}

/**
 * `constructor(public x: number, y: number) {}`: if there's more than one parameter and one has a modifier, each goes
 * on its own line.
 */
function shouldBreakFunctionParameters(func: Func): boolean {
  return (
    func.params().getLen(Param) > 1 &&
    func.params().some(Param, param => param.modifiers().some(Modifier, modifier => modifier.decorator() === null))
  );
}
