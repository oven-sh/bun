// What reading, writing and copying properties does to the sets.

import { Graph, NOTHING } from "./graph";
import { CERTAIN, isNamed, Key, keyOf, keyOfMember, KIND_OF, KINDS, Store, Type } from "./steps";
import { Fields, IS_ACCESSOR, IS_HIDDEN, IS_OWN, IS_READ, IS_VARIABLE, Things } from "./things";

/** What a watcher does with each member of its set, and its operands. The first follows FLOW. */
export const enum Rule {
  /** key, to */
  Get = 1,
  /** key, values, number of the assignment */
  Set,
  /** Of a set of keys: objects, to */
  GetComputed,
  /** Of a set of keys: objects, values, Store and odds */
  SetComputed,
  /** Of the prototypes of a thing: field */
  Inherit,
  /** Of the prototypes of a thing: that thing */
  Bequeath,
  /** number of the callback */
  Callback,
  /** Those from here on are in solve.ts. to, kinds */
  Filter,
  /** to, key, key of the text */
  Tagged,
  /** to, prototypes */
  InstanceOf,
  /** to, the other operand */
  Add,
  /** Of a set of constructors: to */
  Instance,
  /** Of a set of callees: frame, step */
  Call,
  /** Of the receivers of a call: key */
  Receive,
  /** Of the values of a field: its thing */
  Bind,
}

export const [LENGTH, PROTOTYPE, CONSTRUCTOR, ITERATOR, NEXT, VALUE] = [
  "length",
  "prototype",
  "constructor",
  "Symbol.iterator",
  "next",
  "value",
].map(keyOf);
/** How many prototypes are searched for a key. */
const MAX_SEARCHED = 16;
/** It is also for the memory, which is not in a pool. */
const WORK_OF_CALLBACK = 8;
/** The detail of a global of which nothing is known but its name. */
export const NO_MODEL = -1;
const STORE_BITS = 3;

/** Whether it can be given properties. */
export const hasFields = (type: Type) => type === Type.Global || type >= Type.Literal;
/** Whether it has a prototype that does not depend on the program. */
const isNative = (type: Type) =>
  type < Type.Global || (type >= Type.Text && type <= Type.Symbol) || (type >= Type.Array && type <= Type.Promise);

export abstract class Objects {
  readonly graph: Graph;
  readonly things: Things;
  readonly fields: Fields;
  /** The built-in prototype by type. */
  readonly prototypes = new Int32Array(Type.Holder + 1);
  readonly anyArray: number;
  /** The fields that were read while their things had no such property. They inherit once nothing else is left to do. */
  readonly missing: number[] = [];
  /** By set. */
  readonly isReadByName: Uint8Array;
  #texts = new Map<number, number>();
  /** By built-in thing: the key of its path. */
  #paths = new Map<number, number>();
  #callbacks: ((thing: number) => void)[] = [];
  /** By thing. */
  #fieldWatchers = new Map<number, ((field: number) => void)[]>();
  /** By field: the sets of getters that wait for it to be read, and the set that its setters take. */
  #getters = new Map<number, number[]>();
  #setters = new Map<number, number>();
  /** By field: the set of its first getter. */
  readonly firstGetters = new Map<number, number>();
  #copies = new Set<number>();
  /** How many fields may still be copied. Many copies of a large object would leave no room for the rest of the program. */
  #copiable: number;
  /** Of each assignment to a set that may grow: that set, and its Store and odds. */
  #assignments: number[] = [];

  constructor(size: number, work: number) {
    this.things = new Things(size >> 1);
    this.isReadByName = new Uint8Array(size);
    this.#copiable = size >> 3;
    this.fields = new Fields(size);
    this.graph = new Graph(size, work, this.things, (thing, rule, a, b, c) => this.tell(thing, rule, a, b, c));
    // So the set of each has its number too.
    for (let type = Type.Nullish; type <= Type.Global; type++) this.alone(this.things.add(type, 0, 0, 0));
    this.anyArray = this.newUnknown(Type.Array);
  }
  /** A collection whose contents are not known. They stay so, since it stands for many that have nothing to do with each other. */
  newUnknown(type: Type) {
    const thing = this.things.add(type, 0, 0, 0);
    for (const key of [Key.Element, Key.MapKey]) this.fields.add(thing, key, Type.Unknown);
    return thing;
  }
  newBuiltin(type: Type, detail: number, path: number) {
    const thing = this.things.add(type, 0, detail, path);
    this.#paths.set(thing, path);
    return thing;
  }
  /** Returns the set of the results. */
  abstract callImplicitly(callees: number, receivers: number, args: number[]): number;

  alone(thing: number) {
    return (this.things.alone[thing] ||= this.graph.newFixed(thing));
  }
  text(key: number) {
    let thing = this.#texts.get(key);
    if (!thing) this.#texts.set(key, (thing = this.things.add(Type.Text, 0, key, 0)));
    return thing;
  }
  /** Calls back with each member that the set has or gets. */
  each(set: number, callback: (thing: number) => void) {
    this.graph.spend(WORK_OF_CALLBACK);
    const number = this.#callbacks.push(callback) - 1;
    this.graph.watch(set, Rule.Callback, number, 0, 0);
    if (this.graph.isFixed(set) && number === this.#callbacks.length - 1) this.#callbacks.pop();
  }
  /** Code that is not followed gets the set. If that is a function, it will be called. */
  escape(set: number) {
    const first = this.graph.member(set, 0);
    if (this.things.type[first] === Type.Function) this.graph.dropped.add(first);
  }
  union(sets: number[]) {
    if (sets.length < 2) return sets[0] ?? NOTHING;
    const all = this.graph.newSet();
    for (const set of sets) this.graph.flow(set, all);
    return all;
  }

  tell(thing: number, rule: Rule, a: number, b: number, c: number): void {
    const { graph } = this;
    switch (rule) {
      case Rule.Get:
        return graph.flow(this.read(thing, a), b);
      case Rule.Set:
        return this.#assign(thing, a, b, this.#assignments[c], this.#assignments[c + 1]);
      case Rule.GetComputed:
        return this.#getUnder(thing, a, b);
      case Rule.SetComputed:
        return this.#setUnder(thing, a, b, c & ((1 << STORE_BITS) - 1), c >> STORE_BITS);
      case Rule.Inherit:
        return graph.flow(this.read(thing, this.fields.key[a]), this.fields.values[a]);
      case Rule.Bequeath:
        return this.#bequeath(thing, a);
      case Rule.Callback:
        return this.#callbacks[a](thing);
    }
  }

  // Fields

  field(thing: number, key: number) {
    const { fields, graph } = this;
    const known = fields.find(thing, key);
    if (known) return known;
    const field = fields.add(thing, key, graph.newSet());
    if (key === Key.Prototype) graph.watch(fields.values[field], Rule.Bequeath, thing, 0, 0);
    return field;
  }
  valuesOf(thing: number, key: number) {
    return this.fields.values[this.field(thing, key)];
  }
  /** In the order in which it has got them. */
  ownFields(thing: number) {
    const own: number[] = [];
    for (let field = this.things.lastField[thing]; field; field = this.fields.previous[field]) own.push(field);
    return own.reverse();
  }
  /** Calls back with each that it has or gets. */
  eachField(thing: number, callback: (field: number) => void) {
    const own = this.ownFields(thing);
    this.graph.spend(own.length + WORK_OF_CALLBACK);
    this.#fieldWatchers.getOrInsertComputed(thing, () => []).push(callback);
    for (const field of own) callback(field);
  }
  /** The same, as long as fields may be copied. */
  eachToCopy(source: number, callback: (field: number) => void) {
    if (this.#copiable <= 0) return;
    this.eachField(source, field => {
      if (this.#copiable-- > 0) callback(field);
    });
  }
  /** The fields that their things have got, and how many watchers are still to be told of each. */
  #news: number[] = [];
  #own(field: number) {
    const { fields, things } = this;
    const thing = fields.thing[field];
    fields.flags[field] |= IS_OWN;
    fields.previous[field] = things.lastField[thing];
    things.lastField[thing] = field;
    things.firstField[thing] ||= field;
    if (isNamed(fields.key[field])) {
      const last = fields.lastOfKey.get(fields.key[field]) ?? 0;
      fields.previousOfKey[field] = last;
      fields.rankOfKey[field] = fields.rankOfKey[last] + 1;
      fields.lastOfKey.set(fields.key[field], field);
    }
    const watchers = this.#fieldWatchers.get(thing);
    if (watchers) this.#news.push(field, watchers.length);
  }
  /** Follows all that is new, until nothing is. */
  settle() {
    const news = this.#news;
    this.graph.settle();
    for (let at = 0; at < news.length; at += 2) {
      const watchers = this.#fieldWatchers.get(this.fields.thing[news[at]])!;
      this.graph.spend(news[at + 1]);
      for (let n = 0; n < news[at + 1]; n++) watchers[n](news[at]);
      this.graph.settle();
    }
    news.length = 0;
  }
  /** The field of the thing or of a prototype that has the property, as far as is known by now, or 0. */
  lookUp(thing: number, key: number) {
    const { fields, graph, things } = this;
    const builtin = this.prototypes[things.type[thing]];
    if (isNative(things.type[thing])) return fields.findOwn(builtin, key) || fields.findOwn(thing, key);
    const chain = this.#chain;
    chain[0] = thing;
    for (let at = 0, end = 1; at < end; at++) {
      const own = fields.findOwn(chain[at], key);
      if (own) return own;
      const above = fields.values[fields.find(chain[at], Key.Prototype)];
      for (let n = 0; n < graph.sizeOf(above) && end < MAX_SEARCHED; n++) chain[end++] = graph.member(above, n);
    }
    return fields.findOwn(builtin, key);
  }
  #chain = new Int32Array(MAX_SEARCHED);
  /** For a field that is missing. */
  inherit(field: number) {
    const { fields, graph } = this;
    if (fields.flags[field] & IS_OWN) return;
    const thing = fields.thing[field];
    const key = fields.key[field];
    const type = this.things.type[thing];
    const values = fields.values[field];
    if (type === Type.Global) return graph.add(values, this.newBuiltin(Type.Holder, NO_MODEL, key));
    const found = isNamed(key) ? this.lookUp(thing, key) : 0;
    if (found && fields.thing[found] === this.prototypes[type]) return graph.flow(fields.values[found], values);
    if (type >= Type.Builtin) {
      const provided = keyOfMember(this.#paths.get(thing)!, key);
      return graph.flow(
        fields.findOwn(Type.Global, provided) ? this.read(Type.Global, provided) : Type.Unknown,
        values,
      );
    }
    if (type === Type.Tuple && !isNamed(key)) return graph.flow(this.valuesOf(thing, Key.Element), values);
    if (isNative(type)) return;
    const prototypes = fields.find(thing, Key.Prototype);
    if (prototypes) graph.watch(fields.values[prototypes], Rule.Inherit, field, 0, 0);
    if (!found) graph.flow(this.valuesOf(thing, Key.Element), values);
  }
  #bequeath(prototype: number, heir: number) {
    const { type } = this.things;
    if (!hasFields(type[prototype]) || type[prototype] >= Type.Builtin) return;
    const heirs = this.valuesOf(prototype, Key.Heirs);
    if (type[heir] !== Type.Prototype) this.graph.add(heirs, heir);
    this.graph.flow(this.valuesOf(heir, Key.Heirs), heirs);
  }
  /** The set of those for which a method or an accessor of the thing may be called. */
  receiversOf(holder: number) {
    const heirs = this.valuesOf(holder, Key.Heirs);
    const isPrototype = this.things.type[holder] === Type.Prototype || this.things.isPrototype[holder];
    return isPrototype ? heirs : this.union([this.alone(holder), heirs]);
  }

  // Reading

  /** The set of what the members of a set have under a key. */
  get(objects: number, key: number) {
    const { graph } = this;
    if (graph.isFixed(objects)) return this.read(graph.member(objects, 0), key);
    const values = graph.newSet();
    if (isNamed(key)) this.isReadByName[objects] = 1;
    graph.watch(objects, Rule.Get, key, values, 0);
    return values;
  }
  getComputed(objects: number, keys: number) {
    const { graph, things } = this;
    const type = graph.isFixed(keys) ? things.type[graph.member(keys, 0)] : Type.Unknown;
    if (type === Type.Number) return this.get(objects, Key.Element);
    if (type === Type.Text || type === Type.Symbol) return this.get(objects, things.detail[graph.member(keys, 0)]);
    const values = graph.newSet();
    graph.watch(objects, Rule.Get, Key.Element, values, 0);
    graph.watch(keys, Rule.GetComputed, objects, values, 0);
    return values;
  }
  #getUnder(key: number, objects: number, to: number) {
    const type = this.things.type[key];
    if (type === Type.Text || type === Type.Symbol) this.graph.watch(objects, Rule.Get, this.things.detail[key], to, 0);
    else if (
      (KIND_OF[type] === KINDS.string || type === Type.Unknown || type === Type.Data) &&
      !this.#haveAllValues.has(to)
    ) {
      this.#haveAllValues.add(to);
      this.graph.watch(objects, Rule.Get, Key.Values, to, 0);
    }
  }
  #haveAllValues = new Set<number>();
  /** The set of what a thing has under a key. */
  read(thing: number, key: number): number {
    const { fields } = this;
    const type = this.things.type[thing];
    const kind = KIND_OF[type];
    if (!kind) return thing;
    if (key === Key.Awaited) return type === Type.Promise ? this.valuesOf(thing, Key.Element) : this.alone(thing);
    if (key === Key.Flat) return kind === KINDS.array ? this.valuesOf(thing, Key.Element) : this.alone(thing);
    if (type === Type.Nullish) return NOTHING;
    if (isNative(type)) {
      const values = this.#readNative(thing, type, key);
      if (values !== undefined) return values;
    }
    const field = this.field(thing, key);
    if (!(fields.flags[field] & IS_READ)) {
      fields.flags[field] |= IS_READ;
      this.#readFirst(thing, key, field);
    }
    return fields.values[field];
  }
  #readNative(thing: number, type: Type, key: number) {
    const kind = KIND_OF[type];
    if (isNamed(key)) {
      const builtin = this.fields.findOwn(this.prototypes[type], key);
      return builtin || !hasFields(type) ? this.fields.values[builtin] : undefined;
    }
    if (key === Key.Prototype) return this.alone(this.prototypes[type]);
    if (key === Key.Names || kind === KINDS.string) return Type.String;
    if (!hasFields(type)) return kind === KINDS.view ? Type.Number : NOTHING;
    const isTuple = type === Type.Tuple || type === Type.Arguments;
    if (key === Key.Values || (key === Key.Each && type !== Type.Map) || (key < Key.Indices && !isTuple))
      return this.valuesOf(thing, Key.Element);
  }
  #readFirst(thing: number, key: number, field: number) {
    const { fields, graph, things } = this;
    const values = fields.values[field];
    if (key === Key.Names) graph.add(values, things.add(Type.KeyOf, 0, thing, 0));
    else if (key === Key.Each) graph.flow(this.#iterate(thing), values);
    else if (key === Key.Values) {
      if (things.type[thing] === Type.Global || things.type[thing] >= Type.Builtin)
        return graph.add(values, Type.Unknown);
      this.eachField(thing, own => {
        if (this.isListed(own)) graph.flow(this.read(thing, fields.key[own]), values);
      });
    } else if (key === PROTOTYPE && things.type[thing] === Type.Function) this.givePrototype(thing);
    else if (fields.flags[field] & IS_ACCESSOR) this.#callGetters(field);
    else if (!(fields.flags[field] & IS_OWN) && (isNamed(key) || key < Key.Indices)) this.missing.push(field);
  }
  /** For a function whose "prototype" is read. */
  abstract givePrototype(fn: number): void;
  isListed(field: number) {
    const key = this.fields.key[field];
    return !(this.fields.flags[field] & IS_HIDDEN) && key !== PROTOTYPE && (isNamed(key) || key <= Key.Element);
  }
  #iterate(thing: number) {
    if (this.things.type[thing] === Type.Map) {
      const entry = this.things.add(Type.Tuple, this.things.frame[thing], 0, 0);
      this.write(entry, 0, this.valuesOf(thing, Key.MapKey));
      this.write(entry, 1, this.valuesOf(thing, Key.Element));
      return this.alone(entry);
    }
    if (!this.lookUp(thing, ITERATOR)) return NOTHING;
    const iterators = this.callImplicitly(this.read(thing, ITERATOR), this.alone(thing), []);
    return this.get(this.callImplicitly(this.get(iterators, NEXT), iterators, []), VALUE);
  }
  #callGetters(field: number) {
    const waiting = this.#getters.get(field) ?? [];
    this.#getters.delete(field);
    for (const getters of waiting) {
      const results = this.callImplicitly(getters, this.receiversOf(this.fields.thing[field]), []);
      this.graph.flow(results, this.fields.values[field]);
    }
  }

  // Writing

  set(objects: number, key: number, values: number, store = Store.Assign, odds = CERTAIN) {
    const { graph } = this;
    if (graph.isFixed(objects)) return this.write(graph.member(objects, 0), key, values, store, odds);
    graph.watch(objects, Rule.Set, key, values, this.#assignments.push(objects, store | (odds << STORE_BITS)) - 2);
  }
  #assign(thing: number, key: number, values: number, among: number, how: number) {
    const type = this.things.type[thing];
    // That is hardly ever meant for a built-in object.
    if (isNamed(key) && isNative(type) && this.graph.sizeOf(among) > 2) return;
    this.write(thing, key, values, how & ((1 << STORE_BITS) - 1), how >> STORE_BITS, among);
  }
  setComputed(objects: number, keys: number, values: number, store = Store.Assign, odds = CERTAIN) {
    const { graph } = this;
    if (keys === Type.Number) return this.set(objects, Key.Element, values, store, odds);
    // An array takes it even if nothing is known of the index.
    if (!graph.isFixed(keys) || keys === NOTHING) this.set(objects, Key.Flat, values);
    graph.watch(keys, Rule.SetComputed, objects, values, store | (odds << STORE_BITS));
  }
  #setUnder(key: number, objects: number, values: number, store: Store, odds: number) {
    const type = this.things.type[key];
    const detail = this.things.detail[key];
    if (type === Type.Text || type === Type.Symbol) this.set(objects, detail, values, store, odds);
    else if (type === Type.KeyOf && store === Store.Transfer) this.copy(objects, this.alone(detail), odds);
    else if (type !== Type.Nullish && store < Store.Getter) this.set(objects, Key.Element, values);
  }
  write(thing: number, key: number, values: number, store = Store.Assign, odds = CERTAIN, among = NOTHING): void {
    const { fields, graph } = this;
    const type = this.things.type[thing];
    if (type === Type.Unknown) return this.escape(values);
    if (!hasFields(type) || thing === this.anyArray) return;
    if (KIND_OF[type] === KINDS.array) {
      if (key === LENGTH) return;
      const isIndex = key >= 0 && key < Key.Indices;
      if (key === Key.Flat || (isIndex && type === Type.Array)) key = Key.Element;
    } else if (key === Key.Flat) return;
    if (key >= 0 && key < Key.Indices) this.write(thing, Key.Element, values);

    let field = fields.findOwn(thing, key);
    // What replaces a built-in is for engines that lack it.
    if (field && (type === Type.Global || type >= Type.Builtin) && graph.isFixed(fields.values[field])) return;
    if (store <= Store.Transfer && isNamed(key) && this.#setters.size) {
      const setter = this.#setters.get(field || (type === Type.Literal ? 0 : this.lookUp(thing, key)));
      if (setter) return graph.flow(values, setter);
    }
    if (!field) {
      field = this.field(thing, key);
      if (store === Store.Method || (store > Store.Method && type === Type.Prototype)) fields.flags[field] |= IS_HIDDEN;
      this.#own(field);
    }
    if (odds / (graph.sizeOf(among) || 1) > fields.odds[field] / (graph.sizeOf(fields.among[field]) || 1)) {
      fields.odds[field] = odds;
      fields.among[field] = among;
    }
    if (!graph.isFixed(values)) fields.flags[field] |= IS_VARIABLE;
    if (store < Store.Getter) graph.flow(values, fields.values[field]);
    else this.#defineAccessor(field, values, store);
  }
  #defineAccessor(field: number, functions: number, store: Store) {
    const { fields } = this;
    fields.flags[field] |= IS_ACCESSOR;
    if (store === Store.Getter) {
      this.firstGetters.getOrInsert(field, functions);
      this.#getters.getOrInsertComputed(field, () => []).push(functions);
      if (fields.flags[field] & IS_READ) this.#callGetters(field);
    } else {
      const assigned = this.#setters.getOrInsertComputed(field, () => this.graph.newSet());
      this.callImplicitly(functions, this.receiversOf(fields.thing[field]), [assigned]);
    }
  }
  /** A built-in property, whose set is fixed. */
  defineBuiltin(thing: number, key: number, values: number) {
    const field = this.fields.add(thing, key, values);
    this.fields.flags[field] = IS_OWN | IS_HIDDEN;
    this.fields.odds[field] = CERTAIN;
    this.fields.previous[field] = this.things.lastField[thing];
    this.things.lastField[thing] = field;
  }
  /** Gives the members of a set the properties of those of another. */
  copy(objects: number, sources: number, odds = CERTAIN) {
    const { fields, things } = this;
    const isPlain = (thing: number) =>
      hasFields(things.type[thing]) &&
      !isNative(things.type[thing]) &&
      things.type[thing] < Type.Builtin &&
      thing !== Type.Global;
    this.each(objects, object => {
      if (!isPlain(object)) return;
      this.each(sources, source => {
        if (source === Type.Unknown || source === Type.Data) return this.write(object, Key.Element, source);
        const pair = object * things.type.length + source;
        if (source === object || !isPlain(source) || this.#copies.has(pair)) return;
        this.#copies.add(pair);
        this.eachToCopy(source, field => {
          const key = fields.key[field];
          const isMixedIn = things.type[source] === Type.Prototype && isNamed(key) && key !== CONSTRUCTOR;
          if (!isMixedIn && !this.isListed(field)) return;
          const among = this.graph.sizeOf(objects) > this.graph.sizeOf(sources) ? objects : sources;
          this.write(
            object,
            key,
            this.read(source, key),
            Store.Assign,
            Math.ceil((odds * fields.odds[field]) / CERTAIN),
            among,
          );
        });
      });
    });
  }
}
