"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { with5 } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { emptyLine, hardLineBreak } from "../../ir/builders.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { AstNodesKind, astNodesParent, exprAsAstNodes, exprAsChainElement } from "../ast-nodes.ts";
import type { CommentList } from "../comments.ts";
import { exprFmt } from "../format.ts";
import { sourceTextLinesAfter } from "../source-text.ts";
import { asLeadingComments, asTrailingComments, formatLeadingCommentsFmt, formatTrailingCommentsFmt } from "../trivia.ts";
import { FormatNodeWithoutTrailingComments } from "./index.ts";
import { commentsOfExpression } from "./typecast.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { FnBodyKind, Param } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter } from "../../../lint/ast/index.ts";
import { TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { ExprTag } from "../../../sema/hir.ts";

/**
 * Prettier's `isCallExpression`.
 *
 * Prettier parses JavaScript with Babel and TypeScript with typescript-estree. For `(a?.b())`, a whole optional chain,
 * Babel has an `OptionalCallExpression` and typescript-estree a `ChainExpression` with the call in it, so Prettier's
 * node type checks give different answers.
 */
export function isCallExpression(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return e.tag() === ExprTag.Call && (f.context.hasBabelTree || !e.isChainRoot());
}

/** Prettier's `isMemberExpression`. See `isCallExpression`. */
export function isMemberExpression(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  const tag = e.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && (f.context.hasBabelTree || !e.isChainRoot());
}

/** Prettier's `stripChainElementWrappers`: `e` without the `!`s after it. The `ChainExpression` isn't a node here. */
export function stripChainElementWrappers(e: Expr): Expr {
  "use inline";
  while (e.tag() === ExprTag.NonNull) {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.NonNull) break;
    e = kind.value;
  }
  return e;
}

/**
 * oxfmt leaves the comments between a callee and the `(`, the `?.` or the `<` after it where they are. Prettier attaches most
 * of them to the first argument.
 *
 * ```js
 * a // comment      a(
 * (b);                // comment
 *                     b,
 *                   );
 * ```
 *
 * Not after `new A` without type arguments, not after `a[b]`, not between `a.b` and `?.`, and not after a call that's
 * a link in a member chain.
 *
 * `isInMemberChain` means `callee` is printed as part of a member chain.
 */
export function keepsCommentsAfterCallee(callee: Expr, isInMemberChain: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return flavorIsOxfmt(f.options().flavor) && commentsStayAfterCalleeForOxfmt(callee, given => isInMemberChain);
}

/**
 * See `keepsCommentsAfterCallee`. Comment attachment also calls this, and works out from the tree if a call is a
 * link in a member chain.
 */
export function commentsStayAfterCalleeForOxfmt(callee: Expr, isLinkOfMemberChain2: (a: Expr) => boolean): boolean {
  const parent = callee.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      let eq2 = call.callee().eq2(callee);
      if (eq2) {
        switch (callee.tag()) {
          case ExprTag.Index:
            eq2 = false;
            break;
          case ExprTag.Dot:
            eq2 = !call.isOptional();
            break;
          case ExprTag.Call:
            eq2 = !isLinkOfMemberChain2(parent2);
            break;
          default:
            eq2 = true;
        }
      }
      if (eq2) return true;
    } else if (kind.kind === ExprKindTag.New) {
      const call = kind.value;
      if (call.callee().eq2(callee) && !call.typeArgs().isEmpty(TypeNode)) return true;
    }
  }
  return false;
}

/** The callee of a call or a `new`, with its comments. */
export class FormatCallee implements Value {
  constructor(
    readonly callee: Expr,
    readonly isInMemberChain: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const callee = this.callee;
    if (f.isQuiet() || !keepsCommentsAfterCallee(callee, this.isInMemberChain, f)) {
      exprFmt(callee, f);
      return;
    }
    new FormatNodeWithoutTrailingComments<Expr>(callee).fmt(f);
    writeCommentsAfterCallee(commentsOfExpression(callee, f).trailing, f);
  }
}

/** See `keepsCommentsAfterCallee`. The comments on the callee's line trail it. The others keep their lines. */
export function writeCommentsAfterCallee(comments: CommentList, f: Pinned<IrFormatterFormatter>): void {
  const iterator = pinned(comments.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasNewlineBefore()) break;
    count++;
  }
  const [sameLine, ownLine]: [CommentList, CommentList] = comments.splitAt(count);
  formatTrailingCommentsFmt(asTrailingComments(sameLine), f);
  const first = ownLine.first();
  if (first !== null) {
    const comment = sameLine.last();
    const previousEnd = comment !== null ? comment.span().end : first.prevTokenEnd();
    if (sourceTextLinesAfter(f.sourceText(), previousEnd) > 1) emptyLine().fmt(f);
    else hardLineBreak().fmt(f);
    formatLeadingCommentsFmt(asLeadingComments(ownLine), f);
    return;
  }
  if (sameLine.last()?.isLine() === true) hardLineBreak().fmt(f);
}

/**
 * Prettier's `isTestCall`. `e` is a call.
 *
 * - `it("name", () => {})`, `test.only("name", async function () {}, 1000)`: the callee is one of a test framework's
 *   names, the first argument is a string or a template, the second is a function with at most one parameter, and the
 *   third, if any, is a number.
 * - `beforeEach(inject(() => {}))`
 */
function isTestCallExpression(e: Expr): boolean {
  return isTestCall(e, containsATestPattern);
}

/** The same, with the callees that the flavor recognizes. */
export function isTestCallExpressionInFlavor(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (recognizesVitestAndDenoTestCallees(f)) return isTestCall(e, containsOxfmtTestPattern) && !hasCommentsAroundArguments(e, f);
  return isTestCallExpression(e);
}

/**
 * True if there's a comment before, between or after the arguments of the call `e`. Prettier still prints a test
 * call's arguments on one line, and the comments come out in a different order. oxfmt then treats it like any other
 * call.
 */
function hasCommentsAroundArguments(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const call = e.asCallLike();
  if (call === null) return false;
  let start: u32 = call.callee().span().end;
  for (const argument of call.args().each(Expr)) {
    if (f.comments().hasCommentInSpan(Span.before(start, argument.span()))) return true;
    start = argument.span().end;
  }
  return f.comments().hasCommentInSpan(Span.new(start, e.span().end));
}

/** oxfmt has a longer list than Prettier: `it.todo("name", () => {})`, `Deno.test("name", () => {})`. */
function recognizesVitestAndDenoTestCallees(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** oxfmt's `containsATestPattern`: Prettier's `testCallCalleePatterns` and some more. */
function containsOxfmtTestPattern(e: Expr): boolean {
  if (containsATestPattern(e)) return true;
  const names = calleeNameIterator(e);
  if (names === null) return false;
  let names2 = names;
  const left = names2;
  if (left.length > 0) names2 = subarray(left, 1);
  const first = left.length > 0 ? left[0] : null;
  const left2 = names2;
  if (left2.length > 0) names2 = subarray(left2, 1);
  const second = left2.length > 0 ? left2[0] : null;
  const left3 = names2;
  if (left3.length > 0) names2 = subarray(left3, 1);
  const third = left3.length > 0 ? left3[0] : null;
  return (
    third === null &&
    ((first !== null &&
      isText(first, "it") &&
      second !== null &&
      (isText(second, "skipIf") ||
        isText(second, "runIf") ||
        isText(second, "concurrent") ||
        isText(second, "sequential") ||
        isText(second, "todo") ||
        isText(second, "fails"))) ||
      (first !== null &&
        isText(first, "describe") &&
        second !== null &&
        (isText(second, "skipIf") ||
          isText(second, "runIf") ||
          isText(second, "concurrent") ||
          isText(second, "sequential") ||
          isText(second, "shuffle") ||
          isText(second, "todo"))) ||
      (first !== null &&
        isText(first, "test") &&
        second !== null &&
        (isText(second, "skipIf") ||
          isText(second, "runIf") ||
          isText(second, "concurrent") ||
          isText(second, "sequential") ||
          isText(second, "todo") ||
          isText(second, "fails") ||
          isText(second, "extend"))) ||
      (first !== null &&
        isText(first, "bench") &&
        (second === null || (second !== null && (isText(second, "only") || isText(second, "skip") || isText(second, "todo"))))) ||
      (first !== null && isText(first, "Deno") && second !== null && isText(second, "test")))
  );
}

function isTestCall(e: Expr, isTestCallee: (a: Expr) => boolean): boolean {
  const call = e.asCallLike();
  if (!(call !== null && e.tag() === ExprTag.Call && !call.isOptional())) return false;
  const callee = call.callee();
  const arguments_ = call.args();
  const args = pinned(arguments_.iter());
  const argument = args.next(Expr);
  const second = args.next(Expr);
  const third = args.next(Expr);
  if (argument !== null && second === null && third === null) {
    // A wrapper that contains only another wrapper doesn't count, because its argument isn't a function.
    let angularTestWrapper = isAngularTestWrapper(e);
    if (angularTestWrapper) {
      const astNodes = astNodesParent(exprAsChainElement(e));
      done3: {
        if (astNodes.kind === AstNodesKind.CallExpression) {
          const parent = astNodes.value;
          if (
            !(isAngularTestWrapper(parent) && isSomeAnd(parent.asCallLike(), callLike => callLike.args().getLen(Expr) === 1)) &&
            isTestCall(parent, isTestCallee)
          ) {
            angularTestWrapper = true;
            break done3;
          }
        }
        angularTestWrapper = false;
      }
    }
    if (angularTestWrapper) return argument.asFn() !== null;
    return isUnitTestSetUpCallee(callee) && isAngularTestWrapperExpression(argument);
  }
  if (argument !== null && second !== null) {
    if (arguments_.getLen(Expr) <= 3) {
      const tag = argument.tag();
      if ((tag === ExprTag.String || tag === ExprTag.Template) && isTestCallee(callee)) {
        if (!(third === null || third.tag() === ExprTag.Number)) return false;
        if (isAngularTestWrapperExpression(second)) return true;
        const function_ = second.asFn();
        if (function_ === null) return false;
        const hasBlockBody = function_.body().kind === FnBodyKind.Block;
        if (arguments_.getLen(Expr) === 2) return true;
        const thisParam = function_.thisParam();
        const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
        const iterator: Pinned<Iter<Param>> = function_.params().intoIter();
        let count = 0;
        for (const item of all) count++;
        while (iterator.next(Param) !== null) count++;
        return count <= 1 && hasBlockBody;
      }
    }
  }
  return false;
}

function isAngularTestWrapperExpression(e: Expr): boolean {
  "use inline";
  return exprAsAstNodes(e).kind === AstNodesKind.CallExpression && isAngularTestWrapper(e);
}

/** AngularJS's `inject(..)`, and Angular's `async(..)`, `fakeAsync(..)` and `waitForAsync(..)`. `e` is a call. */
export function isAngularTestWrapper(e: Expr): boolean {
  const callee = e.callee();
  if (callee === null) return false;
  if (callee.tag() !== ExprTag.Ident) return false;
  const text = callee.text();
  return isText(text, "async") || isText(text, "inject") || isText(text, "fakeAsync") || isText(text, "waitForAsync");
}

function isUnitTestSetUpCallee(callee: Expr): boolean {
  if (callee.tag() !== ExprTag.Ident) return false;
  const text = callee.text();
  return isText(text, "beforeEach") || isText(text, "beforeAll") || isText(text, "afterEach") || isText(text, "afterAll");
}

/** The names in `a.b.c`, from the left. `null` if there are more than five, or it's anything but names and dots. */
function calleeNameIterator(e: Expr): Lasting<Bytes[]> | null {
  let names: [Bytes | null, Bytes | null, Bytes | null, Bytes | null, Bytes | null] = [null, null, null, null, null];
  let current = e;
  for (let i = 0; i < 5; i++) {
    const astNodes = exprAsAstNodes(current);
    if (astNodes.kind === AstNodesKind.IdentifierReference) {
      const next = current.text();
      names = with5(names, i, next);
      const all: Lasting<(Bytes | null)[]> = [names[0], names[1], names[2], names[3], names[4]];
      const vec = pinned(new Vec<Bytes>());
      for (let i2 = 5 - 1; i2 >= 0; i2--) {
        const item = all[i2];
        if (item === null) continue;
        vec.push(item);
      }
      return vec.all();
    }
    if (astNodes.kind === AstNodesKind.StaticMemberExpression) {
      const kind = current.kind();
      if (kind.kind !== ExprKindTag.Dot) return null;
      const obj = kind.obj;
      const next = kind.name.bytes();
      names = with5(names, i, next);
      current = obj;
    } else {
      return null;
    }
  }
  return null;
}

/**
 * Prettier's `testCallCalleePatterns`: true if `e` is a test framework function that takes a name and a callback.
 *
 * ```text
 * ├─ it[.only|skip]
 * ├─ describe[.only|skip]
 * ├─ test
 * │  ├─ [.only|skip|fixme|step]
 * │  └─ .describe
 * │     ├─ [.only|skip|fixme]
 * │     ├─ .parallel[.only]
 * │     └─ .serial[.only]
 * └─ skip|xit|xdescribe|xtest|fit|fdescribe|ftest
 * ```
 */
function containsATestPattern(e: Expr): boolean {
  const names = calleeNameIterator(e);
  if (names === null) return false;
  let names2 = names;
  const left = names2;
  if (left.length > 0) names2 = subarray(left, 1);
  if (left.length > 0 && (isText(left[0], "it") || isText(left[0], "describe"))) {
    const left2 = names2;
    if (left2.length > 0) names2 = subarray(left2, 1);
    if (left2.length === 0) return true;
    if (left2.length > 0 && (isText(left2[0], "only") || isText(left2[0], "skip"))) {
      const left = names2;
      if (left.length > 0) names2 = subarray(left, 1);
      return left.length === 0;
    }
    return false;
  }
  if (left.length > 0 && isText(left[0], "test")) {
    const left2 = names2;
    if (left2.length > 0) names2 = subarray(left2, 1);
    if (left2.length === 0) return true;
    if (
      left2.length > 0 &&
      (isText(left2[0], "only") || isText(left2[0], "skip") || isText(left2[0], "fixme") || isText(left2[0], "step"))
    ) {
      const left = names2;
      if (left.length > 0) names2 = subarray(left, 1);
      return left.length === 0;
    }
    if (left2.length > 0 && isText(left2[0], "describe")) {
      const left = names2;
      if (left.length > 0) names2 = subarray(left, 1);
      if (left.length === 0) return true;
      if (left.length > 0 && (isText(left[0], "only") || isText(left[0], "skip") || isText(left[0], "fixme"))) {
        const left2 = names2;
        if (left2.length > 0) names2 = subarray(left2, 1);
        return left2.length === 0;
      }
      if (left.length > 0 && (isText(left[0], "parallel") || isText(left[0], "serial"))) {
        const left2 = names2;
        if (left2.length > 0) names2 = subarray(left2, 1);
        if (left2.length === 0) return true;
        if (left2.length > 0 && isText(left2[0], "only")) {
          const left = names2;
          if (left.length > 0) names2 = subarray(left, 1);
          return left.length === 0;
        }
        return false;
      }
      return false;
    }
    return false;
  }
  if (
    left.length > 0 &&
    (isText(left[0], "skip") ||
      isText(left[0], "xit") ||
      isText(left[0], "xdescribe") ||
      isText(left[0], "xtest") ||
      isText(left[0], "fit") ||
      isText(left[0], "fdescribe") ||
      isText(left[0], "ftest"))
  ) {
    const left2 = names2;
    if (left2.length > 0) names2 = subarray(left2, 1);
    return left2.length === 0;
  }
  return false;
}

/** `` describe.each`table` ``, `` test.only.each`table` ``, .. */
export function isTestEachPattern(e: Expr): boolean {
  const names = calleeNameIterator(e);
  if (names === null) return false;
  let names2 = names;
  const left = names2;
  if (left.length > 0) names2 = subarray(left, 1);
  const first = left.length > 0 ? left[0] : null;
  const left2 = names2;
  if (left2.length > 0) names2 = subarray(left2, 1);
  const second = left2.length > 0 ? left2[0] : null;
  const left3 = names2;
  if (left3.length > 0) names2 = subarray(left3, 1);
  const third = left3.length > 0 ? left3[0] : null;
  const left4 = names2;
  if (left4.length > 0) names2 = subarray(left4, 1);
  const fourth = left4.length > 0 ? left4[0] : null;
  const left5 = names2;
  if (left5.length > 0) names2 = subarray(left5, 1);
  const fifth = left5.length > 0 ? left5[0] : null;
  if (first !== null && (isText(first, "describe") || isText(first, "xdescribe") || isText(first, "fdescribe"))) {
    if (second !== null && isText(second, "each")) return third === null;
    if (second !== null && (isText(second, "skip") || isText(second, "only")))
      return third !== null && isText(third, "each") && fourth === null;
    return false;
  }
  if (
    first !== null &&
    (isText(first, "test") ||
      isText(first, "xtest") ||
      isText(first, "ftest") ||
      isText(first, "it") ||
      isText(first, "xit") ||
      isText(first, "fit"))
  ) {
    if (second !== null && isText(second, "each")) return third === null;
    if (second !== null && (isText(second, "skip") || isText(second, "only") || isText(second, "failing")))
      return third !== null && isText(third, "each") && fourth === null;
    if (second !== null && isText(second, "concurrent")) {
      if (third !== null && isText(third, "each")) return fourth === null;
      if (third !== null && (isText(third, "only") || isText(third, "skip")))
        return fourth !== null && isText(fourth, "each") && fifth === null;
      return false;
    }
    return false;
  }
  return false;
}
