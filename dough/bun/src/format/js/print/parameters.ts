"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Line, group, hardLineBreak, inGroup, indent, softBlockIndent, softLineBreak, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesSpan,
  funcAsAstNodes,
  memberAsAstNodes,
  paramAsAstNodes,
  patAsAstNodes,
  propAsAstNodes,
} from "../ast-nodes.ts";
import { Marker } from "../attach/index.ts";
import { type FormatSeparatedElement, FormatSeparatedIter, FormatSeparatedOptions } from "../builders.ts";
import { FormatTypeAnnotation, formatNode } from "../format.ts";
import { danglingCommentsWithMarker } from "./class.ts";
import { FormatDecorators } from "./decorators.ts";
import { isComponent, isShorthandFunctionType, writeParameterStart, writeShorthandParameter } from "./flow.ts";
import {
  DanglingIndentMode,
  type FormatDanglingComments,
  FormatDanglingCommentsKind,
  asLeadingComments,
  asTrailingComments,
  formatTrailingCommentsFmt,
  trailingComments,
} from "../trivia.ts";
import { isAngularTestWrapper, isTestCallExpressionInFlavor } from "../utils/call-expression.ts";
import { FormatNodeWithoutTrailingComments, FormatNodeWithoutTrailingComments2 } from "../utils/index.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import {
  FormatTrailingCommas,
  TrailingSeparator,
  arrowParenthesesIsAsNeeded,
  flavorIsOxfmt,
  formatTrailingCommasTrailingSeparator,
} from "../../options.ts";
import { type Func, Modifier, Param, Prop, TypeParam } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter } from "../../../lint/ast/index.ts";
import { type Pat, PatKindTag } from "../../../lint/ast/pat.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import type { Span } from "../../../lint/span.ts";
import {
  ExprTag,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  type Flags,
} from "../../../sema/hir.ts";

/** A function's `( .. )`, including the `this` parameter. */
export class FormatFormalParameters implements Value {
  constructor(readonly value: Func) {}

  span(): Span {
    return astNodesSpan({ kind: AstNodesKind.FormalParameters, value: this.value });
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    writeFormalParameters(this.value, f);
  }
}

function hasModifier(param: Param): boolean {
  return param.modifiers().some(Modifier, modifier => modifier.decorator() === null);
}

/** Prettier's `printFunctionParameters`. */
function writeFormalParameters(func: Func, f: Pinned<IrFormatterFormatter>): void {
  // Comments attached to the parentheses. oxfmt prints `class A { b ⏎// comment⏎ () {} }` as `b () {}⏎// comment`,
  // and `b /* prettier-ignore */ ( c ) {}` as `b/* prettier-ignore */ ( c ) {}`. Prettier only has such comments in
  // Flow: `declare function a /* comment */ (): void`
  if (!f.isQuiet()) {
    const node: AstNodes = { kind: AstNodesKind.FormalParameters, value: func };
    const owned = f.comments().ofNode(node);
    if (owned.isIgnored) {
      write(f, asLeadingComments(owned.leading), new FormatSuppressedNode(astNodesSpan(node)));
      return;
    }
    if (!owned.leading.isEmpty()) {
      write(f, space(), asTrailingComments(owned.leading));
    }
  }
  if (func.params().isEmpty(Param) && func.thisParam() === null) {
    write(f, "(");
    writeDanglingCommentsInParentheses(func, f);
    write(f, ")");
    return;
  }
  if (f.file().isFlow && isShorthandFunctionType(func)) {
    writeShorthandParameter(func, f);
    return;
  }
  const parenthesesNotNeeded = func.isArrow() && canAvoidParentheses(func, f);
  let found: boolean = false;
  for (const param of func.params().each(Param)) {
    const iterator = param.modifiers().iter();
    let expr: Expr | null = null;
    for (const modifier of param.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      expr = decorator;
      break;
    }
    if (expr !== null) {
      found = true;
      break;
    }
  }
  const canHug = shouldHugFunctionParameters(func, parenthesesNotNeeded, f) && !found;
  // A test's callback. Not the callbacks of `inject`, `async`, `fakeAsync` and `waitForAsync`, whose parameters
  // can break.
  let holds = canHug;
  if (!holds) {
    const owner = func.owner();
    done2: {
      if (owner.kind === NodeKind.Expr) {
        const function_ = owner.value;
        const parent = function_.parent();
        if (
          parent.kind === NodeKind.Expr &&
          parent.value.tag() === ExprTag.Call &&
          isTestCallExpressionInFlavor(parent.value, f) &&
          !isAngularTestWrapper(parent.value)
        ) {
          holds = true;
          break done2;
        }
      }
      holds = false;
    }
  }
  const layout = holds ? ParameterLayout.Hug : ParameterLayout.Default;
  if (!parenthesesNotNeeded) write(f, "(");
  if ((layout as ParameterLayout) === ParameterLayout.Hug) ParameterList.withLayout(func, layout).fmt(f);
  else softBlockIndent(ParameterList.withLayout(func, layout)).fmt(f);
  if (!parenthesesNotNeeded) write(f, ")");
}

/**
 * The node whose parameters Prettier prints for `func`. It owns the comments in empty parentheses. Babel has no
 * `FunctionExpression` in a method, so there it's the method.
 */
function functionNode(func: Func, f: Pinned<IrFormatterFormatter>): AstNodes {
  const node = funcAsAstNodes(func);
  if (node.kind !== AstNodesKind.Function || !f.context.hasBabelTree) return node;
  const owner = func.owner();
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    return memberAsAstNodes(member);
  }
  if (owner.kind === NodeKind.Expr) {
    const function_ = owner.value;
    const parent = function_.parent();
    if (parent.kind === NodeKind.Prop) {
      const property = parent.value;
      if (property.func()?.eq(func) === true) return propAsAstNodes(property);
    }
    return node;
  }
  return node;
}

/** `function f(/* comment * /) {}`: Prettier's `printDanglingCommentsInList`. */
function writeDanglingCommentsInParentheses(func: Func, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) return;
  const node = functionNode(func, f);
  const allDanglingComments = f.comments().ofNode(node).dangling;
  if (allDanglingComments.isEmpty()) return;
  // `() /* comment */ => a`: Prettier means to skip the comment before the `=>`, but misspells `comment.marker`, so
  // it prints the line breaks even with no comment between them. The empty text keeps the printer from merging the
  // two line breaks.
  const comments = danglingCommentsWithMarker(node, Marker.None, f);
  const formatComments: FormatDanglingComments = {
    isFormatDanglingComments: true,
    kind: FormatDanglingCommentsKind.Comments,
    comments,
    indent: DanglingIndentMode.None,
  };
  indent<[Line, string | null, FormatDanglingComments]>([softLineBreak(), comments.isEmpty() ? "" : null, formatComments]).fmt(f);
  const iterator = pinned(allDanglingComments.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isLine()) {
      found = true;
      break;
    }
  }
  if (found) {
    hardLineBreak().fmt(f);
    return;
  }
  softLineBreak().fmt(f);
}

/**
 * Prettier's `hasComment(parameter)`. In ESTree a parameter without a default value is the same node as its pattern.
 *
 * The parameter's pattern and type also call this while they're printed, so `Formatter.isQuiet` can't be used as a
 * shortcut here.
 */
function parameterHasComment(param: Param, f: Pinned<IrFormatterFormatter>): boolean {
  const comments = f.comments();
  return (
    (comments.isOwner({ kind: NodeKind.Param, value: param }) && comments.hasComments(paramAsAstNodes(param))) ||
    (comments.isOwner({ kind: NodeKind.Pat, value: param.pat() }) &&
      param.default() === null &&
      !hugsPatternWithComments(f) &&
      comments.hasComments(patAsAstNodes(param.pat())))
  );
}

/**
 * ```js
 * function a(          function a({
 *   {                    // comment
 *     // comment       }) {}
 *   },
 * ) {}
 * ```
 *
 * Prettier is on the left, oxfmt on the right.
 */
function hugsPatternWithComments(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * oxfmt prints `function a({ b } // comment⏎ = {}) {}` as `function a({⏎  b,⏎} = {}) {} // comment`, Prettier as
 * `function a({ b } = {}) {} // comment`.
 */
function commentAfterPatternBreaksIt(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** A parameter's modifiers, in print order. */
const MODIFIERS: Lasting<[Flags, string][]> = [
  [FLAGS_PUBLIC, "public"],
  [FLAGS_PROTECTED, "protected"],
  [FLAGS_PRIVATE, "private"],
  [FLAGS_STATIC, "static"],
  [FLAGS_OVERRIDE, "override"],
  [FLAGS_READONLY, "readonly"],
];

/** `private a?: T = 1`, `...a: T`, `this: T` */
export function writeFormalParameter(param: Param, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow && writeParameterStart(param, f)) return;
  if (paramAsAstNodes(param).kind === AstNodesKind.TSThisParameter) {
    const ty = param.ty();
    write(f, "this", ty !== null ? new FormatTypeAnnotation(ty) : null);
    return;
  }
  const iterator = param.modifiers().iter();
  let found: Expr | null = null;
  for (const modifier of param.modifiers().each(Modifier)) {
    const decorator = modifier.decorator();
    if (decorator === null) continue;
    found = decorator;
    break;
  }
  const hasDecorators = found !== null;
  if (param.isRest()) {
    const content = (f2: Pinned<IrFormatterFormatter>): void => {
      const pat = param.pat();
      const ty = param.ty();
      write(f2, "...", pat, ty !== null ? new FormatTypeAnnotation(ty) : null);
    };
    if (hasDecorators) {
      inGroup(f, () => {
        write(f, FormatDecorators.fromParam(param));
        content(f);
      });
      return;
    }
    content(f);
    return;
  }
  const pattern = param.pat();
  const ty = param.ty();
  const typeAnnotation = ty !== null ? new FormatTypeAnnotation(ty) : null;
  const isGroup = pattern.kind().kind !== PatKindTag.Ident || everyParameterIsAGroup(f);
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    const modifiers = param.modifiers();
    const keywords: Lasting<[Flags, string][]> = modifiers.isEmpty(Modifier) ? [] : MODIFIERS;
    for (const [flag, keyword] of keywords) if (modifiers.some(Modifier, modifier => modifier.flag() === flag)) write(f2, keyword, space());
    const left = (f3: Pinned<IrFormatterFormatter>): void => {
      const optional = param.isOptional() ? "?" : null;
      if (param.default() !== null && !commentAfterPatternBreaksIt(f3)) {
        write(
          f3,
          new FormatNodeWithoutTrailingComments2<Pat>(pattern),
          optional,
          typeAnnotation !== null ? new FormatNodeWithoutTrailingComments<FormatTypeAnnotation>(typeAnnotation) : null,
        );
        return;
      }
      write(f3, pattern, optional, typeAnnotation);
    };
    const initializer = param.default();
    if (initializer === null) {
      left(f2);
      return;
    }
    const writeAssignmentPattern = (f3: Pinned<IrFormatterFormatter>): void => {
      // `({ a } // comment⏎ = {}) => {}`: the comment doesn't break the pattern.
      if (isGroup) {
        inGroup(f3, left);
      } else left(f3);
      formatTrailingCommentsFmt(trailingComments(patAsAstNodes(pattern)), f3);
      const ty = param.ty();
      if (ty !== null) formatTrailingCommentsFmt(trailingComments({ kind: AstNodesKind.TSTypeAnnotation, value: ty }), f3);
      write(f3, space(), "=", space(), initializer);
    };
    // `private a = 1`: the `AssignmentPattern` in a `TSParameterProperty` is its own node, except in oxfmt.
    if (param.isParameterProperty() && !flavorIsOxfmt(f2.options().flavor)) {
      formatNode({ kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.Param, value: param } }, f2, writeAssignmentPattern);
      return;
    }
    writeAssignmentPattern(f2);
  };
  // A group makes no difference if nothing inside can break.
  if (!hasDecorators && (!isGroup || cannotBreak(param, f))) {
    content(f);
    return;
  }
  const func = param.func();
  if (func !== null) {
    const parenthesesNotNeeded = func.isArrow() && canAvoidParentheses(func, f);
    if (shouldHugFunctionParameters(func, parenthesesNotNeeded, f) && !hasDecorators) {
      content(f);
      return;
    }
  }
  if (!hasDecorators) {
    inGroup(f, content);
    return;
  }
  if (parameterDecoratorsGetTheirOwnGroup(f)) {
    write(f, group(FormatDecorators.fromParam(param)));
    inGroup(f, content);
    return;
  }
  inGroup(f, () => {
    write(f, FormatDecorators.fromParam(param));
    inGroup(f, content);
  });
}

/**
 * ```ts
 * @A({ b: true })          @A({ b: true }) c:
 * c: D | undefined,          | D
 *                            | undefined,
 * ```
 *
 * Prettier is on the left: if it doesn't fit, the line after the decorators breaks first. oxfmt is on the right.
 */
function parameterDecoratorsGetTheirOwnGroup(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * ```ts
 * constructor(               constructor(
 *   private a: /* comment * /   private a: /* comment * / B,
 *   B,                         c,
 *   c,                       ) {}
 * ) {}
 * ```
 *
 * Prettier is on the left, for `a: /* comment * /⏎B`: only a pattern is a group, so the line break after the comment
 * breaks with the parameters. oxfmt is on the right.
 */
function everyParameterIsAGroup(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** True if `param` is a plain name and its type is a keyword or a name. */
function cannotBreak(param: Param, f: Pinned<IrFormatterFormatter>): boolean {
  if (!(f.isQuiet() && param.default() === null && param.pat().kind().kind === PatKindTag.Ident)) return false;
  const ty = param.ty();
  if (ty !== null) {
    const kind = ty.kind();
    return kind.kind === TypeKindTag.Keyword ? true : kind.kind === TypeKindTag.Ref ? kind.args.isEmpty(TypeNode) : false;
  }
  return true;
}

class ParameterList implements Value {
  constructor(
    readonly func: Func,
    readonly layout: ParameterLayout,
  ) {}

  static withLayout(func: Func, layout: ParameterLayout): ParameterList {
    return new ParameterList(func, layout);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const thisParam = this.func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = this.func.params().intoIter();
    if (this.layout === ParameterLayout.Default) {
      // Nothing can follow a rest parameter, not even a comma.
      const params = this.func.params().last(Param);
      const trailingSeparator =
        params !== null && params.isRest()
          ? TrailingSeparator.Disallowed
          : formatTrailingCommasTrailingSeparator(FormatTrailingCommas.Arguments, f.options());
      const joiner = this.func.params().some(Param, param => hasModifier(param))
        ? pinned(f.joinNodesWithHardline())
        : pinned(f.joinNodesWithSoftLine());
      const vec = pinned(new Vec<Param>());
      vec.add(all);
      for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
      const entries = pinned(
        new FormatSeparatedIter<Lasting<Param[]>, Param>(
          /* next */ null,
          /* inner */ vec.all(),
          /* separator */ ",",
          FormatSeparatedOptions.default(),
        ).withTrailingSeparator(trailingSeparator),
      );
      for (let content = entries.iteratorNext(); content !== null; content = entries.iteratorNext()) joiner.entry(content.span(), content);
      return;
    }
    const room = pinned(f.joinWith(space()));
    const vec = pinned(new Vec<Param>());
    vec.add(all);
    for (let next = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
    const entries = pinned(
      new FormatSeparatedIter<Lasting<Param[]>, Param>(
        /* next */ null,
        /* inner */ vec.all(),
        /* separator */ ",",
        FormatSeparatedOptions.default(),
      ).withTrailingSeparator(TrailingSeparator.Omit),
    );
    for (let entry: FormatSeparatedElement<Param> | null = entries.iteratorNext(); entry !== null; entry = entries.iteratorNext()) {
      room.entry(entry);
    }
  }
}

const enum ParameterLayout {
  /**
   * The only parameter is printed right after the `(`, even if it breaks:
   *
   * ```javascript
   * function test({
   *   a,
   *   b
   * }) {}
   * ```
   */
  Hug,
  /** All on one line if they fit, otherwise each on its own line. */
  Default,
}

/** `a => a`: true if the options ask for it and the parameters allow it. Prettier's `shouldPrintParamsWithoutParens`. */
export function canAvoidParentheses(arrow: Func, f: Pinned<IrFormatterFormatter>): boolean {
  const holds =
    arrowParenthesesIsAsNeeded(f.options().arrowParentheses) &&
    arrow.params().getLen(Param) === 1 &&
    arrow.thisParam() === null &&
    arrow.typeParams().isEmpty(TypeParam) &&
    arrow.returnType() === null &&
    isSomeAnd(
      arrow.params().first(Param),
      param =>
        !param.isRest() &&
        param.ty() === null &&
        !param.isOptional() &&
        param.default() === null &&
        param.pat().kind().kind === PatKindTag.Ident &&
        !parameterHasComment(param, f),
    );
  return holds && f.comments().ofNode(funcAsAstNodes(arrow)).dangling.isEmpty();
}

/** Prettier's `shouldHugTheOnlyFunctionParameter`. */
export function shouldHugFunctionParameters(func: Func, parenthesesNotNeeded: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  const list = func.params();
  if (list.getLen(Param) > 1 || list.last(Param)?.isRest() === true) return false;
  const thisParam = func.thisParam();
  if (thisParam !== null) {
    let isEmpty = list.isEmpty(Param);
    if (isEmpty) {
      const ty = thisParam.ty();
      if (ty !== null) {
        const kind = ty.kind();
        isEmpty = kind.kind === TypeKindTag.Object || kind.kind === TypeKindTag.Mapped;
      } else {
        isEmpty = false;
      }
    }
    return isEmpty && !parameterHasComment(thisParam, f);
  }
  const onlyParameter = list.first(Param);
  if (onlyParameter === null) return false;
  const kind = onlyParameter.pat().kind();
  let isHuggable: boolean;
  if (kind.kind === PatKindTag.Array || kind.kind === PatKindTag.Object) {
    const expr = onlyParameter.default();
    isHuggable = expr === null || isHuggableExpression(expr);
  } else {
    isHuggable = onlyParameter.default() === null;
    if (isHuggable) {
      isHuggable = parenthesesNotNeeded;
      if (!isHuggable) {
        const ty = onlyParameter.ty();
        if (ty !== null) {
          const kind = ty.kind();
          isHuggable = kind.kind === TypeKindTag.Object || kind.kind === TypeKindTag.Mapped;
        } else {
          isHuggable = false;
        }
      }
    }
  }
  return isHuggable && !hasModifier(onlyParameter) && !(f.file().isFlow && isComponent(func, f)) && !parameterHasComment(onlyParameter, f);
}

/** True if all parameters are plain names without default values. A rest parameter doesn't qualify. */
export function hasOnlySimpleParameters(func: Func, allowTypeAnnotations: boolean): boolean {
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  let found: boolean = true;
  outer: {
    for (const item of all) {
      if (!(
        !item.isRest() &&
        item.pat().kind().kind === PatKindTag.Ident &&
        item.default() === null &&
        (allowTypeAnnotations || item.ty() === null)
      )) {
        found = false;
        break outer;
      }
    }
    for (let parameter: Param | null = iterator.next(Param); parameter !== null; parameter = iterator.next(Param)) {
      if (!(
        !parameter.isRest() &&
        parameter.pat().kind().kind === PatKindTag.Ident &&
        parameter.default() === null &&
        (allowTypeAnnotations || parameter.ty() === null)
      )) {
        found = false;
        break outer;
      }
    }
  }
  return found;
}

/** `{}`, `[]` or a name. */
function isHuggableExpression(e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Object:
      return kind.value.isEmpty(Prop);
    case ExprKindTag.Array:
      return kind.value.isEmpty(Expr);
    case ExprKindTag.Ident:
      return true;
    default:
      return false;
  }
}
