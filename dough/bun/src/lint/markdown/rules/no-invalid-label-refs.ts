"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { meta } from "../../../ahead.ts";
import { contains, immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { ILLEGAL_SHORTHAND_TAIL } from "../util.ts";
import { type Match, Regex } from "../../regex/index.ts";
import { Subject } from "../../regex/subject.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow invalid label references */
export class NoInvalidLabelRefs implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return NO_INVALID_LABEL_REFS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-invalid-label-refs").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoInvalidLabelRefs {
    return new NoInvalidLabelRefs();
  }

  on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const text = node.text();
    if (!contains(text, letters("]["))) return true;
    const self = LABEL.deref();
    const subject = pinned(Subject.new(text, true));
    let next: usize | null = 0;
    const next2 = (): Match | null => {
      const x = next;
      if (x === null) return null;
      const found = self.findIn(subject, x);
      next = found !== null ? (found.isEmpty() ? self.advance(text, found.end) : found.end) : null;
      return found;
    };
    for (let found = next2(); found !== null; found = next2()) {
      if (!ILLEGAL_SHORTHAND_TAIL.deref().test(found.asBytes())) continue;
      const start = node.span().start + found.start;
      const end = start + found.asBytes().length;
      const document = cx.document.text;
      const open = immutableLastIndexOfChar(cut(document, 0, start), ch("["));
      if (open === null) continue;
      const label = LABEL_BEFORE.deref().execAt(cut(document, open, end), 0);
      const label2 = label !== null ? label.bytes(1) : NOTHING;
      const locs = cx.document.loc(((start >>> 0) + 1) >>> 0);
      const locs2 = cx.document.loc(end >>> 0);
      const label3 = trimJsWhitespace(label2);
      cx.report([locs, locs2], INVALID_LABEL_REF, [["label", label3]]);
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoInvalidLabelRefs, Pinned<Document>>>): void {
    walk(this, cx, NoInvalidLabelRefs);
  }
}

const INVALID_LABEL_REF: Message = Message.new(
  "invalidLabelRef",
  "Label reference '{{label}}' is invalid due to white space between [ and ].",
);

const LABEL: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/\\]\\[([^\\]]+)\\]/u")));

const LABEL_BEFORE: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/!?\\[([^\\]]+)\\]/u")));

const NO_INVALID_LABEL_REFS_LISTENERS: Lasting<Listener[]> = [Listener.new("text", kindsOf([Kind.Text]))];
