"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { isJsWhitespace, trimJsWhitespace, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8CodepointAt, wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { offset, position } from "../../source.ts";
import { Position, Span } from "../../span.ts";
import { TokenKind, type TokensToken, comments } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `// tslint:<rule-flag>` comments. */
export class BanTslintComment implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("ban-tslint-comment", Kind.Suggestion).withFixable(Fixable.Code).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): BanTslintComment {
    return new BanTslintComment();
  }

  start(file: File): true | null {
    const iterator = pinned(comments(file));
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (contains(next.text(), letters("tslint:"))) {
        found = true;
        break;
      }
    }
    if (!found) return null;
    return true;
  }

  finish(cx: Pinned<Cx<BanTslintComment>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (;;) {
      const comment = iterator.next();
      if (comment === null) break;
      if (!isEnableDisable(comment.commentValue())) continue;
      // oxlint's message quotes the comment's content. It reports the comment plus the line break right after it,
      // and its fix removes the same range.
      if (cx.base.file.language.isOxlint) {
        const at = comment.raw.end;
        const hasLineBreak = at < cx.base.file.hir.text.length && cx.base.file.hir.text[at] === 10;
        const fullComment = Span.new(comment.raw.start, (comment.raw.end + bitOf(hasLineBreak)) >>> 0);
        const gone = pinned(
          cx
            .report(fullComment, COMMENT_DETECTED)
            .data<Bytes>("text", trimJsWhitespace(comment.commentValue()))
            .fix(fixer => pinned(fixerRemove(fixer, fullComment))),
        );
        gone.drop();
        continue;
      }
      const gone = pinned(
        cx
          .report(comment, COMMENT_DETECTED)
          .data<Pinned<Buf>>("text", toText(comment))
          .fix(fixer => {
            const start = position(fixer, comment.raw.start);
            const end = position(fixer, comment.raw.end);
            const rangeStart = offset(fixer, new Position(start.line, Math.max(start.column - 1, 0)));
            // Also remove the character after the comment. The range ends one past the comment even at the end of
            // the text.
            const rangeEnd = offset(fixer, end);
            const after = Math.max(wtf8CodepointAt(fixer.hir.text, rangeEnd)[1], 1);
            return pinned(fixerRemove(fixer, Span.new(rangeStart, (rangeEnd + (after >>> 0)) >>> 0)));
          }),
      );
      gone.drop();
    }
  }
}

const COMMENT_DETECTED: Message = Message.new("commentDetected", 'tslint comment detected: "{{ text }}"');

/** `/^\s*tslint:(enable|disable)(?:-(line|next-line))?(:|\s|$)/` */
function isEnableDisable(value: Bytes): boolean {
  const rest = stripPrefix(trimJsWhitespaceStart(value), "tslint:");
  if (rest === null) return false;
  const rest2 = stripPrefix(rest, "enable") ?? stripPrefix(rest, "disable");
  if (rest2 === null) return false;
  const rest3 = stripPrefix(rest2, "-line") ?? stripPrefix(rest2, "-next-line") ?? rest2;
  const c = wtf8FirstCodepoint(rest3);
  if (c === null) return true;
  return c === 58 || isJsWhitespace(c);
}

function toText(comment: TokensToken): Buf {
  const value = trimJsWhitespace(comment.commentValue());
  const text = pinned(new Buf(value.length + 6));
  if (comment.raw.kind === TokenKind.Line) {
    text.addShort(0x202f2fn, 3);
    text.add(value);
  } else {
    text.addShort(0x202a2fn, 3);
    text.add(value);
    text.addShort(0x2f2a20n, 3);
  }
  return text.moved();
}
