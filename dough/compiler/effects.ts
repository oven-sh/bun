"use dough";
import { allocates } from "./contracts.ts";
import { Block, Diag, Fn, Ins, Op, PK, Place, VK, Var, exposedBy, lineOf, successors } from "./ir.ts";
import { Bits } from "./moves.ts";
import { Program } from "./program.ts";
import { startsThreads } from "./racing.ts";
import { Reach } from "./reach.ts";
import { Field, Slot, TK, Type } from "./types.ts";

const enum Root {
  /** A variable of the function. */
  Local,
  /** What a parameter points to. */
  Param,
  /** What the views inside a parameter point to. */
  Content,
  /** A field of the object in a variable that is set once. */
  Object,
  /** A field of any object, or a global. */
  Heap,
}

const ELEMENT = -1;
/** The memory of the elements, which stays when one of them is assigned. */
const BUFFER = -2;
const DEPTH = 5;

/** A set of places in memory. */
const FAR_TO_BLAME = 200000;

class Path {
  /** What it is for the callers, if it is a field of an object that they cannot name. */
  general: Path | null = null;
  assignId: i32 = -1;
  shapeId: i32 = -1;
  assign: Event | null = null;
  shape: Event | null = null;
  readonly longer: Path[] = [];
  deeper: Path | null = null;
  /** `type` is what is there, or `never` if that varies. */
  isTyped = true;
  constructor(
    readonly root: Root,
    readonly v: Var | null,
    /** The number of the parameter, or the key of the field. */
    readonly index: i32,
    readonly steps: i32[],
    /** There are more steps, which are not known. */
    readonly deep: boolean,
    public type: Type,
  ) {}

  then(step: i32): Path {
    for (const l of this.longer) if (l.steps[this.steps.length] === step) return l;
    const l = new Path(this.root, this.v, this.index, [...this.steps, step], false, this.type);
    l.isTyped = false;
    this.longer.push(l);
    return l;
  }

  isLent(): boolean {
    return this.root === Root.Param || this.root === Root.Content;
  }
}

/** Something is assigned, or an array changes its length. */
class Event {
  constructor(
    readonly path: Path,
    readonly shape: boolean,
  ) {}
}

/** The events of all that a call may lead to, without those that come to the same for the caller. */
class Merged {
  readonly events: Event[] = [];
  readonly seen = new Set<string>();
  readonly taken: int[] = [];
  upTo = -1;
}

/** What the events behind a call are to the caller. */
class Passed {
  readonly events: Event[] = [];
  readonly seen = new Set<Event>();
  taken = 0;
  noted = 0;
  stamp: number = -1;
}

class Flow {
  constructor(
    readonly into: i32,
    readonly loan: Path,
  ) {}
}

/** What happens while a function still needs a view that it was lent. */
class Exposure {
  readonly heap = new Ids();
  readonly merged = new Set<Ids>();
  readonly events: Event[] = [];
  constructor(readonly loan: Path) {}
}

const FEW_WORDS = 32;
const NO_WORDS: Gc<Uint32Array> = new Uint32Array(0);

/** A small one has the words that are in use, each after its place. A large one has all words, and shares them with those that are equal until one of them changes. */
export class Ids {
  private words: Gc<Uint32Array> = NO_WORDS;
  /** How much of `words` a small one uses, or -1 */
  private used: i32 = 0;
  private isShared = false;
  /** How often it has grown. It never shrinks. */
  changes = 0;

  private placeOf(at: int): int {
    let k = 0;
    for (let step = 1 << (31 - Math.clz32(this.used)); step > FEW_WORDS; step >>= 1) if (k + step < this.used && this.words[k + step] < at) k += step;
    while (k < this.used && this.words[k] < at) k += 2;
    return k;
  }

  private word(at: int): u32 {
    if (this.used < 0) return at < this.words.length ? this.words[at] : 0;
    const k = this.placeOf(at);
    return k < this.used && this.words[k] === at ? this.words[k + 1] : 0;
  }

  private eachWord(visit: (at: int, word: u32) => void): void {
    if (this.used < 0) for (let i = 0; i < this.words.length; i++) visit(i, this.words[i]);
    else for (let k = 0; k < this.used; k += 2) visit(this.words[k], this.words[k + 1]);
  }

  has(i: int): boolean {
    return (this.word(i >>> 5) & (1 << (i & 31))) !== 0;
  }

  meets(other: Ids): boolean {
    if (this.used < 0 && other.used >= 0) return other.meets(this);
    for (let k = 0; k < this.used; k += 2) if ((this.words[k + 1] & other.word(this.words[k])) !== 0) return true;
    if (this.used >= 0) return false;
    const a = this.words, b = other.words;
    for (let i = Math.min(a.length, b.length) - 1; i >= 0; i--) if ((a[i] & b[i]) !== 0) return true;
    return false;
  }

  /** Large, with words of its own */
  private reach(words: int): void {
    if (this.used < 0 && !this.isShared && words <= this.words.length) return;
    const last = this.used < 0 ? this.words.length : this.used > 0 ? this.words[this.used - 2] + 1 : 0;
    const larger: Gc<Uint32Array> = new Uint32Array(Math.max(words, last));
    if (this.used < 0) larger.set(this.words);
    for (let k = 0; k < this.used; k += 2) larger[this.words[k]] = this.words[k + 1];
    this.words = larger;
    this.used = -1;
    this.isShared = false;
  }

  private put(at: int, word: u32): void {
    const k = this.placeOf(at);
    if (k < this.used && this.words[k] === at) return void (this.words[k + 1] = word);
    if (this.used < 0 || this.used >= 2 * FEW_WORDS) {
      this.reach(this.used < 0 && at < this.words.length ? 0 : at + 16);
      return void (this.words[at] = word);
    }
    if (this.used === this.words.length) {
      const larger: Gc<Uint32Array> = new Uint32Array(Math.max(4, 2 * this.used));
      larger.set(this.words);
      this.words = larger;
    }
    this.words.copyWithin(k + 2, k, this.used);
    this.words[k] = at;
    this.words[k + 1] = word;
    this.used += 2;
  }

  add(i: int): boolean {
    if (this.has(i)) return false;
    this.put(i >>> 5, (this.word(i >>> 5) | (1 << (i & 31))) >>> 0);
    this.changes++;
    return true;
  }

  delete(i: int): void {
    if (this.has(i)) this.put(i >>> 5, (this.word(i >>> 5) & ~(1 << (i & 31))) >>> 0);
  }

  each(visit: (i: int) => void): void {
    this.eachWord((at, word) => {
      for (let left = word | 0; left !== 0; left &= left - 1) visit(at * 32 + 31 - Math.clz32(left & -left));
    });
  }

  spelled(): string {
    let text = "";
    this.eachWord((at, word) => void (word !== 0 && (text += at + ":" + word + ",")));
    return text;
  }

  /** If it is to be kept, and is large because it has grown */
  shrink(): void {
    const pairs: u32[] = [];
    this.eachWord((at, word) => void (word !== 0 && pairs.push(at >>> 0, word)));
    if (this.used >= 0 || pairs.length * 2 > this.words.length) return;
    this.words = new Uint32Array(pairs);
    this.used = pairs.length | 0;
    this.isShared = false;
  }

  hasAll(other: Ids): boolean {
    if (this.words === other.words) return true;
    for (let k = 0; k < other.used; k += 2) if ((other.words[k + 1] & ~this.word(other.words[k])) !== 0) return false;
    if (other.used >= 0) return true;
    const a = this.words, b = other.words, both = this.used < 0 ? Math.min(a.length, b.length) : 0;
    for (let i = 0; i < both; i++) if ((b[i] & ~a[i]) !== 0) return false;
    for (let i = both; i < b.length; i++) if (b[i] !== 0 && (b[i] & ~this.word(i)) !== 0) return false;
    return true;
  }

  addAll(other: Ids): boolean {
    if (this.hasAll(other)) return false;
    this.changes++;
    for (let k = 0; k < other.used; k += 2) this.put(other.words[k], (this.word(other.words[k]) | other.words[k + 1]) >>> 0);
    if (other.used >= 0) return true;
    if (other.hasAll(this)) {
      this.words = other.words;
      this.used = -1;
      this.isShared = other.isShared = true;
      return true;
    }
    this.reach(other.words.length);
    const a = this.words, b = other.words;
    for (let i = 0; i < b.length; i++) a[i] = (a[i] | b[i]) >>> 0;
    return true;
  }
}

class Summary {
  heap = new Ids();
  readonly events: Event[] = [];
  readonly retAt: Path[] = [];
  readonly retHolds: Path[] = [];
  readonly flows: Flow[] = [];
  readonly exposures: Exposure[] = [];
  /** What it returns did not exist when it was called. */
  fresh = true;
  /** And nothing else refers to it. */
  unshared = true;
  /** The parameter whose object it returns. */
  passes: i32 = -1;
  /** The parameters whose objects it lets go where they cannot be followed. */
  readonly keeps = new Set<int>();
  /** It can get to see what another thread has done. */
  meets = false;
  group: i32 = -1;
  low: i32 = -1;
  number: i32 = -1;
  body: Body | null = null;
}

function stepsConflict(loan: Path, e: Path, shape: boolean): boolean {
  const common = Math.min(loan.steps.length, e.steps.length);
  for (let i = 0; i < common; i++) if (loan.steps[i] !== e.steps[i]) return false;
  if (loan.steps.length < e.steps.length) return loan.deep;
  if (!shape || e.deep) return true;
  return loan.steps.length === e.steps.length ? loan.deep : loan.steps[e.steps.length] < 0;
}

function addNew<T>(list: T[], item: Own<T>): boolean {
  if (list.includes(item)) return false;
  list.push(item);
  return true;
}

class Loans {
  /** Where the variable points. */
  readonly at: Path[] = [];
  /** Where the views inside it point. */
  readonly holds: Path[] = [];
}

export class Effects {
  /** By `Fn.order`. */
  readonly summaries: Summary[] = [];
  readonly fields: (Path | null)[] = [];
  readonly heapEvents: Event[] = [];
  readonly eventsByKey = new Map<int, Gc<int[]>>();
  /** What can happen while a function is suspended. */
  readonly anything = new Ids();
  readonly again = new Set<Fn>();
  readonly groups: Fn[][] = [];
  private readonly contained = new Map<int, boolean>();
  private readonly stack: Fn[] = [];
  private counter: i32 = 0;

  constructor(
    readonly p: Program,
    readonly reach: Reach,
  ) {}

  of(fn: Fn): Summary {
    return this.summaries[fn.order];
  }

  groupOf(fn: Fn): int {
    return this.of(fn).group;
  }

  originOf(fn: Fn, v: Var): Var {
    return this.of(fn).body!.originOf(v);
  }

  escapesAt(fn: Fn, ins: Ins, v: Var): boolean {
    let escapes = false;
    this.of(fn).body!.eachEscape(ins, x => {
      escapes ||= x === v;
    });
    return escapes;
  }

  heapField(key: i32, type: Type): Path {
    while (this.fields.length <= key) this.fields.push(null);
    return (this.fields[key] ??= new Path(Root.Heap, null, key, [], false, type));
  }

  /** Wherever a `t` stays. */
  put(t: Type): Path {
    return this.heapField(this.p.pinKey(t), t);
  }

  private readonly pins = new Map<Type, Loans>();

  /** Where a variable points that holds no view. */
  pinnedBy(t: Type): Loans {
    let l = this.pins.get(t);
    if (l !== undefined) return l;
    this.pins.set(t, (l = new Loans()));
    for (const m of t.kind === TK.Union ? t.members.slice() : [t]) if (m.isPinned()) l.at.push(this.put(m.elem!));
    return l;
  }

  /** How many of the first steps can lead from one root to another, which a path that is cut off would not cover. */
  private pinnedSteps(steps: i32[]): int {
    const field = (i: int): Field | undefined => this.p.pinnedFields.get(steps[i]);
    let n = 0;
    while (n < steps.length && field(n) !== undefined && (n === 0 || field(n - 1)!.type.cls === field(n)!.owner)) n++;
    return n;
  }

  extend(base: Path, more: i32[], deep: boolean, type: Type): Path {
    if (base.deep || (more.length === 0 && !deep)) return base;
    let at = base;
    let i = 0;
    for (; i < more.length && at.steps.length < DEPTH + this.pinnedSteps(at.steps); i++) {
      const part = at.root === Root.Heap && at.steps.length === 0 ? this.p.pinnedIn(at.index, more[i]) : null;
      at = part === null ? at.then(more[i]) : this.put(part.type);
    }
    if (deep || i < more.length) return (at.deeper ??= new Path(at.root, at.v, at.index, at.steps.slice(), true, type));
    let plain = type;
    while (plain.kind === TK.Box) plain = plain.elem!;
    const before = at.type;
    at.type = !at.isTyped || this.p.types.sameShape(at.type, plain) ? plain : this.p.types.never;
    if (at.isTyped && at.type !== before && at.type.kind === TK.Never) this.retyped++, this.merged.clear();
    at.isTyped = true;
    return at;
  }

  private readonly merged = new Map<Slot | Type, Merged>();
  /** How many events all summaries have. */
  count = 0;
  retyped = 0;

  eventsBehind(call: Ins): View<Event[]> {
    const targets = this.reach.targets(call);
    if (targets.length === 1) return this.of(targets[0]).events;
    const key = call.slot ?? call.ty!;
    let m = this.merged.get(key);
    if (m === undefined) this.merged.set(key, (m = new Merged()));
    for (let i = 0; i < targets.length && m.upTo < this.count; i++) {
      const events = this.of(targets[i]).events;
      if (i === m.taken.length) m.taken.push(0);
      for (; m.taken[i] < events.length; m.taken[i]++) {
        const { path, shape } = events[m.taken[i]];
        const name = [path.root, path.v?.index ?? -1, path.index, path.type.id, +path.deep, +shape, ...path.steps].join();
        if (!m.seen.has(name)) m.events.push(events[m.taken[i]]);
        m.seen.add(name);
      }
    }
    m.upTo = this.count;
    return m.events;
  }

  event(path: Path, shape: boolean): Event {
    return shape ? (path.shape ??= new Event(path, true)) : (path.assign ??= new Event(path, false));
  }

  generalize(path: Path): Path {
    if (path.root === Root.Heap) return path;
    return (path.general ??= this.extend(this.heapField(path.index, path.type), path.steps, path.deep, path.type));
  }

  idOf(e: Event): int {
    const path = this.generalize(e.path);
    const known = e.shape ? path.shapeId : path.assignId;
    if (known >= 0) return known;
    const id = this.heapEvents.length;
    this.heapEvents.push(this.event(path, e.shape));
    if (e.shape) path.shapeId = id;
    else path.assignId = id;
    let list = this.eventsByKey.get(path.index);
    if (list === undefined) {
      list = [];
      this.eventsByKey.set(path.index, list);
    }
    list.push(id);
    return id;
  }

  /** The event among `ids` that ends `loan`, which starts at a field. */
  endedBy(loan: Path, ids: Ids): Event | null {
    const list = this.eventsByKey.get(loan.index);
    if (list === undefined) return null;
    for (const id of list) {
      const e = this.heapEvents[id];
      if (ids.has(id) && stepsConflict(loan, e.path, e.shape)) return e;
    }
    return null;
  }

  private inside(outer: Type, inner: Type, seen: Type[]): boolean {
    if (this.p.types.sameShape(this.p.types.plain(outer), this.p.types.plain(inner))) return true;
    if (seen.includes(outer)) return false;
    seen.push(outer);
    if (outer.kind === TK.Array || outer.kind === TK.Box) return this.inside(outer.elem!, inner, seen);
    if (outer.kind === TK.Union) return outer.members.some(m => this.inside(m, inner, seen));
    return outer.kind === TK.Struct && outer.cls!.fields.some(f => this.inside(f.type, inner, seen));
  }

  /** Whether the types allow `e` to touch what `loan` refers to. */
  mayTouch(e: Event, loan: Path): boolean {
    if (e.path.deep || loan.deep || e.path.type.kind === TK.Never || loan.type.kind === TK.Never) return true;
    const key = e.path.type.id * 2 ** 26 + loan.type.id;
    let known = this.contained.get(key);
    if (known === undefined) {
      const wanted = loan.type.kind === TK.Union ? loan.type.members.slice() : [];
      wanted.push(loan.type);
      if (loan.type.kind === TK.Box) wanted.push(loan.type.elem!, ...loan.type.elem!.members);
      known = wanted.some(w => this.inside(e.path.type, w, []));
      this.contained.set(key, known);
    }
    return known;
  }

  describe(path: Path): string {
    let s = path.v !== null && path.root === Root.Local ? path.v.name : path.isLent() ? "the argument" : this.p.keyNames[path.index];
    if (s === "") s = "the temporary";
    for (const step of path.steps) {
      if (step === ELEMENT) s += "[]";
      else if (step >= 0) s += this.p.keyNames[step].slice(this.p.keyNames[step].lastIndexOf("."));
    }
    return s;
  }

  explain(e: Event): string {
    return e.shape ? "change the length of " + this.describe(e.path) : "replace " + this.describe(e.path);
  }

  /** A chain of calls from `fn` to where the event `id` happens. */
  blame(fn: Fn, id: int): string {
    const seen = new Set<Fn>([fn]);
    const from = new Map<Fn, Fn>();
    const work = [fn];
    for (let i = 0; i < Math.min(work.length, FAR_TO_BLAME); i++) {
      const at = work[i];
      if (this.of(at).body!.direct.has(id)) {
        let chain = at.name;
        for (let f = from.get(at); f !== undefined; f = from.get(f)) chain = f.name + " > " + chain;
        return chain;
      }
      for (const callee of this.reach.callees.get(at)!) {
        if (seen.has(callee) || !this.of(callee).heap.has(id)) continue;
        seen.add(callee);
        from.set(callee, at);
        work.push(callee);
      }
    }
    return fn.name;
  }

  private findGroups(fn: Fn): void {
    const s = this.of(fn);
    s.number = s.low = this.counter++;
    this.stack.push(fn);
    for (const callee of this.reach.callees.get(fn)!) {
      const c = this.of(callee);
      if (c.number < 0) this.findGroups(callee);
      if (c.group < 0) s.low = Math.min(s.low, c.low);
    }
    if (s.low !== s.number) return;
    const group = this.stack.splice(this.stack.lastIndexOf(fn));
    for (const member of group) {
      this.of(member).group = this.groups.length;
      this.of(member).heap = s.heap;
    }
    this.groups.push(group);
  }

  /** Repeats `step` on the members of a cycle of calls until nothing changes. */
  private settle(group: Fn[], step: (b: Body) => boolean): void {
    const work = group.toReversed();
    const waiting = new Set<Fn>(work);
    for (let at = 0; at < work.length; at++) {
      const fn = work[at];
      waiting.delete(fn);
      if (!step(this.of(fn).body!)) continue;
      for (const c of this.reach.callers.get(fn)!) {
        if (this.of(c).group !== this.of(fn).group || waiting.has(c)) continue;
        waiting.add(c);
        work.push(c);
      }
    }
  }

  /** By group of functions: the keys of the fields and globals that they read. */
  private readonly reads: Ids[] = [];
  private readonly stores: Ids[] = [];

  private readonly shows: boolean[] = [];

  /** To threads that work ahead, which read on from there. */
  showsIn(fn: Fn): boolean {
    return this.shows.at(this.groupOf(fn)) === true;
  }

  readsOf(fn: Fn): Ids {
    return this.reads[this.groupOf(fn)];
  }

  storesOf(fn: Fn): Ids {
    return this.stores[this.groupOf(fn)];
  }

  /** The field that `ins` sets, unless it is one of the object that `fn` constructs */
  storedBy(fn: Fn, ins: Ins): Field | null {
    const isSelf = (v: Var): boolean => fn.isCtor && this.originOf(fn, v) === fn.params[0];
    if (ins.op === Op.Touch) return ins.init && ins.a !== null && !isSelf(ins.a) ? (ins.a.type.cls?.fields.find(f => f.key === ins.token) ?? null) : null;
    return (ins.op === Op.Store || ins.op === Op.MoveIn) && !isSelf(ins.place!.base) ? (ins.place!.projs.at(-1)?.field ?? null) : null;
  }

  /** The keys of what `ins` itself needs to be set, apart from the fields of the object that `fn` constructs. */
  eachRead(fn: Fn, ins: Ins, visit: (key: int) => void): void {
    const isSelf = (v: Var): boolean => fn.isCtor && this.originOf(fn, v) === fn.params[0];
    if (ins.op === Op.Touch && !ins.init && ins.token >= 0 && (ins.a === null || !isSelf(ins.a))) visit(ins.token);
    if (ins.op === Op.Prim && ins.name === "tail" && !isSelf(ins.args[0])) visit(ins.ty!.cls!.tail!.key);
    const place = ins.place;
    if (place === null || ins.op === Op.FactDef || ins.op === Op.Touch) return;
    if (place.base.kind === VK.Global && !(ins.init && place.isVar())) visit(place.base.index);
    if (isSelf(place.base)) return;
    const sets = ins.op === Op.Store || (ins.op === Op.MoveIn && ins.init);
    for (let i = 0; i < place.projs.length - (sets ? 1 : 0); i++) if (place.projs[i].kind === PK.Field) visit(place.projs[i].field!.key);
  }

  /** The keys of what `fn` changes itself, or has changed by way of an argument. */
  eachChanged(fn: Fn, visit: (key: int, isElement: boolean) => void): void {
    this.of(fn).body!.direct.each(id => visit(this.heapEvents[id].path.index, this.heapEvents[id].path.steps.some(step => step < 0)));
  }

  /** The keys of the fields that it changes of objects that it is given */
  eachChangedInArguments(fn: Fn, visit: (key: int) => void): void {
    for (const e of this.of(fn).events) if (e.path.root === Root.Object) visit(e.path.index);
  }

  /** What `root` changes because it has been lent, at `call` or on from there. */
  eachLent(root: Fn, visit: (key: int, by: Fn, call: Ins) => void): void {
    const events = this.of(root).events.slice(), fns = events.map(() => root), seen = new Set<string>();
    for (let i = 0; i < events.length; i++) {
      for (const by of this.reach.callers.get(fns[i])!) {
        for (const call of by.blocks.flatMap(b => b.ins.filter(ins => this.reach.targets(ins).includes(fns[i])))) {
          for (const path of this.of(by).body!.translate(events[i].path, call)) {
            const key = by.id + ":" + path.root + ":" + path.index;
            if (path.root === Root.Heap) visit(path.index, by, call);
            if (!path.isLent() || seen.has(key)) continue;
            seen.add(key);
            events.push(this.event(path, events[i].shape));
            fns.push(by);
          }
        }
      }
    }
  }

  changesArgument(fn: Fn, i: int): boolean {
    return this.of(fn).events.some(e => e.path.isLent() && e.path.index === i);
  }

  /** Whether it can change which of what `matters` are where in the argument. */
  replacesIn(fn: Fn, i: int, matters: (t: Type) => boolean): boolean {
    const tables = this.p.classes.filter(c => c.sym === this.p.lib("Map") || c.sym === this.p.lib("Set"));
    const holds = (t: Type): boolean => (t.kind === TK.Union ? t.members.some(holds) : matters(t.kind === TK.Array ? t.elem! : t));
    const replaces = (e: Event): boolean => {
      const table = tables.find(c => c.fields.some(f => e.path.steps.includes(f.key)));
      if (table !== undefined) return table.targs.some(matters);
      const t = e.path.type;
      if (t.kind === TK.Never || (e.path.deep && (e.shape ? (t.elem ?? t) : t).kind === TK.Struct)) return true;
      return e.shape ? holds(e.path.type) : matters(e.path.type);
    };
    return this.of(fn).events.some(e => e.path.isLent() && e.path.index === i && replaces(e));
  }

  private findReads(): void {
    for (const group of this.groups) {
      const ids = new Ids(), stores = new Ids();
      this.reads.push(ids);
      this.stores.push(stores);
      this.shows.push(group.some(fn => this.reach.callees.get(fn)!.some(callee => this.showsIn(callee)) || fn.blocks.some(b => b.ins.some(ins => ins.name === "show"))));
      for (const fn of group) {
        for (const callee of this.reach.callees.get(fn)!) ids.addAll(this.readsOf(callee)), stores.addAll(this.storesOf(callee));
        for (const b of fn.blocks) if (b.reachable) for (const ins of b.ins) this.eachRead(fn, ins, key => void ids.add(key));
        for (const b of fn.blocks) if (b.reachable) for (const f of b.ins.map(ins => this.storedBy(fn, ins))) if (f !== null && this.p.mustBeThere(f)) stores.add(f.key);
      }
    }
  }

  run(): void {
    for (let i = 0; i < this.reach.fns.length; i++) this.summaries.push(new Summary());
    for (const fn of this.reach.fns) if (this.of(fn).number < 0) this.findGroups(fn);
    for (const group of this.groups) {
      for (const fn of group) this.of(fn).body = new Body(this, fn);
      this.settle(group, b => b.findFresh());
      this.settle(group, b => b.findEscapes());
      this.settle(group, b => b.summarize());
    }
    for (const fn of this.reach.fns) {
      if (!fn.indirect && !fn.isEntry) continue;
      this.anything.addAll(this.of(fn).heap);
      for (const e of this.of(fn).events) if (e.path.root === Root.Object) this.anything.add(this.idOf(e));
    }
    if (this.reach.fns.some(fn => fn.resumable || fn.directives.includes("use thread"))) for (const fn of this.reach.fns) this.of(fn).body!.noteShared();
    const meeting = new Set<Fn>(this.reach.fns.filter(fn => fn.name === "$meanwhile" && startsThreads(this.reach)));
    for (const fn of meeting) for (const c of this.reach.callers.get(fn)!) meeting.add(c);
    for (const fn of meeting) this.of(fn).meets = true;
    this.findReads();
    for (const group of this.groups) {
      this.settle(group, b => b.check(false));
      for (const fn of group) this.of(fn).body!.check(true);
    }
  }
}

class Body {
  readonly summary: Summary;
  readonly blocks: Block[];
  /** The events in the heap that this function causes, apart from those that it only passes on. */
  readonly direct = new Ids();
  /** By `Var.slot`. */
  private readonly loans: Loans[] = [];
  private readonly locals: (Path | null)[] = [];
  private readonly objects = new Map<int, Path>();
  private readonly known = new Map<Ins, Event[]>();
  private readonly behind = new Map<Ins, Passed>();
  private readonly exports = new Set<Event>();
  private readonly facts: Loans[] = [];
  private readonly origin = new Map<Var, Var>();
  private readonly stale = new Set<Var>();
  /** From a variable that is set more than once. Another may have got the same. */
  private readonly copied = new Set<Var>();
  /** The instructions whose place is in an object that is new. */
  private readonly onFresh = new Set<Ins>();
  private readonly included = new Set<Fn>();
  private readonly hidden = new Map<Ins, Var[]>();
  private readonly tracked: Var[] = [];
  private readonly liveOut = new Map<Block, Gc<Bits>>();
  private readonly liveIn = new Map<Block, Gc<Bits>>();
  private readonly nothing = new Loans();
  private changed = false;
  private grew = false;
  private final = false;

  constructor(
    readonly e: Effects,
    readonly fn: Fn,
  ) {
    this.summary = e.of(fn);
    this.blocks = fn.blocks.filter(b => b.reachable);
    const ts = e.p.types;
    for (const v of fn.vars) {
      this.locals.push(null);
      v.defs = v.kind === VK.Param ? 1 : 0;
      v.slot = -1;
      if (!ts.holdsView(v.type)) continue;
      v.slot = this.tracked.length;
      this.tracked.push(v);
      this.loans.push(new Loans());
      if (v.type.has(TK.Ref)) this.loans[v.slot].at.push(...e.pinnedBy(v.type).at);
    }
    for (let i = 0; i < fn.tokens; i++) this.facts.push(new Loans());
    for (const b of this.blocks) {
      for (const ins of b.ins) {
        const exposed = exposedBy(ins);
        if (ins.dst !== null) ins.dst.defs++;
        if (exposed === null) continue;
        exposed.defs += 2;
        this.stale.add(exposed);
      }
    }
    for (const b of this.blocks) {
      for (const ins of b.ins) {
        const copies = (ins.op === Op.Mov || ins.op === Op.Conv) && ins.dst!.defs === 1 && ins.a!.defs === 1;
        if (copies) this.origin.set(ins.dst!, this.originOf(ins.a!));
        else if (ins.op === Op.Mov || ins.op === Op.Conv) this.copied.add(ins.dst!);
        const passes = ins.op === Op.Call && ins.dst?.defs === 1 ? e.of(ins.fn!).passes : -1;
        if (passes < 0 || ins.args[passes].defs !== 1) continue;
        this.passing.set(ins, ins.args[passes]);
        this.origin.set(ins.dst!, this.originOf(ins.args[passes]));
      }
    }
    const returned = this.blocks.filter(b => b.last().op === Op.Ret).map(b => b.last().a);
    const first = returned.length > 0 ? returned[0] : null;
    if (first !== null && first.type.kind === TK.Class && returned.every(v => this.originOf(v!) === this.originOf(first))) {
      const o = this.originOf(first);
      if (o.kind === VK.Param && o.defs === 1) this.summary.passes = o.index;
    }
    for (const v of fn.params) {
      if (v.slot < 0) continue;
      const l = this.loans[v.slot];
      const pointee = ts.owned(v.type);
      if (pointee !== v.type) l.at.push(new Path(Root.Param, null, v.index, [], false, pointee));
      if (ts.holdsView(pointee)) l.holds.push(new Path(Root.Content, null, v.index, [], false, ts.never));
    }
  }

  private readonly passing = new Map<Ins, Var>();

  /** The argument that the call `ins` returns. */
  private passedOn(ins: Ins): Var | null {
    return this.passing.get(ins) ?? null;
  }

  originOf(v: Var): Var {
    return this.origin.get(v) ?? v;
  }

  private loansOf(v: Var): Loans {
    return v.slot >= 0 ? this.loans[v.slot] : v.type.has(TK.Ref) ? this.e.pinnedBy(v.type) : this.nothing;
  }

  private report(code: string, message: string, pos: i32, notes: Own<string[]>, about: Type): void {
    if (!this.final) return;
    this.e.p.blame(about);
    const d = new Diag(code, message, this.fn.module, pos, notes);
    d.fn = this.fn;
    this.e.p.diags.push(d);
  }

  // ── objects that did not exist before the call ──

  private isFresh(v: Var): boolean {
    return v.kind === VK.Const || (v.kind !== VK.Param && v.defs === 1 && !this.stale.has(v));
  }

  /** `old` has the variables that are set more than once and may hold an older object. */
  private isFreshNow(v: Var, old: Set<Var>): boolean {
    return v.defs > 1 ? !old.has(v) && !this.stale.has(v) : this.isFresh(v);
  }

  private makesFresh(ins: Ins, old: Set<Var>): boolean {
    if (ins.op === Op.New) return true;
    if (ins.op === Op.Mov || ins.op === Op.Conv) return this.isFreshNow(ins.a!, old);
    if (ins.op < Op.Call || ins.op > Op.CallValue) return false;
    const passed = this.passedOn(ins);
    if (passed !== null) return this.isFresh(passed);
    return this.e.reach.targets(ins).every(t => this.e.of(t).fresh);
  }

  findFresh(): boolean {
    if (this.blocks.length === 0) return false;
    const entry = new Map<Block, Gc<Set<Var>>>();
    for (const b of this.blocks) entry.set(b, new Set<Var>());
    for (const v of this.fn.params) if (v.defs > 1) entry.get(this.blocks[0])!.add(v);
    let fresh = true;
    for (let more = true; more; ) {
      more = false;
      for (const b of this.blocks) {
        const old = new Set<Var>(entry.get(b)!);
        const flow = (to: Block): void => {
          const there = entry.get(to)!;
          const before = there.size;
          for (const v of old) there.add(v);
          more ||= there.size > before;
        };
        for (const ins of b.ins) {
          if (ins.throws && ins.handler !== null) flow(ins.handler);
          const base = ins.place?.base;
          if (base !== undefined && base.defs > 1 && this.isFreshNow(base, old)) this.onFresh.add(ins);
          else this.onFresh.delete(ins);
          if (ins.op === Op.Ret && ins.a !== null) fresh &&= this.isFreshNow(ins.a, old);
          const dst = ins.dst;
          if (dst === null || !(dst.type.isCell() || dst.type.kind === TK.Any || dst.type.kind === TK.Union)) continue;
          if (this.makesFresh(ins, old)) {
            old.delete(dst);
          } else if (dst.defs > 1) {
            old.add(dst);
          } else if (!this.stale.has(dst)) {
            this.stale.add(dst);
            more = true;
          }
        }
        successors(b.last(), flow);
      }
    }
    if (fresh === this.summary.fresh) return false;
    this.summary.fresh = fresh;
    return true;
  }

  /** The objects that `ins` lets go where they cannot be followed. */
  eachEscape(ins: Ins, visit: (v: Var) => void): void {
    if (ins.op === Op.Mov || ins.op === Op.Conv) {
      if (!this.origin.has(ins.dst!)) visit(this.originOf(ins.a!));
    } else if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.Throw) {
      visit(this.originOf(ins.a!));
    } else if (ins.op === Op.Addr) {
      visit(this.originOf(ins.place!.base));
    } else if (ins.op === Op.Prim) {
      if (ins.name !== "tail") for (const a of ins.args) visit(this.originOf(a));
    } else {
      for (const t of this.e.reach.targets(ins)) {
        const s = this.e.of(t);
        for (const i of s.keeps) visit(this.originOf(ins.args[i]));
        if (s.passes >= 0 && ins.dst !== null && this.passedOn(ins) === null) visit(this.originOf(ins.args[s.passes]));
      }
    }
  }

  private makesUnshared(ins: Ins): boolean {
    if (ins.op === Op.New) return true;
    return ins.op >= Op.Call && ins.op <= Op.CallValue && this.e.reach.targets(ins).every(t => this.e.of(t).unshared);
  }

  findEscapes(): boolean {
    const escaped = new Set<Var>();
    const made = new Set<Var>();
    for (const b of this.blocks) {
      for (const ins of b.ins) {
        this.eachEscape(ins, v => void escaped.add(v));
        if (ins.dst !== null && ins.dst.defs === 1 && this.makesUnshared(ins)) made.add(ins.dst);
      }
    }
    const s = this.summary;
    const before = s.keeps.size;
    const was = s.unshared;
    for (const b of this.blocks) {
      const a = b.last().op === Op.Ret ? b.last().a : null;
      if (a === null || a.kind === VK.Const) continue;
      const o = this.originOf(a);
      s.unshared &&= made.has(o) && !escaped.has(o);
      if (o.index !== s.passes) escaped.add(o);
    }
    for (const v of this.fn.params) if (this.isArgument(v) && (escaped.has(v) || v.defs > 1)) s.keeps.add(v.index);
    return s.keeps.size > before || s.unshared !== was;
  }

  /** For each call, the objects that only this function knows of. */
  private findPrivate(): void {
    const wanted = new Set<Var>();
    for (const l of [...this.loans, ...this.facts]) for (const path of l.at) if (path.root === Root.Object) wanted.add(path.v!);
    if (![...wanted].some(v => this.isFresh(v))) return;
    this.eachShared(wanted, (ins, shared) => {
      if (ins.op !== Op.Suspend && (ins.op < Op.Call || ins.op > Op.CallValue)) return;
      this.hidden.set(
        ins,
        [...wanted].filter(v => !shared.has(v)),
      );
    });
  }

  /** A function that has been suspended since an object was made may know of it. */
  noteShared(): void {
    const wanted = new Set<Var>();
    for (const b of this.blocks) {
      for (const ins of b.ins) {
        for (const e of this.eventsOf(ins)) {
          if (e.path.root === Root.Heap) this.e.anything.add(this.e.idOf(e));
          else if (e.path.root === Root.Object && this.isFresh(e.path.v!) && !this.e.anything.has(this.e.idOf(e))) wanted.add(e.path.v!);
        }
      }
    }
    if (wanted.size === 0) return;
    this.eachShared(wanted, (ins, shared) => {
      for (const e of this.eventsOf(ins)) if (e.path.root === Root.Object && shared.has(e.path.v!)) this.e.anything.add(this.e.idOf(e));
    });
  }

  /** Visits each instruction with those of `wanted` that others may know of by then. */
  private eachShared(wanted: Set<Var>, visit: (ins: Ins, shared: Set<Var>) => void): void {
    const entry = new Map<Block, Gc<Set<Var>>>();
    for (const b of this.blocks) entry.set(b, new Set<Var>());
    for (const v of wanted) entry.get(this.blocks[0])!.add(v);
    for (let more = true; more; ) {
      more = false;
      for (const b of this.blocks) {
        const shared = new Set<Var>(entry.get(b)!);
        const flow = (to: Block): void => {
          const there = entry.get(to)!;
          const before = there.size;
          for (const v of shared) there.add(v);
          more ||= there.size > before;
        };
        for (const ins of b.ins) {
          this.eachEscape(ins, v => void (wanted.has(v) && shared.add(v)));
          visit(ins, shared);
          if (ins.throws && ins.handler !== null) flow(ins.handler);
          if (ins.dst !== null && wanted.has(ins.dst) && this.makesUnshared(ins)) shared.delete(ins.dst);
        }
        successors(b.last(), flow);
      }
    }
  }

  private isHidden(ins: Ins, loan: Path): boolean {
    return loan.v !== null && this.hidden.get(ins)?.includes(loan.v) === true;
  }

  private areDistinct(x: Var, y: Var): boolean {
    if (x === y) return false;
    const newThis = this.fn.isCtor && (x.index === 0 || y.index === 0);
    if (x.kind === VK.Param) return this.isFresh(y) || (newThis && y.kind === VK.Param);
    return this.isFresh(x) && (y.kind === VK.Param || (this.isFresh(y) && !this.copied.has(x) && !this.copied.has(y)));
  }

  // ── paths ──

  private objectField(v: Var, key: i32, type: Type): Path {
    const o = this.originOf(v);
    if (o.defs !== 1) return this.e.heapField(key, type);
    let path = this.objects.get(o.id * 2 ** 26 + key);
    if (path === undefined) {
      path = new Path(Root.Object, o, key, [], false, type);
      this.objects.set(o.id * 2 ** 26 + key, path);
    }
    return path;
  }

  private local(v: Var): Path {
    return (this.locals[v.id] ??= new Path(Root.Local, v, 0, [], false, v.type));
  }

  private pathsOf(place: Place): Path[] {
    const base = place.base;
    const steps: i32[] = [];
    let first = 0;
    let roots: Path[];
    let put = place.projs.length;
    while (put > 0 && !place.staysPut(this.e.p.types, put)) put--;
    if (put > 0 && !this.e.p.types.isCopy(place.projs[put - 1].type)) {
      roots = [this.e.put(place.projs[put - 1].type)];
      first = put;
    } else if (base.kind === VK.Global) {
      roots = [this.e.heapField(base.index, base.type)];
    } else if (base.type.kind === TK.Class) {
      if (!place.deref) return [this.local(base)];
      roots = [this.objectField(base, place.projs[0].field!.key, place.projs[0].type)];
      first = 1;
    } else if (base.type.kind === TK.Str || base.type.kind === TK.Fixed || base.type.kind === TK.Slice) {
      return place.isVar() ? [this.local(base)] : [];
    } else if (place.deref) {
      roots = this.loansOf(base).at.slice();
    } else {
      roots = [this.local(base)];
    }
    for (let i = first; i < place.projs.length; i++) {
      const s = place.projs[i];
      if (s.kind === PK.Field) steps.push(s.field!.key);
      else if (s.kind === PK.Index) steps.push(ELEMENT);
    }
    return roots.map(r => this.e.extend(r, steps, false, place.type));
  }

  /** What `path`, which is from the summary of a function that `call` calls, is here. */
  translate(path: Path, call: Ins): Path[] {
    if (path.root === Root.Heap) return [path];
    if (path.root === Root.Object) {
      return [this.e.extend(this.objectField(call.args[path.v!.index], path.index, path.type), path.steps, path.deep, path.type)];
    }
    const l = this.loansOf(call.args[path.index]);
    const type = path.steps.length === 0 ? null : path.type;
    return (path.root === Root.Param ? l.at : l.holds).map(r => this.e.extend(r, path.steps, path.deep, type ?? r.type));
  }

  /** What resumes a function does not pass its parameters again. */
  private isArgument(v: Var): boolean {
    return v.kind === VK.Param && !this.fn.resumable;
  }

  /** What `path` is to the callers. Null if it is nothing to them. */
  private exported(path: Path): Path | null {
    if (path.root === Root.Local) return null;
    return path.root === Root.Object && !this.isArgument(path.v!) ? this.e.generalize(path) : path;
  }

  // ── where views point ──

  private lend(into: Path[], paths: Path[]): void {
    for (const path of paths.slice()) if (addNew(into, path)) this.changed = true;
  }

  private copyLoans(to: Var, from: Var): void {
    const l = this.loansOf(to);
    const f = this.loansOf(from);
    const points = to.type.isView();
    this.lend(points ? l.at : l.holds, f.at);
    this.lend(l.holds, f.holds);
  }

  /** A view is taken out of something that holds it. */
  private unpack(to: Var, from: Var): void {
    const l = this.loansOf(to);
    const held = this.loansOf(from).holds;
    if (to.type.isView()) this.lend(l.at, held);
    if (this.e.p.types.holdsView(this.e.p.types.owned(to.type))) this.lend(l.holds, held);
  }

  /** Views are put into what `targets` stand for. */
  private pack(targets: Path[], views: Path[], pos: i32): void {
    for (const t of targets) {
      if (t.root === Root.Local) {
        const l = this.loansOf(t.v!);
        const points = t.steps.length === 0 && t.v!.type.isView();
        if (points) this.lend(l.at, views);
        if (!points || this.e.p.types.holdsView(this.e.p.types.owned(t.v!.type))) this.lend(l.holds, views);
        continue;
      }
      for (const v of this.fn.params) if (this.loansOf(v).holds.length > 0) this.lend(this.loansOf(v).holds, views);
      for (const view of views) {
        const out = this.exported(view);
        if (out === null || !t.isLent()) {
          this.report("view-escapes", "This keeps a view of " + this.e.describe(view) + " in a place that outlives it", pos, [], view.type);
        } else if (!this.summary.flows.some(f => f.into === t.index && f.loan === out)) {
          this.summary.flows.push(new Flow(t.index, out));
          this.grew = true;
        }
      }
    }
  }

  private allOf(v: Var): Path[] {
    const l = this.loansOf(v);
    return l.at.concat(l.holds);
  }

  private needs(v: Var): Path[] {
    return v.isAddress ? this.loansOf(v).holds.slice() : this.allOf(v);
  }

  private follow(ins: Ins): void {
    const dst = ins.dst;
    const views = dst !== null && dst.slot >= 0;
    const kept = !allocates(ins) ? null : ins.op === Op.Prim ? ins.ty : dst!.type;
    if (kept !== null && this.final && this.e.p.types.holdsView(kept)) this.e.p.blameViewsIn(kept), this.misplaced(ins, "view-in-heap", "Only a variable can hold a view, not a " + kept.toString() + " in " + this.fn.name);
    switch (ins.op) {
      case Op.Mov:
      case Op.Conv:
        if (views) this.copyLoans(dst!, ins.a!);
        return;
      case Op.Load:
      case Op.MoveOut:
        if (views && ins.place!.projs.length === 0 && ins.place!.deref) this.lend(this.loansOf(dst!).at, this.loansOf(ins.place!.base).holds);
        if (views) this.unpack(dst!, ins.place!.base);
        return;
      case Op.Borrow:
      case Op.Addr: {
        const place = ins.place!;
        if (!views) return;
        const buffer = ins.op === Op.Borrow && place.type.has(TK.Typed) && place.type.room === 0;
        const paths = this.pathsOf(place).map(x => (buffer ? this.e.extend(x, [BUFFER], false, place.type) : x));
        this.lend(this.loansOf(dst!).at, paths);
        if (!this.e.p.types.holdsView(place.type)) return;
        this.lend(this.loansOf(dst!).holds, place.isVar() ? this.allOf(place.base) : this.loansOf(place.base).holds);
        return;
      }
      case Op.Store:
      case Op.MoveIn:
        if (ins.a!.slot >= 0) this.pack(this.pathsOf(ins.place!), this.allOf(ins.a!), ins.pos);
        return;
      case Op.FactDef:
        if (ins.place !== null) this.lend(this.facts[ins.token].at, this.pathsOf(ins.place));
        else if (ins.source >= 0) this.lend(this.facts[ins.token].at, this.facts[ins.source].at);
        return;
      case Op.Prim:
        return this.followPrimitive(ins);
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        for (const t of this.e.reach.targets(ins)) {
          const s = this.e.of(t);
          for (const f of s.flows) this.pack(this.loansOf(ins.args[f.into]).at.slice(), this.translate(f.loan, ins), ins.pos);
          if (!views) continue;
          for (const path of s.retAt) this.lend(this.loansOf(dst!).at, this.translate(path, ins));
          for (const path of s.retHolds) this.lend(this.loansOf(dst!).holds, this.translate(path, ins));
        }
        return;
      case Op.Ret:
        if (ins.a === null) return;
        for (const path of this.loansOf(ins.a).at) this.returns(this.summary.retAt, path, ins.pos);
        for (const path of this.loansOf(ins.a).holds) this.returns(this.summary.retHolds, path, ins.pos);
        return;
      default:
        return;
    }
  }

  private misplaced(ins: Ins, code: string, message: string): void {
    let fn = this.fn;
    let pos = ins.pos;
    for (let from = fn.from; from !== null && fn.module.isLib; from = fn.from) {
      pos = fn.fromPos;
      fn = from;
    }
    const notes: string[] = [];
    for (let at: Fn | null = this.fn; at !== null && at !== fn.from; at = at.from) notes.push("in " + at.name);
    this.e.p.diags.unshift(new Diag(code, message, fn.module, pos, notes));
  }

  private returns(into: Path[], path: Path, pos: i32): void {
    const out = this.exported(path);
    if (out === null) this.report("view-escapes", "This returns a view of " + this.e.describe(path) + ", which ends with the function", pos, [], path.type);
    else if (addNew(into, out)) this.grew = true;
  }

  private followPrimitive(ins: Ins): void {
    if (ins.args.length === 0) return;
    const first = ins.args[0];
    const dst = ins.dst;
    if (ins.cases.length > 0 && ins.cases[0] !== 0 && this.e.p.types.holdsView(ins.ty ?? first.type)) {
      for (const a of ins.args.slice(1)) {
        const lent = a.type.kind === TK.Ref && a.type === first.type;
        this.pack(this.loansOf(first).at.slice(), lent ? this.loansOf(a).holds.slice() : this.allOf(a), ins.pos);
      }
    }
    if (dst === null || dst.slot < 0) return;
    if (dst.type.kind !== TK.Slice) return this.unpack(dst, first);
    const whole = first.type.kind === TK.Ref;
    this.lend(
      this.loansOf(dst).at,
      this.loansOf(first).at.map(x => (whole ? this.e.extend(x, [BUFFER], false, x.type) : x)),
    );
  }

  // ── what happens ──

  private moved(v: Var | null, into: Event[]): void {
    if (v !== null && !this.e.p.types.isCopy(v.type)) into.push(this.e.event(this.local(v), false));
  }

  /** What `ins` does, apart from the events in `Summary.heap` of what it calls. */
  private eventsOf(ins: Ins, withCalls: boolean = true): Event[] {
    const events: Event[] = [];
    this.moved(ins.a, events);
    for (const a of ins.args) this.moved(a, events);
    this.moved(ins.dst, events);
    if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) {
      if (ins.op === Op.Store || !ins.place!.staysPut(this.e.p.types)) for (const path of this.pathsOf(ins.place!)) events.push(this.e.event(path, false));
    } else if (ins.op === Op.Prim) {
      for (let i = 0; i < ins.cases.length; i++) {
        if (ins.cases[i] === 0 || ins.args[i].type.kind !== TK.Ref) continue;
        for (const path of this.loansOf(ins.args[i]).at) {
          if (ins.cases[i] === 2) events.push(this.e.event(path, true));
          else events.push(this.e.event(this.e.extend(path, [ELEMENT], false, ins.ty!), false));
        }
      }
    } else if (ins.op >= Op.Call && ins.op <= Op.CallValue) {
      if (withCalls) events.push(...this.behindCall(ins).events);
    }
    return events;
  }

  private behindCall(call: Ins): Passed {
    let p = this.behind.get(call);
    if (p === undefined) this.behind.set(call, (p = new Passed()));
    const stamp = call.args.reduce<number>((n, a) => n + this.loansOf(a).at.length + this.loansOf(a).holds.length, this.e.retyped * 2 ** 24);
    if (p.stamp !== stamp) p.taken = 0;
    p.stamp = stamp;
    if (p.taken === this.e.eventsBehind(call).length) return p;
    for (const event of this.e.eventsBehind(call).slice(p.taken)) {
      p.taken++;
      for (const path of this.translate(event.path, call)) {
        const here = this.e.event(path, event.shape);
        if (!p.seen.has(here)) p.events.push(here);
        p.seen.add(here);
      }
    }
    return p;
  }

  private note(ins: Ins, event: Event): void {
    const path = event.path;
    if (path.root === Root.Local || (path.root === Root.Object && this.isFresh(path.v!))) return;
    if (path.root === Root.Heap && this.onFresh.has(ins) && ins.place!.base.type.kind === TK.Class) return;
    if (path.isLent() || (path.root === Root.Object && this.isArgument(path.v!))) {
      if (this.exports.has(event)) return;
      this.exports.add(event);
      this.summary.events.push(event);
      this.grew = ++this.e.count > 0;
      return;
    }
    if (path.root === Root.Heap && this.fn === this.fn.module.init && this.e.p.guest?.isDeclaredBy(this.fn.module, path.index) === true) return;
    if (path.root === Root.Heap && this.makes(path.index)) return;
    this.summary.heap.add(this.e.idOf(event));
    this.direct.add(this.e.idOf(event));
  }

  /** On demand: that is over before anything begins which names the variable. */
  private makes(global: int): boolean {
    return this.fn.module.pieces.includes(this.fn) && this.blocks.some(b => b.ins.some(ins => ins.init && ins.place?.base.kind === VK.Global && ins.place!.base.index === global));
  }

  summarize(): boolean {
    this.grew = false;
    do {
      this.changed = false;
      if (this.tracked.length + this.fn.tokens > 0) for (const b of this.blocks) for (const ins of b.ins) this.follow(ins);
    } while (this.changed);
    const s = this.summary;
    for (const b of this.blocks) {
      for (const ins of b.ins) {
        if ((ins.op >= Op.Zero && ins.op <= Op.New) || ins.op === Op.Load || ins.op === Op.Borrow) continue;
        for (const t of this.e.reach.targets(ins)) {
          if (!this.included.has(t)) s.heap.addAll(this.e.of(t).heap);
          this.included.add(t);
        }
        for (const event of this.eventsOf(ins, false)) this.note(ins, event);
        if (ins.op < Op.Call || ins.op > Op.CallValue) continue;
        for (const p = this.behindCall(ins); p.noted < p.events.length; ) this.note(ins, p.events[p.noted++]);
      }
    }
    return this.grew;
  }

  // ── what is still needed ──

  private tokenBit(token: int): int {
    return this.tracked.length + token;
  }

  private eachUse(ins: Ins, visit: (bit: int) => void): void {
    const see = (v: Var | null): void => {
      if (v !== null && v.slot >= 0) visit(v.slot);
    };
    if (ins.op === Op.Drop) return;
    if (ins.op === Op.FactUse) return visit(this.tokenBit(ins.token));
    if (ins.op === Op.FactDef) {
      if (ins.place === null && ins.source >= 0) visit(this.tokenBit(ins.source));
      return;
    }
    see(ins.a);
    see(ins.b);
    for (const a of ins.args) see(a);
    if (ins.place !== null && !(ins.op === Op.MoveIn && ins.place.isVar())) see(ins.place.base);
  }

  private definedBy(ins: Ins): int {
    if (ins.op === Op.FactDef) return ins.init || ins.place === null ? this.tokenBit(ins.token) : -1;
    if (ins.op === Op.MoveIn && ins.place!.isVar()) return ins.place!.base.slot;
    return ins.dst === null ? -1 : ins.dst.slot;
  }

  /** Turns what is needed after `ins` into what is needed before it. `during` sees what has to survive it. */
  private back(ins: Ins, live: Bits, during: () => void): void {
    const defined = this.definedBy(ins);
    const copiesUnused = ins.op === Op.FactDef && ins.place === null && !live.has(defined);
    if (defined >= 0) live.delete(defined);
    if (ins.throws && ins.handler !== null) live.addAll(this.liveIn.get(ins.handler)!);
    during();
    if (!copiesUnused) this.eachUse(ins, bit => live.add(bit));
  }

  private findLive(): void {
    const size = this.tracked.length + this.fn.tokens;
    for (const b of this.blocks) {
      this.liveIn.set(b, new Bits(size));
      this.liveOut.set(b, new Bits(size));
    }
    const live = new Bits(size);
    for (let more = true; more; ) {
      more = false;
      for (let i = this.blocks.length - 1; i >= 0; i--) {
        const b = this.blocks[i];
        const out = this.liveOut.get(b)!;
        successors(b.last(), to => void out.addAll(this.liveIn.get(to)!));
        live.assign(out);
        for (let j = b.ins.length - 1; j >= 0; j--) this.back(b.ins[j], live, () => {});
        if (this.liveIn.get(b)!.addAll(live)) more = true;
      }
    }
  }

  private exposure(loan: Path): Exposure {
    let x = this.summary.exposures.find(o => o.loan === loan);
    if (x === undefined) {
      x = new Exposure(loan);
      this.summary.exposures.push(x);
    }
    return x;
  }

  /** Whether `event` can end `loan`. If that depends on the arguments, it is for the callers to tell. */
  private ends(event: Event, loan: Path): boolean {
    const path = event.path;
    if (loan.root === Root.Local || path.root === Root.Local) return loan.v === path.v && loan.root === path.root && stepsConflict(loan, path, event.shape);
    if (!loan.isLent() && !path.isLent()) {
      if (loan.index !== path.index || (loan.v !== null && path.v !== null && this.areDistinct(loan.v, path.v))) return false;
      return stepsConflict(loan, path, event.shape);
    }
    if (loan.root === Root.Param && path.root === Root.Param && loan.index === path.index) return stepsConflict(loan, path, event.shape);
    if ((path.v !== null && this.isFresh(path.v)) || (loan.v !== null && this.isFresh(loan.v)) || !this.e.mayTouch(event, loan)) return false;
    const x = this.exposure(this.exported(loan)!);
    if (path.isLent() || (path.v !== null && this.isArgument(path.v)) ? addNew(x.events, event) : x.heap.add(this.e.idOf(event))) this.grew = true;
    return false;
  }

  private endsAny(ids: Ids, loan: Path): Event | null {
    if (loan.root === Root.Local) return null;
    if (!loan.isLent()) return this.e.endedBy(loan, ids);
    const x = this.exposure(loan);
    if (ids !== x.heap && !x.merged.has(ids)) {
      x.merged.add(ids);
      if (x.heap.addAll(ids)) this.grew = true;
    }
    return null;
  }

  /** The instructions that need `bit` after the one at `index`. */
  private usesAfter(start: Block, index: int, bit: int): Ins[] {
    const found: Ins[] = [];
    const seen = new Set<string>();
    const walk = (b: Block, from: int, wanted: int): void => {
      for (let i = from; i < b.ins.length; i++) {
        const ins = b.ins[i];
        let uses = false;
        this.eachUse(ins, x => {
          uses ||= x === wanted;
        });
        if (uses && ins.op === Op.FactDef) walk(b, i + 1, this.tokenBit(ins.token));
        else if (uses) found.push(ins);
        if (ins.throws && ins.handler !== null) enter(ins.handler, wanted);
        if (this.definedBy(ins) === wanted) return;
      }
      successors(b.last(), to => enter(to, wanted));
    };
    function enter(b: Block, wanted: int): void {
      const key = b.id + ":" + wanted;
      if (seen.has(key)) return;
      seen.add(key);
      walk(b, 0, wanted);
    }
    const handler = start.ins[index].throws ? start.ins[index].handler : null;
    if (handler !== null) enter(handler, bit);
    if (this.definedBy(start.ins[index]) !== bit || start.ins[index].op === Op.FactDef) walk(start, index + 1, bit);
    return found;
  }

  private ended(b: Block, index: int, bit: int, why: () => string): void {
    if (!this.final) return;
    const note = (): string => lineOf(this.fn.module, b.ins[index].pos) + ": " + why();
    const uses = this.usesAfter(b, index, bit);
    if (bit < this.tracked.length) {
      const v = this.tracked[bit];
      const text = (v.name === "" ? "This view" : "'" + v.name + "'") + " may no longer refer to what it did";
      if (uses.length > 0) this.report("stale-view", text, uses[0].pos, [note()], v.type);
      return;
    }
    for (const use of uses) {
      if (!this.fn.module.stale.has(use.pos)) this.fn.module.stale.set(use.pos, note());
      this.e.again.add(this.fn);
    }
  }

  private endedBy(b: Block, index: int, bit: int, cause: Event, through: Fn | null): void {
    this.ended(b, index, bit, () => this.because(b.ins[index], cause, through));
  }

  private because(ins: Ins, event: Event, through: Fn | null): string {
    if (ins.op === Op.Suspend) return "while this waits, other code can " + this.e.explain(event);
    if (through !== null) return "this call can " + this.e.explain(event) + ", through " + this.e.blame(through, this.e.idOf(event));
    if (ins.op === Op.Drop) return this.e.describe(event.path) + " goes out of scope here";
    return "this can " + this.e.explain(event);
  }

  private survive(b: Block, index: int, live: Bits): void {
    const ins = b.ins[index];
    if (ins.op === Op.FactDef && ins.place === null && ins.source === -2) return;
    const targets = this.e.reach.targets(ins);
    const size = this.tracked.length + this.fn.tokens;
    if (live.next(0) >= size || (ins.op > Op.Zero && ins.op <= Op.New) || ins.op === Op.Load || ins.op === Op.Borrow) return;
    if (!this.known.has(ins)) this.known.set(ins, this.eventsOf(ins));
    const events = this.known.get(ins)!;
    if (events.length === 0 && targets.length === 0 && ins.op !== Op.Suspend) return;
    const meets = !ins.isSolo && targets.some(t => this.e.of(t).meets);
    for (let bit = live.next(0); bit < size; bit = live.next(bit + 1)) {
      const loans = bit < this.tracked.length ? this.needs(this.tracked[bit]) : this.facts[bit - this.tracked.length].at.slice();
      let cause: Event | null = null, through: Fn | null = null;
      for (const loan of loans) {
        for (const event of events) if (this.ends(event, loan)) [cause, through] = [event, null];
        if (this.isHidden(ins, loan)) continue;
        for (const t of targets) {
          const event = this.endsAny(this.e.of(t).heap, loan);
          if (event !== null && this.final) [cause, through] = [event, t];
        }
        const event = ins.op === Op.Suspend ? this.endsAny(this.e.anything, loan) : null;
        if (event !== null) [cause, through] = [event, null];
        const isOpen = meets && bit >= this.tracked.length && loan.root !== Root.Local && (loan.isLent() || this.e.endedBy(loan, this.e.anything) !== null);
        if (isOpen) this.ended(b, index, bit, () => "another thread can have changed it by then");
      }
      if (cause !== null) this.endedBy(b, index, bit, cause, through);
    }
  }

  private violated(ins: Ins, t: Fn, event: Event, loan: Path): void {
    const text = t.name + " can " + this.e.explain(event) + " while it still uses its view of " + this.e.describe(loan);
    this.report("aliased-argument", text + ", through " + this.e.blame(t, this.e.idOf(event)), ins.pos, [], loan.type);
  }

  /** What the functions that `ins` calls ask of their arguments. */
  private obligations(ins: Ins): void {
    const own: Event[] = [];
    for (const a of ins.args) this.moved(a, own);
    for (const event of own) {
      for (const a of ins.args) {
        if (a !== event.path.v && this.allOf(a).some(loan => this.ends(event, loan))) {
          this.report("aliased-argument", "This gives " + this.e.describe(event.path) + " away and lends it at once", ins.pos, [], event.path.type);
        }
      }
    }
    for (const t of this.e.reach.targets(ins)) {
      for (const x of this.e.of(t).exposures.slice()) {
        for (const loan of this.translate(x.loan, ins)) {
          if (t === this.fn) this.exposure(x.loan).merged.clear();
          const heapEvent = this.isHidden(ins, loan) ? null : this.passOn(x.heap, loan);
          if (heapEvent !== null) this.violated(ins, t, heapEvent, loan);
          for (const event of x.events.slice()) {
            for (const path of this.translate(event.path, ins)) {
              const here = this.e.event(path, event.shape);
              if (this.ends(here, loan)) this.violated(ins, t, here, loan);
            }
          }
        }
      }
    }
  }

  private passOn(ids: Ids, loan: Path): Event | null {
    if (!loan.isLent()) return loan.root === Root.Local ? null : this.e.endedBy(loan, ids);
    if (this.exposure(loan).heap.addAll(ids)) this.grew = true;
    return null;
  }

  check(final: boolean): boolean {
    this.final = final;
    this.grew = false;
    if (final) this.checkHoles();
    if (final) this.checkLists();
    if (this.tracked.length + this.fn.tokens === 0) return false;
    if (this.liveIn.size === 0) {
      this.findLive();
      this.findPrivate();
    }
    const live = new Bits(this.tracked.length + this.fn.tokens);
    for (const b of this.blocks) {
      live.assign(this.liveOut.get(b)!);
      for (let j = b.ins.length - 1; j >= 0; j--) {
        const ins = b.ins[j];
        if (final) this.follow(ins);
        if (ins.op === Op.FactDef && ins.place === null && ins.source === -2 && live.has(this.tokenBit(ins.token))) {
          this.ended(b, j, this.tokenBit(ins.token), () => "the next round of this loop starts without it");
        }
        this.back(ins, live, () => this.survive(b, j, live));
        if (ins.args.length > 0) this.obligations(ins);
      }
    }
    return this.grew;
  }

  // ── what was moved out of a field or an element ──

  /** `a` goes the way that `b` goes from the step `first` on. */
  private goesLike(a: Place, b: Place, first: int): boolean {
    return first + a.projs.length <= b.projs.length && a.projs.every((s, i) => s.field === b.projs[first + i].field && s.index === b.projs[first + i].index);
  }

  private samePlace(a: Place, b: Place): boolean {
    return this.originOf(a.base) === this.originOf(b.base) && a.base.defs <= 1 && a.projs.length === b.projs.length && this.goesLike(a, b, 0);
  }

  /** It takes the address of a value on the way to `place`, and does not look at it. */
  private lends(ins: Ins, place: Place): boolean {
    if (ins.op !== Op.Borrow || ins.place!.type.kind !== TK.Struct || ins.place!.base !== place.base || ins.place!.deref !== place.deref) return false;
    return ins.place!.projs.length < place.projs.length && this.goesLike(ins.place!, place, 0);
  }

  private fills(ins: Ins, hole: Place, lent: Ins | null): boolean {
    const place = ins.place!;
    if (lent === null || place.base !== lent.dst) return this.samePlace(place, hole);
    const first = lent.place!.projs.length;
    return place.deref && first + place.projs.length === hole.projs.length && this.goesLike(place, hole, first);
  }

  private overlap(a: Path, b: Path): boolean {
    if (a.root === Root.Local || b.root === Root.Local) {
      if (a.root !== b.root || a.v !== b.v) return false;
    } else if (a.isLent() !== b.isLent() || a.index !== b.index) {
      return a.isLent() || b.isLent();
    }
    const common = Math.min(a.steps.length, b.steps.length);
    for (let i = 0; i < common; i++) if (a.steps[i] !== b.steps[i]) return false;
    return true;
  }

  /** Other than through its arguments. What was lent can be anywhere. */
  private mayReach(fn: Fn, path: Path): boolean {
    const reads = this.e.readsOf(fn);
    return path.isLent() ? reads.changes > 0 : path.root !== Root.Local && reads.has(path.index);
  }

  private touches(ins: Ins, hole: Path[]): boolean {
    if (ins.op === Op.Drop || ins.op === Op.FactDef || ins.op === Op.Touch) return false;
    const outside = hole.some(h => h.root !== Root.Local);
    if (outside && (ins.op === Op.Ret || ins.op === Op.Throw || ins.op === Op.Suspend)) return true;
    if (outside && this.e.reach.targets(ins).some(t => !t.isCtor || t.throws || this.e.showsIn(t) || hole.some(h => this.mayReach(t, h)))) return true;
    const reached = ins.place === null ? [] : this.pathsOf(ins.place);
    const operand = (v: Var | null): void => {
      if (v === null) return;
      for (const path of this.allOf(v)) reached.push(path);
      if (!this.e.p.types.isCopy(v.type)) reached.push(this.local(v));
    };
    operand(ins.a);
    for (const a of ins.args) operand(a);
    return reached.some(r => hole.some(h => this.overlap(r, h)));
  }

  private followHole(out: Ins, start: Block, index: int): void {
    const hole = this.pathsOf(out.place!);
    const seen = new Set<int>();
    out.opensHole = out.place!.type.kind !== TK.Array && hole.some(h => h.root !== Root.Local);
    const names = [out.place!.base, this.originOf(out.place!.base), ...out.place!.projs.map(s => s.index)];
    const walk = (b: Block, from: int, wasNamed: boolean): void => {
      let isNamed = wasNamed;
      let lent: Ins | null = null;
      for (let i = from; i < b.ins.length; i++) {
        const ins = b.ins[i];
        if (ins.op === Op.MoveIn && isNamed && this.fills(ins, out.place!, lent)) {
          if (this.e.p.guest === null && b === start && i > index && from > 0 && !b.ins.slice(index, i).some(between => between.throws)) {
            ins.init = true;
            out.clears = false;
          }
          return;
        }
        if (ins.dst !== null && ins.dst === out.place!.base && !out.place!.deref) return;
        if (ins.dst !== null && names.includes(ins.dst)) isNamed = false;
        if (ins.dst === lent?.dst) lent = null;
        ins.isInHole ||= out.opensHole;
        if (this.lends(ins, out.place!)) {
          lent = ins;
        } else if (this.touches(ins, hole)) {
          const note = lineOf(this.fn.module, out.pos) + ": it was taken here, and nothing has been put in its place";
          return this.report("hole", this.e.describe(hole[0]) + " is empty", ins.pos, [note], out.place!.type);
        }
        if (ins.throws && ins.handler !== null) enter(ins.handler, isNamed);
      }
      successors(b.last(), to => enter(to, isNamed));
    };
    function enter(b: Block, isNamed: boolean): void {
      const key = b.id * 2 + (isNamed ? 1 : 0);
      if (seen.has(key)) return;
      seen.add(key);
      walk(b, 0, isNamed);
    }
    walk(start, index + 1, true);
  }

  private checkLists(): void {
    for (const b of this.blocks) {
      for (const ins of b.ins) {
        if (ins.op === Op.Prim && allocates(ins) && ins.ty !== null && this.e.p.types.isLinear(ins.ty)) this.misplaced(ins, "leak", "A list cannot hold what has to be released");
      }
    }
  }

  checkHoles(): void {
    for (const b of this.blocks) for (let i = 0; i < b.ins.length; i++) if (b.ins[i].op === Op.MoveOut) this.followHole(b.ins[i], b, i);
  }
}
