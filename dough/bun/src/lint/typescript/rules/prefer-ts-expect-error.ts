"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, startsWith } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, split } from "../../../bun-core/string/immutable.ts";
import { type JsLines, jsLines, jsLinesNext, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { TokenKind, type TokensToken, comments } from "../../tokens/index.ts";
import { afterCommentDecoration } from "../../utils/oxlint.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using `@ts-expect-error` over `@ts-ignore`. */
export class PreferTsExpectError implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-ts-expect-error", Kind.Problem).withFixable(Fixable.Code).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): PreferTsExpectError {
    return new PreferTsExpectError();
  }

  start(file: File): true | null {
    const iterator = pinned(comments(file));
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (contains(next.text(), TS_IGNORE)) {
        found = true;
        break;
      }
    }
    return found ? true : null;
  }

  finish(cx: Pinned<Cx<PreferTsExpectError>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (;;) {
      const comment = iterator.next();
      if (comment === null) break;
      const isOxlint = cx.base.file.language.isOxlint;
      if (!(isOxlint ? isValidTsIgnorePresentForOxlint(comment) : isValidTsIgnorePresent(comment))) continue;
      const gone = pinned(
        cx.report(comment, PREFER_EXPECT_ERROR_COMMENT).fix((fixer): Pinned<Fix> | null => {
          const self_ = comment.commentValue();
          const at = indexOf(self_, TS_IGNORE);
          if (at === null) return null;
          const isLineComment = comment.raw.kind === TokenKind.Line;
          const open = isLineComment ? letters("//") : letters("/*");
          const close = isLineComment ? NOTHING : letters("*/");
          // oxlint replaces every occurrence in the comment.
          if (isOxlint) {
            const iterator = split(self_, TS_IGNORE);
            const parts = pinned(new Vec<Bytes>());
            for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
            const buf = pinned(new Buf());
            let isFirst = true;
            for (const part of parts.all()) {
              if (!isFirst) buf.addText("@ts-expect-error");
              isFirst = false;
              buf.add(part);
            }
            return fixerReplace<TokensToken, Pinned<Buf>>(fixer, comment, concat(open, buf.bytes(), close));
          }
          const after = cut(self_, at + TS_IGNORE.length);
          return fixerReplace<TokensToken, Pinned<Buf>>(
            fixer,
            comment,
            concat(open, cut(self_, 0, at), letters("@ts-expect-error"), after, close),
          );
        }),
      );
      gone.drop();
    }
  }
}

const PREFER_EXPECT_ERROR_COMMENT: Message = Message.new(
  "preferExpectErrorComment",
  'Use "@ts-expect-error" to ensure an error is actually being suppressed.',
);

const TS_IGNORE: Bytes = bytesOf("@ts-ignore");

/** `/^\s*\/?\s*@ts-ignore/` for a line comment, `/^\s*(?:\/|\*)*\s*@ts-ignore/` for the last line of a block comment. */
function isValidTsIgnorePresent(comment: TokensToken): boolean {
  const text = comment.commentValue();
  const kind = comment.raw.kind;
  let rest: Bytes;
  if (kind === TokenKind.Line) {
    const rest2 = trimJsWhitespaceStart(text);
    rest = stripPrefix(rest2, "/") ?? rest2;
  } else {
    let iterator = jsLines(text);
    let sum: Bytes | null = null;
    for (;;) {
      const ref = new Ref<JsLines>(iterator);
      const result = jsLinesNext(ref);
      iterator = ref.value;
      if (result === null) break;
      sum = result;
    }
    let rest2 = trimJsWhitespaceStart(sum ?? text);
    for (;;) {
      if (!(rest2.length >= 1 && (rest2[0] === ch("/") || rest2[0] === ch("*")))) break;
      const after = cut(rest2, 1);
      rest2 = after;
    }
    rest = rest2;
  }
  return startsWith(trimJsWhitespaceStart(rest), TS_IGNORE);
}

/** The same for oxlint. Only a `\n` ends a line. */
function isValidTsIgnorePresentForOxlint(comment: TokensToken): boolean {
  const value = comment.commentValue();
  const isBlock = comment.raw.kind === TokenKind.Block;
  let rest = value;
  if (isBlock) {
    const lines = stripSuffix(value, "\n") ?? value;
    const lastIndex = immutableLastIndexOfChar(lines, 10);
    let bytes: Bytes | null;
    if (lastIndex !== null) {
      const from = lastIndex + 1;
      bytes = from <= lines.length ? cut(lines, from) : null;
    } else {
      bytes = null;
    }
    rest = bytes ?? lines;
  }
  return startsWith(afterCommentDecoration(rest, isBlock), TS_IGNORE) && comment.raw.kind !== TokenKind.Shebang;
}
