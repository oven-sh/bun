"use on demand";
"use among threads";
import { cut } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, ThrownOutOfRange, length } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { Fixable, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow headings without a space after the hash characters */
export class NoMissingAtxHeadingSpace implements Value {
  constructor(readonly checkClosedHeadings: boolean) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_MISSING_ATX_HEADING_SPACE_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-missing-atx-heading-space").recommended().withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoMissingAtxHeadingSpace {
    "use inline";
    return new NoMissingAtxHeadingSpace(objectBoolOr(optionsObject(options, 0), "checkClosedHeadings", false));
  }

  on(listener: usize, node: Node, given: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const text = node.text();
    if (!containsChar(text, ch("#"))) return true;
    if (listener === 0) {
      if (!this.checkClosedHeadings) return true;
      const found = TRAILING_HASHES.deref().execAt(text, 0);
      if (found === null) return true;
      if (found.bytes(1).length !== 0) return true;
      const start = cx.document.indexOf((node.span().start + (found.start() >>> 0)) >>> 0);
      const locs = cx.locs(wrapI64(start - 1n), wrapI64(start + length(found.bytes(2))));
      if (locs instanceof ThrownOutOfRange) return locs;
      cx.report(locs, MISSING_SPACE, [["position", letters("before")]]).withFix(
        Span.empty((node.span().start + (found.start() >>> 0)) >>> 0),
        letters(" "),
      );
      return true;
    }
    let from: usize = 0;
    const next = (): [usize, usize] | null => {
      for (;;) {
        const x = from;
        if (from > text.length) return null;
        const index = indexOfCharUsize(cut(text, from), ch("#"));
        if (index === null) return null;
        const start = x + index;
        let count = 0;
        for (let i = start; i < text.length; i++) {
          if (text[i] !== ch("#")) break;
          count++;
        }
        const end = start + count;
        from = end;
        const holds = start === 0 || holdsFor(text[start - 1], c => c === 13 || c === 10);
        if (holds && end - start <= 6 && !(end < text.length && (text[end] === 32 || text[end] === 9))) return [start, end];
      }
    };
    for (let i = next(); i !== null; i = next()) {
      const [start, end] = i;
      const end2 = (node.span().start + (end >>> 0)) >>> 0;
      const start2 = cx.document.indexOf((node.span().start + (start >>> 0)) >>> 0);
      const locs = cx.locs(start2, wrapI64(cx.document.indexOf(end2) + 1n));
      if (locs instanceof ThrownOutOfRange) return locs;
      cx.report(locs, MISSING_SPACE, [["position", letters("after")]]).withFix(Span.empty(end2), letters(" "));
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoMissingAtxHeadingSpace, Pinned<Document>>>): void {
    walk(this, cx, NoMissingAtxHeadingSpace);
  }
}

const MISSING_SPACE: Message = Message.new("missingSpace", "Missing space {{position}} hash(es) on ATX style heading.");

const TRAILING_HASHES: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/(?<![ \\t])(?<spaces>[ \\t]*)(?<=(?<!\\\\)(?:\\\\{2})*)(?<hashes>#+)[ \\t]*$/u")));

const NO_MISSING_ATX_HEADING_SPACE_LISTENERS: Lasting<Listener[]> = [
  Listener.new("heading", kindsOf([Kind.Heading])),
  Listener.new("paragraph", kindsOf([Kind.Paragraph])),
];
