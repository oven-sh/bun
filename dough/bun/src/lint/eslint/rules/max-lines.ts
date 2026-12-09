"use on demand";
"use among threads";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { span } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { countCommentLinesAsOxlint } from "./max-lines-per-function.ts";
import {
  objectBoolOr,
  objectUsize as lintOptionsObjectUsize,
  optionsNumber as lintOptionsOptionsNumber,
  optionsObject,
} from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineCount, lineOf, lineSpan, lineText } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, comments, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum number of lines per file. */
export class MaxLines implements Value {
  constructor(
    readonly max: usize,
    readonly skipComments: boolean,
    readonly skipBlankLines: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-lines", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): MaxLines {
    const object = optionsObject(options, 0);
    const objectUsize = lintOptionsObjectUsize(object, "max");
    let x: usize | null;
    if (objectUsize !== null) {
      x = objectUsize;
    } else {
      const optionsNumber = lintOptionsOptionsNumber(options, 0);
      x = optionsNumber !== null ? usizeOfFloat(optionsNumber) : null;
    }
    return new MaxLines(x ?? 300, objectBoolOr(object, "skipComments", false), objectBoolOr(object, "skipBlankLines", false));
  }

  finish(cx: Pinned<Cx<MaxLines>>): void {
    const file = cx.base.file;
    let count: u32 = lineCount(file);
    // A line break at the end of the file doesn't start another line.
    if (count > 1 && lineSpan(file, count).isEmpty()) count = (count - 1) >>> 0;
    if (count <= this.max) return;
    // oxlint subtracts the comment lines from the non-blank lines, so a blank line inside a comment is subtracted
    // twice. It reports at the last byte of the file.
    if (cx.base.file.language.isOxlint) {
      let lines: usize;
      if (this.skipBlankLines) {
        const end = count + 1;
        let count2 = 0;
        for (let line = 1; line < end; line++) {
          if (!!isAllJsWhitespace(lineText(file, line))) continue;
          count2++;
        }
        lines = count2;
      } else {
        lines = count;
      }
      let commentLines: usize;
      if (this.skipComments) {
        const list = pinned(countCommentLinesAsOxlint(file));
        commentLines = list.length > 0 ? list.room[list.length - 1][1] : 0;
      } else {
        commentLines = 0;
      }
      const actual = Math.max(Math.max(lines, 1) - commentLines, 0);
      if (actual > this.max) {
        cx.report(Span.empty(Math.max(span(file).end - 1, 0)), EXCEED)
          .data<usize>("max", this.max)
          .data<usize>("actual", actual)
          .drop();
      }
      return;
    }
    const isCommentLine = pinned(new Vec<boolean>());
    if (this.skipComments) {
      isCommentLine.resize(count + 2, false);
      const iterator = pinned(comments(file));
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        const [start, end]: [u32, u32] = linesWithoutCode(file, comment);
        const end2 = end + 1;
        for (let line = start; line < end2; line++) if (line < isCommentLine.length) isCommentLine.room[line] = true;
      }
    }
    let actual: usize = 0;
    let firstExcess: u32 | null = null;
    const end = count + 1;
    for (let line = 1; line < end; line++) {
      if (
        ((this.skipBlankLines as boolean) && isAllJsWhitespace(lineText(file, line))) ||
        (line < isCommentLine.length && isCommentLine.room[line] === true)
      )
        continue;
      if (actual === this.max) firstExcess = line as u32 | null;
      actual++;
    }
    if (firstExcess !== null) {
      cx.report(Span.new(lineSpan(file, firstExcess).start, span(file).end), EXCEED)
        .data<usize>("max", this.max)
        .data<usize>("actual", actual)
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const EXCEED: Message = Message.new("exceed", "File has too many lines ({{actual}}). Maximum allowed is {{max}}.");

/**
 * ESLint's `getLinesWithoutCode`: the first and last of `comment`'s lines that have no code on them. The `#!` line
 * counts as code there, but no comment shares a line with it.
 */
function linesWithoutCode(file: File, comment: TokensToken): [u32, u32] {
  let start: u32 = lineOf(file, comment.raw.start);
  let end: u32 = lineOf(file, comment.raw.end);
  const before = tokenBefore(file, comment);
  if (before !== null && lineOf(file, before.raw.end) === start) start = (start + 1) >>> 0;
  const after = tokenAfter(file, comment);
  if (after !== null && lineOf(file, after.raw.start) === end) end = (end - 1) >>> 0;
  return [start, end];
}
