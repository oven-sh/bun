"use dough";
import { directoryOf, nameOfStage } from "./index.ts";
import { atom, latin1 } from "dough";
import { ancestryFrom, digest, FIRST_PROMISE, fitsLine, isNative, isRead, isTag, isVirtualKey, keyOfString, LISTED, MOST_NAMED, namesSymbol, Op, P, Plan, Usage, Way } from "./index.ts";

class Use {
  usage: Usage = Usage.None;
}

/** What instructions have found, in any family. */
class Uses {
  private readonly byName = new Map<string, Use>();
  count = 0;

  of(name: string): Use {
    if (!this.byName.has(name)) this.byName.set(name, new Use());
    return this.byName.get(name)!;
  }

  note(name: string, usage: Usage): void {
    if (this.of(name).usage === Usage.None) this.count++;
    this.of(name).usage = usage;
  }
}

export class Claim {
  place = 0;
  index = -1;
  /** That it holds for fitted objects. */
  promise = 0;

  constructor(
    readonly key: string,
    readonly way: Way,
    readonly id: int,
    /** Of the closures with that code. */
    readonly which: int,
    readonly serial: int,
    /** Of this, and of all methods of that name */
    readonly use: Use,
    readonly useOfName: Use | null,
  ) {}
}

function isForWriting(way: Way): boolean {
  return way === Way.Add || way === Way.Setter;
}

export class Family {
  readonly claims: Claim[] = [];
  readonly layouts = new Map<string, Layout>();
  /** Parents come first. */
  readonly inOrder: Layout[] = [];
  /** It stands for more than one root. */
  isSeveral = false;
  hasFitted = false;
  /** How many objects a running program has made, how many since it last said so, and when it last made them in earnest */
  begun: number = 0;
  lately: number = 0;
  activeAt: number = 0;
  isDormant = false;
  hasWoken = false;
  /** What objects have room for if it is not known where they are made. */
  final: Layout | null = null;

  constructor(
    readonly ancestry: string,
    private readonly used: Uses,
    private readonly placeFor: (table: string, name: string) => int,
  ) {
    this.digest = digest(ancestry);
    this.fromAbove = ancestry.split(" ").reverse().join();
  }

  noteBegun(all: number): void {
    this.lately = all - this.begun;
    this.begun = all;
  }

  readonly digest: string;
  readonly fromAbove: string;

  layout(path: string): Layout {
    let known = this.layouts.get(path);
    if (known === undefined) {
      const end = path.lastIndexOf("\0");
      known = new Layout(this, path, end < 0 ? null : this.layout(path.slice(0, end)));
      known.index = this.inOrder.length;
      this.layouts.set(path, known);
      this.inOrder.push(known);
    }
    return known;
  }

  claim(key: string, way: Way, id: int, which: int): void {
    const known = isForWriting(way) ? this.forWriting : this.forReading;
    if (known.has(key)) return;
    const c = new Claim(key, way, id, which, this.claims.length, this.used.of(id + " " + key), way === Way.Method || way === Way.Getter ? this.used.of(" " + key) : null);
    this.claims.push(c);
    known.set(key, c);
    this.counted = -1;
  }

  private readonly forReading = new Map<string, Claim>();
  private readonly forWriting = new Map<string, Claim>();

  find(key: string, way: Way): Claim | null {
    const c = (isForWriting(way) ? this.forWriting : this.forReading).get(key);
    return c?.way === way ? c : null;
  }

  denies(key: string, way: Way): boolean {
    return ((isForWriting(way) ? this.forWriting : this.forReading).get(key)?.way ?? way) !== way;
  }

  use(key: string, way: Way, id: int): void {
    this.claim(key, way, id, 0);
    this.used.note(id + " " + key, Usage.Direct);
  }

  private useOf(c: Claim): Usage {
    return c.use.usage !== Usage.None ? c.use.usage : (c.useOfName?.usage ?? Usage.None);
  }

  private readonly told: int[] = [];

  /** Whether `toString` says something else than when this was asked last. What is stored only gets more until there is another twin. */
  hasNews(): boolean {
    let at = 0, isNew = false;
    const see = (n: int): void => {
      isNew ||= at === this.told.length || this.told[at] !== n;
      if (at === this.told.length) this.told.push(n);
      this.told[at++] = n;
    };
    for (const c of this.claims) for (const n of [c.serial, this.useOf(c), c.place, c.promise]) see(n);
    for (const l of this.inOrder) for (const n of [l.id, l.twin, l.stored.size, l.stage, l.field, l.bit, l.wanted]) see(n);
    see(this.final?.stage ?? 0);
    return isNew;
  }

  putUsedFirst(): void {
    const all = this.claims.splice(0);
    this.claims.push(...all.filter(c => this.useOf(c) !== Usage.None), ...all.filter(c => this.useOf(c) === Usage.None));
  }

  /** Where in its list it is, or -1. */
  placeOf(key: string, way: Way, id: int): int {
    if (this.counted !== this.used.count) this.count();
    const c = this.find(key, way);
    return c?.id === id ? c.index : -1;
  }

  /** How much had been used. */
  private counted = -1;

  private count(): void {
    const sizes = [0, 0, 0];
    this.counted = this.used.count;
    for (const c of this.claims) {
      const list = isNative(c.way) ? 0 : c.way === Way.Value ? 1 : c.way === Way.Method || c.way === Way.Getter || c.way === Way.Setter ? 2 : -1;
      c.index = list < 0 || this.useOf(c) === Usage.None ? -1 : sizes[list]++;
    }
  }

  /** For fitted objects. */
  placeInTable(key: string, way: Way, id: int): int {
    if (way === Way.Value) return this.placeFor("knownValues", this.ancestry + "\0" + key);
    return this.placeFor(isNative(way) ? "knownNatives" : "knownClosures", ["inherited", way, id, this.find(key, way)?.which ?? 0, key].join(" "));
  }

  enterClaims(): void {
    for (const c of this.claims) if (this.hasFitted && this.placeOf(c.key, c.way, c.id) >= 0) c.place = this.placeInTable(c.key, c.way, c.id);
    for (const c of this.claims) if (this.hasFitted && this.useOf(c) !== Usage.None) c.promise = FIRST_PROMISE + this.placeFor("promises", isForWriting(c.way) + this.ancestry + "\0" + c.key);
  }

  /** -1: nothing is claimed. */
  promiseOf(key: string, writes: boolean): int {
    return (writes ? this.forWriting : this.forReading).get(key)?.promise || -1;
  }

  toString(): string {
    const parts = [this.digest, this.inOrder[0].path];
    for (const c of this.claims) parts.push(String(c.way), String(c.id), String(this.useOf(c)), c.key, String(c.place), String(c.promise));
    parts.push("", String(this.inOrder[0].id), String(this.inOrder[0].stage), String(this.inOrder[0].bit), String(this.inOrder[0].wanted), String(this.final?.stage ?? 0));
    for (const l of this.inOrder.slice(1)) parts.push(String(l.id), String(l.parent!.index), String(l.flags), l.keys[l.keys.length - 1], String(l.twin), [...l.stored].join("\x06"), String(l.stage), String(l.field), String(l.bit), String(l.wanted));
    return parts.join("\0");
  }
}

function isFunction(a: Access): boolean {
  return a.way === Way.Method || a.way === Way.Getter || isNative(a.way) || a.way === Way.Value || a.way === Way.Setter;
}

export class Layout {
  id = 0;
  index = 0;
  readonly keys: string[];
  readonly flags: int;
  /** The properties that are watched on some object, the number for such objects and for those that have more properties than any layout, and what is assigned to without more ado in these. */
  readonly promised = new Set<string>();
  needsTwin = false;
  twin = 0;
  readonly stored = new Set<string>();
  /** What has been seen to become of it. */
  readonly next = new Set<Layout>();
  /** There are objects that are fitted, and objects that are not. */
  isFitted = false;
  isLoose = false;
  /** The last property may have an object from before the program was watched. */
  holdsOlder = false;
  usesOfOlder: number = 0;
  /** At places that meet many classes */
  usesInCrowds: number = 0;
  /** An object with room for this has not got along with it. */
  isLost = false;
  /** Or it would have had to get there. */
  readonly missed = new Set<Layout | null>();
  /** How many objects with this last stage have left their stage. */
  losses = 0;
  stage = 0;
  /** It is clear while the objects keep to their stages. */
  bit = 0;
  /** Of a last stage: it is clear while more such objects are wanted. */
  wanted = 0;
  /** How often the instructions have run that have seen it. */
  uses: number = 0;
  /** Of its last property. */
  usesOfLast: number = 0;
  /** Likewise, of those that compute the name. */
  computed: number = 0;
  /** An assignment with a computed name has led to it. */
  isAddedByName = false;
  hasComputedNames = false;
  /** Of the last property: the number of the field, the kinds of values, and the layouts of the ordinary objects among them. */
  field = 0;
  kinds = 0;
  readonly classes = new Set<int>();
  readonly holds = new Set<Layout | null>();

  constructor(
    readonly family: Family,
    readonly path: string,
    readonly parent: Layout | null,
  ) {
    const last = path.slice(path.lastIndexOf("\0") + 1);
    this.flags = parent === null ? 0 : last.charCodeAt(0) - 65;
    this.keys = parent === null ? [] : [...parent.keys, last.slice(1)];
    this.names = parent === null ? [] : [...parent.names, atom(last.slice(1))];
    this.allFlags = parent === null ? [] : [...parent.allFlags, this.flags];
  }

  private readonly names: Atom[];
  private readonly allFlags: int[];

  /** The program goes on using objects that it has made long ago. */
  endures = false;
  /** An earlier addition has left it so. */
  staysLoose = false;

  /** Which names it has may depend on the input. */
  isImprovised(): boolean {
    return !this.isFitted && (this.isAddedByName || this.hasComputedNames || this.parent?.isImprovised() === true);
  }

  mayBeLoose(): boolean {
    return this.isLoose || !this.isFitted;
  }

  slotOf(key: string): int {
    return this.names.indexOf(atom(key));
  }

  flagsAt(slot: int): int {
    return this.allFlags[slot];
  }

  /** What a profile says an instruction has found could be so. `adds`: the flags that it gives a new property. */
  allows(op: Op, key: string, way: Way, what: int, adds: int): boolean {
    const slot = this.slotOf(key), flags = slot < 0 ? 0 : this.flagsAt(slot);
    const isPrivate = op === Op.PrivateIn || (op >= Op.GetPrivate && op <= Op.AddPrivate), isPlain = key !== "" && fitsLine(key);
    if (!isPlain || isTag(key) !== isPrivate || (this.path.startsWith("!") && !namesSymbol(key) && isVirtualKey(keyOfString(key)))) return false;
    if (slot >= 0 && (way !== Way.Own || what !== slot)) return false;
    if (slot >= 0 && isRead(op)) return op === Op.PrivateIn || (op !== Op.GetSuperProp && (flags & P.Accessor) === 0);
    if (slot >= 0 && op === Op.InitProp) return flags === P.All;
    if (slot >= 0) return (op === Op.SetProp || op === Op.SetPrivate) && (flags & (P.Writable | P.Accessor)) === P.Writable;
    if (way === Way.Add) return !isRead(op) && op !== Op.SetPrivate && what === adds && this.keys.length < MOST_NAMED;
    if (isPrivate) return op === Op.PrivateIn && way === Way.Absent;
    return way === Way.Setter ? op === Op.SetProp : isRead(op) && way > Way.Own && way < Way.Other;
  }

  comesBefore(other: Layout): boolean {
    const common = Math.min(this.keys.length, other.keys.length);
    for (let i = 0; i < common; i++) if (this.names[i] !== other.names[i]) return this.keys[i] < other.keys[i];
    return this.keys.length !== other.keys.length ? this.keys.length === common : this.family.fromAbove < other.family.fromAbove;
  }

  grow(key: string, flags: int): Layout {
    const next = this.family.layout(this.path + "\0" + String.fromCharCode(65 + flags) + key);
    for (let l: Layout | null = this; l !== null; l = l.parent) l.next.add(next);
    return next;
  }
}

export class Access {
  constructor(
    readonly layout: Layout | null,
    readonly way: Way,
    /** The slot, or the number of the function. */
    readonly what: int,
    readonly next: Layout | null,
  ) {}
}

class Met {
  constructor(
    readonly id: int,
    readonly by: Access,
  ) {}
}

const NOBODY: Gc<int[]> = [];

export class Layouts {
  private readonly families = new Map<string, Family>();
  private byId: Layout[] = [];
  private readonly used = new Uses();

  constructor(private readonly placeFor: (table: string, name: string) => int) {}

  all(): Family[] {
    return [...this.families.values()];
  }

  /** The names that ancestries leave out. */
  readonly fickle = new Set<string>();
  private readonly byDigest = new Map<string, string>();

  /** What an earlier addition has fitted. */
  remember(ancestry: string): void {
    this.byDigest.set(digest(ancestry), ancestry);
  }

  /** It takes what profiles say: the digest for fitted objects, and the ancestry as it is now, in short and spelled out. */
  named(both: string): string {
    const [before, now, spelled] = both.split("\x04");
    return this.byDigest.get(before) ?? (spelled === "" ? now : ancestryFrom(spelled, this.fickle));
  }

  find(path: string, ancestry: string): Layout {
    const isSpecial = path.startsWith("!");
    let family = this.families.get(isSpecial + ancestry);
    if (family === undefined) this.families.set(isSpecial + ancestry, (family = new Family(ancestry, this.used, this.placeFor)));
    return family.layout(path);
  }

  /** The numbers up to here belong to earlier generations. */
  first = 0;

  last(): int {
    return this.first + this.byId.length;
  }

  private numbered(id: int): Layout {
    return this.byId[id - 1 - this.first];
  }

  /** Those that start with the same properties get numbers that follow each other. */
  number(expectsOthers: boolean): void {
    // An object that is watched may get more properties.
    for (const f of this.families.values()) for (const l of f.inOrder) l.parent?.promised.forEach(key => void l.promised.add(key));
    const all = [...this.families.values()].flatMap(f => f.inOrder.filter(l => l.id === 0));
    all.sort((a, b) => (a.comesBefore(b) ? -1 : 1));
    for (const l of all) {
      l.id = this.first + this.byId.push(l);
      l.needsTwin ||= expectsOthers && l.keys.length > 0 && (l.isLoose || !l.isFitted);
      if (l.needsTwin || l.promised.size > 0) l.twin = this.first + this.byId.push(l);
    }
    for (const l of this.byId.slice()) {
      if (l.twin === 0 ? !l.needsTwin && l.promised.size === 0 : ![...l.stored].some(key => l.promised.has(key))) continue;
      l.twin = this.first + this.byId.push(l);
      l.stored.clear();
    }
  }

  private readonly storedByTable = new Set<string>();

  /** The plans are made. The places of what is inherited stay, whatever else is used later. */
  conclude(): void {
    for (const l of this.byId) if (l.twin !== 0) for (const key of l.keys) if (this.storedByTable.has(key) && !l.promised.has(key)) l.stored.add(key);
    for (const f of this.families.values()) f.putUsedFirst();
  }

  /** Those of which there is something new to say. */
  news(): string[] {
    const all: string[] = [];
    for (const f of this.families.values()) {
      if (!f.hasNews()) continue;
      all.push(f.toString());
      this.byDigest.set(f.digest, f.ancestry);
    }
    return all;
  }

  private agrees(id: int, key: string, a: Access, stores: boolean): boolean {
    const l = this.numbered(id);
    if (id !== l.id && stores && (a.way === Way.Add || l.promised.has(key))) return false;
    if (a.way === Way.Own) return l.slotOf(key) === a.what && l.flagsAt(a.what) === a.layout!.flagsAt(a.what);
    if (a.way === Way.Add || l.slotOf(key) >= 0) return l === a.layout;
    if (a.way === Way.Absent) return isTag(key) || l.family.find(key, a.way) !== null;
    return l.family.placeOf(key, a.way, a.what) === a.layout!.family.placeOf(key, a.way, a.what);
  }

  /** Another claim on the key may have come first. */
  isKnown(key: string, a: Access): boolean {
    return a.layout !== null && (isFunction(a) ? a.layout.family.placeOf(key, a.way, a.what) >= 0 : a.way === Way.Own || !a.layout.family.denies(key, a.way));
  }

  plan(key: string, seen: Access[], stores: boolean, isByShape: boolean): int[] {
    const usual = seen.filter(a => this.isKnown(key, a) && (isByShape || a.layout!.mayBeLoose())).map(a => new Met(a.layout!.id, a));
    const apart = usual.filter(m => m.by.layout!.twin > m.id + 1 && this.agrees(m.by.layout!.twin, key, m.by, stores)).map(m => new Met(m.by.layout!.twin, m.by));
    const known = [...usual, ...apart].sort((a, b) => a.id - b.id);
    const plan: int[] = [];
    for (let i = 0; i < known.length; ) {
      const a = known[i].by;
      const low = known[i].id;
      if (plan.length > 0 && low <= plan[plan.length - Plan.Size + Plan.High]) {
        i++;
        continue;
      }
      let high = low;
      let reach = low;
      for (i++; i < known.length; i++) {
        const goal = known[i].id;
        while (reach < goal && this.agrees(reach + 1, key, a, stores)) reach++;
        if (reach < goal) break;
        high = goal;
      }
      const last = this.numbered(high);
      while (reach < this.last() && this.agrees(reach + 1, key, a, stores)) {
        const l = this.numbered(++reach);
        if (l.family === last.family && l.path.startsWith(last.path + "\0")) high = Math.max(high, Math.min(l.id, reach));
      }
      if (this.numbered(high).twin === high + 1 && this.agrees(high + 1, key, a, stores)) high++;
      const covered = this.byId.slice(low - 1 - this.first, high - this.first);
      if (stores) covered.forEach((l, k) => void (l.twin === low + k && l.stored.add(key)));
      const count = covered.reduce<int>((least, l) => Math.min(least, l.keys.length), MOST_NAMED);
      const at = isFunction(a) ? a.layout!.family.placeOf(key, a.way, a.what) : a.way === Way.Add ? count : a.what;
      plan.push(low, high, a.way, at, isFunction(a) ? a.what : a.way === Way.Add ? a.next!.id : count, a.next?.index ?? 0);
    }
    return plan;
  }

  /** All the methods or getters of this name can be found by `table`. */
  list(key: string, stores: boolean): void {
    if (stores) this.storedByTable.add(key);
    this.used.note(" " + key, Usage.Listed);
  }

  /** `Cache.table`, from the first layout on. */
  /** Places in `byId`, by family and by the name of a property. */
  private readonly members = new Map<Family, Gc<int[]>>();
  private readonly owners = new Map<string, Gc<int[]>>();
  private indexed = 0;

  private index(i: int): void {
    const l = this.byId[i];
    if (l.path.startsWith("!")) return;
    if (!this.members.has(l.family)) this.members.set(l.family, []);
    this.members.get(l.family)!.push(i);
    for (const key of l.keys) {
      if (!this.owners.has(key)) this.owners.set(key, []);
      this.owners.get(key)!.push(i);
    }
  }

  /** No family has a method of that name, so that the table is free for getters. */
  isOnlyGot(key: string): boolean {
    const all = [...this.families.values()], name = atom(key);
    return all.every(it => it.find(name, Way.Method) === null) && all.some(it => it.find(name, Way.Getter) !== null);
  }

  table(key: string, stores: boolean): string {
    const units = new Uint8Array(this.byId.length);
    const name = atom(key), way = this.isOnlyGot(key) ? Way.Getter : Way.Method;
    for (; this.indexed < units.length; this.indexed++) this.index(this.indexed);
    for (const [family, members] of stores ? [] : [...this.members]) {
      const place = family.placeOf(name, way, family.find(name, way)?.id ?? -1);
      if (place >= 0 && place < 256 - LISTED) for (const i of members) units[i] = LISTED + place;
    }
    for (const i of this.owners.get(name) ?? NOBODY) {
      const l = this.byId[i], slot = l.slotOf(name);
      const fits = stores ? (l.flagsAt(slot) & P.Writable) !== 0 && (this.first + i + 1 === l.id || !l.promised.has(name)) : (l.flagsAt(slot) & P.Accessor) === 0;
      units[i] = fits && slot + 1 < LISTED ? slot + 1 : 0;
    }
    return latin1(units);
  }

  toString(): string {
    return [[...this.fickle].join("\0"), ...[...this.families.values()].map(f => f.toString())].join("\n");
  }

  /** The lines of the families, by path and ancestry, and by stage. Then the paths by themselves. */
  directory(): string {
    const names: string[] = [], lines: int[] = [];
    [...this.families.values()].forEach((f, i) => {
      for (const l of f.inOrder) names.push(l.path + "\n" + f.digest);
      for (const l of f.inOrder) if (l.stage !== 0) names.push(nameOfStage(l.stage));
      while (lines.length < names.length) lines.push(i + 1);
    });
    for (const path of new Set<string>([...this.families.values()].flatMap(f => f.inOrder.map(l => l.path)))) names.push(path);
    while (lines.length < names.length) lines.push(0);
    return directoryOf(names, lines);
  }
}
