"use on demand";
import { Buf, concat, indexOfChar } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiBlank, isAsciiLetter, lower, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { anyFrom, either, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, filled, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, letters } from "dough";
import { indexOf, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { type OutputSink, outputSinkHandleChunk } from "../../bundler/htmlscanner.ts";
import { ThrownBoxDynError } from "../../common/records.ts";
import { START_TAG_TABLE } from "../../common/tables.ts";
import { cowDeref2 } from "../alloc/borrow.ts";
import { shown } from "./rewritable-units.ts";
import { DocumentEnd } from "./rewritable-units/document-end.ts";
import { Element, Namespace } from "./rewritable-units/element.ts";
import { Mutations } from "./rewritable-units/mutations.ts";
import { Attribute } from "./rewritable-units/tokens/attributes.ts";
import { Comment } from "./rewritable-units/tokens/comment.ts";
import { Doctype } from "./rewritable-units/tokens/doctype.ts";
import { EndTag } from "./rewritable-units/tokens/end-tag.ts";
import { TextChunk } from "./rewritable-units/tokens/text-chunk.ts";
import type { Settings } from "./rewriter/settings.ts";
import { selectorMatches } from "./selectors-vm/parser.ts";

export const enum RewritingErrorKind {
  ContentHandlerError,
  Suspended,
}
export type RewritingError =
  { readonly kind: RewritingErrorKind.ContentHandlerError; readonly value: string } | { readonly kind: RewritingErrorKind.Suspended };

export function rewritingErrorFmt(self: RewritingError, f: Formatter): true | null {
  "use inline";
  if (self.kind === RewritingErrorKind.ContentHandlerError) {
    f.add(self.value);
    return true;
  }
  f.add("The rewriter has been suspended.");
  return true;
}

export class Open implements Value {
  constructor(
    readonly name: Bytes,
    readonly attributes: Inline<Pinned<Vec<Attribute>>>,
    readonly nthChild: u32,
    readonly nthOfType: u32,
    readonly matched: Inline<Pinned<Vec<usize>>>,
    public hidesContent: boolean,
    readonly atEnd: Inline<Pinned<Vec<(a: Pinned<EndTag>) => void>>>,
  ) {}
}

class Children implements Value {
  constructor(
    public count: u32,
    readonly byName: Inline<Pinned<Vec<[Bytes, u32]>>>,
  ) {}

  static default(): Children {
    return new Children(0, new Vec<[Bytes, u32]>());
  }
}

const enum Mode {
  Data,
  Raw,
  Script,
  Plain,
  CData,
}

const enum UnitKind {
  Element,
  EndTag,
  Comment,
  Text,
  Doctype,
  End,
}
type Unit =
  | { readonly kind: UnitKind.Element; readonly value: Pinned<Element> }
  | { readonly kind: UnitKind.EndTag; readonly first: Pinned<EndTag>; readonly second: Pinned<Vec<(a: Pinned<EndTag>) => void>> }
  | { readonly kind: UnitKind.Comment; readonly value: Pinned<Comment> }
  | { readonly kind: UnitKind.Text; readonly value: Pinned<TextChunk> }
  | { readonly kind: UnitKind.Doctype; readonly value: Pinned<Doctype> }
  | { readonly kind: UnitKind.End; readonly value: Pinned<DocumentEnd> };

export class HtmlRewriter implements Value {
  constructor(
    readonly settings: Settings,
    public sink: OutputSink,
    public input: Bytes,
    public isLast: boolean,
    public mode: Mode,
    /** What ends the text */
    public rawName: Bytes,
    /** 1 behind `<!--` in a script, and 2 behind `<script` there */
    public escapes: u8,
    public isInText: boolean,
    readonly namespaces: Inline<Pinned<Vec<Namespace>>>,
    readonly open: Inline<Pinned<Vec<Pinned<Open>>>>,
    readonly children: Inline<Pinned<Vec<Pinned<Children>>>>,
    /** For how many open elements each selector has matched */
    readonly active: Inline<Pinned<Vec<u32>>>,
    public hidden: usize,
    public unit: Unit | null,
    public nextHandler: usize,
  ) {}

  static new(settings: Settings, sink: OutputSink): HtmlRewriter {
    "use inline";
    return new HtmlRewriter(
      settings,
      sink,
      /* input */ NOTHING,
      /* isLast */ false,
      Mode.Data,
      /* rawName */ NOTHING,
      /* escapes */ 0,
      /* isInText */ false,
      vecOf([Namespace.Html]),
      new Vec<Pinned<Open>>(),
      vecOf([Children.default()]),
      /* active */ vecOf<u32>(filled<u32>(settings.elementContentHandlers.length, 0)),
      /* hidden */ 0,
      /* unit */ null,
      /* nextHandler */ 0,
    );
  }

  write(this: Pinned<HtmlRewriter>, data: Bytes): void {
    "use inline";
    const buffer = pinned(concat(this.input, data));
    this.input = buffer.bytes();
    this.resume();
  }

  end(this: Pinned<HtmlRewriter>): void {
    this.endMut();
  }

  endMut(this: Pinned<HtmlRewriter>): void {
    "use inline";
    this.isLast = true;
    this.resume();
  }

  resume(this: Pinned<HtmlRewriter>): void {
    while (this.unit !== null || this.advance()) {
      for (let result: true | ThrownBoxDynError | null = this.runHandler(); result !== null; result = this.runHandler()) {
        try {
          const result2 = result;
          if (result2 instanceof ThrownBoxDynError) throw result2;
        } catch (e) {
          if (!(e instanceof ThrownBoxDynError)) throw e;
          throw new ThrownRewritingError({ kind: RewritingErrorKind.ContentHandlerError, value: e.error });
        }
      }
      this.finish();
    }
  }

  emit(this: Pinned<HtmlRewriter>, bytes: Bytes): void {
    if (this.hidden === 0 && bytes.length !== 0) this.sink = outputSinkHandleChunk(this.sink, bytes);
  }

  emitMutated(this: Pinned<HtmlRewriter>, mutations: Pinned<Mutations>, own: Bytes): void {
    "use inline";
    this.emit(mutations.before.bytes());
    this.emit(mutations.isRemoved ? mutations.instead.bytes() : own);
    this.emit(mutations.after.bytes());
  }

  take(this: Pinned<HtmlRewriter>, length: usize): Bytes {
    "use inline";
    const taken = this.input.subarray(0, length);
    const rest = this.input.subarray(length);
    this.input = rest;
    return taken;
  }

  /** How much of the input is certain to be text */
  textLength(this: Pinned<HtmlRewriter>): usize {
    const s = this.input;
    const room = this.rawName.length + 3;
    let at: usize = 0;
    switch (this.mode) {
      case Mode.Plain:
        return s.length;
      case Mode.CData:
        return indexOf(s, letters("]]>")) ?? (this.isLast ? s.length : Math.max(s.length - 2, 0));
      case Mode.Script:
        while (at < s.length) {
          const rest = s.subarray(at);
          if (!this.isLast && rest.length < room) {
            const x = rest[0];
            if (x === 60 || x === 45) break;
          }
          if (isTag(rest, letters("</"), letters("script"))) {
            if (this.escapes < 2) break;
            this.escapes = 1;
          } else if (this.escapes === 0 && startsWithText(rest, "<!--")) {
            this.escapes = 1;
          } else if (this.escapes === 1 && isTag(rest, letters("<"), letters("script"))) {
            this.escapes = 2;
          } else if (startsWithText(rest, "-->")) {
            this.escapes = 0;
          }
          at++;
        }
        return at;
    }
    for (;;) {
      const more = indexOfCharUsize(s.subarray(at), ch("<"));
      if (more === null) break;
      at += more;
      const at2 = at + 1;
      if ((this.mode as Mode) === Mode.Raw) {
        if (isTag(s.subarray(at), letters("</"), this.rawName) || (!this.isLast && s.length - at < room)) return at;
      } else if (at2 < s.length) {
        const c = s[at2];
        if (isAsciiLetter(c) || c === 47 || c === 33 || c === 63) return at;
      } else if (!this.isLast) return at;
      at++;
    }
    return s.length;
  }

  hasTextHandlers(this: Pinned<HtmlRewriter>): boolean {
    if (this.settings.documentContentHandlers.all().some(x => x.text !== null)) return true;
    const cows = this.settings.elementContentHandlers.all();
    const all = this.active.all();
    const count = Math.min(cows.length, all.length);
    return anyFrom(0, count, i => all[i] > 0 && cows[i][1].text !== null);
  }

  text(this: Pinned<HtmlRewriter>, bytes: Bytes, isLast: boolean): boolean {
    this.isInText = !isLast;
    this.unit = { kind: UnitKind.Text, value: new TextChunk(shown(bytes), Mutations.default()) } as Unit | null;
    return true;
  }

  comment(this: Pinned<HtmlRewriter>, from: usize, to: usize, length: usize): Unit {
    const raw = this.take(length);
    return { kind: UnitKind.Comment, value: new Comment(raw.subarray(from, Math.max(to, from)), raw, Mutations.default()) };
  }

  /** Whether there is a next unit */
  advance(this: Pinned<HtmlRewriter>): boolean {
    this.nextHandler = 0;
    for (;;) {
      let length: usize = this.textLength();
      const isWatched = length > 0 && this.hasTextHandlers();
      if (isWatched && !this.isLast && length === this.input.length) {
        const all = this.input;
        const lead = lastPositionFrom(0, all.length, i => (all[i] & 192) !== 128) ?? 0;
        const bytes = this.input.subarray(lead);
        length = !isUtf8(bytes) && length - lead < 4 ? lead : length;
        if (length === 0) return false;
      }
      const text = this.take(length);
      if (isWatched) return this.text(text, false);
      this.emit(text);
      const s = this.input;
      const isDecided = this.isLast || s.length >= (this.mode === Mode.Data ? 2 : this.rawName.length + 3);
      if (!isDecided) return false;
      if (this.isInText) return this.text(NOTHING, true);
      if ((this.mode === Mode.CData && s.length !== 0) || startsWithText(s, "</>")) {
        this.mode = Mode.Data;
        const raw = this.take(3);
        this.emit(raw);
      } else {
        if (this.namespaces.length === 0) unreachable();
        if (this.namespaces.room[this.namespaces.length - 1] !== Namespace.Html && startsWithText(s, "<![CDATA[")) {
          this.mode = Mode.CData;
          this.rawName = NOTHING;
          const raw = this.take(9);
          this.emit(raw);
        } else {
          this.unit = this.markup();
          if (this.unit === null && this.isLast && either(this.settings.documentContentHandlers.length !== 0, s.length !== 0)) {
            const raw = this.take(s.length);
            this.emit(raw);
            this.unit = { kind: UnitKind.End, value: new DocumentEnd(new Buf()) } as Unit | null;
          }
          return this.unit !== null;
        }
      }
    }
  }

  markup(this: Pinned<HtmlRewriter>): Unit | null {
    const s = this.input;
    if (1 >= s.length) return null;
    const isEnd = s[1] === ch("/");
    const at = 1 + bitOf(isEnd);
    if (at >= s.length) return null;
    if (isAsciiLetter(s[at])) {
      const bytess = tag(s, 1 + bitOf(isEnd));
      if (bytess === null) return null;
      const [name, attributes, isSelfClosing, length] = bytess;
      const raw = this.take(length);
      return isEnd ? this.endTag(name, raw) : this.startTag(name, attributes, isSelfClosing, raw);
    }
    if (startsWithText(s, "<!--")) {
      const at = indexOf(s.subarray(2), letters("-->"));
      const plain: [usize, usize] | null = at !== null ? [at + 2, at + 5] : null;
      const at2 = indexOf(s.subarray(4, plain !== null ? plain[1] : s.length), letters("--!>"));
      const loud: [usize, usize] | null = at2 !== null ? [at2 + 4, at2 + 8] : null;
      const all: Lasting<([usize, usize] | null)[]> = [plain, loud];
      let best: [usize, usize] | null = null;
      let top: [usize, usize] | null = null;
      for (const item of all) {
        if (item === null) continue;
        let holds: boolean;
        if (top === null) {
          holds = true;
        } else {
          const x = item[0];
          const topX = top[0];
          const x2 = item[1];
          const x3 = top[1];
          holds = (orderOf(x, topX) || orderOf(x2, x3)) < 0;
        }
        if (holds) {
          best = item;
          top = item;
        }
      }
      const x = best ?? (this.isLast ? [s.length, s.length] : null);
      if (x === null) return null;
      const [to, length] = x;
      return this.comment(4, to, length);
    }
    if (s.length < 9 && !this.isLast && s[1] === ch("!") && indexOfChar(s, ch(">")) === null) return null;
    const close = indexOfCharUsize(s, ch(">"));
    if (close === null) return null;
    if (rewriterStartsWith(s, letters("<!doctype"))) return { kind: UnitKind.Doctype, value: doctype(this.take(close + 1)) };
    return this.comment(s[1] === ch("?") ? 1 : 2, close, close + 1);
  }

  startTag(this: Pinned<HtmlRewriter>, name: Bytes, attributes: Pinned<Vec<Attribute>>, isSelfClosing: boolean, raw: Bytes): Unit {
    const has = (wanted: Bytes): Attribute | null => {
      return attributes.all().find(item => eqIgnoreAsciiCase(item.name, wanted)) ?? null;
    };
    if (this.namespaces.length === 0) unreachable();
    const around = this.namespaces.room[this.namespaces.length - 1];
    const isFont = eqIgnoreAsciiCase(name, letters("font")) && START_TAG_TABLE.some(x => has(x) !== null);
    if (around !== Namespace.Html && (isFont || isAmong(LEAVES_FOREIGN, name))) this.namespaces.length > 0 ? this.namespaces.pop() : null;
    if (isAmong(letters(" svg math "), name)) this.namespaces.push(name.length === 3 ? Namespace.Svg : Namespace.MathML);
    if (this.namespaces.length === 0) unreachable();
    const namespace = this.namespaces.room[this.namespaces.length - 1];
    let holdsHtml: boolean;
    switch (namespace) {
      case Namespace.Html:
        holdsHtml = false;
        break;
      case Namespace.Svg:
        holdsHtml = isAmong(letters(" desc title foreignobject "), name);
        break;
      default:
        if (eqIgnoreAsciiCase(name, letters("annotation-xml"))) {
          const attribute = has(letters("encoding"));
          holdsHtml = attribute !== null && isAmong(letters(" text/html application/xhtml+xml "), attribute.value);
          break;
        }
        holdsHtml = isAmong(letters(" mi mo mn ms mtext "), name);
        break;
    }
    if (holdsHtml && !isSelfClosing) {
      this.namespaces.push(Namespace.Html);
    } else if (isSelfClosing && isAmong(letters(" svg math "), name)) {
      if (this.namespaces.length > 0) this.namespaces.pop();
    } else if (namespace === Namespace.Html) {
      this.rawName = name;
      this.escapes = 0;
      this.mode = eqIgnoreAsciiCase(name, letters("script"))
        ? Mode.Script
        : eqIgnoreAsciiCase(name, letters("plaintext"))
          ? Mode.Plain
          : isAmong(RAW, name)
            ? Mode.Raw
            : Mode.Data;
    }
    const last = this.children.length - 1;
    if (this.children.length === 0) unreachable();
    const siblings = this.children.room[last];
    siblings.count = (siblings.count + 1) >>> 0;
    const all = siblings.byName.all();
    const known = positionFrom(0, all.length, i => eqIgnoreAsciiCase(all[i][0], name)) ?? siblings.byName.length;
    if (known === siblings.byName.length) siblings.byName.push([name, 0]);
    siblings.byName.room[known] = [siblings.byName.room[known][0], (siblings.byName.room[known][1] + 1) >>> 0];
    const nthChild = siblings.count;
    const nthOfType = siblings.byName.room[known][1];
    this.open.push(
      new Open(
        name,
        attributes.clone(),
        nthChild,
        nthOfType,
        /* matched */ new Vec<usize>(),
        /* hidesContent */ false,
        /* atEnd */ new Vec<(a: Pinned<EndTag>) => void>(),
      ),
    );
    const elementContentHandlers = this.settings.elementContentHandlers;
    const end = elementContentHandlers.length;
    const matched = pinned(new Vec<usize>());
    for (let item = 0; item < end; item++) {
      if (!selectorMatches(cowDeref2(elementContentHandlers.room[item][0]), this.open.all())) continue;
      matched.push(item);
    }
    const last2 = this.open.length - 1;
    if (!(this.open.length > 0)) unreachable();
    this.open.room[last2].matched.become(matched);
    const canHaveContent = namespace === Namespace.Html ? !isAmong(VOID, name) : !isSelfClosing;
    const start = pinned(Mutations.default());
    const end2 = pinned(Mutations.default());
    const handlers = pinned(new Vec<(a: Pinned<EndTag>) => void>());
    const raw2: Bytes | null = raw;
    return {
      kind: UnitKind.Element,
      value: new Element(
        name,
        attributes.moved(),
        raw2,
        isSelfClosing,
        canHaveContent,
        /* isRenamed */ false,
        /* removesContent */ false,
        start.moved(),
        end2.moved(),
        handlers.moved(),
      ),
    };
  }

  endTag(this: Pinned<HtmlRewriter>, name: Bytes, raw: Bytes): Unit {
    this.mode = Mode.Data;
    const leaves =
      this.namespaces.length >= 1 && this.namespaces.room[this.namespaces.length - 1] === Namespace.Svg
        ? eqIgnoreAsciiCase(name, letters("svg"))
        : this.namespaces.length >= 1 && this.namespaces.room[this.namespaces.length - 1] === Namespace.MathML
          ? eqIgnoreAsciiCase(name, letters("math"))
          : this.namespaces.length >= 2 && this.namespaces.room[this.namespaces.length - 2] === Namespace.Svg
            ? isAmong(letters(" desc title foreignobject "), name)
            : this.namespaces.length >= 2 &&
              this.namespaces.room[this.namespaces.length - 2] === Namespace.MathML &&
              isAmong(letters(" mi mo mn ms mtext annotation-xml "), name);
    if (leaves) this.namespaces.length > 0 ? this.namespaces.pop() : null;
    const handlers = pinned(new Vec<(a: Pinned<EndTag>) => void>());
    const all = this.open.all();
    const from = lastPositionFrom(0, all.length, i => eqIgnoreAsciiCase(all[i].name, name)) ?? this.open.length;
    for (const it of this.open.splitOff(from).all()) {
      for (const item of it.matched.all()) this.active.room[item] = (this.active.room[item] - 1) >>> 0;
      this.hidden -= bitOf(it.hidesContent);
      reversePart(it.atEnd.room, 0, it.atEnd.length);
      handlers.add(it.atEnd.all());
      it.atEnd.length = 0;
    }
    this.children.truncate(from + 1);
    return { kind: UnitKind.EndTag, first: new EndTag(name, raw, Mutations.default()), second: handlers };
  }

  runHandler(this: Pinned<HtmlRewriter>): true | ThrownBoxDynError | null {
    const { elementContentHandlers: elements, documentContentHandlers: documents } = this.settings;
    const unit = this.unit;
    if (unit !== null && unit.kind === UnitKind.EndTag) {
      const { first: it, second: handlers } = unit;
      const handler: ((a: Pinned<EndTag>) => void) | null = handlers.length > 0 ? handlers.pop() : null;
      const x = handler !== null ? failureOf(() => handler(it), ThrownBoxDynError) : null;
      return x;
    }
    while (this.nextHandler < elements.length + documents.length) {
      const i = this.nextHandler;
      this.nextHandler++;
      let result: true | ThrownBoxDynError | null;
      if (i < elements.length) {
        const unit = this.unit;
        if (unit === null) return null;
        const unit2 = unit;
        switch (unit2.kind) {
          case UnitKind.Element: {
            const it = unit2.value;
            if (this.open.length === 0) return null;
            if (this.open.room[this.open.length - 1].matched.all().includes(i)) {
              const f: ((a: Pinned<Element>) => void) | null = elements.room[i][1].element;
              if (f !== null) {
                const result2 = failureOf(() => f(it), ThrownBoxDynError);
                result = result2;
              } else {
                result = null;
              }
              break;
            }
            result = null;
            break;
          }
          case UnitKind.Comment: {
            const it = unit2.value;
            if (this.active.room[i] > 0) {
              const f: ((a: Pinned<Comment>) => void) | null = elements.room[i][1].comments;
              if (f !== null) {
                const result2 = failureOf(() => f(it), ThrownBoxDynError);
                result = result2;
              } else {
                result = null;
              }
              break;
            }
            result = null;
            break;
          }
          case UnitKind.Text: {
            const it = unit2.value;
            if (this.active.room[i] > 0) {
              const f: ((a: Pinned<TextChunk>) => void) | null = elements.room[i][1].text;
              if (f !== null) {
                const result2 = failureOf(() => f(it), ThrownBoxDynError);
                result = result2;
              } else {
                result = null;
              }
              break;
            }
            result = null;
            break;
          }
          default:
            result = null;
        }
      } else {
        const at = i - elements.length;
        const handlers = documents.room[at];
        const unit = this.unit;
        if (unit === null) return null;
        const unit2 = unit;
        switch (unit2.kind) {
          case UnitKind.Doctype: {
            const it = unit2.value;
            const f: ((a: Pinned<Doctype>) => void) | null = handlers.doctype;
            if (f !== null) {
              const result2 = failureOf(() => f(it), ThrownBoxDynError);
              result = result2;
            } else {
              result = null;
            }
            break;
          }
          case UnitKind.Comment: {
            const it = unit2.value;
            const f: ((a: Pinned<Comment>) => void) | null = handlers.comments;
            if (f !== null) {
              const result2 = failureOf(() => f(it), ThrownBoxDynError);
              result = result2;
            } else {
              result = null;
            }
            break;
          }
          case UnitKind.Text: {
            const it = unit2.value;
            const f: ((a: Pinned<TextChunk>) => void) | null = handlers.text;
            if (f !== null) {
              const result2 = failureOf(() => f(it), ThrownBoxDynError);
              result = result2;
            } else {
              result = null;
            }
            break;
          }
          case UnitKind.End: {
            const it = unit2.value;
            const f = handlers.end;
            handlers.end = null as ((a: Pinned<DocumentEnd>) => void) | null;
            if (f !== null) {
              const result2 = failureOf(() => f(it), ThrownBoxDynError);
              result = result2;
            } else {
              result = null;
            }
            break;
          }
          default:
            result = null;
        }
      }
      if (result !== null) return result;
    }
    return null;
  }

  finish(this: Pinned<HtmlRewriter>): void {
    const old = this.unit;
    this.unit = null;
    const unit = old!;
    switch (unit.kind) {
      case UnitKind.Element: {
        const it = unit.value;
        const raw = it.raw;
        this.emitMutated(it.start, (raw !== null ? pinned(Buf.of(raw)) : pinned(it.serialized())).bytes());
        if (!it.canHaveContent) {
          if (this.open.length > 0) this.open.pop();
          return;
        }
        const end = it.end;
        const name = it.isRenamed ? it.name : null;
        const last = this.open.length - 1;
        if (this.open.length === 0) unreachable();
        const open = this.open.room[last];
        if (name !== null || end.isRemoved || end.before.length !== 0 || end.after.length !== 0) {
          open.atEnd.push(tag => {
            const raw = tag.raw;
            tag.raw = raw !== null && name === null ? raw : null;
            tag.name = name ?? tag.name;
            tag.mutations.become(end);
          });
        }
        open.atEnd.add(it.handlers.all());
        open.hidesContent = it.removesContent;
        for (const item of open.matched.all()) this.active.room[item] = (this.active.room[item] + 1) >>> 0;
        this.hidden += bitOf(it.removesContent);
        this.children.push(Children.default());
        return;
      }
      case UnitKind.EndTag: {
        const it = unit.first;
        const raw = it.raw;
        this.emitMutated(it.mutations, (raw !== null ? pinned(Buf.of(raw)) : pinned(concat(letters("</"), it.name, letters(">")))).bytes());
        return;
      }
      case UnitKind.Comment: {
        const it = unit.value;
        const raw = it.raw;
        this.emitMutated(
          it.mutations,
          (raw !== null ? pinned(Buf.of(raw)) : pinned(concat(letters("<!--"), it.text, letters("-->")))).bytes(),
        );
        return;
      }
      case UnitKind.Text: {
        const it = unit.value;
        this.emitMutated(it.mutations, bytesOf(it.text));
        return;
      }
      case UnitKind.Doctype: {
        const it = unit.value;
        this.emitMutated(it.mutations, it.raw);
        return;
      }
      case UnitKind.End: {
        const it = unit.value;
        this.settings.documentContentHandlers.length = 0;
        this.emit(it.added.bytes());
        return;
      }
    }
  }
}

const VOID: Bytes = bytesOf(" area base basefont bgsound br col embed hr img input keygen link meta param source track wbr ");
const RAW: Bytes = bytesOf(" textarea title style iframe xmp noembed noframes noscript ");

const LEAVES_FOREIGN: Bytes = bytesOf(
  " b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var ",
);

function isAmong(names: Bytes, name: Bytes): boolean {
  "use inline";
  const buffer = pinned(mappedBytes(name, lower));
  return indexOf(names, concat(letters(" "), buffer.bytes(), letters(" ")).bytes()) !== null;
}

function rewriterStartsWith(bytes: Bytes, lower: Bytes): boolean {
  "use inline";
  return bytes.length >= lower.length && eqIgnoreAsciiCase(bytes.subarray(0, lower.length), lower);
}

function endsName(c: u8): boolean {
  "use inline";
  return isAsciiBlank(c) || c === ch("/") || c === ch(">");
}

function isTag(bytes: Bytes, opening: Bytes, name: Bytes): boolean {
  if (!(startsWith(bytes, opening) && rewriterStartsWith(bytes.subarray(opening.length), name))) return false;
  const at = opening.length + name.length;
  return at < bytes.length && endsName(bytes[at]);
}

function skip(s: Bytes, at: usize, wanted: (a: u8) => boolean): usize {
  "use inline";
  while (at < s.length && wanted(s[at])) at++;
  return at;
}

/** The name, the attributes, whether it ends with `/>`, and the length */
function tag(s: Bytes, from: usize): [Bytes, Pinned<Vec<Attribute>>, boolean, usize] | null {
  const at = skip(s, from, c => !endsName(c));
  const attributes = pinned(new Vec<Attribute>());
  let at2: usize = at;
  const name = s.subarray(from, at2);
  for (;;) {
    const after = at2;
    at2 = skip(s, at2, c => isAsciiBlank(c) || c === ch("/"));
    if (at2 >= s.length) return null;
    if (s[at2] === ch(">")) return [name, attributes, at2 > after && s[at2 - 1] === ch("/"), at2 + 1];
    const start = at2;
    const nameEnd = skip(s, at2 + 1, c => !endsName(c) && c !== ch("="));
    let value: Bytes = NOTHING;
    let end: usize = nameEnd;
    at2 = skip(s, nameEnd, c => isAsciiBlank(c));
    if (at2 >= s.length) return null;
    if (s[at2] === ch("=")) {
      at2 = skip(s, at2 + 1, c => isAsciiBlank(c));
      if (at2 >= s.length) return null;
      const quote = s[at2];
      const quotes = bitOf(quote === ch('"') || quote === ch("'"));
      const valueEnd = skip(s, at2 + quotes, c => {
        if (quotes === 1) return c !== quote;
        return !isAsciiBlank(c) && c !== ch(">");
      });
      if (valueEnd >= s.length) return null;
      value = s.subarray(at2 + quotes, valueEnd);
      end = valueEnd + quotes;
      at2 = end;
    }
    attributes.push(new Attribute(s.subarray(start, nameEnd), value, s.subarray(start, end)));
  }
}

function doctype(raw: Bytes): Doctype {
  const s = raw.subarray(0, raw.length - 1);
  const start = skip(s, 9, c => isAsciiBlank(c));
  const end = skip(s, start, c => !isAsciiBlank(c));
  let at: usize = skip(s, end, c => isAsciiBlank(c));
  const isPublic = rewriterStartsWith(s.subarray(at), letters("public"));
  const isSystem = rewriterStartsWith(s.subarray(at), letters("system"));
  at += 6;
  const quoted = (): Bytes | null => {
    at = skip(s, at, c => isAsciiBlank(c));
    const at2 = at;
    let x: u8 | null;
    if (at2 < s.length) {
      const c = s[at2];
      x = c === ch('"') || c === ch("'") ? s[at2] : null;
    } else {
      x = null;
    }
    const quote = x;
    if (quote === null) return null;
    const from = at + 1;
    at = skip(s, from, c => c !== quote) + 1;
    return s.subarray(from, at - 1);
  };
  const publicId: Bytes | null = isPublic ? quoted() : null;
  const systemId: Bytes | null = isPublic || isSystem ? quoted() : null;
  return new Doctype(raw, Mutations.default());
}

export class ThrownRewritingError {
  constructor(readonly error: RewritingError) {}
}
