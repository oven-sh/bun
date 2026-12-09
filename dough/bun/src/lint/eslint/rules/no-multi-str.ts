"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, searchBy, sortPart, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { NodeKind } from "../../../ahead.ts";
import { contains, firstNonAscii, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, tokens } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow multiline strings. */
export class NoMultiStr implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-multi-str", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.String]).finish();
  }

  static new(given: Lasting<Json[]>): NoMultiStr {
    return new NoMultiStr();
  }

  start(file: File): Pinned<Vec<u32>> | null {
    // A line break in a string follows a `\`, or is U+2028 or U+2029.
    const text = file.hir.text;
    let at: usize = 0;
    let hasBreak: boolean = false;
    while (!hasBreak) {
      if (at > text.length) break;
      const rest = cut(text, at);
      const index = indexOfCharUsize(rest, ch("\\"));
      if (index === null) break;
      at += index + 1;
      hasBreak = at < text.length && (text[at] === 10 || text[at] === 13);
    }
    const nonAscii = firstNonAscii(text);
    const bytes = nonAscii !== null ? (nonAscii <= text.length ? cut(text, nonAscii) : null) : null;
    const notAscii = bytes ?? NOTHING;
    if (!hasBreak && !contains(notAscii, letters("\xe2\x80\xa8")) && !contains(notAscii, letters("\xe2\x80\xa9"))) return null;
    return new Vec<u32>();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMultiStr, Pinned<Vec<u32>>>>): void {
    if (!containsJsLineBreak(e.text())) return;
    cx.state.push(e.span().start);
    if (!isInJsx(e)) cx.report(reportSpan(e.span(), cx.base.file), MULTILINE_STRING).drop();
  }

  finish(cx: Pinned<Cx<NoMultiStr, Pinned<Vec<u32>>>>): void {
    sortPart(cx.state.room, 0, cx.state.length, (x, y) => orderOf(x, y));
    const iterator = pinned(tokens(cx.base.file));
    for (;;) {
      const token = iterator.next();
      if (token === null) break;
      if (
        token.raw.kind === TokenKind.String &&
        containsJsLineBreak(token.text()) &&
        searchBy(cx.state.all(), x => orderOf(x, token.raw.start)) instanceof ThrownUsize
      ) {
        cx.report(reportSpan(Span.new(token.raw.start, token.raw.end), cx.base.file), MULTILINE_STRING).drop();
      }
    }
  }
}

const MULTILINE_STRING: Message = Message.new("multilineString", "Multiline support is limited to browsers supporting ES5 only.");

/** True if the string `e` has a JSX node as its ESLint parent: an attribute, an expression container or a spread. */
function isInJsx(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Prop) {
    const prop = parent.value;
    const propParent = prop.parent();
    if (propParent.kind === NodeKind.Expr) {
      const owner = propParent.value;
      if (owner.tag() === ExprTag.Jsx) return true;
    }
    return false;
  }
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const tag = parent2.tag();
    if (tag === ExprTag.Jsx) return true;
    if (tag === ExprTag.Spread) return parent2.jsxContainerSpan() !== null;
    return false;
  }
  return false;
}

/** Returns the span to report for a multiline string. oxlint points at the character before the first line break. */
function reportSpan(string_: Span, file: File): Span {
  const text = slice(file, string_);
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, text.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let at: usize | null = null;
  for (let item = from; item < end; item++) {
    if (
      item <= text.length &&
      ((text.length - item >= 1 && (text[item] === 10 || text[item] === 13)) ||
        (text.length - item >= 3 && text[item] === 226 && text[item + 1] === 128 && (text[item + 2] === 168 || text[item + 2] === 169)))
    ) {
      at = item;
      break;
    }
  }
  if (at !== null && file.language.isOxlint)
    return Span.new((((string_.start + (at >>> 0)) >>> 0) - 1) >>> 0, (string_.start + (at >>> 0)) >>> 0);
  return string_;
}
