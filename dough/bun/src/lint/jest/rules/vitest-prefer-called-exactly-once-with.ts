"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfBuf } from "../../../common/manuals.ts";
import type { Func } from "../../ast/decl.ts";
import { type Call, Expr } from "../../ast/expr.ts";
import { type Iter, type List, body, slice } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { collectSortedByKey } from "../../index.ts";
import { type ParsedExpectFnCall, ParsedJestFnCallKind, PossibleJestNode, Runner, parseJestFnCall } from "../jest.ts";
import { asMemberExpression, calleeName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

const TO_HAVE_BEEN_CALLED_ONCE_BIT: u32 = bitOfName("toHaveBeenCalledOnce");

const TO_HAVE_BEEN_CALLED_WITH_BIT: u32 = bitOfName("toHaveBeenCalledWith");

/**
 * It checks when a target is asserted with both `toHaveBeenCalledOnce` and `toHaveBeenCalledWith` instead of
 * `toHaveBeenCalledExactlyOnceWith`.
 */
export class PreferCalledExactlyOnceWith implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "prefer-called-exactly-once-with", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Block]).finish();
  }

  static new(given: Lasting<Json[]>): PreferCalledExactlyOnceWith {
    return new PreferCalledExactlyOnceWith();
  }

  start(file: File): true | null {
    return (mentionsBit(file, TO_HAVE_BEEN_CALLED_ONCE_BIT) && mentionsBit(file, TO_HAVE_BEEN_CALLED_WITH_BIT)) || null;
  }

  onStmt(blockStatement: Stmt, cx: Pinned<Cx<PreferCalledExactlyOnceWith>>): void {
    const kind = blockStatement.kind();
    if (kind.kind === StmtKindTag.Block) {
      const body = kind.value;
      checkBlockBody(body, cx);
    }
  }

  finish(cx: Pinned<Cx<PreferCalledExactlyOnceWith>>): void {
    // Test callback bodies are reached through the statements that call the tests.
    checkBlockBody(body(cx.base.file), cx);
  }
}

const PREFER_CALLED_EXACTLY_ONCE_WITH: Message = Message.new(
  "",
  "Prefer `toHaveBeenCalledExactlyOnceWith` over `toHaveBeenCalledOnce` and `toHaveBeenCalledWith` on the same target.",
);

const enum MatcherKind {
  ToHaveBeenCalledOnce,
  ToHaveBeenCalledWith,
}

/** One of `expect(a).toHaveBeenCalledOnce()` and `expect(a).toHaveBeenCalledWith(..)`, plus the other once it's found. */
class TrackingExpectPair implements Value {
  constructor(
    readonly first: MatcherKind,
    readonly spanToSubstitute: Span,
    /** The other call's lines. */
    readonly spanToRemove: Span | null,
    /** The `expect(a).toHaveBeenCalledWith(..)`. */
    readonly calledWith: Call | null,
  ) {}

  withSpanToRemove(value: Span | null): TrackingExpectPair {
    "use inline";
    return new TrackingExpectPair(this.first, this.spanToSubstitute, /* spanToRemove */ value, this.calledWith);
  }

  withCalledWith(value: Call | null): TrackingExpectPair {
    "use inline";
    return new TrackingExpectPair(this.first, this.spanToSubstitute, this.spanToRemove, /* calledWith */ value);
  }
}

/** The arguments' source text, joined with `, `. */
function argumentsText(arguments_: List<Expr>): Buf {
  const text = pinned(new Buf());
  let count = 0;
  for (const argument of arguments_.each(Expr)) {
    const i = count++;
    text.addText(i > 0 ? ", " : "");
    text.add(slice(argument.file, argument.outerSpan()));
  }
  return text.moved();
}

function checkBlockBody(statements: List<Stmt>, cx: Pinned<Cx<PreferCalledExactlyOnceWith>>): void {
  "use inline";
  const pending = pinned(vecOf([statements]));
  // Also checks the callback bodies of tests and suites, at any depth.
  while (pending.length > 0) {
    const statements = pending.pop();
    checkStatements(statements, pending, cx);
  }
}

function checkStatements(statements: List<Stmt>, pending: Pinned<Vec<List<Stmt>>>, cx: Pinned<Cx<PreferCalledExactlyOnceWith>>): void {
  const file = cx.base.file;
  // Keyed by the source text of `expect`'s arguments.
  const variablesExpected = pinned(HashMap.default2<Pinned<Buf>, TrackingExpectPair, typeof OfBuf>(OfBuf));
  for (const statement of statements.each(Stmt)) {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Expr) continue;
    const expression = kind.value;
    const callExpr = expression.asCall();
    if (!(callExpr !== null && !expression.isParenthesized() && !expression.isChainRoot())) continue;
    if (calleeName(callExpr)?.isAny(["mockClear", "mockReset", "mockRestore"]) === true) {
      const memberExpression = asMemberExpression(callExpr.callee());
      const identify = memberExpression !== null ? memberExpression.object() : null;
      if (identify !== null) {
        const name = identify.asIdent();
        if (name !== null && !identify.isParenthesized()) {
          const k = name.bytes();
          const i = variablesExpected.findBytes(k);
          if (i !== null) variablesExpected.rows.remove_4<TrackingExpectPair, Vec<TrackingExpectPair>, TrackingExpectPair>(i);
        }
      }
      continue;
    }
    const jestFnCall = parseJestFnCall(file, PossibleJestNode.new(expression, Runner.Vitest));
    if (jestFnCall !== null && jestFnCall.kind === ParsedJestFnCallKind.GeneralJest) {
      const iterator: Pinned<Iter<Expr>> = callExpr.args().iter();
      let callback: Func | null = null;
      for (let it: Expr | null = iterator.nextBack(Expr); it !== null; it = iterator.nextBack(Expr)) {
        const fn = it.asFn();
        if (fn !== null && !it.isParenthesized()) {
          callback = fn;
          break;
        }
      }
      const list = callback !== null ? callback.bodyStatements() : null;
      if (list !== null) pending.push(list);
      continue;
    }
    if (!(jestFnCall !== null && jestFnCall.kind === ParsedJestFnCallKind.Expect)) continue;
    const expectCall = jestFnCall.value;
    const identifierAndMatcherToBeExpected = getIdentifierAndMatcherToBeExpected(expectCall);
    if (identifierAndMatcherToBeExpected === null) continue;
    const [variableExpectedName, matcher] = identifierAndMatcherToBeExpected;
    const calledWith = matcher === MatcherKind.ToHaveBeenCalledWith ? callExpr : null;
    const i = variablesExpected.find(variableExpectedName);
    if (i === null) {
      const spanToSubstitute = expression.span();
      const expects: TrackingExpectPair = new TrackingExpectPair(matcher, spanToSubstitute, /* spanToRemove */ null, calledWith);
      variablesExpected.insert(variableExpectedName, expects);
      continue;
    }
    if (variablesExpected.rows.values.room[i].spanToRemove === null && variablesExpected.rows.values.room[i].first !== matcher) {
      const next = getSourceCodeLineSpan(statement.span(), file);
      variablesExpected.rows.values.room[i] = variablesExpected.rows.values.room[i].withSpanToRemove(next);
      variablesExpected.rows.values.room[i] = variablesExpected.rows.values.room[i].withCalledWith(
        variablesExpected.rows.values.room[i].calledWith ?? calledWith,
      );
    } else {
      // The same matcher again, or a third call.
      const i = variablesExpected.find(variableExpectedName);
      if (i !== null) variablesExpected.rows.remove_4<TrackingExpectPair, Vec<TrackingExpectPair>, TrackingExpectPair>(i);
    }
  }
  const list = pinned(
    collectSortedByKey<
      u32,
      Pinned<HashMap<Pinned<Buf>, TrackingExpectPair, typeof OfBuf>>,
      Pinned<Buf>,
      TrackingExpectPair,
      TrackingExpectPair
    >(variablesExpected, (it: [Pinned<Buf>, TrackingExpectPair]): u32 => it[1].spanToSubstitute.start, u32Cmp),
  );
  const all = list.all();
  for (const [identifier, expects] of all) {
    const { spanToRemove, calledWith } = expects;
    if (!(spanToRemove !== null && calledWith !== null)) continue;
    const report = pinned(
      cx
        .report(expects.spanToSubstitute, PREFER_CALLED_EXACTLY_ONCE_WITH)
        .firstLabel_2("Replace with `toHaveBeenCalledExactlyOnceWith`")
        .label(spanToRemove, "Remove this expect"),
    );
    const gone = pinned(
      report.fixDangerously((fixer: File): [Pinned<Fix>, Pinned<Fix>] => {
        const arguments_ = pinned(argumentsText(calledWith.args()));
        const substitute = slice(file, calledWith.typeArgs().angleBracketsSpan() ?? Span.default());
        const spanToSubstitute = expects.spanToSubstitute;
        const buf = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [
          letters("expect("),
          identifier.bytes(),
          letters(").toHaveBeenCalledExactlyOnceWith"),
          substitute,
          letters("("),
          arguments_.bytes(),
          letters(")"),
        ];
        for (const item of bytess) buf.add(item);
        return [fixerReplace(fixer, spanToSubstitute, buf), pinned(fixerRemove(fixer, spanToRemove))];
      }),
    );
    gone.drop();
  }
}

function getIdentifierAndMatcherToBeExpected(expectCall: Pinned<ParsedExpectFnCall>): [Pinned<Buf>, MatcherKind] | null {
  const expectCallMatcher = expectCall.matcher();
  if (expectCallMatcher === null) return null;
  const name = expectCallMatcher.getName();
  if (name === null) return null;
  let matcher: MatcherKind;
  if (isText(name, "toHaveBeenCalledOnce")) matcher = MatcherKind.ToHaveBeenCalledOnce;
  else if (isText(name, "toHaveBeenCalledWith")) matcher = MatcherKind.ToHaveBeenCalledWith;
  else return null;
  if (expectCall.members.all().some(x => x.isNameEqual("not"))) return null;
  const arguments_ = expectCall.expectArguments;
  if (arguments_ === null) return null;
  return [argumentsText(arguments_), matcher];
}

/** Spans from the start of the line to one character past the statement, assumed to be the line break. */
function getSourceCodeLineSpan(statementSpan: Span, file: File): Span {
  const before = statementSpan.start <= file.hir.text.length ? cut(file.hir.text, 0, statementSpan.start) : NOTHING;
  const lastIndex = immutableLastIndexOfChar(before, 10);
  const column = lastIndex !== null ? ((lastIndex >>> 0) + 1) >>> 0 : statementSpan.start;
  return Span.new(column, Math.min((statementSpan.end + 1) >>> 0, file.hir.text.length >>> 0));
}
