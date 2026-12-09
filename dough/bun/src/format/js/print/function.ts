"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import {
  type Line,
  type Writes,
  blockIndent,
  captureVariant,
  emptyLine,
  group,
  hardLineBreak,
  inGroup,
  inSoftBlockIndent,
  space,
  writeBestFitting,
} from "../../ir/builders.ts";
import { Fallback } from "../../ir/element.ts";
import { type FormatFmt, type IrFormatterFormatter, type Memoized, formatFmt, memoized, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesSpan, exprAsChainElement, exprAstParent } from "../ast-nodes.ts";
import { exprTagExpression } from "../fields.ts";
import { type ExprOptions, FormatTypeAnnotation, formatNode, identifier, writeExpression } from "../format.ts";
import { FormatMaybeCachedFunctionBody, FunctionCacheMode } from "./arrow-function-expression.ts";
import { isEmptyBlock } from "./block-statement.ts";
import { writeComponentOrKeyword } from "./flow.ts";
import { FormatFormalParameters } from "./parameters.ts";
import { FormatStatements } from "./program.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { typeParameters as printTypeParametersTypeParameters } from "./type-parameters.ts";
import { sourceTextLinesAfter, sourceTextTextFor } from "../source-text.ts";
import {
  type FormatDanglingComments,
  asLeadingComments,
  asTrailingComments,
  danglingComments,
  formatDanglingCommentsWithBlockIndent,
  formatLeadingCommentsFmt,
  formatTrailingCommentsFmt,
} from "../trivia.ts";
import { writeSpaceBeforeBody } from "../utils/statement-body.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import { isCastTarget } from "../utils/typecast.ts";
import { HtmlRoot, flavorIsOxfmt } from "../../options.ts";
import { FnBodyKind, type Func, Modifier, Param, TypeParam } from "../../../lint/ast/decl.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import { Stmt } from "../../../lint/ast/stmt.ts";
import { TypeKindTag, type TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { FLAGS_AMBIENT } from "../../../sema/hir.ts";

/**
 * `a = function /* comment * /⏎<T>() {}`: Prettier's line break after the comment breaks with the group around the
 * function. oxfmt drops it if the type parameters fit after the comment.
 */
function groupsTypeParametersWithTheirComments(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** A function declaration or expression. Methods are in `class.rs`. */
export function writeFunction(func: Func, options: FunctionCacheMode, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const node: AstNodes = { kind: AstNodesKind.Function, value: func };
  const isFlow = f.file().isFlow;
  let keyword: string;
  if (isFlow) {
    const funcKeyword = writeComponentOrKeyword(func, f);
    if (funcKeyword !== null) keyword = funcKeyword;
    else return;
  } else {
    keyword = "function";
  }
  const keyword2 = keyword;
  const owner = func.owner();
  const isDeclared = owner.kind === NodeKind.Stmt && owner.value.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT);
  const isDeclared22 = isDeclared;
  // A Svelte snippet's head: the plugin strips `function ` and the body afterwards, so skip both.
  let options2 = f.options().inHtml.root === HtmlRoot.SvelteExpression;
  if (options2) {
    const owner = func.owner();
    options2 = owner.kind === NodeKind.Stmt && owner.value.parent().kind === NodeKind.File;
  }
  const isOnlyHead = options2;
  const head = (f2: Pinned<IrFormatterFormatter>): void => {
    const x = isDeclared22 ? "declare " : null;
    const funcX = func.isAsync() ? "async " : null;
    const x2 = !isOnlyHead ? keyword2 : null;
    const x3 = func.isGenerator() ? "*" : null;
    const space2 = !isOnlyHead ? space() : null;
    const ident = func.getName();
    write(f2, x, funcX, x2, x3, space2, ident !== null ? identifier(ident) : null);
    const typeParameters = printTypeParametersTypeParameters(func.typeParams(), { kind: NodeKind.Func, value: func });
    if (groupsTypeParametersWithTheirComments(f2)) {
      group(typeParameters).fmt(f2);
      return;
    }
    typeParameters.fmt(f2);
  };
  inCache(f, head, () => astNodesSpan(node), options);
  const formatParameters = FormatContentWithCacheMode.new(
    () => new FormatFormalParameters(func).span(),
    new FormatFormalParameters(func),
    options,
  );
  const returnType = func.returnType();
  let formatContentWithCacheMode: FormatContentWithCacheMode<FormatTypeAnnotation> | null;
  if (returnType !== null) {
    const returnType2 = new FormatTypeAnnotation(returnType);
    formatContentWithCacheMode = FormatContentWithCacheMode.new(() => returnType2.span(), returnType2, options);
  } else {
    formatContentWithCacheMode = null;
  }
  const formatReturnType = formatContentWithCacheMode;
  inGroup(f, f2 => {
    if (!canGroupFunctionParameters(func)) {
      write(f2, formatParameters, formatReturnType);
      return;
    }
    const room = pinned(memoized(formatParameters));
    const room2 = pinned(memoized(formatReturnType));
    writeParametersAndReturnType(func, room, room2, f2);
  });
  if (isOnlyHead) return;
  if (func.hasBody()) {
    write(f, space(), new FormatMaybeCachedFunctionBody(func, options));
    return;
  }
  new OptionalSemicolon().fmt(f);
}

/** Prettier's `isIifeCalleeOrTaggedTemplateExpressionTag`. */
function isIifeCalleeOrTaggedTemplateTag(e: Expr): boolean {
  const parent = exprAstParent(e);
  if (parent.kind === AstNodesKind.CallExpression) {
    const call = parent.value;
    return call.callee()?.eq2(e) === true;
  }
  if (parent.kind === AstNodesKind.TaggedTemplateExpression) {
    const tagged = parent.value;
    return exprTagExpression(tagged)?.eq2(e) === true;
  }
  return false;
}

/**
 * `// comment ⏎ (function () {})()`: oxfmt follows Prettier 3.8, which wraps only the function in the parentheses,
 * like any other expression.
 */
function calledFunctionCommentsStayOutsideParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `printCommentsForFunction`: comments around a function that's called, or used as a template tag, are
 * printed inside its parentheses.
 *
 * ```js
 * (
 *   // comment
 *   function () {}
 * )();
 * ```
 *
 * Returns true if `e` is such a function and was printed.
 */
export function writeCalledFunctionWithComments(e: Expr, options: ExprOptions, f: Pinned<IrFormatterFormatter>): boolean {
  // Inside a type cast's parentheses, the function isn't the callee.
  if (e.asFn() === null || !isIifeCalleeOrTaggedTemplateTag(e) || calledFunctionCommentsStayOutsideParentheses(f) || isCastTarget(e, f))
    return false;
  const owned = f.comments().ofNode(exprAsChainElement(e));
  if (owned.leading.isEmpty() && owned.trailing.isEmpty()) return false;
  const skipTrailing = f.context.takeSkipTrailingComments();
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    formatLeadingCommentsFmt(asLeadingComments(owned.leading), f2);
    if (owned.isIgnored) new FormatSuppressedNode(e.span()).fmt(f2);
    else writeExpression(e, options, f2);
    if (!skipTrailing) {
      formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f2);
      return;
    }
  };
  write(f, "(");
  inSoftBlockIndent(f, content);
  write(f, ")");
  return true;
}

/** A function's `{ .. }`. */
export class FormatFunctionBody implements Value {
  constructor(readonly value: Func) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const func = this.value;
    const body = func.body();
    if (body.kind !== FnBodyKind.Block) return;
    const statements = body.value;
    if (f.isQuiet()) {
      if (isEmptyBlock(statements)) {
        write(f, space(), "{}");
        return;
      }
      write(f, space(), "{", blockIndent(new FormatStatements(statements)), "}");
      return;
    }
    const node: AstNodes = { kind: AstNodesKind.FunctionBody, value: func };
    const owned = f.comments().ofNode(node);
    if (!(owned.isIgnored && spaceIsPartOfTheBody(f))) writeSpaceBeforeBody(node, f);
    formatNode(node, f, f2 => {
      const emptyBlock = isEmptyBlock(statements);
      if (emptyBlock) {
        write(f2, "{", formatDanglingCommentsWithBlockIndent(danglingComments(node)), "}");
        return;
      }
      if (!emptyBlock && owned.dangling.isEmpty()) {
        write(f2, "{", blockIndent(new FormatStatements(statements)), "}");
        return;
      }
      // `function a() // comment⏎{ "use strict" }`: Babel's body has no statement for the comment to lead, so
      // Prettier's `printBlockBody` prints it after the directives.
      const stmt = statements.last(Stmt);
      const isNextLineEmpty = stmt !== null && sourceTextLinesAfter(f2.sourceText(), stmt.span().end) > 1;
      const content = new FormatStatements(statements);
      const content2 = isNextLineEmpty ? emptyLine() : null;
      const content3 = !isNextLineEmpty ? hardLineBreak() : null;
      const content4 = danglingComments(node);
      write(
        f2,
        "{",
        blockIndent<[FormatStatements, Line | null, Line | null, FormatDanglingComments]>([content, content2, content3, content4]),
        "}",
      );
    });
  }

  span(): Span {
    return astNodesSpan({ kind: AstNodesKind.FunctionBody, value: this.value });
  }
}

/**
 * oxfmt prints `class A { b() /* prettier-ignore * / { } }` as `b()/* prettier-ignore * / { }`: the copied text gets no
 * space before it. Functions and object methods print their own space there.
 */
function spaceIsPartOfTheBody(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prints the parameters and the return type, which share a group. Prettier's `shouldGroupFunctionParameters`: if the
 * return type is an object type or will break, the parameters get their own group so that the return type breaks
 * first.
 *
 * ```ts
 * function a(
 *   b: string,
 * ): C<{
 *   d: number;
 * }> {}
 * ```
 *
 * is what Prettier and oxfmt print for a one-line return type that doesn't fit. On the next run the object type is
 * already broken, so it will break, and they print `function a(b: string): C<{`. We print that the first time.
 */
export function writeParametersAndReturnType<U extends FormatFmt, V extends FormatFmt>(
  func: Func,
  parameters: Pinned<Memoized<U>>,
  returnType: Pinned<Memoized<V>>,
  f: Pinned<IrFormatterFormatter>,
): void {
  // The parameters have to be formatted before the return type.
  const willParametersBreak = parameters.inspect(f).getWillBreak();
  const ty = func.returnType();
  if (!(ty !== null && canGroupFunctionParameters(func))) {
    write(f, parameters, returnType);
    return;
  }
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Object || kind.kind === TypeKindTag.Mapped || returnType.inspect(f).getWillBreak()) {
    write(f, group(parameters), returnType);
    return;
  }
  if (willParametersBreak || !canDependOnWhatBreaks(func, ty, f)) {
    write(f, parameters, returnType);
    return;
  }
  groupParametersIfObjectTypeBreaks(parameters, returnType, f);
}

/** True if something in `func`'s return type `ty` stays expanded once it's broken, and the parameters don't. */
function canDependOnWhatBreaks(func: Func, ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  // Everything that stays expanded has braces.
  const canStayExpanded = containsChar(sourceTextTextFor(f.sourceText(), ty.span()), ch("{"));
  // `(/* comment */⏎a: A)`: once the line break after the comment is printed, the parameters will break.
  let stayExpanded = !f.isQuiet();
  if (stayExpanded) {
    const iterator = pinned(f.comments().commentsInSpan(new FormatFormalParameters(func).span()).iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.hasNewlineAfter()) {
        found = true;
        break;
      }
    }
    stayExpanded = found;
  }
  return canStayExpanded && !stayExpanded;
}

/** A separate function, so its locals aren't on the stack while the return type is formatted. */
function groupParametersIfObjectTypeBreaks<U extends FormatFmt, V extends FormatFmt>(
  parameters: Pinned<Memoized<U>>,
  returnType: Pinned<Memoized<V>>,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use noinline";
  const flat = captureVariant(f, f2 => write(f2, parameters, returnType));
  const grouped = captureVariant(f, f2 => write(f2, group(parameters), returnType));
  writeBestFitting(f, [flat, grouped], Fallback.FlattestIfStable);
}

/** The conditions of `shouldGroupFunctionParameters` that don't depend on how the return type prints. */
function canGroupFunctionParameters(func: Func): boolean {
  const typeParameters = func.typeParams();
  const len = typeParameters.getLen(TypeParam);
  if (len !== 0) {
    if (len === 1) {
      // Prettier doesn't check Flow's `bound`.
      const first = typeParameters.first(TypeParam);
      if (first !== null && ((first.constraint() !== null && !first.file.isFlow) || first.default() !== null)) return false;
    } else {
      return false;
    }
  }
  return func.returnType() !== null && func.params().getLen(Param) + bitOf(func.thisParam() !== null) === 1;
}

/**
 * Content that's formatted once and printed as many times as it takes to pick the layout of the call it's an argument
 * of. It can't be formatted twice, because the first pass consumes its comments.
 */
export class FormatContentWithCacheMode<T_ extends { fmt(f: Pinned<IrFormatterFormatter>): void } & FormatFmt> implements Value {
  constructor(
    readonly key: Span,
    readonly content: T_,
    readonly cacheMode: FunctionCacheMode,
  ) {}

  /** `key` is a span that no other cache entry uses. */
  static new<T_ extends { fmt(f: Pinned<IrFormatterFormatter>): void } & FormatFmt>(
    key: () => Span,
    content: T_,
    cacheMode: FunctionCacheMode,
  ): FormatContentWithCacheMode<T_> {
    "use inline";
    return new FormatContentWithCacheMode<T_>(cacheMode === FunctionCacheMode.NoCache ? Span.default() : key(), content, cacheMode);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.cacheMode === FunctionCacheMode.NoCache) {
      this.content.fmt(f);
      return;
    }
    const grouped = f.context.getCachedElement(this.key);
    if (grouped !== null) {
      f.writeElement(grouped);
      return;
    }
    const grouped2 = f.intern(this.content);
    if (grouped2 !== null) {
      f.context.cacheElement(this.key, grouped2);
      f.writeElement(grouped2);
    }
  }
}

/**
 * Content that's formatted once and printed as many times as it takes to pick the layout of the call it's an argument
 * of. It can't be formatted twice, because the first pass consumes its comments.
 */
export class FormatContentWithCacheMode2<T_ extends FormatFmt> implements Value {
  constructor(
    readonly key: Span,
    readonly content: T_,
    readonly cacheMode: FunctionCacheMode,
  ) {}

  /** `key` is a span that no other cache entry uses. */
  static new<T_ extends FormatFmt>(key: () => Span, content: T_, cacheMode: FunctionCacheMode): FormatContentWithCacheMode2<T_> {
    "use inline";
    return new FormatContentWithCacheMode2<T_>(cacheMode === FunctionCacheMode.NoCache ? Span.default() : key(), content, cacheMode);
  }

  fmt(this: FormatContentWithCacheMode2<T_>, f: Pinned<IrFormatterFormatter>): void {
    if (this.cacheMode === FunctionCacheMode.NoCache) {
      formatFmt(this.content, f);
      return;
    }
    const grouped = f.context.getCachedElement(this.key);
    if (grouped !== null) {
      f.writeElement(grouped);
      return;
    }
    const grouped2 = f.intern(this.content);
    if (grouped2 !== null) {
      f.context.cacheElement(this.key, grouped2);
      f.writeElement(grouped2);
    }
  }
}

/** As `FormatContentWithCacheMode`. */
export function inCache(f: Pinned<IrFormatterFormatter>, content: Writes, key: () => Span, cacheMode: FunctionCacheMode): void {
  "use inline";
  if (cacheMode === FunctionCacheMode.NoCache) return content(f);
  const span = key();
  const cached = f.context.getCachedElement(span);
  if (cached !== null) return f.writeElement(cached);
  const interned = f.internWith(content);
  if (interned === null) return;
  f.context.cacheElement(span, interned);
  f.writeElement(interned);
}
