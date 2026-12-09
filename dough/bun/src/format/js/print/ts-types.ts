"use on demand";
"use among threads";
import { stripPrefix, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { extendNode } from "../../cursor.ts";
import {
  type BlockIndent,
  type FormatWith,
  type Line,
  captureVariant,
  emptyLine,
  expandParent,
  formatWith,
  group,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inGroup,
  inIndent,
  inSoftBlockIndent,
  inSoftBlockIndentWithMaybeSpace,
  indent,
  lineSuffixBoundary,
  softBlockIndent,
  softBlockIndentWithMaybeSpace,
  softLineBreak,
  softLineBreakOrSpace,
  sourceText,
  space,
  textWithoutWhitespace,
  writeBestFitting,
  writeWith,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, memoized, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  exprAsAstNodes,
  exprAsChainElement,
  memberAsAstNodes,
  typeNodeAsAstNodes,
  typeNodeAstParent,
} from "../ast-nodes.ts";
import { type FormatSeparatedElement, formatSeparatedIterNext_AstListIterDeclPropDeclProp } from "../builders.ts";
import { CommentList, commentIsIndentableBlock } from "../comments.ts";
import { type FormatIdentifier, FormatTypeOfPredicate, exprFmt, formatNode, identifier, memberFmt, typeNodeFmt } from "../format.ts";
import {
  isInexactMark,
  predicatePrefix,
  writeChecksPredicate,
  writeDeclaredPredicate,
  writeObjectType,
  writeObjectTypeMember,
} from "./flow.ts";
import { writeTsCallSignatureDeclaration, writeTsConstructSignatureDeclaration, writeTsMethodSignature } from "./function-type.ts";
import { ObjectLikeKind, objectLikeFmt } from "./object-like.ts";
import { FormatDanglingCommentsForInline, typeArguments } from "./type-parameters.ts";
import { unionPrintsCommentsAfterColon } from "./union-type.ts";
import { sourceTextContainsNewline, sourceTextGetLinesBefore, sourceTextTextFor } from "../source-text.ts";
import {
  type FormatLeadingComments,
  asLeadingComments,
  asTrailingComments,
  danglingComments,
  formatDanglingCommentsWithSoftBlockIndent,
  formatLeadingCommentsFmt,
  formatTrailingCommentsFmt,
  trailingComments,
} from "../trivia.ts";
import { ConditionalLikeKind, conditionalLikeFmt } from "../utils/conditional.ts";
import { FormatNodeWithoutTrailingComments } from "../utils/index.ts";
import { formatNumberToken } from "../utils/number.ts";
import { formatComputedOrPropertyKey, keyRequiresQuotes } from "../utils/object.ts";
import { FormatLiteralStringToken, StringLiteralParentKind } from "../utils/string.ts";
import { FormatSuppressedNode, FormatTemplateText } from "../utils/suppressed.ts";
import { withoutLoneOperator } from "../utils/typescript.ts";
import {
  Expand,
  FormatTrailingCommas,
  Semicolons,
  flavorIsOxfmt,
  formatTrailingCommasFmt,
  formatTrailingCommasTrailingSeparator,
  quotePropertiesIsConsistent,
} from "../../options.ts";
import { isNextLineEmpty } from "../../text.ts";
import type { CommentsComment } from "../../../lint/ast/comments.ts";
import { KeyKindTag, Member, Prop } from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { type Iter, type List, ident } from "../../../lint/ast/index.ts";
import { type EntityName, type ImportAttributes, TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { FLAGS_OPTIONAL, FLAGS_READONLY, type Name } from "../../../sema/hir.ts";

/** `A.B.C` */
export function entityName(name: EntityName): FormatEntityName {
  return new FormatEntityName(name);
}

export class FormatEntityName implements Value {
  constructor(readonly name: EntityName) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { name } = this;
    const room = pinned(f.joinWith("."));
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (const name of names) {
      const entry = identifier(ident(file, name.text, name.pos()));
      room.entry_2(entry);
    }
  }
}

/** `A.B<C>` */
export function writeTsTypeReference(ty: TypeNode, name: EntityName, args: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  // Fast path: which node this is only matters for a long name and for comments.
  if (f.isQuiet() && name.len() <= 2 && !f.file().isJs && !keepsParenthesesOfIntrinsic(f)) {
    const room = pinned(f.joinWith("."));
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (const name of names) {
      const entry = sourceText(ident(file, name.text, name.pos()).span());
      room.entry_2(entry);
    }
    typeArguments(args, { kind: NodeKind.Type, value: ty }).fmt(f);
    return;
  }
  const node = typeNodeAsAstNodes(ty);
  if (
    name.len() > 2 &&
    heritageNameBreaksBeforeItsDots(f) &&
    (node.kind === AstNodesKind.TSInterfaceHeritage || node.kind === AstNodesKind.TSClassImplements)
  ) {
    write(f, heritageName(name), typeArguments(args, { kind: NodeKind.Type, value: ty }));
    return;
  }
  if (args.isEmpty(TypeNode) && f.file().isJs) {
    // Flow's other name for `boolean`.
    if (name.len() === 1 && isText(ty.text(), "bool")) {
      write(f, "boolean");
      return;
    }
    // `A<>`
    if (endsWithText(ty.text(), ">")) {
      const arguments_: AstNodes = {
        kind: AstNodesKind.TSTypeParameterInstantiation,
        value: { kind: NodeKind.Type, value: ty },
      };
      write(f, entityName(name), "<", new FormatDanglingCommentsForInline(arguments_), ">");
      return;
    }
  }
  const wrap = keepsParenthesesOfIntrinsic(f) && isLeftmostIntrinsicInTypeAlias(ty, name, args);
  write(f, wrap ? "(" : null, entityName(name), typeArguments(args, { kind: NodeKind.Type, value: ty }), wrap ? ")" : null);
}

/** oxfmt prints `A.B.C` after `extends` or `implements` like any other name, on one line. */
function heritageNameBreaksBeforeItsDots(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * `A.B.C` after `extends` or `implements`. ESTree has a member expression there, which can break before its dots
 * (Prettier's `printMemberExpression`).
 */
function heritageName(name: EntityName): FormatHeritageName {
  return new FormatHeritageName(name);
}

export class FormatHeritageName implements Value {
  constructor(readonly name: EntityName) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { name } = this;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      const part2 = identifier(part);
      if (i === 0) part2.fmt(f);
      else write(f, lineSuffixBoundary(), group(indent<[Line, string, FormatIdentifier]>([softLineBreak(), ".", part2])));
    }
  }
}

/** oxfmt keeps the parentheses of `type A = (intrinsic)`. Prettier drops them, which changes the meaning. */
function keepsParenthesesOfIntrinsic(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `type A = (intrinsic)` refers to a type with that name. Without the parentheses it's the keyword. */
function isLeftmostIntrinsicInTypeAlias(ty: TypeNode, name: EntityName, args: List<TypeNode>): boolean {
  if (!name.is("intrinsic") || !args.isEmpty(TypeNode)) return false;
  const start = ty.outerSpan().start;
  let parent = typeNodeAstParent(ty);
  for (;;) {
    const astNodes = parent;
    switch (astNodes.kind) {
      case AstNodesKind.TSTypeAliasDeclaration:
        return true;
      case AstNodesKind.TSUnionType:
        if (astNodes.value.span().start === start) {
          parent = astNodesParent(parent);
          continue;
        }
        break;
      case AstNodesKind.TSIntersectionType:
        if (astNodes.value.span().start === start) {
          parent = astNodesParent(parent);
          continue;
        }
        break;
      case AstNodesKind.TSConditionalType:
        if (astNodes.value.span().start === start) {
          parent = astNodesParent(parent);
          continue;
        }
        break;
      case AstNodesKind.TSArrayType:
        if (astNodes.value.span().start === start) {
          parent = astNodesParent(parent);
          continue;
        }
        break;
    }
    return false;
  }
}

/** `"a"`, `1`, `-1`, `1n` */
export function writeTsLiteralType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  const text = ty.text();
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.StringLit && startsWithText(text, "`")) {
    // A template without substitutions.
    write(f, lineSuffixBoundary(), new FormatTemplateText(ty.span()));
    return;
  }
  if (kind.kind === TypeKindTag.StringLit) {
    FormatLiteralStringToken.new(text, false, StringLiteralParentKind.Expression).fmt(f);
    return;
  }
  const rest: Bytes | null = stripPrefix(text, "-");
  if (rest === null) {
    if (endsWithText(text, "n")) textWithoutWhitespace(mappedBytes(text, lower).bytes()).fmt(f);
    else formatNumberToken(text).fmt(f);
    return;
  }
  // `- /* comment */ 1`: like a unary expression whose operand has a comment.
  const comments = f.isQuiet() ? CommentList.empty() : f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling;
  const last: CommentsComment | null = comments.last();
  if (last === null) {
    const digits = trimAsciiStart(rest);
    write(f, "-");
    writeWith(f, (f2: Pinned<IrFormatterFormatter>): void => {
      if (endsWithText(digits, "n")) {
        textWithoutWhitespace(mappedBytes(digits, lower).bytes()).fmt(f2);
        return;
      }
      formatNumberToken(digits).fmt(f2);
    });
    return;
  }
  const digits: Bytes = sourceTextTextFor(f.sourceText(), Span.new(last.nextTokenStart(), ty.span().end));
  const operand: FormatLeadingComments = asLeadingComments(comments);
  const operand2 = (f2: Pinned<IrFormatterFormatter>): void => {
    if (endsWithText(digits, "n")) {
      textWithoutWhitespace(mappedBytes(digits, lower).bytes()).fmt(f2);
      return;
    }
    formatNumberToken(digits).fmt(f2);
  };
  write(f, "-");
  inGroup(f, () => {
    write(f, "(");
    inSoftBlockIndent(f, () => {
      write(f, operand);
      operand2(f);
    });
    write(f, ")");
  });
}

/** `{ a: A }` */
export function writeTsTypeLiteral(ty: TypeNode, members: List<Member>, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (f.file().isFlow) {
    writeObjectType(ty, members, f);
    return;
  }
  objectLikeFmt({ kind: ObjectLikeKind.TSTypeLiteral, first: ty, second: members }, f);
}

/** A type literal's members, with their separators. */
export function writeTsSignatures(members: List<Member>, f: Pinned<IrFormatterFormatter>): void {
  writeSignatures(members, false, f);
}

/** An interface's members, with their separators. */
export function writeTsInterfaceSignatures(members: List<Member>, f: Pinned<IrFormatterFormatter>): void {
  writeSignatures(members, true, f);
}

function writeSignatures(members: List<Member>, isInterface: boolean, f: Pinned<IrFormatterFormatter>): void {
  const isConsistent = quotePropertiesIsConsistent(f.options().quoteProperties);
  if (isConsistent) {
    let found: boolean = false;
    for (const signature of members.each(Member)) {
      const node = memberAsAstNodes(signature);
      if (node.kind === AstNodesKind.TSPropertySignature || node.kind === AstNodesKind.TSMethodSignature) {
        const key = signature.key();
        if (key !== null && keyRequiresQuotes(key, node, f)) {
          found = true;
          break;
        }
      }
    }
    f.context.pushQuoteNeeded(found);
  }
  const isFlow = f.file().isFlow;
  const text = f.sourceText();
  const joiner = pinned(f.joinNodesWithSoftLine());
  let iter = members.collect(Member).all();
  let previous: Member | null = null;
  for (;;) {
    const left = iter;
    if (left.length > 0) iter = subarray(left, 1);
    if (left.length === 0) break;
    const signature = left[0];
    const content: FormatTSSignature = new FormatTSSignature(signature, iter.length > 0 ? iter[0] : null, isInterface);
    // `a: 1⏎⏎// comment⏎; b: 2`: a Flow member ends before its separator, and Prettier's `isNextLineEmpty` starts
    // there.
    let isAfterEmptyLine = isFlow;
    if (isAfterEmptyLine) {
      const old = previous;
      previous = signature;
      isAfterEmptyLine = old !== null && isNextLineEmpty(text, old.span().end);
    }
    // Prettier has no node for the `...`. A comment before it trails the previous member.
    const inexactMark = isInexactMark(signature);
    if (inexactMark) {
      joiner.entryWithoutEmptyLine(content);
    } else if (!inexactMark && isAfterEmptyLine) {
      joiner.entryAfterEmptyLine(content);
    } else {
      joiner.entry(signature.span(), content);
    }
  }
  if (isConsistent) {
    f.context.popQuoteNeeded();
  }
}

/** oxfmt prints `a: string; /* comment * /` as `a: string /* comment * /;`. */
function separatorGoesAfterComments(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** A member and the `;` after it. */
export class FormatTSSignature implements Value {
  constructor(
    readonly signature: Member,
    readonly nextSignature: Member | null,
    readonly isInterface: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const signature = this.signature;
    const node = memberAsAstNodes(signature);
    if (!f.isQuiet()) {
      if (f.comments().isIgnored(node)) {
        memberFmt(signature, f);
        // In Flow the separator isn't part of the member. In an interface or a declared class Prettier doesn't
        // print one after an ignored member, which is a syntax error before another member.
        if (f.file().isFlow && !(this.isInterface && this.nextSignature === null)) this.writeSeparator(f);
        return;
      }
      // Flow's `,` goes after the member's trailing comments.
      if ((f.file().isFlow && !this.isInterface) || separatorGoesAfterComments(f)) {
        memberFmt(signature, f);
        // The separator isn't part of the member. The member's trailing comments go after it.
        this.writeSeparator(f);
        return;
      }
    }
    new FormatNodeWithoutTrailingComments<Member>(signature).fmt(f);
    this.writeSeparator(f);
    extendNode(signature.span(), f);
    formatTrailingCommentsFmt(trailingComments(node), f);
  }

  writeSeparator(f: Pinned<IrFormatterFormatter>): void {
    // Types in a JavaScript file are Flow's.
    if (f.file().isJs) {
      const nextSignature = this.nextSignature;
      if (this.isInterface) {
        write(f, ";");
        return;
      }
      if (!(this.isInterface as boolean) && nextSignature === null && isInexactMark(this.signature)) return;
      if (!(this.isInterface as boolean) && nextSignature !== null) {
        write(f, ",");
        return;
      }
      formatTrailingCommasFmt(FormatTrailingCommas.ES5, f);
      return;
    }
    const semicolons = f.options().semicolons;
    const nextSignature = this.nextSignature;
    if (semicolons === Semicolons.Always && nextSignature !== null) {
      write(f, ";");
      return;
    }
    if (semicolons === Semicolons.Always && nextSignature === null) {
      ifGroupBreaks(";").fmt(f);
      return;
    }
    if (semicolons === Semicolons.AsNeeded && nextSignature === null && !this.isInterface) return;
    if (semicolons === Semicolons.AsNeeded && this.needsSemicolon()) {
      write(f, ";");
      return;
    }
    if (semicolons === Semicolons.AsNeeded && nextSignature !== null) {
      ifGroupFitsOnLine(";").fmt(f);
    }
  }

  /**
   * Prettier's `shouldPrintSemicolonAfterInterfaceProperty`: without the `;`, what follows would be parsed as the
   * rest of the property.
   */
  needsSemicolon(): boolean {
    const signature = this.signature;
    if (memberAsAstNodes(signature).kind !== AstNodesKind.TSPropertySignature || signature.ty() !== null) return false;
    // `get; a(): void`, `a; (): void`
    const key = signature.key();
    const holds = key !== null && key.kind.kind === KeyKindTag.Ident && (key.is("static") || key.is("get") || key.is("set"));
    return holds || (this.nextSignature !== null && memberAsAstNodes(this.nextSignature).kind === AstNodesKind.TSCallSignatureDeclaration);
  }
}

/** A member of an interface or a type literal, other than an index signature. */
export function writeTsSignature(member: Member, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow) {
    writeObjectTypeMember(member, f);
    return;
  }
  const node = memberAsAstNodes(member);
  const func = member.func();
  if (node.kind === AstNodesKind.TSCallSignatureDeclaration && func !== null) {
    writeTsCallSignatureDeclaration(func, f);
    return;
  }
  if (node.kind === AstNodesKind.TSConstructSignatureDeclaration && func !== null) {
    writeTsConstructSignatureDeclaration(func, f);
    return;
  }
  if (node.kind === AstNodesKind.TSMethodSignature && func !== null) {
    writeTsMethodSignature(member, func, f);
    return;
  }
  write(f, (member.flags() & FLAGS_READONLY) !== 0 ? "readonly " : null);
  const key = member.key();
  if (key !== null) formatComputedOrPropertyKey(key, node, f);
  const ty = member.ty();
  if (ty === null) {
    write(f, (member.flags() & FLAGS_OPTIONAL) !== 0 ? "?" : null);
    return;
  }
  write(f, (member.flags() & FLAGS_OPTIONAL) !== 0 ? "?" : null);
  // oxfmt prints `a?/* comment */ : B`. In Prettier the `: B` has no comments, and a comment before the `:`
  // can lead `B`. So the `: B` node isn't entered: inside it, nothing would look for a comment that comes
  // before it.
  if (!f.isQuiet()) {
    const typeAnnotation: AstNodes = { kind: AstNodesKind.TSTypeAnnotation, value: ty };
    const owned = f.comments().ofNode(typeAnnotation);
    if (owned.isIgnored) {
      formatNode(typeAnnotation, f, given => {});
      // `B` is copied, not printed, and these come after the copied text.
      formatTrailingCommentsFmt(trailingComments(typeNodeAsAstNodes(withoutLoneOperator(ty))), f);
      return;
    }
    formatLeadingCommentsFmt(asLeadingComments(owned.leading), f);
  }
  write(f, ":", space());
  // oxfmt leaves `a: // comment ⏎ B` as is. The comment dangles from the signature.
  if (!f.isQuiet() && !unionPrintsCommentsAfterColon(withoutLoneOperator(ty), f)) {
    const commentsAfterColon = f.comments().ofNode(node).dangling;
    formatLeadingCommentsFmt(asLeadingComments(commentsAfterColon), f);
  }
  typeNodeFmt(ty, f);
}

/** `A extends B ? C : D` */
export function writeTsConditionalType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  conditionalLikeFmt({ kind: ConditionalLikeKind.TSConditionalType, value: ty }, f);
}

/** `typeof a.b<T>` */
export function writeTsTypeQuery(ty: TypeNode, expr: Expr, args: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow && writeDeclaredPredicate(ty, f)) return;
  write(f, "typeof ");
  writeQualifiedName(expr, f);
  typeArguments(args, { kind: NodeKind.Type, value: ty }).fmt(f);
}

/** `a.b.c` after `typeof`. It's ESTree's `TSQualifiedName`, which doesn't break like a member expression. */
function writeQualifiedName(name: Expr, f: Pinned<IrFormatterFormatter>): void {
  const kind = name.kind();
  if (kind.kind !== ExprKindTag.Dot) {
    exprFmt(name, f);
    return;
  }
  const { obj: left, name: right } = kind;
  // It isn't printed through `Expr`, so the stack check has to happen here.
  if (!f.context.hasStackLeft()) return;
  formatNode(exprAsChainElement(name), f, f2 => {
    writeQualifiedName(left, f2);
    write(f2, ".", identifier(right));
  });
}

/** `import("a").B<C>`, `typeof import("a")` */
export function writeTsImportType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Import) return;
  const { name, args, isTypeof: isTypeof2 } = kind;
  const source = ty.importSourceSpan();
  if (source === null) {
    new FormatSuppressedNode(ty.span()).fmt(f);
    return;
  }
  const options = ty.importAttributes();
  const comments = f.isQuiet() ? pinned(ImportTypeComments.default()) : pinned(ImportTypeComments.new(ty, source, options, f));
  const formatSource = comments.formatSource(source);
  write(f, isTypeof2 ? "typeof " : null, asLeadingComments(comments.leadingImport));
  const import_ = ty.importSpan();
  if (import_ !== null && hasIgnoreComment([comments.leadingImport], CommentList.empty(), f)) {
    new FormatSuppressedNode(import_).fmt(f);
    return;
  }
  if (options !== null) {
    const arguments_ = (f2: Pinned<IrFormatterFormatter>): void => {
      writeImportTypeArguments(source, options, comments, f2);
    };
    inGroup(f, () => {
      write(f, "import");
      arguments_(f);
    });
  } else if (options === null && comments.leadingSource.isEmpty() && comments.trailingSource.isEmpty()) {
    // A long module name doesn't break.
    write(f, "import(", formatSource, ")");
  } else {
    group<[string, BlockIndent<FormatWith>, string]>(["import(", softBlockIndent(formatSource), ")"]).fmt(f);
  }
  if (!name.isEmpty()) write(f, ".", entityName(name));
  typeArguments(args, { kind: NodeKind.Type, value: ty }).fmt(f);
}

/**
 * The comments in `typeof import("a", { with: { .. } })`, by the ESTree node that Prettier attaches them to. Of those
 * nodes, only the module specifier and the inner object can own comments here, so they also own the comments of the
 * import type after `typeof`, of the outer object and of its property.
 */
class ImportTypeComments implements Value {
  unused: u8 = 0;

  constructor(
    /** `typeof /* comment * / import("a")` */
    readonly leadingImport: CommentList,
    readonly leadingSource: CommentList,
    readonly trailingSource: CommentList,
    /**
     * Before the `{` of `{ with: { .. } }`: first the comments the module specifier owns, then the ones the inner
     * object owns.
     */
    readonly leadingOptions: [CommentList, CommentList],
    /** Before `with`: first the comments the module specifier owns, then the ones the inner object owns. */
    readonly leadingProperty: [CommentList, CommentList],
    /** `with // comment ⏎: { .. }`. Prettier's `handlePropertyComments` makes it lead the property. */
    readonly atEndOfLineBeforeColon: CommentList,
    /** `with: // comment ⏎ { .. }`. Same as above. */
    readonly atEndOfLineAfterColon: CommentList,
    /** `with /* comment * /: { .. }` */
    readonly trailingKeyword: CommentList,
    /** Before the `{` of `{ .. }`. */
    readonly leadingAttributes: CommentList,
    /** Before the `}` of `{ with: { .. } }`. */
    readonly trailingProperty: CommentList,
    readonly trailingOptions: CommentList,
  ) {}

  static default(): ImportTypeComments {
    "use inline";
    return new ImportTypeComments(
      /* leadingImport */ CommentList.default(),
      /* leadingSource */ CommentList.default(),
      /* trailingSource */ CommentList.default(),
      /* leadingOptions */ [CommentList.default(), CommentList.default()],
      /* leadingProperty */ [CommentList.default(), CommentList.default()],
      /* atEndOfLineBeforeColon */ CommentList.default(),
      /* atEndOfLineAfterColon */ CommentList.default(),
      /* trailingKeyword */ CommentList.default(),
      /* leadingAttributes */ CommentList.default(),
      /* trailingProperty */ CommentList.default(),
      /* trailingOptions */ CommentList.default(),
    );
  }

  static new(ty: TypeNode, source: Span, options: ImportAttributes | null, f: Pinned<IrFormatterFormatter>): ImportTypeComments {
    const sourceComments = f.comments().ofName(source.start);
    const endOfTypeof = (ty.span().start + ("typeof".length >>> 0)) >>> 0;
    const kind = ty.kind();
    const isTypeof2 = kind.kind === TypeKindTag.Import && kind.isTypeof;
    const iterator = pinned(sourceComments.leading.iter());
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(isTypeof2 && next.prevTokenEnd() === endOfTypeof)) break;
      count++;
    }
    const [leadingImport, leadingSource]: [CommentList, CommentList] = sourceComments.leading.splitAt(count);
    if (options === null)
      return new ImportTypeComments(
        leadingImport,
        leadingSource,
        sourceComments.trailing,
        /* leadingOptions */ [CommentList.default(), CommentList.default()],
        /* leadingProperty */ [CommentList.default(), CommentList.default()],
        /* atEndOfLineBeforeColon */ CommentList.default(),
        /* atEndOfLineAfterColon */ CommentList.default(),
        /* trailingKeyword */ CommentList.default(),
        /* leadingAttributes */ CommentList.default(),
        /* trailingProperty */ CommentList.default(),
        /* trailingOptions */ CommentList.default(),
      );
    const outer = options.optionsSpan();
    const attributeComments = f.comments().ofNode(exprAsAstNodes(options.object));
    let afterSource = sourceComments.trailing;
    let beforeAttributes = attributeComments.leading;
    let afterAttributes = attributeComments.trailing;
    // `"a" /* 1 */, // 2 ⏎ { .. }`: before the `,`, or after it up to the end of its line.
    const ref = new Ref<CommentList>(afterSource);
    const beforeComma = takeUpTo(ref, Math.max(outer.start - 1, 0));
    afterSource = ref.value;
    const ref2 = new Ref<CommentList>(afterSource);
    const upTo = takeUpTo(ref2, outer.start);
    afterSource = ref2.value;
    const [onLineOfComma, afterComma]: [CommentList, CommentList] = upTo.splitAtEndOfLine();
    const keyword = options.keywordSpan().start;
    const attributes = options.bracesSpan().start;
    const ref3 = new Ref<CommentList>(beforeAttributes);
    const upTo2 = takeUpTo(ref3, outer.start);
    beforeAttributes = ref3.value;
    const ref4 = new Ref<CommentList>(afterSource);
    const upTo3 = takeUpTo(ref4, keyword);
    afterSource = ref4.value;
    const ref5 = new Ref<CommentList>(beforeAttributes);
    const upTo4 = takeUpTo(ref5, keyword);
    beforeAttributes = ref5.value;
    const ref6 = new Ref<CommentList>(afterSource);
    const result = takeUpTo(ref6, Math.max(attributes - 1, 0));
    afterSource = ref6.value;
    const [atEndOfLineBeforeColon, trailingKeyword]: [CommentList, CommentList] = result.splitAtEndOfLine();
    const trailingSource = sourceComments.trailing.slice(0, beforeComma.len() + onLineOfComma.len());
    const ref7 = new Ref<CommentList>(afterAttributes);
    const trailingProperty = takeUpTo(ref7, Math.max(outer.end - 1, 0));
    afterAttributes = ref7.value;
    return new ImportTypeComments(
      leadingImport,
      leadingSource,
      trailingSource,
      /* leadingOptions */ [afterComma, upTo2],
      /* leadingProperty */ [upTo3, upTo4],
      atEndOfLineBeforeColon,
      afterSource,
      trailingKeyword,
      beforeAttributes,
      trailingProperty,
      /* trailingOptions */ afterAttributes,
    );
  }

  /** The module specifier at `source`, with its comments. */
  formatSource(this: Pinned<ImportTypeComments>, source: Span): FormatWith {
    const { leadingSource: leading, trailingSource: trailing } = this;
    return formatWith(f => {
      formatLeadingCommentsFmt(asLeadingComments(leading), f);
      const isIgnored = hasIgnoreComment([leading], trailing, f);
      f.trackCursor(source, f2 => {
        if (isIgnored) {
          new FormatSuppressedNode(source).fmt(f2);
          return;
        }
        FormatLiteralStringToken.new(sourceTextTextFor(f2.sourceText(), source), false, StringLiteralParentKind.Expression).fmt(f2);
      });
      formatTrailingCommentsFmt(asTrailingComments(trailing), f);
    });
  }
}

/** Splits off the comments at the start of `comments` whose next token starts at or before `token_start`. */
function takeUpTo(comments: Ref<CommentList>, tokenStart: u32): CommentList {
  const iterator = pinned(comments.value.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.nextTokenStart() > tokenStart) break;
    count++;
  }
  const [front, rest]: [CommentList, CommentList] = comments.value.splitAt(count);
  comments.value = rest;
  return front;
}

/**
 * oxfmt prints `import('a' /* prettier-ignore * /)` as `import("a" /* prettier-ignore * /)`: a `prettier-ignore` comment
 * after a node applies to it only if it ends its line. In Prettier every comment of a node counts.
 */
function trailingIgnoreCommentHasToEndItsLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** True if a `prettier-ignore` comment applies to the ESTree node with the comments `leading` and `trailing`. */
function hasIgnoreComment(leading: Lasting<CommentList[]>, trailing: CommentList, f: Pinned<IrFormatterFormatter>): boolean {
  let found: boolean = false;
  for (const item of leading) {
    const iterator = pinned(item.iter());
    let holds: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (f.comments().isSuppressionComment(comment)) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const iterator = pinned(trailing.iter());
  let holds: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (f.comments().isSuppressionComment(comment) && (comment.hasNewlineAfter() || !trailingIgnoreCommentHasToEndItsLine(f))) {
      holds = true;
      break;
    }
  }
  return holds;
}

/**
 * ```ts
 * import("a", {          import(
 *   with: { b: "c" },      "a",
 * })                       { with: { b: "c" } }
 *                        )
 * ```
 *
 * Prettier is on the left: the options are the last argument of a call. oxfmt is on the right.
 */
function importTypeOptionsGetTheirOwnLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `("a", { with: { type: "json" } })`. Prettier's `printCallArguments` for a string and an object. */
function writeImportTypeArguments(
  source: Span,
  options: ImportAttributes,
  comments: Pinned<ImportTypeComments>,
  f: Pinned<IrFormatterFormatter>,
): void {
  const formatSource = pinned(memoized(comments.formatSource(source)));
  const doesSourceBreak = formatSource.inspect(f).getWillBreak();
  const all: Lasting<CommentList[]> = [comments.leadingOptions[0], comments.leadingOptions[1]];
  const hasComments = !(all.every(x => x.isEmpty()) && comments.trailingOptions.isEmpty());
  const formatOptions = pinned(
    memoized(
      formatWith(f2 => {
        const commentLists: Lasting<CommentList[]> = [comments.leadingOptions[0], comments.leadingOptions[1]];
        for (const comments of commentLists) {
          formatLeadingCommentsFmt(asLeadingComments(comments), f2);
        }
        if (hasIgnoreComment([comments.leadingOptions[0], comments.leadingOptions[1]], comments.trailingOptions, f2)) {
          new FormatSuppressedNode(options.optionsSpan()).fmt(f2);
        } else {
          writeImportTypeOptions(options, comments, f2);
        }
        formatTrailingCommentsFmt(asTrailingComments(comments.trailingOptions), f2);
      }),
    ),
  );
  const doOptionsBreak = formatOptions.inspect(f).getWillBreak();
  const commentLists: Lasting<CommentList[]> = [comments.leadingOptions[0], comments.leadingOptions[1]];
  const commentLists2: Lasting<CommentList[]> = [comments.leadingOptions[0], comments.leadingOptions[1]];
  let firstComment: CommentsComment | null = null;
  outer: for (const part of commentLists2) {
    const iterator = part.intoIter();
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      firstComment = next;
      break outer;
    }
  }
  const hasEmptyLine =
    sourceTextGetLinesBefore(f.sourceText(), options.optionsSpan(), firstComment !== null ? firstComment.span() : null, true) > 1;
  const head = (f2: Pinned<IrFormatterFormatter>): void => {
    if (hasEmptyLine) {
      write(f2, formatSource, ",", emptyLine());
      return;
    }
    write(f2, formatSource, ",", softLineBreakOrSpace());
  };
  const writeIndented = (f2: Pinned<IrFormatterFormatter>, shouldExpand: boolean): void => {
    const content = (): void => {
      write(f2, "(");
      inSoftBlockIndent(f2, () => {
        head(f2);
        formatOptions.fmt(f2);
      });
      write(f2, ")");
    };
    inGroup(f2, content, null, shouldExpand);
  };
  if (hasComments) return writeIndented(f, doesSourceBreak || doOptionsBreak);
  if (doesSourceBreak || hasEmptyLine) return writeIndented(f, true);
  const flat = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, "(");
    head(f2);
    write(f2, formatOptions, ")");
  };
  const expanded = (f2: Pinned<IrFormatterFormatter>): void => writeIndented(f2, true);
  if (!doOptionsBreak && importTypeOptionsGetTheirOwnLine(f)) {
    writeBestFitting(f, [captureVariant(f, flat), captureVariant(f, expanded)]);
    return;
  }
  const expandedOptions = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, "(");
    head(f2);
    write(f2, group(formatOptions).withShouldExpand(true), ")");
  };
  if (doOptionsBreak) {
    expandParent().fmt(f);
    writeBestFitting(f, [captureVariant(f, expandedOptions), captureVariant(f, expanded)]);
    return;
  }
  writeBestFitting(f, [captureVariant(f, flat), captureVariant(f, expandedOptions), captureVariant(f, expanded)]);
}

/**
 * ```ts
 * type A = import("a", {          type A = import("a", {
 *   with: // comment                // comment
 *     { type: "json" },             with: { type: "json" },
 * });                             });
 * ```
 *
 * oxfmt is on the left, Prettier on the right.
 */
function commentsAtEndOfLineStayAfterColon(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `{ with: { type: "json" } }`. It's an object literal, but the HIR only has the inner object's properties. */
function writeImportTypeOptions(options: ImportAttributes, comments: Pinned<ImportTypeComments>, f: Pinned<IrFormatterFormatter>): void {
  const outer = options.optionsSpan();
  const keyword = options.keywordSpan();
  const inner = options.bracesSpan();
  const entries = options.entries();
  const hasSpace = f.options().bracketSpacing;
  const attributes = exprAsAstNodes(options.object);
  const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
    formatLeadingCommentsFmt(asLeadingComments(comments.leadingAttributes), f2);
    if (hasIgnoreComment([comments.leadingAttributes], CommentList.empty(), f2)) {
      new FormatSuppressedNode(inner).fmt(f2);
      return;
    }
    const first = entries.first(Prop);
    if (first === null) {
      write(f2, "{", formatDanglingCommentsWithSoftBlockIndent(danglingComments(attributes)), "}");
      return;
    }
    const formatEntries = formatWith(f3 => {
      const trailingSeparator = formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f3.options());
      const room = pinned(f3.joinNodesWithSoftLine());
      room.entriesWithTrailingSeparator<Prop, Pinned<Iter<Prop>>, FormatSeparatedElement<Prop>>(
        entries.iter(),
        ",",
        trailingSeparator,
        formatSeparatedIterNext_AstListIterDeclPropDeclProp,
      );
    });
    const braces = group<[string, BlockIndent<FormatWith>, string]>(["{", softBlockIndentWithMaybeSpace(formatEntries, hasSpace), "}"]);
    const beforeFirst = Span.before(inner.start, first.span());
    braces
      .withShouldExpand(f2.options().expand === Expand.Auto && sourceTextContainsNewline(f2.sourceText(), beforeFirst))
      .withStaysExpanded(f2.options().expand === Expand.Auto)
      .fmt(f2);
  };
  const formatProperty = (f2: Pinned<IrFormatterFormatter>): void => {
    const all: Lasting<CommentList[]> = [comments.leadingProperty[0], comments.leadingProperty[1]];
    for (const comments of all) {
      formatLeadingCommentsFmt(asLeadingComments(comments), f2);
    }
    if (hasIgnoreComment([comments.leadingProperty[0], comments.leadingProperty[1]], comments.trailingProperty, f2)) {
      write(
        f2,
        new FormatSuppressedNode(keyword.to(inner)),
        asTrailingComments(comments.trailingProperty),
        FormatTrailingCommas.ES5 as FormatTrailingCommas,
      );
      return;
    }
    const { atEndOfLineBeforeColon: atEndOfLine, atEndOfLineAfterColon: atEndOfLine2 } = comments;
    const stayAfterColon = commentsAtEndOfLineStayAfterColon(f2);
    if (!stayAfterColon) {
      for (const comments of [atEndOfLine, atEndOfLine2] as const) {
        formatLeadingCommentsFmt(asLeadingComments(comments), f2);
      }
    }
    write(f2, sourceText(keyword), asTrailingComments(comments.trailingKeyword), ":");
    if (stayAfterColon) {
      for (const comments of [atEndOfLine, atEndOfLine2] as const) {
        formatTrailingCommentsFmt(asTrailingComments(comments), f2);
      }
    }
    // Prettier's `printAssignment` layout `break-after-operator`.
    const iterator = pinned(comments.leadingAttributes.iter());
    let found: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.hasNewlineAfter() || commentIsIndentableBlock(comment)) {
        found = true;
        break;
      }
    }
    let breaksAfterColon = found;
    if (!breaksAfterColon) {
      breaksAfterColon = stayAfterColon;
      if (breaksAfterColon) {
        const commentLists: Lasting<CommentList[]> = [atEndOfLine, atEndOfLine2];
        breaksAfterColon = commentLists.some(x => !x.isEmpty());
      }
    }
    if (breaksAfterColon) {
      inGroup(
        f2,
        () => {
          inIndent(f2, () => {
            write(f2, softLineBreakOrSpace());
            formatInner(f2);
          });
        },
        null,
        stayAfterColon,
      );
    } else {
      write(f2, space());
      formatInner(f2);
    }
    write(f2, asTrailingComments(comments.trailingProperty), FormatTrailingCommas.ES5 as FormatTrailingCommas);
  };
  const part1 = f.options().expand === Expand.Auto && sourceTextContainsNewline(f.sourceText(), Span.before(outer.start, keyword));
  inGroup(
    f,
    () => {
      write(f, "{");
      inSoftBlockIndentWithMaybeSpace(f, formatProperty, hasSpace);
      write(f, "}");
    },
    null,
    part1,
    f.options().expand === Expand.Auto,
  );
}

/** `a is T`, `asserts a`, `asserts a is T` */
export function writeTsTypePredicate(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Predicate) return;
  const typeAnnotation = kind.ty;
  const asserts = kind.asserts;
  if (f.file().isFlow && writeChecksPredicate(ty, f)) return;
  const ident = ty.predicateParam();
  const parameter = ident !== null ? identifier(ident) : null;
  write(f, asserts ? predicatePrefix(ty) : null);
  if (typeAnnotation === null) {
    write(f, parameter);
    return;
  }
  write(f, parameter, space(), "is", space(), new FormatTypeOfPredicate(typeAnnotation));
}
