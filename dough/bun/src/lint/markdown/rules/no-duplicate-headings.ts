"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { ch } from "dough";
import { meta } from "../../../ahead.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, KINDS_ALL, Listener, Within, kindsOf, walk2 } from "../listen.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate headings in the same document */
export class NoDuplicateHeadings implements Value {
  constructor(readonly checkSiblingsOnly: boolean) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_DUPLICATE_HEADINGS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-duplicate-headings");
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoDuplicateHeadings {
    "use inline";
    return new NoDuplicateHeadings(objectBoolOr(optionsObject(options, 0), "checkSiblingsOnly", false));
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      state.childrenSequence.length = 0;
      state.text.length = 0;
      if (this.checkSiblingsOnly) {
        const level = Math.min(Math.max(node.depth(), 1), 6);
        const end = state.lastLevel;
        for (let deeper = level; deeper < end; deeper++) {
          state.headingsByLevel[deeper].places.clear();
          state.headingsByLevel[deeper].all.length = 0;
        }
        state.lastLevel = level;
      }
    } else if (listener === 1) {
      const sequence = state.childrenSequence;
      sequence.push(ch("["));
      sequence.addText(node.typeName());
      const value = node.value();
      if (value !== null && value.length !== 0) {
        sequence.push(ch(","));
        sequence.add(value);
        if (node.kind() !== Kind.Html) state.text.add(value);
      }
      sequence.push(ch("]"));
    } else {
      const at = state.lastLevel - 1;
      const headings = state.headingsByLevel[at];
      if (headings.has(state.childrenSequence)) {
        cx.reportNode(node, DUPLICATE_HEADING, [["text", state.text.bytes()]]);
      } else {
        headings.insert(state.childrenSequence.clone());
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoDuplicateHeadings, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoDuplicateHeadings, Seen.default);
  }
}

const DUPLICATE_HEADING: Message = Message.new("duplicateHeading", 'Duplicate heading "{{text}}" found.');

class Seen implements Value {
  constructor(
    /** The headings seen so far, by level. Only the first set is used unless `checkSiblingsOnly` is on. */
    readonly headingsByLevel: Inline<Lasting<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>[]>, 6>,
    public lastLevel: usize,
    /**
     * The contents of the current heading: `childrenSequence` has the type and value of every descendant, and `text`
     * has the values of the ones that aren't HTML.
     */
    readonly childrenSequence: Inline<Pinned<Buf>>,
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(
      /* headingsByLevel */ [
        HashSet.default2(OfBuf),
        HashSet.default2(OfBuf),
        HashSet.default2(OfBuf),
        HashSet.default2(OfBuf),
        HashSet.default2(OfBuf),
        HashSet.default2(OfBuf),
      ],
      /* lastLevel */ 1,
      /* childrenSequence */ new Buf(),
      /* text */ new Buf(),
    );
  }
}

const NO_DUPLICATE_HEADINGS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("heading", kindsOf([Kind.Heading])),
  Listener.new("heading *", KINDS_ALL).within2(Within.Heading),
  Listener.new("heading:exit", kindsOf([Kind.Heading])),
];
