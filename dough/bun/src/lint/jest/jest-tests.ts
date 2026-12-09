"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, utf8Of } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiBlank,
  isAsciiUpper,
  isText,
  lower,
  startsWithText,
} from "../../../rust/bytes.ts";
import { holdsFor, orNull, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { stripPrefixOfText, u32OfFloat } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, chunkByList, mappedList, partitionPoint, pinned, reversePart, sortPart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { escapeRegExp } from "../../bun-core/string/escape-reg-exp.ts";
import {
  containsChar,
  immutableCountChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  isRegexpWordByte,
} from "../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespace, trimUnicodeWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByCachedKey, sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { boolAndU32AndU32AndU32CmpOrd2, optionU32Cmp, u32Cmp } from "../../common/answers.ts";
import { Class, FnBodyKind, Func, Param } from "../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, getValueOfExprKind } from "../ast/expr.ts";
import { type List, body, settings as astSettings, slice } from "../ast/index.ts";
import { type Name, OfNameName } from "../ast/name.ts";
import { nodeAsExpr, nodeAsStmt, nodeEnclosingFunction, nodeSpan } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { type Fix, fixerInsertAfter, fixerRemove, fixerReplace } from "../fix.ts";
import {
  Arguments,
  type Ctx,
  type JestFnKind,
  JestFnKindTag,
  JestGeneralFnKind,
  MemberExpressionElementKind,
  OxlintOrder,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  type ScopeMaker,
  ScopeMakerKind,
  equalsJestFnKind,
  forEachCallNamedLike,
  getNodeNameVec,
  isInCallOrMember,
  isTypeOfJestFnCall,
  isVitest,
  jestFnKindFrom,
  mentionsJestMethod,
  parentExpression,
  parseGeneralJestFnCall,
  parseJestFnCall,
  parsedJestFnCallKind,
  possibleJestNodes,
  scopesOf,
  testsByName,
} from "./jest.ts";
import { objectBoolOr, objectGet, objectHas, objectNumber, objectStr, objectStrings, optionsObject } from "../options.ts";
import { getInnerExpression, getMemberExpr, isGlobalTurnedOff, staticPropertyName, staticString } from "../oxlint/ast-util.ts";
import { debug } from "../oxlint/module-record.ts";
import { rustRegex } from "../oxlint/regex-flags.ts";
import { Regex } from "../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../regex/validator.ts";
import { Message } from "../rule.ts";
import { type File, groupedExpr } from "../runner.ts";
import { Reference, referenceList } from "../semantic/index.ts";
import { Span } from "../span.ts";
import { type TokensToken, comments, commentsIn } from "../tokens/index.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { splitAtChecked } from "../../model/core/str.ts";
import "../../model/rustc-hash.ts";
import { HashMap, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { BinOp, ExprTag, FnKind } from "../../sema/hir.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsStr, jsonGet } from "../../sema/json.ts";

const NO_FOCUSED_TESTS: Message = Message.new("", "Unexpected focused test.");

const REMOVE_FOCUS: Message = Message.new("", "Remove focus from test.");

export function noFocusedTestsRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  const { kind, members, name } = jestFnCall;
  if (!(kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Describe || kind.value === JestGeneralFnKind.Test)))
    return;
  if (startsWithText(name, "f")) {
    const start = possibleJestNode.node.span().start;
    const gone = pinned(
      ctx
        .withReport(Span.new(start, (start + (name.length >>> 0)) >>> 0), NO_FOCUSED_TESTS)
        .suggest(REMOVE_FOCUS, fixer => pinned(fixerRemove(fixer, Span.new(start, (start + 1) >>> 0)))),
    );
    gone.drop();
    return;
  }
  const onlyNode = members.all().find(item => item.isNameEqual("only")) ?? null;
  if (onlyNode !== null) {
    const gone = pinned(
      ctx.withReport(onlyNode.span, NO_FOCUSED_TESTS).suggest(REMOVE_FOCUS, fixer => {
        // Also removes the `.` or the brackets.
        const isComputed = onlyNode.element.kind !== MemberExpressionElementKind.IdentName;
        return pinned(fixerRemove(fixer, Span.new(Math.max(onlyNode.span.start - 1, 0), (onlyNode.span.end + bitOf(isComputed)) >>> 0)));
      }),
    );
    gone.drop();
  }
}

const MISSING_FUNCTION: Message = Message.new("", "Test is missing function argument");

const PENDING: Message = Message.new("", "Call to pending()");

const DISABLED_SUITE: Message = Message.new("", "Disabled test suite");

const DISABLED_TEST: Message = Message.new("", "Disabled test");

export function noDisabledTestsRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const node = possibleJestNode.node;
  const callExpr = node.asCall();
  if (callExpr === null) return;
  const callee = callExpr.callee();
  const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) {
    if (callee.isIdent("pending") && !callee.isParenthesized() && callee.symbol() === null && !isGlobalTurnedOff(ctx.file, "pending")) {
      ctx.withReport(node, PENDING).drop();
    }
    return;
  }
  const { kind, members, name } = jestFnCall;
  if (kind.kind !== JestFnKindTag.General) return;
  const kind2 = kind.value;
  const hasNoFunction =
    ctx.runner === Runner.Bun ? Arguments.of(callExpr.args(), ctx.runner).callback === null : callExpr.args().getLen(Expr) < 2;
  if (kind2 === JestGeneralFnKind.Test && hasNoFunction && members.all().every(x => x.isNameUnequal("todo") && x.isNameUnequal("todoIf"))) {
    ctx.withReport(node, MISSING_FUNCTION).drop();
    return;
  }
  if (startsWithText(name, "x") || members.all().some(x => x.isNameEqual("skip"))) {
    const gone = pinned(
      ctx
        .withReport(callee, kind2 === JestGeneralFnKind.Describe ? DISABLED_SUITE : DISABLED_TEST)
        .helpString(startsWithText(name, "x") ? "Remove x prefix" : "Remove the appending `.skip`"),
    );
    gone.drop();
  }
}

const NAME_AND_CALLBACK: Message = Message.new("", "Describe requires name and callback arguments");

const SECOND_ARGUMENT_MUST_BE_FUNCTION: Message = Message.new("", "Second argument must be a function");

const NO_ASYNC_DESCRIBE_CALLBACK: Message = Message.new("", "No async describe callback");

const UNEXPECTED_DESCRIBE_ARGUMENT: Message = Message.new("", "Unexpected argument(s) in describe callback");

const UNEXPECTED_RETURN_IN_DESCRIBE: Message = Message.new("", "Unexpected return statement in describe callback");

/**
 * In Vitest and Bun the callback can be `async`, and options can come before it. Bun also awaits the callback's
 * result, accepts options after it, and doesn't need a title.
 */
export function validDescribeCallbackRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const isForVitest = ctx.runner === Runner.Vitest;
  const isForBun = ctx.runner === Runner.Bun;
  const node = possibleJestNode.node;
  const callExpr = node.asCall();
  if (callExpr === null) return;
  const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  if (!equalsJestFnKind(jestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe })) return;
  const callee = callExpr.callee();
  const arguments_ = callExpr.args();
  // `describe.todo("title")`
  if (arguments_.getLen(Expr) === 1) {
    const tag = callee.tag();
    if ((tag === ExprTag.Dot || tag === ExprTag.Index) && (isVitest(ctx.file, ctx.runner) || isForBun)) {
      const it = staticPropertyName(callee);
      if (it === null || it.is("todo") || (isForBun && it.is("skip"))) return;
    }
  }
  const parsedArguments = Arguments.of(arguments_, ctx.runner);
  const second = parsedArguments.callback;
  if (second === null) {
    const expr = arguments_.first(Expr);
    ctx.withReport(expr !== null ? expr.outerSpan() : node.span(), NAME_AND_CALLBACK).drop();
    return;
  }
  const third = arguments_.get(2, Expr);
  let callback: Expr;
  done: {
    if (third !== null) {
      if (isForVitest) {
        const fn = second.asFn();
        const func = fn !== null && !second.isParenthesized() ? fn : null;
        if (func === null) {
          const fn = third.asFn();
          const func2 = fn !== null && !third.isParenthesized() ? fn : null;
          if (func2 !== null) {
            callback = third;
            break done;
          }
        }
      }
    }
    callback = second;
  }
  const func = callback.asFn();
  if (!(func !== null && !callback.isParenthesized())) {
    // We can't tell what an identifier refers to.
    if (!isForBun || !parsedArguments.canHaveCallback()) ctx.withReport(callback.outerSpan(), SECOND_ARGUMENT_MUST_BE_FUNCTION).drop();
    return;
  }
  if (func.isAsync() && !isForVitest && !isForBun) ctx.withReport(callback, NO_ASYNC_DESCRIBE_CALLBACK).drop();
  const isParameterized = jestFnCall.members.all().some(x => x.isNameEqual("each") || x.isNameEqual("for"));
  if (!isParameterized && !func.params().isEmpty(Param)) ctx.withReport(callback, UNEXPECTED_DESCRIBE_ARGUMENT).drop();
  if (isForBun) return;
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    if (body2.tag() === ExprTag.Call && !body2.isParenthesized() && !body2.isChainRoot()) {
      ctx.withReport(body2, UNEXPECTED_RETURN_IN_DESCRIBE).drop();
      return;
    }
  }
  if (body.kind === FnBodyKind.Block) {
    const statements = body.value;
    const returnStmt = statements.find(Stmt, statement => statement.tag() === StmtTag.Return);
    if (returnStmt !== null) ctx.withReport(returnStmt, UNEXPECTED_RETURN_IN_DESCRIBE).drop();
  }
}

const TITLE_MUST_BE_STRING: Message = Message.new("", "Title must be a string");

const EMPTY_TITLE: Message = Message.new("", "Should not have an empty title");

const DUPLICATE_PREFIX: Message = Message.new("", "Should not have duplicate prefix");

const ACCIDENTAL_SPACE: Message = Message.new("", "Should not have leading or trailing spaces");

const DISALLOWED_WORD: Message = Message.new("", "{{word}} is not allowed in test title");

/** For a `mustMatch` or `mustNotMatch` that's configured with its own message. */
const CONFIGURED: Message = Message.new("", "{{message}}");

const MUST_MATCH: Message = Message.new("", "{{name}} should match {{pattern}}");

const MUST_NOT_MATCH: Message = Message.new("", "{{name}} should not match {{pattern}}");

class CompiledMatcherAndMessage implements Value {
  constructor(
    readonly regex: Pinned<Regex>,
    /** The pattern as oxlint prints it. */
    readonly rawPattern: string,
    readonly message: string | null,
  ) {}
}

export class ValidTitleConfig implements Value {
  constructor(
    public ignoreTypeOfTestName: boolean,
    readonly ignoreTypeOfDescribeName: boolean,
    readonly allowArguments: boolean,
    readonly disallowedWordsReg: Pinned<Regex> | null,
    readonly ignoreSpaces: boolean,
    readonly mustNotMatchPatterns: [CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null],
    readonly mustMatchPatterns: [CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null],
  ) {}

  /** `runner` matters because in Bun a `describe` title can also be a function, a class or a number. */
  static new(options: Lasting<Json[]>, runner: Runner): ValidTitleConfig {
    const config = optionsObject(options, 0);
    const disallowedWords = pinned(objectStrings(config, "disallowedWords"));
    let disallowedWordsReg: Pinned<Regex> | null | undefined;
    if (disallowedWords.length !== 0) {
      const pattern = pinned(Buf.ofText("\\b(?:"));
      const all = disallowedWords.all();
      for (let i = 0; i < all.length; i++) {
        const word = all[i];
        if (i > 0) pattern.push(ch("|"));
        escapeRegExp(bytesNear(word), pattern);
      }
      pattern.addShort(0x625c29n, 3);
      disallowedWordsReg = orNull(() => Regex.fromBytes(pattern.bytes(), letters("iu")), ThrownValidatorSyntaxError);
    } else {
      disallowedWordsReg = undefined;
    }
    return new ValidTitleConfig(
      /* ignoreTypeOfTestName */ objectBoolOr(config, "ignoreTypeOfTestName", false),
      /* ignoreTypeOfDescribeName */ objectBoolOr(config, "ignoreTypeOfDescribeName", runner === Runner.Bun),
      /* allowArguments */ objectBoolOr(config, "allowArguments", false),
      disallowedWordsReg !== undefined ? disallowedWordsReg : null,
      /* ignoreSpaces */ objectBoolOr(config, "ignoreSpaces", false),
      /* mustNotMatchPatterns */ compileMatcherPatterns(objectGet(config, "mustNotMatch"), runner),
      /* mustMatchPatterns */ compileMatcherPatterns(objectGet(config, "mustMatch"), runner),
    );
  }

  run(this: Pinned<ValidTitleConfig>, possibleJestFnNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
    const call = possibleJestFnNode.node.asCall();
    const arg = call !== null ? Arguments.of(call.args(), ctx.runner).title : null;
    if (arg === null) return;
    const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestFnNode);
    if (jestFnCall === null) return;
    const kind = jestFnCall.kind;
    let needReportName: boolean;
    if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Test) {
      needReportName = !this.ignoreTypeOfTestName;
    } else if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Describe) {
      const json = jsonGet(astSettings(ctx.file), letters("vitest"));
      const settings = json !== null ? jsonGet(json, letters("typecheck")) : null;
      if ((settings !== null ? jsonAsBool(settings) : null) === true && ctx.runner !== Runner.Bun) return;
      needReportName = !this.ignoreTypeOfDescribeName;
    } else {
      return;
    }
    if (
      (jestFnCall.members.length > 0 && jestFnCall.members.room[0].isNameEqual("extend")) ||
      (this.allowArguments && arg.tag() === ExprTag.Ident && !arg.isParenthesized())
    )
      return;
    const argKind = arg.kind();
    let title: [Bytes, Span] | null;
    matched: {
      if (arg.isParenthesized()) {
        title = null;
        break matched;
      }
      switch (argKind.kind) {
        case ExprKindTag.String:
          title = [argKind.value.bytes(), arg.span()];
          break matched;
        case ExprKindTag.Template: {
          const template = argKind.value;
          // The value of a template with substitutions isn't known statically.
          const quasi = template.asStatic();
          if (quasi !== null) title = [quasi.bytes(), arg.span()];
          else return;
          break matched;
        }
        case ExprKindTag.TaggedTemplate: {
          const taggedTemplate = argKind.value;
          if (isStringRawMemberExpression(taggedTemplate.callee())) {
            // String.raw`foo`: the title is the raw text.
            const it = taggedTemplate.template();
            const exprKind: [ExprKind, Span] | null = it !== null ? [it.kind(), it.span()] : null;
            if (exprKind === null || exprKind[0].kind !== ExprKindTag.Template) return;
            const quasi = getValueOfExprKind(exprKind[0]);
            const span = exprKind[1];
            if (!quasi.getExprs().isEmpty(Expr)) return;
            title = [quasi.raw(0), span];
            break matched;
          }
          break;
        }
        case ExprKindTag.Binary:
          if (doesBinaryExpressionContainStringNode(arg)) return;
          break;
      }
      title = null;
    }
    if (title !== null) {
      const [title2, span] = title;
      this.validateTitle(title2, span, jestFnCall.name, ctx);
      return;
    }
    if (title === null && needReportName) ctx.withReport(arg.outerSpan(), TITLE_MUST_BE_STRING).drop();
  }

  validateTitle(this: Pinned<ValidTitleConfig>, title: Bytes, span: Span, name: Bytes, ctx: Ctx): void {
    if (title.length === 0) {
      ctx.withReport(span, EMPTY_TITLE).drop();
      return;
    }
    const disallowedWordsReg = this.disallowedWordsReg;
    if (disallowedWordsReg !== null) {
      const matched = disallowedWordsReg.find(title);
      if (matched !== null) {
        ctx.withReport(span, DISALLOWED_WORD).data("word", matched.asBytes()).drop();
        return;
      }
    }
    // The fixes keep the raw source text, escapes included. They don't remove whitespace or a prefix that's
    // written with escapes.
    const innerSpan = span.shrink(1, 1);
    const rawText = slice(ctx.file, innerSpan);
    if (!this.ignoreSpaces && trimUnicodeWhitespace(title).length !== title.length) {
      const report = pinned(ctx.withReport(span, ACCIDENTAL_SPACE));
      let reportLives = true;
      try {
        if (canTrimRawTitle(title, rawText) && ctx.canChangeTitles()) {
          reportLives = false;
          report.fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, innerSpan, trimUnicodeWhitespace(rawText))).drop();
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
    let count = 0;
    for (const item of name) {
      if (!(item === 102 || item === 120)) break;
      count++;
    }
    const unPrefixedName = count <= name.length ? cut(name, count) : NOTHING;
    const rest = stripPrefixBytes(title, unPrefixedName);
    if (rest !== null && (rest.length === 0 || (rest.length > 0 && rest[0] === 32))) {
      const report = pinned(ctx.withReport(span, DUPLICATE_PREFIX));
      let reportLives = true;
      try {
        const f = (text: Bytes): Bytes | null => {
          const rest = stripPrefixBytes(text, unPrefixedName);
          if (rest === null) return null;
          return stripPrefix(rest, " ");
        };
        const unprefixedRaw = f(rawText);
        if (unprefixedRaw !== null) {
          const f2 = (text: Bytes): Bytes | null => {
            const rest = stripPrefixBytes(text, unPrefixedName);
            if (rest === null) return null;
            return stripPrefix(rest, " ");
          };
          const unprefixedCooked = f2(title);
          if (unprefixedCooked !== null && canTrimRawTitle(unprefixedCooked, unprefixedRaw) && ctx.canChangeTitles()) {
            reportLives = false;
            report.fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, innerSpan, trimUnicodeWhitespace(unprefixedRaw))).drop();
          }
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const all: Lasting<string[]> = ["describe", "it", "test"];
    const jestFnName = positionFrom(0, 3, i => isText(unPrefixedName, all[i]));
    if (jestFnName === null) return;
    const checks: [
      [[CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null], boolean, Message],
      [[CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null], boolean, Message],
    ] = [
      [this.mustMatchPatterns, true, MUST_MATCH],
      [this.mustNotMatchPatterns, false, MUST_NOT_MATCH],
    ];
    const compiledMatcherAndMessages: Lasting<
      [[CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null], boolean, Message][]
    > = [checks[0], checks[1]];
    for (const [patterns, mustMatch, defaultMessage] of compiledMatcherAndMessages) {
      const compiledMatcherAndMessages2: Lasting<(CompiledMatcherAndMessage | null)[]> = [patterns[0], patterns[1], patterns[2]];
      const matcher = jestFnName < 3 ? compiledMatcherAndMessages2[jestFnName] : undefined;
      if (!(matcher !== undefined && matcher !== null)) continue;
      if (matcher.regex.test(title) === mustMatch) continue;
      const message = matcher.message;
      if (message !== null) ctx.withReport(span, CONFIGURED).data("message", message).drop();
      else ctx.withReport(span, defaultMessage).data("name", unPrefixedName).data("pattern", matcher.rawPattern).drop();
    }
  }
}

/** `pattern` is `/pattern/flags` or a bare pattern. oxlint ignores the flags. For `bun:test` the `i` flag works. */
function compileMatcherPattern(pattern: Json, message: Json | null, runner: Runner): CompiledMatcherAndMessage | null {
  const str = jsonAsStr(pattern);
  if (str === null) return null;
  if (!isUtf8(str)) return null;
  const pattern2 = latin1(str);
  const rest = stripPrefixOfText(pattern2, utf8Of(ch("/")));
  let literal: [string, string] | null;
  if (rest !== null) {
    const f = (it: string): [string, string] | null => {
      const at = immutableLastIndexOfChar(bytesNear(it), ch("/"));
      if (at === null) return null;
      return splitAtChecked(it, at);
    };
    literal = f(rest);
  } else {
    literal = null;
  }
  let ignoresCase: boolean;
  let rawPattern: string;
  if (runner === Runner.Jest || runner === Runner.Vitest) {
    ignoresCase = false;
    rawPattern = literal !== null ? literal[0] : `(?u)${pattern2}`;
  } else {
    ignoresCase = literal !== null && containsChar(bytesNear(literal[1]), ch("i"));
    rawPattern = pattern2;
  }
  const regex = rustRegex(literal !== null ? literal[0] : pattern2, ignoresCase);
  if (regex === null) return null;
  const bytes = message !== null ? jsonAsStr(message) : null;
  const x = bytes !== null ? (isUtf8(bytes) ? latin1(bytes) : null) : null;
  return new CompiledMatcherAndMessage(regex, rawPattern, x);
}

/** `["/pattern/", "message"]`, `"/pattern/"` or `{ "describe": "/pattern/" }` */
function compileMatcherPatterns(
  matcherPatterns: Json | null,
  runner: Runner,
): [CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null, CompiledMatcherAndMessage | null] {
  if (matcherPatterns !== null && matcherPatterns.kind === JsonKind.Array) {
    const value = matcherPatterns.value;
    const pattern = value.length > 0 ? value.room[0] : null;
    const message: Json | null = 1 < value.length ? value.room[1] : null;
    const f = (given: true): CompiledMatcherAndMessage | null => {
      if (pattern === null) return null;
      return compileMatcherPattern(pattern, message, runner);
    };
    const compiledMatcherAndMessage = f(true);
    const f2 = (given: true): CompiledMatcherAndMessage | null => {
      if (pattern === null) return null;
      return compileMatcherPattern(pattern, message, runner);
    };
    const f22 = f2(true);
    const f3 = (given: true): CompiledMatcherAndMessage | null => {
      if (pattern === null) return null;
      return compileMatcherPattern(pattern, message, runner);
    };
    return [compiledMatcherAndMessage, f22, f3(true)];
  }
  if (matcherPatterns !== null && matcherPatterns.kind === JsonKind.Object) {
    const f = (key: string): CompiledMatcherAndMessage | null => {
      if (matcherPatterns === null) return null;
      const pattern = jsonGet(matcherPatterns, bytesNear(key));
      if (pattern === null) return null;
      return compileMatcherPattern(pattern, null, runner);
    };
    const compiledMatcherAndMessage = f("describe");
    const f2 = (key: string): CompiledMatcherAndMessage | null => {
      if (matcherPatterns === null) return null;
      const pattern = jsonGet(matcherPatterns, bytesNear(key));
      if (pattern === null) return null;
      return compileMatcherPattern(pattern, null, runner);
    };
    const f22 = f2("it");
    const f3 = (key: string): CompiledMatcherAndMessage | null => {
      if (matcherPatterns === null) return null;
      const pattern = jsonGet(matcherPatterns, bytesNear(key));
      if (pattern === null) return null;
      return compileMatcherPattern(pattern, null, runner);
    };
    return [compiledMatcherAndMessage, f22, f3("test")];
  }
  const message: Json | null = null as Json | null;
  const f = (given: true): CompiledMatcherAndMessage | null => {
    if (matcherPatterns === null) return null;
    return compileMatcherPattern(matcherPatterns, message, runner);
  };
  const compiledMatcherAndMessage = f(true);
  const f2 = (given: true): CompiledMatcherAndMessage | null => {
    if (matcherPatterns === null) return null;
    return compileMatcherPattern(matcherPatterns, message, runner);
  };
  const f22 = f2(true);
  const f3 = (given: true): CompiledMatcherAndMessage | null => {
    if (matcherPatterns === null) return null;
    return compileMatcherPattern(matcherPatterns, message, runner);
  };
  return [compiledMatcherAndMessage, f22, f3(true)];
}

/** True if `raw` has as much leading and trailing whitespace as `cooked`. */
function canTrimRawTitle(cooked: Bytes, raw: Bytes): boolean {
  const withoutStart = trimUnicodeWhitespaceStart(cooked).length;
  const withoutStart2 = trimUnicodeWhitespaceStart(raw).length;
  return (
    Math.max(cooked.length - withoutStart, 0) === Math.max(raw.length - withoutStart2, 0) &&
    Math.max(withoutStart - trimUnicodeWhitespace(cooked).length, 0) === Math.max(withoutStart2 - trimUnicodeWhitespace(raw).length, 0)
  );
}

/** Matches `String.raw` on the global `String`. */
function isStringRawMemberExpression(expr: Expr): boolean {
  const member = getMemberExpr(expr);
  if (member === null) return false;
  if (staticPropertyName(member)?.is("raw") !== true) return false;
  const memberObject = member.object();
  const it = memberObject !== null ? getInnerExpression(memberObject) : null;
  return it !== null && it.isIdent("String") && it.symbol() === null;
}

/** True if any operand of `a + b + c` is a string or a template. */
function doesBinaryExpressionContainStringNode(expr: Expr): boolean {
  let at = expr;
  for (;;) {
    const kind = at.kind();
    if (kind.kind !== ExprKindTag.Binary) break;
    const { op, left, right } = kind;
    if (!!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma)) break;
    if (at.isParenthesized()) break;
    const tag = left.tag();
    if ((tag === ExprTag.String || tag === ExprTag.Template) && !left.isParenthesized()) return true;
    const rightTag = right.tag();
    if ((rightTag === ExprTag.String || rightTag === ExprTag.Template) && !right.isParenthesized()) return true;
    at = left;
  }
  return false;
}

const CONSISTENT_METHOD: Message = Message.new("", "Enforce `test` and `it` usage conventions");

export class ConsistentTestItConfig implements Value {
  constructor(
    readonly withinDescribe: string,
    readonly fn: string,
  ) {}

  static new(options: Lasting<Json[]>): ConsistentTestItConfig {
    const config = optionsObject(options, 0);
    // Invalid options fall back to the defaults, except that an unset `withinDescribe` still follows `fn`.
    const key = "withinDescribe";
    const configStr = objectStr(config, key);
    const withinDescribe: string | null | undefined =
      configStr !== null && configStr === "it"
        ? "it"
        : configStr !== null && configStr === "test"
          ? "test"
          : objectHas(config, key)
            ? undefined
            : null;
    const key2 = "fn";
    const str2 = objectStr(config, key2);
    const fn: string | null | undefined =
      str2 !== null && str2 === "it" ? "it" : str2 !== null && str2 === "test" ? "test" : objectHas(config, key2) ? undefined : null;
    if (withinDescribe !== undefined && withinDescribe === null && fn === undefined) return new ConsistentTestItConfig("test", "test");
    if (withinDescribe === undefined || fn === undefined) return new ConsistentTestItConfig("it", "test");
    if (!(withinDescribe !== undefined && fn !== undefined)) unreachable();
    return new ConsistentTestItConfig(withinDescribe ?? fn ?? "it", fn ?? "test");
  }

  runOnce(ctx: Ctx): void {
    // The enclosing `describe` calls.
    const describeStack = pinned(new Vec<Span>());
    const runner = ctx.runner;
    const it = possibleJestNodes(ctx.file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
      const node = possibleJestNode.node;
      while (describeStack.length > 0 && !describeStack.room[describeStack.length - 1].contains(node.span())) {
        if (describeStack.length > 0) describeStack.pop();
      }
      const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
      if (jestFnCall === null) continue;
      const preferred = describeStack.length === 0 ? this.fn : this.withinDescribe;
      const kind = jestFnCall.kind;
      if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Describe) {
        describeStack.push(node.span());
      } else if (
        kind.kind === JestFnKindTag.General &&
        kind.value === JestGeneralFnKind.Test &&
        !endsWithText(jestFnCall.name, preferred)
      ) {
        const ident = getTestName(node);
        if (ident !== null) {
          const report = pinned(
            ctx
              .withReport(ident, CONSISTENT_METHOD)
              .data("preferred_method", preferred)
              .data("other_method", preferred === "test" ? "it" : "test")
              .data("within", describeStack.length === 0 ? "" : " within describe"),
          );
          let reportLives = true;
          try {
            const prefix = jestFnCall.name.length > 0 && jestFnCall.name[0] === ch("x") ? "x" : "";
            if (!ctx.canWrite(bytesNear([prefix, preferred].join("")), ident)) continue;
            reportLives = false;
            const gone = pinned(
              report.fix((fixer: File): Pinned<Fix> => {
                if (ident.isIdent("fit")) return pinned(fixerReplace(fixer, ident, "test.only"));
                const prefix =
                  jestFnCall.name.length > 0 && jestFnCall.name[0] === ch("x")
                    ? "x"
                    : jestFnCall.name.length > 0 && jestFnCall.name[0] === ch("f")
                      ? "f"
                      : "";
                return pinned(fixerReplace(fixer, ident, [prefix, preferred].join("")));
              }),
            );
            gone.drop();
          } finally {
            if (reportLives) report.drop();
          }
        }
      }
    }
  }
}

/** The identifier at the start of the chain. `it["only"]()` has none. */
function getTestName(callExpr: Expr): Expr | null {
  let at = callExpr;
  for (;;) {
    const kind = at.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return at;
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!at.isPrivateMember() && !obj.isParenthesized()) {
          expr = obj;
          break;
        }
        return null;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        expr = getInnerExpression(call.callee());
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        expr = getInnerExpression(call.callee());
        break;
      }
      default:
        return null;
    }
    at = expr;
  }
}

const EXCEEDED_MAX_DEPTH: Message = Message.new("", "Enforces a maximum depth to nested describe calls.");

export function maxNestedDescribeRunOnce(max: u32, ctx: Ctx): void {
  const activeDescribes = pinned(new Vec<Span>());
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    if (!isTypeOfJestFnCall(ctx.file, possibleJestNode, [{ kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe }])) continue;
    const span = possibleJestNode.node.span();
    while (activeDescribes.length > 0 && !activeDescribes.room[activeDescribes.length - 1].contains(span)) {
      if (activeDescribes.length > 0) activeDescribes.pop();
    }
    activeDescribes.push(span);
    if (activeDescribes.length > max) {
      ctx.withReport(span, EXCEEDED_MAX_DEPTH).data("current", String(activeDescribes.length)).data("max", String(max)).drop();
    }
  }
}

const NO_COMMENTED_OUT_TESTS: Message = Message.new("", "Some tests appear to be inside comments.");

/** Strips the leading bytes of `rest` that match `isSkipped`. */
function skip(rest: Bytes, isSkipped: (a: u8) => boolean): Bytes {
  "use inline";
  let count = 0;
  for (const item of rest) {
    if (!isSkipped(item)) break;
    count++;
  }
  return count <= rest.length ? cut(rest, count) : NOTHING;
}

function stripKeyword(rest: Bytes): Bytes | null {
  let found: Bytes | null = null;
  for (const item of ["describe", "test", "it"] as const) {
    const prefix = stripPrefix(rest, item);
    if (prefix !== null) {
      found = prefix;
      break;
    }
  }
  return found;
}

/**
 * True if `line` starts with `it(`, `xdescribe.only (`, `test["skip"](` or similar. `line` runs to the end of the
 * comment.
 */
function startsWithTest(line: Bytes): boolean {
  let prefixed: Bytes | null;
  if (line.length > 0 && (line[0] === ch("x") || line[0] === ch("f"))) {
    const rest = cut(line, 1);
    prefixed = stripKeyword(rest);
  } else {
    prefixed = null;
  }
  const rest = prefixed ?? stripKeyword(line);
  if (rest === null) return false;
  let rest2: Bytes;
  if (rest.length > 0 && rest[0] === ch(".")) {
    const method = cut(rest, 1);
    const after = skip(method, isRegexpWordByte);
    if (after.length < method.length) rest2 = after;
    else return false;
  } else if (rest.length > 0 && rest[0] === ch("[")) {
    const quoted = cut(rest, 1);
    if (!(quoted.length > 0 && (quoted[0] === 39 || quoted[0] === 34))) return false;
    const quote = quoted[0];
    const method = cut(quoted, 1);
    const methodSkip = skip(method, isRegexpWordByte);
    done3: {
      if (methodSkip.length >= 2 && methodSkip[1] === ch("]")) {
        const end = methodSkip[0];
        const after = cut(methodSkip, 2);
        if (end === quote && after.length + 2 < method.length) {
          rest2 = after;
          break done3;
        }
      }
      // `item`, `testSomething`
      return false;
    }
  } else {
    if (rest.length > 0) {
      const byte = rest[0];
      if (isRegexpWordByte(byte) || byte === ch("$")) return false;
    }
    rest2 = rest;
  }
  const all = skip(rest2, it => isAsciiBlank(it));
  return all.length > 0 && all[0] === ch("(");
}

function isCommentedOutTest(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    const line = skip(rest, it => {
      if (it === 32 || it === 9 || it === 13) return true;
      return false;
    });
    if (startsWithTest(line)) return true;
    const index = indexOfCharUsize(line, 10);
    let bytes: Bytes | null;
    if (index !== null) {
      const from = index + 1;
      bytes = from <= line.length ? cut(line, from) : null;
    } else {
      bytes = null;
    }
    if (bytes !== null) rest = bytes;
    else return false;
  }
}

export function noCommentedOutTestsRunOnce(ctx: Ctx): void {
  const iterator = pinned(comments(ctx.file));
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (!(containsChar(it.text(), ch("(")) && !startsWithText(it.text(), "#!"))) continue;
    if (isCommentedOutTest(it.commentValue())) ctx.withReport(it.commentValueSpan(), NO_COMMENTED_OUT_TESTS).drop();
  }
}

const NO_CONDITIONAL_IN_TEST: Message = Message.new("", "Avoid having conditionals in tests.");

export function noConditionalInTestRunOnce(ctx: Ctx): void {
  const file = ctx.file;
  const tests = testsByName(file, ctx.runner);
  if (tests.length === 0) return;
  const all = file.stmtsOf(StmtTag.If);
  const stmtsOf = file.stmtsOf(StmtTag.Switch);
  for (const item of all) {
    const node: Node = { kind: NodeKind.Stmt, value: Stmt.fromRaw(file, item) };
    const span = nodeSpan(node);
    const before = partitionPoint(tests, 0, tests.length, it => it.start <= span.start);
    const at = wrappingSub(before, 1);
    if (at < tests.length && tests[at].contains(span)) ctx.withReport(span, NO_CONDITIONAL_IN_TEST).drop();
  }
  for (const item of stmtsOf) {
    const node: Node = { kind: NodeKind.Stmt, value: Stmt.fromRaw(file, item) };
    const span = nodeSpan(node);
    const before = partitionPoint(tests, 0, tests.length, it => it.start <= span.start);
    const at = wrappingSub(before, 1);
    if (at < tests.length && tests[at].contains(span)) ctx.withReport(span, NO_CONDITIONAL_IN_TEST).drop();
  }
  for (const item of file.exprsOf(ExprTag.Cond)) {
    const node: Node = { kind: NodeKind.Expr, value: groupedExpr(file, item) };
    const span = nodeSpan(node);
    const before = partitionPoint(tests, 0, tests.length, it => it.start <= span.start);
    const at = wrappingSub(before, 1);
    if (at < tests.length && tests[at].contains(span)) ctx.withReport(span, NO_CONDITIONAL_IN_TEST).drop();
  }
  for (const item of file.exprsOf(ExprTag.Binary)) {
    const it = groupedExpr(file, item);
    const binaryOp = it.binaryOp();
    if (!(binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish))) continue;
    const node: Node = { kind: NodeKind.Expr, value: it };
    const span = nodeSpan(node);
    const before = partitionPoint(tests, 0, tests.length, it => it.start <= span.start);
    const at = wrappingSub(before, 1);
    if (at < tests.length && tests[at].contains(span)) ctx.withReport(span, NO_CONDITIONAL_IN_TEST).drop();
  }
}

const DESCRIBE_REPEAT: Message = Message.new("", "Describe block title is used multiple times in the same describe block.");

const TEST_REPEAT: Message = Message.new("", "Test title is used multiple times in the same describe block.");

class Titled implements Value {
  constructor(
    readonly possibleJestNode: Pinned<PossibleJestNode>,
    /** The title argument. */
    readonly argument: Expr,
    readonly isDescribe: boolean,
    /** A number identifying the enclosing block. Blocks that oxc visits later get larger numbers. */
    readonly parent: u32,
  ) {}
}

/** The call's title argument and its string value. */
function titleOf(node: Expr, runner: Runner): [Expr, Name] | null {
  const call = node.asCall();
  if (call === null) return null;
  const title = Arguments.of(call.args(), runner).title;
  if (!(title !== null && !title.isParenthesized())) return null;
  const name = staticString(title);
  if (name === null) return null;
  return [title, name];
}

export function noIdenticalTitleRunOnce(ctx: Ctx): void {
  // Titles shared by more than one call. Most files have none.
  const titles = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  const repeated = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const expr = titleOf(PossibleJestNode.of(ctx.file, runner, originals, call).node, ctx.runner);
    if (expr === null) continue;
    const title = expr[1];
    if (!titles.insert(title)) repeated.insert(title);
  }
  if (repeated.all.length === 0) return;
  const blocks = pinned(AncestorMemo.default<u32>());
  const titleToCalls = pinned(HashMap.default2<Name, Pinned<Vec<Titled>>, typeof OfNameName>(OfNameName));
  const runner2 = ctx.runner;
  const it2 = possibleJestNodes(ctx.file, runner2);
  const bytess2: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it2 !== null ? [it2.originals.all(), it2.calls.all()] : [[], []];
  const [originals2, calls2] = bytess2;
  for (const item of calls2) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner2, originals2, item);
    const node = possibleJestNode.node;
    const expr = titleOf(node, ctx.runner);
    if (expr === null) continue;
    const expr2: [Expr, Name] | null = repeated.has(expr[1]) ? expr : null;
    if (expr2 === null) continue;
    const [argument, title] = expr2;
    const result = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    if (result === null) continue;
    const kind = result.kind;
    let isDescribe: boolean;
    if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Describe) isDescribe = true;
    else if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Test) isDescribe = false;
    else continue;
    // In Bun, `test.if(a)("b", ..)` and `test.if(!a)("b", ..)` are one test.
    if (
      result.members.all().some(x => {
        const name = x.getName();
        return name !== null && (isText(name, "each") || (ctx.runner === Runner.Bun && (isText(name, "if") || endsWithText(name, "If"))));
      })
    ) {
      continue;
    }
    // oxlint's `get_closest_block`.
    const parent = blocks.findMaybeU32({ kind: NodeKind.Expr, value: node }, (child: Node, parent2: Node): u32 | null => {
      if (parent2.kind === NodeKind.Stmt) {
        const statement = parent2.value;
        return statement.tag() === StmtTag.Block ? (statement.span().start + 1) >>> 0 : null;
      }
      if (parent2.kind === NodeKind.Func) {
        const func = parent2.value;
        if (nodeAsStmt(child) !== null && func.kind() !== FnKind.StaticBlock) {
          const bodySpan = func.bodySpan();
          return bodySpan !== null ? (bodySpan.start + 1) >>> 0 : null;
        }
      }
      return null;
    });
    const titled: Titled = new Titled(possibleJestNode, argument, isDescribe, parent ?? 0);
    const titleds = titleToCalls.getOrInsertWith(title, () => new Vec<Titled>(64));
    titleds.push(titled);
  }
  // oxlint sorts the calls that share a title by block and compares each with the previous one, so a
  // `describe('a')` between `it('a')` and `test('a')` hides that those two repeat. The sort starts from oxlint's
  // list order and isn't stable above 20 elements. Running the same sort on elements of the same size in the same
  // order gives the same result.
  let order: OxlintOrder | null = null as OxlintOrder | null;
  const all = titleToCalls.rows.values.all();
  const iterator: Pinned<ValuesMut<Name, Pinned<Vec<Titled>>, Pinned<Vec<Titled>>>> = new ValuesMut<
    Name,
    Pinned<Vec<Titled>>,
    Pinned<Vec<Titled>>
  >(all);
  const first = (it: Pinned<Vec<Titled>>): u32 | null => (it.length > 0 ? it.room[0].argument.span().start : null);
  const vec = pinned(new Vec<Pinned<Vec<Titled>>>());
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    const item = left[0];
    if (item.length <= 1) continue;
    vec.push(item);
  }
  sortSliceUnstableByKey<Pinned<Vec<Titled>>, u32 | null>(vec.all(), first, optionU32Cmp);
  for (const calls of vec.all()) {
    if (order === null) order = OxlintOrder.new(ctx.file);
    sortSliceByCachedKey(calls.all(), it => order!.key(it.possibleJestNode), boolAndU32AndU32AndU32CmpOrd2);
    const titleds = calls.all();
    const kindAndSpans = mappedList<Titled, [Span, boolean, u32]>(titleds, item => [item.argument.span(), item.isDescribe, item.parent]);
    sortPart(kindAndSpans.room, 0, kindAndSpans.length, (x, y) => {
      return orderOf(x[2], y[2]);
    });
    const spans = kindAndSpans.all();
    const kindAndSpansSpans = kindAndSpans.all();
    const count = Math.min(spans.length, kindAndSpansSpans.length - 1);
    for (let i = 0; i < count; i++) {
      const kindAndSpansSpan = kindAndSpansSpans[1 + i];
      const previous = spans[i];
      const [span, isDescribe, parent] = kindAndSpansSpan;
      if (isDescribe === previous[1] && parent === previous[2]) ctx.withReport(span, isDescribe ? DESCRIBE_REPEAT : TEST_REPEAT).drop();
    }
  }
}

const NO_TEST_PREFIXES: Message = Message.new("", "Use `{{preferred_node_name}}` instead.");

export function noTestPrefixesRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const callee = possibleJestNode.node.callee();
  if (callee === null) return;
  const noTestPrefixesCall = parseNoTestPrefixesCall(possibleJestNode, ctx);
  if (noTestPrefixesCall === null) return;
  const [name, memberNames] = noTestPrefixesCall;
  let preferredModifier: string;
  if (name.length > 0 && name[0] === ch("f")) preferredModifier = "only";
  else if (name.length > 0 && name[0] === ch("x")) preferredModifier = "skip";
  else return;
  const jestFnKind = jestFnKindFrom(name);
  if (!(
    jestFnKind.kind === JestFnKindTag.General &&
    (jestFnKind.value === JestGeneralFnKind.Describe || jestFnKind.value === JestGeneralFnKind.Test)
  ))
    return;
  const kind = callee.kind();
  const span =
    kind.kind === ExprKindTag.TaggedTemplate && !callee.isParenthesized()
      ? kind.value.callee().outerSpan()
      : kind.kind === ExprKindTag.Call && !callee.isParenthesized()
        ? kind.value.callee().outerSpan()
        : callee.outerSpan();
  const preferredNodeName = pinned(concat(1 <= name.length ? cut(name, 1) : NOTHING, letters("."), bytesNear(preferredModifier)));
  for (const memberName of memberNames.all()) {
    preferredNodeName.push(ch("."));
    preferredNodeName.add(memberName);
  }
  const report = pinned(ctx.withReport(span, NO_TEST_PREFIXES).data<Pinned<Buf>>("preferred_node_name", preferredNodeName.clone()));
  let reportLives = true;
  try {
    if (ctx.canWrite(1 <= name.length ? cut(name, 1) : NOTHING, callee)) {
      reportLives = false;
      report.fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Pinned<Buf>>(fixer, span, preferredNodeName)).drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/** Returns the function's name as its module exports it, and the member names. */
function parseNoTestPrefixesCall(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): [Bytes, Pinned<Vec<Bytes>>] | null {
  const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall !== null) {
    const all = jestFnCall.members.all();
    const vec = pinned(new Vec<Bytes>(64));
    for (const item of all) {
      const name = item.getName();
      if (name === null) continue;
      vec.push(name);
    }
    return [jestFnCall.name, vec];
  }
  // Vitest has no `xit.each`, so the parser above rejects it.
  if (!isVitest(ctx.file, ctx.runner) || isInCallOrMember(possibleJestNode.node)) return null;
  const memberNames = pinned(new Vec<Bytes>(64));
  let at = possibleJestNode.node;
  for (;;) {
    if (at.isParenthesized() && !at.eq2(possibleJestNode.node)) return null;
    const kind = at.kind();
    let expr: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const localName = kind.value;
          reversePart(memberNames.room, 0, memberNames.length);
          return [possibleJestNode.original ?? localName.bytes(), memberNames];
        }
        case ExprKindTag.Dot: {
          const { obj, name } = kind;
          if (!at.isPrivateMember()) {
            memberNames.push(name.bytes());
            expr = obj;
            break matched;
          }
          break;
        }
        case ExprKindTag.Call:
          expr = kind.value.callee();
          break matched;
        case ExprKindTag.TaggedTemplate:
          expr = kind.value.callee();
          break matched;
      }
      return null;
    }
    at = expr;
  }
}

const NO_TEST_RETURN_STATEMENT: Message = Message.new("", "Jest tests should not return a value");

const NO_TEST_RETURN_STATEMENT_IN_BUN: Message = Message.new("", "Tests should not return a value");

export function noTestReturnStatementRunOnce(ctx: Ctx): void {
  for (const item of ctx.file.stmtsOf(StmtTag.Return)) {
    const returnStmt = Stmt.fromRaw(ctx.file, item);
    const callExpr = returnedExpectCall(returnStmt);
    if (callExpr !== null && isInTestContext(returnStmt, ctx)) {
      const keyword = Span.new(returnStmt.span().start, Math.max(callExpr.span().start - 1, 0));
      if (ctx.runner === Runner.Bun) {
        ctx
          .withReport(keyword, NO_TEST_RETURN_STATEMENT_IN_BUN)
          .helpString("Use `await` for async assertions or remove the return statement.")
          .drop();
      } else {
        ctx.withReport(keyword, NO_TEST_RETURN_STATEMENT).drop();
      }
    }
  }
}

/** The `expect(a).toBe(b)` in `return expect(a).toBe(b)`. */
function returnedExpectCall(returnStmt: Stmt): Expr | null {
  const kind = returnStmt.kind();
  if (!(kind.kind === StmtKindTag.Return && kind.value !== null)) return null;
  const callExpr = kind.value;
  if (!(!callExpr.isParenthesized() && !callExpr.isChainRoot())) return null;
  const call = callExpr.asCall();
  if (call === null) return null;
  const callee = call.callee();
  const tag = callee.tag();
  const expr = (tag === ExprTag.Dot || tag === ExprTag.Index) && !callee.isParenthesized() && !callee.isChainRoot() ? callee : null;
  if (expr === null) return null;
  const memCallExpr = expr.object();
  if (memCallExpr === null) return null;
  if (!(!memCallExpr.isParenthesized() && !memCallExpr.isChainRoot())) return null;
  const memCallExprCall = memCallExpr.asCall();
  if (memCallExprCall === null) return null;
  const ident = memCallExprCall.callee();
  return ident.isIdent("expect") && !ident.isParenthesized() ? callExpr : null;
}

/** True if `argument` is an argument of an `it` or `test` call. */
function isTestCallback(argument: Expr, ctx: Ctx): boolean {
  const callNode = parentExpression(argument);
  if (callNode === null) return false;
  const call = callNode.asCall();
  return (
    call !== null &&
    !call.callee().eq2(argument) &&
    isTypeOfJestFnCall(ctx.file, PossibleJestNode.new(callNode, ctx.runner), [
      { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test },
    ])
  );
}

function isInTestContext(returnStmt: Stmt, ctx: Ctx): boolean {
  const function_ = nodeEnclosingFunction({ kind: NodeKind.Stmt, value: returnStmt });
  if (function_ === null) return false;
  const owner = function_.owner();
  if (owner.kind === NodeKind.Expr) {
    const functionNode = owner.value;
    return isTestCallback(functionNode, ctx);
  }
  if (owner.kind === NodeKind.Stmt) {
    const symbol2 = function_.getName() !== null ? function_.symbol() : null;
    if (symbol2 === null) return false;
    const all = referenceList(symbol2.file).ofVariable(symbol2.index);
    const list = referenceList(symbol2.file).all.all();
    const found = all.some(item => {
      const argument: Expr | null = new Reference(symbol2.file, list[item]).expr();
      if (argument === null) return false;
      return isTestCallback(argument, ctx);
    });
    return found;
  }
  return false;
}

const USE_PREFER_EACH: Message = Message.new("", "Enforce using `each` rather than manual loops");

export function shouldRun(file: File): boolean {
  "use inline";
  return mentionsJestMethod(file) && file.hasStmts_3([StmtTag.For, StmtTag.ForIn, StmtTag.ForOf]);
}

export function preferEachRunOnce(ctx: Ctx): void {
  const file = ctx.file;
  // `loops` caches a node's enclosing loop, if there's no call in between. `tests` caches whether a node is
  // inside a call to `it.each` or similar.
  const loops = pinned(AncestorMemo.default<Stmt | null, Stmt | null | undefined>());
  const tests = pinned(AncestorMemo.default<true>());
  // The calls to report, each with its loop.
  const found = pinned(new Vec<[Stmt, Expr, string]>());
  forEachCallNamedLike(file, [JestGeneralFnKind.Test, JestGeneralFnKind.Describe, JestGeneralFnKind.Hook], node => {
    const enclosingLoop = loops.find_2({ kind: NodeKind.Expr, value: node }, (given, parent) => {
      if (parent.kind === NodeKind.Expr) return parent.value.tag() === ExprTag.Call ? null : undefined;
      if (parent.kind === NodeKind.Stmt) {
        const it = parent.value;
        const tag = it.tag();
        return tag === StmtTag.For || tag === StmtTag.ForIn || tag === StmtTag.ForOf ? it : undefined;
      }
      return undefined;
    });
    if (!(enclosingLoop !== undefined && enclosingLoop !== null)) return;
    const parsedJestFnCall = parseJestFnCall(file, PossibleJestNode.new(node, ctx.runner));
    const jestFnKind: JestFnKind | null = parsedJestFnCall !== null ? parsedJestFnCallKind(parsedJestFnCall) : null;
    if (jestFnKind !== null && jestFnKind.kind === JestFnKindTag.General && jestFnKind.value === JestGeneralFnKind.Test) {
      found.push([enclosingLoop, node, "it"]);
      return;
    }
    if (
      jestFnKind !== null &&
      jestFnKind.kind === JestFnKindTag.General &&
      (jestFnKind.value === JestGeneralFnKind.Describe || jestFnKind.value === JestGeneralFnKind.Hook)
    ) {
      found.push([enclosingLoop, node, "describe"]);
      return;
    }
  });
  sortSliceUnstableByKey<[Stmt, Expr, string], u32>(found.all(), it => it[0].span().start, u32Cmp);
  // Each loop is reported once, for its first call.
  for (const calls of chunkByList(found.all(), (a, b) => a[0].eq(b[0]))) {
    if (calls.length === 0) continue;
    const loopNode = calls[0][0];
    let fnName: string = calls[0][2];
    if (calls.some(x => x[2] !== fnName)) {
      const exprsOf = file.exprsOf(ExprTag.Call);
      let stmt: [Stmt, Expr, string] | null = null;
      for (const item of exprsOf) {
        const node = groupedExpr(file, item);
        let stmt2: [Stmt, Expr, string] | null = null;
        for (const call of calls) {
          if (call[1].eq2(node)) {
            stmt2 = call;
            break;
          }
        }
        if (stmt2 !== null) {
          stmt = stmt2;
          break;
        }
      }
      if (stmt !== null) fnName = stmt[2];
    }
    if (tests.find({ kind: NodeKind.Stmt, value: loopNode }, (given, parent) => isMemberOfTestCalled(parent) || null) !== null) continue;
    const loopNodeKind = loopNode.kind();
    if (!(loopNodeKind.kind === StmtKindTag.For || loopNodeKind.kind === StmtKindTag.ForIn || loopNodeKind.kind === StmtKindTag.ForOf))
      continue;
    const body = loopNodeKind.body;
    ctx.withReport(Span.new(loopNode.span().start, body.span().start), USE_PREFER_EACH).data("fn_name", fnName).drop();
  }
}

/** Matches `it.each(..)` and `test["only"](..)`. */
function isMemberOfTestCalled(node: Node): boolean {
  const expr = nodeAsExpr(node);
  const call = expr !== null ? expr.asCall() : null;
  const it = call !== null ? call.callee() : null;
  let expr2: Expr | null;
  if (it !== null) {
    const tag = it.tag();
    expr2 = (tag === ExprTag.Dot || tag === ExprTag.Index) && !it.isParenthesized() ? it : null;
  } else {
    expr2 = null;
  }
  let name: Name | null;
  if (expr2 !== null) {
    const f = (it: Expr): Name | null => {
      const object2 = it.object();
      if (object2 === null) return null;
      return getInnerExpression(object2).asIdent();
    };
    name = f(expr2);
  } else {
    name = null;
  }
  return name !== null && equalsJestFnKind(jestFnKindFrom(name.bytes()), { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test });
}

const PREFER_LOWERCASE_TITLE: Message = Message.new("", "Enforce lowercase test names");

export class PreferLowercaseTitleConfig implements Value {
  constructor(
    readonly allowedPrefixes: Pinned<Vec<string>>,
    /** The ignored function names. */
    readonly ignores: Pinned<Vec<string>>,
    readonly ignoreTopLevelDescribe: boolean,
    readonly lowercaseFirstCharacterOnly: boolean,
  ) {}

  static new(options: Lasting<Json[]>): PreferLowercaseTitleConfig {
    const config = optionsObject(options, 0);
    const ignore = pinned(objectStrings(config, "ignore"));
    const aliases: [[string, Lasting<string[]>], [string, Lasting<string[]>], [string, Lasting<string[]>], [string, Lasting<string[]>]] = [
      ["describe", ["describe", "fdescribe", "xdescribe"]],
      ["bench", ["bench"]],
      ["test", ["test", "xtest"]],
      ["it", ["fit", "it", "xit"]],
    ];
    const allowedPrefixes = mappedList<string, string>(objectStrings(config, "allowedPrefixes").all(), item => item);
    const ignores = pinned(new Vec<string>());
    for (const part of [aliases[0], aliases[1], aliases[2], aliases[3]] as const) {
      const x = part[0];
      if (!ignore.all().includes(x)) continue;
      for (const item of part[1]) ignores.push(item);
    }
    return new PreferLowercaseTitleConfig(
      allowedPrefixes,
      ignores,
      /* ignoreTopLevelDescribe */ objectBoolOr(config, "ignoreTopLevelDescribe", false),
      /* lowercaseFirstCharacterOnly */ objectBoolOr(config, "lowercaseFirstCharacterOnly", true),
    );
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
    const node = possibleJestNode.node;
    const call = node.asCall();
    const arg = call !== null ? Arguments.of(call.args(), ctx.runner).title : null;
    if (!(arg !== null && !arg.isParenthesized())) return;
    const name = staticString(arg);
    const literal = name !== null ? name.bytes() : null;
    if (literal === null) return;
    const isUpper = this.lowercaseFirstCharacterOnly ? literal.length > 0 && isAsciiUpper(literal[0]) : literal.some(x => isAsciiUpper(x));
    if (!isUpper || this.allowedPrefixes.all().some(x => startsWithText(literal, x))) return;
    const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    if (jestFnCall === null) return;
    const kind = jestFnCall.kind;
    const all = this.ignores.all();
    let isIgnored: boolean;
    if (all.some(x => isText(jestFnCall.name, x))) {
      isIgnored = true;
    } else if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Describe) {
      isIgnored =
        this.ignoreTopLevelDescribe && scopesOf(pinned(AncestorMemo.default<Node>()), { kind: NodeKind.Expr, value: node }) === null;
    } else if (kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Test || kind.value === JestGeneralFnKind.Bench)) {
      isIgnored = false;
    } else {
      isIgnored = true;
    }
    if (!isIgnored) {
      const report = pinned(ctx.withReport(arg, PREFER_LOWERCASE_TITLE).data("title", debug(literal)));
      let reportLives = true;
      try {
        if (!ctx.canChangeTitles()) return;
        reportLives = false;
        const gone = pinned(
          report.fix((fixer: File): Pinned<Fix> => {
            const len = this.lowercaseFirstCharacterOnly ? 1 : literal.length;
            const replacement = pinned(mappedBytes(len <= literal.length ? cut(literal, 0, len) : NOTHING, lower));
            const start = (arg.span().start + 1) >>> 0;
            return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(start, (start + (len >>> 0)) >>> 0), replacement);
          }),
        );
        gone.drop();
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const PREFER_TODO: Message = Message.new("", "Suggest using `test.todo`.");

export function preferTodoRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const node = possibleJestNode.node;
  const callExpr = node.asCall();
  if (callExpr === null) return;
  const callee = callExpr.callee();
  const arguments_ = callExpr.args();
  const parsedArguments = Arguments.of(arguments_, ctx.runner);
  const title = parsedArguments.title;
  if (title === null) return;
  const name = callee.asIdent();
  let isFiltered: boolean;
  if (name !== null) {
    const all = name.bytes();
    if (all.length > 0 && (all[0] === 120 || all[0] === 102)) isFiltered = true;
    else isFiltered = false;
  } else {
    // `test.todoIf(a)("b")`
    isFiltered =
      staticPropertyName(callee)?.is("todo") === true ||
      (ctx.runner === Runner.Bun &&
        getNodeNameVec(callee)
          .all()
          .some(x => startsWithText(x, "todo")));
  }
  let holds: boolean =
    isFiltered || holdsFor(title.tag(), tag => !(tag === ExprTag.String || tag === ExprTag.Template)) || title.isParenthesized();
  if (!holds) {
    const it = parsedArguments.callback;
    let holds2: boolean;
    if (it !== null) {
      let isParenthesized = !it.isParenthesized();
      if (isParenthesized) {
        const fn = it.asFn();
        const list = fn !== null ? fn.bodyStatements() : null;
        isParenthesized = list !== null && list.isEmpty(Stmt);
      }
      holds2 = isParenthesized;
    } else {
      holds2 = true;
    }
    holds = !holds2;
  }
  if (holds || !isTypeOfJestFnCall(ctx.file, possibleJestNode, [{ kind: JestFnKindTag.General, value: JestGeneralFnKind.Test }])) return;
  let report = pinned(ctx.withReport(callee, PREFER_TODO));
  let reportLives = true;
  try {
    // The `help` is oxlint's name for the two-part fix.
    const kind = callee.kind();
    const isRenamed =
      kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Index || (kind.kind === ExprKindTag.Dot && !callee.isPrivateMember());
    if (isRenamed && arguments_.getLen(Expr) !== 1) {
      reportLives = false;
      const next = pinned(report.helpString("Replace with `test.todo` or `it.todo`."));
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    // The fix never removes `test.if(a)(..)` or the options.
    if (ctx.runner === Runner.Bun && (!isRenamed || parsedArguments.options !== null)) return;
    reportLives = false;
    const gone = pinned(
      report.fix(fixer => {
        const kind = callee.kind();
        let fix: Pinned<Fix>;
        matched: {
          switch (kind.kind) {
            case ExprKindTag.Ident:
              fix = pinned(fixerInsertAfter(fixer, callee, ".todo"));
              break matched;
            case ExprKindTag.Dot: {
              const name = kind.name;
              if (!callee.isPrivateMember()) {
                fix = pinned(fixerReplace(fixer, name.span(), "todo"));
                break matched;
              }
              break;
            }
            case ExprKindTag.Index:
              fix = pinned(fixerReplace(fixer, kind.index.outerSpan(), "'todo'"));
              break matched;
          }
          fix = pinned(fixerRemove(fixer, node));
        }
        const x = isRenamed && arguments_.getLen(Expr) !== 1;
        const fixes = x
          ? pinned(vecOf([fix, pinned(fixerRemove(fixer, Span.after(title.span(), Math.max(node.span().end - 1, 0))))]))
          : pinned(vecOf([fix]));
        // An empty callback often contains the real test, commented out. oxlint deletes it.
        const losesComment = fixes.all().some(x => {
          return commentsIn(fixer, x.span).next() !== null;
        });
        return !losesComment ? fixes : null;
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

const REQUIRE_TOP_LEVEL_DESCRIBE: Message = Message.new("", "Require test cases and hooks to be inside a `describe` block");

export function maxNumberOfTopLevelDescribes(options: Lasting<Json[]>): u32 {
  "use inline";
  const number2 = objectNumber(optionsObject(options, 0), "maxNumberOfTopLevelDescribes");
  return number2 !== null ? u32OfFloat(number2) : 0xffffffff;
}

export function requireTopLevelDescribeRunOnce(maxNumberOfTopLevelDescribes: u32, ctx: Ctx): void {
  let count: u32 = 0;
  const runner = ctx.runner;
  const found = possibleJestNodes(ctx.file, runner);
  let scopes: Lasting<ScopeMaker[]>;
  if (found !== null) {
    if (found.scopes === null) {
      const scopes = pinned(AncestorMemo.default<Node>());
      const all = found.calls.all();
      const vec = pinned(new Vec<ScopeMaker>());
      vec.reserve(all.length);
      for (const item of all) {
        const it = Expr.fromRaw(ctx.file, item.id);
        const node = scopesOf(scopes, { kind: NodeKind.Expr, value: it });
        let scopeMaker: ScopeMaker;
        if (node !== null && node.kind === NodeKind.Func) {
          const func = node.value;
          scopeMaker = { kind: ScopeMakerKind.Func, value: func.id };
        } else if (node !== null && node.kind === NodeKind.Stmt) {
          const statement = node.value;
          scopeMaker = { kind: ScopeMakerKind.Stmt, value: statement.id };
        } else if (node !== null && node.kind === NodeKind.Class) {
          const class_ = node.value;
          scopeMaker = { kind: ScopeMakerKind.Class, value: class_.id };
        } else {
          scopeMaker = { kind: ScopeMakerKind.File };
        }
        vec.push(scopeMaker);
      }
      found.scopes = vec;
    }
    scopes = found.scopes.all();
  } else {
    scopes = [];
  }
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  const count2 = Math.min(calls.length, scopes.length);
  for (let i = 0; i < count2; i++) {
    const x = scopes[i];
    let scope: Node | null;
    switch (x.kind) {
      case ScopeMakerKind.File:
        scope = null;
        break;
      case ScopeMakerKind.Func: {
        const id = x.value;
        scope = { kind: NodeKind.Func, value: Func.fromRaw(ctx.file, id) };
        break;
      }
      case ScopeMakerKind.Stmt: {
        const id = x.value;
        scope = { kind: NodeKind.Stmt, value: Stmt.fromRaw(ctx.file, id) };
        break;
      }
      case ScopeMakerKind.Class: {
        const id = x.value;
        scope = { kind: NodeKind.Class, value: Class.fromRaw(ctx.file, id) };
        break;
      }
    }
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, calls[i]);
    const node = possibleJestNode.node;
    const generalJestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    if (!(generalJestFnCall !== null && generalJestFnCall.kind.kind === JestFnKindTag.General)) continue;
    const kind = generalJestFnCall.kind.value;
    if (!(kind === JestGeneralFnKind.Test || kind === JestGeneralFnKind.Hook || kind === JestGeneralFnKind.Describe) || scope !== null)
      continue;
    // The first `describe` is always allowed.
    if ((kind as JestGeneralFnKind) === JestGeneralFnKind.Describe && (count === 0 || count < maxNumberOfTopLevelDescribes)) {
      count = (count + 1) >>> 0;
    } else {
      const report = pinned(ctx.withReport(node, REQUIRE_TOP_LEVEL_DESCRIBE));
      let reportLives = true;
      try {
        const jestGeneralFnKind = kind as JestGeneralFnKind;
        if (jestGeneralFnKind === JestGeneralFnKind.Test) {
          reportLives = false;
          report.helpString("All test cases must be wrapped in a describe block.").drop();
        } else if (jestGeneralFnKind === JestGeneralFnKind.Hook) {
          reportLives = false;
          report.helpString("All hooks must be wrapped in a describe block.").drop();
        } else {
          reportLives = false;
          const gone = pinned(
            report.helpWith(() => {
              const repeat = count === 1 ? "" : "s";
              return `There should not be more than ${maxNumberOfTopLevelDescribes} describe${repeat} at the top level.`;
            }),
          );
          gone.drop();
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const PADDING_AROUND_JEST_BLOCK: Message = Message.new("", "Missing padding before {{name}} block");

/** `isForTests` checks `it` and `test`. Otherwise `afterAll` is checked. */
export function paddingAroundBlocksRun(ctx: Ctx, isForTests: boolean): void {
  const runner = ctx.runner;
  const found = possibleJestNodes(ctx.file, runner);
  let scopes: Lasting<ScopeMaker[]>;
  if (found !== null) {
    if (found.scopes === null) {
      const scopes = pinned(AncestorMemo.default<Node>());
      const all = found.calls.all();
      const vec = pinned(new Vec<ScopeMaker>());
      vec.reserve(all.length);
      for (const item of all) {
        const it = Expr.fromRaw(ctx.file, item.id);
        const node = scopesOf(scopes, { kind: NodeKind.Expr, value: it });
        let scopeMaker: ScopeMaker;
        if (node !== null && node.kind === NodeKind.Func) {
          const func = node.value;
          scopeMaker = { kind: ScopeMakerKind.Func, value: func.id };
        } else if (node !== null && node.kind === NodeKind.Stmt) {
          const statement = node.value;
          scopeMaker = { kind: ScopeMakerKind.Stmt, value: statement.id };
        } else if (node !== null && node.kind === NodeKind.Class) {
          const class_ = node.value;
          scopeMaker = { kind: ScopeMakerKind.Class, value: class_.id };
        } else {
          scopeMaker = { kind: ScopeMakerKind.File };
        }
        vec.push(scopeMaker);
      }
      found.scopes = vec;
    }
    scopes = found.scopes.all();
  } else {
    scopes = [];
  }
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  const count = Math.min(calls.length, scopes.length);
  for (let i = 0; i < count; i++) {
    const x = scopes[i];
    let scope: Node | null;
    switch (x.kind) {
      case ScopeMakerKind.File:
        scope = null;
        break;
      case ScopeMakerKind.Func: {
        const id = x.value;
        scope = { kind: NodeKind.Func, value: Func.fromRaw(ctx.file, id) };
        break;
      }
      case ScopeMakerKind.Stmt: {
        const id = x.value;
        scope = { kind: NodeKind.Stmt, value: Stmt.fromRaw(ctx.file, id) };
        break;
      }
      case ScopeMakerKind.Class: {
        const id = x.value;
        scope = { kind: NodeKind.Class, value: Class.fromRaw(ctx.file, id) };
        break;
      }
    }
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, calls[i]);
    const generalJestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    if (generalJestFnCall === null) continue;
    const kind = generalJestFnCall.kind;
    const name = generalJestFnCall.name;
    const isWanted = isForTests
      ? equalsJestFnKind(kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test })
      : equalsJestFnKind(kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Hook }) && isText(name, "afterAll");
    if (isWanted) reportMissingPaddingBeforeJestBlock(possibleJestNode.node, scope, ctx, name);
  }
}

function countLineBreaks(file: File, start: u32, end: u32): usize {
  return immutableCountChar(slice(file, Span.new(start, Math.max(end, start))), 10);
}

function reportMissingPaddingBeforeJestBlock(node: Expr, scope: Node | null, ctx: Ctx, name: Bytes): void {
  const file = ctx.file;
  const nodeStart = node.span().start;
  // Only directly in the file or in a function body, not in a block.
  let statements: List<Stmt> | null;
  if (scope === null) {
    statements = body(file);
  } else {
    if (scope !== null && scope.kind === NodeKind.Func && scope.value.kind() !== FnKind.StaticBlock) {
      statements = scope.value.bodyStatements();
    } else {
      statements = null;
    }
  }
  // The last statement that ends before the call, i.e. the one before the statement that contains it.
  if (statements === null) return;
  const f = (it: List<Stmt>): Stmt | null => {
    const aroundWithPrevious = it.aroundWithPrevious(nodeStart);
    if (aroundWithPrevious === null) return null;
    return aroundWithPrevious[1];
  };
  const stmt = f(statements);
  if (stmt === null) return;
  const prevStatement = stmt.directive() === null && stmt.spannedSpan().end <= nodeStart ? stmt : null;
  if (prevStatement === null) return;
  const prevStatementEnd = prevStatement.span().end;
  // The end of the line on which that statement ends.
  const index = immutableIndexOfChar(slice(file, Span.new(prevStatementEnd, nodeStart)), 10);
  const firstLineBreak = index !== null ? (prevStatementEnd + index) >>> 0 : nodeStart;
  // Comments directly above the call belong to it.
  let spanBetweenStart: u32 = prevStatementEnd;
  let spanBetweenEnd: u32 = nodeStart;
  const iterator = pinned(commentsIn(file, Span.new(prevStatementEnd, nodeStart)));
  for (let comment: TokensToken | null = iterator.nextBack(); comment !== null; comment = iterator.nextBack()) {
    if (countLineBreaks(file, comment.raw.end, spanBetweenEnd) > 1) break;
    if (comment.raw.start <= firstLineBreak) {
      spanBetweenStart = comment.raw.end;
      break;
    }
    spanBetweenEnd = comment.raw.start;
  }
  if (countLineBreaks(file, spanBetweenStart, spanBetweenEnd) < 2) {
    const gone = pinned(
      ctx
        .withReport(Span.empty(nodeStart), PADDING_AROUND_JEST_BLOCK)
        .data("name", name)
        .fix((fixer: File): Pinned<Fix> => {
          const spanBetween = Span.new(spanBetweenStart, Math.max(spanBetweenEnd, spanBetweenStart));
          const content = slice(file, spanBetween);
          const lastIndex = immutableLastIndexOfChar(content, 10);
          let whitespaceAfterLastLine: Bytes | null;
          if (lastIndex !== null) {
            const from = lastIndex + 1;
            whitespaceAfterLastLine = from <= content.length ? cut(content, from) : null;
          } else {
            whitespaceAfterLastLine = null;
          }
          return fixerReplace<Span, Pinned<Buf>>(fixer, spanBetween, concat(letters("\n\n"), whitespaceAfterLastLine ?? NOTHING));
        }),
    );
    gone.drop();
  }
}
