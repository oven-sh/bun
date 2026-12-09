"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../../rust/bytes.ts";
import { u32OfFloat } from "../../../../rust/formatting.ts";
import { Vec, filled, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { immutableCountChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, jsLineBreakLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Func } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import { nodeSpan } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectNumber as lintOptionsObjectNumber, optionsNumber, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineCount, lineOf, lineSpan, lineText } from "../../source.ts";
import { Span } from "../../span.ts";
import { TokenKind, comments, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import {
  getFunctionHeadLoc,
  getFunctionNameWithKind as utilsAstUtilsGetFunctionNameWithKind,
  isCallee,
  isFunctionWithBody,
} from "../../utils/ast-utils.ts";
import { getFunctionNameWithKind as utilsOxlintGetFunctionNameWithKind } from "../../utils/oxlint.ts";
import { upperCaseFirst } from "../../utils/text.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum number of lines of code in a function. */
export class MaxLinesPerFunction implements Value {
  constructor(
    readonly max: u32,
    readonly skipsComments: boolean,
    readonly skipsBlankLines: boolean,
    readonly countsIifes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-lines-per-function", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().finish();
  }

  /** For each line number, and for 0, returns how many lines up to it count. */
  countLines(file: File): Vec<u32> {
    const commentOnlyLines = this.skipsComments && !file.language.isOxlint ? pinned(getCommentOnlyLines(file)) : pinned(new Vec<boolean>());
    let count: u32 = 0;
    const end = lineCount(file) + 1;
    const vec = pinned(new Vec<u32>());
    for (const item of [0] as const) vec.push(item);
    for (let i = 1; i < end; i++) {
      const isSkipped =
        (i < commentOnlyLines.length && commentOnlyLines.room[i] === true) ||
        ((this.skipsBlankLines as boolean) && isAllJsWhitespace(lineText(file, i)));
      count = (count + bitOf(!isSkipped)) >>> 0;
      vec.push(count);
    }
    return vec.moved();
  }

  /** Returns the number of line breaks in `span` if they're all `\n`. Otherwise the caller has to use the line table. */
  static countLineBreaks(span: Span, cx: Pinned<Cx<MaxLinesPerFunction, Pinned<Counts>>>): u32 | null {
    const text = slice(cx.base.file, span);
    const file = cx.base.file;
    if (cx.state.hasOtherLineBreaks === null) cx.state.hasOtherLineBreaks = hasOtherLineBreaks(file.hir.text);
    const hasOthers = cx.state.hasOtherLineBreaks && hasOtherLineBreaks(text);
    return !hasOthers ? immutableCountChar(text, 10) >>> 0 : null;
  }

  static new(options: Lasting<Json[]>): MaxLinesPerFunction {
    const object = optionsObject(options, 0);
    const objectNumber = lintOptionsObjectNumber(object, "max") ?? optionsNumber(options, 0);
    return new MaxLinesPerFunction(
      /* max */ objectNumber !== null ? u32OfFloat(objectNumber) : 50,
      /* skipsComments */ objectBoolOr(object, "skipComments", false),
      /* skipsBlankLines */ objectBoolOr(object, "skipBlankLines", false),
      /* countsIifes */ objectBoolOr(object, "IIFEs", false),
    );
  }

  start(file: File): Pinned<Counts> | null {
    "use inline";
    return file.hir.text.length >= this.max ? Counts.default() : null;
  }

  onFunc(func: Func, cx: Pinned<Cx<MaxLinesPerFunction, Pinned<Counts>>>): void {
    "use inline";
    if (func.hasBody() || (cx.base.file.language.isOxlint && isMethod(func))) this.addCandidate(func, cx);
  }

  finish(cx: Pinned<Cx<MaxLinesPerFunction, Pinned<Counts>>>): void {
    // The last candidate found to be short enough. Everything nested in it is short too, and comes before it in the
    // list.
    let short = Span.default();
    const all = cx.state.candidates.taken().all();
    for (let i = all.length - 1; i >= 0; i--) {
      const [func, span] = all[i];
      if (short.contains(span)) continue;
      const lineBreaks = MaxLinesPerFunction.countLineBreaks(span, cx);
      if (lineBreaks !== null && lineBreaks < this.max) short = span;
      else this.check(func, span, lineBreaks, cx);
    }
  }

  addCandidate(func: Func, cx: Pinned<Cx<MaxLinesPerFunction, Pinned<Counts>>>): void {
    "use noinline";
    // For oxlint a class method is a function even if it has no body.
    if (!isFunctionWithBody(func)) {
      if (!(cx.base.file.language.isOxlint && isMethod(func))) return;
      const owner = func.owner();
      if (!(owner.kind === NodeKind.Member && owner.value.parent().kind === NodeKind.Class)) return;
    }
    // A method or accessor counts from its first modifier or its name. oxlint counts from where the function
    // starts, which is after a method's name.
    const isOxlint = cx.base.file.language.isOxlint;
    const owner = func.owner();
    const kind = func.kind();
    const span =
      owner.kind === NodeKind.Member && !isOxlint
        ? owner.value.span()
        : owner.kind === NodeKind.Expr && (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter) && !isOxlint
          ? nodeSpan(owner.value.parent())
          : func.estreeSpan();
    if (span.len() < this.max) return;
    let countsIifes = this.countsIifes;
    if (!countsIifes) {
      const owner = func.owner();
      const kind = func.kind();
      const holds =
        kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter
          ? false
          : owner.kind === NodeKind.Expr
            ? isCallee(owner.value)
            : false;
      countsIifes = !holds;
    }
    if (countsIifes) cx.state.candidates.push([func, span]);
  }

  /** `span` is the part of `func` that's counted. `lineBreaks` is how many it contains, if known. */
  check(func: Func, span: Span, lineBreaks: u32 | null, cx: Pinned<Cx<MaxLinesPerFunction, Pinned<Counts>>>): void {
    const self = this;
    const file = cx.base.file;
    const isOxlint = cx.base.file.language.isOxlint;
    const lineBreaks2 = lineBreaks ?? (lineOf(file, span.end) - lineOf(file, span.start)) >>> 0;
    if (lineBreaks2 < self.max) return;
    let lineCount: u32 = (lineBreaks2 + 1) >>> 0;
    if (self.skipsComments || self.skipsBlankLines) {
      const first = lineOf(file, span.start);
      const last = lineOf(file, span.end);
      if (cx.state.lines === null) cx.state.lines = self.countLines(file);
      const counted = cx.state.lines;
      const line = Math.max(first - 1, 0);
      lineCount = Math.max((last < counted.length ? counted.room[last] : 0) - (line < counted.length ? counted.room[line] : 0), 0);
      if (isOxlint && self.skipsComments) {
        if (cx.state.comments === null) cx.state.comments = countCommentLinesAsOxlint(file);
        const comments = cx.state.comments;
        const offset = span.end;
        const at = partitionPoint(comments.room, 0, comments.length, it => it[0] < offset);
        let x2: [u32, u32] | null;
        if (at >= 1) {
          const at2 = at - 1;
          x2 = at2 < comments.length ? comments.room[at2] : null;
        } else {
          x2 = null;
        }
        const x3 = x2 !== null ? x2[1] : 0;
        const spanOffset = span.start;
        const at2 = partitionPoint(comments.room, 0, comments.length, it => it[0] < spanOffset);
        let x4: [u32, u32] | null;
        if (at2 >= 1) {
          const at = at2 - 1;
          x4 = at < comments.length ? comments.room[at] : null;
        } else {
          x4 = null;
        }
        lineCount = Math.max(lineCount - Math.max(x3 - (x4 !== null ? x4[1] : 0), 0), 0);
      }
      if (lineCount <= self.max) return;
    }
    // oxlint reports the whole function.
    let name: Pinned<Buf>;
    let reportSpan: Span;
    if (cx.base.file.language.isOxlint) {
      name = concat(letters("The "), utilsOxlintGetFunctionNameWithKind(func).bytes());
      reportSpan = func.estreeSpan();
    } else {
      const name2 = pinned(utilsAstUtilsGetFunctionNameWithKind(func));
      // Before ESLint 10, the report covers everything whose lines are counted.
      const reportSpan2 = cx.base.file.language.eslintMajor < 10 ? span : getFunctionHeadLoc(func);
      const caseFirst = upperCaseFirst(name2.bytes());
      const buf: Pinned<Buf> = caseFirst.kind === CowKind.Borrowed ? Buf.of(caseFirst.value) : caseFirst.value;
      name = buf;
      reportSpan = reportSpan2;
    }
    cx.report(reportSpan, EXCEED)
      .calledWith(func)
      .data<Pinned<Buf>>("name", name)
      .data<u32>("lineCount", lineCount)
      .data<u32>("maxLines", self.max)
      .drop();
  }
}

const EXCEED: Message = Message.new("exceed", "{{name}} has too many lines ({{lineCount}}). Maximum allowed is {{maxLines}}.");

/** ESLint's `getCommentOnlyLines`: for each line number, whether the line has only comments and whitespace. */
function getCommentOnlyLines(file: File): Vec<boolean> {
  const lines = pinned(vecOf(filled(lineCount(file) + 1, false)));
  const iterator = pinned(comments(file));
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    let start: u32 = lineOf(file, comment.raw.start);
    let end: u32 = lineOf(file, comment.raw.end);
    const before = tokenBefore(file, comment);
    if (before !== null && lineOf(file, before.raw.end) === start) start = (start + 1) >>> 0;
    const after = tokenAfter(file, comment);
    if (after !== null && lineOf(file, after.raw.start) === end) end = (end - 1) >>> 0;
    const end2 = end + 1;
    for (let line = start; line < end2; line++) if (line < lines.length) lines.room[line] = true;
  }
  return lines.moved();
}

/**
 * For each comment, returns its start and how many lines oxlint's `count_comment_lines` finds in the comments up to
 * and including it. It counts the lines that a comment has to itself. A line with two comments is a line of code.
 */
export function countCommentLinesAsOxlint(file: File): Vec<[u32, u32]> {
  let count: u32 = 0;
  const iterator = pinned(comments(file));
  const all = pinned(new Vec<[u32, u32]>());
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    const first = lineOf(file, comment.raw.start);
    const last = lineOf(file, comment.raw.end);
    const isFirst = isAllJsWhitespace(slice(file, Span.new(lineSpan(file, first).start, comment.raw.start)));
    const kind = comment.raw.kind;
    let x: u32;
    if (kind === TokenKind.Block) {
      const isLast = isAllJsWhitespace(slice(file, Span.new(comment.raw.end, lineSpan(file, last).end)));
      x = Math.max(((last + bitOf(isLast)) >>> 0) - ((first + bitOf(!isFirst)) >>> 0), 0);
    } else {
      x = bitOf(isFirst && startsWithText(comment.text(), "//"));
    }
    count = (count + x) >>> 0;
    all.push([comment.raw.start, count]);
  }
  return all.moved();
}

/** True if a line of `text` ends with anything other than `\n`. */
function hasOtherLineBreaks(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    const at = indexOfAny(rest, letters("\r\xe2"));
    if (at === null) break;
    rest = at <= rest.length ? cut(rest, at) : NOTHING;
    if (jsLineBreakLen(rest) > 0) return true;
    rest = 1 <= rest.length ? cut(rest, 1) : NOTHING;
  }
  return false;
}

function isMethod(func: Func): boolean {
  "use inline";
  const kind = func.kind();
  if (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter || kind === FnKind.Constructor) return true;
  return false;
}

/** Per-file data, computed once when it's first needed. */
export class Counts implements Value {
  constructor(
    /** The functions long enough to have too many lines, each with the span that's counted. */
    readonly candidates: Inline<Pinned<Vec<[Func, Span]>>>,
    /** `hasOtherLineBreaks` for the file. */
    public hasOtherLineBreaks: boolean | null,
    /** The result of `MaxLinesPerFunction.countLines`. */
    public lines: Pinned<Vec<u32>> | null,
    /** The result of `countCommentLinesAsOxlint`. */
    public comments: Pinned<Vec<[u32, u32]>> | null,
  ) {}

  moved(): Counts {
    return new Counts(this.candidates.moved(), this.hasOtherLineBreaks, this.lines, this.comments);
  }

  static default(): Counts {
    "use inline";
    return new Counts(/* candidates */ new Vec<[Func, Span]>(), /* hasOtherLineBreaks */ null, /* lines */ null, /* comments */ null);
  }
}
