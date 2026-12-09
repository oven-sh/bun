"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { KeyKindTag, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeEq, nodeFromAstStmtStmt } from "../../ast/node.ts";
import { PatKindTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { objectArray, objectBoolOr, objectOf, objectStr, objectUsize, optionsObject as lintOptionsOptionsObject } from "../../options.ts";
import { isGlobalReference as oxlintAstUtilIsGlobalReference, symbolOf } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Scope, ScopeKind, nodeScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { type TokensToken, lastToken, tokenAfter, tokensBetween, tokensIn } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getStaticPropertyName, isGlobalReference as astUtilsIsGlobalReference } from "../../utils/ast-utils.ts";
import { isClosingParenToken, isOpeningParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Chain, ExprTag, FnKind, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Disallow losing originally caught error when re-throwing custom errors. */
export class PreserveCaughtError implements Value {
  constructor(
    readonly requiresCatchParameter: boolean,
    /**
     * The names of the additional error classes, each with the index of the options argument in its constructor. If
     * two have the same name, the later one wins.
     */
    readonly errorClassNames: Pinned<Vec<[Bytes, usize]>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("preserve-caught-error", Kind.Suggestion).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Throw, StmtTag.Try]);
  }

  check(statement: Stmt, cx: Pinned<Cx<PreserveCaughtError, Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Throw) return;
    const thrown = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint doesn't look into parentheses here.
    if (isOxlint && thrown.isParenthesized()) return;
    // In an optional chain it's a `ChainExpression` that's thrown or called.
    const thrownKind = thrown.kind();
    let call: Call;
    if (thrownKind.kind === ExprKindTag.New) {
      call = thrownKind.value;
    } else {
      if (thrownKind.kind === ExprKindTag.Call && thrownKind.value.chain() === Chain.No) call = thrownKind.value;
      else return;
    }
    const call2 = call;
    const callee = call2.callee();
    if (isOxlint && callee.isParenthesized()) return;
    const calleeKind = callee.kind();
    let className: Name;
    let canBeBuiltIn: boolean;
    switch (calleeKind.kind) {
      case ExprKindTag.Ident: {
        const name = calleeKind.value;
        if (isOxlint) {
          className = name;
          canBeBuiltIn = name.isAny(OXLINT_ERROR_TYPES);
          break;
        }
        const calleeKindName = calleeKind.value;
        className = calleeKindName;
        canBeBuiltIn = calleeKindName.isAny(BUILT_IN_ERROR_TYPES);
        break;
      }
      case ExprKindTag.Dot:
        if (calleeKind.chain === Chain.No) {
          const name = calleeKind.name;
          if (!startsWithText(name.bytes(), "#")) {
            className = name.name;
            canBeBuiltIn = false;
            break;
          }
        }
        return;
      default:
        return;
    }
    const all = this.errorClassNames.all();
    // oxlint has no such option.
    let found: [Bytes, usize] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0], className.bytes()) && !isOxlint) {
        found = item;
        break;
      }
    }
    const configured = found !== null ? found[1] : null;
    if (!canBeBuiltIn && configured === null) return;
    const parentCatch = findParentCatch(statement, cx.state);
    if (parentCatch === null) return;
    const [tryStatement, param] = parentCatch;
    // For oxlint a type-only declaration doesn't shadow the class.
    const isGlobal = isOxlint ? oxlintAstUtilIsGlobalReference(callee) : astUtilsIsGlobalReference(callee);
    const x = canBeBuiltIn && isGlobal;
    let optionsIndex: usize;
    let placeholders: Lasting<string[]>;
    if (x && className.is("AggregateError")) {
      optionsIndex = 2;
      placeholders = AGGREGATE_ERROR_PLACEHOLDERS;
    } else if (x) {
      optionsIndex = 1;
      placeholders = ERROR_PLACEHOLDERS;
    } else if (!x && configured !== null) {
      optionsIndex = configured;
      placeholders = NO_PLACEHOLDERS;
    } else {
      return;
    }
    const optionsIndex2 = optionsIndex;
    const placeholders2 = placeholders;
    const paramSpan = param !== null ? param.pat().span() : Span.default();
    const patKind = param !== null ? param.pat().kind() : null;
    if (!(patKind !== null && patKind.kind === PatKindTag.Ident)) {
      if (patKind !== null && isOxlint) {
        // oxlint continues as if the parameter were a name that no `cause` can match, and points at the statement.
        if (getErrorCause(call2.args(), optionsIndex2, true).kind !== CauseKind.Unknown) cx.report(statement, PARTIALLY_LOST_ERROR).drop();
        return;
      }
      if (patKind !== null) {
        const catchClause = tryStatement.catchClauseSpan();
        if (catchClause !== null) cx.report(catchClause, PARTIALLY_LOST_ERROR).drop();
        return;
      }
      // oxlint reports this at the `catch`, whatever is thrown in it.
      if (this.requiresCatchParameter && !isOxlint) cx.report(statement, MISSING_CATCH_ERROR_PARAM).drop();
      return;
    }
    const caught = patKind.value;
    const caught22 = caught;
    const errorCause = getErrorCause(call2.args(), optionsIndex2, isOxlint);
    let property: Prop;
    let hasMultipleDefinitions: boolean;
    switch (errorCause.kind) {
      case CauseKind.Unknown:
        return;
      case CauseKind.Missing: {
        const report = pinned(
          cx.report(statement, MISSING_CAUSE).hintWith(() => {
            const caught = caught22.bytes();
            return `Pass { cause: ${asUtf8(caught)} } as the last argument to keep the caught error.`;
          }),
        );
        let reportLives = true;
        try {
          if (cx.base.file.language.isOxlint) {
            reportLives = false;
            report.fix(fixer => oxlintIncludeCause(fixer, [thrown, call2], optionsIndex2 === 2, [caught22, paramSpan])).drop();
          } else {
            reportLives = false;
            report.suggest(INCLUDE_CAUSE, fixer => includeCause(fixer, thrown, call2, optionsIndex2, placeholders2, caught22)).drop();
          }
          return;
        } finally {
          if (reportLives) report.drop();
        }
      }
      case CauseKind.Found: {
        const { property: property2, hasMultipleDefinitions: hasMultipleDefinitions2 } = errorCause;
        property = property2;
        hasMultipleDefinitions = hasMultipleDefinitions2;
        break;
      }
    }
    const property22 = property;
    const value = property22.value();
    if (value === null) return;
    const kind2 = property22.kind();
    const isPlain2 = kind2 === PropKind.Init || kind2 === PropKind.Shorthand;
    // oxlint doesn't look into parentheses.
    if (!(isPlain2 && value.asIdent()?.eq2(caught22) === true && !(isOxlint && value.isParenthesized()))) {
      const func = property22.func();
      const valueSpan = func !== null ? func.spanFromParams() : value.span();
      // oxlint points at the statement.
      const location = cx.base.file.language.isOxlint ? statement.span() : valueSpan;
      const report = pinned(cx.report(location, INCORRECT_CAUSE));
      let reportLives = true;
      try {
        // With several definitions of `cause`, a suggestion could be confusing.
        const replace = (fixer: File): Pinned<Fix> => {
          if (property22.kind() === PropKind.Init) return pinned(fixerReplace(fixer, value, caught22));
          return fixerReplace<Prop, Pinned<Buf>>(fixer, property22, concat(letters("cause: "), caught22.bytes()));
        };
        if (cx.base.file.language.isOxlint) {
          // oxlint only handles the options of `Error` and `TypeError`.
          if (optionsIndex2 === 1 && call2.args().getLen(Expr) === 2 && !hasMultipleDefinitions) {
            reportLives = false;
            report
              .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => [fixerReplace(fixer, paramSpan, slice(fixer, paramSpan)), replace(fixer)])
              .drop();
          }
        } else if (!hasMultipleDefinitions) {
          reportLives = false;
          report.suggest(INCLUDE_CAUSE, replace).drop();
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    // For oxlint a type-only declaration doesn't shadow anything.
    if (isOxlint) {
      const symbolOf2 = symbolOf(value);
      const symbol2 = param !== null ? param.pat().symbol() : null;
      if (!(symbolOf2 === null || symbol2 === null ? symbolOf2 === null && symbol2 === null : symbolOf2.eq(symbol2))) {
        cx.report(statement, CAUGHT_ERROR_SHADOWED).drop();
      }
      return;
    }
    const scopes = pinned(nodeScope({ kind: NodeKind.Stmt, value: statement }).chain());
    let declaring: Scope | null = null;
    for (let next = scopes.iteratorNext(); next !== null; next = scopes.iteratorNext()) {
      if (next.getName(caught22) !== null) {
        declaring = next;
        break;
      }
    }
    if (!(
      declaring !== null &&
      declaring.kind() === ScopeKind.Catch &&
      nodeEq(declaring.node(), { kind: NodeKind.Stmt, value: tryStatement })
    )) {
      cx.report(statement, CAUGHT_ERROR_SHADOWED).drop();
    }
  }

  static new(options: Lasting<Json[]>): PreserveCaughtError {
    const config = lintOptionsOptionsObject(options, 0);
    const requiresCatchParameter = objectBoolOr(config, "requireCatchParameter", false);
    const all = objectArray(config, "errorClassNames");
    const errorClassNames = pinned(new Vec<[Bytes, usize]>());
    for (const item of all) {
      const f = (json: Json): [Bytes, usize] | null => {
        const name = jsonAsStr(json);
        if (name !== null) return [kept(name), 1];
        const optionsObject = objectOf(json);
        const argumentPosition = objectUsize(optionsObject, "argumentPosition");
        if (argumentPosition === null) return null;
        const str2 = objectStr(optionsObject, "name");
        if (str2 === null) return null;
        if (argumentPosition < 1) return null;
        return [bytesNear(str2), argumentPosition - 1];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      errorClassNames.push(f2);
    }
    return new PreserveCaughtError(requiresCatchParameter, errorClassNames);
  }

  narrow(file: File): On {
    const on = pinned(On.new().withStmts([StmtTag.Throw]));
    if (this.requiresCatchParameter && file.language.isOxlint) return on.withStmts([StmtTag.Try]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>> | null {
    return AncestorMemo.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<PreserveCaughtError, Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>>): void {
    const tag = statement.tag();
    if (tag === StmtTag.Throw) {
      this.check(statement, cx);
      return;
    }
    if (tag === StmtTag.Try) {
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Try && kind.param === null) {
        const catchClause = statement.catchClauseSpan();
        if (catchClause !== null) cx.report(catchClause, MISSING_CATCH_ERROR_PARAM).drop();
      }
    }
  }
}

const MISSING_CAUSE: Message = Message.new("missingCause", "There is no `cause` attached to the symptom error being thrown.");
const INCORRECT_CAUSE: Message = Message.new("incorrectCause", "The symptom error is being thrown with an incorrect `cause`.");
const INCLUDE_CAUSE: Message = Message.new("includeCause", "Include the original caught error as the `cause` of the symptom error.");

const MISSING_CATCH_ERROR_PARAM: Message = Message.new(
  "missingCatchErrorParam",
  "The caught error is not accessible because the catch clause lacks the error parameter. Start referencing the caught error using the catch parameter.",
);

const PARTIALLY_LOST_ERROR: Message = Message.new(
  "partiallyLostError",
  "Re-throws cannot preserve the caught error as a part of it is being lost due to destructuring.",
);

const CAUGHT_ERROR_SHADOWED: Message = Message.new(
  "caughtErrorShadowed",
  "The caught error is being attached as `cause`, but is shadowed by a closer scoped redeclaration.",
);

const BUILT_IN_ERROR_TYPES: Lasting<string[]> = [
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "AggregateError",
];

/** The ones oxlint 1.87 knows. */
const OXLINT_ERROR_TYPES: Lasting<string[]> = ["Error", "TypeError", "AggregateError"];

/** The values to pass for the arguments before the options. */
const AGGREGATE_ERROR_PLACEHOLDERS: Lasting<string[]> = ["[]", '""'];

const ERROR_PLACEHOLDERS: Lasting<string[]> = ['""'];
const NO_PLACEHOLDERS: Lasting<string[]> = [];

const enum CauseKind {
  /** Too complicated to be analyzed and fixed. */
  Unknown,
  Missing,
  Found,
}
type Cause =
  | { readonly kind: CauseKind.Unknown }
  | { readonly kind: CauseKind.Missing }
  | { readonly kind: CauseKind.Found; readonly property: Prop; readonly hasMultipleDefinitions: boolean };

/**
 * ESLint's `getErrorCause`: the last `cause` wins. oxlint's `has_cause_property` differs: the first `cause` with an
 * identifier key wins, only a spread property before it makes the cause unknown, a spread argument does so even after
 * the options, and options that aren't an object literal have no cause.
 */
function getErrorCause(args: List<Expr>, optionsIndex: usize, isOxlint: boolean): Cause {
  const checkedCount = isOxlint ? USIZE_MAX : optionsIndex + 1;
  const iterator: Pinned<Iter<Expr>> = args.iter();
  let found: boolean = false;
  let count = 0;
  while (count < checkedCount) {
    const next: Expr | null = iterator.next(Expr);
    if (next === null) break;
    count++;
    if (next.tag() === ExprTag.Spread) {
      found = true;
      break;
    }
  }
  if (found) return { kind: CauseKind.Unknown };
  const options = args.get(optionsIndex, Expr);
  if (options === null) return { kind: CauseKind.Missing };
  const kind = options.kind();
  if (!(kind.kind === ExprKindTag.Object && !(isOxlint && options.isParenthesized()))) {
    if (isOxlint) return { kind: CauseKind.Missing };
    return { kind: CauseKind.Unknown };
  }
  const properties = kind.value;
  let last: Prop | null = null;
  let count2: i32 = 0;
  for (const property of properties.each(Prop)) {
    if (property.kind() === PropKind.Spread) return { kind: CauseKind.Unknown };
    let isCause: boolean;
    if (isOxlint) {
      const key = property.key();
      const keyKind = key !== null ? key.kind : null;
      if (keyKind !== null && keyKind.kind === KeyKindTag.Ident && keyKind.value.is("cause")) isCause = true;
      else isCause = false;
    } else {
      const cow = getStaticPropertyName(property);
      isCause = cow !== null && isText(cowDeref_U8s(cow), "cause");
    }
    if (isCause) {
      last = property as Prop | null;
      count2 = (count2 + 1) | 0;
      if (isOxlint) break;
    }
  }
  if (last !== null) return { kind: CauseKind.Found, property: last, hasMultipleDefinitions: count2 > 1 };
  return { kind: CauseKind.Missing };
}

/**
 * ESLint's `findParentCatch`: returns the `try` statement whose `catch` block contains `statement`, with no function
 * in between, and the `catch` parameter.
 */
function findParentCatch(
  statement: Stmt,
  known: Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>,
): [Stmt, VarDecl | null] | null {
  // oxlint looks into arrow functions and static blocks.
  const isOxlint = statement.file.language.isOxlint;
  const parent = known.find_2(nodeFromAstStmtStmt(statement), (child, ancestor) => {
    switch (ancestor.kind) {
      case NodeKind.Func: {
        const func = ancestor.value;
        if (isOxlint && (func.isArrow() || func.kind() === FnKind.StaticBlock)) return undefined;
        return null;
      }
      case NodeKind.Stmt: {
        const parent = ancestor.value;
        const kind = parent.kind();
        return kind.kind === StmtKindTag.Try && kind.handler !== null && nodeEq({ kind: NodeKind.Stmt, value: kind.handler }, child)
          ? parent
          : undefined;
      }
      default:
        return undefined;
    }
  });
  if (parent === undefined) return null;
  if (parent === null) return null;
  const kind = parent.kind();
  if (kind.kind === StmtKindTag.Try) {
    const param = kind.param;
    if (parent === undefined) return null;
    if (parent === null) return null;
    return [parent, param];
  }
  return null;
}

/**
 * ESLint's `findInsertionTokenAfterParens`: returns `firstToken`, or the last of the closing parentheses that follow
 * it, up to `lastToken`.
 */
function findInsertionTokenAfterParens(firstToken: TokensToken, lastToken: TokensToken, file: File): TokensToken {
  let token = firstToken;
  for (;;) {
    const next = tokenAfter(file, token);
    if (next === null) break;
    if (next.raw.end > lastToken.raw.end) break;
    if (!isClosingParenToken(next)) break;
    token = next;
  }
  return token;
}

/** ESLint's `addArgumentsToEmptyCall`. There may be no parentheses: `new Error`, `new (Error)`. */
function addArgumentsToEmptyCall(fixer: File, thrown: Expr, call: Call, arguments_: Bytes): Pinned<Fix> | null {
  const callClosingParenToken = lastToken(fixer, thrown);
  if (callClosingParenToken === null) return null;
  const lastCalleeToken = lastToken(fixer, call.callee());
  if (lastCalleeToken === null) return null;
  const iterator = pinned(tokensBetween(fixer, lastCalleeToken, callClosingParenToken));
  let parenToken: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isOpeningParenToken(next)) {
      parenToken = next;
      break;
    }
  }
  if (parenToken !== null) return fixerInsertAfter<TokensToken, Bytes>(fixer, parenToken, arguments_);
  const insertionToken = findInsertionTokenAfterParens(lastCalleeToken, callClosingParenToken, fixer);
  return fixerInsertAfter<TokensToken, Pinned<Buf>>(fixer, insertionToken, concat(letters("("), arguments_, letters(")")));
}

/** ESLint's `appendArguments`: inserts after the last argument and the parentheses around it. */
function appendArguments(fixer: File, thrown: Expr, call: Call, arguments_: Bytes): Pinned<Fix> | null {
  const at = call.args().last(Expr);
  if (at === null) return null;
  const lastArgumentToken = lastToken(fixer, at);
  if (lastArgumentToken === null) return null;
  const iterator = pinned(tokensIn(fixer, thrown));
  let lastTokenBeforeArgListParen: TokensToken | null = null;
  let count = 0;
  for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) {
    if (!(count++ >= 1)) continue;
    lastTokenBeforeArgListParen = next;
    break;
  }
  if (lastTokenBeforeArgListParen === null) return null;
  const insertionToken = findInsertionTokenAfterParens(lastArgumentToken, lastTokenBeforeArgListParen, fixer);
  return fixerInsertAfter<TokensToken, Bytes>(fixer, insertionToken, arguments_);
}

/**
 * Adds `cause: caught` to the options of the error that `thrown`, which is `call`, constructs. `placeholders` are the
 * values to pass for any missing arguments before the options. If it's empty, the signature is unknown, and no
 * arguments are made up.
 */
function includeCause(
  fixer: File,
  thrown: Expr,
  call: Call,
  optionsIndex: usize,
  placeholders: Lasting<string[]>,
  caught: Name,
): Pinned<Fix> | null {
  const args = call.args();
  const options = args.get(optionsIndex, Expr);
  if (options !== null) {
    const kind = options.kind();
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    const last = properties.last(Prop);
    if (last !== null) return fixerInsertAfter<Prop, Pinned<Buf>>(fixer, last, concat(letters(", cause: "), caught.bytes()));
    const openBrace = Span.new(options.span().start, (options.span().start + 1) >>> 0);
    return fixerInsertAfter<Span, Pinned<Buf>>(fixer, openBrace, concat(letters("cause: "), caught.bytes()));
  }
  const count = args.getLen(Expr);
  if (count < optionsIndex && placeholders.length === 0) return null;
  const arguments_ = pinned(new Buf());
  if (count > 0) arguments_.addShort(0x202cn, 2);
  const all: Lasting<string[]> = count <= placeholders.length ? subarray(placeholders, count) : [];
  for (const placeholder of all) {
    arguments_.addText(placeholder);
    arguments_.addShort(0x202cn, 2);
  }
  arguments_.addText("{ cause: ");
  arguments_.add(caught.bytes());
  arguments_.addShort(0x7d20n, 2);
  if (count === 0) return addArgumentsToEmptyCall(fixer, thrown, call, arguments_.bytes());
  return appendArguments(fixer, thrown, call, arguments_.bytes());
}

/**
 * ESLint's suggestion is a fix in oxlint 1.87. It has its own text for `{}`, and there's no fix for `new Error`
 * without parentheses or for more arguments than it knows. `param` is the `catch` parameter, which the fix rewrites
 * unchanged so that no other fix renames or removes it in the same pass.
 */
function oxlintIncludeCause(
  fixer: File,
  given: [Expr, Call],
  isAggregateError: boolean,
  given2: [Name, Span],
): [Pinned<Fix>, Pinned<Fix>] | null {
  const [thrown, call] = given;
  const [caught, param] = given2;
  const args = call.args();
  // The span to insert after, and the text before and after `cause: caught`.
  let location: Span;
  const len = args.getLen(Expr);
  const last = args.last(Expr);
  let before: Bytes;
  let after: Bytes;
  if (len === 0) {
    const afterCallee = lastToken(fixer, call.callee());
    if (afterCallee === null) return null;
    const last = lastToken(fixer, thrown);
    if (last === null) return null;
    const iterator = pinned(tokensBetween(fixer, afterCallee, last));
    let open: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isOpeningParenToken(next)) {
        open = next;
        break;
      }
    }
    if (open === null) return null;
    location = open.span();
    before = isAggregateError ? letters('[], "", { ') : letters('"", { ');
    after = letters(" }");
  } else if (len === 1 && last !== null) {
    location = last.outerSpan();
    before = isAggregateError ? letters(', "", { ') : letters(", { ");
    after = letters(" }");
  } else if (len === 2 && last !== null && isAggregateError) {
    location = last.outerSpan();
    before = letters(", { ");
    after = letters(" }");
  } else if (len === 2 && last !== null && !last.isParenthesized()) {
    const kind = last.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      const property = properties.last(Prop);
      if (property !== null) {
        location = property.span();
        before = letters(", ");
        after = NOTHING;
      } else {
        location = Span.empty(Math.max(last.span().end - 1, 0));
        before = letters(" ");
        after = letters(" ");
      }
    } else {
      return null;
    }
  } else {
    return null;
  }
  const text = pinned(concat(before, letters("cause: "), caught.bytes(), after));
  return [fixerReplace(fixer, param, slice(fixer, param)), fixerInsertAfter(fixer, location, text)];
}
