"use on demand";
"use among threads";
import { isAsciiAlphanumeric } from "../../../../rust/bytes.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import {
  type BlockIndent,
  type IfGroupBreaks,
  type Space,
  blockIndent,
  captureVariant,
  formatWith,
  group,
  ifGroupBreaks,
  inBlockIndent,
  inGroup,
  inSoftBlockIndent,
  softBlockIndent,
  sourceText,
  space,
  writeBestFitting,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, memoized, write as formatterWrite } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  exprAsAstNodes,
  exprAsChainElement,
  exprAstParent,
  propAsAstNodes,
} from "../ast-nodes.ts";
import { exprAlternate, exprExpression, exprTypeAnnotation } from "../fields.ts";
import { FormatExpr, exprFmt, formatName, formatNode } from "../format.ts";
import { leftEdgeEnd } from "../parentheses/expression.ts";
import { isArgumentOfAngularPipe } from "./binary-like-expression.ts";
import { formatGroupedParametersWithReturnTypeForMethod } from "./class.ts";
import { FormatFunctionBody } from "./function.ts";
import { writeJsxAttribute } from "./jsx/index.ts";
import { ObjectLikeKind, objectLikeFmt } from "./object-like.ts";
import { ObjectPatternLikeKind, objectPatternLikeFmt } from "./object-pattern-like.ts";
import { hasArgumentLeadingComments, hasCommentRightAfterKeyword } from "./return-or-throw-statement.ts";
import { danglingComments, formatDanglingCommentsFmt, formatDanglingCommentsWithSoftBlockIndent } from "../trivia.ts";
import { writeArrayNode } from "../utils/array.ts";
import { AssignmentLikeKind, assignmentLikeFmt } from "../utils/assignment-like.ts";
import { ConditionalLikeKind, conditionalLikeFmt } from "../utils/conditional.ts";
import { formatComputedOrPropertyKey, shouldPreserveQuote } from "../utils/object.ts";
import { unOpAsStr, unOpIsKeyword, unOpIsPrefix } from "../utils/operators.ts";
import { hasCommentsThatCount } from "../utils/typecast.ts";
import { flavorIsOxfmt, htmlRootIsAngular, quotePropertiesIsConsistent } from "../../options.ts";
import { Prop } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { BinOp, PropKind, type UnOp } from "../../../sema/hir.ts";

/** All of `a?.b.c`. */
export function writeChainExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  FormatExpr.inChainExpression(e).fmt(f);
}

/**
 * Prettier's `isFollowedByRightBracket`, for an object between `{{` and `}}` in HTML that's printed without spaces
 * inside its braces. True if another object's `}` follows its own, because `}}` would end the interpolation.
 */
function isFollowedByRightBracketInHtml(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (!f.options().inHtml.isInInterpolation || f.options().bracketSpacing) return false;
  let current = e;
  for (;;) {
    const parent = exprAstParent(current);
    let expr: Expr;
    matched: {
      switch (parent.kind) {
        case AstNodesKind.ObjectProperty: {
          const property = parent.value;
          if (property.value()?.eq2(current) !== true) return false;
          const astNodes = astNodesParent(parent);
          if (astNodes.kind === AstNodesKind.ObjectExpression) {
            const object = astNodes.value;
            const kind = object.kind();
            if (kind.kind === ExprKindTag.Object && kind.value.last(Prop)?.eq(property) === true) return true;
          }
          return false;
        }
        case AstNodesKind.BinaryExpression: {
          const it = parent.value;
          if (it.right()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.LogicalExpression: {
          const it = parent.value;
          if (it.right()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.ConditionalExpression: {
          const exprExpr = parent.value;
          if (exprAlternate(exprExpr)?.eq2(current) === true) {
            expr = exprExpr;
            break matched;
          }
          break;
        }
        case AstNodesKind.UnaryExpression:
          expr = parent.value;
          break matched;
        case AstNodesKind.CallExpression: {
          const it = parent.value;
          let holds: boolean = htmlRootIsAngular(f.options().inHtml.root) && isArgumentOfAngularPipe(current);
          if (holds) {
            const call = it.asCall();
            if (call !== null) {
              const args = call.args().last(Expr);
              holds = args !== null && args.eq2(current);
            } else {
              holds = false;
            }
          }
          if (holds) {
            // The last argument of an Angular pipe.
            const parent2 = it.parent();
            if (parent2.kind === NodeKind.Expr) expr = parent2.value;
            else return false;
            break matched;
          }
          break;
        }
      }
      return false;
    }
    current = expr;
  }
}

/** `{ a: 1 }` */
export function writeObjectExpression(e: Expr, props: List<Prop>, f: Pinned<IrFormatterFormatter>): void {
  if (isFollowedByRightBracketInHtml(e, f)) {
    formatterWrite(f, "(");
    writeObjectExpressionWithoutParentheses(e, props, f);
    formatterWrite(f, ")");
    return;
  }
  writeObjectExpressionWithoutParentheses(e, props, f);
}

function writeObjectExpressionWithoutParentheses(e: Expr, props: List<Prop>, f: Pinned<IrFormatterFormatter>): void {
  const isConsistent = quotePropertiesIsConsistent(f.options().quoteProperties);
  if (isConsistent) {
    let found: boolean = false;
    for (const property of props.each(Prop)) {
      if (property.kind() !== PropKind.Spread) {
        const key = property.key();
        if (key !== null && shouldPreserveQuote(key, f)) {
          found = true;
          break;
        }
      }
    }
    f.context.pushQuoteNeeded(found);
  }
  objectLikeFmt({ kind: ObjectLikeKind.ObjectExpression, first: e, second: props }, f);
  if (isConsistent) f.context.popQuoteNeeded();
}

/** A property of an object literal or of a destructuring assignment target, or a JSX attribute. */
export function writeProperty(property: Prop, f: Pinned<IrFormatterFormatter>): void {
  const node = propAsAstNodes(property);
  switch (node.kind) {
    case AstNodesKind.JSXAttribute:
    case AstNodesKind.JSXSpreadAttribute:
      writeJsxAttribute(property, f);
      return;
    case AstNodesKind.SpreadElement:
    case AstNodesKind.AssignmentTargetRest:
      formatterWrite(f, "...", property.value());
      return;
    case AstNodesKind.AssignmentTargetPropertyIdentifier:
      formatterWrite(f, property.value());
      return;
    case AstNodesKind.AssignmentTargetPropertyProperty:
      // `{ a }`, `{ a = 1 }`
      assignmentLikeFmt({ kind: AssignmentLikeKind.ObjectProperty, value: property }, f);
      return;
    default:
      writeObjectProperty(property, f);
      return;
  }
}

/** A property of an object literal that isn't a destructuring assignment target. */
export class FormatObjectMember implements Value {
  constructor(readonly value: Prop) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const property = this.value;
    const write = (f2: Pinned<IrFormatterFormatter>): void => {
      if (property.kind() === PropKind.Spread) {
        formatterWrite(f2, "...", property.value());
        return;
      }
      writeObjectProperty(property, f2);
    };
    if (f.isQuiet()) {
      write(f);
      return;
    }
    formatNode(propAsAstNodes(property), f, write);
  }

  span(): Span {
    return this.value.span();
  }
}

function writeObjectProperty(property: Prop, f: Pinned<IrFormatterFormatter>): void {
  const value = property.func();
  if (value === null) {
    assignmentLikeFmt({ kind: AssignmentLikeKind.ObjectProperty, value: property }, f);
    return;
  }
  const kind = property.kind();
  if (kind === PropKind.Getter) formatterWrite(f, "get", space());
  else if (kind === PropKind.Setter) formatterWrite(f, "set", space());
  formatterWrite(f, value.isAsync() ? "async " : null, value.isGenerator() ? "*" : null);
  const key = property.key();
  if (key !== null) formatComputedOrPropertyKey(key, { kind: AstNodesKind.ObjectProperty, value: property }, f);
  formatterWrite(f, property.isOptional() ? "?" : null);
  // An error.
  // `{ a(/* prettier-ignore */) {} }`: with typescript-estree the comment dangles from the `FunctionExpression`.
  const function_: AstNodes = { kind: AstNodesKind.Function, value };
  if (!f.isQuiet() && f.comments().isIgnored(function_)) {
    formatNode(function_, f, given => {});
    return;
  }
  formatGroupedParametersWithReturnTypeForMethod(value, f);
  if (value.hasBody()) formatterWrite(f, space(), new FormatFunctionBody(value));
}

/** `import.meta`, `new.target`. Both words are `Identifier` nodes for Prettier, so comments can be attached to them. */
export function writeMetaProperty(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const span = e.span();
  const isImportMeta = e.kind().kind === ExprKindTag.ImportMeta;
  const meta = isImportMeta ? "import" : "new";
  const property = Span.new(startOfMetaPropertyName(e), span.end);
  formatName(Span.new(span.start, (span.start + (meta.length >>> 0)) >>> 0), f, f2 => {
    formatterWrite(f2, meta);
  });
  formatterWrite(f, ".");
  // `import.m\u0065ta`
  // With its escapes. `new.targ` is an error.
  formatName(property, f, f2 => {
    if (isImportMeta) {
      formatterWrite(f2, "meta");
      return;
    }
    sourceText(property).fmt(f2);
  });
}

/**
 * Returns where the second word of `import.meta` or `new.target` starts. It can have escapes: `new.t\u0061rget`,
 * `new.t\u{61}rget`.
 */
export function startOfMetaPropertyName(e: Expr): u32 {
  const all = e.text();
  const x = lastPositionFrom(0, all.length, i => {
    const byte = all[i];
    return !(isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || byte === 92 || byte === 123 || byte === 125 || byte >= 128);
  });
  const name = x !== null ? x + 1 : 0;
  return (e.span().start + (name >>> 0)) >>> 0;
}

/** `++a`, `a--` */
export function writeUpdateExpression(op: UnOp, operand: Expr, f: Pinned<IrFormatterFormatter>): void {
  if (unOpIsPrefix(op)) {
    formatterWrite(f, unOpAsStr(op), operand);
    return;
  }
  formatterWrite(f, operand, unOpAsStr(op));
}

/** `!a`, `typeof a` */
export function writeUnaryExpression(op: UnOp, operand: Expr, f: Pinned<IrFormatterFormatter>): void {
  formatterWrite(f, unOpAsStr(op), unOpIsKeyword(op) ? space() : null);
  if (!f.isQuiet() && hasCommentsThatCount(operand, f)) {
    group<[string, BlockIndent<Expr>, string]>(["(", softBlockIndent(operand), ")"]).fmt(f);
    return;
  }
  exprFmt(operand, f);
}

/** `a = b`, `a += b`. In the target of a destructuring assignment, a target with its default value. */
export function writeAssignmentExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  const chainElement = exprAsChainElement(e);
  const kind = e.kind();
  if (chainElement.kind === AstNodesKind.AssignmentTargetWithDefault && kind.kind === ExprKindTag.Assign) {
    const { target, value } = kind;
    formatterWrite(f, target, space(), "=", space(), value);
    return;
  }
  assignmentLikeFmt({ kind: AssignmentLikeKind.AssignmentExpression, value: e }, f);
}

/** `a ? b : c` */
export function writeConditionalExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  conditionalLikeFmt({ kind: ConditionalLikeKind.ConditionalExpression, value: e }, f);
}

/** `[a, b] = c` */
export function writeArrayAssignmentTarget(e: Expr, elements: List<Expr>, f: Pinned<IrFormatterFormatter>): void {
  formatterWrite(f, "[");
  if (elements.isEmpty(Expr)) {
    formatDanglingCommentsFmt(formatDanglingCommentsWithSoftBlockIndent(danglingComments(exprAsAstNodes(e))), f);
  } else {
    const it = elements.last(Expr);
    const expr = it !== null ? (it.kind().kind === ExprKindTag.Spread ? it : null) : null;
    const count = elements.getLen(Expr) - bitOf(expr !== null);
    inGroup(f, () => {
      inSoftBlockIndent(f, f2 => {
        if (count > 0) {
          const len = elements.getLen(Expr);
          const iterator: Pinned<Iter<Expr>> = elements.iter();
          const all = pinned(new Vec<Expr | null>());
          let count2 = 0;
          while (count2 < count) {
            const it: Expr | null = iterator.next(Expr);
            if (it === null) break;
            count2++;
            all.push(it.kind().kind !== ExprKindTag.Missing ? it : null);
          }
          writeArrayNode<Lasting<(Expr | null)[]>, Expr>(len, all.all(), f2);
        }
        formatterWrite(f2, expr);
      });
    });
  }
  formatterWrite(f, "]");
}

/** `({ a, b } = c)` */
export function writeObjectAssignmentTarget(e: Expr, props: List<Prop>, f: Pinned<IrFormatterFormatter>): void {
  objectPatternLikeFmt({ kind: ObjectPatternLikeKind.ObjectAssignmentTarget, first: e, second: props }, f);
}

/** `await a` */
export function writeAwaitExpression(e: Expr, argument: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const formatInner = space();
  const parent = exprAstParent(e);
  let isCalleeOrObject: boolean;
  switch (parent.kind) {
    case AstNodesKind.StaticMemberExpression:
    case AstNodesKind.PrivateFieldExpression:
      isCalleeOrObject = true;
      break;
    case AstNodesKind.ComputedMemberExpression: {
      const member = parent.value;
      isCalleeOrObject = member.object()?.eq2(e) === true;
      break;
    }
    case AstNodesKind.CallExpression: {
      const call = parent.value;
      isCalleeOrObject = call.callee()?.eq2(e) === true;
      break;
    }
    case AstNodesKind.NewExpression: {
      const new_ = parent.value;
      // `new (await a())()`
      isCalleeOrObject = new_.callee()?.eq2(e) === true && flavorIsOxfmt(f.options().flavor);
      break;
    }
    default:
      isCalleeOrObject = false;
  }
  if (!isCalleeOrObject) {
    formatterWrite(f, "await", formatInner, argument);
    return;
  }
  // `await (await a).b`: the parentheses break together with the group that contains the outer `await`.
  const indented = softBlockIndent<[string, Space, Expr]>(["await", formatInner, argument]);
  if (leftEdgeEnd(e, { kind: AstNodesKind.AwaitExpression, value: e })[1].kind === AstNodesKind.AwaitExpression) {
    indented.fmt(f);
    return;
  }
  group(indented).fmt(f);
}

/** `yield a`, `yield* a` */
export function writeYieldExpression(argument: Expr | null, delegate: boolean, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  formatterWrite(f, "yield", delegate ? "*" : null);
  if (argument === null) return;
  space().fmt(f);
  // A line break after `yield` ends the expression, so without the parentheses `yield ( // a\n b )` would yield
  // nothing. Prettier drops them. A line break after `yield*` is fine.
  const holds = !f.isQuiet() && argument.kind().kind !== ExprKindTag.Jsx;
  if (
    holds &&
    (yieldPrintsArgumentLikeReturn(f) ? hasArgumentLeadingComments(argument, f) : !delegate && hasCommentRightAfterKeyword(argument, f))
  ) {
    formatterWrite(f, "(", blockIndent(argument), ")");
    return;
  }
  const kind = argument.kind();
  const isBinaryish = kind.kind === ExprKindTag.Binary && kind.op !== BinOp.Comma;
  if (isBinaryish && yieldPrintsArgumentLikeReturn(f)) {
    group<[IfGroupBreaks<string>, BlockIndent<Expr>, IfGroupBreaks<string>]>([
      ifGroupBreaks("("),
      softBlockIndent(argument),
      ifGroupBreaks(")"),
    ]).fmt(f);
    return;
  }
  exprFmt(argument, f);
}

/** oxfmt, like Prettier 3.8, prints the argument of `yield` like the argument of `return`. */
function yieldPrintsArgumentLikeReturn(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `<T>a` */
export function writeTsTypeAssertion(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const expression = exprExpression(e);
  if (expression === null) return;
  const formatCast = formatWith(f2 => {
    const ty = exprTypeAnnotation(e);
    if (ty !== null) {
      formatterWrite(f2, "<", group(softBlockIndent(ty)), ">");
      return;
    }
    formatterWrite(f2, "<const>");
  });
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object) {
    formatterWrite(f, formatCast, expression);
    return;
  }
  const formatCast2 = pinned(memoized(formatCast));
  const formatExpression = pinned(memoized(expression));
  const plain = (f2: Pinned<IrFormatterFormatter>): void => formatterWrite(f2, formatCast2, formatExpression);
  const inParentheses = (f2: Pinned<IrFormatterFormatter>): void => {
    formatCast2.fmt(f2);
    inGroup(f2, () => {
      formatterWrite(f2, "(");
      inBlockIndent(f2, f3 => formatExpression.fmt(f3));
      formatterWrite(f2, ")");
    });
  };
  writeBestFitting(f, [captureVariant(f, plain), captureVariant(f, inParentheses), captureVariant(f, plain)]);
}
