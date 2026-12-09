"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, trimAsciiStart } from "../../../../rust/buf.ts";
import { NOTHING, cut, isAsciiBlank } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsStmt } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { type TokensToken, commentsBefore, lastToken, tokenAfter, tokenBefore, tokensIn } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { areBracesNecessary, areBracesNecessaryIf, canTokensBeAdjacent } from "../../utils/ast-utils.ts";
import { isSemicolonToken } from "../../utils/eslint-utils/token-predicate.ts";
import { getNodeByRangeIndex } from "../../utils/estree-compat.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const LOOPS: [StmtTag, StmtTag, StmtTag, StmtTag, StmtTag] = [StmtTag.While, StmtTag.DoWhile, StmtTag.For, StmtTag.ForIn, StmtTag.ForOf];
const ON_TABLE: Lasting<StmtTag[]> = [LOOPS[0], LOOPS[1], LOOPS[2], LOOPS[3], LOOPS[4]];

/** Enforce consistent brace style for all control statements. */
export class Curly implements Value {
  constructor(
    readonly mode: Mode,
    readonly isConsistent: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("curly", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]).withStmts(ON_TABLE).finish();
  }

  prepareCheck(body: Stmt, name: string, hasCondition: boolean): Check {
    if (this.mode === Mode.All) return new Check(body, name, hasCondition, /* actual */ body.asBlock() !== null, /* expected */ true);
    const block = body.asBlock();
    let only: Stmt | null;
    if (block !== null) {
      const stmt = block.first(Stmt);
      only = stmt !== null && block.getLen(Stmt) === 1 ? stmt : null;
    } else {
      only = null;
    }
    const isOxlint = body.file.language.isOxlint;
    const mode = this.mode as Mode;
    let expected: boolean | null;
    matched: {
      switch (mode) {
        case Mode.All:
          expected = true;
          break matched;
      }
      if (
        block !== null &&
        (only === null || (isOxlint ? areBracesNecessaryIf(body, () => isFollowedByElseForOxlint(body)) : areBracesNecessary(body)))
      ) {
        expected = true;
        break matched;
      }
      switch (mode) {
        case Mode.Multi:
          expected = false;
          break;
        case Mode.MultiLine:
          if (isOxlint) {
            expected = !isCollapsedOneLinerForOxlint(body) || null;
            break;
          }
          expected = !isCollapsedOneLiner(body) || null;
          break;
        default:
          expected =
            only !== null
              ? holdsFor(only, only2 => !isOneLiner(only2) || commentsBefore(body.file, only2).next() !== null)
              : !isOneLiner(body);
          break;
      }
    }
    return new Check(body, name, hasCondition, /* actual */ block !== null, expected);
  }

  report(check_: Check, chains: Pinned<AncestorMemo<Stmt>>, cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    const body = check_.body;
    const chain = cx.base.file.language.isOxlint ? firstOfChain(body, chains) : null;
    const expected = check_.expected;
    if (expected !== null && expected && !check_.actual) {
      const message = check_.hasCondition ? MISSING_CURLY_AFTER_CONDITION : MISSING_CURLY_AFTER;
      const gone = pinned(
        pinned(
          (chain !== null ? pinned(cx.report(body, message).calledWith(chain)) : pinned(cx.report(body, message))).data(
            "name",
            check_.name,
          ),
        ).fix((fixer: File): Pinned<Fix> => fixerReplace<Stmt, Pinned<Buf>>(fixer, body, concat(letters("{"), body.text(), letters("}")))),
      );
      gone.drop();
      return;
    }
    if (expected !== null && !expected && check_.actual) {
      const message = check_.hasCondition ? UNEXPECTED_CURLY_AFTER_CONDITION : UNEXPECTED_CURLY_AFTER;
      const gone = pinned(
        pinned(
          (chain !== null ? pinned(cx.report(body, message).calledWith(chain)) : pinned(cx.report(body, message))).data(
            "name",
            check_.name,
          ),
        ).fix(fixer => removeBraces(fixer, body)),
      );
      gone.drop();
    }
  }

  /** Saves `check` for `Curly.reportAll` if there's something to report. */
  static note(check_: Check, cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    "use inline";
    const expected = check_.expected;
    if (expected !== null && expected !== check_.actual) cx.state.push(check_);
  }

  /**
   * For nested bodies, only the outermost fix can be applied, and each fix contains its body's whole text. So the
   * outermost bodies are reported first, because a rule that reports more than it's allowed to loses its last
   * reports.
   */
  reportAll(cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    const checks = pinned(cx.state.taken());
    sortSliceUnstableByKey(checks.all(), it => it.body.span().start, u32Cmp);
    const chains = pinned(AncestorMemo.default<Stmt>());
    for (const check_ of checks.all()) this.report(check_, chains, cx);
  }

  /** Checks the whole `if`, `else if`, `else` chain that starts with `first`. */
  checkIf(first: Stmt, cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    // Each link of the chain is checked on its own.
    if (!this.isConsistent) {
      const firstIf = first.asIf();
      if (firstIf !== null) {
        const [, yes, no] = firstIf;
        Curly.note(this.prepareCheck(yes, "if", true), cx);
        if (no !== null && no.tag() !== StmtTag.If) Curly.note(this.prepareCheck(no, "else", false), cx);
      }
      return;
    }
    const parent = first.parent();
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const if2 = parent2.asIf();
      if (if2 !== null && if2[2] !== null && if2[2].eq(first)) return;
    }
    const checks = pinned(new Vec<Check>(112));
    let current: Stmt | null = first;
    for (;;) {
      const expr: [Expr, Stmt, Stmt | null] | null = current !== null ? current.asIf() : null;
      if (expr === null) break;
      const yes = expr[1];
      const no: Stmt | null = expr[2];
      checks.push(this.prepareCheck(yes, "if", true));
      current = no;
    }
    if (current !== null) checks.push(this.prepareCheck(current, "else", false));
    const expected = checks.all().some(x => x.expected ?? x.actual);
    const checks2 = checks.all();
    for (let i = 0; i < checks2.length; i++) checks2[i] = checks2[i].withExpected(expected);
    for (const check_ of checks.all()) Curly.note(check_, cx);
  }

  checkLoop(statement: Stmt, cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    const kind = statement.kind();
    let body: Stmt;
    let name: string;
    let hasCondition: boolean;
    switch (kind.kind) {
      case StmtKindTag.While:
        body = kind.body;
        name = "while";
        hasCondition = true;
        break;
      case StmtKindTag.DoWhile:
        body = kind.body;
        name = "do";
        hasCondition = false;
        break;
      case StmtKindTag.For:
        body = kind.body;
        name = "for";
        hasCondition = true;
        break;
      case StmtKindTag.ForIn:
        body = kind.body;
        name = "for-in";
        hasCondition = false;
        break;
      case StmtKindTag.ForOf:
        body = kind.body;
        name = "for-of";
        hasCondition = false;
        break;
      default:
        return;
    }
    Curly.note(this.prepareCheck(body, name, hasCondition), cx);
  }

  static new(options: Lasting<Json[]>): Curly {
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new Curly(
      optionsStr !== null && optionsStr === "multi"
        ? Mode.Multi
        : optionsStr !== null && optionsStr === "multi-line"
          ? Mode.MultiLine
          : optionsStr !== null && optionsStr === "multi-or-nest"
            ? Mode.MultiOrNest
            : Mode.All,
      lintOptionsOptionsStr(options, 1) === "consistent",
    );
  }

  start(file: File): Pinned<Vec<Check>> | null {
    if (file.hasStmts([StmtTag.If]) || file.hasStmts_5(LOOPS)) return new Vec<Check>();
    return null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    if (stmt.tag() === StmtTag.If) {
      this.checkIf(stmt, cx);
      return;
    }
    this.checkLoop(stmt, cx);
  }

  finish(cx: Pinned<Cx<Curly, Pinned<Vec<Check>>>>): void {
    this.reportAll(cx);
  }
}

const enum Mode {
  All,
  Multi,
  MultiLine,
  MultiOrNest,
}

const MISSING_CURLY_AFTER: Message = Message.new("missingCurlyAfter", "Expected { after '{{name}}'.");
const MISSING_CURLY_AFTER_CONDITION: Message = Message.new("missingCurlyAfterCondition", "Expected { after '{{name}}' condition.");
const UNEXPECTED_CURLY_AFTER: Message = Message.new("unexpectedCurlyAfter", "Unnecessary { after '{{name}}'.");
const UNEXPECTED_CURLY_AFTER_CONDITION: Message = Message.new("unexpectedCurlyAfterCondition", "Unnecessary { after '{{name}}' condition.");

/** The return value of ESLint's `prepareCheck`. */
export class Check implements Value {
  constructor(
    readonly body: Stmt,
    readonly name: string,
    readonly hasCondition: boolean,
    /** True if the body is a block. */
    readonly actual: boolean,
    /** True if it should be one. `null` if either is fine. */
    readonly expected: boolean | null,
  ) {}

  withExpected(value: boolean | null): Check {
    "use inline";
    return new Check(this.body, this.name, this.hasCondition, this.actual, /* expected */ value);
  }
}

/** Returns the line where `statement`'s last token ends, not counting a `;`. */
function lastLineExcludingSemicolon(statement: Stmt): u32 | null {
  const file = statement.file;
  const lastLastToken = lastToken(file, statement);
  if (lastLastToken === null) return null;
  const semicolonToken = isSemicolonToken(lastLastToken);
  let last: TokensToken;
  if (semicolonToken) {
    const before = tokenBefore(file, lastLastToken);
    if (before === null) return null;
    last = before;
  } else {
    last = lastLastToken;
  }
  return lineOf(file, last.raw.end);
}

/** True if `statement` ends on the same line as the token before it. */
function isCollapsedOneLiner(statement: Stmt): boolean {
  "use inline";
  const file = statement.file;
  const token = tokenBefore(file, statement);
  const before = token !== null ? lineOf(file, token.raw.start) : null;
  return before !== null && before === lastLineExcludingSemicolon(statement);
}

/**
 * oxlint's `isCollapsedOneLiner`: there's no line break between whatever comes before `statement`, even a comment,
 * and the end of `statement` without its `;`. So a `;` by itself on the next line doesn't count.
 */
function isCollapsedOneLinerForOxlint(statement: Stmt): boolean {
  const file = statement.file;
  const to = statement.span().start;
  const before = to <= file.hir.text.length ? cut(file.hir.text, 0, to) : NOTHING;
  const lastPosition = lastPositionFrom(0, before.length, i => !isAsciiBlank(before[i]));
  const before2 = lastPosition !== null ? ((lastPosition >>> 0) + 1) >>> 0 : 0;
  return lineOf(file, before2) === lineOf(file, endWithoutSemicolonForOxlint(statement));
}

/**
 * Returns where `statement`'s text ends, without the `;` and whitespace at its end. A comment before the `;` is
 * included.
 */
function endWithoutSemicolonForOxlint(statement: Stmt): u32 {
  const all = statement.text();
  const last = lastPositionFrom(0, all.length, i => {
    const it = all[i];
    return !isAsciiBlank(it) && it !== ch(";");
  });
  return (statement.span().start + (last !== null ? ((last >>> 0) + 1) >>> 0 : 0)) >>> 0;
}

/**
 * oxlint's `is_followed_by_else_keyword`: it skips one character after the block, and requires a space, `;` or `{`
 * after the `else`, or where the `else` would be.
 */
function isFollowedByElseForOxlint(block: Stmt): boolean {
  const from = block.span().end;
  const rest = from <= block.file.hir.text.length ? cut(block.file.hir.text, from) : NOTHING;
  let skipped: usize;
  if ((rest.length >= 2 && rest[0] === 13 && rest[1] === 10) || (rest.length >= 2 && rest[0] === 10 && rest[1] === 13)) {
    skipped = 2;
  } else {
    if (rest.length === 0) return false;
    skipped = wtf8CodepointAt(rest, 0)[1];
  }
  let rest2 = trimAsciiStart(skipped <= rest.length ? cut(rest, skipped) : NOTHING);
  for (;;) {
    const after = stripPrefix(rest2, "else");
    if (after === null) break;
    rest2 = after;
  }
  if (rest2.length > 0 && (rest2[0] === 32 || rest2[0] === 59 || rest2[0] === 123)) return true;
  return false;
}

function isOneLiner(statement: Stmt): boolean {
  const file = statement.file;
  if (file.language.isOxlint && statement.tag() !== StmtTag.Empty)
    return lineOf(file, statement.span().start) === lineOf(file, endWithoutSemicolonForOxlint(statement));
  return statement.tag() === StmtTag.Empty || lastLineExcludingSemicolon(statement) === lineOf(statement.file, statement.span().start);
}

/** True if the contents of the block that `closing` ends need a `;` after them once the braces are removed. */
function needsSemicolon(file: File, closing: TokensToken): boolean {
  const before = tokenBefore(file, closing);
  const after = tokenAfter(file, closing);
  if (!(before !== null && after !== null)) return false;
  if (isSemicolonToken(before)) return false;
  // A `;` after a block would be a separate statement, which an `else` can't follow. After the body of a function
  // expression or arrow function, it ends the statement.
  const nodeByRangeIndex = getNodeByRangeIndex(file, before.raw.start);
  const endsWithBlock =
    nodeByRangeIndex.kind === NodeKind.Stmt
      ? nodeByRangeIndex.value.asBlock() !== null
      : nodeByRangeIndex.kind === NodeKind.Func
        ? nodeByRangeIndex.value.kind() === FnKind.Decl &&
          isSomeAnd(nodeByRangeIndex.value.bodySpan(), bodySpan => bodySpan.end === before.raw.end)
        : false;
  if (endsWithBlock) return false;
  const holds =
    lineOf(file, before.raw.end) === lineOf(file, after.raw.start) ||
    holdsFor(
      after.text(),
      all => all.length > 0 && (all[0] === 40 || all[0] === 91 || all[0] === 47 || all[0] === 96 || all[0] === 43 || all[0] === 45),
    );
  return holds || before.isPunctuator("++") || before.isPunctuator("--");
}

/** Removes the braces of the block `body`. */
function removeBraces(fixer: File, body: Stmt): Pinned<Fix> | null {
  const span = body.span();
  // oxlint just removes the braces, and adds a space after a `do`.
  if (fixer.language.isOxlint) {
    const parent = body.parent();
    const isAfterDo = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.DoWhile;
    const space = isAfterDo ? letters(" ") : NOTHING;
    return fixerReplace<Stmt, Pinned<Buf>>(fixer, body, concat(space, slice(fixer, span.shrink(1, 1))));
  }
  const before = tokenBefore(fixer, body);
  if (before === null) return null;
  let needsPrecedingSpace = before.raw.end === span.start;
  if (needsPrecedingSpace) {
    const left = tokenBefore(fixer, body);
    if (left === null) return null;
    const iterator = pinned(tokensIn(fixer, body));
    let right: TokensToken | null = null;
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(count++ >= 1)) continue;
      right = next;
      break;
    }
    if (right === null) return null;
    needsPrecedingSpace = !canTokensBeAdjacent(left, right);
  }
  const closing = lastToken(fixer, body);
  if (closing === null) return null;
  if (needsSemicolon(fixer, closing)) return null;
  const replaced = pinned(new Buf(span.len()));
  if (needsPrecedingSpace) replaced.push(ch(" "));
  replaced.add(slice(fixer, span.shrink(1, 1)));
  return fixerReplace<Stmt, Pinned<Buf>>(fixer, body, replaced);
}

/**
 * Returns the first `if` of the `if`, `else if`, `else` chain that `body` is a branch of. oxlint's rule is called with
 * it and walks the chain.
 */
function firstOfChain(body: Stmt, chains: Pinned<AncestorMemo<Stmt>>): Stmt | null {
  const link = nodeAsStmt(body.parent());
  if (!(link !== null && link.tag() === StmtTag.If)) return null;
  return chains.find({ kind: NodeKind.Stmt, value: link }, (link2: Node, parent: Node): Stmt | null => {
    const link3 = nodeAsStmt(link2);
    if (link3 === null) return null;
    const stmt = nodeAsStmt(parent);
    const outerIf = stmt !== null ? stmt.asIf() : null;
    return !(outerIf !== null && outerIf[2] !== null && outerIf[2].eq(link3)) ? link3 : null;
  });
}
