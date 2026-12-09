"use dough";
// `Bun.deepMatch`, `toMatchObject`, `expect.objectContaining`.
import { EMPTY, stackGuard } from "dough";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject, Loose, P, realm } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { askDomNodes, askMatchers, AsymmetricMatcher, deepEquals, enumerated, Mode, showsNothing, testers } from "./deep-equals.ts";

/** An object, and the pattern that it has met. */
class Meeting {
  /** What a matcher has matched, and what leads there. */
  readonly matched = new Map<Key, AsymmetricMatcher>();
  readonly parts = new Map<Key, Meeting>();
  changes = false;
  private copy: JS | Empty = EMPTY;

  constructor(readonly object: JSObject) {}

  private shallowCopy(): JSObject | null {
    const o = this.object;
    if (!(o instanceof JSArray) && !E.isOrdinary(o)) return null;
    const copy = o instanceof JSArray ? E.newArray([]) : new Loose(E.rootShape(o.shape.proto));
    for (const key of o.ownKeys()) {
      const d = E.descOf(o.getOwn(key));
      copy.define(key, new E.Desc(d.has, d.flags | P.Configurable | P.Writable, d.value, d.getter, d.setter));
    }
    if (o instanceof JSArray) E.setLength(copy, o.length);
    return copy;
  }

  /** The object, with the matchers in the place of what they have matched. */
  replaced(): JS {
    stackGuard();
    const known = this.copy;
    if (known !== EMPTY) return known;
    const copy = this.changes ? this.shallowCopy() : null;
    this.copy = copy ?? this.object;
    if (copy === null) return this.object;
    for (const [key, matcher] of [...this.matched]) copy.create(key, matcher);
    for (const [key, part] of [...this.parts]) if (part.changes) copy.create(key, part.replaced());
    return copy;
  }
}

function hasBelowObjectPrototype(from: JSObject, key: Key): boolean {
  for (let o: JSObject | null = from, depth = 0; o !== null && !E.isObjectPrototype(o); o = o.getProto()) {
    if (o.hasOwn(key)) return true;
    if (++depth > 40000) E.throwRange("Maximum call stack size exceeded.");
  }
  return false;
}

/** No proxy is asked for it. */
function fieldOf(from: JSObject, name: E.JSSymbol): JS | Empty {
  for (let o: JSObject | null = from; o !== null; o = o.proxyTarget() === null ? o.shape.proto : null) {
    const slot = o.shape.find(name);
    if (slot >= 0) return o.slot(slot);
  }
  return EMPTY;
}

function hasPlainly(o: JS, pattern: JS, depth: int): boolean {
  if (!(o instanceof JSObject) || !(pattern instanceof JSObject)) return E.sameValue(o, pattern) && !(o instanceof JSObject);
  if (!(o instanceof E.PlainObject && pattern instanceof E.PlainObject) || depth === 0) return false;
  const shape = pattern.shape, own = o.shape;
  if (shape.proto !== realm.objectProto || own.proto !== shape.proto || E.summaryOf(pattern)?.isPlain !== true) return false;
  for (let i = 0; i < shape.count; i++) {
    const slot = own.find(shape.table.keys[i] as Key);
    if (slot < 0 || (own.flagsAt(slot) & P.Accessor) !== 0 || !hasPlainly(o.slot(slot) as JS, pattern.slot(i) as JS, depth - 1)) return false;
  }
  return true;
}

/** False if it takes a closer look */
export const matchesPlainly = (o: JS, pattern: JS): boolean => testers.ask === null && showsNothing(realm.objectProto) && hasPlainly(o, pattern, 8);

export class Match {
  private readonly met = new Map<JSObject, Gc<Map<JSObject, Meeting>>>();
  private readonly meetings: Meeting[] = [];
  private readonly root: Meeting;
  isMatch: boolean;

  constructor(
    object: JSObject,
    private readonly pattern: JSObject,
    private readonly hasMatchers: boolean,
    /** For `expect.objectContaining`, whose parts have to be equal. */
    private readonly isShallow: boolean,
  ) {
    "use open";
    this.root = new Meeting(object);
    this.isMatch = false;
    this.meetings.push(this.root);
    this.isMatch = this.matches(this.root, this.pattern);
  }

  replaced(): JS {
    for (const m of this.meetings) m.changes = m.matched.size > 0;
    for (let changed = true; changed;) {
      changed = false;
      for (const m of this.meetings) {
        if (!m.changes && [...m.parts.values()].some(part => part.changes)) changed = m.changes = true;
      }
    }
    return this.root.replaced();
  }

  private patternsOf(o: JSObject): Gc<Map<JSObject, Meeting>> {
    let patterns = this.met.get(o);
    if (patterns === undefined) this.met.set(o, (patterns = new Map<JSObject, Meeting>()));
    return patterns;
  }

  private partMatches(of: Meeting, key: Key, value: JSObject, pattern: JSObject): boolean {
    if (this.met.size === 0) this.patternsOf(this.root.object).set(this.pattern, this.root);
    const patterns = this.patternsOf(value);
    const known = patterns.get(pattern);
    const part = known ?? new Meeting(value);
    of.parts.set(key, part);
    if (known !== undefined) return true;
    patterns.set(pattern, part);
    this.meetings.push(part);
    return this.matches(part, pattern);
  }

  private matches(meeting: Meeting, pattern: JSObject): boolean {
    stackGuard();
    const o = meeting.object;
    const ask = this.hasMatchers ? testers.ask : null;
    const tested = this.isShallow ? undefined : ask?.(o, pattern);
    if (tested !== undefined) return tested === true;
    if (o === pattern) return true;
    const asNodes = this.hasMatchers ? askDomNodes(o, pattern, true, false) : undefined;
    if (asNodes !== undefined) return asNodes === true;
    const keys = enumerated(pattern, true);
    if (E.isArray(o) && E.isArray(pattern)) {
      const length = o instanceof JSArray ? o.length : 0;
      if (length !== (pattern instanceof JSArray ? pattern.length : 0) || enumerated(o, true).length !== keys.length) return false;
    }
    if (pattern instanceof JSArray && !E.isArray(o)) return false;
    for (const key of keys) {
      if (key === "__proto__" && !this.isShallow && pattern.hasOwn(key) && !hasBelowObjectPrototype(o, key)) return false;
      const isField = key instanceof E.JSSymbol && key.isPrivateField;
      const value = isField ? fieldOf(o, key as E.JSSymbol) : o.has(key) ? o.getProp(key) : EMPTY;
      if (value === EMPTY) return false;
      const wanted = isField ? E.orUndefined(fieldOf(pattern, key as E.JSSymbol)) : pattern.getProp(key);
      const said = this.hasMatchers ? askMatchers(value, wanted) : undefined;
      if (said === false) return false;
      if (said === true) {
        if (wanted instanceof AsymmetricMatcher) meeting.matched.set(key, wanted);
      } else if (!(value instanceof JSObject) || !(wanted instanceof JSObject)) {
        if ((ask?.(value, wanted) ?? E.sameValue(value, wanted)) !== true) return false;
      } else if (this.isShallow ? !deepEquals(value, wanted, Mode.Matchers) : !this.partMatches(meeting, key, value, wanted)) {
        return false;
      }
    }
    return true;
  }
}
