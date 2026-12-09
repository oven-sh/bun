"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { meta } from "../../../ahead.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBuf, OfBytes4 } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Loc, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk2 } from "../listen.ts";
import { ILLEGAL_SHORTHAND_TAIL } from "../util.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { type Captures, type Match, Regex } from "../../regex/index.ts";
import { Subject } from "../../regex/subject.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow missing label references */
export class NoMissingLabelRefs implements Value {
  constructor(readonly allowLabels: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_MISSING_LABEL_REFS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-missing-label-refs").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoMissingLabelRefs {
    const labels = pinned(objectStrings(optionsObject(options, 0), "allowLabels"));
    const all = labels.all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const value = pinned(Buf.ofText(item));
      set.insert(value);
    }
    return new NoMissingLabelRefs(set);
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      const all = state.missing.all();
      for (const [label, locs] of all) if (label !== null) cx.report(locs, NOT_FOUND, [["label", label]]);
    } else if (listener === 1) {
      const text = node.text();
      if (!containsChar(text, ch("["))) return true;
      const self2 = LABEL.deref();
      const subject = pinned(Subject.new(text, true));
      let next: usize | null = 0;
      const next2 = (): Captures | null => {
        const x = next;
        if (x === null) return null;
        const found = self2.execIn(self2.compiled, subject, x);
        next = found !== null ? (found.start() === found.end() ? self2.advance(text, found.end()) : found.end()) : null;
        return found;
      };
      for (let found = next2(); found !== null; found = next2()) {
        if (ILLEGAL_SHORTHAND_TAIL.deref().test(found.asBytes())) continue;
        const group = 2 as usize;
        const match = found.get(group);
        let label: Match | null;
        if (match !== null && !match.isEmpty()) {
          label = match;
        } else {
          const group = 1 as usize;
          const match = found.get(group);
          label = match !== null && !match.isEmpty() ? match : null;
        }
        if (label === null) continue;
        const start = node.span().start;
        const locs = cx.document.loc((start + (label.start >>> 0)) >>> 0);
        const locs2 = cx.document.loc((start + (label.end >>> 0)) >>> 0);
        const label2 = trimJsWhitespace(label.asBytes());
        if (!this.allowLabels.hasBytes(label2)) {
          const index = state.missing.length;
          const x = state.byLabel.getOrInsertWith(label2, () => new Vec<u32>());
          x.push(index);
          state.missing.push([label2, [locs, locs2]]);
        }
      }
    } else {
      const k = node.identifier();
      const i = state.byLabel.find(k);
      const x = i !== null ? pinned(state.byLabel.rows.remove_6(i)) : null;
      for (const index of (x ?? pinned(new Vec<u32>())).all()) {
        if (index < state.missing.length) state.missing.room[index] = [null, state.missing.room[index][1]];
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoMissingLabelRefs, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoMissingLabelRefs, Seen.default);
  }
}

const NOT_FOUND: Message = Message.new("notFound", "Label reference '{{label}}' not found.");

const LABEL: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () =>
  pinned(Regex.literal("/(?<=(?<!\\\\)(?:\\\\{2})*)\\[(?<left>(?:\\\\.|[^[\\]\\\\])*)\\](?:\\[(?<right>(?:\\\\.|[^\\]\\\\])*)\\])?/dgu")),
);

class Seen implements Value {
  constructor(
    /** `allMissingReferences`. A label is set to `null` once a definition for it is found. */
    readonly missing: Inline<Pinned<Vec<[Bytes | null, [Loc, Loc]]>>>,
    /** For each label, the indices in `missing` of the references that have it. */
    readonly byLabel: Inline<Pinned<HashMap<Bytes, Pinned<Vec<u32>>, typeof OfBytes4>>>,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(new Vec<[Bytes | null, [Loc, Loc]]>(), HashMap.default2(OfBytes4));
  }
}

const NO_MISSING_LABEL_REFS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("root:exit", kindsOf([Kind.Root])),
  Listener.new("text", kindsOf([Kind.Text])),
  Listener.new("definition", kindsOf([Kind.Definition])),
];
