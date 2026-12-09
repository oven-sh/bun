"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase, u32OfFloat } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters } from "dough";
import { MAY_HAVE_SNAPSHOT_TABLE } from "../../ahead.ts";
import { containsChar, immutableCountChar, immutableLastIndexOfChar, rsplitOnceChar } from "../../bun-core/string/immutable.ts";
import { optionU32Cmp } from "../../common/answers.ts";
import { OfMaybeDeclFunc } from "../../common/manuals.ts";
import { FnBodyKind, type Func } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, slice } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { nodeAsExpr } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { NodeKind } from "../ast/walk.ts";
import { type Fix, fixerReplace } from "../fix.ts";
import { collectSortedByKey2 } from "../index.ts";
import {
  type Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type KnownMemberExpressionProperty,
  type ParsedExpectFnCall,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  enclosingFunction,
  enclosingFunctionsOf,
  equalsJestFnKind,
  isEqualityMatcher,
  jestFnKindFrom,
  memberExpressionElementIsStringLiteral,
  mentionsAny,
  parentExpression,
  parseExpectAndTypeofVitestFnCall,
  parseExpectJestFnCall,
  possibleJestNodes,
  printExpression,
} from "./jest.ts";
import { objectNumber, objectObject, optionsObject, optionsStr as lintOptionsOptionsStr } from "../options.ts";
import { asMemberExpression, calleeName, getInnerExpression, staticPropertyName } from "../oxlint/ast-util.ts";
import { rustRegex } from "../oxlint/regex-flags.ts";
import { findNextTokenWithin } from "../oxlint/text.ts";
import type { Regex } from "../regex/index.ts";
import { Message } from "../rule.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { commentsIn } from "../tokens/index.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { HashMap, Values } from "../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, UnOp } from "../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../sema/json.ts";

export const ALIASES: Lasting<string[]> = [
  "toBeCalled",
  "toBeCalledTimes",
  "toBeCalledWith",
  "lastCalledWith",
  "nthCalledWith",
  "toReturn",
  "toReturnTimes",
  "toReturnWith",
  "lastReturnedWith",
  "nthReturnedWith",
  "toThrowError",
];

const ALIASES_AT_HAND: Inline<Lasting<string[]>, 11> = ALIASES.slice();

const CANONICAL_NAMES: Lasting<string[]> = [
  "toHaveBeenCalled",
  "toHaveBeenCalledTimes",
  "toHaveBeenCalledWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
  "toHaveReturned",
  "toHaveReturnedTimes",
  "toHaveReturnedWith",
  "toHaveLastReturnedWith",
  "toHaveNthReturnedWith",
  "toThrow",
];

const CANONICAL_NAMES_AT_HAND: Inline<Lasting<string[]>, 11> = CANONICAL_NAMES.slice();

export const SNAPSHOT_MATCHERS: [string, string] = ["toMatchSnapshot", "toThrowErrorMatchingSnapshot"];

const RUN_ONCE_TABLE_4: Lasting<string[]> = [SNAPSHOT_MATCHERS[0], SNAPSHOT_MATCHERS[1]];

export const INLINE_SNAPSHOT_MATCHERS: [string, string] = ["toMatchInlineSnapshot", "toThrowErrorMatchingInlineSnapshot"];

const RUN_TABLE_7: Lasting<string[]> = [INLINE_SNAPSHOT_MATCHERS[0], INLINE_SNAPSHOT_MATCHERS[1]];

const REQUIRE_TO_THROW_MESSAGE: Message = Message.new("", 'Require a message for "{{matcher_name}}".');

export function requireToThrowMessageRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  const matcher = jestFnCall.matcher();
  if (matcher !== null) {
    const matcherName = matcher.getName();
    if (matcherName !== null && (isText(matcherName, "toThrow") || isText(matcherName, "toThrowError")) && jestFnCall.args.isEmpty(Expr)) {
      const found = jestFnCall.modifierIndices.all().some(item => {
        if (item >= jestFnCall.members.length) return false;
        return jestFnCall.members.room[item].isNameEqual("not");
      });
      if (!found) ctx.withReport(matcher.span, REQUIRE_TO_THROW_MESSAGE).data("matcher_name", matcherName).drop();
    }
  }
}

const MISSING_HINT: Message = Message.new("", "Snapshot is missing a hint.");

const HINT_MUST_BE_STRING: Message = Message.new("", "Snapshot hint must be a string literal.");

const TOO_MANY_ARGUMENTS: Message = Message.new("", "`toMatchSnapshot` takes at most two arguments.");

export const enum SnapshotHintMode {
  Always,
  Multi,
}

export function newSnapshotHintMode(options: Lasting<Json[]>): SnapshotHintMode {
  "use inline";
  const optionsStr = lintOptionsOptionsStr(options, 0);
  if (optionsStr !== null && optionsStr === "always") return SnapshotHintMode.Always;
  return SnapshotHintMode.Multi;
}

export function snapshotHintModeRunOnce(self: SnapshotHintMode, ctx: Ctx): void {
  const functions = pinned(AncestorMemo.default<Func>());
  // Grouped by the test, or the outermost function, that contains them.
  const scopedExpects = pinned(HashMap.default2<Func | null, Pinned<Vec<Expr>>, typeof OfMaybeDeclFunc>(OfMaybeDeclFunc));
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
    if (jestFnCall !== null) {
      if (jestFnCall.members.all().some(x => RUN_ONCE_TABLE_4.some(x2 => x.isNameEqual(x2)))) {
        const node = possibleJestNode.node;
        const exprs = scopedExpects.getOrInsertWith(getScopeOwner(node, functions), () => new Vec<Expr>(64));
        exprs.push(node);
      }
    }
  }
  const first = (it: Pinned<Vec<Expr>>): u32 | null => (it.length > 0 ? it.room[0].spannedSpan().start : null);
  const list = pinned(
    collectSortedByKey2(
      pinned(new Values<Func | null, Pinned<Vec<Expr>>, Pinned<Vec<Expr>>>(scopedExpects.iter<Pinned<Vec<Expr>>, Pinned<Vec<Expr>>>())),
      first,
      optionU32Cmp,
    ),
  );
  for (const expects of list.all()) {
    if (self === SnapshotHintMode.Always || expects.length > 1) {
      for (const expect of expects.all()) checkExpect(expect, ctx);
    }
  }
}

function checkExpect(expect: Expr, ctx: Ctx): void {
  const expectCallExpr = expect.asCall();
  if (expectCallExpr === null) return;
  const arguments_ = expectCallExpr.args();
  const name = calleeName(expectCallExpr);
  if (name === null) return;
  const len = arguments_.getLen(Expr);
  if (len === 0) {
    ctx.withReport(expect, MISSING_HINT).drop();
  } else {
    if (len === 2) return;
    if (len >= 3 && name.is("toMatchSnapshot")) {
      ctx.withReport(expect, TOO_MANY_ARGUMENTS).drop();
    } else {
      const expr = arguments_.first(Expr);
      if (expr !== null && isStringLiteral(expr)) return;
      ctx.withReport(expect, HINT_MUST_BE_STRING).drop();
    }
  }
}

function getScopeOwner(node: Expr, functions: Pinned<AncestorMemo<Func>>): Func | null {
  const at = enclosingFunctionsOf(functions, { kind: NodeKind.Expr, value: node });
  let lastFunction: Func | null = null;
  let at2 = at;
  for (;;) {
    const func = at2;
    if (func === null) break;
    lastFunction = at2;
    const expr = nodeAsExpr(func.owner());
    const expr2 = expr !== null ? parentExpression(expr) : null;
    const call = expr2 !== null ? expr2.asCall() : null;
    const name = call !== null ? calleeName(call) : null;
    if (name !== null && equalsJestFnKind(jestFnKindFrom(name.bytes()), { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test }))
      break;
    at2 = enclosingFunction(func);
  }
  return lastFunction;
}

/** Matches an unparenthesized `a.b` or `a[b]`. Also returns the property name. */
function memberWithName(e: Expr): [Expr, Name | null] | null {
  const it = asMemberExpression(e);
  return it !== null ? [it, staticPropertyName(it)] : null;
}

/** Returns the `true` or `false` literal inside `e`, ignoring type assertions. */
function asBooleanLiteral(e: Expr): [Expr, boolean] | null {
  const inner = getInnerExpression(e);
  const tag = inner.tag();
  if (tag === ExprTag.True) return [inner, true];
  if (tag === ExprTag.False) return [inner, false];
  return null;
}

function isStringLiteral(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  return (tag === ExprTag.String || tag === ExprTag.Template) && !e.isParenthesized();
}

/** The first argument, unless it's `...a`. */
function firstExpression(arguments_: List<Expr>): Expr | null {
  "use inline";
  const expr = arguments_.first(Expr);
  return expr !== null && expr.tag() !== ExprTag.Spread ? expr : null;
}

function hasNotModifier(jestFnCall: Pinned<ParsedExpectFnCall>): boolean {
  const found = jestFnCall.modifierIndices.all().some(item => {
    if (item >= jestFnCall.members.length) return false;
    return jestFnCall.members.room[item].isNameEqual("not");
  });
  return found;
}

/** The `expect(..)` in `expect(..).toBe(..)`, also as a call. */
function expectCall(jestFnCall: Pinned<ParsedExpectFnCall>): [Expr, Call] | null {
  const parent = jestFnCall.head.parent;
  if (parent === null) return null;
  const call = parent.asCall();
  if (call === null) return null;
  return [parent, call];
}

/** The source text, including the parentheses around `e`. */
function outerText(e: Expr): Bytes {
  return slice(e.file, e.outerSpan());
}

const NO_ALIAS_METHODS: Message = Message.new("", 'Unexpected alias "{{name}}"');

export function noAliasMethodsRun(jestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestFnCall = parseExpectJestFnCall(ctx.file, jestNode);
  if (jestFnCall === null) return;
  const matcher = jestFnCall.matcher();
  if (matcher !== null) {
    const alias = matcher.getName();
    if (alias !== null) {
      const i = positionFrom(0, 11, i => isText(alias, ALIASES_AT_HAND[i]));
      if (i !== null && i < 11) {
        const canonicalName = CANONICAL_NAMES_AT_HAND[i];
        // Replaces only the text between the quotes.
        const quotes = bitOf(memberExpressionElementIsStringLiteral(matcher.element));
        const gone = pinned(
          ctx
            .withReport(matcher.span, NO_ALIAS_METHODS)
            .data("name", alias)
            .data("canonical_name", canonicalName)
            .fix(fixer => pinned(fixerReplace(fixer, matcher.span.shrink(quotes, quotes), canonicalName))),
        );
        gone.drop();
      }
    }
  }
}

const RESTRICTED_CHAIN: Message = Message.new("", "Use of `{{chain_call}}` is disallowed");

export class NoRestrictedMatchersConfig implements Value {
  constructor(
    /** Each matcher with its configured message. */
    readonly restrictedMatchers: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
  ) {}

  static new(options: Lasting<Json[]>): NoRestrictedMatchersConfig {
    const all = optionsObject(options, 0);
    const restrictedMatchers = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    restrictedMatchers.reserve(all.length);
    for (const item of all) restrictedMatchers.push([item[0].clone(), Buf.of(jsonAsStr(item[1]) ?? NOTHING)]);
    return new NoRestrictedMatchersConfig(restrictedMatchers);
  }

  isEmpty(): boolean {
    return this.restrictedMatchers.length === 0;
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
    const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
    if (jestFnCall === null) return;
    if (!(jestFnCall.members.length > 0 && jestFnCall.members.length > 0)) return;
    const first = jestFnCall.members.room[0];
    const last = jestFnCall.members.room[jestFnCall.members.length - 1];
    const all = jestFnCall.members.all();
    const names = pinned(new Vec<Bytes>(64));
    for (const item of all) {
      const name = item.getName();
      if (name === null) continue;
      names.push(name);
    }
    const chainCall = pinned(new Buf());
    let isFirst = true;
    for (const name of names.all()) {
      if (!isFirst) chainCall.push(ch("."));
      isFirst = false;
      chainCall.add(name);
    }
    const span = Span.new(first.span.start, last.span.end);
    const bufs = this.restrictedMatchers.all();
    for (const [restriction, message] of bufs) {
      if (checkRestriction(chainCall.bytes(), restriction.bytes())) {
        ctx
          .withReport(span, RESTRICTED_CHAIN)
          .data<Pinned<Buf>>("chain_call", chainCall.clone())
          .data<Pinned<Buf>>("message", message.clone())
          .drop();
      }
    }
  }
}

/** A modifier, or a restriction that ends in `.not`, matches every chain that starts with it. */
function checkRestriction(chainCall: Bytes, restriction: Bytes): boolean {
  const lastIndex = immutableLastIndexOfChar(restriction, ch("/"));
  let fileName: Bytes | null;
  if (lastIndex !== null) {
    const from = lastIndex + 1;
    fileName = from <= restriction.length ? cut(restriction, from) : null;
  } else {
    fileName = null;
  }
  const parts = rsplitOnceChar(fileName ?? restriction, ch("."));
  const extension = parts !== null && parts[0].length !== 0 ? parts : null;
  if (
    isText(restriction, "not") ||
    isText(restriction, "rejects") ||
    isText(restriction, "resolves") ||
    (extension !== null && eqIgnoreAsciiCase(extension[1], letters("not")))
  )
    return startsWith(chainCall, restriction);
  return isSame(chainCall, restriction);
}

const USE_CALLED_WITH: Message = Message.new("", "Suggest using `toBeCalledWith()` or `toHaveBeenCalledWith()`.");

const PREFER_CALLED_WITH_USE: Message = Message.new("", "Use `{{code}}`");

export function preferCalledWithRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  const matcherProperty = jestFnCall.matcher();
  if (!(matcherProperty !== null && !hasNotModifier(jestFnCall))) return;
  const name = matcherProperty.getName();
  let replacement: string;
  if (name !== null && isText(name, "toBeCalled")) replacement = "toBeCalledWith";
  else if (name !== null && isText(name, "toHaveBeenCalled")) replacement = "toHaveBeenCalledWith";
  else return;
  const report = pinned(ctx.withReport(matcherProperty.span, USE_CALLED_WITH).data("replacement", replacement));
  ctx.riskyFix(report, PREFER_CALLED_WITH_USE, matcherProperty.span, replacement);
}

const USE_TO_STRICT_EQUAL: Message = Message.new("", "Suggest using `toStrictEqual()`.");

export function preferStrictEqualRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  const matcher = jestFnCall.matcher();
  if (matcher !== null && matcher.isNameEqual("toEqual")) {
    const gone = pinned(
      ctx.withReport(matcher.span, USE_TO_STRICT_EQUAL).suggest(USE_TO_STRICT_EQUAL, fixer => {
        const all = slice(fixer, matcher.span);
        const replacement =
          all.length > 0 && all[0] === ch("'")
            ? "'toStrictEqual'"
            : all.length > 0 && all[0] === ch('"')
              ? '"toStrictEqual"'
              : all.length > 0 && all[0] === ch("`")
                ? "`toStrictEqual`"
                : "toStrictEqual";
        return pinned(fixerReplace(fixer, matcher.span, replacement));
      }),
    );
    gone.drop();
  }
}

const PREFER_TO_HAVE_BEEN_CALLED_TIMES: Message = Message.new(
  "",
  "Prefer `toHaveBeenCalledTimes()` over `toHaveLength()` when asserting mock call counts",
);

export function preferToHaveBeenCalledTimesRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const parsedExpectCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (parsedExpectCall === null) return;
  // `expect(a.mock.calls).toHaveLength(1)`
  if (parsedExpectCall.matcher()?.isNameEqual("toHaveLength") === true) {
    const matcherArguments = parsedExpectCall.matcherArguments;
    const matcherArgument = matcherArguments !== null ? matcherArguments.first(Expr) : null;
    if (matcherArgument !== null) {
      const expectArguments = parsedExpectCall.expectArguments;
      const expectArgument = expectArguments !== null ? expectArguments.first(Expr) : null;
      if (expectArgument !== null) {
        const member = memberWithName(expectArgument);
        if (member !== null && member[1] !== null) {
          const calls = member[0];
          const name = member[1];
          if (name.is("calls")) {
            const callsObject = calls.object();
            const expr = callsObject !== null ? memberWithName(callsObject) : null;
            if (expr !== null && expr[1] !== null) {
              const mock = expr[0];
              const name = expr[1];
              if (name.is("mock")) {
                const mocked = mock.object();
                if (mocked !== null) {
                  const gone = pinned(
                    ctx.withReport(possibleJestNode.node, PREFER_TO_HAVE_BEEN_CALLED_TIMES).fix((fixer: File): Pinned<Fix> => {
                      const [expect, rest] = parsedExpectCall.expectPrefixAndSuffix(ctx.runner);
                      const code = pinned(concat(expect, letters("("), outerText(mocked), rest));
                      for (const modifier of parsedExpectCall.modifierIndices.all()) {
                        if (modifier >= parsedExpectCall.members.length) continue;
                        const parsedExpectCallModifier = parsedExpectCall.members.room[modifier];
                        code.push(ch("."));
                        code.add(slice(fixer, parsedExpectCallModifier.span));
                      }
                      code.addText(".toHaveBeenCalledTimes(");
                      code.add(outerText(matcherArgument));
                      code.push(ch(")"));
                      return fixerReplace<Expr, Pinned<Buf>>(fixer, possibleJestNode.node, code);
                    }),
                  );
                  gone.drop();
                }
              }
            }
          }
        }
      }
    }
  }
}

const USE_TO_HAVE_LENGTH: Message = Message.new("", "Suggest using `toHaveLength()`.");

export function preferToHaveLengthRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const node = possibleJestNode.node;
  const parsedExpectCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (parsedExpectCall === null) return;
  const callee = node.callee();
  const expr = callee !== null ? asMemberExpression(callee) : null;
  const object = expr !== null ? expr.object() : null;
  if (object === null) return;
  // The `.not` in `expect(a.length).not.toBe(1)`. At most one modifier is allowed.
  let superMemExpr: Expr | null;
  const memExpr = asMemberExpression(object);
  if (memExpr !== null && memExpr.isPrivateMember()) return;
  let exprCallExpr: Expr | null;
  if (memExpr !== null) {
    superMemExpr = memExpr;
    exprCallExpr = memExpr.object();
  } else {
    superMemExpr = null;
    exprCallExpr = object;
  }
  const superMemExpr2 = superMemExpr;
  const exprCallExpr2 = exprCallExpr;
  if (!(exprCallExpr2 !== null && !exprCallExpr2.isParenthesized())) return;
  const call = exprCallExpr2.asCall();
  const argument = call !== null ? call.args().first(Expr) : null;
  if (argument !== null) {
    const member = memberWithName(argument);
    if (member !== null && member[1] !== null) {
      const staticMemExpr = member[0];
      const expectPropertyName = member[1];
      const matcher = parsedExpectCall.matcher();
      if (matcher !== null && expectPropertyName.is("length") && isEqualityMatcher(matcher)) {
        const measured = staticMemExpr.object();
        if (measured !== null) {
          const gone = pinned(
            ctx.withReport(matcher.span, USE_TO_HAVE_LENGTH).fix((fixer): Pinned<Fix> | null => {
              const afterMatcher = Span.after(matcher.span, node.span().end);
              const openParen = findNextTokenWithin(fixer, afterMatcher, letters("("));
              if (openParen === null) return null;
              // Everything up to the `(` is replaced, so a comment there would be lost.
              if (commentsIn(fixer, Span.after(matcher.span, openParen)).next() !== null) return null;
              const modifier = superMemExpr2 !== null ? Span.new(exprCallExpr2.span().end, superMemExpr2.span().end) : null;
              const [expect, rest] = parsedExpectCall.expectPrefixAndSuffix(ctx.runner);
              const code = slice(fixer, Span.new(staticMemExpr.span().start, measured.outerSpan().end));
              const code2 = slice(fixer, modifier ?? Span.default());
              const span = Span.new(node.span().start, openParen);
              const all = pinned(new Buf());
              const bytess: Lasting<Bytes[]> = [expect, letters("("), code, rest, code2, letters(".toHaveLength")];
              for (const item of [expect, letters("("), code, rest, code2, letters(".toHaveLength")] as const) {
                all.add(item);
              }
              return fixerReplace<Span, Pinned<Buf>>(fixer, span, all);
            }),
          );
          gone.drop();
        }
      }
    }
  }
}

const EXPECT_RESOLVES: Message = Message.new("", "Prefer `await expect(...).resolves` over `expect(await ...)` syntax.");

export function preferExpectResolvesRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestExpectFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestExpectFnCall === null) return;
  const call = expectCall(jestExpectFnCall);
  if (call !== null) {
    const [expect, callExpr] = call;
    const awaitExpr = callExpr.args().first(Expr);
    if (awaitExpr !== null && !awaitExpr.isParenthesized()) {
      const kind = awaitExpr.kind();
      if (kind.kind === ExprKindTag.Await) {
        const argument = kind.value;
        // The awaited value might not be a promise, and `.resolves` only accepts promises.
        const report = pinned(ctx.withReport(awaitExpr, EXPECT_RESOLVES));
        ctx.riskyFixWith(report, EXPECT_RESOLVES, (fixer: File): Pinned<Fix> => {
          const local = jestExpectFnCall.local;
          const argument2 = outerText(argument);
          const rest = jestExpectFnCall.expectPrefixAndSuffix(ctx.runner)[1];
          return fixerReplace<Expr, Pinned<Buf>>(
            fixer,
            expect,
            concat(letters("await "), local, letters("("), argument2, rest, letters(".resolves")),
          );
        });
      }
    }
  }
}

const NO_INTERPOLATION_IN_SNAPSHOTS: Message = Message.new("", "Do not use string interpolation inside of snapshots");

export function noInterpolationInSnapshotsRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  const matcher = jestFnCall.matcher();
  if (!(matcher !== null && RUN_TABLE_7.some(x => matcher.isNameEqual(x)))) return;
  // The snapshot can come after the property matchers.
  for (const arg of jestFnCall.args.each(Expr)) {
    const kind = arg.kind();
    if (kind.kind === ExprKindTag.Template) {
      const templateLit = kind.value;
      if (!templateLit.getExprs().isEmpty(Expr) && !arg.isParenthesized()) {
        ctx.withReport(arg, NO_INTERPOLATION_IN_SNAPSHOTS).drop();
      }
    }
  }
}

const USE_TO_BE: Message = Message.new("", "Use `toBe` when expecting primitive literals.");

const USE_TO_BE_UNDEFINED: Message = Message.new("", "Use `toBeUndefined` instead.");

const USE_TO_BE_DEFINED: Message = Message.new("", "Use `toBeDefined` instead.");

const USE_TO_BE_NULL: Message = Message.new("", "Use `toBeNull` instead.");

const USE_TO_BE_NAN: Message = Message.new("", "Use `toBeNaN` instead.");

const enum PreferToBeKind {
  Defined,
  NaN,
  Null,
  ToBe,
  Undefined,
}

export function preferToBeRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestExpectFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestExpectFnCall === null) return;
  const matcher = jestExpectFnCall.matcher();
  if (matcher === null) return;
  const notModifier = hasNotModifier(jestExpectFnCall);
  let kind: PreferToBeKind;
  if (notModifier && matcher.isNameEqual("toBeUndefined")) {
    kind = PreferToBeKind.Defined;
  } else if (notModifier && matcher.isNameEqual("toBeDefined")) {
    kind = PreferToBeKind.Undefined;
  } else {
    if (!isEqualityMatcher(matcher)) return;
    const expression = firstExpression(jestExpectFnCall.args);
    const firstMatcherArg = expression !== null ? getInnerExpression(expression) : null;
    if (firstMatcherArg === null) return;
    if (firstMatcherArg.isIdent("undefined")) {
      if (notModifier) {
        kind = PreferToBeKind.Defined;
      } else {
        kind = PreferToBeKind.Undefined;
      }
    } else if (firstMatcherArg.isIdent("NaN")) {
      kind = PreferToBeKind.NaN;
    } else if (firstMatcherArg.tag() === ExprTag.Null) {
      kind = PreferToBeKind.Null;
    } else if (shouldUseTobe(firstMatcherArg, ctx.runner) && !matcher.isNameEqual("toBe")) {
      kind = PreferToBeKind.ToBe;
    } else {
      return;
    }
  }
  checkAndFix(kind, possibleJestNode.node, matcher, jestExpectFnCall, ctx);
}

/** True for a literal other than a regular expression, or a negated one. False for a number written with a `.`. */
function shouldUseTobe(firstMatcherArg: Expr, runner: Runner): boolean {
  const kind = firstMatcherArg.kind();
  let expr: Expr;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Unary:
        switch (kind.op) {
          case UnOp.Minus: {
            if (kind.operand.isParenthesized()) return false;
            const operand = kind.operand;
            if (runner === Runner.Bun && operand.tag() === ExprTag.Number && containsChar(operand.text(), ch("."))) return false;
            expr = kind.operand;
            break matched;
          }
        }
        break;
      case ExprKindTag.Number:
        if (containsChar(firstMatcherArg.text(), ch("."))) return false;
        break;
    }
    expr = firstMatcherArg;
  }
  switch (expr.tag()) {
    case ExprTag.BigInt:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.Null:
    case ExprTag.Template:
    case ExprTag.String:
      return true;
    default:
      // oxlint only looks for the `.` when there's no `-` in front of the number.
      return false;
  }
}

/** Returns where the replacement starts, and the replacement text. */
function buildSuggestionWithNotModifier(
  matcherName: string,
  notModifier: KnownMemberExpressionProperty | null,
  isCmpMemExpr: boolean,
  spanStart: u32,
): [u32, string] {
  const matcher = isCmpMemExpr ? `["${matcherName}"]()` : `${matcherName}()`;
  const dot = isCmpMemExpr ? "" : ".";
  if (notModifier !== null) {
    const parent = notModifier.parent;
    if (parent !== null && parent.tag() === ExprTag.Index) {
      // `["not"]["toBe"](value)`: start at the `[`.
      return [Math.max(notModifier.span.start - 1, 0), `["not"]${dot}${matcher}`];
    }
  }
  if (notModifier !== null) {
    return [notModifier.span.start, `not${dot}${matcher}`];
  }
  return [Math.max(spanStart - bitOf(isCmpMemExpr), 0), matcher];
}

function checkAndFix(
  kind: PreferToBeKind,
  callExpr: Expr,
  matcher: KnownMemberExpressionProperty,
  jestExpectFnCall: Pinned<ParsedExpectFnCall>,
  ctx: Ctx,
): void {
  const span = matcher.span;
  const end = callExpr.span().end;
  const parent = matcher.parent;
  const isCmpMemExpr = parent !== null ? parent.tag() === ExprTag.Index : null;
  if (isCmpMemExpr === null) return;
  const all = jestExpectFnCall.modifierIndices.all();
  let maybeNotModifier: KnownMemberExpressionProperty | null = null;
  for (const item of all) {
    if (item >= jestExpectFnCall.members.length) continue;
    const member = jestExpectFnCall.members.room[item];
    if (member.isNameEqual("not")) {
      maybeNotModifier = member;
      break;
    }
  }
  let message: Message;
  let start: u32;
  let newMatcher: string;
  switch (kind) {
    case PreferToBeKind.Undefined: {
      const newMatcher2 = isCmpMemExpr ? '["toBeUndefined"]()' : "toBeUndefined()";
      message = USE_TO_BE_UNDEFINED;
      start = maybeNotModifier !== null ? maybeNotModifier.span.start : span.start;
      newMatcher = newMatcher2;
      break;
    }
    case PreferToBeKind.Defined: {
      let start2: u32 | null;
      if (isCmpMemExpr) {
        const all = jestExpectFnCall.modifierIndices.all();
        const jestExpectFnCallAll = jestExpectFnCall.modifierIndices.all();
        let knownMemberExpressionProperty: KnownMemberExpressionProperty | null = null;
        for (const item of jestExpectFnCallAll) {
          if (item >= jestExpectFnCall.members.length) continue;
          knownMemberExpressionProperty = jestExpectFnCall.members.room[item];
          break;
        }
        start2 = knownMemberExpressionProperty !== null ? knownMemberExpressionProperty.span.end : null;
      } else {
        start2 = maybeNotModifier !== null ? maybeNotModifier.span.start : null;
      }
      const newMatcher2 = isCmpMemExpr ? '["toBeDefined"]()' : "toBeDefined()";
      message = USE_TO_BE_DEFINED;
      start = start2 ?? span.start;
      newMatcher = newMatcher2;
      break;
    }
    case PreferToBeKind.Null:
    case PreferToBeKind.NaN: {
      let message2: Message;
      let name: string;
      if (kind === PreferToBeKind.Null) {
        message2 = USE_TO_BE_NULL;
        name = "toBeNull";
      } else {
        message2 = USE_TO_BE_NAN;
        name = "toBeNaN";
      }
      const [start2, suggestion]: [u32, string] = buildSuggestionWithNotModifier(name, maybeNotModifier, isCmpMemExpr, span.start);
      message = message2;
      start = start2;
      newMatcher = suggestion;
      break;
    }
    default: {
      const newMatcher = isCmpMemExpr ? '"toBe"' : "toBe";
      ctx
        .withReport(span, USE_TO_BE)
        .fix(fixer => pinned(fixerReplace(fixer, span, newMatcher)))
        .drop();
      return;
    }
  }
  const newMatcher2 = newMatcher;
  const replacementSpan = Span.new(start, end);
  ctx
    .withReport(replacementSpan, message)
    .fix(fixer => pinned(fixerReplace(fixer, replacementSpan, newMatcher2)))
    .drop();
}

const USE_TO_CONTAIN: Message = Message.new("", "Suggest using `toContain()`.");

export function preferToContainRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestExpectFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (jestExpectFnCall === null) return;
  // `expect(a.includes(b)).toBe(true)`
  const call = expectCall(jestExpectFnCall);
  if (call !== null) {
    const expectCallExpr = call[1];
    const matcher = jestExpectFnCall.matcher();
    if (matcher !== null) {
      const expression = firstExpression(jestExpectFnCall.args);
      const expr = expression !== null ? asBooleanLiteral(expression) : null;
      if (expr !== null) {
        const booleanValue = expr[1];
        const firstArgument = expectCallExpr.args().first(Expr);
        if (firstArgument !== null && !firstArgument.isParenthesized() && !firstArgument.isChainRoot()) {
          const includesCallExpr = firstArgument.asCall();
          if (includesCallExpr !== null && isEqualityMatcher(matcher)) {
            const member = memberWithName(includesCallExpr.callee());
            if (member !== null && member[1] !== null) {
              const memExpr = member[0];
              const name = member[1];
              if (name.is("includes") && includesCallExpr.args().getLen(Expr) === 1) {
                const argument = firstExpression(includesCallExpr.args());
                if (argument !== null) {
                  const object = memExpr.object();
                  if (object !== null) {
                    // Not everything that has `includes` can be passed to `toContain`.
                    const report = pinned(ctx.withReport(matcher.span, USE_TO_CONTAIN));
                    ctx.riskyFixWith(report, USE_TO_CONTAIN, (fixer: File): Pinned<Fix> => {
                      const negation = booleanValue === hasNotModifier(jestExpectFnCall) ? ".not" : "";
                      const code = pinned(new Buf());
                      printExpression(code, expectCallExpr.callee());
                      code.push(ch("("));
                      printExpression(code, object);
                      code.add(jestExpectFnCall.expectPrefixAndSuffix(ctx.runner)[1]);
                      code.addText(negation);
                      code.addText(".toContain(");
                      printExpression(code, argument);
                      code.push(ch(")"));
                      return fixerReplace<Expr, Pinned<Buf>>(fixer, possibleJestNode.node, code);
                    });
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

/** `expect(a < b).toBe(true)`, as [`prefer_comparison_matcher`] and [`prefer_equality_matcher`] see it. */
class ComparisonInExpect implements Value {
  constructor(
    readonly jestFnCall: Inline<Pinned<ParsedExpectFnCall>>,
    readonly matcherSpan: Span,
    /** The `expect(a < b)`. */
    readonly expect: Expr,
    /** The `a < b`. */
    readonly binaryExpr: Expr,
    readonly operator: BinOp,
    readonly left: Expr,
    readonly right: Expr,
    /** The `true`. */
    readonly matcherArg: Expr,
    readonly matcherArgValue: boolean,
    readonly hasNotModifier: boolean,
  ) {}

  static parse(file: File, possibleJestNode: Pinned<PossibleJestNode>): Pinned<ComparisonInExpect> | null {
    const jestFnCall = parseExpectJestFnCall(file, possibleJestNode);
    if (jestFnCall === null) return null;
    const matcher = jestFnCall.matcher();
    if (!(matcher !== null && isEqualityMatcher(matcher))) return null;
    const call = expectCall(jestFnCall);
    if (call === null) return null;
    const [expect, expectCallExpr] = call;
    const binaryExpr = expectCallExpr.args().first(Expr);
    if (!(binaryExpr !== null && !binaryExpr.isParenthesized())) return null;
    const kind = binaryExpr.kind();
    if (kind.kind !== ExprKindTag.Binary) return null;
    const { op: operator, left, right } = kind;
    const expression = firstExpression(jestFnCall.args);
    const expr = expression !== null ? asBooleanLiteral(expression) : null;
    if (expr === null) return null;
    const [matcherArg, matcherArgValue] = expr;
    const matcherSpan = matcher.span;
    const notModifier = hasNotModifier(jestFnCall);
    return new ComparisonInExpect(
      jestFnCall.moved(),
      matcherSpan,
      expect,
      binaryExpr,
      operator,
      left,
      right,
      matcherArg,
      matcherArgValue,
      notModifier,
    );
  }

  /** Prints `expect(a,).toBeLessThan(b,)` for `expect(a < b,).toBe(true,)`. The text after the arguments is kept. */
  buildCode(this: Pinned<ComparisonInExpect>, callExpr: Expr, addNotModifier: boolean, matcherName: string): Buf {
    const file = callExpr.file;
    const content = pinned(concat(this.jestFnCall.local, letters("(")));
    printExpression(content, this.left);
    content.add(slice(file, Span.new(this.binaryExpr.span().end, this.expect.span().end)));
    content.push(ch("."));
    for (const modifierName of this.jestFnCall.modifierIndices.all()) {
      if (modifierName >= this.jestFnCall.members.length) continue;
      const modifierName2 = this.jestFnCall.members.room[modifierName].getName();
      if (modifierName2 === null) continue;
      if (isText(modifierName2, "not")) continue;
      content.add(modifierName2);
      content.push(ch("."));
    }
    content.addText(addNotModifier ? "not." : "");
    content.addText(matcherName);
    content.push(ch("("));
    printExpression(content, this.right);
    content.add(slice(file, Span.new(this.matcherArg.span().end, callExpr.span().end)));
    return content.moved();
  }
}

const USE_TO_BE_COMPARISON: Message = Message.new("", "Suggest using the built-in comparison matchers");

export function preferComparisonMatcherRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const comparison = ComparisonInExpect.parse(ctx.file, possibleJestNode);
  if (comparison === null) return;
  if (isStringLiteral(comparison.left) || isStringLiteral(comparison.right)) return;
  const negated = comparison.matcherArgValue === comparison.hasNotModifier;
  const operator = comparison.operator;
  let preferMatcherName: string;
  if ((operator === BinOp.Gt && !negated) || (operator === BinOp.Le && negated)) {
    preferMatcherName = "toBeGreaterThan";
  } else if ((operator === BinOp.Ge && !negated) || (operator === BinOp.Lt && negated)) {
    preferMatcherName = "toBeGreaterThanOrEqual";
  } else if ((operator === BinOp.Lt && !negated) || (operator === BinOp.Ge && negated)) {
    preferMatcherName = "toBeLessThan";
  } else if ((operator === BinOp.Le && !negated) || (operator === BinOp.Gt && negated)) {
    preferMatcherName = "toBeLessThanOrEqual";
  } else {
    return;
  }
  const callExpr = possibleJestNode.node;
  // Strings and dates can be compared too, but the matchers only accept numbers.
  const report = pinned(ctx.withReport(comparison.matcherSpan, USE_TO_BE_COMPARISON).data("preferred_method", preferMatcherName));
  ctx.riskyFixWith(report, USE_TO_BE_COMPARISON, (fixer): Pinned<Fix> =>
    fixerReplace<Expr, Pinned<Buf>>(fixer, callExpr, comparison.buildCode(callExpr, false, preferMatcherName)),
  );
}

const USE_EQUALITY_MATCHER: Message = Message.new("", "Suggest using the built-in equality matchers.");

const PREFER_EQUALITY_MATCHER_USE: Message = Message.new("", "Use `{{eq_matcher}}`");

export function preferEqualityMatcherRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const comparison = ComparisonInExpect.parse(ctx.file, possibleJestNode);
  if (comparison === null) return;
  const operator = comparison.operator;
  let expectsEqual: boolean;
  if (operator === BinOp.EqEqEq) {
    expectsEqual = comparison.matcherArgValue;
  } else if (operator === BinOp.NotEqEq) {
    expectsEqual = !comparison.matcherArgValue;
  } else {
    return;
  }
  const addNotModifier = expectsEqual === comparison.hasNotModifier;
  const callExpr = possibleJestNode.node;
  let report = pinned(ctx.withReport(comparison.matcherSpan, USE_EQUALITY_MATCHER));
  let reportLives = true;
  try {
    for (const eqMatcher of ["toBe", "toEqual", "toStrictEqual"] as const) {
      reportLives = false;
      const next = pinned(
        report.suggestWith(PREFER_EQUALITY_MATCHER_USE, [["eq_matcher", bytesNear(eqMatcher)]], (fixer): Pinned<Fix> =>
          fixerReplace<Expr, Pinned<Buf>>(fixer, callExpr, comparison.buildCode(callExpr, addNotModifier, eqMatcher)),
        ),
      );
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

const NO_UNNEEDED_ASYNC_EXPECT_FUNCTION: Message = Message.new("", "Unnecessary async function wrapper");

export function noUnneededAsyncExpectFunctionRun(jestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const parsedExpectCall = parseExpectJestFnCall(ctx.file, jestNode);
  if (parsedExpectCall === null) return;
  // In `bun test`, `expect(asyncFunction).toThrow()` passes and `expect(promise).toThrow()` fails. Only
  // `.rejects` and `.resolves` accept a promise.
  let takesPromise = ctx.runner !== Runner.Bun;
  if (!takesPromise) {
    const found = parsedExpectCall.modifierIndices.all().some(item => {
      if (item >= parsedExpectCall.members.length) return false;
      const it = parsedExpectCall.members.room[item];
      return it.isNameEqual("rejects") || it.isNameEqual("resolves");
    });
    takesPromise = found;
  }
  // `expect(async () => { await a(); })`
  if (parsedExpectCall.matcher() !== null && takesPromise) {
    const call = expectCall(parsedExpectCall);
    if (call !== null) {
      const expectCallExpr = call[1];
      const firstArg = expectCallExpr.args().first(Expr);
      if (firstArg !== null && !firstArg.isParenthesized()) {
        const func = firstArg.asFn();
        if (func !== null && func.isAsync()) {
          const body = func.body();
          let expr: Expr | null;
          if (body.kind === FnBodyKind.Expr) {
            expr = body.value;
          } else {
            if (body.kind === FnBodyKind.Block && body.value.getLen(Stmt) === 1) {
              const statements = body.value;
              const stmt = statements.first(Stmt);
              const stmtKind = stmt !== null ? stmt.kind() : null;
              if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
                expr = stmtKind.value;
              } else {
                expr = null;
              }
            } else {
              expr = null;
            }
          }
          if (expr !== null) {
            if (!expr.isParenthesized()) {
              const kind = expr.kind();
              if (kind.kind === ExprKindTag.Await) {
                const innerCall = kind.value;
                if (innerCall.tag() === ExprTag.Call && !innerCall.isParenthesized() && !innerCall.isChainRoot()) {
                  const gone = pinned(
                    ctx.withReport(firstArg, NO_UNNEEDED_ASYNC_EXPECT_FUNCTION).fix((fixer: File): Pinned<Fix> | null => {
                      // The fix keeps only the call, so a comment anywhere else in the function would be dropped.
                      const comments = pinned(commentsIn(fixer, firstArg));
                      let found: boolean = true;
                      for (let next = comments.next(); next !== null; next = comments.next()) {
                        if (!innerCall.span().contains(next.span())) {
                          found = false;
                          break;
                        }
                      }
                      return found ? fixerReplace(fixer, firstArg, innerCall.text()) : null;
                    }),
                  );
                  gone.drop();
                }
              }
            }
          }
        }
      }
    }
  }
}

const TOO_LONG_SNAPSHOT: Message = Message.new("", "Snapshot is too long.");

/** oxlint's `no_snapshot` and `too_long_snapshot`. */
function help(runner: Runner, isNoneExpected: boolean, lineLimit: u32, lineCount: u32): string {
  let a: string;
  let whose: string;
  if (runner === Runner.Bun) {
    a = "a ";
    whose = "";
  } else {
    a = "a Jest or Vitest ";
    whose = "Jest or Vitest ";
  }
  if (isNoneExpected) {
    return `Expected to not encounter ${a}snapshot but one was found that is ${lineCount} lines long`;
  }
  return `Expected ${whose}snapshot to be no longer than ${lineLimit} lines but it was ${lineCount} lines long`;
}

const enum AllowedSnapshotMatcherKind {
  Pattern,
  Exact,
}
type AllowedSnapshotMatcher =
  | { readonly kind: AllowedSnapshotMatcherKind.Pattern; readonly value: Pinned<Regex> }
  | { readonly kind: AllowedSnapshotMatcherKind.Exact; readonly value: string };

export class NoLargeSnapshotsConfig implements Value {
  constructor(
    readonly maxSize: u32,
    readonly inlineMaxSize: u32,
    /** Keyed by file path. */
    readonly allowedSnapshots: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<AllowedSnapshotMatcher>>]>>,
  ) {}

  static new(options: Lasting<Json[]>): NoLargeSnapshotsConfig {
    const config = optionsObject(options, 0);
    const configNumber = objectNumber(config, "maxSize");
    const maxSize = configNumber !== null ? u32OfFloat(configNumber) : 50;
    const number2 = objectNumber(config, "inlineMaxSize");
    const inlineMaxSize = number2 !== null ? u32OfFloat(number2) : maxSize;
    const all = objectObject(config, "allowedSnapshots");
    const allowedSnapshots = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<AllowedSnapshotMatcher>>]>());
    allowedSnapshots.reserve(all.length);
    for (const [path, patterns] of all) {
      const x = pinned(path.clone());
      const array = jsonAsArray(patterns);
      const jsons: Lasting<Json[]> = array !== null ? array : [];
      const vec = pinned(new Vec<AllowedSnapshotMatcher>());
      for (const json of jsons) {
        const str = jsonAsStr(json);
        if (str === null) continue;
        if (!isUtf8(str)) continue;
        const it = latin1(str);
        const pattern = rustRegex(it, false);
        vec.push(
          pattern !== null
            ? { kind: AllowedSnapshotMatcherKind.Pattern, value: pattern }
            : { kind: AllowedSnapshotMatcherKind.Exact, value: it },
        );
      }
      allowedSnapshots.push([x, vec]);
    }
    return new NoLargeSnapshotsConfig(maxSize, inlineMaxSize, allowedSnapshots);
  }

  runOnce(ctx: Ctx): void {
    if (isSnapshotFile(ctx.file)) {
      for (const item of ctx.file.stmtsOf(StmtTag.Expr)) {
        this.reportInExprStmt(Stmt.fromRaw(ctx.file, item), ctx);
      }
      return;
    }
    const runner = ctx.runner;
    const it = possibleJestNodes(ctx.file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
      // The snapshot comes last: `toMatchInlineSnapshot({ id: expect.any(Number) }, `..`)`
      const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
      if (jestFnCall !== null) {
        const runner = ctx.runner;
        const firstArgExpr: Expr | null =
          runner === Runner.Jest || runner === Runner.Vitest ? firstExpression(jestFnCall.args) : jestFnCall.args.last(Expr);
        if (firstArgExpr !== null) {
          const snapshotMatcher: KnownMemberExpressionProperty | null =
            jestFnCall.members.all().find(item => RUN_TABLE_7.some(x => item.isNameEqual(x))) ?? null;
          if (snapshotMatcher !== null) {
            const lineCount = getLineCount(firstArgExpr.outerSpan(), ctx.file);
            if (lineCount > this.inlineMaxSize) {
              const isNoneExpected = this.inlineMaxSize === 0;
              ctx
                .withReport(snapshotMatcher.span, TOO_LONG_SNAPSHOT)
                .helpWith(() => help(ctx.runner, isNoneExpected, this.inlineMaxSize, lineCount))
                .drop();
            }
          }
        }
      }
    }
  }

  /** ``exports[`name`] = `snapshot`;`` */
  reportInExprStmt(exprStmt: Stmt, ctx: Ctx): void {
    const kind = exprStmt.kind();
    if (kind.kind !== StmtKindTag.Expr) return;
    const expression = kind.value;
    const expressionKind = expression.kind();
    let left: Expr | null;
    if (expression.isParenthesized() || exprStmt.isWrapper()) {
      left = null;
    } else if (expressionKind.kind === ExprKindTag.Assign) {
      left = expressionKind.target;
    } else {
      if (expressionKind.kind === ExprKindTag.Binary && expressionKind.op !== BinOp.Comma) {
        left = expressionKind.left;
      } else {
        left = null;
      }
    }
    let allowed: boolean;
    if (left !== null) {
      const memberExpr = asMemberExpression(left);
      if (memberExpr !== null) {
        allowed = this.checkAllowedInSnapshots(memberExpr, ctx.file);
      } else {
        return;
      }
    } else {
      allowed = false;
    }
    const lineCount = getLineCount(exprStmt.span(), ctx.file);
    if (!allowed && lineCount > this.maxSize) {
      ctx
        .withReport(exprStmt, TOO_LONG_SNAPSHOT)
        .helpWith(() => help(ctx.runner, lineCount === 0, this.maxSize, lineCount))
        .drop();
    }
  }

  checkAllowedInSnapshots(memberExpr: Expr, file: File): boolean {
    const snapshotName = staticPropertyName(memberExpr);
    if (snapshotName === null) return false;
    const allowedSnapshotsInFile = this.allowedSnapshots.all().find(item => isSame(item[0].bytes(), file.path)) ?? null;
    if (allowedSnapshotsInFile === null) return false;
    const found = allowedSnapshotsInFile[1].all().some(item => {
      return item.kind === AllowedSnapshotMatcherKind.Pattern ? item.value.test(snapshotName.bytes()) : snapshotName.is(item.value);
    });
    return found;
  }
}

function isSnapshotFile(file: File): boolean {
  const parts = rsplitOnceChar(file.path, ch("."));
  return parts !== null && eqIgnoreAsciiCase(parts[1], letters("snap"));
}

export function mayHaveSnapshot(file: File): boolean {
  return mentionsAny(file, MAY_HAVE_SNAPSHOT_TABLE) || isSnapshotFile(file);
}

/** Counts the line breaks in the span plus the character after it, not counting one at the very end. */
function getLineCount(span: Span, file: File): u32 {
  const text = span.start <= file.hir.text.length ? cut(file.hir.text, span.start) : NOTHING;
  const to = span.len() + 1;
  const text2 = to <= text.length ? cut(text, 0, to) : text;
  return Math.max((immutableCountChar(text2, 10) >>> 0) - bitOf(endsWithText(text2, "\n")), 0);
}

const USE_INSTEAD: Message = Message.new("", "Use `{{call_name}}` instead.");

export function preferToBeSimplyBoolRun(possibleVitestNode: Pinned<PossibleJestNode>, ctx: Ctx, value: boolean): void {
  const vitestExpectFnCall = parseExpectAndTypeofVitestFnCall(ctx.file, possibleVitestNode);
  if (vitestExpectFnCall === null) return;
  const matcher = vitestExpectFnCall.matcher();
  if (matcher !== null && isEqualityMatcher(matcher)) {
    const expression = firstExpression(vitestExpectFnCall.args);
    const expr = expression !== null ? asBooleanLiteral(expression) : null;
    if (expr !== null && expr[1] === value) {
      const parent = matcher.parent;
      if (parent !== null) {
        const span = Span.new(matcher.span.start, possibleVitestNode.node.span().end);
        const callName = value ? "toBeTruthy" : "toBeFalsy";
        const gone = pinned(
          ctx
            .withReport(span, USE_INSTEAD)
            .data("call_name", callName)
            .suggestWith(USE_INSTEAD, [["call_name", bytesNear(callName)]], (fixer: File): Pinned<Fix> => {
              if (parent.tag() === ExprTag.Index) {
                return fixerReplace(fixer, span, `["${callName}"]()`);
              }
              return fixerReplace(fixer, span, `${callName}()`);
            }),
        );
        gone.drop();
      }
    }
  }
}
