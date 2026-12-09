"use dough";
import { MOST_GUESSES } from "./index.ts";
import { Program } from "../compiler/program.ts";
import { FIRST_DECLARED, Range, Stages } from "../compiler/stages.ts";
import { ClassInfo, Field, TK, Type } from "../compiler/types.ts";
import { Access, Family, Layout, Layouts } from "./aot-layouts.ts";
import { defines, isRead, isTag, Op, P, Plan, Nothing, Way } from "./index.ts";

const MOST_FIELDS = 500;
const MANY_BIRTHS = 1000;
/** The fields that an object has room for and may not get. */
const MOST_SHARED = 54;
const MOST_GATHERED = 1024;
const MOST_UNUSED = 6;
const MANY_LOSSES = 100;
export const ORDINARY = 1 << 6;
export const FITTED = 1 << 14;
const UNITS = (1 << 3) | (1 << 4);

type Held = (p: Program, kinds: int, classes: int[]) => Type;

/** An instruction that makes objects. */
export class Site {
  readonly reached = new Set<Layout>();
  hasLeft = false;
  /** There is no profile of the function. */
  isUnknown = false;
  readonly left = new Set<Family>();
  isLiteral = false;
  count: number = 0;
  /** It makes objects time and again. */
  isRenewed = false;
  /** It has not been run lately. */
  isDormant = false;
  /** By family. */
  readonly batches = new Map<Family, Batch>();

  isFitted = false;
  /** Null unless all its objects are alike. */
  final: Layout | null = null;

  constructor(readonly name: string) {}

  renew(): void {
    this.isRenewed = true;
  }
}

/** Objects that get the same class. */
/** Where fitted objects have a property, the most frequent first. */
export class NamePlan {
  constructor(
    readonly cases: int[],
    readonly steps: int[],
    /** Others do not have it. */
    readonly isComplete: boolean,
  ) {}
}

class Batch {
  /** With all that leads to them. */
  readonly reached = new Set<Layout>();
  isFitted = true;
  whyNot = "";
  count: number = 0;
  isRenewed = false;
  isDormant = true;

  require(holds: boolean, whyNot: string): void {
    if (this.isFitted && !holds) this.whyNot = whyNot;
    this.isFitted &&= holds;
  }

  add(l: Layout): void {
    for (let at: Layout | null = l; at !== null; at = at.parent) this.reached.add(at);
  }

  last(): Layout {
    const all = [...this.reached];
    return all.reduce<Layout>((a, b) => (b.keys.length > a.keys.length ? b : a), all[0]);
  }

  branches(): boolean {
    return this.reached.size > this.last().keys.length + 1;
  }
}

/** The layouts whose last property is the same field. */
class Node {
  readonly members: Layout[] = [];
  readonly below: Node[] = [];
  /** The nodes with the same parent that an object may as well get to. With all that follow, they have one class. */
  rivals: Gc<Node[]> = [this];
  cls = -1;

  all(): Node[] {
    return [this, ...this.below.flatMap(n => n.all())];
  }

  /** The key and the flags. */
  property(): string {
    return this.members[0].path.slice(this.members[0].path.lastIndexOf("\0"));
  }
}

class Maker {
  readonly stages: Stages;
  readonly classes: ClassInfo[];

  constructor(
    p: Program,
    readonly layouts: Layouts,
    readonly typeHeld: Held,
  ) {
    this.stages = p.stages = new Stages(p);
    this.classes = [this.stages.root];
    this.stages.begin(this.stages.root);
  }
}

/** Of ordinary objects with these layouts, or with any. */
/** Of how many classes it takes to expect others. */
export const strangers = { from: Infinity };

export function areMany(layouts: (Layout | null)[]): boolean {
  return layouts.length >= strangers.from && new Set<Family | null>(layouts.map(l => l?.family ?? null)).size >= strangers.from;
}

export function kindsOf(layouts: (Layout | null)[]): int {
  return layouts.reduce<int>((all, l) => all | (l === null || l.isFitted ? FITTED : 0) | (l === null || l.mayBeLoose() ? ORDINARY : 0), layouts.length === 0 ? ORDINARY | FITTED : areMany(layouts) ? ORDINARY : 0);
}

export function upTo(l: Layout, count: int): Layout {
  let at = l;
  while (at.keys.length > count) at = at.parent!;
  return at;
}

export class Fitting {
  private readonly byName = new Map<string, Site>();
  private readonly sites: Site[] = [];
  /** How the classes are made. The additions that follow have to make the same. */
  readonly journal: string[] = [];
  /** From stage 1 on. */
  readonly byStage: Layout[] = [];
  private readonly byKey = new Map<string, Gc<Layout[]>>();
  /** The objects of an instruction have to be used so often. */
  least: number = 0;
  /** A field has to be used so often to get a type that the next run may not keep to. */
  leastForTypes: number = 0;
  /** What assignments that have not been seen at work put into properties of that name. `ORDINARY`: there is no telling. */
  readonly unseen = new Map<string, int>();
  private readonly leaders = new Map<Layout, Layout>();

  site(name: string): Site {
    let known = this.byName.get(name);
    if (known === undefined) {
      this.byName.set(name, (known = new Site(name)));
      this.sites.push(known);
    }
    return known;
  }

  /** For tests. */
  lie(families: Family[], seed: int): void {
    let state = Math.imul(seed, 104729);
    const below = (n: int): int => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 8) % n;
    const all = families.flatMap(f => f.inOrder.slice());
    for (const f of families) f.isSeveral &&= below(2) === 0;
    for (const l of all) {
      l.isLoose &&= below(2) === 0;
      if (below(4) === 0) l.kinds = (1 << below(9)) | (below(2) === 0 ? 0 : 8 << below(2));
      if (below(4) === 0) l.holds.clear();
      if (below(8) === 0 || l.holds.size === 0) l.holds.add(all[below(all.length)]);
    }
    for (const s of this.sites) {
      s.hasLeft &&= below(2) === 0;
      for (const l of [...s.reached]) if (s.reached.size > 1 && below(6) === 0) s.reached.delete(l);
    }
  }

  private leaderOf(l: Layout): Layout {
    const up = this.leaders.get(l);
    if (up === undefined) return l;
    const leader = this.leaderOf(up);
    this.leaders.set(l, leader);
    return leader;
  }

  private unite(a: Layout, b: Layout): void {
    for (let x = a, y = b; x.parent !== null && this.leaderOf(x) !== this.leaderOf(y); x = x.parent, y = y.parent!) this.leaders.set(this.leaderOf(x), this.leaderOf(y));
  }

  private readonly batches: Batch[] = [];

  private familyOfLiterals(): Family | undefined {
    return this.sites.filter(s => s.isLiteral).flatMap(s => [...s.reached]).at(0)?.family;
  }

  private divide(): void {
    const shared = new Map<Family, Batch>();
    const literals = this.familyOfLiterals();
    this.batches.length = 0;
    for (const site of this.sites.filter(s => !s.isFitted)) {
      site.batches.clear();
      const isMixed = !site.hasLeft && !site.isUnknown && new Set<Family>([...site.reached].map(l => l.family)).size > 1;
      for (const l of site.reached) {
        let batch = site.batches.get(l.family) ?? (isMixed ? shared.get(l.family) : undefined);
        if (batch === undefined) this.batches.push((batch = new Batch()));
        if (isMixed) shared.set(l.family, batch);
        if (!site.batches.has(l.family)) batch.count += site.count;
        batch.isRenewed ||= site.isRenewed;
        batch.isDormant &&= !site.isLiteral && l.family.begun >= MANY_BIRTHS ? l.family.isDormant : site.isDormant;
        site.batches.set(l.family, batch);
        batch.add(l);
        batch.require(!site.hasLeft && !site.left.has(l.family), "left");
        batch.require(!site.isUnknown, "unknown");
        batch.require(!l.family.isSeveral, "several");
        batch.require(this.leastForTypes === 0 || !site.isLiteral || !l.isAddedByName, "by name");
        batch.require(!l.path.startsWith("!") && !(site.isLiteral && l.keys.some(key => isTag(key))), "special");
      }
    }
    for (const b of this.batches) {
      for (let size = 0; size < b.reached.size; ) {
        size = b.reached.size;
        b.require(!b.last().isLost && !b.last().missed.has(null), "lost");
        for (const l of b.last().missed) if (l !== null) b.add(l);
      }
      b.require(b.last().keys.length <= MOST_FIELDS, "large");
      b.require(b.count >= MANY_BIRTHS || ![...b.reached].some(l => l.endures), "old");
      b.require([...b.reached].reduce<number>((sum, l) => sum + this.mostlyOlder * l.uses - l.usesOfOlder, 0) >= 0, "older");
      b.require([...b.reached].reduce<number>((sum, l) => sum + l.uses - 2 * l.usesInCrowds, 0) >= 0, "crowded");
      b.require(b.count < MANY_BIRTHS || !b.isDormant, "dormant");
      b.require(this.leastForTypes === 0 || b.last().keys.length > 0 || b.last().family !== literals, "empty");
      b.require([...b.reached].reduce<number>((sum, l) => sum + (l.parent === null && b.reached.size > 1 ? 0 : l.uses), b.count) >= this.least, "rare");
    }
    for (const b of this.batches) b.require([...b.reached].reduce<number>((sum, l) => sum + (l.parent === null ? 0 : l.uses - 2 * l.computed), b.count) >= 0, "computed");
    let room = FIRST_DECLARED - 1 - this.byStage.length;
    for (const b of this.batches) b.require((room -= b.isFitted ? b.reached.size : 0) >= 0, "no room");
    this.shared = [...shared.values()];
  }

  private shared: Batch[] = [];

  /** False if some have to do without. */
  private findRivals(root: Node): boolean {
    const nodes = new Map<Layout, Node>();
    for (const node of root.all()) for (const l of node.members) nodes.set(l, node);
    const branching = this.batches.filter(b => b.isFitted && b.branches());
    for (const b of branching) {
      const first = new Map<Layout, Node>();
      for (const l of b.reached) {
        if (l.parent === null) continue;
        const one = first.get(l.parent)?.rivals ?? nodes.get(l)!.rivals;
        const other = nodes.get(l)!.rivals;
        first.set(l.parent, nodes.get(l)!);
        if (one === other) continue;
        for (const node of other) one.push(node);
        for (const node of one) node.rivals = one;
      }
    }
    let isFine = true;
    const visit = (node: Node): void => {
      for (const next of node.below) {
        if (next.rivals.length === 1) visit(next);
        if (next.rivals.length === 1 || next.rivals[0] !== next) continue;
        const inside = new Set<Node>(next.rivals.flatMap(n => n.all()));
        const isInside = (l: Layout): boolean => nodes.has(l) && inside.has(nodes.get(l)!);
        const shared = new Set<string>([...inside].map(n => n.property())).size;
        const size = next.members[0].keys.length - 1 + shared;
        const affected = this.batches.filter(b => b.isFitted && isInside(b.last()));
        const wasted = affected.reduce<number>((sum, b) => sum + b.count * (size - b.last().keys.length), 0);
        if (size <= MOST_FIELDS && shared <= MOST_SHARED && wasted <= MOST_UNUSED * affected.reduce<number>((sum, b) => sum + (b.branches() ? b.count : 0), 0)) continue;
        isFine = false;
        for (const b of branching) b.require(![...b.reached].some(isInside), "rivals at " + next.members[0].keys.join() + " need " + size);
      }
    };
    visit(root);
    return isFine;
  }

  private share(seen: Access[]): void {
    const steps = seen.map(a => (a.layout?.isFitted !== true ? null : a.way === Way.Own ? upTo(a.layout, a.what + 1) : a.way === Way.Add && a.next!.isFitted ? a.next : null));
    const byPath = new Map<string, Layout>();
    for (const step of steps) {
      if (step === null || step.stage !== 0) continue;
      const first = byPath.get(step.path);
      if (first === undefined) byPath.set(step.path, step);
      else this.unite(step, first);
    }
  }

  private tree(families: Family[]): Node {
    const root = new Node();
    const nodes = new Map<Layout, Node>();
    for (const l of families.flatMap(f => f.inOrder.filter(each => each.isFitted && each.stage === 0))) {
      let node = l.parent === null ? root : nodes.get(this.leaderOf(l));
      if (node === undefined) {
        nodes.set(this.leaderOf(l), (node = new Node()));
        (l.parent!.parent === null ? root : nodes.get(this.leaderOf(l.parent!))!).below.push(node);
      }
      node.members.push(l);
    }
    return root;
  }

  private number(m: Maker, node: Node, cls: int, isShared: boolean): void {
    const descent = (l: Layout): string => l.family.ancestry.split(" ").reverse().join();
    const before = (a: Layout, b: Layout): int => (descent(a) < descent(b) ? -1 : 1);
    node.cls = cls;
    for (const l of node.members.sort(before)) this.enter(m, ["s", cls, l.parent?.stage ?? 0, l.parent === null ? l.family.ancestry : l.path].join(" "));
    for (const next of node.below) next.members.sort(before);
    for (const next of node.below.sort((a, b) => before(a.members[0], b.members[0]))) {
      if (next.cls >= 0) continue;
      const own = isShared ? cls : m.classes.length;
      if (!isShared) this.enter(m, ["c", cls, 0, next.members[0].keys.at(-1)!].join(" "));
      for (const rival of next.rivals.slice()) this.number(m, rival, own, isShared || next.rivals.length > 1);
      if (!isShared) this.enter(m, "e " + own);
    }
  }

  /** A letter, two numbers, and the rest. */
  private enter(m: Maker, line: string): void {
    this.journal.push(line);
    const parts = line.split(" ");
    const [a, b] = [Number(parts[1]) | 0, Number(parts.at(2)) | 0];
    const rest = parts.slice(3).join(" ");
    const stages = m.stages;
    if (line[0] === "c") stages.begin(m.classes[m.classes.push(stages.below(m.classes[a], rest)) - 1]);
    if (line[0] === "e") stages.end(m.classes[a]);
    if (line[0] === "m") stages.makes(a);
    if (line[0] === "o") stages.keepOpen(a);
    if (line[0] === "r") stages.reaches(a, b);
    if (line[0] === "f") this.byStage[a - 1].family.final = this.byStage[a - 1];
    if (line[0] === "a") this.addField(m, a, b, parts[3] === "" ? [] : parts[3].split(",").map<int>(n => 0 + (Number(n) as int)), parts.slice(4).map<int>(n => Number(n) | 0));
    if (line[0] === "b") {
      this.site(rest).isFitted = true;
      this.site(rest).final = a === 0 ? null : this.byStage[a - 1];
    }
    if (line[0] !== "s") return;
    const l = b === 0 ? (this.roots.get(stages.nodes.length) ?? m.layouts.find("", rest)) : this.byStage[b - 1].family.layout(rest);
    if (l.stage !== 0) throw new Error("Families that were apart cannot be told apart any more");
    l.isFitted = true;
    l.stage = stages.stage(m.classes[a], b);
    this.byStage.push(l);
    for (const key of l.keys) {
      if (!this.byKey.has(key)) this.byKey.set(key, []);
      this.byKey.get(key)!.push(l);
    }
  }

  /** By stage: what a program has found them to be. */
  readonly roots = new Map<int, Layout>();

  /** After the range of what it holds come the stages that add it. */
  private addField(m: Maker, kinds: int, units: int, classes: int[], rest: int[]): void {
    const ts = m.stages.p.types;
    const range = rest[0] === 0 ? null : new Range(rest[0], rest[1]);
    const main = range !== null ? m.stages.roomIn(range).type! : m.typeHeld(m.stages.p, kinds, classes);
    const type = units === 0 ? main : ts.union([main, ...[ts.undef, ts.nul].filter((_, i) => (units & (8 << i)) !== 0)]);
    const field = m.stages.add(m.stages.nodes[rest[2]], type, range);
    for (const stage of rest.slice(2)) this.byStage[stage - 1].field = m.stages.added[stage] = field;
    this.named.set(m.stages.fields[field], this.byStage[rest[2] - 1].keys.at(-1)!);
  }

  /** The stages of objects with these layouts, if all are fitted. */
  rangeOf(stages: Stages, layouts: (Layout | null)[]): Range | null {
    if (layouts.length === 0 || !layouts.every(l => l !== null && l.isFitted && !l.mayBeLoose())) return null;
    return stages.closed(Math.min(...layouts.map(l => l!.stage)) | 0, Math.max(...layouts.map(l => l!.stage)) | 0);
  }

  /** Where most of what starts from the root is found. */
  instancesOf(root: Layout | null): Range | null {
    if (root?.isFitted !== true) return null;
    const all = root.family.inOrder.filter(l => l.isFitted);
    let low = all.reduce<Layout>((a, b) => (b.uses > a.uses ? b : a), root).stage;
    let high = low;
    while (low > 1 && this.byStage[low - 2].family === root.family) low--;
    while (this.byStage.at(high)?.family === root.family) high++;
    return new Range(low, high);
  }

  /** The first of these stages that has been met. */
  firstMet(range: Range, met: (Layout | null)[]): int {
    const first = met.reduce<int>((least, l) => (l?.isFitted === true && l.stage >= range.low ? Math.min(least, l.stage) : least), range.high + 1);
    return first > range.high ? range.low : first;
  }

  private unitInherited(f: Family, key: string): Nothing {
    const claim = f.claims.find(c => c.key === key && (c.way === Way.Absent || c.way === Way.Value));
    return claim === undefined ? Nothing.No : claim.way === Way.Absent ? Nothing.Undefined : (claim.id as Nothing);
  }

  private declare(m: Maker, root: Node): void {
    const byField = new Map<string, Gc<Layout[]>>();
    for (const node of root.all().slice(1)) {
      const name = node.cls + node.property();
      if (!byField.has(name)) byField.set(name, []);
      byField.get(name)!.push(...node.members);
    }
    for (const members of byField.values()) {
      const unseen = this.unseen.get(members[0].keys.at(-1)!) ?? 0;
      const seen = members.reduce<int>((all, l) => all | l.kinds | [0, 8, 16][this.unitInherited(l.family, l.keys.at(-1)!)], unseen & ~ORDINARY);
      const holds = members.flatMap(l => [...l.holds]);
      const classes = [...new Set<int>(members.flatMap(l => [...l.classes]))];
      const isVaried = holds.some(l => l === null || !holds.every(other => other !== null && upTo(l, other.keys.length) === upTo(other, l.keys.length)));
      const isGuessed = this.hasGaps && members.some(l => !this.seenAdded.has(l) && !l.isAddedByName);
      const isRisky = isGuessed || (unseen & seen & ORDINARY) !== 0 || members.reduce<number>((sum, l) => sum + l.usesOfLast, 0) < this.leastForTypes * (isVaried ? 20 : 1);
      const mayBeOld = this.isLate || (this.findsOld && members.some(l => l.holdsOlder));
      const range = (seen & ~UNITS) === ORDINARY && classes.length === 0 && !isRisky && !mayBeOld && !areMany(holds) ? this.rangeOf(m.stages, holds) : null;
      const others = (seen & ~(UNITS | ORDINARY)) | ((seen & ORDINARY) === 0 ? 0 : kindsOf(mayBeOld ? [] : holds));
      const main = m.typeHeld(m.stages.p, others, classes);
      const isCell = main.kind === TK.Class || main.kind === TK.Str;
      const isAny = isRisky || (members[0].flags & P.Accessor) !== 0 || (!isCell && members.some(l => ((l.kinds | unseen) & UNITS) !== 0));
      this.enter(m, ["a", isAny ? 0 : others, isCell && !isAny ? seen & UNITS : 0, isAny ? "" : classes.join(), range?.low ?? 0, range?.high ?? 0, ...members.map(l => l.stage)].join(" "));
    }
  }

  private readonly named = new Map<Field, string>();

  private maker: Maker | null = null;
  /** The program is running, and has objects that are not fitted. */
  isLate = false;
  /** The same, and nobody has said which. */
  findsOld = false;
  /** The profiles tell where they have been met. */
  knowsOld = false;
  /** Of the uses. To be ready for both kinds of objects costs more than it gains then. */
  mostlyOlder: number = 0.8;
  /** The profiles have gaps. One object that leaves its stage is not to spoil the copies for all others. */
  isWary = false;
  /** Who has only watched now and then may know what a property has come to hold, and not what it held at first. */
  hasGaps = false;
  private readonly seenAdded = new Set<Layout | null>();
  /** There may be more stages later. */
  mayGrow = false;

  /** It can be done again for what `isRipe` has turned down. The layouts that have become fitted. */
  plan(p: Program, layouts: Layouts, accesses: Gc<Access[]>[], typeHeld: Held, isRipe: (l: Layout, isRare: boolean) => boolean): Layout[] {
    const families = layouts.all();
    const before = this.byStage.length;
    for (const seen of this.hasGaps ? accesses : []) for (const a of seen) if (a.way === Way.Add) this.seenAdded.add(a.next);
    this.divide();
    for (const b of this.batches) b.require([...b.reached].every(l => !l.staysLoose && (l.stage === 0 || this.open.has(l))), "late");
    this.waiting.clear();
    for (const b of this.batches.filter(each => each.isFitted)) {
      b.require([...b.reached].every(l => isRipe(l, b.count < MANY_BIRTHS && !b.isRenewed)), "not now");
    }
    const pending = this.batches.filter(b => b.whyNot === "not now" || (b.whyNot === "unknown" && this.mayLearn));
    for (const b of pending) for (const l of b.reached) if (l.parent !== null) this.waiting.add(l);
    const uses = (some: Batch[]): number => some.reduce<number>((sum, b) => [...b.reached].reduce<number>((part, l) => part + (l.parent === null ? 0 : l.uses), sum), 0);
    if (!this.batches.some(b => b.isFitted) || 20 * uses(pending) > uses(this.batches.filter(b => b.isFitted))) return [];
    let root = new Node();
    do {
      for (const l of families.flatMap(f => f.inOrder.slice())) if (l.isFitted !== (l.stage !== 0)) l.isFitted = !l.isFitted;
      for (const b of this.batches) if (b.isFitted) for (const l of b.reached) l.isFitted = true;
      this.leaders.clear();
      for (const seen of accesses) this.share(seen);
      root = this.tree(families);
    } while (!this.findRivals(root));
    if (root.members.length + root.below.length === 0) return [];
    for (const b of this.batches) for (const l of b.reached) if ((this.findsOld && !this.knowsOld) || (!b.isFitted && (l.isFitted || !this.isLate))) l.isLoose = true;
    const isFirst = this.maker === null;
    const m = (this.maker ??= new Maker(p, layouts, typeHeld));
    if (!isFirst) m.stages.reopen();
    this.number(m, root, 0, false);
    if (isFirst) this.enter(m, "e 0");
    for (const s of this.isLate ? this.sites.filter(each => each.isLiteral) : []) {
      const start = [...s.reached].map(l => upTo(l, 0)).find(l => l.stage > before && !this.open.has(l));
      if (start !== undefined) this.enter(m, "o " + start.stage);
      if (start !== undefined) this.open.add(start);
    }
    const fitted = this.batches.filter(b => b.isFitted);
    for (const line of new Set<string>(fitted.map(b => "m " + b.last().stage))) this.enter(m, line);
    for (const line of new Set<string>(fitted.filter(b => b.branches()).flatMap(b => [...b.reached].map(l => "r " + b.last().stage + " " + l.stage)))) this.enter(m, line);
    for (const b of this.shared) if (b.isFitted) this.enter(m, "f " + b.last().stage);
    for (const s of this.sites.filter(each => !each.isFitted)) {
      const all = [...s.batches.values()];
      if (all.some(b => b.isFitted)) this.enter(m, ["b", all.length === 1 ? all[0].last().stage : 0, 0, s.name].join(" "));
    }
    this.declare(m, root);
    m.stages.seal();
    return this.byStage.slice(before);
  }

  /** There may soon be profiles of the functions that make the objects. */
  mayLearn = false;

  hasDormant(): boolean {
    return this.batches.some(b => b.whyNot === "dormant");
  }

  private readonly open = new Set<Layout>();
  readonly waiting = new Set<Layout | null>();

  /** Of the instructions that have been found to make objects, some can do with the classes that there are, and some cannot any more. */
  review(): Site[] {
    const stages = this.maker?.stages;
    const changed: Site[] = [];
    for (const s of this.sites) {
      const reached = [...s.reached];
      const last = reached.reduce<Layout | null>((a, b) => (a === null || b.keys.length > a.keys.length ? b : a), null);
      if (s.isFitted && (s.final?.losses ?? 0) >= Math.min(MANY_LOSSES, 3 + s.count / 4)) {
        s.isFitted = false;
        s.hasLeft = true;
        s.final = null;
        changed.push(s);
      } else if (!s.isFitted && !s.hasLeft && !s.isUnknown && last !== null && stages?.finals.has(last.stage) === true && reached.every(l => upTo(last, l.keys.length) === l)) {
        s.isFitted = true;
        s.final = last;
        changed.push(s);
      }
    }
    return changed;
  }

  /** The fitted layouts that have turned out to have other objects as well. */
  loosen(): Layout[] {
    const found = new Set<Layout>();
    for (const s of this.sites) for (const each of s.isFitted ? [] : [...s.reached]) for (let l: Layout | null = each; l !== null; l = l.parent) if (l.isFitted && !l.isLoose) found.add(l);
    for (const l of found) l.isLoose = true;
    return [...found];
  }

  /** There are objects of these classes already. */
  repeat(p: Program, layouts: Layouts, journal: string, typeHeld: Held): void {
    const m = new Maker(p, layouts, typeHeld);
    for (const line of journal.split("\n")) this.enter(m, line);
    m.stages.seal();
    for (const s of this.sites) {
      s.isFitted &&= (s.final?.losses ?? 0) < MANY_LOSSES;
      if (!s.isFitted) s.final = null;
      for (const each of s.reached) for (let l = s.final === null && (!s.isFitted || each.family.final === null) ? each : null; l !== null; l = l.parent) l.isLoose = true;
    }
  }

  giveBits(stages: Stages, mayBeGivenUp: boolean, bitFor: (name: string) => int): void {
    this.stages = stages;
    const literals = this.familyOfLiterals();
    const group = (l: Layout): string => (l.family === literals && l.parent !== null ? upTo(l, 1).path : l.family.ancestry);
    const broken = new Set<string>(this.byStage.filter(l => l.losses > 0 && this.roots.size > 0).map(group));
    for (const l of this.byStage) l.family.hasFitted = true;
    for (const l of this.byStage) l.bit = stages.bits[l.stage] = this.isLate || this.isWary || broken.has(group(l)) ? 0 : bitFor("stays " + group(l));
    for (const l of this.byStage) l.wanted = !mayBeGivenUp || !stages.finals.has(l.stage) ? 0 : bitFor("is wanted " + l.family.ancestry + "\0" + l.path);
  }

  describe(stages: Stages): string {
    const lines = this.sites.map(s => (s.hasLeft ? "left " : "") + s.count + " " + [...s.batches].map(([f, b]) => (b.isFitted ? "fitted " : "loose (" + b.whyNot + ") ") + [...s.reached].filter(l => l.family === f).map(l => l.keys.at(-1) ?? "^").join()).join("; "));
    for (const l of this.byStage) lines.push(l.stage + (l.isLoose ? " (and loose) " : " ") + l.keys.join() + ": " + (l.field === 0 ? "" : l.field + " " + stages.testFor(stages.fields[l.field]).toString()));
    return lines.join("\n");
  }

  private agrees(stage: int, key: string, a: Access): boolean {
    const l = this.byStage.at(stage - 1);
    if (stage < 1 || l === undefined || l.keys.includes(key)) return false;
    if (a.way === Way.Absent) return isTag(key) || l.family.claims.some(c => c.key === key && c.way === a.way);
    return l.family.placeOf(key, a.way, a.what) >= 0 && l.family.placeInTable(key, a.way, a.what) === a.layout!.family.placeInTable(key, a.way, a.what);
  }

  private fieldFor(l: Layout, key: string): int {
    const slot = l.keys.indexOf(key);
    return slot < 0 ? 0 : upTo(l, slot + 1).field;
  }

  /** The field from which what `l` inherits can be read, or 0. */
  private unsetField(stages: Stages, l: Layout, key: string): int {
    const unit = l.keys.includes(key) ? Nothing.No : this.unitInherited(l.family, key);
    const f = unit === Nothing.No ? undefined : stages.goals[l.stage].fields.find(each => this.named.get(each) === key);
    return f !== undefined && stages.unsetOf(f)?.kind === (unit === Nothing.Null ? TK.Null : TK.Undef) ? stages.fields.indexOf(f) : 0;
  }

  private stages: Stages | null = null;

  planFor(key: string, writes: boolean): NamePlan {
    const having = this.byKey.get(key)?.slice() ?? [];
    const usable = having.filter(l => (upTo(l, l.keys.indexOf(key) + 1).flags & (P.Writable | P.Accessor)) === P.Writable);
    const seen = usable.map(l => new Access(l, Way.Own, l.keys.indexOf(key), null));
    for (const l of usable) if (writes && l.isAddedByName && l.keys.at(-1) === key) seen.push(new Access(l.parent, Way.Add, P.All, l));
    const weight = (a: Access): number => a.layout!.uses + a.layout!.computed;
    const steps: int[] = [0];
    const cases = this.stages === null ? [] : this.cases(this.stages, key, seen.sort((a, b) => weight(b) - weight(a)), writes ? Op.SetProp : Op.GetPrivate, steps);
    return new NamePlan(cases.slice(0, 255 * Plan.Size), steps, !this.isLate && !this.mayGrow && usable.length === having.length && cases.length <= MOST_GUESSES * Plan.Size);
  }

  /** Of many cases, those that come to the same field become the first. Returns `Cache.among`. */
  gather(stages: Stages, plan: int[], steps: int[]): string {
    const cases: Gc<int[]>[] = [];
    for (let i = 0; i < plan.length; i += Plan.Size) cases.push(plan.slice(i, i + Plan.Size));
    const plain = cases.filter(c => c[Plan.Way] === Way.Own && c[Plan.Next] === 0 && steps[c[Plan.What]] === 0);
    const alike = plain.map(c => plain.filter(other => other[Plan.At] === c[Plan.At])).sort((a, b) => b.length - a.length).at(0)?.slice() ?? [];
    if (cases.length <= 4 || alike.length < 2) return "";
    const hasRoom = (stage: int): boolean => stages.goals.at(stage)?.extendsClass(stages.fields[alike[0][Plan.At]].owner) === true;
    let [low, high] = [alike[0][Plan.Low], alike[0][Plan.High]];
    while (hasRoom(low - 1)) low--;
    while (hasRoom(high + 1)) high++;
    if (high - low > MOST_GATHERED) return "";
    const inside = alike.filter(c => low <= c[Plan.Low] && c[Plan.High] <= high);
    plan.length = 0;
    plan.push(low, high, ...alike[0].slice(Plan.Way), ...cases.filter(c => !inside.includes(c)).flatMap(c => c.slice()));
    return this.byStage.slice(low - 1, high).map(l => (inside.some(c => c[Plan.Low] <= l.stage && l.stage <= c[Plan.High]) ? "\x01" : "\0")).join("");
  }

  /** `Cache.fitted`. It adds to `Cache.steps`. */
  cases(stages: Stages, key: string, seen: Access[], op: Op, steps: int[]): int[] {
    const plan: Gc<int[]>[] = [];
    const claims = (l: Layout): int => (defines(op) || isTag(key) ? 0 : l.family.promiseOf(key, !isRead(op)));
    const adds = new Map<int, Layout>();
    for (const a of seen) if (a.way === Way.Add && a.layout?.isFitted === true && a.next!.isFitted) adds.set(a.layout.stage, a.next!);
    const canShare = (stage: int, next: Layout): boolean => stages.goals[stage].extendsClass(stages.goals[next.stage]);
    const all = seen.map<int>(each => (each.layout?.isFitted === true ? each.layout.stage : 0)).filter(stage => stage > 0);
    const lowest = all.reduce<int>((least, stage) => Math.min(least, stage), this.byStage.length), highest = all.reduce<int>((most, stage) => Math.max(most, stage, stages.furthest[stage]), 0);
    for (const a of seen) {
      const l = a.layout;
      if (l === null || !l.isFitted || plan.some(c => c[Plan.Low] <= l.stage && l.stage <= c[Plan.High])) continue;
      const next = adds.get(l.stage);
      if (a.way === Way.Add && next === undefined) continue;
      if (next !== undefined && !canShare(l.stage, next)) {
        if (claims(l) < 0) continue;
        plan.push([l.stage, l.stage, a.way, next.field, steps.length, claims(l)]);
        steps.push(l.stage, next.stage, 0);
        continue;
      }
      const field = a.way === Way.Own ? this.fieldFor(l, key) : next !== undefined ? next.field : op === Op.GetProp ? this.unsetField(stages, l, key) : 0;
      const agrees = (stage: int): boolean => {
        if (field === 0) return this.agrees(stage, key, a);
        const other = stage < 1 ? undefined : this.byStage.at(stage - 1);
        if (other === undefined || this.fieldFor(other, key) === field) return other !== undefined && op !== Op.AddPrivate && op !== Op.DefineProp;
        return isRead(op) ? op === Op.GetProp && this.unsetField(stages, other, key) === field : adds.get(stage)?.field === field && canShare(stage, adds.get(stage)!);
      };
      let low = l.stage;
      let high = low;
      while (low > lowest && agrees(low - 1)) low--;
      while (high < highest && agrees(high + 1)) high++;
      const met = all.filter(stage => low <= stage && stage <= high);
      low = met.reduce<int>((least, stage) => Math.min(least, stage), high);
      high = Math.min(high, met.reduce<int>((most, stage) => Math.max(most, stages.furthest[stage]), low));
      const lacking = this.byStage.slice(low - 1, high).filter(each => !each.keys.includes(key));
      if (lacking.some(each => claims(each) < 0)) continue;
      const bits = stages.pledges.uniteAll(lacking.map(claims));
      if (field === 0) {
        plan.push([low, high, a.way, a.way === Way.Absent ? 0 : l.family.placeInTable(key, a.way, a.what), a.what, bits]);
        continue;
      }
      plan.push([low, high, Way.Own, field, isRead(op) ? 0 : steps.length, bits]);
      if (!isRead(op)) steps.push(...lacking.flatMap(each => [each.stage, adds.get(each.stage)!.stage]), 0);
    }
    return plan.flatMap(c => c.slice());
  }
}
