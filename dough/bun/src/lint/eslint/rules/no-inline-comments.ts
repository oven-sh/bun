"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { ch } from "dough";
import {
  containsJsLineBreak,
  jsLineBreakLen,
  jsLineBreakLenBack,
  jsWhitespaceLen,
  jsWhitespaceLenBack,
  trimJsWhitespace,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { hasBom } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectRegex, objectStr as lintOptionsObjectStr, optionsObject } from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { TokenKind, type TokensToken, comments } from "../../tokens/index.ts";
import { isDirectiveComment } from "../../utils/ast-utils.ts";
import { estreeTypeAt } from "../../utils/estree-type-at.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow inline comments after code. */
export class NoInlineComments implements Value {
  constructor(readonly ignorePattern: Pinned<Regex> | null) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-inline-comments", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  testCodeAroundComment(comment: TokensToken, cx: Pinned<Cx<NoInlineComments>>): void {
    const text = cx.base.file.hir.text;
    const head = comment.raw.start <= text.length ? cut(text, 0, comment.raw.start) : NOTHING;
    const before = upToLastOnLine(head);
    const after = fromFirstOnLine(comment.raw.end <= text.length ? cut(text, comment.raw.end) : NOTHING);
    // For oxlint a byte order mark counts as code on the first line.
    const isAfterMark = cx.base.file.language.isOxlint && hasBom(cx.base.file) && !containsJsLineBreak(head);
    if (before === null && after === null && !isAfterMark) return;
    const ignorePattern = this.ignorePattern;
    if (ignorePattern !== null && ignorePattern.test(comment.commentValue())) return;
    const holds = before === null || isSomeAnd(stripSuffix(before, "{"), stripSuffix2 => upToLastOnLine(stripSuffix2) === null);
    const holds2 = holds && (after === null || isSomeAnd(stripPrefix(after, "}"), stripPrefix2 => fromFirstOnLine(stripPrefix2) === null));
    if (holds2 && estreeTypeAt(cx.base.file, comment.raw.start) === "JSXEmptyExpression") return;
    // Without a config, both tools' directive comments count.
    const isDirective = cx.base.file.language.isOxlint
      ? isDirectiveForOxlint(comment)
      : (!(cx.base.file.language.isOxlint as boolean) && cx.base.file.language.hasNoForeignConfig && isDirectiveForOxlint(comment)) ||
        isDirectiveComment(comment);
    if (isDirective) return;
    cx.report(comment, UNEXPECTED_INLINE_COMMENT).drop();
  }

  static new(options: Lasting<Json[]>): NoInlineComments {
    "use inline";
    const object = optionsObject(options, 0);
    const objectStr = lintOptionsObjectStr(object, "ignorePattern");
    return new NoInlineComments(objectStr !== null && objectStr === "" ? null : objectRegex(object, "ignorePattern", "u"));
  }

  finish(cx: Pinned<Cx<NoInlineComments>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.raw.kind !== TokenKind.Shebang) this.testCodeAroundComment(comment, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_INLINE_COMMENT: Message = Message.new("unexpectedInlineComment", "Unexpected comment inline with code.");

/** oxlint's `isDirectiveComment`: it also accepts `oxlint-disable`, but not `/* global a * /` or `/* exported a * /`. */
function isDirectiveForOxlint(comment: TokensToken): boolean {
  const value = trimJsWhitespace(comment.commentValue());
  const afterName = stripPrefix(value, "eslint") ?? stripPrefix(value, "oxlint");
  const x = afterName !== null ? (afterName.length > 0 ? afterName[0] : null) : null;
  if (x !== null && x === ch("-")) return true;
  if (x !== null && (x === ch(" ") || x === 9)) return comment.raw.kind === TokenKind.Block;
  return false;
}

/** Returns `text` up to the last non-whitespace on its last line. `null` if that line is blank. */
function upToLastOnLine(text: Bytes): Bytes | null {
  while (text.length !== 0 && jsLineBreakLenBack(text) === 0) {
    const len = jsWhitespaceLenBack(text);
    if (len === 0) return text;
    const to = text.length - len;
    if (to > text.length) return null;
    text = cut(text, 0, to);
  }
  return null;
}

/** Returns `text` from the first non-whitespace on its first line. `null` if that line is blank. */
function fromFirstOnLine(text: Bytes): Bytes | null {
  while (text.length !== 0 && jsLineBreakLen(text) === 0) {
    const len = jsWhitespaceLen(text);
    if (len === 0) return text;
    if (len > text.length) return null;
    text = cut(text, len);
  }
  return null;
}
