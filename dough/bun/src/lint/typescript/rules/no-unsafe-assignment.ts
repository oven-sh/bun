"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Key, KeyKindTag, type Member, type Param, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { endOfTokenBefore } from "../../ast/index.ts";
import { nodeSpan } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { typesCompilerOptions, typesGetNumberType, typesGetStringType } from "../../types/index.ts";
import { nameOfTy, lintTypesLocateNameOfTy } from "../../types/locate.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { CompilerOption, isIntrinsicErrorType, isStrictCompilerOptionEnabled } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isUnsafeAssignment } from "../../types/utils/is-unsafe-assignment.ts";
import { isTypeAnyArrayType, isTypeAnyType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import {
  type Target,
  type TargetElement,
  TargetKindTag,
  TargetTag,
  targetElements,
  targetKind as utilsEstreeCompatTargetKind,
  targetSpan,
} from "../../utils/estree-compat.ts";
import { isVisitedAsPattern } from "../../utils/oxlint.ts";
import { getThisExpression } from "../../utils/ts-utils/nodes.ts";
import { bStringDisplayFmt, bStringFromBuf, bStringFromString } from "../../../model/bstr/bstring.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, FLAGS_ABSTRACT, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assigning a value with type `any` to variables and properties. */
export class NoUnsafeAssignment implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-assignment", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return NO_UNSAFE_ASSIGNMENT_ON;
  }

  static assign(node: Expr, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      checkAssignmentToTarget(cx, { kind: TargetTag.Expr, value: target }, target.span(), value, node.span(), target.outerSpan(), true);
    }
  }

  static spread(node: Expr, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Spread) return;
    const argument = kind.value;
    const nodeParent = node.parent();
    if (nodeParent.kind !== NodeKind.Expr) return;
    const parent = nodeParent.value;
    if (parent.tag() !== ExprTag.Array) return;
    const isRest = cx.base.file.language.isOxlint ? isVisitedAsPattern(parent) : parent.isAssignmentTarget();
    if (isRest) return;
    const restType = argument.ty();
    if (isTypeAnyType(restType) || isTypeAnyArrayType(restType)) {
      const reportSpan = cx.base.file.language.isOxlint ? argument.outerSpan() : node.span();
      const gone = pinned(
        cx
          .report(reportSpan, UNSAFE_ARRAY_SPREAD)
          .commentsApplyAt(node)
          .data("sender", describeSender(restType, cx))
          .labelsWith(labels => {
            labels.first_2(`Spread value has type \`${formatted(f => bStringDisplayFmt(diagnosticTypeText(restType), f))}\`.`);
            labels.push(Span.new(node.span().start, (node.span().start + 3) >>> 0), "");
          }),
      );
      gone.drop();
    }
  }

  static object(node: Expr, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Object) return;
    const properties = kind.value;
    if (isVisitedAsPattern(node)) return;
    for (const property of properties.each(Prop)) {
      const kind = property.kind();
      if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) continue;
      const value = property.value();
      if (value === null) return;
      // It stops at a value that's an assignment, so the properties after it aren't checked.
      if ((kind as PropKind) === PropKind.Init && value.tag() === ExprTag.Assign) return;
      checkProperty(cx, property, value);
    }
  }

  static checkParam(node: Param, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const right = node.default();
    if (right !== null) {
      const left: Target = { kind: TargetTag.Pat, value: node.pat() };
      const leftSpan = node.bindingSpan();
      const spanWithoutModifiers = node.spanWithoutModifiers();
      const ty = node.ty();
      checkAssignmentToTarget(cx, left, leftSpan, right, spanWithoutModifiers, ty !== null ? ty.outerSpan() : node.pat().span(), true);
    }
  }

  static checkPattern(pattern: Pat, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const kind = pattern.kind();
    switch (kind.kind) {
      case PatKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(PatElem)) {
          const left = element.pat();
          const right = element.default();
          if (left !== null && right !== null) {
            checkAssignmentToTarget(cx, { kind: TargetTag.Pat, value: left }, left.span(), right, element.span(), left.span(), true);
          }
        }
        return;
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(PatProp)) {
          const right = property.default();
          if (right !== null) {
            const left = property.value();
            const node = Span.new(left.span().start, property.span().end);
            checkAssignmentToTarget(cx, { kind: TargetTag.Pat, value: left }, left.span(), right, node, left.span(), true);
          }
        }
        return;
      }
      case PatKindTag.Ident:
      case PatKindTag.Missing:
        return;
    }
  }

  static checkDeclarator(node: VarDecl, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const init = node.init();
    if (init !== null) {
      // Without an annotation the variable's type is inferred, and therefore equal.
      const compares = node.ty() !== null;
      const left: Target = { kind: TargetTag.Pat, value: node.pat() };
      const leftSpan = node.bindingSpan();
      const span = node.span();
      const ty = node.ty();
      checkAssignmentToTarget(cx, left, leftSpan, init, span, ty !== null ? ty.outerSpan() : node.pat().span(), compares);
    }
  }

  static new(given: Lasting<Json[]>): NoUnsafeAssignment {
    return new NoUnsafeAssignment();
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return NO_UNSAFE_ASSIGNMENT_ON.copy();
    return On.new()
      .getMembers()
      .withExprs([ExprTag.Assign, ExprTag.Spread])
      .params()
      .withPats([PatTag.Array, PatTag.Object])
      .varDecls()
      .props()
      .finish();
  }

  start(given: File): Pinned<Vec<[Span, Assignment]>> | null {
    "use inline";
    return new Vec<[Span, Assignment]>();
  }

  onMember(node: Member, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const value = node.init();
    if (value === null) return;
    // tsgolint checks every `PropertyDeclaration` that has an initializer.
    if (
      node.kind() !== MemberKind.Property ||
      node.isSignature() ||
      ((node.flags() & FLAGS_ABSTRACT) !== 0 && !cx.base.file.language.isOxlint)
    )
      return;
    const file = cx.base.file;
    const receiverType = (): Type => typeOfKey(file, node.key(), () => nameOfTy(node));
    const nodeTy = node.ty();
    let target: Span;
    if (nodeTy !== null) {
      target = nodeTy.outerSpan();
    } else {
      const key = node.key();
      target = key !== null ? key.span(file) : node.span();
    }
    checkAssignment(cx, receiverType, value, node.span(), target, node.ty() !== null);
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    switch (node.tag()) {
      case ExprTag.Assign:
        cx.state.push([node.span(), { kind: AssignmentKind.Expr, value: node }]);
        return;
      case ExprTag.Spread:
        NoUnsafeAssignment.spread(node, cx);
        return;
      case ExprTag.Object:
        NoUnsafeAssignment.object(node, cx);
        return;
      default:
        return;
    }
  }

  onPat(pattern: Pat, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    "use inline";
    cx.state.push([pattern.span(), { kind: AssignmentKind.Pattern, value: pattern }]);
  }

  onParam(node: Param, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    "use inline";
    cx.state.push([node.spanWithoutModifiers(), { kind: AssignmentKind.Param, value: node }]);
  }

  onVarDecl(node: VarDecl, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    cx.state.push([node.span(), { kind: AssignmentKind.Declarator, value: node }]);
  }

  finish(cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const assignments = pinned(cx.state.taken());
    sortSliceByKey(assignments.all(), (it: [Span, Assignment]): [u32, u32] => [it[0].start, it[0].end], u32AndReverseU32CmpOrd2);
    const all = assignments.all();
    for (const [, assignment] of all) {
      switch (assignment.kind) {
        case AssignmentKind.Expr: {
          const node = assignment.value;
          NoUnsafeAssignment.assign(node, cx);
          break;
        }
        case AssignmentKind.Param: {
          const node = assignment.value;
          NoUnsafeAssignment.checkParam(node, cx);
          break;
        }
        case AssignmentKind.Pattern: {
          const pattern = assignment.value;
          NoUnsafeAssignment.checkPattern(pattern, cx);
          break;
        }
        case AssignmentKind.Declarator: {
          const node = assignment.value;
          NoUnsafeAssignment.checkDeclarator(node, cx);
          break;
        }
      }
    }
  }

  onProp(node: Prop, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): void {
    const value = node.value();
    if (value === null) return;
    if (!node.isJsxAttribute()) {
      // For tsgolint the properties are checked from their object, in `object`.
      if (!cx.base.file.language.isOxlint) {
        checkProperty(cx, node, value);
        return;
      }
      return;
    }
    if (node.kind() !== PropKind.Spread && value.jsxContainerSpan() !== null && !value.isMissing()) {
      const key = node.key();
      const target = key !== null ? key.span(cx.base.file) : node.span();
      // tsgolint uses the value's contextual type, and puts its diagnostic at the `=`.
      const isOxlint = cx.base.file.language.isOxlint;
      const receiverType = (): Type => {
        const contextualType = isOxlint ? value.contextualType() : null;
        return contextualType ?? lintTypesLocateNameOfTy(node);
      };
      const whole = isOxlint ? node.span() : value.span();
      checkAssignment(cx, receiverType, value, whole, target, true);
    }
  }
}

const ANY_ASSIGNMENT: Message = Message.new("anyAssignment", "Unsafe assignment of an {{sender}} value.");

const ANY_ASSIGNMENT_THIS: Message = Message.new(
  "anyAssignmentThis",
  "Unsafe assignment of an {{sender}} value. `this` is typed as `any`.\nYou can try to fix this by turning on the `noImplicitThis` compiler option, or adding a `this` parameter to the function.",
);

const UNSAFE_ARRAY_PATTERN: Message = Message.new("unsafeArrayPattern", "Unsafe array destructuring of an {{sender}} array value.");

const UNSAFE_ARRAY_PATTERN_FROM_TUPLE: Message = Message.new(
  "unsafeArrayPatternFromTuple",
  "Unsafe array destructuring of a tuple element with an {{sender}} value.",
);

const UNSAFE_ARRAY_SPREAD: Message = Message.new("unsafeArraySpread", "Unsafe spread of an {{sender}} value in an array.");

const UNSAFE_ASSIGNMENT: Message = Message.new(
  "unsafeAssignment",
  "Unsafe assignment of type {{sender}} to a variable of type {{receiver}}.",
);

const UNSAFE_OBJECT_PATTERN: Message = Message.new(
  "unsafeObjectPattern",
  "Unsafe object destructuring of a property with an {{sender}} value.",
);

/** `createData(senderType).sender` */
function describeSender(senderType: Type, cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>): string {
  const intrinsicErrorType = isIntrinsicErrorType(senderType);
  const isOxlint = cx.base.file.language.isOxlint;
  if (intrinsicErrorType) return "error typed";
  if (!intrinsicErrorType && !isOxlint) return "`any`";
  return "any";
}

function inBackticks(ty: Type): Buf {
  "use inline";
  const buffer = pinned(ty.toText());
  return concat(letters("`"), buffer.bytes(), letters("`"));
}

/**
 * The range of an `ArrayPattern`'s element, or of the `value` of an `ObjectPattern`'s `Property`, including the
 * default value.
 */
function spanOfValue(element: Pinned<TargetElement>): Span {
  const node = element.node;
  if (node.kind === NodeKind.PatProp) {
    const it = node.value;
    return Span.new(it.value().span().start, it.span().end);
  }
  if (node.kind === NodeKind.Prop) {
    const it = node.value;
    const expr = it.value();
    return expr !== null ? expr.span() : it.span();
  }
  return nodeSpan(node);
}

/** `String(key.value)` for a bracketed key that's a literal but neither a string nor a number. */
function nameOfKeyword(key: Expr): Bytes | null {
  "use inline";
  switch (key.kind().kind) {
    case ExprKindTag.True:
      return letters("true");
    case ExprKindTag.False:
      return letters("false");
    case ExprKindTag.Null:
      return letters("null");
    default:
      return null;
  }
}

/** `services.getTypeAtLocation(node.key)`, where `name` returns the type for a key without brackets. */
function typeOfKey(file: File, key: Key | null, name: () => Type): Type {
  const keyKind = key !== null ? key.kind : null;
  if (file.language.isOxlint) return name();
  if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
    // The literal's type. All that matters is that it's a primitive.
    return keyKind.value.ty();
  }
  if (keyKind !== null && keyKind.kind === KeyKindTag.ComputedString) return typesGetStringType(file);
  if (keyKind !== null && keyKind.kind === KeyKindTag.ComputedNumber) return typesGetNumberType(file);
  // For tsgolint the type at a bracketed name is the property's type too.
  return name();
}

/** What's assigned to a part of a pattern: its type, or the property it's the value of. */
const enum SenderKind {
  Type,
  Property,
}
type Sender = { readonly kind: SenderKind.Type; readonly value: Type } | { readonly kind: SenderKind.Property; readonly value: TsSymbol };

/** An array pattern's element or the value of an object pattern's property. */
class Destructured implements Value {
  constructor(
    /** `spanOfValue` */
    readonly span: Span,
    readonly hasDefault: boolean,
    readonly target: Target,
    readonly sender: Sender,
    readonly message: Message,
  ) {}

  static new(element: Pinned<TargetElement>, target: Target, sender: Sender, message: Message): Destructured {
    const usesNameOnly = target.kind === TargetTag.Pat && target.value.file.language.isOxlint;
    // tsgolint looks at a binding element's name, whatever its default is.
    return new Destructured(
      usesNameOnly ? targetSpan(target) : spanOfValue(element),
      element.default_ !== null && !usesNameOnly,
      target,
      sender,
      message,
    );
  }
}

/** tsgolint's `assignmentRelationRange`: the `=` or `:` before the assigned value, inside `whole`. */
function relationSpan(senderNode: Expr, whole: Span): Span {
  const file = senderNode.file;
  const sender = senderNode.jsxContainerSpan() ?? senderNode.outerSpan();
  const end = endOfTokenBefore(file, sender.start);
  const at = (end - 1) >>> 0;
  if (at < file.hir.text.length && (file.hir.text[at] === ch("=") || file.hir.text[at] === ch(":")) && end > whole.start)
    return Span.new((end - 1) >>> 0, end);
  return whole;
}

/** Where a report is shown, and where disable comments apply to it. For oxlint these differ. */
class ReportSpans implements Value {
  constructor(
    readonly primary: Span,
    readonly forComments: Span,
  ) {}
}

function checkDestructure(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverNode: Target,
  receiverSpan: Span,
  senderType: Type,
  senderNode: Expr,
): void {
  // oxlint points at the assigned value.
  // Iterative, because a pattern can be nested as deeply as the parser allows. The next part to process is at the
  // end.
  const parts = pinned(new Vec<Destructured>());
  checkPattern(
    cx,
    receiverNode,
    new ReportSpans(cx.base.file.language.isOxlint ? senderNode.outerSpan() : receiverSpan, receiverSpan),
    senderType,
    parts,
  );
  while (parts.length > 0) {
    const part = parts.pop();
    const sender = part.sender;
    const senderType = sender.kind === SenderKind.Type ? sender.value : sender.value.getTypeAtLocation(senderNode);
    // The any type comes first, to handle `[[[x]]] = [any]` and `{ x: { y: z } } = { x: any }`.
    if (isTypeAnyType(senderType)) {
      const span = part.span;
      const gone = pinned(
        cx
          .report(new ReportSpans(cx.base.file.language.isOxlint ? senderNode.outerSpan() : span, span).primary, part.message)
          .commentsApplyAt(part.span)
          .data("sender", describeSender(senderType, cx))
          .labelsWith(labels => {
            const ty = pinned(diagnosticTypeText(senderType));
            labels.first_2(`Destructured source provides type \`${formatted(f => bStringDisplayFmt(ty, f))}\`.`);
            labels.push_2(part.span, `This binding receives type \`${formatted(f => bStringDisplayFmt(ty, f))}\`.`);
            labels.push(part.span, "");
          }),
      );
      gone.drop();
    } else if (!part.hasDefault) {
      const receiverNode = part.target;
      const span = targetSpan(part.target);
      checkPattern(
        cx,
        receiverNode,
        new ReportSpans(cx.base.file.language.isOxlint ? senderNode.outerSpan() : span, span),
        senderType,
        parts,
      );
    }
  }
}

/** Adds the parts of `receiverNode` to `parts`, in reverse order. */
function checkPattern(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverNode: Target,
  receiverSpan: ReportSpans,
  senderType: Type,
  parts: Pinned<Vec<Destructured>>,
): void {
  const others = parts.length;
  switch (utilsEstreeCompatTargetKind(receiverNode).kind) {
    case TargetKindTag.Array:
      checkArrayDestructure(cx, receiverNode, receiverSpan, senderType, parts);
      break;
    case TargetKindTag.Object:
      checkObjectDestructure(cx, receiverNode, senderType, parts);
      break;
    case TargetKindTag.Ident:
    case TargetKindTag.Other:
      break;
  }
  if (others <= parts.length) {
    const added = subarray(parts.room, others, parts.length);
    reversePart(added, 0, added.length);
  }
}

function checkArrayDestructure(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverNode: Target,
  receiverSpan: ReportSpans,
  senderType: Type,
  parts: Pinned<Vec<Destructured>>,
): void {
  // `const [x] = [] as any[];`
  if (isTypeAnyArrayType(senderType)) {
    const gone = pinned(
      cx
        .report(receiverSpan.primary, UNSAFE_ARRAY_PATTERN)
        .commentsApplyAt(receiverSpan.forComments)
        .data("sender", describeSender(senderType, cx))
        .labelsWith(labels => {
          const ty = pinned(diagnosticTypeText(senderType));
          labels.first_2(`Destructured source provides type \`${formatted(f => bStringDisplayFmt(ty, f))}\`.`);
          labels.push(receiverSpan.forComments, "This binding receives type `any`.");
          labels.push(receiverSpan.forComments, "");
        }),
    );
    gone.drop();
    return;
  }
  if (!senderType.isTupleType()) return;
  // `const [x] = [1 as any];`
  const tupleElements = senderType.getTypeArguments();
  const all = targetElements(receiverNode).all();
  for (let receiverIndex = 0; receiverIndex < all.length; receiverIndex++) {
    const receiverElement = all[receiverIndex];
    // A rest element isn't a 1:1 assignment.
    if (!receiverElement.isRest) {
      const senderType = tupleElements.get(receiverIndex);
      if (senderType !== null) {
        const sender: Sender = { kind: SenderKind.Type, value: senderType };
        const message = UNSAFE_ARRAY_PATTERN_FROM_TUPLE;
        const { target, node: x } = receiverElement;
        if (target !== null) {
          parts.push(Destructured.new(receiverElement, target, sender, message));
        } else if (target === null && x.kind === NodeKind.Expr) {
          const hole = x.value;
          if (cx.base.file.language.isOxlint) {
            // tsgolint checks the `OmittedExpression` that represents a hole in an array literal.
            // tsgolint's range for it starts at the `,` after it and ends before the whitespace in front of
            // that `,`.
            parts.push(
              new Destructured(
                Span.empty(hole.span().start),
                /* hasDefault */ false,
                { kind: TargetTag.Expr, value: hole },
                sender,
                message,
              ),
            );
          }
        }
      }
    }
  }
}

function checkObjectDestructure(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverNode: Target,
  senderType: Type,
  parts: Pinned<Vec<Destructured>>,
): void {
  // The first property with each name.
  const properties = pinned(HashMap.default2<Bytes, TsSymbol, typeof OfBytes4>(OfBytes4));
  const iterator = pinned(senderType.getProperties().intoIter());
  for (let property = iterator.next(); property !== null; property = iterator.next()) {
    properties.findOrInsert(property.getName(), property);
  }
  for (const receiverProperty of targetElements(receiverNode).all()) {
    const { key, target } = receiverProperty;
    if (!(key !== null && target !== null && !receiverProperty.isRest)) continue;
    const kind = key.kind;
    let key2: Bytes | null;
    if (kind.kind === KeyKindTag.Computed && cx.base.file.language.isOxlint) {
      const expression = kind.value;
      // For tsgolint a bracketed key has a name if it's a literal. A regular expression is one, a keyword isn't.
      key2 = expression.tag() === ExprTag.Regex && !expression.isParenthesized() ? expression.text() : null;
    } else if (kind.kind === KeyKindTag.Computed) {
      const expression = kind.value;
      key2 = nameOfKeyword(expression);
    } else {
      const name = key.getName();
      key2 = name !== null ? name.bytes() : null;
    }
    if (key2 === null) continue;
    const key3 = key2;
    const property = properties.lookUp(key3);
    if (property === undefined) continue;
    const sender: Sender = { kind: SenderKind.Property, value: property };
    parts.push(Destructured.new(receiverProperty, target, sender, UNSAFE_OBJECT_PATTERN));
  }
}

/** tsgolint's span for the assigned value: including its parentheses, except for a property's value. */
function senderSpan(senderNode: Expr): Span {
  const parent = senderNode.parent();
  if (parent.kind === NodeKind.Prop) {
    const property = parent.value;
    if (!property.isJsxAttribute()) return senderNode.span();
  }
  return senderNode.outerSpan();
}

/** tsgolint's `diagnosticTypeText` */
function diagnosticTypeText(ty: Type): Buf {
  if (isIntrinsicErrorType(ty)) return bStringFromString("error");
  return bStringFromBuf(ty.toText());
}

/** `target` is tsgolint's `localTargetRange`: the assignment target's type annotation, or the target itself. */
function reportAnyAssignment(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  senderNode: Expr,
  senderType: Type,
  reportingNode: Span,
  receiverType: Type,
  target: Span,
  compares: boolean,
): void {
  const options = typesCompilerOptions(cx.base.file);
  // `var foo = this`
  const node = getThisExpression(senderNode);
  const anyThis =
    node !== null &&
    !isStrictCompilerOptionEnabled(options, CompilerOption.NoImplicitThis) &&
    isTypeAnyType(getConstrainedTypeAtLocation(node))
      ? node
      : null;
  const message = anyThis !== null ? ANY_ASSIGNMENT_THIS : ANY_ASSIGNMENT;
  // oxlint points at the assigned value, or at the `this`.
  const reportSpan = cx.base.file.language.isOxlint ? (anyThis !== null ? anyThis.span() : senderSpan(senderNode)) : reportingNode;
  const gone = pinned(
    cx
      .report(reportSpan, message)
      .commentsApplyAt(relationSpan(senderNode, reportingNode))
      .data("sender", describeSender(senderType, cx))
      .labelsWith(labels => {
        const x =
          anyThis !== null
            ? `\`this\` has type \`${formatted(f => bStringDisplayFmt(diagnosticTypeText(getConstrainedTypeAtLocation(anyThis)), f))}\`.`
            : `Assigned value has type \`${formatted(f => bStringDisplayFmt(diagnosticTypeText(senderType), f))}\`.`;
        labels.first_2(x);
        const how = compares ? "Target expects type" : "Target is inferred as";
        labels.push_2(target, `${how} \`${formatted(f => bStringDisplayFmt(diagnosticTypeText(receiverType), f))}\`.`);
        labels.push(relationSpan(senderNode, reportingNode), "");
      }),
  );
  gone.drop();
}

/** Returns true if it reported. `compares` is upstream's `comparisonType !== ComparisonType.None`. */
function checkAssignmentOfType(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverType: () => Type,
  senderNode: Expr,
  senderType: Type,
  reportingNode: Span,
  target: Span,
  compares: boolean,
): boolean {
  if (isTypeAnyType(senderType)) {
    // any ==> unknown
    const receiverType2 = receiverType();
    if (isTypeUnknownType(receiverType2)) return false;
    reportAnyAssignment(cx, senderNode, senderType, reportingNode, receiverType2, target, compares);
    return true;
  }
  return compares && reportUnsafeAssignment(cx, receiverType(), senderNode, senderType, reportingNode, target);
}

/** Returns true if it reported. */
function reportUnsafeAssignment(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverType: Type,
  senderNode: Expr,
  senderType: Type,
  reportingNode: Span,
  target: Span,
): boolean {
  const result = isUnsafeAssignment(senderType, receiverType, senderNode);
  if (result === null) return false;
  const reportSpan = cx.base.file.language.isOxlint ? senderSpan(senderNode) : reportingNode;
  const gone = pinned(
    cx
      .report(reportSpan, UNSAFE_ASSIGNMENT)
      .commentsApplyAt(relationSpan(senderNode, reportingNode))
      .data<Pinned<Buf>>("receiver", inBackticks(result.receiver))
      .data<Pinned<Buf>>("sender", inBackticks(result.sender))
      .labelsWith(labels => {
        labels.first_2(`Assigned value has type \`${formatted(f => bStringDisplayFmt(diagnosticTypeText(result.sender), f))}\`.`);
        labels.push_2(target, `Target expects type \`${formatted(f => bStringDisplayFmt(diagnosticTypeText(result.receiver), f))}\`.`);
        labels.push(relationSpan(senderNode, reportingNode), "");
      }),
  );
  gone.drop();
  return true;
}

function checkAssignment(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  receiverType: () => Type,
  senderNode: Expr,
  reportingNode: Span,
  target: Span,
  compares: boolean,
): boolean {
  // These are neither `any` nor a type with type arguments.
  let hasJsdocCast = !senderNode.hasJsdocCast();
  if (hasJsdocCast) {
    switch (senderNode.tag()) {
      case ExprTag.Number:
      case ExprTag.String:
      case ExprTag.BigInt:
      case ExprTag.True:
      case ExprTag.False:
      case ExprTag.Null:
        hasJsdocCast = true;
        break;
      default:
        hasJsdocCast = false;
    }
  }
  if (hasJsdocCast) return false;
  return checkAssignmentOfType(cx, receiverType, senderNode, senderNode.ty(), reportingNode, target, compares);
}

/**
 * Handles an `AssignmentExpression`, an `AssignmentPattern` and a `VariableDeclarator`. `leftSpan` is the range of
 * `left` including its type annotation.
 */
function checkAssignmentToTarget(
  cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>,
  left: Target,
  leftSpan: Span,
  right: Expr,
  node: Span,
  target: Span,
  compares: boolean,
): void {
  const receiverType = (): Type => {
    if (left.kind === TargetTag.Pat) return left.value.ty();
    return left.value.ty();
  };
  if (!checkAssignment(cx, receiverType, right, node, target, compares)) {
    const targetKind = utilsEstreeCompatTargetKind(left);
    if (targetKind.kind === TargetKindTag.Array || targetKind.kind === TargetKindTag.Object) {
      checkDestructure(cx, left, leftSpan, right.ty(), right);
    }
  }
}

function checkProperty(cx: Pinned<Cx<NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>>, node: Prop, value: Expr): void {
  // An object pattern's properties are checked via assignments.
  if (node.isImportAttribute()) return;
  const parent = node.parent();
  if (parent.kind === NodeKind.Expr && !cx.base.file.language.isOxlint && parent.value.isAssignmentTarget()) return;
  const file = cx.base.file;
  const key = node.key();
  const typeOfName = (): Type => typeOfKey(file, key, () => lintTypesLocateNameOfTy(node));
  const kind = node.kind();
  {
    switch (kind) {
      case PropKind.Spread:
        // `{ a = 1 }` is an `AssignmentPattern`.
        return;
      case PropKind.Shorthand:
        if (value.tag() === ExprTag.Assign) return;
        break;
      case PropKind.Init:
        break;
      default:
        if (file.language.isOxlint) return;
        if (node.func()?.hasBody() === true) {
          // TypeScript's node for the function is the method or the accessor.
          checkAssignmentOfType(
            cx,
            typeOfName,
            value,
            node.typeAtLocation(),
            node.span(),
            key !== null ? key.span(file) : node.span(),
            true,
          );
          return;
        }
        return;
    }
    // `getContextualType(checker, key)` is the property's contextual type if the key is an identifier, and
    // nothing otherwise.
    const receiverType = (): Type => {
      // tsgolint first tries the same on the value, which also works for a bare name: `{ [a]: b }`, but not
      // `{ [a]: b() }` or `{ [a]: (b) }`.
      const isBareName = value.tag() === ExprTag.Ident && !value.isParenthesized();
      const keyKind = key !== null ? key.kind : null;
      const contextualType =
        keyKind !== null && keyKind.kind === KeyKindTag.Ident
          ? value.contextualType()
          : file.language.isOxlint && isBareName
            ? value.contextualType()
            : null;
      return contextualType ?? typeOfName();
    };
    const target = key !== null ? key.span(file) : node.span();
    checkAssignment(cx, receiverType, value, node.span(), target, true);
    // tsgolint only listens for a `PropertyAssignment` and a `ShorthandPropertyAssignment`.
    return;
  }
}

/** A node with a target and a value. */
export const enum AssignmentKind {
  Expr,
  Param,
  Pattern,
  Declarator,
}
export type Assignment =
  | { readonly kind: AssignmentKind.Expr; readonly value: Expr }
  | { readonly kind: AssignmentKind.Param; readonly value: Param }
  | { readonly kind: AssignmentKind.Pattern; readonly value: Pat }
  | { readonly kind: AssignmentKind.Declarator; readonly value: VarDecl };

const NO_UNSAFE_ASSIGNMENT_ON: Pinned<On> = On.new()
  .getMembers()
  .withExprs([ExprTag.Assign, ExprTag.Spread, ExprTag.Object])
  .params()
  .withPats([PatTag.Array, PatTag.Object])
  .varDecls()
  .props()
  .finish();
