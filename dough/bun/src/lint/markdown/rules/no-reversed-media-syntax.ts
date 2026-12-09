"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { cut } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { containsChar, indexOf } from "../../../bun-core/string/immutable.ts";
import { vecSpanSpanDefault } from "../../../common/answers.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Indices, type Node, ThrownOutOfRange, length } from "../document.ts";
import { type Context, KINDS_WITH_TEXT, Listener, Within, kindsOf, walk2 } from "../listen.ts";
import { pushAsSpaces } from "../util.ts";
import { type Captures, Regex } from "../../regex/index.ts";
import { Subject } from "../../regex/subject.ts";
import { Fixable, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow reversed link and image syntax */
export class NoReversedMediaSyntax implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return NO_REVERSED_MEDIA_SYNTAX_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-reversed-media-syntax").recommended().withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoReversedMediaSyntax {
    return new NoReversedMediaSyntax();
  }

  on(listener: usize, node: Node, masked: Pinned<Vec<Span>>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      masked.length = 0;
    } else if (listener === 1) {
      masked.push(node.span());
    } else {
      // A match needs a `)` with a `` after it.
      const middle = indexOf(node.text(), letters(")["));
      if (middle === null) return true;
      if (!containsChar(cut(node.text(), middle), ch("]"))) return true;
      const text = pinned(new Buf(node.text().length));
      let from: u32 = node.span().start;
      for (const span of masked.all()) {
        // A span nested in an earlier one is already masked.
        if (span.start >= from) {
          text.add(cx.document.slice(Span.before(from, span)));
          pushAsSpaces(cx.document.slice(span), false, text);
          from = span.end;
        }
      }
      text.add(cx.document.slice(Span.new(from, node.span().end)));
      const indices = pinned(Indices.new(text.bytes(), node.startIndex()));
      const self = REVERSED.deref();
      const subject = pinned(Subject.new(text.bytes(), true));
      let next: usize | null = 0;
      const next2 = (): Captures | null => {
        const x = next;
        if (x === null) return null;
        const found = self.execIn(self.compiled, subject, x);
        next = found !== null ? (found.start() === found.end() ? self.advance(text.bytes(), found.end()) : found.end()) : null;
        return found;
      };
      for (let found = next2(); found !== null; found = next2()) {
        const start = indices.at(found.start());
        const end = wrapI64(start + length(found.asBytes()));
        const labelStart = wrapI64(start + 1n);
        const labelEnd = wrapI64(labelStart + length(found.bytes(1)));
        const urlStart = wrapI64(labelEnd + 2n);
        const urlEnd = wrapI64(urlStart + length(found.bytes(2)));
        const fixed = pinned(
          concat(
            letters("["),
            cx.document.slice(cx.span(labelStart, labelEnd)),
            letters("]("),
            cx.document.slice(cx.span(urlStart, urlEnd)),
            letters(")"),
          ),
        );
        const locs = cx.locs(start, end);
        if (locs instanceof ThrownOutOfRange) return locs;
        const span = cx.span(start, end);
        cx.report(locs, REVERSED_SYNTAX, []).withFixBuf(span, fixed);
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoReversedMediaSyntax, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoReversedMediaSyntax, vecSpanSpanDefault);
  }
}

const REVERSED_SYNTAX: Message = Message.new("reversedSyntax", "Unexpected reversed syntax found. Use [label](URL) syntax instead.");

const REVERSED: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = pinned(
  new LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>(null, () =>
    pinned(
      Regex.literal(
        "/(?<=(?<!\\\\)(?:\\\\{2})*)\\((?<label>(?:\\\\.|[^()\\\\]|\\([\\s\\S]*\\))*)\\)\\[(?<url>(?:\\\\.|[^\\]\\\\\\r\\n])*)\\](?!\\()/gu",
      ),
    ),
  ),
);

const NO_REVERSED_MEDIA_SYNTAX_LISTENERS: Lasting<Listener[]> = [
  Listener.new("heading, paragraph, tableCell", KINDS_WITH_TEXT),
  Listener.new(
    ":matches(heading, paragraph, tableCell) :matches(html, image, imageReference, inlineCode, linkReference, inlineMath)",
    kindsOf([Kind.Html, Kind.Image, Kind.ImageReference, Kind.InlineCode, Kind.LinkReference, Kind.InlineMath]),
  ).within2(Within.NodeWithText),
  Listener.new(":matches(heading, paragraph, tableCell):exit", KINDS_WITH_TEXT),
];
