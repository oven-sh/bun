"use on demand";
"use among threads";
import { concat } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import type { Expr } from "../../ast/expr.ts";
import { backslashes, slice } from "../../ast/index.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, tokens } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `\8` and `\9` escape sequences in string literals. */
export class NoNonoctalDecimalEscape implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-nonoctal-decimal-escape", Kind.Suggestion).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.String]).finish();
  }

  static new(given: Lasting<Json[]>): NoNonoctalDecimalEscape {
    return new NoNonoctalDecimalEscape();
  }

  start(file: File): Pinned<Vec<u32>> | null {
    const text = file.hir.text;
    return backslashes(file).some(x => {
      const at = x + 1;
      return at < text.length && (text[at] === 56 || text[at] === 57);
    })
      ? new Vec<u32>()
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNonoctalDecimalEscape, Pinned<Vec<u32>>>>): void {
    if (!hasDecimalEscape(e.text())) return;
    cx.state.push(e.span().start);
    if (!e.isJsxText() && !e.isJsxTagName()) noNonoctalDecimalEscapeCheck(e.span(), cx);
  }

  finish(cx: Pinned<Cx<NoNonoctalDecimalEscape, Pinned<Vec<u32>>>>): void {
    sortPart(cx.state.room, 0, cx.state.length, (x, y) => orderOf(x, y));
    const iterator = pinned(tokens(cx.base.file));
    for (;;) {
      const token = iterator.next();
      if (token === null) break;
      if (
        token.raw.kind === TokenKind.String &&
        hasDecimalEscape(token.text()) &&
        searchBy(cx.state.all(), x => orderOf(x, token.raw.start)) instanceof ThrownUsize
      )
        noNonoctalDecimalEscapeCheck(token.span(), cx);
    }
  }
}

const DECIMAL_ESCAPE: Message = Message.new("decimalEscape", "Don't use '{{decimalEscape}}' escape sequence.");

const REFACTOR: Message = Message.new(
  "refactor",
  "Replace '{{original}}' with '{{replacement}}'. This maintains the current functionality.",
);

const ESCAPE_BACKSLASH: Message = Message.new(
  "escapeBackslash",
  "Replace '{{original}}' with '{{replacement}}' to include the actual backslash character.",
);

function hasDecimalEscape(text: Bytes): boolean {
  let at: usize = 0;
  while (at <= text.length) {
    const rest = cut(text, at);
    const index = indexOfCharUsize(rest, ch("\\"));
    if (index === null) break;
    at += index + 1;
    if (at < text.length && (text[at] === 56 || text[at] === 57)) return true;
  }
  return false;
}

/** `escape` is the `\8` or `\9`. `followsNullEscape` is true if a `\0` comes right before it. */
function noNonoctalDecimalEscapeReport(
  escape: Span,
  followsNullEscape: boolean,
  cx: Pinned<Cx<NoNonoctalDecimalEscape, Pinned<Vec<u32>>>>,
): void {
  const original = slice(cx.base.file, escape);
  const digit = slice(cx.base.file, escape.shrink(1, 0));
  const report = pinned(cx.report(escape, DECIMAL_ESCAPE).data("decimalEscape", original));
  let reportLives = true;
  try {
    let report2: Pinned<Report>;
    if (followsNullEscape) {
      // `\08` would be a legacy octal escape.
      const both = Span.new((escape.start - 2) >>> 0, escape.end);
      const nullAndDigit = pinned(concat(letters("\\u0000"), digit));
      const escapedDigit = pinned(concat(letters("\\u003"), digit));
      reportLives = false;
      report2 = report
        .suggestWith(
          REFACTOR,
          [
            ["original", slice(cx.base.file, both)],
            ["replacement", nullAndDigit.bytes()],
          ],
          (fixer: File): Pinned<Fix> => fixerReplace(fixer, both, nullAndDigit.bytes()),
        )
        .suggestWith(
          REFACTOR,
          [
            ["original", original],
            ["replacement", escapedDigit.bytes()],
          ],
          (fixer: File): Pinned<Fix> => fixerReplace(fixer, escape, escapedDigit.bytes()),
        );
    } else {
      reportLives = false;
      report2 = report.suggestWith(
        REFACTOR,
        [
          ["original", original],
          ["replacement", digit],
        ],
        (fixer: File): Pinned<Fix> => fixerReplace(fixer, escape, digit),
      );
    }
    let report2Lives = true;
    try {
      const escapedBackslash = pinned(concat(letters("\\"), original));
      report2Lives = false;
      const gone = pinned(
        report2.suggestWith(
          ESCAPE_BACKSLASH,
          [
            ["original", original],
            ["replacement", escapedBackslash.bytes()],
          ],
          (fixer: File): Pinned<Fix> => fixerReplace(fixer, escape, escapedBackslash.bytes()),
        ),
      );
      gone.drop();
      return;
    } finally {
      if (report2Lives) report2.drop();
    }
  } finally {
    if (reportLives) report.drop();
  }
}

/** `literal` is a string including its quotes. */
function noNonoctalDecimalEscapeCheck(literal: Span, cx: Pinned<Cx<NoNonoctalDecimalEscape, Pinned<Vec<u32>>>>): void {
  const raw = slice(cx.base.file, literal);
  let at: usize = 0;
  let followsNullEscape: boolean = false;
  for (;;) {
    if (at >= raw.length) break;
    const byte = raw[at];
    if (byte !== ch("\\")) {
      at += 1;
      followsNullEscape = false;
      continue;
    }
    const at3 = at + 1;
    if (at3 < raw.length && (raw[at3] === ch("8") || raw[at3] === ch("9"))) {
      const start = (literal.start + (at >>> 0)) >>> 0;
      noNonoctalDecimalEscapeReport(Span.new(start, (start + 2) >>> 0), followsNullEscape, cx);
      // oxlint stops at a line continuation.
      followsNullEscape = false;
    } else {
      if (at3 < raw.length && raw[at3] === 10 && cx.base.file.language.isOxlint) return;
      const escaped = at3 < raw.length ? raw[at3] : null;
      followsNullEscape = escaped === ch("0");
    }
    at += 2;
  }
}
