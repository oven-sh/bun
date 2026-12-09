"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, cut, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, jsLineBreakLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { PRINT_OBJECT_LIKE_PRETTY_FORMAT_TABLE } from "../../../common/tables.ts";
import { Expr, ExprKindTag, Template } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeFromExprExpr, nodeFromTyTypeNode, nodeSpan } from "../../ast/node.ts";
import { TypeKindTag, TypeNode, TypeTag, TypeTemplate } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, newDeclaration, variables } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { commentsExistBetween } from "../../tokens/index.ts";
import { isUnionOrIntersectionType, typeConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isStringLike } from "../../types/utils/base-type-utils.ts";
import { getConstraintInfo } from "../../types/utils/get-constraint-info.ts";
import { numberToString } from "../../utils/text.ts";
import {
  OperatorPrecedence,
  getOperatorPrecedenceForNode,
  getOperatorPrecedenceOfTsParent,
  operatorPrecedenceCmp,
} from "../../utils/ts-utils/precedence.ts";
import { getMovedNodeCode } from "../../utils/ts-utils/wrapping-fixer.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, Chain, ExprTag, FnKind, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

function templateLiteralTypeOrValueSpanOfQuasi<T extends TemplateLiteralTypeOrValueSpanOfQuasi>(self: T, i: usize): Span {
  "use inline";
  if (self instanceof Template) return templateSpanOfQuasi(self, i);
  if (self instanceof TypeTemplate) return typeTemplateSpanOfQuasi(self, i);
  unreachable();
}

type TemplateLiteralTypeOrValueSpanOfQuasi = Template | TypeTemplate;

function templateLiteralTypeOrValueCookedOfQuasi<T extends TemplateLiteralTypeOrValueCookedOfQuasi>(self: T, i: usize): Name | null {
  "use inline";
  if (self instanceof Template) return templateCookedOfQuasi(self, i);
  if (self instanceof TypeTemplate) return typeTemplateCookedOfQuasi(self, i);
  unreachable();
}

type TemplateLiteralTypeOrValueCookedOfQuasi = Template | TypeTemplate;

function templateLiteralTypeOrValueRawOfQuasi<T extends TemplateLiteralTypeOrValueRawOfQuasi>(self: T, i: usize): Bytes {
  "use inline";
  if (self instanceof Template) return templateRawOfQuasi(self, i);
  if (self instanceof TypeTemplate) return typeTemplateRawOfQuasi(self, i);
  unreachable();
}

type TemplateLiteralTypeOrValueRawOfQuasi = Template | TypeTemplate;

/** Disallow unnecessary template expressions. */
export class NoUnnecessaryTemplateExpression implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-template-expression", LintRuleKind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Template]).withTypes([TypeTag.Template]);
  }

  checkTemplateLiteral(node: Expr, cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Template) return;
    const template = kind.value;
    const expressions = template.getExprs();
    const first = expressions.first(Expr);
    if (first === null) return;
    const parent = node.parent();
    if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate) return;
    const outer = first.outerSpan();
    if (isTrivialInterpolation(template, expressions.getLen(Expr), outer, cx)) {
      const ty = getConstraintInfo(first.ty()).constraintType;
      if (ty !== null && isStringLike(ty)) {
        reportSingleInterpolation(nodeFromExprExpr(node), nodeFromExprExpr(first), template.quasiSpan(0), outer, cx);
        return;
      }
    }
    const all = pinned(new Vec<[Span, Interpolation | null]>());
    for (const it of expressions.each(Expr)) all.push([it.span(), interpolationOfExpression(it)]);
    reportInterpolations(template, all.all(), cx);
  }

  checkTemplateLiteralType(node: TypeNode, cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>): void {
    const template = node.asTemplate();
    if (template === null) return;
    const types = template.getTypes();
    const first = types.first(TypeNode);
    if (first === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const outer = first.outerSpan();
    if (isTrivialInterpolation(template, types.getLen(TypeNode), outer, cx)) {
      const info = getConstraintInfo(first.ty());
      if (!info.isTypeParameter) {
        const it = info.constraintType;
        if (it !== null && isStringLike(it) && !isEnumMemberType(it, isOxlint)) {
          reportSingleInterpolation(nodeFromTyTypeNode(node), nodeFromTyTypeNode(first), template.quasiSpan(0), outer, cx);
          return;
        }
      }
    }
    const all = pinned(new Vec<[Span, Interpolation | null]>());
    for (const it of types.each(TypeNode)) all.push([it.span(), interpolationOfType(it)]);
    reportInterpolations(template, all.all(), cx);
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryTemplateExpression {
    return new NoUnnecessaryTemplateExpression();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>): void {
    this.checkTemplateLiteral(node, cx);
  }

  onTy(node: TypeNode, cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>): void {
    this.checkTemplateLiteralType(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_UNNECESSARY_TEMPLATE_EXPRESSION: Message = Message.new(
  "noUnnecessaryTemplateExpression",
  "Template literal expression is unnecessary and can be simplified.",
);

function templateCookedOfQuasi(self: Template, i: usize): Name | null {
  return self.cooked(i);
}

function templateRawOfQuasi(self: Template, i: usize): Bytes {
  return self.raw(i);
}

function templateSpanOfQuasi(self: Template, i: usize): Span {
  return self.quasiSpan(i);
}

function typeTemplateCookedOfQuasi(self: TypeTemplate, i: usize): Name | null {
  return self.cooked(i);
}

function typeTemplateRawOfQuasi(self: TypeTemplate, i: usize): Bytes {
  return self.raw(i);
}

function typeTemplateSpanOfQuasi(self: TypeTemplate, i: usize): Span {
  return self.quasiSpan(i);
}

/** Something that could be written directly in the template's text instead of between `${` and `}`. */
const enum InterpolationKind {
  /** `undefined`, `Infinity`, `NaN`, and the types `null` and `undefined`. */
  Name,
  /** Its value. */
  String,
  Number,
  /** In base 10. */
  BigInt,
  /** `true`, `false`, `null` */
  Keyword,
  Regex,
  Template,
}
type Interpolation =
  | { readonly kind: InterpolationKind.Name }
  | { readonly kind: InterpolationKind.String; readonly value: Name }
  | { readonly kind: InterpolationKind.Number; readonly value: number }
  | { readonly kind: InterpolationKind.BigInt; readonly value: Name }
  | { readonly kind: InterpolationKind.Keyword; readonly value: string }
  | { readonly kind: InterpolationKind.Regex; readonly value: Expr }
  | {
      readonly kind: InterpolationKind.Template;
      readonly quasiCount: usize;
      readonly firstRaw: Bytes;
      readonly lastRaw: Bytes;
      readonly value: Name | null;
    };

class InterpolationInfo implements Value {
  constructor(
    public interpolation: Span,
    public kind: Interpolation,
    public prevQuasi: Span,
    public prevRaw: Bytes,
    public nextQuasi: Span,
    public nextRaw: Bytes,
  ) {}

  moved(): InterpolationInfo {
    return new InterpolationInfo(this.interpolation, this.kind, this.prevQuasi, this.prevRaw, this.nextQuasi, this.nextRaw);
  }

  become(this: Pinned<InterpolationInfo>, other: InterpolationInfo): void {
    this.interpolation = other.interpolation;
    this.kind = other.kind;
    this.prevQuasi = other.prevQuasi;
    this.prevRaw = other.prevRaw;
    this.nextQuasi = other.nextQuasi;
    this.nextRaw = other.nextRaw;
  }
}

function interpolationOfExpression(node: Expr): Interpolation | null {
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      if (name.isAny(["undefined", "Infinity", "NaN"])) return { kind: InterpolationKind.Name };
      break;
    }
    case ExprKindTag.String:
      return { kind: InterpolationKind.String, value: kind.value };
    case ExprKindTag.Number:
      return { kind: InterpolationKind.Number, value: kind.value };
    case ExprKindTag.BigInt:
      return { kind: InterpolationKind.BigInt, value: kind.value };
    case ExprKindTag.True:
      return { kind: InterpolationKind.Keyword, value: "true" };
    case ExprKindTag.False:
      return { kind: InterpolationKind.Keyword, value: "false" };
    case ExprKindTag.Null:
      return { kind: InterpolationKind.Keyword, value: "null" };
    case ExprKindTag.Regex: {
      const regex = kind.value;
      return { kind: InterpolationKind.Regex, value: regex };
    }
    case ExprKindTag.Template: {
      const template = kind.value;
      return {
        kind: InterpolationKind.Template,
        quasiCount: template.quasiCount(),
        firstRaw: template.raw(0),
        lastRaw: template.raw(template.quasiCount() - 1),
        value: template.asStatic(),
      };
    }
  }
  return null;
}

function interpolationOfType(node: TypeNode): Interpolation | null {
  // The literal of `-1` is a `UnaryExpression`.
  const kind = node.kind();
  switch (kind.kind) {
    case TypeKindTag.Keyword:
      if (kind.value === Keyword.Null || kind.value === Keyword.Undefined) return { kind: InterpolationKind.Name };
      break;
    case TypeKindTag.StringLit: {
      const value = kind.value;
      if (startsWithText(node.text(), "`")) {
        const raw: Bytes = slice(node.file, node.span().shrink(1, 1));
        return { kind: InterpolationKind.Template, quasiCount: 1, firstRaw: raw, lastRaw: raw, value };
      }
      return { kind: InterpolationKind.String, value: kind.value };
    }
    case TypeKindTag.NumberLit: {
      const value: number = kind.value;
      if (!startsWithText(node.text(), "-")) {
        return { kind: InterpolationKind.Number, value };
      }
      break;
    }
    case TypeKindTag.BigIntLit:
      if (!kind.negative) {
        return { kind: InterpolationKind.BigInt, value: kind.text };
      }
      break;
    case TypeKindTag.BoolLit:
      if (kind.value as boolean) {
        return { kind: InterpolationKind.Keyword, value: "true" };
      }
      if (!(kind.value as boolean)) {
        return { kind: InterpolationKind.Keyword, value: "false" };
      }
      break;
  }
  return null;
}

/** For tsgolint a line ends with `\n` or `\r\n`. */
function startsWithNewLine(bytes: Bytes, isOxlint: boolean): boolean {
  if (isOxlint) return startsWithText(bytes, "\n") || startsWithText(bytes, "\r\n");
  return jsLineBreakLen(bytes) > 0;
}

/** Whitespace at the end of a line is clearer as `${' '}`. */
function isTrailingWhitespace(kind: Interpolation, nextRaw: Bytes, isOxlint: boolean): boolean {
  let isWhitespace: boolean;
  switch (kind.kind) {
    case InterpolationKind.String:
      isWhitespace = isAllJsWhitespace(kind.value.bytes());
      break;
    case InterpolationKind.Template: {
      const value = kind.value;
      if (isOxlint) {
        // tsgolint tests the value of a template without substitutions.
        isWhitespace = value !== null && isAllJsWhitespace(value.bytes());
        break;
      }
      const { quasiCount, firstRaw } = kind;
      isWhitespace = quasiCount === 1 && isAllJsWhitespace(firstRaw);
      break;
    }
    default:
      isWhitespace = false;
  }
  return isWhitespace && startsWithNewLine(nextRaw, isOxlint);
}

function backslashesAtEnd(text: Bytes): usize {
  "use inline";
  let count = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] !== ch("\\")) break;
    count++;
  }
  return count;
}

function endsWithUnescapedDollarSign(text: Bytes): boolean {
  if (text.length > 0 && text[text.length - 1] === 36) {
    const before = cut(text, 0, text.length - 1);
    if (backslashesAtEnd(before) % 2 === 0) return true;
  }
  return false;
}

/** `String(regex)`, with every backslash escaped. */
function regexText(regex: Expr): Buf {
  const text = pinned(Buf.of(PRINT_OBJECT_LIKE_PRETTY_FORMAT_TABLE));
  for (const byte of regex.pattern()) {
    if (byte === ch("\\")) text.push(ch("\\"));
    text.push(byte);
  }
  text.push(ch("/"));
  const flags = regex.flags();
  const all = "dgimsuvy";
  for (let i = 0; i < 8; i++) {
    const char = all.charCodeAt(i);
    if (!containsChar(flags, char)) continue;
    text.push(char);
  }
  return text.moved();
}

/** Adds a backslash before each unescaped `` ` `` and `${`. */
function escapeTemplateSyntax(value: Bytes): Buf {
  const escaped = pinned(new Buf(value.length + 2));
  let backslashes: i32 = 0;
  for (let i = 0; i < value.length; i++) {
    const byte = value[i];
    const isSyntax = byte === ch("`") || (byte === ch("$") && holdsFor(i + 1, at => at < value.length && value[at] === ch("{")));
    if (isSyntax && 0 + (backslashes % 2) === 0) escaped.push(ch("\\"));
    escaped.push(byte);
    backslashes = byte === ch("\\") ? (backslashes + 1) | 0 : 0;
  }
  return escaped.moved();
}

function remove(span: Span): Fix {
  return new Fix(span, new Buf());
}

function isEnumMemberType(ty: Type, isOxlint: boolean): boolean {
  const iterator = pinned(typeConstituents(ty).iter());
  let found: boolean = false;
  for (let t = iterator.next(); t !== null; t = iterator.next()) {
    let holds: boolean;
    // tsgolint's `TypeRecurser` descends into nested unions and intersections.
    if (isOxlint && isUnionOrIntersectionType(t)) {
      holds = isEnumMemberType(t, isOxlint);
    } else {
      const symbol2 = t.getSymbol();
      const tsNode = symbol2 !== null ? symbol2.valueDeclaration() : null;
      holds = tsNode !== null && tsNode.kind() === SemaNodeKind.EnumMember;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `${a}`, without a comment. `first` is the interpolation including its parentheses. */
function isTrivialInterpolation<
  U extends TemplateLiteralTypeOrValueSpanOfQuasi & TemplateLiteralTypeOrValueCookedOfQuasi & TemplateLiteralTypeOrValueRawOfQuasi,
>(template: U, interpolations: usize, first: Span, cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>): boolean {
  if (interpolations !== 1) return false;
  const head = templateLiteralTypeOrValueSpanOfQuasi(template, 0);
  const tail = templateLiteralTypeOrValueSpanOfQuasi(template, 1);
  // tsgolint compares the cooked texts, and looks for comments before and after the interpolation, not inside it.
  if (cx.base.file.language.isOxlint) {
    const i = 0 as usize;
    const cooked = templateLiteralTypeOrValueCookedOfQuasi(template, i);
    const holds =
      cooked !== null &&
      cooked.bytes().length === 0 &&
      holdsFor(1, i2 =>
        isSomeAnd(templateLiteralTypeOrValueCookedOfQuasi(template, i2), cookedOfQuasi2 => cookedOfQuasi2.bytes().length === 0),
      );
    return holds && !commentsExistBetween(cx.base.file, head, first) && !commentsExistBetween(cx.base.file, first, tail);
  }
  return (
    templateLiteralTypeOrValueRawOfQuasi(template, 0).length === 0 &&
    templateLiteralTypeOrValueRawOfQuasi(template, 1).length === 0 &&
    !commentsExistBetween(cx.base.file, head, tail)
  );
}

/**
 * typescript-go's `GetExpressionPrecedence` for an unparenthesized expression, where it differs from
 * typescript-eslint's `getOperatorPrecedence`: a call binds like a member access, `??` like `||`, and `=` and
 * `satisfies` aren't `Invalid`. Its `OptionalChain`, between `LeftHandSide` and `Member`, is `LeftHandSide` here.
 */
function getExpressionPrecedence(node: Expr): OperatorPrecedence {
  if (node.chain() !== Chain.No) return OperatorPrecedence.LeftHandSide;
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Call:
    case ExprKindTag.ImportCall:
    case ExprKindTag.Instantiation:
      return OperatorPrecedence.Member;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Nullish) return OperatorPrecedence.LogicalOR;
      if (kind.op === BinOp.EqEq) return OperatorPrecedence.Equality;
      break;
    case ExprKindTag.Assign:
      return OperatorPrecedence.Assignment;
    case ExprKindTag.Satisfies:
      return OperatorPrecedence.Relational;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) return OperatorPrecedence.Assignment;
      break;
    }
  }
  return getOperatorPrecedenceForNode(node);
}

/**
 * True if tsgolint parenthesizes `moved` when it replaces `template`. It does if the template's parent is an
 * expression, unless `moved` binds more tightly than that parent. A `ParenthesizedExpression` binds the most tightly.
 */
function isWrappedByTsgolint(template: Expr, moved: Expr): boolean {
  if (template.isParenthesized()) return true;
  if (moved.isParenthesized()) return false;
  const parent = template.parent();
  let parentPrecedence: OperatorPrecedence;
  if (parent.kind === NodeKind.Func && parent.value.isArrow()) {
    parentPrecedence = OperatorPrecedence.Assignment;
  } else if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const parentPrecedence2 = getOperatorPrecedenceOfTsParent(template);
    if (parentPrecedence2 === OperatorPrecedence.Invalid) return false;
    if (parent2.chain() !== Chain.No) {
      parentPrecedence = OperatorPrecedence.LeftHandSide;
    } else if (parentPrecedence2 === OperatorPrecedence.LeftHandSide && parent2.tag() !== ExprTag.New) {
      parentPrecedence = OperatorPrecedence.Member;
    } else if (parent2.binaryOp() === BinOp.Nullish) {
      // `a || b ?? c` is a syntax error.
      const binaryOp = moved.binaryOp();
      if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or)) return true;
      parentPrecedence = OperatorPrecedence.LogicalOR;
    } else {
      parentPrecedence = parentPrecedence2;
    }
  } else {
    // For TypeScript the parent isn't an expression: a `TemplateSpan`, a `JsxExpression`.
    return false;
  }
  return operatorPrecedenceCmp(getExpressionPrecedence(moved), parentPrecedence) <= 0;
}

/**
 * True if the `TemplateLiteralType`'s parent is an expression for typescript-go, which includes the
 * `ExpressionWithTypeArguments` after `extends` or `implements`. tsgolint then parenthesizes the type.
 */
function isTypeOfExpression(template: TypeNode): boolean {
  const parent = template.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      // The type arguments of `<a<T>></a>` belong to the `JsxOpeningElement`, which isn't an expression.
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Jsx) return kind.value.isSelfClosing();
      // `extends B<Args>`
      return true;
    }
    case NodeKind.Func: {
      const func = parent.value;
      const kind = func.kind();
      if (kind === FnKind.Arrow || kind === FnKind.Expr) return true;
      return false;
    }
    case NodeKind.Class:
      return true;
    case NodeKind.Type: {
      const heritage = parent.value;
      const heritageParent = heritage.parent();
      if (heritageParent.kind === NodeKind.Class) {
        const class_ = heritageParent.value;
        return class_.implements().some(TypeNode, implement => implement.span().equals(heritage.span()));
      }
      if (heritageParent.kind === NodeKind.Stmt) {
        const statement = heritageParent.value;
        return statement.asInterface() !== null;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * Returns the lowest precedence a type can have to replace `ty` without parentheses, or 0 if any type works there. A
 * conditional or function type has precedence 0, a union 1, an intersection 2, `keyof T` 3.
 */
export function minPrecedenceAt(ty: TypeNode): u8 {
  const parent = ty.parent();
  if (parent.kind === NodeKind.TupleElem) {
    const element = parent.value;
    if (element.isOptional() && element.getName() === null) return 4;
  }
  if (parent.kind === NodeKind.Type) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    switch (kind.kind) {
      case TypeKindTag.Array:
        return 4;
      case TypeKindTag.IndexedAccess:
        if (kind.obj.span().equals(ty.span())) return 4;
        break;
      case TypeKindTag.Keyof:
      case TypeKindTag.Readonly:
      case TypeKindTag.Unique:
        return 3;
      case TypeKindTag.Intersection:
        return 2;
      case TypeKindTag.Union:
        return 1;
      case TypeKindTag.Cond: {
        const { check_, extends_ } = kind;
        if (check_.span().equals(ty.span()) || extends_.span().equals(ty.span())) return 1;
        break;
      }
    }
    return 0;
  }
  return 0;
}

/**
 * True if the type around `template` would split `moved` apart: `A | B` in `T[]`, `T[K]`, `keyof T`, `T & C` or
 * `[T?]`, or a conditional type in a union or before another conditional's `?`. tsgolint adds no parentheses there.
 */
function movedTypeNeedsParentheses(template: TypeNode, moved: TypeNode): boolean {
  const kind = moved.kind();
  let binding: u8;
  switch (kind.kind) {
    case TypeKindTag.Cond:
    case TypeKindTag.Fn:
      binding = 0;
      break;
    case TypeKindTag.Union:
      binding = 1;
      break;
    case TypeKindTag.Intersection:
      binding = 2;
      break;
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.Unique:
    case TypeKindTag.Infer:
      binding = 3;
      break;
    default:
      return false;
  }
  return binding < minPrecedenceAt(template);
}

/**
 * True if `` `${interpolation}` `` is probably there to convert whatever a caller passes to a string. The declared
 * type is what the author promises, not what arrives at run time. This covers parameters and `` a = `${a}` ``.
 */
function isCoercion(template: Node, interpolation: Node): boolean {
  if (!(template.kind === NodeKind.Expr && interpolation.kind === NodeKind.Expr)) return false;
  const template2 = template.value;
  const interpolation2 = interpolation.value;
  const symbol = interpolation2.symbol();
  if (symbol === null) return false;
  const parent = template2.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (parent2.tag() === ExprTag.Assign) {
      const left = parent2.left();
      const symbol2 = left !== null ? left.symbol() : null;
      if (symbol2 !== null && symbol2.eq(symbol)) return true;
    }
  }
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  return found !== null && found.kind === DeclarationTag.Param;
}

/** `head` is the text before the interpolation, `outer` the interpolation including its parentheses. */
function reportSingleInterpolation(
  node: Node,
  interpolation: Node,
  head: Span,
  outer: Span,
  cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>,
): void {
  if (!cx.base.file.language.isOxlint) {
    const span = nodeSpan(interpolation);
    const gone = pinned(
      cx.report(Span.new(Math.max(span.start - 2, 0), (span.end + 1) >>> 0), NO_UNNECESSARY_TEMPLATE_EXPRESSION).fixWhereSafe(
        (): boolean => !isCoercion(node, interpolation),
        (fixer: File): Pinned<Fix> => fixerReplace(fixer, node, getMovedNodeCode(node, interpolation)),
      ),
    );
    gone.drop();
    return;
  }
  // tsgolint reports from the `${`, whatever whitespace follows it, to the character after the interpolation. For
  // tsgolint the interpolation includes its parentheses.
  const gone = pinned(
    cx.report(Span.new((head.end - 2) >>> 0, (outer.end + 1) >>> 0), NO_UNNECESSARY_TEMPLATE_EXPRESSION).fixWhereSafe(
      (): boolean => !isCoercion(node, interpolation),
      (fixer: File): Pinned<Fix> => {
        let isWrapped: boolean;
        if (node.kind === NodeKind.Expr && interpolation.kind === NodeKind.Expr) {
          const template = node.value;
          const moved = interpolation.value;
          isWrapped = isWrappedByTsgolint(template, moved);
        } else if (node.kind === NodeKind.Type && interpolation.kind === NodeKind.Type) {
          const template = node.value;
          const moved = interpolation.value;
          isWrapped =
            !template.isParenthesized() &&
            (isTypeOfExpression(template) || (!moved.isParenthesized() && movedTypeNeedsParentheses(template, moved)));
        } else {
          isWrapped = false;
        }
        if (isWrapped) return fixerReplace<Node, Pinned<Buf>>(fixer, node, concat(letters("("), slice(cx.base.file, outer), letters(")")));
        return fixerReplace<Node, Bytes>(fixer, node, slice(cx.base.file, outer));
      },
    ),
  );
  gone.drop();
}

function reportInterpolations<U extends TemplateLiteralTypeOrValueRawOfQuasi & TemplateLiteralTypeOrValueSpanOfQuasi>(
  template: U,
  interpolations: Lasting<[Span, Interpolation | null][]>,
  cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>,
): void {
  const infos = pinned(new Records<InterpolationInfo>(608));
  for (let index = 0; index < interpolations.length; index++) {
    const [interpolation, kind] = interpolations[index];
    if (kind === null) continue;
    const nextRaw = templateLiteralTypeOrValueRawOfQuasi(template, index + 1);
    if (isTrailingWhitespace(kind, nextRaw, cx.base.file.language.isOxlint)) continue;
    const prevQuasi = templateLiteralTypeOrValueSpanOfQuasi(template, index);
    const nextQuasi = templateLiteralTypeOrValueSpanOfQuasi(template, index + 1);
    // tsgolint looks for comments before and after the interpolation, not inside it.
    const hasComments = cx.base.file.language.isOxlint
      ? commentsExistBetween(cx.base.file, prevQuasi, interpolation) || commentsExistBetween(cx.base.file, interpolation, nextQuasi)
      : commentsExistBetween(cx.base.file, prevQuasi, nextQuasi);
    if (hasComments) continue;
    infos.push(
      new InterpolationInfo(
        interpolation,
        kind,
        prevQuasi,
        /* prevRaw */ templateLiteralTypeOrValueRawOfQuasi(template, index),
        nextQuasi,
        nextRaw,
      ),
    );
  }
  reportInfos(infos.all(), cx);
}

function reportInfos(infos: Lasting<InterpolationInfo[]>, cx: Pinned<Cx<NoUnnecessaryTemplateExpression>>): void {
  let nextCharacterIsOpeningCurlyBrace: boolean = false;
  for (let i = infos.length - 1; i >= 0; i--) {
    const info = infos[i];
    const interpolation = info.interpolation;
    const warnLocStart = (info.prevQuasi.end - 2) >>> 0;
    const warnLocEnd = (info.nextQuasi.start + 1) >>> 0;
    const fixes = pinned(
      vecOf<Pinned<Fix>>([remove(Span.before(warnLocStart, interpolation)), remove(Span.after(interpolation, warnLocEnd))]),
    );
    // The parts of the quasis that belong to the expression.
    if (info.nextRaw.length !== 0) nextCharacterIsOpeningCurlyBrace = startsWithText(info.nextRaw, "{");
    const kind = info.kind;
    let literal: Pinned<Buf> | null;
    switch (kind.kind) {
      case InterpolationKind.Name:
        nextCharacterIsOpeningCurlyBrace = false;
        literal = null;
        break;
      case InterpolationKind.Template: {
        const { quasiCount, firstRaw, lastRaw } = kind;
        // The `$` at its end and the `{` after it would form a `${`.
        if (nextCharacterIsOpeningCurlyBrace && endsWithUnescapedDollarSign(lastRaw))
          fixes.push(new Fix(Span.empty((interpolation.end - 2) >>> 0), Buf.ofText("\\")));
        // tsgolint also looks at the head of a template with substitutions.
        if ((quasiCount === 1 || cx.base.file.language.isOxlint) && firstRaw.length !== 0) {
          nextCharacterIsOpeningCurlyBrace = startsWithText(firstRaw, "{");
        }
        fixes.push(remove(Span.new(interpolation.start, (interpolation.start + 1) >>> 0)));
        fixes.push(remove(Span.new((interpolation.end - 1) >>> 0, interpolation.end)));
        literal = null;
        break;
      }
      case InterpolationKind.String:
        // Without the quotes.
        literal = escapeTemplateSyntax(slice(cx.base.file, interpolation.shrink(1, 1)));
        break;
      case InterpolationKind.Number:
        literal = numberToString(kind.value);
        break;
      case InterpolationKind.BigInt:
        literal = Buf.of(kind.value.bytes());
        break;
      case InterpolationKind.Keyword:
        literal = Buf.ofText(kind.value);
        break;
      case InterpolationKind.Regex: {
        const regex = kind.value;
        literal = escapeTemplateSyntax(regexText(regex).bytes());
        break;
      }
    }
    if (literal !== null) {
      if (nextCharacterIsOpeningCurlyBrace && endsWithUnescapedDollarSign(literal.bytes())) literal.insert(literal.length - 1, ch("\\"));
      if (literal.length !== 0) nextCharacterIsOpeningCurlyBrace = startsWithText(literal.bytes(), "{");
      fixes.push(new Fix(interpolation, literal.moved()));
    }
    // The `$` before the `${` and the `{` that now follows it would form a `${`.
    if (nextCharacterIsOpeningCurlyBrace && endsWithUnescapedDollarSign(info.prevRaw))
      fixes.push(new Fix(Span.new((info.prevQuasi.end - 3) >>> 0, (info.prevQuasi.end - 2) >>> 0), Buf.ofText("\\$")));
    cx.report(Span.new(warnLocStart, warnLocEnd), NO_UNNECESSARY_TEMPLATE_EXPRESSION)
      .fix(given => fixes)
      .drop();
  }
}
