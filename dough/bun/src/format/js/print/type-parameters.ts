"use on demand";
"use among threads";
import { endsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import {
  type Line,
  group,
  inGroup,
  inSoftBlockIndent,
  indent,
  indentIfGroupBreaks,
  lineSuffixBoundary,
  softLineBreakOrSpace,
  space,
} from "../../ir/builders.ts";
import type { GroupId } from "../../ir/element.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, typeNodeAsAstNodes } from "../ast-nodes.ts";
import { type FormatSeparatedElement, formatSeparatedIterNext_AstListIterDeclTypeParamDeclTypeParam } from "../builders.ts";
import { exprArrowFunction } from "../fields.ts";
import { formatNode, identifier } from "../format.ts";
import { writeTypeParameterBound as printFlowWriteTypeParameterBound, writeTypeParameterModifiers } from "./flow.ts";
import { DanglingIndentMode, FormatDanglingCommentsKind, formatDanglingCommentsFmt } from "../trivia.ts";
import { isTestCallExpressionInFlavor } from "../utils/call-expression.ts";
import { isObjectLikeType, isSimpleType, shouldHugType, withoutLoneOperator } from "../utils/typescript.ts";
import { FormatTrailingCommas, TrailingSeparator, flavorIsOxfmt, formatTrailingCommasTrailingSeparator } from "../../options.ts";
import { TypeParam } from "../../../lint/ast/decl.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../../lint/ast/ty.ts";
import { type Node, NodeKind } from "../../../lint/ast/walk.ts";
import { FLAGS_CONST, FLAGS_IN, FLAGS_OUT } from "../../../sema/hir.ts";

/** `const in out T extends C = D` */
export function writeTsTypeParameter(param: TypeParam, f: Pinned<IrFormatterFormatter>): void {
  const flags = param.flags();
  const isFlow = f.file().isFlow;
  if (isFlow) {
    writeTypeParameterModifiers(param, f);
  } else if (flags !== 0) {
    const all: Lasting<[u32, string][]> = [
      [FLAGS_CONST, "const"],
      [FLAGS_IN, "in"],
      [FLAGS_OUT, "out"],
    ];
    for (const [flag, keyword] of all) if ((flags & flag) >>> 0 === flag) write(f, keyword, space());
  }
  identifier(param.getName()).fmt(f);
  const constraint = param.constraint();
  if (constraint !== null && isFlow) printFlowWriteTypeParameterBound(param, constraint, f);
  else if (constraint !== null) writeTypeParameterBound("extends", constraint, f);
  const default_ = param.default();
  if (default_ !== null) writeTypeParameterBound("=", default_, f);
}

/** ` extends T`, ` = T` */
function writeTypeParameterBound(operator: string, ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  // A union that breaks starts with a line break. If there's also one after the operator, Prettier prints both. The
  // empty text keeps the printer from merging them.
  const groupId = f.groupId("bound");
  const kind = ty.kind();
  const isUnion = kind.kind === TypeKindTag.Union && kind.value.getLen(TypeNode) > 1;
  write(
    f,
    space(),
    operator,
    group(indent(softLineBreakOrSpace())).withGroupId(groupId),
    lineSuffixBoundary(),
    indentIfGroupBreaks<[string | null, TypeNode]>([isUnion ? "" : null, ty], groupId),
  );
}

/** Prettier's `shouldForceTrailingComma`: `<T,>() => {}` in a `.tsx` file, where `<T>` would start an element. */
function shouldForceTrailingCommaForArrowFunction(params: List<TypeParam>, owner: Node, f: Pinned<IrFormatterFormatter>): boolean {
  let holds: boolean = params.getLen(TypeParam) === 1 && owner.kind === NodeKind.Func && owner.value.isArrow();
  if (holds) {
    const typeParam = params.first(TypeParam);
    holds = !(typeParam !== null && typeParam.constraint() !== null);
  }
  return holds && !endsWithText(f.filepath(), ".ts") && !f.file().isFlow;
}

export class FormatTSTypeParametersOptions implements Value {
  constructor(
    readonly groupId: GroupId | null,
    readonly isTypeOrInterfaceDecl: boolean,
  ) {}

  static default(): FormatTSTypeParametersOptions {
    return new FormatTSTypeParametersOptions(null, false);
  }
}

/** ESTree's `TSTypeParameterDeclaration`. Prints nothing if there are no type parameters. */
export class FormatTSTypeParameters implements Value {
  constructor(
    readonly params: List<TypeParam>,
    readonly owner: Node,
    readonly options: FormatTSTypeParametersOptions,
  ) {}

  withOptions(options: FormatTSTypeParametersOptions): FormatTSTypeParameters {
    "use inline";
    return new FormatTSTypeParameters(this.params, this.owner, options);
  }

  /** Without the comments around the `<..>`. */
  writeWithoutComments(f: Pinned<IrFormatterFormatter>): void {
    const { params, owner } = this;
    const node: AstNodes = { kind: AstNodesKind.TSTypeParameterDeclaration, value: owner };
    if (params.isEmpty(TypeParam) && this.options.isTypeOrInterfaceDecl) {
      write(f, "<", new FormatDanglingCommentsForInline(node), ">");
      return;
    }
    const astNodes = astNodesParent(astNodesParent(node));
    const isInTestCall = astNodes.kind === AstNodesKind.CallExpression && isTestCallExpressionInFlavor(astNodes.value, f);
    if (isInTestCall && !params.some(TypeParam, param => hasCommentThatBreaks({ kind: AstNodesKind.TSTypeParameter, value: param }, f))) {
      const formatParams = (f2: Pinned<IrFormatterFormatter>): void => {
        const room = pinned(f2.joinNodesWithSpace());
        room.entriesWithTrailingSeparator<TypeParam, Pinned<Iter<TypeParam>>, FormatSeparatedElement<TypeParam>>(
          params.iter(),
          ",",
          TrailingSeparator.Omit,
          formatSeparatedIterNext_AstListIterDeclTypeParamDeclTypeParam,
        );
      };
      inGroup(
        f,
        () => {
          write(f, "<");
          formatParams(f);
          write(f, ">");
        },
        this.options.groupId,
      );
      return;
    }
    const trailingSeparator = shouldForceTrailingCommaForArrowFunction(params, owner, f)
      ? TrailingSeparator.Mandatory
      : formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f.options());
    const formatParams = (f2: Pinned<IrFormatterFormatter>): void => {
      const room = pinned(f2.joinWith(softLineBreakOrSpace()));
      room.entriesWithTrailingSeparator<Line, TypeParam, Pinned<Iter<TypeParam>>, typeof TypeParam>(
        params.iter(),
        ",",
        trailingSeparator,
        TypeParam,
      );
    };
    inGroup(
      f,
      () => {
        write(f, "<");
        inSoftBlockIndent(f, formatParams);
        write(f, ">");
      },
      this.options.groupId,
    );
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.params.isEmpty(TypeParam)) return;
    if (f.isQuiet()) {
      this.writeWithoutComments(f);
      return;
    }
    const node: AstNodes = { kind: AstNodesKind.TSTypeParameterDeclaration, value: this.owner };
    formatNode(node, f, f2 => {
      this.writeWithoutComments(f2);
    });
  }
}

/** `owner`'s type parameters `params`. `owner` is a `Func`, a `Class`, or the `Stmt` of an interface or type alias. */
export function typeParameters(params: List<TypeParam>, owner: Node): FormatTSTypeParameters {
  return new FormatTSTypeParameters(params, owner, FormatTSTypeParametersOptions.default());
}

/** Prettier's `printDanglingCommentsForInline`: the comments in `</* comment * />`. */
export class FormatDanglingCommentsForInline implements Value {
  constructor(readonly value: AstNodes) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (f.isQuiet()) return;
    const comments = f.comments().ofNode(this.value).dangling;
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isLine()) {
        found = true;
        break;
      }
    }
    const indent = found ? DanglingIndentMode.Block : DanglingIndentMode.None;
    formatDanglingCommentsFmt({ isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Comments, comments, indent }, f);
  }
}

/**
 * True if a type parameter or type argument has a comment that doesn't fit between `<` and `>` on one line: a line
 * comment, or a last comment that ends its line.
 */
function hasCommentThatBreaks(node: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  const owned = f.comments().ofNode(node);
  const iterator = pinned(owned.leading.iter());
  const ownedIterator = pinned(owned.trailing.intoIter());
  let found: boolean = false;
  outer: {
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isLine()) {
        found = true;
        break outer;
      }
    }
    for (let next = ownedIterator.next(); next !== null; next = ownedIterator.next()) {
      if (next.isLine()) {
        found = true;
        break outer;
      }
    }
  }
  if (found) return true;
  const comment = owned.trailing.last() ?? owned.leading.last();
  return comment !== null && comment.hasNewlineAfter();
}

/** ESTree's `TSTypeParameterInstantiation`. Prints nothing if there are no type arguments. */
export class FormatTypeArguments implements Value {
  constructor(
    readonly params: List<TypeNode>,
    readonly owner: Node,
  ) {}

  /** Without the comments around the `<..>`. */
  writeWithoutComments(f: Pinned<IrFormatterFormatter>): void {
    const params = this.params;
    const holds =
      params.getLen(TypeNode) === 1 &&
      isSomeAnd(params.first(TypeNode), first => shouldHugSingleType(first, f) && !hasCommentThatUnhugs(first, f));
    const shouldInline = holds && !isArrowFunctionVariableTypeArgument(this);
    // TypeScript doesn't allow a `,` after the last type argument. Flow does, and types in a JavaScript file are
    // Flow's.
    const trailingSeparator =
      f.file().isJs && !shouldInline
        ? formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f.options())
        : TrailingSeparator.Disallowed;
    const formatParams = (f2: Pinned<IrFormatterFormatter>): void => {
      const room = pinned(f2.joinWith(softLineBreakOrSpace()));
      room.entriesWithTrailingSeparator<Line, TypeNode, Pinned<Iter<TypeNode>>, typeof TypeNode>(
        params.iter(),
        ",",
        trailingSeparator,
        TypeNode,
      );
    };
    if (shouldInline) {
      write(f, "<");
      formatParams(f);
      write(f, ">");
      return;
    }
    inGroup(f, () => {
      write(f, "<");
      inSoftBlockIndent(f, formatParams);
      write(f, ">");
    });
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.params.isEmpty(TypeNode)) return;
    if (f.isQuiet()) {
      this.writeWithoutComments(f);
      return;
    }
    const node: AstNodes = { kind: AstNodesKind.TSTypeParameterInstantiation, value: this.owner };
    formatNode(node, f, f2 => {
      this.writeWithoutComments(f2);
    });
  }
}

/**
 * `owner`'s type arguments `params`. `owner` is an `Expr`, a `TypeNode`, or the `Class` whose `extends` clause has
 * them.
 */
export function typeArguments(params: List<TypeNode>, owner: Node): FormatTypeArguments {
  return new FormatTypeArguments(params, owner);
}

/**
 * ```ts
 * a<                 a<// comment
 *   // comment       { b: c }>();
 *   { b: c }
 * >();
 * ```
 *
 * Prettier is on the left, oxfmt on the right.
 */
function onlyCommentAfterTypeArgumentCounts(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** True if a comment on `only`, the only type argument, keeps it from being printed directly between `<` and `>`. */
function hasCommentThatUnhugs(only: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  const node = typeNodeAsAstNodes(withoutLoneOperator(only));
  if (onlyCommentAfterTypeArgumentCounts(f)) return !f.isQuiet() && !f.comments().ofNode(node).trailing.isEmpty();
  return hasCommentThatBreaks(node, f);
}

function shouldHugSingleType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  // `A<B | null | undefined>`
  // Flow's `?T`
  let holds: boolean = isSimpleType(ty) || isObjectLikeType(ty);
  if (!holds) {
    const kind = ty.kind();
    holds = kind.kind === TypeKindTag.Union && shouldHugType(kind.value, f);
  }
  return holds || (ty.tag() === TypeTag.JSDoc && f.file().isFlow);
}

/** `const foo: A<B, C> = () => {};` */
function isArrowFunctionVariableTypeArgument(arguments_: FormatTypeArguments): boolean {
  const params = arguments_.params;
  if (params.getLen(TypeNode) === 1) {
    const ty = params.first(TypeNode);
    if (ty !== null && isObjectLikeType(ty)) return false;
  }
  const owner = arguments_.owner;
  if (!(owner.kind === NodeKind.Type && owner.value.parent().kind === NodeKind.VarDecl)) return false;
  // The parent is the `TSTypeReference`.
  const grandParent = astNodesParent(astNodesParent({ kind: AstNodesKind.TSTypeParameterInstantiation, value: arguments_.owner }));
  if (grandParent.kind !== AstNodesKind.TSTypeAnnotation) return false;
  const astNodes = astNodesParent(grandParent);
  if (astNodes.kind === AstNodesKind.VariableDeclarator) {
    const declarator = astNodes.value;
    const exprExpr = declarator.init();
    if (exprExpr !== null && exprArrowFunction(exprExpr) !== null) return true;
  }
  return false;
}
