"use on demand";
"use among threads";
import { twoBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText, upper } from "../../../../rust/bytes.ts";
import { holdsFor, orNull } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExprKindTag } from "../../../ahead.ts";
import { containsChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStr as lintOptionsObjectStr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, commentsBefore, skipTrivia } from "../../tokens/index.ts";
import { types } from "../../types/index.ts";
import { matchDirectivesPattern } from "../../utils/directives.ts";
import { stripPrefixIgnoringCase } from "../../utils/text.ts";
import { TYPE_FLAGS_NEVER } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";

/** Without `commentPattern`, oxlint requires a comment to be one of these, ignoring case. */
const OXLINT_COMMENTS: [Bytes, Bytes, Bytes, Bytes] = [
  letters("falls through"),
  letters("fall through"),
  letters("fallsthrough"),
  letters("fallthrough"),
];

const FALLTHROUGH_COMMENT_TABLE: Lasting<Bytes[]> = [OXLINT_COMMENTS[0], OXLINT_COMMENTS[1], OXLINT_COMMENTS[2], OXLINT_COMMENTS[3]];

/** Disallow fallthrough of `case` statements. */
export class NoFallthrough implements Value {
  constructor(
    readonly commentPattern: CommentPattern,
    /** `commentPattern` the way oxlint reads it, ignoring case. */
    readonly oxlintPattern: Pinned<Regex> | null,
    readonly allowEmptyCase: boolean,
    readonly reportUnusedFallthroughComment: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-fallthrough", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Switch]);
  }

  /** Returns the comment if it's a fallthrough comment and not an ESLint directive. */
  fallthroughComment(comment: TokensToken | null, isOxlint: boolean): TokensToken | null {
    if (comment !== null) {
      const text = comment.commentValue();
      let holds: boolean;
      if (isOxlint) {
        const value = trimJsWhitespace(text);
        const isDirective = startsWithText(value, "oxlint-") || startsWithText(value, "eslint-");
        const pattern = this.oxlintPattern;
        const bunDefault = this.commentPattern;
        if (pattern !== null) {
          holds = pattern.test(value) && !isDirective;
        } else if (pattern === null && bunDefault.kind === CommentPatternKind.BunDefault) {
          holds = commentPatternTest(bunDefault, value) && !isDirective;
        } else {
          holds = FALLTHROUGH_COMMENT_TABLE.some(x => eqIgnoreAsciiCase(value, x));
        }
      } else {
        holds = commentPatternTest(this.commentPattern, text) && matchDirectivesPattern(trimJsWhitespace(text)) === null;
      }
      return holds ? comment : null;
    }
    return null;
  }

  /** ESLint's `getFallthroughComment` */
  getFallthroughComment(caseWhichFallsThrough: Case, subsequentCase: Case): TokensToken | null {
    const file = subsequentCase.file;
    const isOxlint = file.language.isOxlint;
    const consequent = caseWhichFallsThrough.body();
    if (consequent.getLen(Stmt) === 1) {
      const block = consequent.first(Stmt);
      if (block !== null && block.asBlock() !== null) {
        const end = block.span().end;
        const trailingCloseBrace = Span.new(Math.max(end - 1, 0), end);
        const inBlock = commentsBefore(file, trailingCloseBrace).nextBack();
        const comment = this.fallthroughComment(inBlock, isOxlint);
        if (comment !== null) return comment;
      }
    }
    return this.fallthroughComment(commentsBefore(file, subsequentCase).nextBack(), isOxlint);
  }

  /** Checks `previous`, which `case` follows. */
  checkCase(previous: Case, case_: Case, cx: Pinned<Cx<NoFallthrough>>): void {
    const last = previous.body().last(Stmt);
    const stmtTag = last !== null ? last.tag() : null;
    const endsWithJump =
      stmtTag !== null &&
      (stmtTag === StmtTag.Break || stmtTag === StmtTag.Return || stmtTag === StmtTag.Throw || stmtTag === StmtTag.Continue);
    // Code after a `break`, `return` or `throw` can't be reached.
    const mayFallThrough =
      !endsWithJump &&
      holdsFor(
        last !== null ||
          holdsFor(
            !this.allowEmptyCase &&
              holdsFor(
                previous.span().end,
                end => lineOf(cx.base.file, skipTrivia(cx.base.file.hir.text, end)) > (lineOf(cx.base.file, end) + 1) >>> 0,
              ),
            it => it,
          ),
        it2 => it2,
      );
    if (!mayFallThrough && !this.reportUnusedFallthroughComment) return;
    // With an ESLint or oxlint config, only what those tools treat as the end of a case counts.
    const isSwitchExitReachable =
      !endsWithJump &&
      previous.isEndReachable() &&
      !(cx.base.file.language.hasNoForeignConfig && previous.body().some(Stmt, stmt => neverCompletes(stmt)));
    const isFallthrough = isSwitchExitReachable && mayFallThrough;
    if (!isFallthrough && (isSwitchExitReachable || !this.reportUnusedFallthroughComment)) return;
    const comment = this.getFallthroughComment(previous, case_);
    if (comment === null && isFallthrough) {
      const report = pinned(cx.report(case_, case_.isDefault() ? DEFAULT : CASE));
      let reportLives = true;
      try {
        if (this.commentPattern.kind !== CommentPatternKind.Other) {
          reportLives = false;
          report.hint("Add break, or a // falls through comment.").drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    if (comment !== null && !isFallthrough) {
      const reportSpan = cx.base.file.language.isOxlint ? oxlintSpan(previous, case_, comment.span()) : comment.span();
      cx.report(reportSpan, UNUSED_FALLTHROUGH_COMMENT).drop();
    }
  }

  static new(options: Lasting<Json[]>): NoFallthrough {
    const object = optionsObject(options, 0);
    const objectStr = lintOptionsObjectStr(object, "commentPattern");
    const source = objectStr !== null && objectStr !== "" ? objectStr : null;
    const compiled = source !== null && source !== BUN_PATTERN ? source : null;
    const oxlintPattern: Pinned<Regex> | null =
      compiled !== null ? orNull(() => Regex.new(compiled, "iu"), ThrownValidatorSyntaxError) : null;
    const regex: Pinned<Regex> | null = compiled !== null ? orNull(() => Regex.new(compiled, "u"), ThrownValidatorSyntaxError) : null;
    let commentPattern: CommentPattern;
    if (regex !== null) commentPattern = { kind: CommentPatternKind.Other, value: regex };
    else if (regex === null && source === BUN_PATTERN) commentPattern = { kind: CommentPatternKind.BunDefault };
    else commentPattern = { kind: CommentPatternKind.EslintDefault };
    const allowEmptyCase = objectBoolOr(object, "allowEmptyCase", false);
    const reportUnusedFallthroughComment = objectBoolOr(object, "reportUnusedFallthroughComment", false);
    return new NoFallthrough(commentPattern, oxlintPattern, allowEmptyCase, reportUnusedFallthroughComment);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoFallthrough>>): void {
    const stmtSwitch = stmt.asSwitch();
    if (stmtSwitch === null) return;
    const cases = stmtSwitch[1];
    let previous: Case | null = null;
    for (const case_ of cases.each(Case)) {
      const previous2 = previous;
      previous = case_ as Case | null;
      if (previous2 !== null) this.checkCase(previous2, case_, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNUSED_FALLTHROUGH_COMMENT: Message = Message.new(
  "unusedFallthroughComment",
  "Found a comment that would permit fallthrough, but case cannot fall through.",
);

const CASE: Message = Message.new("case", "Expected a 'break' statement before 'case'.");
const DEFAULT: Message = Message.new("default", "Expected a 'break' statement before 'default'.");

/** `commentPattern` */
const enum CommentPatternKind {
  /** Not set, so it's ESLint's `/falls?\s?through/iu`. */
  EslintDefault,
  /** `BUN_PATTERN` */
  BunDefault,
  Other,
}
type CommentPattern =
  | { readonly kind: CommentPatternKind.EslintDefault }
  | { readonly kind: CommentPatternKind.BunDefault }
  | { readonly kind: CommentPatternKind.Other; readonly value: Pinned<Regex> };

/** `commentPattern` in `bun lint`'s default config. It's matched by hand, so a run with no config never compiles a regular expression. */
const BUN_PATTERN: string = "(?i:falls?[\\s-]?through|no\\s?break)";

/** Looks for `first`, then at most one whitespace character or one of `separators`, then `second`. Ignores case. */
function hasWords(value: Bytes, first: Bytes, separators: Bytes, second: Bytes): boolean {
  if (first.length === 0) return false;
  const start = first[0];
  let rest = value;
  for (;;) {
    const at = indexOfAny(rest, twoBytes(start, upper(start)));
    if (at === null) break;
    rest = at <= rest.length ? cut(rest, at) : NOTHING;
    const after = stripPrefixIgnoringCase(rest, first);
    if (after !== null) {
      const separator: usize = after.length > 0 && containsChar(separators, after[0]) ? 1 : jsWhitespaceLen(after);
      const after2 = separator <= after.length ? cut(after, separator) : NOTHING;
      if (stripPrefixIgnoringCase(after2, second) !== null) return true;
    }
    rest = 1 <= rest.length ? cut(rest, 1) : NOTHING;
  }
  return false;
}

function commentPatternTest(self: CommentPattern, value: Bytes): boolean {
  switch (self.kind) {
    case CommentPatternKind.EslintDefault:
      return (
        hasWords(value, letters("fall"), NOTHING, letters("through")) || hasWords(value, letters("falls"), NOTHING, letters("through"))
      );
    case CommentPatternKind.BunDefault:
      return (
        hasWords(value, letters("fall"), letters("-"), letters("through")) ||
        hasWords(value, letters("falls"), letters("-"), letters("through")) ||
        hasWords(value, letters("no"), NOTHING, letters("break"))
      );
    case CommentPatternKind.Other:
      return self.value.test(value);
  }
}

/** True for `process.exit()`, `process.abort()`, or, in a type-checked file, any call that returns `never`. */
function neverReturns(e: Expr): boolean {
  const call = e.asCall();
  if (call === null) return false;
  const kind = call.callee().kind();
  const endsTheProcess = kind.kind === ExprKindTag.Dot && kind.obj.isIdent("process") && kind.name.name.isAny(["exit", "abort"]);
  return endsTheProcess || (types(e.file) !== null && e.ty().hasFlags(TYPE_FLAGS_NEVER));
}

/**
 * True if the code after `statement` can't run. ESLint's code paths only know `break`, `return`, `throw` and
 * `continue`. This also knows [calls that never return](never_returns).
 */
function neverCompletes(statement: Stmt): boolean {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Break:
    case StmtKindTag.Return:
    case StmtKindTag.Throw:
    case StmtKindTag.Continue:
      return true;
    case StmtKindTag.Expr:
      return neverReturns(kind.value);
    case StmtKindTag.Block: {
      const body = kind.value;
      return body.some(Stmt, stmt => neverCompletes(stmt));
    }
    case StmtKindTag.If:
      if (kind.no !== null) {
        const yes = kind.yes;
        const no = kind.no;
        return neverCompletes(yes) && neverCompletes(no);
      }
      break;
  }
  return false;
}

/**
 * oxlint reports everything between `previous`'s last statement and `case`, or the `}` of the block that contains the
 * comment.
 */
function oxlintSpan(previous: Case, case_: Case, comment: Span): Span {
  const body = previous.body();
  const endOfCase = previous.span().end;
  const stmt = body.first(Stmt);
  const stmt2 = stmt !== null && body.getLen(Stmt) === 1 ? stmt : null;
  let block: [Span, List<Stmt>] | null;
  if (stmt2 !== null) {
    const f = (it: Stmt): [Span, List<Stmt>] | null => {
      const span = it.span();
      const block = it.asBlock();
      if (block === null) return null;
      return [span, block];
    };
    block = f(stmt2);
  } else {
    block = null;
  }
  let start: u32;
  if (block !== null) {
    const [block2, statements] = block;
    const stmt = statements.last(Stmt);
    start = stmt !== null ? stmt.span().end : block2.start;
  } else {
    const stmt = body.last(Stmt);
    start = stmt !== null ? stmt.span().end : endOfCase;
  }
  let end: u32;
  done: {
    if (block !== null) {
      const block2 = block[0];
      if (comment.end <= block2.end) {
        end = block2.end;
        break done;
      }
    }
    end = case_.span().start;
  }
  return Span.new(start, end);
}
