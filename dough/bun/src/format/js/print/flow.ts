"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix, trimAsciiEnd } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import {
  type BlockIndent,
  type FormatWith,
  FormatWithAsFormat,
  type Group,
  type Indent,
  type Line,
  type Space,
  align,
  blockIndent,
  buildersText,
  formatWith,
  group,
  hardLineBreak,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inBlockIndent,
  inGroup,
  inIfGroupBreaks,
  inIndent,
  inSoftBlockIndent,
  indent as buildersIndent,
  softBlockIndent,
  softBlockIndentWithMaybeSpace,
  softLineBreak,
  softLineBreakOrSpace,
  softLineIndentOrSpace,
  sourceText,
  space,
} from "../../ir/builders.ts";
import type { LineMode } from "../../ir/element.ts";
import { Format, type FormatFmt, type IrFormatterFormatter, asIndentedLine, formatFmt, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  exprAsAstNodes,
  exprAsChainElement,
  memberAsAstNodes,
  propAsAstNodes,
  stmtAsAstNodes,
  typeNodeAsAstNodes,
} from "../ast-nodes.ts";
import { Marker } from "../attach/index.ts";
import { FormatSeparatedIter, FormatSeparatedOptions } from "../builders.ts";
import {
  ExprOptionsKind,
  type FormatIdentifier,
  FormatTypeAnnotation,
  exprFmt,
  formatName,
  formatNode,
  identifier,
  nameWithoutComments,
  writeExpression,
} from "../format.ts";
import { danglingCommentsWithMarker } from "./class.ts";
import { FormatFunctionBody } from "./function.ts";
import { writeTsCallSignatureDeclaration, writeTsMethodSignature } from "./function-type.ts";
import { FormatStringLiteral } from "./import-declaration.ts";
import { ObjectLikeKind, objectLikeShouldHug } from "./object-like.ts";
import { FormatFormalParameters } from "./parameters.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { writeTsInterfaceSignatures, writeTsSignatures } from "./ts-types.ts";
import { type FormatTSTypeParameters, typeArguments, typeParameters as printTypeParametersTypeParameters } from "./type-parameters.ts";
import { sourceTextContainsNewline, sourceTextTextFor } from "../source-text.ts";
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
  formatLeadingCommentsFmt,
  leadingComments,
  trailingComments,
} from "../trivia.ts";
import { FormatNodeWithoutTrailingComments, FormatNodeWithoutTrailingComments2 } from "../utils/index.ts";
import { formatComputedOrPropertyKey, keyRequiresQuotes } from "../utils/object.ts";
import { isSimpleType } from "../utils/typescript.ts";
import { Expand, type FormatOptions, TrailingSeparator, arrowParenthesesIsAsNeeded, quotePropertiesIsConsistent } from "../../options.ts";
import {
  type Alias,
  type Class,
  type Enum,
  type EnumMember,
  type Func,
  type Interface,
  type Key,
  KeyKindTag,
  Member,
  Modifier,
  Param,
  Prop,
  TypeParam,
} from "../../../lint/ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { type Iter, type List, endOfTokenBefore, slice } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import { nodeFile } from "../../../lint/ast/node.ts";
import { PatTag } from "../../../lint/ast/pat.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import { type Mapped, TupleElem, TypeKindTag, TypeNode, TypeTag } from "../../../lint/ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";
import { Span } from "../../../lint/span.ts";
import { comments } from "../../../lint/tokens/index.ts";
import { endsWithIgnoreAsciiCase } from "../../../lint/utils/text.ts";
import {
  BinOp,
  ExprTag,
  FLAGS_AMBIENT,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FnKind,
  MappedModifier,
  MemberKind,
  PropKind,
  UnOp,
} from "../../../sema/hir.ts";

class FormatHeritageClausesAsFormat extends Format {
  constructor(readonly it: Gc<Ref<List<TypeNode>>>) {
    super();
  }

  fmt(a: Pinned<IrFormatterFormatter>): void {
    formatHeritageClausesFmt(this.it.value, a);
  }

  asIndentedLine(): LineMode | null {
    return asIndentedLine<List<TypeNode>>(this.it.value);
  }
}

function formatModifiersFmt(self: List<Modifier>, f: Pinned<IrFormatterFormatter>): void {
  for (const modifier of self.each(Modifier)) {
    const span = modifier.tokenSpan();
    formatName(span, f, f2 => {
      sourceText(span).fmt(f2);
    });
    write(f, span.len() > 1 ? space() : null);
  }
}

/** `+`, `-`, `in`, `out`: Flow's `Variance`, which is a node for Prettier. */
export function isVariance(modifier: Modifier): boolean {
  "use inline";
  return (modifier.flag() & (FLAGS_IN | FLAGS_OUT)) !== 0;
}

/** Writes the `+` or `-` of a class property. */
export function writeVarianceSign(modifiers: List<Modifier>, f: Pinned<IrFormatterFormatter>): void {
  for (const modifier of modifiers.each(Modifier)) {
    if (!isVariance(modifier)) continue;
    const span = modifier.tokenSpan();
    formatName(span, f, f2 => {
      sourceText(span).fmt(f2);
    });
  }
}

/** True if `modifiers` contains the keyword `word`, which TypeScript has no flag for. */
function hasWord(modifiers: List<Modifier>, word: Bytes, f: Pinned<IrFormatterFormatter>): boolean {
  return hasWordIn(f.file(), modifiers, word);
}

function hasWordIn(file: File, modifiers: List<Modifier>, word: Bytes): boolean {
  return modifiers.some(Modifier, it => it.decorator() === null && it.flag() === 0 && isSame(slice(file, it.tokenSpan()), word));
}

function isDeclared(modifiers: List<Modifier>): boolean {
  return modifiers.some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT);
}

/** `declare export`: the `declare` has no flag, so the exported declaration is written without it. */
export function isDeclareExport(statement: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  return hasWord(statement.modifiers(), letters("declare"), f);
}

/** Same, for a statement in any file. */
export function isFlowDeclareExport(statement: Stmt): boolean {
  return statement.file.isFlow && hasWordIn(statement.file, statement.modifiers(), letters("declare"));
}

/**
 * True for the nodes that Prettier's `isJsSourceElement` excludes: Flow's type parameters, and the content of
 * `declare export`.
 */
export function isNotJsSourceElement(node: AstNodes): boolean {
  if (node.kind === AstNodesKind.TSTypeParameterDeclaration) {
    const owner = node.value;
    return nodeFile(owner).isFlow;
  }
  if (
    node.kind === AstNodesKind.ExportNamedDeclaration ||
    node.kind === AstNodesKind.ExportDefaultDeclaration ||
    node.kind === AstNodesKind.Program
  )
    return false;
  const astNodes = astNodesParent(node);
  if (astNodes.kind === AstNodesKind.ExportNamedDeclaration) {
    const statement = astNodes.value;
    if (isFlowDeclareExport(statement)) return true;
  }
  if (astNodes.kind === AstNodesKind.ExportDefaultDeclaration) {
    const statement = astNodes.value;
    if (isFlowDeclareExport(statement)) return true;
  }
  return false;
}

/** `(e: T)` */
export function writeTypeCastExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.As) write(f, "(", kind.expr, new FormatTypeAnnotation(kind.ty), ")");
}

/** `interface { }` as a type, which is an intersection in the tree. */
export function isInterfaceType(ty: TypeNode): boolean {
  return ty.tag() === TypeTag.Intersection && isText(ty.firstToken(), "interface");
}

/** Returns `hook` or `component` if the function type `ty` starts with that keyword. */
export function keywordOfFunctionType(ty: TypeNode, func: Func): string | null {
  // In `hook => void` it's the type of the parameter.
  if (func.openParen() === ty.span().start) return null;
  const firstToken = ty.firstToken();
  if (isText(firstToken, "hook")) return "hook";
  if (isText(firstToken, "component")) return "component";
  return null;
}

/** True if `ty` is an `OptionalIndexedAccessType`: `A?.[B]`, or the `A?.[B][C]` around it. */
function isOptionalIndexedAccess(ty: TypeNode): boolean {
  for (;;) {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.IndexedAccess) break;
    const obj = kind.obj;
    if (ty.hasFlowOptionalToken(obj)) return true;
    if (obj.isParenthesized()) return false;
    ty = obj;
  }
  return false;
}

/**
 * True for a parameter of a function type, a signature or a declared function. That's Flow's `FunctionTypeParam`, as
 * opposed to a pattern with a type annotation.
 */
export function isFunctionTypeParam(param: Param): boolean {
  const func = param.func();
  return func !== null && !func.hasBody() && !func.isArrow();
}

/**
 * True if `ty` is the return type or a parameter type of a function type, a signature or a declared function. In
 * Flow's tree it's directly in the function type or the `FunctionTypeParam`: no `TypeAnnotation` starts at the `=>` or
 * the `:`.
 */
export function isDirectlyInFunctionType(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    return !func.hasBody() && !func.isArrow();
  }
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    return isFunctionTypeParam(param);
  }
  return false;
}

/** Prettier's `includesFunctionTypeInObjectType`. `isInObjectType` means `node` is inside an object type. */
function includesFunctionTypeInObjectType(node: Node, isInObjectType: boolean): boolean {
  const rest = pinned(vecOf<[Node, boolean]>([[node, isInObjectType]]));
  // Nested nodes still to visit.
  while (rest.length > 0) {
    const node = rest.pop();
    const [node2, isInObjectType] = node;
    let isFunctionType: boolean;
    let isObjectType: boolean;
    let operand: TypeNode | null;
    if (node2.kind === NodeKind.Type) {
      const ty = node2.value;
      // A hook type and a component type are separate node kinds.
      const kind = ty.kind();
      isFunctionType = kind.kind === TypeKindTag.Fn && keywordOfFunctionType(ty, kind.value) === null;
      isObjectType = ty.tag() === TypeTag.Object;
      operand = ty.flowNullableOperand();
    } else if (node2.kind === NodeKind.Func) {
      const func = node2.value;
      // The value of a method, an accessor or a call property is a function type. An indexer has none.
      isFunctionType = func.owner().kind === NodeKind.Member && func.kind() !== FnKind.IndexSignature;
      isObjectType = false;
      operand = null;
    } else {
      isFunctionType = false;
      isObjectType = false;
      operand = null;
    }
    if (isFunctionType && isInObjectType) return true;
    const isInObjectType2 = isInObjectType || isObjectType;
    if (operand !== null) {
      rest.push([{ kind: NodeKind.Type, value: operand }, isInObjectType2]);
    } else {
      nodeForEachChild(node2, child => {
        rest.push([child, isInObjectType2]);
      });
    }
  }
  return false;
}

/** `T %checks`, which is a predicate around the `T` in the tree. */
function isChecksPredicate(ty: TypeNode): boolean {
  "use inline";
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Predicate) {
    if (kind.param.is("%checks")) return true;
  }
  return false;
}

/** True if `ty` is the return type of an arrow function. For `T %checks`, Prettier's return type is the `T`. */
function isReturnTypeOfArrow(ty: TypeNode): boolean {
  const parent = ty.parent();
  const outer = parent.kind === NodeKind.Type && isChecksPredicate(parent.value) ? parent.value : ty;
  const outerParent = outer.parent();
  if (outerParent.kind === NodeKind.Func) {
    const owner = outerParent.value;
    if (owner.isArrow() && owner.returnType()?.eq(outer) === true) return true;
  }
  return false;
}

/** Prettier's `needsParentheses` for Flow types. */
export function flowNeedsParentheses(ty: TypeNode): boolean {
  // The `=>` of a function type in an object type would be parsed as the arrow function's `=>`. Prettier also prints
  // `(): (a is { b: () => void }) => c`, which is a syntax error.
  if (ty.tag() !== TypeTag.Predicate && isReturnTypeOfArrow(ty)) {
    const flowNullableOperand = ty.flowNullableOperand();
    if (
      !(flowNullableOperand !== null && flowNeedsParentheses(flowNullableOperand)) &&
      includesFunctionTypeInObjectType({ kind: NodeKind.Type, value: ty }, false)
    )
      return true;
  }
  const tyParent = ty.parent();
  const parent = tyParent.kind === NodeKind.Type ? tyParent.value : null;
  const parentTag = parent !== null ? parent.tag() : null;
  let isObjectType: boolean;
  if (parent !== null) {
    const kind = parent.kind();
    isObjectType = kind.kind === TypeKindTag.IndexedAccess && kind.obj.eq(ty);
  } else {
    isObjectType = false;
  }
  switch (ty.tag()) {
    case TypeTag.Unique:
      return (
        isObjectType || (parentTag !== null && (parentTag === TypeTag.Array || parentTag === TypeTag.JSDoc || parentTag === TypeTag.Unique))
      );
    case TypeTag.Typeof:
    case TypeTag.Keyof:
      return isObjectType || parentTag === TypeTag.Array;
    case TypeTag.Array:
      return parentTag === TypeTag.JSDoc;
    case TypeTag.Intersection:
      if (isInterfaceType(ty)) return false;
      return (
        isObjectType ||
        (parentTag !== null &&
          (parentTag === TypeTag.Unique ||
            parentTag === TypeTag.Keyof ||
            parentTag === TypeTag.Array ||
            parentTag === TypeTag.JSDoc ||
            parentTag === TypeTag.Intersection ||
            parentTag === TypeTag.Union))
      );
    case TypeTag.Union:
      return (
        isObjectType ||
        (parentTag !== null &&
          (parentTag === TypeTag.Unique ||
            parentTag === TypeTag.Keyof ||
            parentTag === TypeTag.Array ||
            parentTag === TypeTag.JSDoc ||
            parentTag === TypeTag.Intersection ||
            parentTag === TypeTag.Union))
      );
    case TypeTag.Infer:
    case TypeTag.JSDoc:
      return isObjectType || parentTag === TypeTag.Array;
    case TypeTag.Cond: {
      const parent = ty.parent();
      if (parent.kind === NodeKind.Type) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === TypeKindTag.Cond) {
          const { check_, extends_ } = kind;
          return check_.eq(ty) || extends_.eq(ty);
        }
        if (kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection) return true;
        return false;
      }
      if (parent.kind === NodeKind.TypeParam) {
        const param = parent.value;
        return param.constraint()?.eq(ty) === true && isText(param.flowTokenAfterName(), "extends");
      }
      return false;
    }
    case TypeTag.Fn: {
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Fn) {
        const func = kind.value;
        return functionTypeNeedsParentheses(ty, func);
      }
      return false;
    }
    case TypeTag.IndexedAccess:
      // `(A?.[B])[C]`
      return isObjectType && ty.isParenthesized() && isOptionalIndexedAccess(ty) && !(parent !== null && parent.hasFlowOptionalToken(ty));
    default:
      return false;
  }
}

function functionTypeNeedsParentheses(ty: TypeNode, func: Func): boolean {
  const keyword = keywordOfFunctionType(ty, func);
  if (keyword !== null && keyword === "hook") return false;
  if (keyword !== null && func.returnType() === null) return false;
  if (isReturnTypeOfArrow(ty)) return true;
  const parent = ty.parent();
  let ancestor = parent;
  if (parent.kind === NodeKind.Type) {
    const parent2 = parent.value;
    // The inner `=>` would be parsed as the arrow function's `=>`.
    const tag = parent2.tag();
    if ((tag === TypeTag.JSDoc || tag === TypeTag.Predicate) && isReturnTypeOfArrow(parent2)) return true;
    const kind = parent2.kind();
    switch (kind.kind) {
      case TypeKindTag.IndexedAccess:
        if (kind.obj.eq(ty)) return true;
        break;
      case TypeKindTag.Cond:
        if (kind.check_.eq(ty)) return true;
        if (kind.extends_.eq(ty)) {
          const returnType = func.returnType();
          const typeKind = returnType !== null ? returnType.kind() : null;
          if (typeKind !== null && typeKind.kind === TypeKindTag.Infer) {
            const param = typeKind.value;
            if (param.constraint() !== null) return true;
          }
          return false;
        }
        break;
    }
    if (parent2.tag() === TypeTag.JSDoc) ancestor = parent2.parent();
  }
  const node = ancestor;
  if (node.kind === NodeKind.Type) {
    const ancestor = node.value;
    if (!isInterfaceType(ancestor)) {
      const tag = ancestor.tag();
      if (tag === TypeTag.Union || tag === TypeTag.Intersection || tag === TypeTag.Array || tag === TypeTag.JSDoc) return true;
      return false;
    }
  }
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    if (!(param.pat().tag() === PatTag.Missing && isFunctionTypeParam(param))) return false;
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    let found: boolean = false;
    outer: {
      for (const item of all) {
        const ty = item.ty();
        if (ty !== null && ty.tag() === TypeTag.JSDoc) {
          found = true;
          break outer;
        }
      }
      for (let it: Param | null = iterator.next(Param); it !== null; it = iterator.next(Param)) {
        const ty = it.ty();
        if (ty !== null && ty.tag() === TypeTag.JSDoc) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }
  return false;
}

/** Writes `content`, which is `ty` without parentheses, adding parentheses if `ty` needs them. */
function writeInParentheses<U extends FormatFmt>(ty: TypeNode, content: U, f: Pinned<IrFormatterFormatter>): void {
  if (flowNeedsParentheses(ty)) {
    write(f, "(", content, ")");
    return;
  }
  formatFmt(content, f);
}

/** `?T`, `renders T`. Returns true if `ty` is one of them. */
export function writeNullableTypeOrTypeOperator(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  const operand = ty.flowNullableOperand();
  if (operand !== null) {
    writeInParentheses<[string, TypeNode]>(ty, ["?", operand], f);
    return true;
  }
  const tyOperand = ty.flowTypeOperatorOperand();
  if (tyOperand === null) return false;
  // `renders T`, `renders? T`, `renders* T`
  const all = ty.text();
  const operator = 7 < all.length && all[7] === ch("?") ? "renders?" : 7 < all.length && all[7] === ch("*") ? "renders*" : "renders";
  writeInParentheses<[string, Space, TypeNode]>(ty, [operator, space(), tyOperand], f);
  return true;
}

/** `T[]` */
export function writeArrayType(ty: TypeNode, element: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  writeInParentheses<[TypeNode, string]>(ty, [element, "[]"], f);
}

/** `T[K]`, `T?.[K]` */
export function writeIndexedAccessType(ty: TypeNode, obj: TypeNode, index: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const optional = ty.hasFlowOptionalToken(obj) ? "?." : null;
  writeInParentheses<[TypeNode, string | null, string, TypeNode, string]>(ty, [obj, optional, "[", index, "]"], f);
}

/** `: T %checks` as a return type. Returns true if the predicate `ty` is one. */
export function writeChecksPredicate(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Predicate) {
    const param = kind.param;
    const checked = kind.ty;
    if (param.is("%checks")) {
      // `% /* comment */ checks`, which Prettier doesn't parse.
      const comments = f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling;
      write(f, checked, checked !== null ? space() : null, "%checks", asTrailingComments(comments));
      return true;
    }
  }
  return false;
}

/** Returns `implies` instead of `asserts` if the predicate `ty` starts with it. */
export function predicatePrefix(ty: TypeNode): string {
  "use inline";
  if (isText(ty.firstToken(), "implies")) return "implies ";
  return "asserts ";
}

/**
 * Returns the `T` and the `e` of the return type `T %checks(e)`, which is a type query with `T` as its type argument
 * in the tree.
 */
export function asDeclaredPredicate(ty: TypeNode): [TypeNode | null, Expr] | null {
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Typeof) {
    const { expr, args } = kind;
    if (!isText(ty.firstToken(), "typeof")) return [args.first(TypeNode), expr];
  }
  return null;
}

/**
 * `: T %checks(e)` as a return type. Returns true if the type query `ty` is one. For a function that's only declared,
 * just the `T` is written, because the rest isn't part of the signature.
 */
export function writeDeclaredPredicate(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  const declaredPredicate = asDeclaredPredicate(ty);
  if (declaredPredicate === null) return false;
  const [returnType, expr] = declaredPredicate;
  write(f, returnType);
  const parent = ty.parent();
  const belongsToDeclaredFunction = parent.kind === NodeKind.Func && !parent.value.hasBody() && parent.value.owner().kind === NodeKind.Stmt;
  if (!belongsToDeclaredFunction) write(f, returnType !== null ? space() : null, "%checks(", expr, ")");
  return true;
}

/** `interface { }`, `interface extends A, B { }`. `parts` are `A`, `B` and the object type. */
export function writeInterfaceType(parts: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  const count = Math.max(parts.getLen(TypeNode) - 1, 0);
  const extends_ = (f2: Pinned<IrFormatterFormatter>): void => {
    const room = pinned(f2.joinWith(softLineBreakOrSpace()));
    const iterator: Pinned<Iter<TypeNode>> = parts.iter();
    const all = pinned(new Vec<TypeNode>());
    let count2 = 0;
    while (count2 < count) {
      const next: TypeNode | null = iterator.next(TypeNode);
      if (next === null) break;
      count2++;
      all.push(next);
    }
    const entries = pinned(
      new FormatSeparatedIter<Lasting<TypeNode[]>, TypeNode>(
        /* next */ null,
        /* inner */ all.all(),
        /* separator */ ",",
        FormatSeparatedOptions.default(),
      ).withTrailingSeparator(TrailingSeparator.Disallowed),
    );
    for (let entry = entries.iteratorNext(); entry !== null; entry = entries.iteratorNext()) room.entry(entry);
  };
  write(f, "interface");
  if (count !== 0) {
    if (count === 1) {
      write(f, " extends ");
      extends_(f);
    } else {
      inGroup(f, () => {
        inIndent(f, () => {
          write(f, softLineBreakOrSpace(), "extends");
          inGroup(f, () => {
            inIndent(f, () => {
              write(f, softLineBreakOrSpace());
              extends_(f);
            });
          });
        });
      });
    }
  }
  write(f, space(), parts.last(TypeNode));
}

/**
 * For `hook (A) => B`, writes only the keyword. `component(a: A) renders B` is written here in full, and this returns
 * true for it.
 */
export function writeFunctionTypeKeyword(ty: TypeNode, func: Func, f: Pinned<IrFormatterFormatter>): boolean {
  const keyword = keywordOfFunctionType(ty, func);
  if (keyword !== null && keyword === "hook") {
    write(f, "hook ");
    return false;
  }
  if (keyword !== null) {
    write(f, "component", printTypeParametersTypeParameters(func.typeParams(), { kind: NodeKind.Func, value: func }));
    writeComponentParametersAndRenders(func, f);
    return true;
  }
  return false;
}

function writeComponentParametersAndRenders(func: Func, f: Pinned<IrFormatterFormatter>): void {
  const renders = func.returnType();
  group<[FormatFormalParameters, Space | null, TypeNode | null]>([
    new FormatFormalParameters(func),
    renders !== null ? space() : null,
    renders,
  ]).fmt(f);
}

export function isComponent(func: Func, f: Pinned<IrFormatterFormatter>): boolean {
  const owner = func.owner();
  if (owner.kind === NodeKind.Stmt) {
    const statement = owner.value;
    return hasWord(statement.modifiers(), letters("component"), f);
  }
  if (owner.kind === NodeKind.Type) return keywordOfFunctionType(owner.value, func) === "component";
  return false;
}

/**
 * Writes a parameter without a name, which is just a type, and returns true. For any other parameter it only writes
 * the Flow-specific prefix: the `a as` of a component parameter.
 */
export function writeParameterStart(param: Param, f: Pinned<IrFormatterFormatter>): boolean {
  const isUnnamed = param.pat().tag() === PatTag.Missing;
  const isEmpty = param.modifiers().isEmpty(Modifier);
  let outerName: Span | null;
  if (isEmpty) {
    const flowOuterName = param.flowOuterName();
    if (flowOuterName !== null) {
      const func = param.func();
      outerName = func !== null && isComponent(func, f) ? flowOuterName : null;
    } else {
      outerName = null;
    }
  } else {
    outerName = null;
  }
  if (outerName !== null) {
    const span = outerName;
    formatName(span, f, f2 => {
      const all = sourceTextTextFor(f2.sourceText(), span);
      if (all.length > 0 && (all[0] === ch('"') || all[0] === ch("'"))) {
        new FormatStringLiteral(span).fmt(f2);
        return;
      }
      sourceText(span).fmt(f2);
    });
    if (isUnnamed) write(f, param.isOptional() ? "?" : null, ": ");
    else write(f, " as ");
  }
  if (isUnnamed) {
    write(f, param.isRest() ? "..." : null, param.ty());
    return true;
  }
  // `...a?: T`
  if (param.isRest() && param.isOptional()) {
    const paramTy = param.ty();
    const ty = paramTy !== null ? new FormatTypeAnnotation(paramTy) : null;
    write(f, "...", param.pat(), "?", ty);
    return true;
  }
  return false;
}

/**
 * Returns the offset of the `=>` if `func` is a function type with parameters. Prettier has no node between the last
 * parameter and the type after the `=>`, so a comment before the `=>` trails the parameter.
 */
export function arrowAfterParameters(func: Func): u32 | null {
  let isFunctionType2: boolean = func.file.isFlow && func.kind() === FnKind.FunctionType && !func.params().isEmpty(Param);
  if (isFunctionType2) {
    const owner = func.owner();
    isFunctionType2 = owner.kind === NodeKind.Type && keywordOfFunctionType(owner.value, func) !== "component";
  }
  if (isFunctionType2) {
    const returnType = func.returnType();
    if (returnType === null) return null;
    return returnType.annotationSpan().start;
  }
  return null;
}

/**
 * Prettier's `isFlowShorthandWithOneArg`: `A => B`, in the positions where it's printed without a possible line break,
 * and with parentheses only if arrow functions get them.
 */
export function isShorthandFunctionType(func: Func): boolean {
  const owner = func.owner();
  const only = func.params().first(Param);
  if (!(owner.kind === NodeKind.Type && only !== null)) return false;
  const ty = owner.value;
  if (
    func.params().getLen(Param) !== 1 ||
    func.thisParam() !== null ||
    !func.typeParams().isEmpty(TypeParam) ||
    only.isRest() ||
    only.pat().tag() !== PatTag.Missing ||
    only.flowOuterName() !== null
  )
    return false;
  const onlyTy = only.ty();
  if (!(onlyTy !== null && isSimpleType(onlyTy))) return false;
  const isFunctionType = keywordOfFunctionType(ty, func) === null;
  const parent = ty.parent();
  switch (parent.kind) {
    case NodeKind.Member: {
      const member = parent.value;
      return isFunctionType && !member.isStatic();
    }
    case NodeKind.Param: {
      const param = parent.value;
      return isFunctionType && !isFunctionTypeParam(param);
    }
    case NodeKind.VarDecl:
      return isFunctionType;
    case NodeKind.Func: {
      const owner = parent.value;
      return isFunctionType || owner.owner().kind === NodeKind.Type;
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      return statement.tag() === StmtTag.TypeAlias && !isDeclared(statement.modifiers());
    }
    case NodeKind.Type: {
      const parent2 = parent.value;
      const tag = parent2.tag();
      if (tag === TypeTag.Union || tag === TypeTag.Intersection) return true;
      return false;
    }
    case NodeKind.Expr: {
      const e = parent.value;
      return isFunctionType && e.isFlowTypeCast();
    }
    default:
      return false;
  }
}

/**
 * The part of Prettier's `shouldIndentUnionType` that deals with function type parameters. True if the union `ty` is
 * printed without its own indentation.
 */
export function isUnionIndentedByParameters(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind !== NodeKind.Param) return false;
  const param = parent.value;
  const func = param.func();
  if (!(func !== null && isFunctionTypeParam(param))) return false;
  if (func.thisParam()?.eq(param) === true) return false;
  if (param.pat().tag() === PatTag.Missing) return true;
  // The function type is the type of a property.
  if (!!param.isRest()) return false;
  const owner = func.owner();
  if (owner.kind === NodeKind.Type) {
    const owner2 = owner.value;
    if (keywordOfFunctionType(owner2, func) === null) {
      const parent = owner2.parent();
      if (parent.kind === NodeKind.Member && !parent.value.isStatic()) return true;
    }
  }
  return false;
}

/** Writes the parameter of a function type for which `isShorthandFunctionType` is true. */
export function writeShorthandParameter(func: Func, f: Pinned<IrFormatterFormatter>): void {
  const owner = func.owner();
  const isHook = owner.kind === NodeKind.Type && keywordOfFunctionType(owner.value, func) !== null;
  const hasParentheses = isHook || !arrowParenthesesIsAsNeeded(f.options().arrowParentheses);
  write(f, hasParentheses ? "(" : null, func.params().first(Param), hasParentheses ? ")" : null);
}

/** Writes the modifiers of a type parameter: `const`, `+`, `in`. */
export function writeTypeParameterModifiers(param: TypeParam, f: Pinned<IrFormatterFormatter>): void {
  formatModifiersFmt(param.modifiers(), f);
}

/**
 * `: Bound` or ` extends Bound`, whichever the source has. Babel's tree doesn't record which one it is, so with
 * `babel` and `babel-flow` Prettier prints `T: A` for `T extends A`.
 */
export function writeTypeParameterBound(param: TypeParam, bound: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  if (isText(param.flowTokenAfterName(), ":")) {
    new FormatTypeAnnotation(bound).fmt(f);
    return;
  }
  write(f, " extends ", bound);
}

/** `+a?: T`, `...a: T`, `...T`, `...` */
export function writeTupleElement(element: TupleElem, f: Pinned<IrFormatterFormatter>): void {
  const [variance, label] = element.flowVarianceAndLabel();
  write(f, element.isRest() ? "..." : null);
  if (variance !== null) write(f, sourceText(variance), variance.len() > 1 ? space() : null);
  if (label !== null) {
    const label2 = identifier(label);
    write(f, label2, element.isOptional() ? "?" : null, ": ");
  }
  write(f, element.flowType());
}

/**
 * `[...]`. The comments dangle in the tuple type, and Prettier's `printArray` prints them after the dots. Returns true
 * if `ty` is one.
 */
export function writeTupleOfUnknownElements(ty: TypeNode, elements: List<TupleElem>, f: Pinned<IrFormatterFormatter>): boolean {
  if (elements.getLen(TupleElem) !== 1 || !isInexactTuple(elements)) return false;
  const comments = f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling;
  const formatComments: FormatDanglingComments = {
    isFormatDanglingComments: true,
    kind: FormatDanglingCommentsKind.Comments,
    comments,
    indent: DanglingIndentMode.None,
  };
  const group2 = group<[string, BlockIndent<[string, FormatDanglingComments]>, string]>([
    "[",
    softBlockIndent(["...", formatComments]),
    "]",
  ]);
  const iterator = pinned(comments.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isLine()) {
      found = true;
      break;
    }
  }
  group2.withShouldExpand(found).fmt(f);
  return true;
}

/** True if the tuple ends with the `...` of an inexact tuple type, which has no comma after it. */
export function isInexactTuple(elements: List<TupleElem>): boolean {
  const tupleElem = elements.last(TupleElem);
  return tupleElem !== null && tupleElem.flowType() === null;
}

/** True for the `...` that ends an inexact object type, which has no comma after it. */
export function isInexactMark(member: Member): boolean {
  return member.isFlowSpread() && member.ty() === null;
}

/**
 * `{ a: A }`, `{| a: A |}`, `{ a: A, ... }`. Prettier's `printClassBody` for an object type that isn't the body of an
 * interface or a class.
 */
export function writeObjectType(ty: TypeNode, members: List<Member>, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  let open: string;
  let close: string;
  if (ty.isFlowExactObject()) {
    open = "{|";
    close = "|}";
  } else {
    open = "{";
    close = "}";
  }
  const needsParentheses = flowNeedsParentheses(ty);
  write(f, needsParentheses ? "(" : null, open);
  const first = members.first(Member);
  if (first === null) {
    formatDanglingCommentsFmt(formatDanglingCommentsWithSoftBlockIndent(danglingComments(typeNodeAsAstNodes(ty))), f);
  } else if (first !== null && isInexactMark(first) && !f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling.isEmpty()) {
    // `{ /* comment */ ... }`
    const comments = f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling;
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isLine()) {
        found = true;
        break;
      }
    }
    const endsLine = comments.last()?.hasNewlineAfter() === true;
    const content = formatWith(f2 => {
      formatDanglingCommentsFmt(
        { isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Comments, comments, indent: DanglingIndentMode.None },
        f2,
      );
      if (found || endsLine) hardLineBreak().fmt(f2);
      else softLineBreakOrSpace().fmt(f2);
      write(f2, "...");
    });
    const inner = softBlockIndentWithMaybeSpace(content, f.options().bracketSpacing);
    group(inner).withShouldExpand(found).fmt(f);
  } else {
    if (first === null) unreachable();
    const shouldExpand =
      f.options().expand === Expand.Auto &&
      !isInexactMark(first) &&
      sourceTextContainsNewline(f.sourceText(), Span.new(ty.span().start, first.span().start));
    const content = formatWith(f2 => {
      writeTsSignatures(members, f2);
    });
    const inner = softBlockIndentWithMaybeSpace(content, f.options().bracketSpacing);
    if (objectLikeShouldHug({ kind: ObjectLikeKind.TSTypeLiteral, first: ty, second: members }, f)) {
      inner.fmt(f);
    } else {
      group(inner)
        .withShouldExpand(shouldExpand)
        .withStaysExpanded(f.options().expand === Expand.Auto)
        .fmt(f);
    }
  }
  write(f, close, needsParentheses ? ")" : null);
}

/** Writes a member of an object type, an interface or a declared class, without the separator after it. */
export function writeObjectTypeMember(member: Member, f: Pinned<IrFormatterFormatter>): void {
  if (member.isFlowSpread()) {
    write(f, "...", member.ty());
    return;
  }
  const node = memberAsAstNodes(member);
  formatModifiersFmt(member.modifiers(), f);
  const optional = (member.flags() & FLAGS_OPTIONAL) !== 0 ? "?" : null;
  const kind = member.kind();
  const signature = member.func();
  if (kind === MemberKind.IndexSignature && signature !== null) {
    write(f, "[", signature.params().first(Param), "]: ", signature.returnType());
    return;
  }
  if (kind === MemberKind.CallSignature && signature !== null) {
    formatLeadingCommentsFmt(leadingComments({ kind: AstNodesKind.FormalParameters, value: signature }), f);
    // `static /* comment */ (): void`
    writeTsCallSignatureDeclaration(signature, f);
    return;
  }
  if (signature !== null) {
    const slot = member.flowInternalSlot();
    const key = member.key();
    const keyKind = key !== null ? key.kind : null;
    if (slot !== null) {
      write(f, "[[", identifier(slot), "]]");
      writeTsCallSignatureDeclaration(signature, f);
      return;
    }
    if (slot === null && keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
      const name = keyKind.value;
      if (startsWithText(name.bytes(), "@@")) {
        buildersText(name.bytes()).fmt(f);
        writeTsCallSignatureDeclaration(signature, f);
        return;
      }
    }
    writeTsMethodSignature(member, signature, f);
    return;
  }
  const ty = member.ty();
  const typeKind = ty !== null ? ty.kind() : null;
  if (typeKind !== null && typeKind.kind === TypeKindTag.Mapped) {
    const mapped = typeKind.value;
    writeMappedTypeProperty(mapped, f);
    return;
  }
  const slot = member.flowInternalSlot();
  const key = member.key();
  if (slot !== null) {
    write(f, "[[", identifier(slot), "]]");
  } else if (slot === null && key !== null) {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Ident && startsWithText(kind.value.bytes(), "@@")) {
      const name = kind.value;
      buildersText(name.bytes()).fmt(f);
    } else {
      formatComputedOrPropertyKey(key, node, f);
    }
  }
  write(f, optional, ": ", member.ty());
}

/** `[K in T]?: V`. Prettier's `printFlowMappedTypeProperty`. */
function writeMappedTypeProperty(mapped: Mapped, f: Pinned<IrFormatterFormatter>): void {
  const param = mapped.param();
  const name = identifier(param.getName());
  const key = param.constraint();
  const mappedOptional = mapped.optional();
  let optional: string;
  switch (mappedOptional) {
    case MappedModifier.None:
      optional = "";
      break;
    case MappedModifier.Add:
      if (mapped.isOptionalWithPlus()) {
        optional = "+?";
        break;
      }
      optional = "?";
      break;
    default:
      optional = "-?";
      break;
  }
  group<[Group<[string, BlockIndent<[FormatIdentifier, string, TypeNode | null]>, string]>, string, string, TypeNode | null]>([
    group<[string, BlockIndent<[FormatIdentifier, string, TypeNode | null]>, string]>(["[", softBlockIndent([name, " in ", key]), "]"]),
    optional,
    ": ",
    mapped.ty(),
  ]).fmt(f);
}

/** True if the interface `statement` represents `opaque type A = B`. */
export function isOpaqueType(statement: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  return hasWord(statement.modifiers(), letters("opaque"), f);
}

/** Same, for a statement in any file. */
export function isFlowOpaqueType(statement: Stmt): boolean {
  return statement.file.isFlow && hasWordIn(statement.file, statement.modifiers(), letters("opaque"));
}

/** `opaque type A<T>: B = C`, `opaque type A super B extends C = D` */
export function writeOpaqueType(statement: Stmt, interface_: Interface, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(
    f,
    isDeclared(statement.modifiers()) ? "declare " : null,
    "opaque type ",
    identifier(interface_.getName()),
    printTypeParametersTypeParameters(interface_.typeParams(), { kind: NodeKind.Stmt, value: statement }),
  );
  const bounds = interface_.extends();
  const file = f.file();
  const supertype = bounds.first(TypeNode);
  done: {
    if (supertype !== null) {
      // Checks the token before a bound: `:`, `super` or `extends`.
      const end = endOfTokenBefore(file, supertype.outerSpan().start);
      if (end <= file.hir.text.length && endsWithText(cut(file.hir.text, 0, end), ":")) {
        write(f, ": ", supertype);
        break done;
      }
    }
    if (supertype !== null) {
      const keywords = pinned(new Vec<string>(64));
      for (const bound of bounds.each(TypeNode)) {
        const end = endOfTokenBefore(file, bound.outerSpan().start);
        keywords.push(end <= file.hir.text.length && endsWithText(cut(file.hir.text, 0, end), "super") ? "super " : "extends ");
      }
      const content = (f2: Pinned<IrFormatterFormatter>): void => {
        const iterator = pinned(bounds.iter());
        const all = keywords.all();
        let count = 0;
        for (let bound = iterator.next(TypeNode); bound !== null; bound = iterator.next(TypeNode)) {
          if (count >= all.length) break;
          const i = count++;
          const keyword = all[i];
          buildersIndent<[Line, string, TypeNode]>([softLineBreakOrSpace(), keyword, bound]).fmt(f2);
        }
      };
      inGroup(f, content);
    }
  }
  const ty = interface_.flowOpaqueType();
  if (ty !== null) write(f, " = ", ty);
  new OptionalSemicolon().fmt(f);
}

/**
 * `declare module.exports: T`, and the `T` of `declare export default T`. Returns true if the type alias represents
 * one of them.
 */
export function writePseudoTypeAlias(statement: Stmt, alias: Alias, f: Pinned<IrFormatterFormatter>): boolean {
  if (alias.getName().name.is("module.exports")) {
    write(f, "declare module.exports", new FormatTypeAnnotation(alias.ty()), new OptionalSemicolon());
    return true;
  }
  if (statement.isDefaultExport()) {
    write(f, alias.ty(), new OptionalSemicolon());
    return true;
  }
  return false;
}

/** True if `class` is `declare class`, whose members are those of an object type. */
export function isDeclaredClass(class_: Class): boolean {
  "use inline";
  return (class_.flags() & FLAGS_AMBIENT) !== 0 && class_.file.isFlow;
}

/** Writes `declare class` and `record`. Returns true if `class` is one of them. */
export function writeClass(class_: Class, f: Pinned<IrFormatterFormatter>): boolean {
  "use noinline";
  const record = isRecord(class_, f);
  if (record || isDeclaredClass(class_)) {
    writeDeclaredClassOrRecord(class_, record, f);
    return true;
  }
  return false;
}

function formatHeritageClausesFmt(self: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  const room = pinned(f.joinWith(softLineBreakOrSpace()));
  room.entriesWithTrailingSeparator<Line, TypeNode, Pinned<Iter<TypeNode>>, typeof TypeNode>(
    self.iter(),
    ",",
    TrailingSeparator.Disallowed,
    TypeNode,
  );
}

/**
 * `declare class A<T> extends B<T> mixins C implements D { }`, `record A<T> implements B { }`.
 * Prettier's `printClass`.
 */
function writeDeclaredClassOrRecord(class_: Class, isRecord: boolean, f: Pinned<IrFormatterFormatter>): void {
  const node: AstNodes = { kind: AstNodesKind.Class, value: class_ };
  const mixins = class_.flowMixins();
  const implements_ = class_.implements();
  const count = bitOf(class_.extends() !== null) + mixins.getLen(TypeNode) + implements_.getLen(TypeNode);
  const hasMultipleHeritage = count > 1;
  const name = class_.getName();
  const nameComments = name !== null ? f.comments().ofName(name.span().start) : null;
  const typeParametersNode: AstNodes = {
    kind: AstNodesKind.TSTypeParameterDeclaration,
    value: { kind: NodeKind.Class, value: class_ },
  };
  // True if `ty` is `A.B` without type arguments.
  // Prettier's `shouldPrintClassInGroupMode`
  let holds: boolean =
    hasMultipleHeritage ||
    (nameComments !== null && !nameComments.trailing.isEmpty()) ||
    !f.comments().ofNode(typeParametersNode).trailing.isEmpty();
  if (!holds) {
    const extends_ = class_.extends();
    const first = mixins.first(TypeNode);
    if (extends_ !== null) {
      holds = extends_.tag() === ExprTag.Dot && class_.extendsArgs().isEmpty(TypeNode);
    } else if (extends_ === null && first !== null) {
      const kind = first.kind();
      holds = kind.kind === TypeKindTag.Ref && kind.name.len() > 1 && kind.args.isEmpty(TypeNode);
    } else {
      holds = false;
    }
  }
  const groupMode = holds;
  const formatExtends = formatWith(f2 => {
    // `A.B.C`, from the outside in: each `A.B` and its `B`.
    const qualifiedNames = pinned(new Vec<[AstNodes, Ident]>(144));
    let leftmost = class_.extends();
    for (;;) {
      if (leftmost === null) break;
      const kind = leftmost.kind();
      if (kind.kind !== ExprKindTag.Dot) break;
      const { obj, name } = kind;
      qualifiedNames.push([exprAsChainElement(leftmost), name]);
      leftmost = obj;
    }
    const all = qualifiedNames.all();
    for (const [node] of all) formatLeadingCommentsFmt(leadingComments(node), f2);
    write(f2, leftmost);
    const astNodess = qualifiedNames.all();
    for (let i = astNodess.length - 1; i >= 0; i--) {
      const [node, name] = astNodess[i];
      write(f2, ".", identifier(name), trailingComments(node));
    }
    typeArguments(class_.extendsArgs(), { kind: NodeKind.Class, value: class_ }).fmt(f2);
  });
  // Prettier's `printHeritageClauses`
  const clauses = (f2: Pinned<IrFormatterFormatter>): void => {
    const clauses2: [[string, Marker, boolean, Format], [string, Marker, boolean, Format], [string, Marker, boolean, Format]] = [
      ["extends", Marker.Extends, class_.extends() !== null, new FormatWithAsFormat(boxed<FormatWith>(formatExtends))],
      ["mixins", Marker.Mixins, !mixins.isEmpty(TypeNode), new FormatHeritageClausesAsFormat(boxed<List<TypeNode>>(mixins))],
      ["implements", Marker.Implements, !implements_.isEmpty(TypeNode), new FormatHeritageClausesAsFormat(boxed(implements_))],
    ];
    const all: Lasting<[string, Marker, boolean, Format][]> = [clauses2[0], clauses2[1], clauses2[2]];
    for (const item of all) {
      if (!item[2]) continue;
      const [keyword, marker, , list] = item;
      const comments = danglingCommentsWithMarker(node, marker, f2);
      const formatComments: FormatDanglingComments = {
        isFormatDanglingComments: true,
        kind: FormatDanglingCommentsKind.Comments,
        comments,
        indent: DanglingIndentMode.None,
      };
      if (hasMultipleHeritage) {
        write(
          f2,
          softLineBreakOrSpace(),
          formatComments,
          !comments.isEmpty() ? hardLineBreak() : null,
          keyword,
          group(softLineIndentOrSpace(list)),
        );
      } else if (!hasMultipleHeritage && groupMode) {
        write(f2, softLineBreakOrSpace(), group<[string, Space, FormatDanglingComments, Format]>([keyword, space(), formatComments, list]));
      } else {
        write(f2, space(), keyword, space(), formatComments, list);
      }
    }
  };
  const head = (f2: Pinned<IrFormatterFormatter>): void => {
    const name = class_.getName();
    if (name !== null && nameComments !== null) {
      write(
        f2,
        space(),
        asLeadingComments(nameComments.leading),
        nameWithoutComments(name.span()),
        buildersIndent<FormatTrailingComments>(asTrailingComments(nameComments.trailing)),
      );
    }
    const typeParameters = printTypeParametersTypeParameters(class_.typeParams(), { kind: NodeKind.Class, value: class_ });
    write(
      f2,
      new FormatNodeWithoutTrailingComments2<FormatTSTypeParameters>(typeParameters),
      buildersIndent<FormatTrailingComments>(trailingComments(typeParametersNode)),
    );
  };
  const keyword = isRecord ? "record" : "class";
  write(f, isDeclared(class_.modifiers()) ? "declare " : null, keyword);
  if (groupMode) {
    const heritageId = f.groupId("heritageGroup");
    inGroup(
      f,
      () => {
        head(f);
        inIndent(f, clauses);
      },
      heritageId,
    );
    if (class_.members().isEmpty(Member)) {
      space().fmt(f);
    } else {
      write(f, ifGroupBreaks(hardLineBreak()).withWithGroupId(heritageId), ifGroupFitsOnLine(space()).withWithGroupId(heritageId));
    }
  } else {
    head(f);
    clauses(f);
    write(f, space());
  }
  const body: AstNodes = { kind: AstNodesKind.ClassBody, value: class_ };
  formatNode(body, f, f2 => {
    const isEmpty = class_.members().isEmpty(Member);
    if (isEmpty) {
      write(f2, "{", formatDanglingCommentsWithBlockIndent(danglingComments(body)), "}");
      return;
    }
    if (!isEmpty && isRecord) {
      writeRecordBody(class_, f2);
      return;
    }
    write(f2, "{");
    inBlockIndent(f2, f3 => {
      writeTsInterfaceSignatures(class_.members(), f3);
    });
    write(f2, "}");
  });
  // Prettier's `shouldOmitSemicolon` doesn't know about records.
  if (isRecord) {
    const owner = class_.owner();
    if (owner.kind === NodeKind.Stmt && owner.value.isDefaultExport()) new OptionalSemicolon().fmt(f);
  }
}

/**
 * Returns the keyword that `func`'s declaration starts with, `hook` or `function`. A component, and a function that's
 * only declared (which is written like a function type), are written here in full, and then this returns `null`.
 */
export function writeComponentOrKeyword(func: Func, f: Pinned<IrFormatterFormatter>): string | null {
  "use noinline";
  const owner = func.owner();
  if (owner.kind !== NodeKind.Stmt) return "function";
  const statement = owner.value;
  const modifiers = statement.modifiers();
  if (!hasWord(modifiers, letters("component"), f)) {
    const keyword = hasWord(modifiers, letters("hook"), f) ? "hook" : "function";
    if (func.hasBody()) return keyword;
    const ident = func.getName();
    const name = ident !== null ? identifier(ident) : null;
    write(
      f,
      isDeclared(modifiers) ? "declare " : null,
      keyword,
      space(),
      name,
      leadingComments({ kind: AstNodesKind.FormalParameters, value: func }),
    );
    // `f/* comment */ (): void`
    writeTsCallSignatureDeclaration(func, f);
    const ty = func.returnType();
    const typeNode = ty !== null ? asDeclaredPredicate(ty) : null;
    if (typeNode !== null) {
      const expr = typeNode[1];
      // `%checks(a) /* comment */`
      const comments = f.comments().ofNode({ kind: AstNodesKind.Function, value: func }).dangling;
      write(f, " %checks(", expr, ")", asTrailingComments(comments));
    }
    new OptionalSemicolon().fmt(f);
    return null;
  }
  const x = isDeclared(modifiers) ? "declare " : null;
  const funcX = func.isAsync() ? "async " : null;
  const ident = func.getName();
  write(
    f,
    x,
    funcX,
    "component ",
    ident !== null ? identifier(ident) : null,
    printTypeParametersTypeParameters(func.typeParams(), { kind: NodeKind.Func, value: func }),
  );
  writeComponentParametersAndRenders(func, f);
  if (func.hasBody()) new FormatFunctionBody(func).fmt(f);
  else new OptionalSemicolon().fmt(f);
  return null;
}

/** `of string `, after the name of an enum. */
export function writeExplicitTypeOfEnum(declaration: Enum, f: Pinned<IrFormatterFormatter>): void {
  const span = declaration.flowExplicitType();
  if (span !== null) write(f, "of ", sourceText(span), space());
}

/** True for the `...` that ends an enum with unknown members, which has no comma after it. */
export function isUnknownMembersMark(member: EnumMember): boolean {
  return isText(member.text(), "...");
}

/** Returns `typeof ` or `type `, whichever the import (after its `import` keyword) or the specifier has at `start`. */
export function importKind(start: u32, f: Pinned<IrFormatterFormatter>): string {
  "use inline";
  const all = f.file().hir.text;
  if (start <= all.length && startsWithText(cut(all, start), "typeof")) return "typeof ";
  return "type ";
}

/**
 * `match (a) { .. }` as an expression is a `new` expression in the tree, which doesn't start with `new`. Returns the
 * `match (a)`, which is a call, and the `{ .. }`, which is an object.
 */
export function asMatchExpression(e: Expr): [Expr, Expr] | null {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.New) return null;
  const call = kind.value;
  const head = call.callee();
  const braces = call.args().first(Expr);
  if (braces === null) return null;
  return head.span().start === e.span().start && head.tag() === ExprTag.Call && braces.tag() === ExprTag.Object ? [head, braces] : null;
}

/** True for the `{ .. }` of a match expression. */
export function isBracesOfMatch(braces: Expr): boolean {
  const parent = braces.parent();
  if (parent.kind === NodeKind.Expr) {
    const matchExpression = asMatchExpression(parent.value);
    if (matchExpression !== null && matchExpression[1].eq2(braces)) return true;
  }
  return false;
}

/**
 * True for `pattern => body` in a match expression, which is a property in the tree. For Prettier the body isn't in a
 * property.
 */
export function isMatchExpressionCase(case_: Prop): boolean {
  if (!case_.file.isFlow) return false;
  const parent = case_.parent();
  return parent.kind === NodeKind.Expr && isBracesOfMatch(parent.value);
}

/**
 * `match (a) { .. }` as a statement is a `switch` statement in the tree, which doesn't start with `switch`. Returns
 * the `match (a)`, which is a call.
 */
export function headOfMatchStatement(statement: Stmt): Expr | null {
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Switch) {
    const expr = kind.expr;
    return expr.tag() === ExprTag.Call && expr.spannedSpan().start === statement.span().start ? expr : null;
  }
  return null;
}

/**
 * `match (a) { }` and `R { a: 1 }` are `new` expressions in the tree, which don't start with `new`. If `e` is one of
 * them, writes it and returns true.
 */
export function writeExpressionWithBraces(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): boolean {
  const head = call.callee();
  const braces = call.args().first(Expr);
  if (braces === null) return false;
  if (head.span().start !== e.span().start) return false;
  const head2 = head.asCall();
  const kind = braces.kind();
  if (head2 !== null && kind.kind === ExprKindTag.Object) {
    const cases = kind.value;
    const formatCases = formatWith(f2 => {
      const join = pinned(f2.joinNodesWithHardline());
      for (const case_ of cases.each(Prop)) {
        const content = formatWith(f3 => {
          formatNode(propAsAstNodes(case_), f3, f4 => {
            writeMatchExpressionCase(case_, f4);
          });
        });
        join.entry(case_.span(), content);
      }
    });
    writeMatch(head2, cases.isEmpty(Prop), formatCases, f);
  } else {
    const typeArgs = call.typeArgs();
    const emptyList = typeArgs.isEmpty(TypeNode) && head.isBeforeFlowTypeArguments() ? "<>" : null;
    write(f, head, emptyList, typeArguments(typeArgs, { kind: NodeKind.Expr, value: e }), space(), braces);
  }
  return true;
}

/**
 * A match statement is a `switch` statement in the tree, which doesn't start with `switch`. If `statement` is one,
 * writes it and returns true.
 */
export function writeMatchStatement(statement: Stmt, head: Expr, cases: List<Case>, f: Pinned<IrFormatterFormatter>): boolean {
  const call = head.asCall();
  const head2 = call !== null ? (headOfMatchStatement(statement)?.eq2(head) === true ? call : null) : null;
  if (head2 === null) return false;
  const formatCases = formatWith(f2 => {
    const join = pinned(f2.joinNodesWithHardline());
    for (const case_ of cases.each(Case)) {
      const content = formatWith(f3 => {
        formatNode({ kind: AstNodesKind.SwitchCase, value: case_ }, f3, (f4: Pinned<IrFormatterFormatter>): void => {
          writeMatchPatternAndGuard(case_.test(), f4);
          write(f4, " => ");
          const block = case_.body().first(Stmt);
          if (block !== null) {
            if (block.asBlock()?.isEmpty(Stmt) === true) {
              // An empty block in a `case` of a `switch` is printed differently.
              const node = stmtAsAstNodes(block);
              formatNode(node, f4, f5 => {
                write(f5, "{", formatDanglingCommentsWithBlockIndent(danglingComments(node)), "}");
              });
              return;
            }
          }
          write(f4, block);
        });
      });
      join.entry(case_.span(), content);
    }
  });
  writeMatch(head2, cases.isEmpty(Case), formatCases, f);
  return true;
}

/** Prettier's `printMatch`. `head` is the `match (a)`. */
function writeMatch(head: Call, isEmpty: boolean, cases: FormatWith, f: Pinned<IrFormatterFormatter>): void {
  const argument = head.args().first(Expr);
  write(f, group<[string, BlockIndent<Expr | null>, string]>(["match (", softBlockIndent<Expr | null>(argument), ")"]), " {");
  if (isEmpty) hardLineBreak().fmt(f);
  else blockIndent(cases).fmt(f);
  write(f, "}");
}

/** `pattern`, `pattern if (guard)`, which is a `&&` in the tree. */
function writeMatchPatternAndGuard(pattern: Expr | null, f: Pinned<IrFormatterFormatter>): void {
  if (pattern === null) return;
  const kind = pattern.kind();
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) {
    const { left, right } = kind;
    writeMatchPattern(left, { kind: PatternParentKind.Case }, f);
    // The guard isn't really an operand of `&&`, so it's written without the parentheses check.
    const guard = formatWith(f2 => {
      formatNode(exprAsAstNodes(right), f2, f3 => {
        writeExpression(right, { kind: ExprOptionsKind.None }, f3);
      });
    });
    group(buildersIndent<[Line, string, FormatWith, string]>([softLineBreakOrSpace(), "if (", guard, ")"])).fmt(f);
    return;
  }
  writeMatchPattern(pattern, { kind: PatternParentKind.Case }, f);
}

/**
 * Prettier's `printMatchCase` for a case of a match expression, which is a property with a
 * computed name in the tree.
 */
function writeMatchExpressionCase(case_: Prop, f: Pinned<IrFormatterFormatter>): void {
  const key = case_.key();
  let pattern: Expr | null;
  if (key !== null) {
    const kind = key.kind;
    const expr = kind.kind === KeyKindTag.Computed ? kind.value : null;
    pattern = expr;
  } else {
    pattern = null;
  }
  writeMatchPatternAndGuard(pattern, f);
  const body = case_.value();
  // Prettier's `needsParentheses`.
  let isArrow: boolean;
  if (body !== null) {
    const kind = body.kind();
    isArrow = kind.kind === ExprKindTag.Fn && kind.value.isArrow();
  } else {
    isArrow = false;
  }
  const body2 = isArrow ? "(" : null;
  const body3 = isArrow ? ")" : null;
  group<[string, Indent<[Line, [string | null, Expr | null, string | null, string]]>]>([
    " =>",
    buildersIndent<[Line, [string | null, Expr | null, string | null, string]]>([softLineBreakOrSpace(), [body2, body, body3, ","]]),
  ]).fmt(f);
}

/** A pattern's direct parent. */
const enum PatternParentKind {
  Case,
  /** The number of elements, not counting a rest element. */
  Array,
  Property,
  /** The pattern is the left side. */
  As,
  Other,
}
type PatternParent =
  | { readonly kind: PatternParentKind.Case }
  | { readonly kind: PatternParentKind.Array; readonly value: usize }
  | { readonly kind: PatternParentKind.Property }
  | { readonly kind: PatternParentKind.As }
  | { readonly kind: PatternParentKind.Other };

/** `a | b | c`, from left to right. */
function alternatives(pattern: Expr): Vec<Expr> {
  const all = pinned(new Vec<Expr>(64));
  let rest = pattern;
  for (;;) {
    const kind = rest.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.BitOr)) break;
    const left = kind.left;
    all.push(kind.right);
    rest = left;
  }
  all.push(rest);
  reversePart(all.room, 0, all.length);
  return all.moved();
}

/** Prettier's `printMatchPattern`. A pattern is an expression in the tree. */
function writeMatchPattern(pattern: Expr, parent: PatternParent, f: Pinned<IrFormatterFormatter>): void {
  if (!f.context.hasStackLeft()) return;
  const tag = pattern.tag();
  const unaryOp = pattern.unaryOp();
  let holds: boolean;
  switch (tag) {
    case ExprTag.Binary:
    case ExprTag.Object:
    case ExprTag.Array:
    case ExprTag.New:
    case ExprTag.Spread:
      holds = true;
      break;
    case ExprTag.Unary:
      if (unaryOp !== null && unaryOp === UnOp.Void) {
        holds = true;
        break;
      }
      holds = false;
      break;
    default:
      holds = false;
  }
  const isLeaf = !holds;
  if (isLeaf) {
    exprFmt(pattern, f);
    return;
  }
  formatNode(exprAsAstNodes(pattern), f, f2 => {
    writeCompoundMatchPattern(pattern, parent, f2);
  });
}

function writeCompoundMatchPattern(pattern: Expr, parent: PatternParent, f: Pinned<IrFormatterFormatter>): void {
  const kind = pattern.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary: {
      if (kind.op === BinOp.BitOr) {
        writeMatchOrPattern(pattern, parent, f);
        return;
      }
      const { left, right } = kind;
      writeMatchPattern(left, { kind: PatternParentKind.As }, f);
      write(f, " as ");
      writeMatchPattern(right, { kind: PatternParentKind.Other }, f);
      return;
    }
    case ExprKindTag.Unary: {
      const operand = kind.operand;
      // `const a`
      const all = pattern.text();
      const keyword = all.length > 0 && all[0] === ch("c") ? "const " : all.length > 0 && all[0] === ch("l") ? "let " : "var ";
      write(f, keyword, operand);
      return;
    }
    case ExprKindTag.Spread: {
      const argument = kind.value;
      write(f, "...");
      writeMatchPattern(argument, { kind: PatternParentKind.Other }, f);
      return;
    }
    case ExprKindTag.New: {
      const call = kind.value;
      const properties = formatWith(f2 => {
        const callProperties = call.args().first(Expr);
        if (callProperties !== null) {
          writeMatchPattern(callProperties, { kind: PatternParentKind.Other }, f2);
          return;
        }
      });
      group<[Expr, Space, FormatWith]>([call.callee(), space(), properties]).fmt(f);
      return;
    }
    case ExprKindTag.Array: {
      const elements = kind.value;
      const expr = elements.last(Expr);
      const hasRest = expr !== null && expr.tag() === ExprTag.Spread;
      const count = elements.getLen(Expr) - bitOf(hasRest);
      const content = (f2: Pinned<IrFormatterFormatter>): void => {
        let count2 = 0;
        for (const element of elements.each(Expr)) {
          const i = count2++;
          if (i > 0) write(f2, ",", softLineBreakOrSpace());
          writeMatchPattern(element, { kind: PatternParentKind.Array, value: count }, f2);
        }
        if (!hasRest) ifGroupBreaks(",").fmt(f2);
        formatDanglingCommentsFmt(danglingComments(exprAsAstNodes(pattern)), f2);
      };
      inGroup(f, () => {
        write(f, "[");
        inSoftBlockIndent(f, content);
        write(f, "]");
      });
      return;
    }
    case ExprKindTag.Object: {
      const properties = kind.value;
      const prop = properties.last(Prop);
      const hasRest = prop !== null && prop.kind() === PropKind.Spread;
      const content = (f2: Pinned<IrFormatterFormatter>): void => {
        let count = 0;
        for (const property of properties.each(Prop)) {
          const i = count++;
          if (i > 0) write(f2, ",", softLineBreakOrSpace());
          formatNode(propAsAstNodes(property), f2, f3 => {
            writeMatchObjectPatternProperty(property, f3);
          });
        }
        if (!hasRest) ifGroupBreaks(",").fmt(f2);
        formatDanglingCommentsFmt(danglingComments(exprAsAstNodes(pattern)), f2);
      };
      inGroup(f, () => {
        write(f, "{");
        inSoftBlockIndent(f, content);
        write(f, "}");
      });
      return;
    }
    default:
      return;
  }
}

/** `a: pattern`, `const a`, `...const a`, `...` */
function writeMatchObjectPatternProperty(property: Prop, f: Pinned<IrFormatterFormatter>): void {
  const value = property.value();
  if (value === null) return;
  const kind = property.kind();
  let key: Key | null;
  if (kind === PropKind.Spread) {
    write(f, "...");
    key = null;
  } else {
    key = property.key();
  }
  if (key === null) {
    writeMatchPattern(value, { kind: PatternParentKind.Other }, f);
    return;
  }
  const key2 = key;
  const span = key2.span(f.file());
  const formatKey = (f2: Pinned<IrFormatterFormatter>): void => {
    formatName(span, f2, f3 => {
      if (key2.kind.kind === KeyKindTag.String) {
        new FormatStringLiteral(span).fmt(f3);
        return;
      }
      sourceText(span).fmt(f3);
    });
  };
  const formatValue = (f2: Pinned<IrFormatterFormatter>): void => {
    writeMatchPattern(value, { kind: PatternParentKind.Property }, f2);
  };
  inGroup(f, () => {
    formatKey(f);
    write(f, ":");
    inIndent(f, () => {
      write(f, softLineBreakOrSpace());
      formatValue(f);
    });
  });
}

/** Prettier's `isSimpleMatchPattern`. */
function isSimpleMatchPattern(pattern: Expr): boolean {
  switch (pattern.tag()) {
    case ExprTag.Ident:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.String:
      return true;
    case ExprTag.Unary:
      return pattern.unaryOp() !== UnOp.Void;
    default:
      return false;
  }
}

/** One of the patterns of `a | b`. */
class FormatAlternative implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    writeMatchPattern(this.value, { kind: PatternParentKind.Other }, f);
  }
}

/** Prettier's `printMatchOrPattern`. */
function writeMatchOrPattern(pattern: Expr, parent: PatternParent, f: Pinned<IrFormatterFormatter>): void {
  const patterns = pinned(alternatives(pattern));
  // Prettier's `shouldHugMatchOrPattern`: one object pattern among simple ones.
  const all = patterns.all();
  let count = 0;
  for (const item of all) {
    if (item.tag() !== ExprTag.Object) continue;
    count++;
  }
  const shouldHug =
    count === 1 &&
    patterns.all().every(x => x.tag() === ExprTag.Object || isSimpleMatchPattern(x)) &&
    !f.comments().hasCommentInSpan(pattern.span());
  if (shouldHug) {
    const exprs = patterns.all();
    for (let index = 0; index < exprs.length; index++) {
      const pattern = exprs[index];
      if (index > 0) write(f, " | ");
      writeMatchPattern(pattern, { kind: PatternParentKind.Other }, f);
    }
    return;
  }
  const shouldIndent =
    !(parent.kind === PatternParentKind.Case || parent.kind === PatternParentKind.Array || parent.kind === PatternParentKind.Property) &&
    !f.comments().hasLeadingOwnLineComment(pattern.span().start);
  const code = (f2: Pinned<IrFormatterFormatter>): void => {
    ifGroupBreaks("| ").fmt(f2);
    const exprs = patterns.all();
    for (let index = 0; index < exprs.length; index++) {
      const exprExpr = exprs[index];
      if (index > 0) write(f2, softLineBreakOrSpace(), "| ");
      // The pattern is aligned without its comments:
      //
      //     | a
      //     // comment
      //     | b
      const node = exprAsChainElement(exprExpr);
      write(
        f2,
        leadingComments(node),
        align(2, new FormatNodeWithoutTrailingComments<FormatAlternative>(new FormatAlternative(exprExpr))),
        trailingComments(node),
      );
    }
  };
  if (parent.kind === PatternParentKind.As) {
    const line = softLineBreak();
    const content = ifGroupBreaks(line);
    write(f, "(");
    inGroup(f, () => {
      inIndent(f, () => {
        write(f, content);
        code(f);
      });
      write(f, softLineBreak());
    });
    write(f, ")");
    return;
  }
  if (parent.kind === PatternParentKind.Array) {
    const count = parent.value;
    if (count > 1) {
      inGroup(f, () => {
        inIndent(f, () => {
          inIfGroupBreaks(f, () => write(f, "(", softLineBreak()));
          code(f);
        });
        write(f, softLineBreak(), ifGroupBreaks(")"));
      });
      return;
    }
  }
  if (shouldIndent) {
    inGroup(f, () => {
      inIndent(f, code);
    });
    return;
  }
  inGroup(f, code);
}

/** True if `class` is `record A { }`. */
function isRecord(class_: Class, f: Pinned<IrFormatterFormatter>): boolean {
  return hasWord(class_.modifiers(), letters("record"), f);
}

/** Same, for a class in any file. */
export function isFlowRecord(class_: Class): boolean {
  "use inline";
  return class_.file.isFlow && hasWordIn(class_.file, class_.modifiers(), letters("record"));
}

/** The `{ }` of a record that has members. Prettier's `printClassBody`. */
function writeRecordBody(class_: Class, f: Pinned<IrFormatterFormatter>): void {
  const members = class_.members();
  const isConsistent = quotePropertiesIsConsistent(f.options().quoteProperties);
  if (isConsistent) {
    const found = members.some(Member, member => {
      const key = member.key();
      return key !== null && keyRequiresQuotes(key, memberAsAstNodes(member), f);
    });
    f.context.pushQuoteNeeded(found);
  }
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    const join = pinned(f2.joinNodesWithHardline());
    for (const member of members.each(Member)) {
      if (member.kind() === MemberKind.Property) {
        join.entry<[FormatRecordProperty, string]>(member.span(), [new FormatRecordProperty(member), ","]);
      } else {
        join.entry(member.span(), member);
      }
    }
  };
  write(f, "{");
  inBlockIndent(f, content);
  write(f, "}");
  if (isConsistent) f.context.popQuoteNeeded();
}

/** `a: T = b`, `static a: T = b` */
class FormatRecordProperty implements Value {
  constructor(readonly value: Member) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const member = this.value;
    const node = memberAsAstNodes(member);
    formatNode(node, f, f2 => {
      write(f2, member.isStatic() ? "static " : null);
      const key = member.key();
      if (key !== null) formatComputedOrPropertyKey(key, node, f2);
      const ty = member.ty();
      write(f2, ty !== null ? new FormatTypeAnnotation(ty) : null);
      const value = member.init();
      if (value !== null) {
        write(f2, " = ", value);
        return;
      }
    });
  }
}

/**
 * True if Prettier parses the Flow file at `path` with `babel-flow` instead of `flow`. `flow` has to be requested
 * explicitly, with the `parser` option or a `.js.flow` extension.
 */
export function isParsedByBabelFlow(options: Pinned<FormatOptions>, path: Bytes): boolean {
  const filepath = options.filepath;
  const name = filepath !== null && filepath.length !== 0 ? filepath : null;
  const isFlowByName = endsWithIgnoreAsciiCase(name ?? path, letters(".js.flow"));
  const parser = options.parser;
  return !(parser !== null && isText(parser, "flow")) && !isFlowByName;
}

/** True if `text` contains something that looks like a comment that `uncommented` handles. */
export function mayHaveCommentTypes(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    const at = indexOf(rest, letters("/*"));
    if (at === null) break;
    const from = at + 2;
    rest = from <= rest.length ? cut(rest, from) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!(item === 32 || item === 9)) break;
      count++;
    }
    const code = count <= rest.length ? cut(rest, count) : NOTHING;
    if (startsWithText(code, ":") || startsWithText(code, "flow-include")) return true;
  }
  return false;
}

/**
 * Babel's `flowComments` plugin, which `babel-flow` enables and `flow` doesn't. The content of `/*:: * /`,
 * `/*flow-include * /` and `/*: * /` is code, and Prettier prints it as code. Returns the text to parse and format in
 * place of `file`, if it has such a comment.
 */
export function uncommented(file: File): Pinned<Buf> | null {
  const text = file.hir.text;
  let out: Pinned<Buf> | null = null;
  let copied: usize = 0;
  const iterator = pinned(comments(file));
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    const span = comment.span();
    const prefix = stripPrefix(slice(file, span), "/*");
    const inner = prefix !== null ? stripSuffix(prefix, "*/") : null;
    if (inner === null) continue;
    let count = 0;
    for (const item of inner) {
      if (!(item === 32 || item === 9)) break;
      count++;
    }
    const code = count <= inner.length ? cut(inner, count) : NOTHING;
    let code2: Bytes;
    if (code.length >= 2 && code[0] === ch(":") && code[1] === ch(":")) {
      const code3 = cut(code, 2);
      code2 = code3;
    } else if (code.length >= 1 && code[0] === ch(":")) {
      code2 = code;
    } else {
      const code3 = stripPrefix(code, "flow-include");
      if (code3 !== null) code2 = code3;
      else continue;
    }
    if (out === null) out = new Buf(text.length);
    out.add(copied <= span.start && span.start <= text.length ? cut(text, copied, span.start) : NOTHING);
    // A `/*::` that's alone on its line doesn't leave an empty line behind.
    const from = trimAsciiEnd(out.bytes()).length;
    const whitespaceBefore = from <= out.length ? cut(out.room, from, out.length) : NOTHING;
    const isAtStartOfLine = whitespaceBefore.length === out.length || indexOfAny(whitespaceBefore, letters("\r\n")) !== null;
    let count2 = 0;
    for (const item of code2) {
      if (!(item === 32 || item === 9)) break;
      count2++;
    }
    const line2: usize | null =
      count2 <= code2.length && code2.length - count2 >= 2 && code2[count2] === 13 && code2[count2 + 1] === 10
        ? count2 + 2
        : count2 <= code2.length && code2.length - count2 >= 1 && (code2[count2] === 13 || code2[count2] === 10)
          ? count2 + 1
          : null;
    const code3: Bytes = line2 !== null && isAtStartOfLine ? (line2 <= code2.length ? cut(code2, line2) : NOTHING) : code2;
    out.add(code3);
    copied = span.end;
    // For Prettier, code that ends right before a `*/` is never followed by an empty line.
    const rest: Bytes = copied <= text.length ? cut(text, copied) : NOTHING;
    let count3 = 0;
    for (const item of rest) {
      if (!(item === 32 || item === 9)) break;
      count3++;
    }
    const line: usize | null =
      count3 <= rest.length && rest.length - count3 >= 2 && rest[count3] === 13 && rest[count3 + 1] === 10
        ? count3 + 2
        : count3 <= rest.length && rest.length - count3 >= 1 && (rest[count3] === 13 || rest[count3] === 10)
          ? count3 + 1
          : null;
    if (line === null) continue;
    // A `*/` that starts its line doesn't leave an empty line behind.
    const from2 = trimAsciiEnd(code3).length;
    const trailingWhitespace = from2 <= code3.length ? cut(code3, from2) : NOTHING;
    const startsLine = indexOfAny(trailingWhitespace, letters("\r\n")) !== null;
    if (!startsLine) out.add(line <= rest.length ? cut(rest, 0, line) : NOTHING);
    copied += line;
    for (;;) {
      const rest = copied <= text.length ? cut(text, copied) : NOTHING;
      // Returns the length of the line that `rest` starts with, if it contains only spaces and tabs.
      let count = 0;
      for (const item of rest) {
        if (!(item === 32 || item === 9)) break;
        count++;
      }
      const line: usize | null =
        count <= rest.length && rest.length - count >= 2 && rest[count] === 13 && rest[count + 1] === 10
          ? count + 2
          : count <= rest.length && rest.length - count >= 1 && (rest[count] === 13 || rest[count] === 10)
            ? count + 1
            : null;
      if (line === null) break;
      copied += line;
    }
  }
  if (out === null) return null;
  out.add(copied <= text.length ? cut(text, copied) : NOTHING);
  return out;
}
