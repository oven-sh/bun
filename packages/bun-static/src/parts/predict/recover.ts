// Values get lost: in a set that is full, under a computed key, or in code that is not followed. Then a part of the program seems to get
// nothing, or never to run. This guesses what such a set has by the keys that are read from it, and calls the functions that nothing has.

import { CONSTRUCTS, IS_CLASS, IS_ROOT, IS_SYSTEM } from "../ir";
import { IS_GUESSED, MAX_MEMBERS, NOTHING } from "./graph";
import { LENGTH, PROTOTYPE, Rule } from "./objects";
import { Stage, type Solver } from "./solve";
import { Call, Header, isNamed, Key, KIND_OF, KINDS, Type } from "./steps";
import { IS_OWN } from "./things";

/** How many keys of a set, and how many things with a key, are looked at. */
const MAX_KEYS = 12;
const MAX_HOLDERS = 48;
const MAX_GUESSES = 4;
const MAX_FAMILIES_PER_KEY = 3;
/** A set with fewer members is taken to be complete. */
const MIN_MIXED = 4;
/** Each round goes on with the functions that the one before has made. */
const MAX_ROUNDS = 8;

class Recovery {
  #solver: Solver;
  /** The built-in things that a set may be guessed to have, from the likeliest. */
  #natives: number[];
  /** The sets and the things from here on are still to be looked at. */
  #nextSet = 1;
  #nextThing = 1;

  constructor(solver: Solver) {
    this.#solver = solver;
    const unknown = [Type.Map, Type.Set, Type.Promise].map(type => solver.newUnknown(type));
    this.#natives = [
      solver.anyArray,
      Type.String,
      ...unknown,
      Type.RegExp,
      Type.Date,
      Type.View,
      Type.Buffer,
      Type.DataView,
      Type.Number,
    ];
  }

  call(fn: number, receivers = NOTHING) {
    const solver = this.#solver;
    const flags = solver.flagsOf(fn);
    const isConstructor = flags & IS_CLASS || (flags & CONSTRUCTS && solver.fields.findOwn(fn, PROTOTYPE));
    solver.callImplicitly(solver.alone(fn), receivers, [], isConstructor ? Call.New : Call.Plain);
    solver.run();
  }
  /** Calls the functions that were given to unknown code, or for which a set had no room. */
  callDropped() {
    const { graph, things, code } = this.#solver;
    for (const fn of graph.dropped)
      if (!things.isCalled[fn] && !code[things.detail[fn] + Header.UsesThis]) this.call(fn);
    graph.dropped.clear();
  }
  /** Calls the other functions of the program. Those of the system library are mostly not used. */
  callRest() {
    const solver = this.#solver;
    const { fields, graph, things } = solver;
    const [start, end] = [this.#nextThing, things.count];
    this.#nextThing = end;
    const isLeft = (type: Type, fn: number) => type === Type.Function && !solver.isFollowed(fn);
    if (!things.type.subarray(start, end).some((type, n) => isLeft(type, start + n))) return;
    const holders = new Int32Array(end - start);
    for (let field = fields.count; --field;) {
      const value = graph.member(fields.values[field], 0);
      if (value >= start && fields.flags[field] & IS_OWN && isNamed(fields.key[field]))
        holders[value - start] = fields.thing[field];
    }
    for (let fn = start; fn < end; fn++) {
      if (!isLeft(things.type[fn], fn)) continue;
      const holder = holders[fn - start];
      const usesThis = holder && solver.code[things.detail[fn] + Header.UsesThis];
      const receivers = usesThis ? solver.receiversOf(holder) : NOTHING;
      if (!(solver.flagsOf(fn) & IS_SYSTEM) || graph.sizeOf(receivers)) this.call(fn, receivers);
    }
  }

  guessSets() {
    const solver = this.#solver;
    for (; this.#nextSet < solver.graph.count; this.#nextSet++) {
      const keys = solver.isReadByName[this.#nextSet] && this.#unexplainedKeys(this.#nextSet);
      if (!keys) continue;
      const guesses = this.#thingsWith(keys, solver.graph.has(this.#nextSet, Type.Data));
      if (!guesses.length) continue;
      solver.graph.doubts[this.#nextSet] |= IS_GUESSED;
      for (const thing of guesses) solver.graph.add(this.#nextSet, thing, 2 * MAX_MEMBERS);
      solver.run();
      this.callDropped();
    }
  }
  /** The keys that are read from a set, if it seems to lack the things that have them. */
  #unexplainedKeys(set: number) {
    const solver = this.#solver;
    const { graph, things } = solver;
    const known: number[] = [];
    const size = graph.sizeOf(set);
    for (let n = 0; n < size; n++)
      if (KIND_OF[things.type[graph.member(set, n)]] > KINDS.number) known.push(graph.member(set, n));
    if (known.length && size < MIN_MIXED && !graph.has(set, Type.Unknown)) return;
    const keys: number[] = [];
    graph.forEachWatcher(set, (rule, key) => {
      if (rule !== Rule.Get || !isNamed(key) || keys.length === MAX_KEYS || keys.includes(key)) return;
      if (!solver.fields.findOwn(solver.prototypes[Type.Object], key)) keys.push(key);
    });
    if (keys.every(key => key === LENGTH)) return;
    graph.spend(keys.length * known.length);
    const explained = keys.filter(key => known.some(thing => solver.lookUp(thing, key)));
    if (2 * explained.length < keys.length) return keys;
  }
  /** Those that have the most of the keys. */
  #thingsWith(keys: number[], isData: boolean) {
    const solver = this.#solver;
    const { fields, graph, things } = solver;
    const countOf = (thing: number) => keys.reduce((count, key) => count + (solver.lookUp(thing, key) ? 1 : 0), 0);
    graph.spend(keys.length * this.#natives.length);
    const natives = this.#natives.filter(thing => keys.every(key => solver.lookUp(thing, key)));
    if (natives.length || isData) return natives.slice(0, 2);

    const rarest = keys
      .flatMap(key => fields.lastOfKey.get(key) ?? [])
      .sort((a, b) => fields.rankOfKey[a] - fields.rankOfKey[b]);
    const candidates = new Set<number>();
    for (const last of rarest.slice(0, 2)) {
      if (fields.rankOfKey[last] > MAX_HOLDERS) break;
      for (let field = last; field; field = fields.previousOfKey[field]) {
        const holder = fields.thing[field];
        const heirs = graph.membersOf(fields.values[fields.find(holder, Key.Heirs)]);
        for (const thing of [holder, ...heirs])
          if (things.type[thing] !== Type.Prototype && !things.isPrototype[thing] && thing !== Type.Global)
            candidates.add(thing);
        if (candidates.size > 2 * MAX_HOLDERS) break;
      }
    }
    graph.spend(keys.length * candidates.size);
    let best: number[] = [];
    let most = Math.floor(keys.length / 2) + 1;
    for (const thing of candidates) {
      const count = countOf(thing);
      if (count > most) [best, most] = [[], count];
      if (count === most) best.push(thing);
    }
    // Few keys that fit many families say nothing.
    const families = new Map(best.map(thing => [things.family[thing], thing]));
    return families.size > MAX_FAMILIES_PER_KEY * most ? [] : [...families.values()].reverse().slice(0, MAX_GUESSES);
  }
}

/** Follows the program from the functions that the runtime calls, and the code of its modules. */
export function explore(solver: Solver, modules: number[]) {
  const recovery = new Recovery(solver);
  const roots = solver.summaries.keys().filter(id => solver.code[solver.summaries.get(id)! + Header.Flags] & IS_ROOT);
  for (const id of [...roots, ...modules.filter(id => solver.summaries.has(id))]) {
    recovery.call(solver.functionOf(id));
    if (solver.flagsOf(solver.functionOf(id)) & IS_SYSTEM) recovery.callDropped();
  }
  recovery.callDropped();
  solver.stage = Stage.Guessing;
  recovery.guessSets();
  solver.stage = Stage.Forcing;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    recovery.callRest();
    recovery.guessSets();
  }
}
