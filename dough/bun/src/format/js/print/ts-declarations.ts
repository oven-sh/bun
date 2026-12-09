"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { withNodeMarks } from "../../cursor.ts";
import {
  type BlockIndent,
  type FormatWith,
  type Line,
  blockIndent,
  expandParent,
  formatWith,
  group,
  hardLineBreak,
  inBlockIndent,
  inGroup,
  inIndent,
  inIndentIfGroupBreaks,
  inSoftLineIndentOrSpace,
  indent as buildersIndent,
  lineSuffixBoundary,
  softBlockIndent,
  softLineBreakOrSpace,
  space,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesSpan, typeNodeAsAstNodes } from "../ast-nodes.ts";
import { type FormatSeparatedElement, formatSeparatedIterNext_AstListIterDeclEnumMemberDeclEnumMember } from "../builders.ts";
import { CommentList, type OwnedComments, commentIsIndentableBlock } from "../comments.ts";
import {
  type NameWithoutComments,
  formatIgnorableName,
  formatName,
  formatNode,
  identifier,
  nameWithoutComments,
  typeNodeFmt,
  writeIgnoredNode,
} from "../format.ts";
import { isEmptyBlock } from "./block-statement.ts";
import { isOpaqueType, isUnknownMembersMark, writeExplicitTypeOfEnum, writeOpaqueType, writePseudoTypeAlias } from "./flow.ts";
import { FormatStringLiteral } from "./import-declaration.ts";
import { groupsSingleTypeIntersection } from "./intersection-type.ts";
import { FormatStatements } from "./program.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { entityName, writeTsInterfaceSignatures } from "./ts-types.ts";
import { FormatTSTypeParametersOptions, typeParameters as printTypeParametersTypeParameters } from "./type-parameters.ts";
import {
  typeAliasUnionBreaksAfterOperator,
  unionBreaksOnePerLine,
  unionPrintsItself,
  unionPrintsOwnComments,
  writeTsUnionTypeIn,
} from "./union-type.ts";
import { sourceTextTextFor } from "../source-text.ts";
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
  formatDanglingCommentsWithSoftBlockIndent,
  formatTrailingCommentsFmt,
} from "../trivia.ts";
import { AssignmentLikeLayout } from "../utils/assignment-like.ts";
import { FormatKey, keyRequiresQuotes } from "../utils/object.ts";
import { writeSpaceBeforeBody } from "../utils/statement-body.ts";
import { shouldHugType, withoutLoneOperator } from "../utils/typescript.ts";
import {
  FormatTrailingCommas,
  TrailingSeparator,
  flavorIsOxfmt,
  formatTrailingCommasTrailingSeparator,
  quotePropertiesIsConsistent,
} from "../../options.ts";
import {
  type Alias,
  type Enum,
  EnumMember,
  type ImportEquals,
  ImportEqualsTargetKind,
  type Interface,
  Member,
  Modifier,
  type Module,
  ModuleNameKind,
  TypeParam,
} from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter } from "../../../lint/ast/index.ts";
import { type Stmt, StmtKindTag } from "../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { FLAGS_AMBIENT, FLAGS_CONST, FLAGS_TYPE_ONLY, FnKind } from "../../../sema/hir.ts";

function isDeclared(statement: Stmt): boolean {
  return statement.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT);
}

/**
 * An interface's name or type parameters, with the comments it owns in `owned`. Prettier's `printClass` indents the
 * trailing comments.
 */
function writePartOfInterfaceHead<Part extends FormatWith | NameWithoutComments>(
  owned: OwnedComments,
  part: Part,
  f: Pinned<IrFormatterFormatter>,
): void {
  const trailingComments: FormatTrailingComments = asTrailingComments(owned.trailing);
  write(f, asLeadingComments(owned.leading), part);
  if (onlyCommentsAtEndOrStartOfLineAreIndented(f)) {
    const iterator = pinned(owned.trailing.iter());
    let found: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.hasNewlineBefore() || comment.hasNewlineAfter()) {
        found = true;
        break;
      }
    }
    if (!found) {
      formatTrailingCommentsFmt(trailingComments, f);
      return;
    }
  }
  buildersIndent<FormatTrailingComments>(trailingComments).fmt(f);
}

/**
 * ```ts
 * interface A /**        interface A /**
 *  * comment                * comment
 *  * /                       * /
 *   extends B {}           extends B {}
 * ```
 *
 * oxfmt is on the left, Prettier on the right.
 */
function onlyCommentsAtEndOrStartOfLineAreIndented(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * ```ts
 * interface A< // comment      interface A< // comment
 *   T,                           T,
 * > extends B {}               >
 *                                extends B {}
 * ```
 *
 * oxfmt is on the left, Prettier on the right. The comment trails the name.
 */
function onlyCommentsBeforeExtendsBreakTheHead(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `interface A<T> extends B { .. }`. Prettier's `printClass`. */
export function writeTsInterfaceDeclaration(statement: Stmt, interface_: Interface, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (f.file().isFlow && isOpaqueType(statement, f)) {
    writeOpaqueType(statement, interface_, f);
    return;
  }
  const name = interface_.getName().span();
  const typeParams = interface_.typeParams();
  const extends_ = interface_.extends();
  const nameComments = f.comments().ofName(name.start);
  const typeParametersNode: AstNodes = {
    kind: AstNodesKind.TSTypeParameterDeclaration,
    value: { kind: NodeKind.Stmt, value: statement },
  };
  const typeParametersComments = f.comments().ofNode(typeParametersNode);
  // Prettier's `shouldPrintClassInGroupMode`: the head can break before `extends`.
  let holds: boolean =
    extends_.getLen(TypeNode) > 1 ||
    (!nameComments.trailing.isEmpty() && !(onlyCommentsBeforeExtendsBreakTheHead(f) && typeParams.angleBracketsSpan2() !== null)) ||
    !typeParametersComments.trailing.isEmpty();
  if (!holds) {
    const first = extends_.first(TypeNode);
    if (first !== null) {
      const kind = first.kind();
      if (kind.kind === TypeKindTag.Ref) {
        const { name, args } = kind;
        holds = name.len() > 1 && args.isEmpty(TypeNode);
      } else if (kind.kind === TypeKindTag.Heritage) {
        const { expr, args } = kind;
        const exprKind = expr.kind();
        holds = (exprKind.kind === ExprKindTag.Dot || exprKind.kind === ExprKindTag.Index) && args.isEmpty(TypeNode);
      } else {
        holds = false;
      }
    } else {
      holds = false;
    }
  }
  const groupMode = holds;
  const formatNameAndTypeParameters = (f2: Pinned<IrFormatterFormatter>): void => {
    writePartOfInterfaceHead(nameComments, nameWithoutComments(name), f2);
    if (typeParams.angleBracketsSpan2() !== null) {
      const options = new FormatTSTypeParametersOptions(null, true);
      const typeParameters = formatWith(f3 => {
        if (typeParametersComments.isIgnored) {
          writeIgnoredNode(typeParametersNode, f3);
          return;
        }
        f3.trackCursor(astNodesSpan(typeParametersNode), f4 => {
          printTypeParametersTypeParameters(typeParams, { kind: NodeKind.Stmt, value: statement })
            .withOptions(options)
            .writeWithoutComments(f4);
        });
      });
      writePartOfInterfaceHead(typeParametersComments, typeParameters, f2);
      return;
    }
  };
  // Prettier's `printHeritageClauses`.
  const formatExtends = (f2: Pinned<IrFormatterFormatter>): void => {
    if (extends_.isEmpty(TypeNode)) return;
    const commentsBeforeKeyword = f2.comments().ofNode({ kind: AstNodesKind.TSInterfaceDeclaration, value: statement }).dangling;
    const formatCommentsBeforeKeyword: FormatDanglingComments = {
      isFormatDanglingComments: true,
      kind: FormatDanglingCommentsKind.Comments,
      comments: commentsBeforeKeyword,
      indent: DanglingIndentMode.None,
    };
    const heritage = (f3: Pinned<IrFormatterFormatter>): void => {
      const room = pinned(f3.joinWith(softLineBreakOrSpace()));
      room.entriesWithTrailingSeparator<Line, TypeNode, Pinned<Iter<TypeNode>>, typeof TypeNode>(
        extends_.iter(),
        ",",
        TrailingSeparator.Disallowed,
        TypeNode,
      );
    };
    if (extends_.getLen(TypeNode) > 1) {
      write(f2, softLineBreakOrSpace(), formatCommentsBeforeKeyword, !commentsBeforeKeyword.isEmpty() ? hardLineBreak() : null, "extends");
      inGroup(f2, () => {
        inSoftLineIndentOrSpace(f2, heritage);
      });
      return;
    }
    const formatExtends2 = space();
    if (groupMode) {
      write(f2, softLineBreakOrSpace());
      inGroup(f2, () => {
        write(f2, "extends", formatExtends2, formatCommentsBeforeKeyword);
        heritage(f2);
      });
      return;
    }
    write(f2, space());
    write(f2, "extends", formatExtends2, formatCommentsBeforeKeyword);
    heritage(f2);
  };
  const body: AstNodes = { kind: AstNodesKind.TSInterfaceBody, value: statement };
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, isDeclared(statement) ? "declare " : null, "interface", space());
    if (groupMode) {
      inGroup(f2, () => {
        formatNameAndTypeParameters(f2);
        inIndent(f2, formatExtends);
      });
    } else {
      formatNameAndTypeParameters(f2);
      formatExtends(f2);
    }
    writeSpaceBeforeBody(body, f2);
    formatNode(body, f2, f3 => {
      write(f3, "{");
      if (interface_.members().isEmpty(Member)) {
        formatDanglingCommentsFmt(formatDanglingCommentsWithBlockIndent(danglingComments(body)), f3);
      } else {
        inBlockIndent(f3, f4 => {
          writeTsInterfaceSignatures(interface_.members(), f4);
        });
      }
      write(f3, "}");
    });
  };
  inGroup(f, content);
}

/** `type A = B`. Prettier's `printTypeAlias`, plus what its `printAssignment` does if the right side is a type. */
export function writeTsTypeAliasDeclaration(statement: Stmt, alias: Alias, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (f.file().isFlow && writePseudoTypeAlias(statement, alias, f)) return;
  const ty = withoutLoneOperator(alias.ty());
  const rightNode = typeNodeAsAstNodes(ty);
  const commentsAfterOperator = commentsAfterTypeAliasOperator(statement, f);
  const hasLineCommentOnOperatorLine =
    !commentsAfterOperator.isEmpty() ||
    (typeAliasCommentsStayAroundOperator(f) &&
      isSomeAnd(commentsTrailingTypeAliasLeftSide(statement, f).last(), commentsTrailingTypeAliasLeftSide2 =>
        commentsTrailingTypeAliasLeftSide2.isLine(),
      ));
  const layout = hasLineCommentOnOperatorLine ? AssignmentLikeLayout.BreakAfterOperator : typeAliasLayout(statement, alias, ty, f);
  const left = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, isDeclared(statement) ? "declare " : null, "type ", identifier(alias.getName()));
    if (alias.typeParams().angleBracketsSpan2() !== null) {
      const options = new FormatTSTypeParametersOptions(null, true);
      const typeParameters = printTypeParametersTypeParameters(alias.typeParams(), { kind: NodeKind.Stmt, value: statement }).withOptions(
        options,
      );
      const node: AstNodes = {
        kind: AstNodesKind.TSTypeParameterDeclaration,
        value: { kind: NodeKind.Stmt, value: statement },
      };
      formatNode(node, f2, f3 => {
        typeParameters.writeWithoutComments(f3);
      });
      return;
    }
  };
  const right = (f2: Pinned<IrFormatterFormatter>): void => {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Union) {
      const types = kind.value;
      if (layout === AssignmentLikeLayout.BreakAfterOperator && unionPrintsOwnComments(ty, f2) && !f2.comments().isIgnored(rightNode)) {
        withNodeMarks(ty.span(), f2, f3 => {
          writeTsUnionTypeIn(ty, types, true, f3);
        });
        return;
      }
    }
    if (!ty.eq(alias.ty()) && alias.ty().kind().kind === TypeKindTag.Intersection && groupsSingleTypeIntersection(f2)) {
      group(ty).fmt(f2);
      return;
    }
    typeNodeFmt(ty, f2);
  };
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    if (layout === AssignmentLikeLayout.BreakLeftHandSide) left(f2);
    else {
      inGroup(f2, left);
    }
    write(f2, space(), "=", asTrailingComments(commentsAfterOperator));
    switch (layout as AssignmentLikeLayout) {
      case AssignmentLikeLayout.BreakAfterOperator:
        if (typeAliasCommentsStayAroundOperator(f2) && (hasLineCommentOnOperatorLine || ty.kind().kind !== TypeKindTag.Cond)) {
          // A line comment that was printed after the `=` stays there.
          inSoftLineIndentOrSpace(f2, right);
          return;
        }
        inGroup(f2, () => inSoftLineIndentOrSpace(f2, right));
        return;
      case AssignmentLikeLayout.BreakLeftHandSide:
        space().fmt(f2);
        inGroup(f2, right);
        return;
      case AssignmentLikeLayout.NeverBreakAfterOperator:
        space().fmt(f2);
        right(f2);
        return;
      default: {
        const groupId = f2.groupId("assignment_like");
        write(f2, group(buildersIndent(softLineBreakOrSpace())).withGroupId(groupId), lineSuffixBoundary());
        inIndentIfGroupBreaks(f2, right, groupId);
        return;
      }
    }
  };
  inGroup(f, content);
  write(f, new OptionalSemicolon());
}

/**
 * oxfmt follows Prettier 3.8: a comment that ends the line of a type alias's left side, or the `=`'s line, stays
 * there. In 3.9 it leads the type.
 *
 * ```ts
 * type A = // comment      type A =
 *   B;                       // comment
 *                            B;
 * ```
 */
function typeAliasCommentsStayAroundOperator(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** The trailing comments of the type alias `statement`'s name, or of its type parameters if it has any. */
export function commentsTrailingTypeAliasLeftSide(statement: Stmt, f: Pinned<IrFormatterFormatter>): CommentList {
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.TypeAlias) return CommentList.empty();
  const alias = kind.value;
  if (alias.typeParams().angleBracketsSpan2() !== null) {
    const typeParameters: AstNodes = {
      kind: AstNodesKind.TSTypeParameterDeclaration,
      value: { kind: NodeKind.Stmt, value: statement },
    };
    return f.comments().ofNode(typeParameters).trailing;
  }
  return f.comments().ofName(alias.getName().span().start).trailing;
}

/**
 * See [`typeAliasCommentsStayAroundOperator`]: the comments that stay after the `=` are dangling comments of the
 * type alias `statement`.
 */
export function commentsAfterTypeAliasOperator(statement: Stmt, f: Pinned<IrFormatterFormatter>): CommentList {
  if (f.isQuiet()) return CommentList.empty();
  return f.comments().ofNode({ kind: AstNodesKind.TSTypeAliasDeclaration, value: statement }).dangling;
}

/** Prettier's `chooseLayout` for the type alias `alias`, whose type is `ty`. */
function typeAliasLayout(statement: Stmt, alias: Alias, ty: TypeNode, f: Pinned<IrFormatterFormatter>): AssignmentLikeLayout {
  const leadingComments = f.isQuiet() ? CommentList.empty() : f.comments().ofNode(typeNodeAsAstNodes(ty)).leading;
  const kind = ty.kind();
  let shouldBreakAfterOperator: boolean;
  matched: {
    switch (kind.kind) {
      case TypeKindTag.Union: {
        const types = kind.value;
        if (!unionBreaksOnePerLine(f) && !shouldHugType(types, f)) {
          shouldBreakAfterOperator = true;
          break matched;
        }
        break;
      }
    }
    if (typeAliasCommentsStayAroundOperator(f)) {
      const iterator = pinned(leadingComments.iter());
      let found: boolean = false;
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        if (commentIsIndentableBlock(comment)) {
          found = true;
          break;
        }
      }
      if (found) {
        shouldBreakAfterOperator = true;
        break matched;
      }
    }
    switch (kind.kind) {
      case TypeKindTag.Union:
        if (typeAliasCommentsStayAroundOperator(f) && unionPrintsItself(ty, f)) {
          // The union decides where it breaks, unless it leaves that to the `=`.
          shouldBreakAfterOperator = typeAliasUnionBreaksAfterOperator(statement, ty, f);
          break matched;
        }
        break;
      case TypeKindTag.Cond: {
        const { check_, extends_ } = kind;
        let experimentalTernaries = f.options().experimentalTernaries;
        if (!experimentalTernaries) {
          const kind = check_.kind();
          const holds =
            kind.kind === TypeKindTag.Fn
              ? kind.value.kind() === FnKind.FunctionType && !kind.value.typeParams().isEmpty(TypeParam)
              : kind.kind === TypeKindTag.Ref
                ? !kind.args.isEmpty(TypeNode)
                : false;
          experimentalTernaries = holds;
        }
        let holds = experimentalTernaries;
        if (!holds) {
          const kind = extends_.kind();
          const holds2 =
            kind.kind === TypeKindTag.Fn
              ? kind.value.kind() === FnKind.FunctionType && !kind.value.typeParams().isEmpty(TypeParam)
              : kind.kind === TypeKindTag.Ref
                ? !kind.args.isEmpty(TypeNode)
                : false;
          holds = holds2;
        }
        if (holds) {
          // Flow's `StringLiteralTypeAnnotation`
          shouldBreakAfterOperator = true;
          break matched;
        }
        break;
      }
      case TypeKindTag.StringLit:
        if (f.file().isJs) {
          shouldBreakAfterOperator = true;
          break matched;
        }
        break;
    }
    const iterator = pinned(leadingComments.iter());
    let found: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.hasNewlineAfter() || commentIsIndentableBlock(comment)) {
        found = true;
        break;
      }
    }
    shouldBreakAfterOperator = found;
  }
  if (shouldBreakAfterOperator) return AssignmentLikeLayout.BreakAfterOperator;
  // Prettier's `isComplexTypeAliasParams`.
  const params = alias.typeParams();
  if (params.getLen(TypeParam) > 1 && params.some(TypeParam, param => param.constraint() !== null || param.default() !== null))
    return AssignmentLikeLayout.BreakLeftHandSide;
  // The union decides where it breaks, even if it has nowhere to break.
  if (unionBreaksOnePerLine(f) && unionPrintsItself(ty, f)) return AssignmentLikeLayout.NeverBreakAfterOperator;
  return AssignmentLikeLayout.Fluid;
}

/** `enum A { B, C = 1 }` */
export function writeTsEnumDeclaration(statement: Stmt, declaration: Enum, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const found = statement.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_CONST);
  write(f, isDeclared(statement) ? "declare " : null, found ? "const " : null, "enum", space());
  const body: AstNodes = { kind: AstNodesKind.TSEnumBody, value: statement };
  identifier(declaration.getName()).fmt(f);
  writeSpaceBeforeBody(body, f);
  formatNode(body, f, f2 => {
    if (f2.file().isFlow) writeExplicitTypeOfEnum(declaration, f2);
    writeTsEnumBody(body, declaration, f2);
  });
}

function writeTsEnumBody(body: AstNodes, declaration: Enum, f: Pinned<IrFormatterFormatter>): void {
  write(f, "{");
  const members = declaration.members();
  if (members.isEmpty(EnumMember)) {
    write(f, formatDanglingCommentsWithSoftBlockIndent(danglingComments(body)), expandParent());
  } else {
    // Prettier's `printObject`: an enum's group breaks even when it's empty.
    const isConsistent = quotePropertiesIsConsistent(f.options().quoteProperties);
    if (isConsistent) {
      const found = members.some(EnumMember, member => {
        const key = member.key();
        return key !== null && keyRequiresQuotes(key, { kind: AstNodesKind.TSEnumMember, value: member }, f);
      });
      f.context.pushQuoteNeeded(found);
    }
    inBlockIndent(f, f2 => {
      // Flow's `enum A { /* comment */ ... }`
      const comments = f2.comments().ofNode(body).dangling;
      write(
        f2,
        {
          isFormatDanglingComments: true,
          kind: FormatDanglingCommentsKind.Comments,
          comments,
          indent: DanglingIndentMode.None,
        } as FormatDanglingComments,
        !comments.isEmpty() ? hardLineBreak() : null,
      );
      const member = members.last(EnumMember);
      const trailingSeparator =
        member !== null && isUnknownMembersMark(member)
          ? TrailingSeparator.Disallowed
          : formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f2.options());
      const room = pinned(f2.joinNodesWithSoftLine());
      room.entriesWithTrailingSeparator<EnumMember, Pinned<Iter<EnumMember>>, FormatSeparatedElement<EnumMember>>(
        members.iter(),
        ",",
        trailingSeparator,
        formatSeparatedIterNext_AstListIterDeclEnumMemberDeclEnumMember,
      );
    });
    if (isConsistent) f.context.popQuoteNeeded();
  }
  write(f, "}");
}

/** `A`, `A = 1`, `"a" = 1` */
export function writeTsEnumMember(member: EnumMember, f: Pinned<IrFormatterFormatter>): void {
  if (isUnknownMembersMark(member)) {
    write(f, "...");
    return;
  }
  const key = member.key();
  if (key !== null) {
    // `["a"]` prints as `"a"`. Only a template keeps its brackets.
    const isComputed = key.isComputed() && startsWithText(sourceTextTextFor(f.sourceText(), key.innerSpan(f.file())), "`");
    const key2 = FormatKey.new(key, { kind: AstNodesKind.TSEnumMember, value: member });
    write(f, isComputed ? "[" : null, key2, isComputed ? "]" : null);
  }
  const init: Expr | null = member.init();
  if (init !== null) {
    write(f, space(), "=", space(), init);
  }
}

/** `namespace A.B { .. }`, `declare module "a" { .. }`, `declare global { .. }` */
export function writeTsModuleDeclaration(statement: Stmt, module: Module, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const innermost = module.innermost();
  const bodySpan = innermost.bodySpan();
  write(f, isDeclared(statement) ? "declare " : null);
  const name = module.getName();
  switch (name.kind) {
    case ModuleNameKind.Global:
      formatName(module.nameSpan(), f, f2 => {
        write(f2, "global");
      });
      break;
    case ModuleNameKind.String: {
      const name2 = name.value;
      write(f, "module", space(), new FormatStringLiteral(name2.span()));
      break;
    }
    case ModuleNameKind.Ident: {
      const name2 = name.value;
      const keyword = module.usesModuleKeyword() ? "module" : "namespace";
      write(f, keyword, space(), identifier(name2));
      break;
    }
  }
  let current = module;
  for (let nested = current.nested(); nested !== null; nested = current.nested()) {
    const name = nested.getName();
    if (name.kind === ModuleNameKind.Ident) {
      const name2 = name.value;
      write(f, ".", identifier(name2));
    }
    current = nested;
  }
  if (bodySpan === null) {
    new OptionalSemicolon().fmt(f);
    return;
  }
  const body: AstNodes = { kind: AstNodesKind.TSModuleBlock, value: statement };
  writeSpaceBeforeBody(body, f);
  formatNode(body, f, f2 => {
    write(f2, "{");
    const emptyBlock = isEmptyBlock(innermost.body());
    if (emptyBlock && f2.file().isFlow && !module.usesModuleKeyword() && !f2.comments().hasCommentInSpan(bodySpan)) {
      // Prettier's `printBlock` doesn't know Flow's `declare namespace`.
      hardLineBreak().fmt(f2);
    } else if (emptyBlock) {
      formatDanglingCommentsFmt(formatDanglingCommentsWithBlockIndent(danglingComments(body)), f2);
    } else {
      blockIndent(new FormatStatements(innermost.body())).fmt(f2);
    }
    write(f2, "}");
  });
}

/** oxfmt prints `require(/* comment * / "a")` on three lines, whatever the comment is. */
function requireWithCommentBreaks(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `import a = require("a")`, `import a = b.c` */
export function writeTsImportEqualsDeclaration(statement: Stmt, import_: ImportEquals, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(
    f,
    "import",
    space(),
    (import_.flags() & FLAGS_TYPE_ONLY) !== 0 ? "type " : null,
    identifier(import_.getName()),
    space(),
    "=",
    space(),
  );
  const target = import_.target();
  const requireSpan = import_.requireSpan();
  const span = statement.moduleSpecifierSpan();
  if (target.kind === ImportEqualsTargetKind.Entity) {
    const name = target.value;
    entityName(name).fmt(f);
  } else if (target.kind === ImportEqualsTargetKind.Require && requireSpan !== null && span !== null) {
    formatIgnorableName(requireSpan, f, f2 => {
      const expression = new FormatStringLiteral(span);
      const hasCommentInSpan = f2.comments().hasCommentInSpan(requireSpan);
      if (hasCommentInSpan && requireWithCommentBreaks(f2)) {
        write(f2, "require(", blockIndent(expression), ")");
        return;
      }
      if (hasCommentInSpan) {
        group<[string, BlockIndent<FormatStringLiteral>, string]>(["require(", softBlockIndent(expression), ")"]).fmt(f2);
        return;
      }
      write(f2, "require(", expression, ")");
    });
  }
  new OptionalSemicolon().fmt(f);
}

/** `export = a` */
export function writeTsExportAssignment(expression: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, "export = ", expression, new OptionalSemicolon());
}

/** `export as namespace a` */
export function writeTsNamespaceExportDeclaration(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const ident = statement.namespaceExportName();
  const id = ident !== null ? identifier(ident) : null;
  write(f, "export as namespace ", id, new OptionalSemicolon());
}
