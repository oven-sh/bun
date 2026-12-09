"use dough";
"use on demand";
// Intl.Segmenter
import { EMPTY } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { endOfCluster } from "../../bun/text/graphemes.ts";
import * as E from "../index.ts";
import { JSObject, Loose, NativeIterator, P, PlainObject, realm, Shape, Steps, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { Among, Resolution } from "./negotiation.ts";
import { Options } from "./options.ts";
import { Called, failed, Record, Service, shapeOf, shapeWith } from "./service.ts";
import { canonicalLocales, idOf, Recent } from "./tags.ts";

const GRANULARITIES = ["grapheme", "word", "sentence"];
const WORD = 1;
/** From there on the status is that of a word. */
const WORD_LIKE = 100;

const known = new Recent<Pinned<Icu.BreakIterator>>(16);

class Segments extends Loose {
  private readonly shapeOfData: Shape;
  /** Where the cluster begins that has been asked for last */
  private last = 0;

  /** `breaks`: null for clusters, for which it does not take ICU */
  constructor(
    readonly text: string,
    private readonly areWords: boolean,
    readonly breaks: Pinned<Icu.Breaks> | null,
  ) {
    super(shapeOf("Segments"));
    this.shapeOfData = shapeWith(areWords ? "segment index input isWordLike" : "segment index input");
  }

  /** `breaks` is at the end. */
  data(start: int, end: int, breaks: Pinned<Icu.Breaks> | null): JSObject {
    const o = new PlainObject(this.shapeOfData, 4);
    o.slots[0] = this.text.slice(start, end);
    o.slots[1] = start;
    o.slots[2] = this.text;
    if (this.areWords) o.slots[3] = Icu.statusOfBreak(breaks!) >= WORD_LIKE;
    return o;
  }

  private clusterAt(at: int): JSObject {
    const text = this.text, least = this.last <= at ? this.last : 0;
    let start = at;
    while (start > least && (Math.max(text.charCodeAt(start), text.charCodeAt(start - 1)) >= 0x300 || text.charCodeAt(start) === 10)) start--;
    let end = endOfCluster(text, start);
    for (; end <= at; end = endOfCluster(text, start)) start = end;
    return this.data((this.last = start), end, null);
  }

  containing(index: JS): JS {
    const at = E.toInteger(index), breaks = this.breaks;
    if (at < 0 || at >= this.text.length) return undefined;
    if (breaks === null) return this.clusterAt(at | 0);
    Icu.breakAfter(breaks, at | 0);
    const start = Icu.previousBreak(breaks);
    return this.data(start, Icu.nextBreak(breaks), breaks);
  }
}

class SegmentIterator extends NativeIterator {
  private start = 0;
  private readonly breaks: Pinned<Icu.Breaks> | null;

  constructor(private readonly of: Segments) {
    super(Steps.Segments);
    this.breaks = of.breaks === null ? null : (Icu.breaksAgain(of.breaks) ?? failed("initialize SegmentIterator"));
  }

  step(): JS | Empty {
    const start = this.start, text = this.of.text;
    if (start >= text.length) return EMPTY;
    const end = this.breaks === null ? endOfCluster(text, start) : Icu.nextBreak(this.breaks);
    this.start = end > start ? end : text.length;
    return this.of.data(start, this.start, this.breaks);
  }
}

class Segmenter extends Loose {
  private readonly locale: string;
  private readonly granularity: int;

  constructor(shape: Shape, locales: JS, given: JS) {
    super(shape);
    const requested = canonicalLocales(locales), options = Options.strict(given);
    options.matcher();
    this.locale = new Resolution(Among.All, requested).locale;
    this.granularity = options.choice("granularity", GRANULARITIES, 0);
  }

  segment(text: string): Segments {
    if (this.granularity === 0) return new Segments(text, false, null);
    const key = this.locale + GRANULARITIES[this.granularity];
    const areWords = this.granularity === WORD;
    const rules = known.get(key) ?? known.keep(key, Icu.openBreaks(idOf(this.locale), areWords) ?? failed("initialize Segmenter"));
    return new Segments(text, areWords, Icu.breaksIn(rules, text) ?? failed("initialize Segments"));
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("granularity", GRANULARITIES[this.granularity]);
  }
}

function defineSegments(): void {
  const [segments, iterators] = [E.newProto(realm.objectProto), E.newProto(realm.iteratorProto)];
  const expect = (self: JS, member: string): Segments =>
    self instanceof Segments ? self : throwType("%Segments.prototype%" + member + " called on value that's not a Segments");
  E.method(segments, "containing", 1, (self, args) => expect(self, ".containing").containing(args.at(0)));
  segments.append(E.symIterator, E.newNative("[Symbol.iterator]", 0, self => new SegmentIterator(expect(self, "[@@iterator]"))), P.Hidden);
  E.method(iterators, "next", 0, self => {
    if (!(self instanceof SegmentIterator)) throwType("Intl.SegmentIterator.prototype.next called on value that's not a SegmentIterator");
    const v = self.step();
    return v === EMPTY ? E.resultObject(undefined, true) : E.resultObject(v, false);
  });
  E.tag(iterators, "Segment String Iterator");
  E.setNextMethod(Steps.Segments, iterators);
  realm.intrinsics.set("Intl.Segments.prototype", segments);
  if (E.imaging.isOn) for (const proto of [segments, iterators]) E.permitAllIn(proto, 1, []);
}

export function defineSegmenter(on: JSObject): void {
  const c = new Service<Segmenter>("Segmenter", v => (v instanceof Segmenter ? v : null));
  c.method("segment", 1, (self, args) => self.segment(E.toStr(args.at(0))));
  c.resolvedOptions((self, into) => self.tell(into));
  c.finish(on, 0, Called.WithNew, Among.All, (shape, args) => new Segmenter(shape, args.at(0), args.at(1)));
  defineSegments();
}
