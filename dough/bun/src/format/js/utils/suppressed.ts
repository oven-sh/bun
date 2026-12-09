"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { containsChar, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { type TextWidth, textWidthFromText, textWidthIsMultiline, textWidthMultilineString, textWidthValue } from "../../ir/element.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { sourceTextTextFor } from "../source-text.ts";
import { flavorIsOxfmt } from "../../options.ts";
import type { Span } from "../../../lint/span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/** The source text of `span`, unchanged. The comments in it count as printed. */
export class FormatSuppressedNode implements Value {
  constructor(readonly value: Span) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    writeSource(this.value, !multilineTextBreaksGroups(f), f);
    f.commentsMut().markPrintedIn(this.value);
  }
}

/**
 * In oxfmt any multi-line text breaks the groups around it. In Prettier unformatted code is one string, which breaks
 * nothing.
 */
function multilineTextBreaksGroups(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * The source text of `span`, which is a template without substitutions. In Prettier its lines are strings with a
 * `literalline` between them, which breaks the groups around it.
 */
export class FormatTemplateText implements Value {
  constructor(readonly value: Span) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    writeSource(this.value, false, f);
  }
}

function writeSource(span: Span, isSingleString: boolean, f: Pinned<IrFormatterFormatter>): void {
  const source = sourceTextTextFor(f.sourceText(), span);
  const char = containsChar(source, 13);
  let text: Cow<Bytes, Pinned<Buf>>;
  if (!char) {
    text = { kind: CowKind.Borrowed, value: source };
  } else {
    const text2 = pinned(new Buf(source.length));
    let rest = source;
    for (;;) {
      const at = indexOfCharUsize(rest, 13);
      if (at === null) break;
      text2.add(cut(rest, 0, at));
      text2.push(10);
      rest = cut(rest, at + 1);
      rest = stripPrefix(rest, "\n") ?? rest;
    }
    text2.add(rest);
    text = { kind: CowKind.Owned, value: text2 };
  }
  // In Prettier it's one string, and a line break in a string has no width, so the fit check measures all its lines
  // together.
  const width2 = textWidthFromText(cowDeref_U8s(text), 0);
  let width: TextWidth;
  if (!textWidthIsMultiline(width2) || !isSingleString) {
    width = width2;
  } else {
    const iterator = split(cowDeref_U8s(text), letters("\n"));
    let sum: u32 = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      sum += textWidthValue(textWidthFromText(next, 0));
    }
    width = textWidthMultilineString(sum);
  }
  f.writeText(cowDeref_U8s(text), width);
}
