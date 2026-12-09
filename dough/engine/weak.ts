"use dough";
import { EMPTY, gone, placeOf, rarely, watch, weak, weakPairs } from "dough";
import { attempt, bucketOf, call1, checkRoom, endFlight, JSObject, Loose, JSSymbol, Realm, realm, scatter, setRealm, Shape } from "./index.ts";
import type { JS } from "./index.ts";

export type Held = JSObject | JSSymbol;

export function canBeHeldWeakly(v: JS): v is Held {
  return v instanceof JSObject || (v instanceof JSSymbol && !v.isRegistered);
}

/** The pairs are in the order of insertion, in which the collector settles most chains of them in one pass. */
export class WeakTable implements Value {
  private pairs: WeakPairs = weakPairs(0);
  private used: u32 = 0;
  /** As `links`, one more than the number of a pair. */
  private buckets = new Uint32Array(0);
  private links = new Uint32Array(0);
  private bits: Int<0, 31> = 0;

  /** Where the key is, or -1. */
  private find(key: Held): int {
    if (this.used === 0) return -1;
    for (let at = this.buckets[bucketOf(placeOf(key), this.bits)]; at !== 0; at = this.links[at - 1]) {
      if (this.pairs[at * 2 - 2] === key) return at * 2 - 2;
    }
    return -1;
  }

  private add(key: Held, value: JS): void {
    const bucket = bucketOf(placeOf(key), this.bits);
    this.pairs[this.used * 2] = key;
    this.pairs[this.used * 2 + 1] = value;
    this.links[this.used] = this.buckets[bucket];
    this.buckets[bucket] = ++this.used;
  }

  get size(): int {
    let live = 0;
    for (let i = 0; i < this.used * 2; i += 2) if (this.pairs[i] !== null) live++;
    return live;
  }

  private rebuild(): void {
    const old = this.pairs;
    const end = this.used * 2;
    const live = this.size;
    checkRoom(live * 8);
    this.bits = 33 - Math.clz32(Math.max(live, 2) - 1);
    const room = 1 << this.bits;
    this.pairs = weakPairs(room * 2);
    this.buckets = new Uint32Array(room);
    this.links = new Uint32Array(room);
    this.used = 0;
    for (let i = 0; i < end; i += 2) if (old[i] !== null) this.add(old[i] as Held, old[i + 1] as JS);
  }

  /** Empty if there is none. */
  get(key: Held): JS | Empty {
    const at = this.find(key);
    return at < 0 ? EMPTY : this.pairs[at + 1];
  }

  private firstFor(key: JSObject): u32 {
    "use inline";
    const count = this.buckets.length;
    if (count !== 0) return this.buckets[(scatter(placeOf(key), this.bits) & (count - 1)) >>> 0];
    rarely();
    return 0;
  }

  /** One more than the number of the pair, or 0. */
  private numberOf(key: JSObject): u32 {
    "use inline";
    let at = this.firstFor(key);
    if (at !== 0 && this.pairs[at * 2 - 2] === key) return at;
    rarely();
    while (at !== 0 && this.pairs[at * 2 - 2] !== key) at = this.links[at - 1];
    return at;
  }

  /** Likewise, in place */
  lookUp(key: JS): JS | Empty {
    "use inline";
    if (!(key instanceof JSObject)) return this.lookFurther(key);
    const at = this.numberOf(key);
    return at !== 0 ? this.pairs[at * 2 - 1] : (rarely(), EMPTY);
  }

  contains(key: JS): boolean {
    "use inline";
    return key instanceof JSObject ? this.numberOf(key) !== 0 : this.lookFurther(key) !== EMPTY;
  }

  /** As `numberOf` */
  numberFor(key: JS): u32 {
    "use inline";
    return key instanceof JSObject ? this.numberOf(key) : this.numberOfSymbol(key);
  }

  private numberOfSymbol(key: JS): u32 {
    "use noinline";
    return canBeHeldWeakly(key) ? ((this.find(key) >> 1) + 1) >>> 0 : 0;
  }

  /** The key has been found there. */
  valueAt(number: i32, key: JS): JS | Empty {
    "use inline";
    const at = number * 2 - 2;
    return at >= 0 && at + 1 < this.pairs.length && this.pairs[at] === key ? this.pairs[at + 1] : (rarely(), this.lookFurther(key));
  }

  /** False if the key is not there. */
  setAt(number: i32, key: JSObject, value: JS): boolean {
    "use inline";
    const at = number * 2 - 2;
    if (at < 0 || at + 1 >= this.pairs.length || this.pairs[at] !== key) return false;
    this.pairs[at + 1] = value;
    return true;
  }

  private lookFurther(key: JS): JS | Empty {
    "use noinline";
    return canBeHeldWeakly(key) ? this.get(key) : EMPTY;
  }

  set(key: Held, value: JS): void {
    const at = this.find(key);
    if (at >= 0) {
      this.pairs[at + 1] = value;
      return;
    }
    if (this.used === this.links.length) this.rebuild();
    this.add(key, value);
  }

  delete(key: Held): boolean {
    const at = this.find(key);
    if (at < 0) return false;
    this.pairs[at] = null;
    this.pairs[at + 1] = null;
    if (at === this.used * 2 - 2) this.buckets[bucketOf(placeOf(key), this.bits)] = this.links[--this.used];
    return true;
  }
}

function weakly<T>(target: T): Weak<T> {
  const cell = weak<T>(1);
  cell[0] = target;
  return cell;
}

/** `[[KeptAlive]]` */
let kept: Held[] = [];
let turn = 1;

/** In the tag of what a script may wait for. */
const SOON = 0x80000000;

export class JSWeakRef extends Loose {
  private readonly cell: Weak<Held>;
  private keptIn = 0;

  constructor(
    shape: Shape,
    target: Held,
    private readonly keeps: boolean = true,
  ) {
    super(shape);
    this.cell = weakly(target);
    if (keeps) watch<Held>(this.cell, SOON);
    this.deref();
  }

  deref(): Held | undefined {
    const target = this.cell[0];
    if (target == null) return undefined;
    if (this.keeps && this.keptIn !== turn && kept.at(-1) !== target) kept.push(target);
    this.keptIn = turn;
    return target;
  }
}

class Registration {
  isActive = true;
  readonly tag: u32 = freeTag();
  constructor(
    readonly registry: Registry,
    readonly target: Weak<Held | string>,
    public held: JS,
    public earlierWithToken: Registration | null,
  ) {}

  forgetInactive(): void {
    for (let e = this.earlierWithToken; e !== null && !e.isActive; e = e.earlierWithToken) this.earlierWithToken = e.earlierWithToken;
  }
}

/** By the tag of the target. */
let watched = weak<Registration>(16);
let looked: u32 = 0;
let taken: u32 = 0;

/** It goes round and round, and makes more room if most of what it has seen was taken. */
function freeTag(): u32 {
  for (;;) {
    if (++looked === watched.length) {
      const old = watched;
      if (taken * 2 > old.length) {
        watched = weak<Registration>(old.length * 2);
        for (let i = 1; i < old.length; i++) watched[i] = old[i];
      }
      looked = watched === old ? 1 : old.length;
      taken = watched === old ? 0 : old.length;
    }
    if (watched[looked] == null) return looked;
    taken++;
  }
}

export class Registry extends Loose {
  private all: Registration[] = [];
  private inactive = 0;
  private readonly byToken = new WeakTable();
  /** It does not wait for running code to end if that has asked for the collection. */
  isPrompt = false;

  constructor(
    shape: Shape,
    private readonly cleanup: JSObject,
    /** Null for what the host has to clean up */
    private readonly realm: Realm | null,
  ) {
    super(shape);
  }

  register(target: Held | string, held: JS, token: Held | undefined): Weak<Held | string> {
    const earlier = token === undefined ? EMPTY : this.byToken.get(token);
    const made = new Registration(this, weakly<Held | string>(target), held, earlier instanceof Registration ? earlier : null);
    watched[made.tag] = made;
    watch<Held | string>(made.target, this.realm === null ? made.tag : (made.tag | SOON) >>> 0);
    this.all.push(made);
    if (token !== undefined) this.byToken.set(token, made);
    return made.target;
  }

  private deactivate(r: Registration): void {
    r.isActive = false;
    r.held = undefined;
    watched[r.tag] = null;
    this.inactive++;
  }

  private prune(): void {
    for (; this.all.at(-1)?.isActive === false; this.inactive--) this.all.pop();
    if (this.inactive * 2 <= this.all.length) return;
    this.all = this.all.filter(r => r.isActive);
    for (const r of this.all) r.forgetInactive();
    this.inactive = 0;
  }

  unregister(token: Held): boolean {
    const last = this.byToken.get(token);
    let found = false;
    for (let r = last instanceof Registration ? last : null; r !== null; r = r.earlierWithToken) {
      if (!r.isActive) continue;
      found = true;
      this.deactivate(r);
    }
    this.byToken.delete(token);
    this.prune();
    return found;
  }

  /** The heap ends. */
  cleanAll(failed: (thrown: JS) => void): void {
    for (const r of this.all.slice()) if (r.isActive) this.clean(r, failed);
  }

  clean(r: Registration, failed: (thrown: JS) => void): void {
    const held = r.held;
    this.deactivate(r);
    this.prune();
    if (this.realm?.era.isOver === true) return;
    setRealm(this.realm ?? realm);
    attempt(() => void call1(this.cleanup, undefined, held), failed);
  }
}

export function clearKeptObjects(): void {
  turn++;
  kept.length = 0;
  kept = [];
  endFlight();
}

let postponed: Registration[] = [];

export function settlePromptly(failed: (thrown: JS) => void): void {
  for (let tag = gone(); tag !== 0; tag = gone()) {
    const r = watched[tag & ~SOON];
    if (r == null || !r.isActive || r.target[0] !== null) continue;
    if (r.registry.isPrompt) r.registry.clean(r, failed);
    else postponed.push(r);
  }
}

/** For when no code is running: that, and the callbacks for what has been collected. */
export function settleWeakReferences(failed: (thrown: JS) => void): void {
  clearKeptObjects();
  const before = realm;
  if (postponed.length > 0) for (const r of postponed.splice(0)) if (r.isActive) r.registry.clean(r, failed);
  for (let tag = gone(); tag !== 0; tag = gone()) {
    const r = watched[tag & ~SOON];
    if (r != null && r.isActive && r.target[0] === null) r.registry.clean(r, failed);
  }
  setRealm(before);
}
