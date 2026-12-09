"use on demand";
"use among threads";
import { Buf, stripPrefix, trimAsciiEnd } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText } from "../../rust/bytes.ts";
import { isSomeAnd } from "../../rust/core.ts";
import { checkedMulU32, toDigit } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { pushCodepointWtf8 } from "../bun-core/string/immutable/unicode.ts";
import { isEmbedCss, rootNameOfTag } from "./css/embed.ts";
import { canBeHtml } from "./html/in-js.ts";
import { type Expr, ExprKindTag } from "../lint/ast/expr.ts";
import { NodeKind } from "../lint/ast/walk.ts";

/** A difference between the two programs. */
export class Difference implements Value {
  /** `before` and `after` are each a program's text and the offset of the difference in it. */
  static new(what: string, before: [Bytes, u32], after: [Bytes, u32]): Difference {
    const [text, at] = before;
    const rest = at <= text.length ? cut(text, at) : NOTHING;
    const to = indexOfCharUsize(rest, 10) ?? rest.length;
    const [afterText, afterAt] = after;
    // The rest of the line, cut off at 40 bytes.
    const rest2 = afterAt <= afterText.length ? cut(afterText, afterAt) : NOTHING;
    const toIndexOfCharUsize = indexOfCharUsize(rest2, 10) ?? rest2.length;
    return new Difference();
  }
}

/** True if the text of template `e` may be formatted as CSS, GraphQL, HTML or Markdown. */
export function isInAnotherLanguage(e: Expr): boolean {
  const parent = e.parent();
  let hasTag: boolean;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      const text = call.callee().text();
      const holds =
        isText(text, "gql") ||
        isText(text, "graphql") ||
        isText(text, "graphql.experimental") ||
        isText(text, "md") ||
        isText(text, "markdown") ||
        isSomeAnd(
          rootNameOfTag(call.callee()),
          rootNameOfTag2 =>
            isText(rootNameOfTag2, "css") ||
            isText(rootNameOfTag2, "styled") ||
            isText(rootNameOfTag2, "gql") ||
            isText(rootNameOfTag2, "graphql"),
        );
      hasTag = holds;
    } else if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      hasTag = isText(call.callee().text(), "graphql");
    } else {
      hasTag = false;
    }
  } else {
    hasTag = false;
  }
  const to = e.span().start;
  const before = to <= e.file.hir.text.length ? cut(e.file.hir.text, 0, to) : NOTHING;
  return hasTag || endsWithText(trimAsciiEnd(before), "/* GraphQL */") || isEmbedCss(e) || canBeHtml(e);
}

/** True if template `e` is the table of a `` describe.each`..` ``. */
export function isTable(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (
      kind.kind === ExprKindTag.TaggedTemplate &&
      kind.value.template()?.eq2(e) === true &&
      endsWithText(kind.value.callee().text(), ".each")
    )
      return true;
  }
  return false;
}

/** `name` with escapes like `\u0061` and `\u{61}` decoded. */
export function withoutUnicodeEscapes(name: Bytes): Buf {
  const out = pinned(new Buf(name.length));
  let rest = name;
  while (rest.length > 0) {
    const byte = rest[0];
    const after = cut(rest, 1);
    rest = after;
    const escape = stripPrefix(after, "u");
    if (!(escape !== null && byte === ch("\\"))) {
      out.push(byte);
      continue;
    }
    const braced = stripPrefix(escape, "{");
    let digits: Bytes;
    let after2: Bytes;
    if (braced !== null) {
      const end = indexOfCharUsize(braced, ch("}")) ?? braced.length;
      const from = end + 1;
      digits = cut(braced, 0, end);
      after2 = from <= braced.length ? cut(braced, from) : NOTHING;
    } else {
      const at = Math.min(escape.length, 4);
      digits = cut(escape, 0, at);
      after2 = cut(escape, at);
    }
    let sum: u32 | null = 0;
    for (const digit of digits) {
      if (sum === null) break;
      const f = (all: u32, given: u8): u32 | null => {
        const checkedMulU322 = checkedMulU32(all, 16);
        if (checkedMulU322 === null) return null;
        const digit = toDigit(given, 16);
        if (digit === null) return null;
        return (checkedMulU322 + digit) >>> 0;
      };
      sum = f(sum, digit);
    }
    pushCodepointWtf8(out, sum ?? 65533);
    rest = after2;
  }
  return out.moved();
}

export class ThrownVerifyDifference {
  constructor(readonly error: Difference) {}
}
