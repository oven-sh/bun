"use dough";
// What the handlers of an HTMLRewriter are called with. It is of no use once they have returned.
import { Attribute, Comment, Doctype, DocumentEnd, Element, EndTag, Handler, Text, Unit } from "../../../bun/html/units.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { bytesIn, bytewise } from "../../../bun/net/bytewise.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { eachGlobal, former } from "../renewal.ts";
import { Native, newError, option, refuse } from "./shared.ts";

const NAMESPACES = ["http://www.w3.org/1999/xhtml", "http://www.w3.org/2000/svg", "http://www.w3.org/1998/Math/MathML"];
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const enum Kind {
  Element,
  Text,
  Comment,
  EndTag,
  Doctype,
  End,
  Attributes,
}
let shapes: Gc<E.Shape[]> = [];
eachGlobal<Gc<E.Shape[]>>(it => former(shapes, (shapes = it)), () => []);

export function rewriterError(message: string): JSObject {
  const e = newError(message);
  e.append("name", "HTMLRewriterError", P.All);
  return e;
}

function shown(text: string): string {
  return decoder.decode(bytesIn(text));
}

function kindOf(unit: Unit): Kind {
  if (unit instanceof Element) return Kind.Element;
  if (unit instanceof Text) return Kind.Text;
  return unit instanceof Comment ? Kind.Comment : unit instanceof EndTag ? Kind.EndTag : unit instanceof Doctype ? Kind.Doctype : Kind.End;
}

class Attributes extends Loose {
  private at: int = 0;

  constructor(
    private of: Lent | null,
    private readonly version: int,
  ) {
    super(shapes[Kind.Attributes]);
  }

  private step(): Attribute | undefined {
    const of = this.of, unit = of?.unit;
    return unit instanceof Element && of?.version === this.version ? unit.attributes.at(this.at++) : undefined;
  }

  next(): JS {
    const found = this.step();
    if (found !== undefined) return E.resultObject(E.arrayOf([shown(found.lower), shown(found.value)]), false);
    this.of = null;
    return E.resultObject(undefined, true);
  }
}

export class Lent extends Loose {
  readonly kind: Kind;
  /** Of the attributes */
  version: int = 0;
  private readonly known = new Map<string, JS>();

  constructor(
    public unit: Unit | null,
    readonly handlerFor: (f: JS) => Handler,
  ) {
    super(shapeOf(kindOf(unit!)));
    this.kind = kindOf(unit!);
  }

  cached(name: string, get: () => JS): JS {
    if (!this.known.has(name)) this.known.set(name, get());
    return this.known.get(name);
  }
}

function textAt(args: Args, at: int): string {
  return bytewise(E.toStr(args.at(at) ?? refuse("Expected string")));
}

function isHtml(options: JS): boolean {
  return options instanceof JSObject && E.toBoolean(option(options, "html"));
}

function check(flaw: string): void {
  if (flaw !== "") throw rewriterError(shown(flaw));
}

class Members<T extends Unit> {
  private readonly c: Native<Lent>;

  /** `gone`: what most methods return when it is too late */
  constructor(
    name: Atom,
    kind: Kind,
    private readonly cast: (unit: Unit | null) => T | null,
    private readonly gone: JS,
  ) {
    this.c = new Native<Lent>(name, v => (v instanceof Lent && v.kind === kind ? v : null));
  }

  method(name: Atom, arity: u8, body: Own<(unit: T | null, self: Lent, args: Args) => JS>): void {
    this.c.method(name, arity, (self, args) => body(this.cast(self.unit), self, args));
  }

  plain(name: Atom, act: Own<(unit: T) => void>, gone: JS = this.gone): void {
    this.method(name, 0, (unit, self) => (unit === null ? gone : (act(unit), self)));
  }

  content(name: Atom, act: Own<(unit: T, content: string, isHtml: boolean) => void>): void {
    this.c.method(name, 1, (self, args) => {
      const content = textAt(args, 0), how = isHtml(args.at(1)), unit = this.cast(self.unit);
      return unit === null ? this.gone : (act(unit, content, how), self);
    });
  }

  getter(name: Atom, get: Own<(unit: T, self: Lent) => JS>, isCached: boolean = false): void {
    const now = (self: Lent): JS => {
      const unit = this.cast(self.unit);
      return unit === null ? undefined : get(unit, self);
    };
    this.c.getter(name, self => (isCached ? self.cached(name, () => now(self)) : now(self)));
  }

  field(name: Atom, gone: JS, get: Own<(unit: T) => string>, set: Own<(unit: T, text: string) => void>): void {
    this.c.field(
      name,
      self => {
        const unit = this.cast(self.unit);
        return unit === null ? gone : shown(get(unit));
      },
      (self, v) => {
        const text = self.unit === null ? "" : bytewise(E.toStr(v)), unit = this.cast(self.unit);
        if (unit !== null) set(unit, text);
      },
    );
  }

  around(): void {
    this.content("after", (unit, content, how) => unit.addAfter(content, how));
    this.content("before", (unit, content, how) => unit.addBefore(content, how));
  }

  removable(): void {
    this.plain("remove", unit => unit.remove());
    this.getter("removed", unit => unit.changes.isRemoved);
  }

  seal(): E.Shape {
    return this.c.seal();
  }
}

function defineElement(): E.Shape {
  const m = new Members<Element>("Element", Kind.Element, unit => (unit instanceof Element ? unit : null), undefined);
  const living = (self: Lent): Element | null => (self.unit instanceof Element ? self.unit : null);
  m.content("after", (e, content, how) => e.addAfter(content, how));
  m.content("append", (e, content, how) => e.append(content, how));
  m.getter("attributes", (e, self) => new Attributes(self, self.version));
  m.content("before", (e, content, how) => e.addBefore(content, how));
  m.getter("canHaveContent", e => e.canHaveContent);
  m.method("getAttribute", 1, (e, self, args) => {
    const name = textAt(args, 0), value = living(self)?.attribute(name) ?? null;
    return value === null ? null : shown(value);
  });
  m.method("hasAttribute", 1, (e, self, args) => {
    const name = textAt(args, 0);
    return (living(self)?.attribute(name) ?? null) !== null;
  });
  m.getter("namespaceURI", e => NAMESPACES[e.namespace], true);
  m.method("onEndTag", 1, (e, self, args) => {
    if (e === null) return null;
    if (!E.isCallable(args.at(0))) E.throwType("element.onEndTag() expects a function");
    if (!e.canHaveContent) throw rewriterError("No end tag.");
    e.handlerOfEnd = self.handlerFor(args.at(0));
    return self;
  });
  m.content("prepend", (e, content, how) => e.prepend(content, how));
  m.plain("remove", e => e.remove());
  m.plain("removeAndKeepContent", e => e.removeTags());
  m.method("removeAttribute", 1, (e, self, args) => {
    const name = textAt(args, 0);
    self.version++;
    living(self)?.removeAttribute(name);
    return self.unit === null ? undefined : self;
  });
  m.getter("removed", e => e.changes.isRemoved);
  m.content("replace", (e, content, how) => e.replace(content, how));
  m.getter("selfClosing", e => e.isSelfClosing);
  m.method("setAttribute", 2, (e, self, args) => {
    const name = textAt(args, 0), value = textAt(args, 1);
    self.version++;
    check(living(self)?.setAttribute(name, value) ?? "");
    return self.unit === null ? undefined : self;
  });
  m.content("setInnerContent", (e, content, how) => e.setContent(content, how));
  m.field("tagName", undefined, e => lowered(e.name), (e, name) => check(e.rename(name)));
  return m.seal();
}

function defineText(): E.Shape {
  const m = new Members<Text>("TextChunk", Kind.Text, unit => (unit instanceof Text ? unit : null), undefined);
  m.around();
  m.getter("lastInTextNode", t => t.isLast, true);
  m.removable();
  m.content("replace", (t, content, how) => t.replace(content, how));
  m.getter("text", t => t.text);
  return m.seal();
}

function defineComment(): E.Shape {
  const m = new Members<Comment>("Comment", Kind.Comment, unit => (unit instanceof Comment ? unit : null), null);
  m.around();
  m.removable();
  m.content("replace", (c, content, how) => c.replace(content, how));
  m.field("text", null, c => c.text, (c, text) => check(c.setText(text)));
  return m.seal();
}

function defineEndTag(): E.Shape {
  const m = new Members<EndTag>("EndTag", Kind.EndTag, unit => (unit instanceof EndTag ? unit : null), null);
  m.around();
  m.field("name", undefined, tag => lowered(tag.name), (tag, name) => tag.rename(name));
  m.plain("remove", tag => tag.remove(), undefined);
  return m.seal();
}

function defineDoctype(): E.Shape {
  const m = new Members<Doctype>("DocType", Kind.Doctype, unit => (unit instanceof Doctype ? unit : null), undefined);
  const orNull = (text: string | null): JS => (text === null ? null : shown(text));
  m.getter("name", d => orNull(d.name), true);
  m.getter("publicId", d => orNull(d.publicId), true);
  m.removable();
  m.getter("systemId", d => orNull(d.systemId), true);
  return m.seal();
}

function defineEnd(): E.Shape {
  const m = new Members<DocumentEnd>("DocEnd", Kind.End, unit => (unit instanceof DocumentEnd ? unit : null), null);
  m.content("append", (end, content, how) => end.addBefore(content, how));
  return m.seal();
}

function defineAttributes(): E.Shape {
  const c = new Native<Attributes>("AttributeIterator", v => (v instanceof Attributes ? v : null));
  c.method("next", 0, self => self.next());
  c.proto.append(E.symIterator, E.newNative("[Symbol.iterator]", 0, self => self), P.Hidden);
  return c.seal();
}

function shapeOf(kind: Kind): E.Shape {
  if (shapes.length > 0) return shapes[kind];
  for (const define of [defineElement, defineText, defineComment, defineEndTag, defineDoctype, defineEnd, defineAttributes]) shapes.push(define());
  return shapes[kind];
}
