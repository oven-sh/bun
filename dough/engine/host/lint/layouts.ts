"use dough";
// From jsc/bindings/LintNodes.cpp: which properties the nodes of each type have. lint/js_plugin/layouts.rs writes it.
import { atom, fixedOf, popcount64, u64 } from "dough";
import * as E from "../../index.ts";
import { Accessor, JSObject, P, realm, Shape } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Ask, at, Host, nameIn, NO_BYTES, NO_WORDS, NONE, protoOfClass, wordsIn } from "./host.ts";
import type { Bytes, Words } from "./host.ts";
import { LAZY, Pending } from "./lazy.ts";
import type { Tokens } from "./tokens.ts";

export const enum Dialect {
  TypeScript,
  Espree,
  Oxlint,
  OxlintJavaScript,
  TypeScriptWithStartEnd,
}
const DIALECTS = 5;

/** What is in a property, if it is not the field with that number. */
export const enum What {
  Type = 0xf0,
  Start,
  End,
  Range,
  Parent,
  Loc,
  Undefined,
  Comments,
  Tokens,
  Deprecated,
  False,
  EmptyList,
  Value,
}
const KEYS_OF_OTHER_TYPES = ["argument", "", "expression", "typeAnnotation", "name arguments"];

function ones(bits: u32): u32 {
  return popcount64(u64(bits));
}

export class Template {
  constructor(
    readonly shape: Shape,
    /** What is the same in all. */
    readonly slots: Fixed<JS>,
    /** Pairs of a slot and what goes there */
    readonly own: Fixed<u8>,
    readonly parent: u8,
  ) {}
}

export class Layout {
  /** For each set of the fields in `leftOut` that are there, then the same for `alternate`. */
  readonly templates: (Template | null)[] = new Array<Template | null>(32).fill(null);

  constructor(
    readonly fieldCount: u32,
    readonly visitorKeys: u32,
    readonly leftOut: u32,
    /** A name and a `What` for each */
    readonly properties: Words,
    readonly alternate: Words,
  ) {}
}

export class Layouts {
  isLoaded = false;
  deprecated: JS = undefined;
  readonly types: Atom[] = [];
  readonly strings: Atom[] = [];
  private names: Bytes = NO_BYTES;
  private readonly all: Layout[] = [];
  private readonly orders: Words[] = [];
  private readonly protos: (JSObject | null)[] = [null, null, null];
  private readonly keys: (JSObject | null)[] = [null, null, null];
  private readonly emptyLists = new Map<Atom, Accessor>();

  constructor(
    private readonly host: Host,
    private readonly tokens: Tokens,
    private readonly lazyLoc: Accessor,
    private readonly locGetter: JSObject,
  ) {}

  private isName(reference: u32): boolean {
    return (reference >>> 8) + (reference & 255) <= this.names.length;
  }

  private name(reference: u32): Atom {
    return nameIn(this.names.subarray(reference >>> 8, (reference >>> 8) + (reference & 255)));
  }

  private areProperties(list: Words, fieldCount: u32): boolean {
    let hasParent = list.length === 0;
    for (let i = 0; i < list.length; i += 2) {
      const what = list[i + 1];
      if (!this.isName(list[i]) || (what >= fieldCount && (what < What.Type || what > What.Value))) return false;
      hasParent ||= what === What.Parent;
    }
    return hasParent && list.length <= 128;
  }

  load(): boolean {
    const bytes = this.host.ask(Ask.Layouts) ?? NO_BYTES, words = wordsIn(bytes);
    if (words.length < 5) return false;
    const typeCount = words[0], stringCount = words[1], wordCount = words[2], end = wordCount - stringCount - words[4];
    if (words[3] !== DIALECTS || typeCount > 256 || wordCount > words.length || end < 5) return false;
    this.names = bytes.subarray(wordCount * 4);
    this.types.length = this.strings.length = this.all.length = this.orders.length = 0;
    let from = 5;
    for (let i = 0; i < typeCount * DIALECTS; i++) {
      if (i % DIALECTS === 0) {
        if (from >= end || !this.isName(words[from])) return false;
        this.types.push(this.name(words[from++]));
      }
      if (end - from < 5) return false;
      const first = from + 5, second = first + words[from + 3] * 2, next = second + words[from + 4] * 2;
      if (next > end || first === second || words[from] > 32 || ones(words[from + 2]) > 4) return false;
      const layout = new Layout(words[from], words[from + 1], words[from + 2], words.subarray(first, second), words.subarray(second, next));
      if (!this.areProperties(layout.properties, layout.fieldCount) || !this.areProperties(layout.alternate, layout.fieldCount)) return false;
      this.all.push(layout);
      from = next;
    }
    if (from !== end) return false;
    for (; from < end + stringCount; from++) {
      if (!this.isName(words[from])) return false;
      this.strings.push(this.name(words[from]));
    }
    for (let i = 0; i < 3; i++) {
      if (from >= wordCount || from + 1 + words[from] * 2 > wordCount) return false;
      const order = words.subarray(from + 1, from + 1 + words[from] * 2);
      for (let k = 0; k < order.length; k += 2) {
        if (!this.isName(order[k]) || (order[k + 1] >= typeCount && NONE - order[k + 1] >= KEYS_OF_OTHER_TYPES.length)) return false;
      }
      this.orders.push(order);
      from += 1 + order.length;
    }
    return (this.isLoaded = true);
  }

  get dialect(): Dialect {
    const host = this.host;
    if (host.isOxlint) return host.shortensNodes ? Dialect.OxlintJavaScript : Dialect.Oxlint;
    return host.isEspree ? Dialect.Espree : host.hasStartEnd ? Dialect.TypeScriptWithStartEnd : Dialect.TypeScript;
  }

  /** Which of the first three it is a kind of. */
  family(dialect: Dialect): Dialect {
    return dialect === Dialect.OxlintJavaScript ? Dialect.Oxlint : dialect === Dialect.TypeScriptWithStartEnd ? Dialect.TypeScript : dialect;
  }

  layout(dialect: Dialect, type: int): Layout {
    return this.all[type * DIALECTS + dialect];
  }

  private protoOf(family: Dialect): JSObject {
    if (family === Dialect.TypeScript) return realm.objectProto;
    const known = this.protos[family];
    if (known !== null) return known;
    const made = (this.protos[family] = family === Dialect.Espree ? protoOfClass("Node", 3) : E.newObject());
    if (family === Dialect.Oxlint) made.append("loc", new Accessor(this.locGetter, undefined), P.Enumerable | P.Accessor);
    return made;
  }

  private accessorFor(what: u32, key: Atom, type: Atom, isOxlint: boolean): Accessor | null {
    if (what === What.Loc) return this.lazyLoc;
    if (what === What.Comments || what === What.Tokens) {
      const isComments = what === What.Comments;
      if (!isOxlint) return new Pending(key, () => this.tokens.ofProgram(isComments));
      return new Accessor(E.newNative("get " + key, 0, () => this.tokens.ofProgram(isComments)), undefined);
    }
    if (what === What.EmptyList) {
      if (!this.emptyLists.has(key)) this.emptyLists.set(key, new Pending(key, () => E.newArray([])));
      return this.emptyLists.get(key)!;
    }
    if (what !== What.Deprecated) return null;
    const pair = E.getV(this.deprecated, atom(type + "." + key)), getter = at(pair, 0), setter = at(pair, 1);
    if (!E.isCallable(getter) || !E.isCallable(setter)) E.throwType("Expected a getter and a setter");
    return new Accessor(getter, setter);
  }

  private makeTemplate(dialect: Dialect, type: int, which: u32, isAlternate: boolean): Template {
    const layout = this.layout(dialect, type), properties = isAlternate ? layout.alternate : layout.properties, family = this.family(dialect);
    const slots: JS[] = [], own: u8[] = [];
    let shape = E.rootShape(this.protoOf(family)), parent = 0;
    for (let i = 0; i < properties.length; i += 2) {
      const what = properties[i + 1], key = this.name(properties[i]);
      const isLeftOut = what < 32 && ((layout.leftOut >>> what) & 1) !== 0 && ((which >>> ones((layout.leftOut & ((1 << what) - 1)) >>> 0)) & 1) === 0;
      if (isLeftOut) continue;
      if (shape.find(key) >= 0 || E.arrayIndexOf(key) >= 0) E.throwType("The layouts are not as expected");
      if (what < What.Type || what === What.Start || what === What.End || what === What.Range) own.push(slots.length & 255, what & 255);
      if (what === What.Parent) parent = slots.length;
      const accessor = this.accessorFor(what, key, this.types[type], family === Dialect.Oxlint);
      shape = shape.with(key, accessor === null ? P.All : what === What.Deprecated ? P.Configurable | P.Accessor : LAZY);
      if (what === What.Type) slots.push(this.types[type]);
      else if (what === What.False) slots.push(false);
      else if (what === What.Value) slots.push("value");
      else slots.push(accessor ?? (family === Dialect.Oxlint || what === What.Parent ? null : undefined));
    }
    return new Template(shape, fixedOf(slots), fixedOf(own), parent & 255);
  }

  /** `which`: a bit for each of the fields in `leftOut`, whether it is there. */
  templateFor(layout: Layout, dialect: Dialect, type: int, which: u32, isAlternate: boolean): Template {
    const index = which + (isAlternate ? 16 : 0);
    return layout.templates[index] ?? (layout.templates[index] = this.makeTemplate(dialect, type, which, isAlternate));
  }

  private keysOf(family: Dialect, type: u32): JS[] {
    if (type >= this.types.length) return KEYS_OF_OTHER_TYPES[NONE - type].split(" ").filter(key => key !== "").map<JS>(atom);
    const layout = this.layout(family === Dialect.Espree ? family : Dialect.TypeScript, type), keys: JS[] = [];
    for (let field = 0; field < layout.fieldCount; field++) {
      if (((layout.visitorKeys >>> field) & 1) === 0) continue;
      for (let i = 0; i < layout.properties.length; i += 2) if (layout.properties[i + 1] === field) keys.push(this.name(layout.properties[i]));
    }
    return keys;
  }

  visitorKeys(family: Dialect): JSObject {
    const known = this.keys[family];
    if (known !== null) return known;
    const all = (this.keys[family] = E.newObject()), order = family < this.orders.length ? this.orders[family] : NO_WORDS;
    for (let i = 0; i < order.length; i += 2) {
      const list = E.arrayOf(this.keysOf(family, order[i + 1]));
      E.freeze(list, true);
      all.create(E.keyOfString(this.name(order[i])), list);
    }
    E.freeze(all, true);
    return all;
  }
}
