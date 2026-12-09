"use on demand";
"use among threads";
import { type Bytes, isSame, isText } from "../../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { letters } from "dough";
import { type LineSuffixBoundary, type Space, group, lineSuffixBoundary, space } from "../../../ir/builders.ts";
import { type IrFormatterFormatter, argumentsFmt2, write } from "../../../ir/formatter.ts";
import { AstNodesKind, astNodesParent, exprAsChainElement, expressionStatementIsArrowFunctionBody } from "../../ast-nodes.ts";
import { chainExpressionNeedsParentheses } from "../../parentheses/expression.ts";
import { isMultilineTemplateStartingOnSameLine } from "../arrow-function-expression.ts";
import { FormatArguments, hasEmbedLabel } from "./arguments.ts";
import { type FormatTypeArguments, typeArguments } from "../type-parameters.ts";
import { FormatCallee, isCallExpression, isTestCallExpressionInFlavor } from "../../utils/call-expression.ts";
import { writeMemberChain } from "../../utils/member-chain/index.ts";
import { InTailwindContext, type TailwindContext, contextOfFunction } from "../../utils/tailwindcss.ts";
import { commentsOfOutermostNode, hasComments, isCastTarget } from "../../utils/typecast.ts";
import { TrailingSeparator, flavorIsOxfmt } from "../../../options.ts";
import { type Call, Expr, ExprKindTag } from "../../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../../lint/ast/index.ts";
import { TypeNode } from "../../../../lint/ast/ty.ts";
import { NodeKind } from "../../../../lint/ast/walk.ts";
import { Chain, ExprTag } from "../../../../sema/hir.ts";

export function writeCallExpression(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): void {
  const context = contextOfFunction(call.callee(), f);
  // Inside a class list, the strings in a call to some other function aren't classes:
  // `cn(a.includes("b c") && "d e")`.
  const wasDisabled = context !== null ? null : f.context.disableTailwindContext(true);
  writeCall(e, call, context, f);
  if (wasDisabled !== null) f.context.disableTailwindContext(wasDisabled);
}

/** `context` applies to the arguments. As in oxfmt, it isn't applied in a member chain. */
function writeCall(e: Expr, call: Call, context: TailwindContext | null, f: Pinned<IrFormatterFormatter>): void {
  const callee = call.callee();
  const x = call.isOptional() ? "?." : null;
  const afterCallee = boundaryAfterCallee(f);
  const head = new FormatCallee(callee, false);
  const head2 = boundaryAfterCallee(f);
  const head3 = typeArguments(call.typeArgs(), { kind: NodeKind.Expr, value: e });
  const head4 = afterCallee !== null && !call.typeArgs().isEmpty(TypeNode) ? afterCallee : null;
  if (keepsArgumentsOnOneLine(e, call, f)) {
    const arguments_ = new InTailwindContext<FormatArgumentsOnOneLine>(context, new FormatArgumentsOnOneLine(call.args()));
    write(f, [head, head2, x, head3, head4], arguments_);
    return;
  }
  if (isLinkOfMemberChain(callee, f)) {
    writeMemberChain(e, f);
    return;
  }
  const arguments_ = new InTailwindContext<FormatArguments>(context, FormatArguments.fromCall(e, call));
  const content: [
    [FormatCallee, LineSuffixBoundary | null, string | null, FormatTypeArguments, LineSuffixBoundary | null],
    InTailwindContext<FormatArguments>,
  ] = [[head, head2, x, head3, head4], arguments_];
  if (isCallExpression(callee, f)) {
    group<
      [
        [FormatCallee, LineSuffixBoundary | null, string | null, FormatTypeArguments, LineSuffixBoundary | null],
        InTailwindContext<FormatArguments>,
      ]
    >(content).fmt(f);
    return;
  }
  argumentsFmt2<
    [FormatCallee, LineSuffixBoundary | null, string | null, FormatTypeArguments, LineSuffixBoundary | null],
    InTailwindContext<FormatArguments>
  >(content, f);
}

/**
 * True if `callee` is a member access that's printed without parentheses. It only needs them if
 * it ends an optional chain. In that case Prettier only sees a member access in JavaScript files:
 * see `isMemberExpression`.
 */
function isLinkOfMemberChain(callee: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  const tag = callee.tag();
  return (
    (tag === ExprTag.Dot || tag === ExprTag.Index) &&
    (!callee.isChainRoot() || (f.context.hasBabelTree && !chainExpressionNeedsParentheses(callee, f)))
  );
}

/** True if the call `e` is printed by `writeMemberChain`. */
export function isPrintedAsMemberChain(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): boolean {
  return isLinkOfMemberChain(call.callee(), f) && !keepsArgumentsOnOneLine(e, call, f);
}

function keepsArgumentsOnOneLine(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): boolean {
  // Each check below requires one of a few callee names, or a string or template as the first argument.
  const first = call.args().first(Expr);
  if (first === null) return false;
  const callee = call.callee();
  const tag = first.tag();
  if (!(tag === ExprTag.String || tag === ExprTag.Template || tag === ExprTag.TaggedTemplate)) {
    if (callee.tag() !== ExprTag.Ident) return false;
    const text = callee.text();
    if (!(
      isText(text, "require") ||
      isText(text, "define") ||
      isText(text, "async") ||
      isText(text, "inject") ||
      isText(text, "fakeAsync") ||
      isText(text, "waitForAsync") ||
      isText(text, "beforeEach") ||
      isText(text, "beforeAll") ||
      isText(text, "afterEach") ||
      isText(text, "afterAll")
    ))
      return false;
  }
  const holds =
    isTemplateOnItsOwnLineOnlyArgument(call.args(), f) ||
    isSimpleModuleImport(call, f) ||
    isCommonjsOrAmdModuleDefinition(e, call, f) ||
    (isTestCallExpressionInFlavor(e, f) && !call.args().some(Expr, arg => isCastTarget(arg, f)));
  return holds;
}

export function writeNewExpression(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): void {
  const formatCallee = new FormatCallee(call.callee(), false);
  const afterCallee = boundaryAfterCallee(f);
  const head = space();
  const head2 = boundaryAfterCallee(f);
  const head3 = typeArguments(call.typeArgs(), { kind: NodeKind.Expr, value: e });
  const head4 = afterCallee !== null && !call.typeArgs().isEmpty(TypeNode) ? afterCallee : null;
  if (isTemplateOnItsOwnLineOnlyArgument(call.args(), f)) {
    write(f, ["new", head, formatCallee, head2, head3, head4], new FormatArgumentsOnOneLine(call.args()));
    return;
  }
  const content: [
    [string, Space, FormatCallee, LineSuffixBoundary | null, FormatTypeArguments, LineSuffixBoundary | null],
    FormatArguments,
  ] = [["new", head, formatCallee, head2, head3, head4], FormatArguments.fromCall(e, call)];
  if (isCallExpression(call.callee(), f)) {
    group<[[string, Space, FormatCallee, LineSuffixBoundary | null, FormatTypeArguments, LineSuffixBoundary | null], FormatArguments]>(
      content,
    ).fmt(f);
    return;
  }
  argumentsFmt2<[string, Space, FormatCallee, LineSuffixBoundary | null, FormatTypeArguments, LineSuffixBoundary | null], FormatArguments>(
    content,
    f,
  );
}

export function writeImportExpression(e: Expr, args: List<Expr>, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const phase = e.importCallPhase();
  const head = phase !== null ? "." : null;
  if (isTemplateOnItsOwnLineOnlyArgument(args, f) || isLoneStringWithoutComments(args, f)) {
    write(f, ["import", head, phase], new FormatArgumentsOnOneLine(args));
    return;
  }
  group<[[string, string | null, string | null], FormatArguments]>([
    ["import", head, phase],
    FormatArguments.new(args, { kind: AstNodesKind.ImportExpression, value: e }),
  ]).fmt(f);
}

/**
 * A comment at the end of the callee's line stays there. oxfmt, like Prettier 3.8, moves it after the call:
 * `call // comment\n()` is `call(); // comment`.
 */
function boundaryAfterCallee(f: Pinned<IrFormatterFormatter>): LineSuffixBoundary | null {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor) ? lineSuffixBoundary() : null;
}

/** `(a, b)`, without a way to break between the arguments. */
export class FormatArgumentsOnOneLine implements Value {
  constructor(readonly value: List<Expr>) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    write(f, "(");
    const room = pinned(f.joinWith(space()));
    room.entriesWithTrailingSeparator<Space, Expr, Pinned<Iter<Expr>>, typeof Expr>(this.value.iter(), ",", TrailingSeparator.Omit, Expr);
    write(f, ")");
  }
}

/** Prettier's `isTemplateOnItsOwnLine` for the only argument, if it isn't formatted as its embedded language. */
export function isTemplateOnItsOwnLineOnlyArgument(args: List<Expr>, f: Pinned<IrFormatterFormatter>): boolean {
  if (args.getLen(Expr) !== 1) return false;
  const only = args.first(Expr);
  return only !== null && isMultilineTemplateStartingOnSameLine(only, f.sourceText()) && !hasEmbedLabel(only, f) && !isCastTarget(only, f);
}

/** True if the only argument is a string without comments. */
function isLoneStringWithoutComments(args: List<Expr>, f: Pinned<IrFormatterFormatter>): boolean {
  if (args.getLen(Expr) !== 1) return false;
  const first = args.first(Expr);
  return first !== null && first.tag() === ExprTag.String && (f.isQuiet() || !hasComments(first, f));
}

function isIdentifier(e: Expr, name: Bytes): boolean {
  "use inline";
  return e.tag() === ExprTag.Ident && isSame(e.text(), name);
}

/**
 * Prettier's `isSimpleModuleImport` for a call: `require("a")`, `require.resolve("a")`, `require.resolve.paths("a")`,
 * `import.meta.resolve("a")`. A long module name is no reason to break.
 */
function isSimpleModuleImport(call: Call, f: Pinned<IrFormatterFormatter>): boolean {
  if (call.args().getLen(Expr) !== 1 || call.chain() !== Chain.No) return false;
  const args = call.args().first(Expr);
  if (!(args !== null && args.tag() === ExprTag.String)) return false;
  const callee = call.callee();
  const kind = callee.kind();
  let isModuleFunction: boolean;
  if (kind.kind === ExprKindTag.Ident) {
    isModuleFunction = isText(callee.text(), "require");
  } else if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    const bytes = kind.name.bytes();
    if (isText(bytes, "resolve")) {
      isModuleFunction = isIdentifier(obj, letters("require")) || obj.kind().kind === ExprKindTag.ImportMeta;
    } else if (isText(bytes, "paths")) {
      const kind = obj.kind();
      if (kind.kind === ExprKindTag.Dot && isIdentifier(kind.obj, letters("require")) && isText(kind.name.bytes(), "resolve")) {
        isModuleFunction = true;
      } else {
        isModuleFunction = false;
      }
    } else {
      isModuleFunction = false;
    }
  } else {
    isModuleFunction = false;
  }
  return isModuleFunction && isLoneStringWithoutComments(call.args(), f);
}

/** `require("a" // comment⏎)` is `require("a"); // comment` for oxfmt. */
function onlyLeadingCommentBreaksRequire(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** Prettier's `isCommonsJsOrAmdModuleDefinition`: `require("a", b)`, and AMD's `define`. */
function isCommonjsOrAmdModuleDefinition(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): boolean {
  const callee = call.callee();
  if (callee.tag() !== ExprTag.Ident || call.isOptional()) return false;
  const args = call.args();
  const text = callee.text();
  if (isText(text, "require")) {
    // `require(path.join(__dirname, "a"))` can break.
    if (!(args.getLen(Expr) > 1 || (args.getLen(Expr) === 1 && isSomeAnd(args.first(Expr), e => e.tag() === ExprTag.String)))) return false;
    if (f.isQuiet()) return true;
    const first = args.first(Expr);
    return !(
      first !== null && (onlyLeadingCommentBreaksRequire(f) ? !commentsOfOutermostNode(first, f).leading.isEmpty() : hasComments(first, f))
    );
  }
  if (isText(text, "define")) {
    const astNodes = astNodesParent(exprAsChainElement(e));
    let holds: boolean = astNodes.kind === AstNodesKind.ExpressionStatement && !expressionStatementIsArrowFunctionBody(astNodes.value);
    if (holds) {
      switch (args.getLen(Expr)) {
        case 1:
          holds = true;
          break;
        case 2: {
          const e = args.first(Expr);
          holds = e !== null && e.tag() === ExprTag.Array;
          break;
        }
        case 3: {
          const e = args.first(Expr);
          holds = e !== null && e.tag() === ExprTag.String && isSomeAnd(args.get(1, Expr), e => e.tag() === ExprTag.Array);
          break;
        }
        default:
          holds = false;
      }
    }
    return holds;
  }
  return false;
}
