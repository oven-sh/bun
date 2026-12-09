// The optimizing code generator. It sees the whole program before it writes any code.
import { collectGarbage, i64, int, latin1, parallel, u64 } from "dough";
import { addWays, aim, isJumpAt, jumpOnArm64, kindAt, NEARBY } from "./arm64/reach.ts";
import { canBeLeftOut } from "./arm64/words.ts";
import { jumpTo, Pieces } from "./aside.ts";
import { Buf } from "../own/buf.ts";
import { bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import {
  bump,
  CODE,
  defines,
  fillInWhatWaitsFor,
  FIXED,
  FN_HOT,
  G_COLD,
  G_DEFINED,
  G_NAMED,
  G_OPTIMIZED,
  G_STRICT,
  Link,
  linkGlobal,
  linkName,
  linkSlot,
  linkWrite,
  local,
  noteCodeOf,
  relocateLater,
  RelocationKind,
  ThrownString,
  TierFunction,
} from "../all.ts";
import { Patterns } from "./texts.ts";
import { Backend } from "../own/host.ts";
import { Refused } from "./variables.ts";
import { NAME_OF_ANSWER, NAME_OF_QUESTION } from "./wide.ts";
import { Emitted, IN_PART, LINE, Part } from "./emit.ts";
import { ONLY } from "./inline.ts";
import { Numbers } from "./numbers.ts";
import { Fl } from "./ir.ts";
import { Base } from "./machine.ts";
import { begin, complete, Outcome, OWN_FAULT, Settings } from "./pipeline.ts";
import { GIVES, Hole, Mend, NARROWS, SHIFT_OF_MEND, Stands, Trait } from "./holes.ts";
import { isStrand, Spool } from "./spools.ts";
import { outline } from "./outline.ts";
import { findTwins, goesThere } from "./twins.ts";
import { Profile, SHARE_OF_HOT, SHARE_OF_HOTTEST } from "./profile.ts";
import { glance, Summary } from "./summary.ts";
import { World } from "./world.ts";

const COLD = bytesOf(".cold");
const NEAR = bytesOf(".near.cold");
const ASIDE = bytesOf(".aside");
/** These are done ahead of their callers. */
const SMALL = 200;
/** The front end has at most so many for an instruction that is left. */
const NODES_FOR_ONE = 10;

/** By function: the number of the group of functions that call each other. Those that are called have the lower numbers. */
function findGroups(all: Summary[], indexOf: Int32Array): Int32Array {
  const [group, found, least, seen] = [
    new Int32Array(all.length),
    new Int32Array(all.length),
    new Int32Array(all.length),
    new Int32Array(all.length),
  ];
  const [open, path]: [i32[], i32[]] = [[], []];
  let [clock, groups] = [0, 0];
  const enter = (k: i32): void => {
    found[k] = least[k] = ++clock;
    open.push(k);
    path.push(k);
  };
  for (let root = 0; root < all.length; root++) {
    if (found[root] === 0) enter(root);
    while (path.length > 0) {
      const k = path[path.length - 1];
      if (seen[k] < all[k].calls.length) {
        const to = indexOf[all[k].calls[seen[k]++]] - 1;
        if (to >= 0 && found[to] === 0) enter(to);
        else if (to >= 0 && group[to] === 0) least[k] = Math.min(least[k], found[to]);
        continue;
      }
      path.pop();
      if (path.length > 0) least[path[path.length - 1]] = Math.min(least[path[path.length - 1]], least[k]);
      if (least[k] !== found[k]) continue;
      groups++;
      for (let member = -1; member !== k;) group[(member = open.pop()!)] = groups;
    }
  }
  return group;
}

/** Threads take long to get going, and leave much behind. */
const WORTH_SHARING = 1000;

export class Optimizer extends Backend {
  /** What has been taken last, and ahead of that. */
  private readonly held: TierFunction[] = [];
  private readonly waiting: Summary[] = [];
  // By symbol.
  /** Null once there is code. */
  private readonly latest = new Map<u32, Summary | null>();
  private readonly entered = new Map<u32, number>();
  private readonly codes = new Map<u32, Emitted>();
  private readonly placed = new Map<u32, i32>();
  private refused: Gc<u32[]> = [];

  constructor(
    private readonly settings: Settings,
    private readonly profile: Profile | null,
    private world: World | null = null,
  ) {
    super();
  }

  private readonly pieces = new Pieces();

  private isStencil(g: u32): boolean {
    return this.world!.stands[g] >= Stands.IsStencil;
  }

  private tell(link: Link, g: u32, why: string): void {
    if (this.settings.checks) console.error(`not optimized: ${latin1(linkName(link, g))}: ${why}`);
  }

  take(functions: TierFunction[], link: Link): Gc<boolean[]> {
    const settings = this.settings;
    const world = (this.world ??= new World(link, settings.setsErrno, settings.knowsLibrary, settings.tellsApart));
    world.memcpy = functions[0].symbolOfMemcpy;
    world.memset = functions[0].symbolOfMemset;
    world.isAllShort = settings.isShort;
    world.spoils = settings.spoils;
    if (settings.doubles) world.answer ||= linkGlobal(link, bytesOf(NAME_OF_ANSWER), true);
    world.catchUp();
    const profile = this.profile;
    world.isTrained = profile !== null;
    if (profile !== null) {
      if (profile.counts !== null && world.counts === null) {
        world.hot = profile.leastOf(SHARE_OF_HOT);
        world.hottest = profile.leastOf(SHARE_OF_HOTTEST);
      }
      for (const f of functions) {
        const little = (link.syms[f.header.func].fl & G_COLD) !== 0 ? 4 * world.hot : (f.header.flags & FN_HOT) === 0 ? 0 : -Infinity;
        world.firstCounter[f.header.func] = profile.place(f, g => latin1(linkName(link, g)), little);
      }
      world.counts = profile.counts;
    }
    this.lookInto(this.held.splice(0));
    for (const f of functions) this.held.push(f);
    return functions.map(() => true);
  }

  /** What it leads to has to be there when it is compiled. */
  private refuse(it: Summary): void {
    const all = this.world!.link.syms;
    this.refused.push(it.code.symbol);
    for (const g of [...it.calls, ...it.names]) all[g].fl = (all[g].fl | G_NAMED) >>> 0;
  }

  private lookInto(functions: TierFunction[]): void {
    const [world, settings] = [this.world!, this.settings];
    const link = world.link;
    if (functions.length === 0) return;
    const look = (f: TierFunction): Outcome => attempt(link, f.header.func, () => begin(world, f, settings));
    const isLittle = functions.reduce<number>((sum, f) => sum + f.header.node1, 0) < settings.little;
    const outcomes = isLittle ? functions.map(look) : parallel(functions, look);
    outcomes.forEach((it, k) => {
      if (it.shown !== "") console.error(it.shown);
      if (it.summary !== null) return void this.waiting.push(it.summary!);
      this.tell(link, functions[k].header.func, it.refusal);
      this.refuse(glance(world, functions[k]));
    });
  }

  /** Those of which callers have nothing to learn are done in one go. */
  private sortOut(goesOn: boolean): void {
    const world = this.world!;
    const seen = this.held.splice(0).map(f => glance(world, f));
    const calls = new Int32Array(world.link.syms.length);
    for (const list of [this.waiting, seen]) for (const it of list) for (const g of it.calls) calls[g]++;
    const isOfInterest = (it: Summary): boolean =>
      !this.isStencil(it.code.symbol) &&
      it.whole <= (calls[it.code.symbol] === 1 ? ONLY : calls[it.code.symbol] > 0 || goesOn ? 3 * SMALL : -1) * NODES_FOR_ONE;
    this.lookInto(seen.filter(isOfInterest).map(it => it.source!));
    for (const it of seen) if (!isOfInterest(it)) this.waiting.push(it);
  }

  /** What calls a small function that looks at the state of the unit for floating point numbers may do so too. */
  private refuseStrict(link: Link): void {
    const isStrict = (g: u32): boolean => (link.syms[g].fl & G_STRICT) !== 0;
    for (let again = true; again;) {
      again = false;
      for (const it of this.waiting.splice(0)) {
        const looks = it.calls.some(isStrict) || it.names.some(isStrict);
        if (looks) this.refuse(it);
        else this.waiting.push(it);
        if (looks && it.whole <= SMALL && (again = true)) link.syms[it.code.symbol].fl = (link.syms[it.code.symbol].fl | G_STRICT) >>> 0;
      }
    }
  }

  /** `keeps`: others may want a copy. */
  private work(all: Summary[], inlines: boolean, keeps: boolean): void {
    const [world, settings] = [this.world!, this.settings];
    const link = world.link;
    const quick = settings.quick();
    const task = (it: Summary): Outcome => {
      const g = it.code.symbol;
      const emits = !keeps || !(world.isCalledOnce[g] && it.canBeCopied);
      const by = (how: Settings, forgives: boolean): Outcome =>
        attempt(link, g, () => complete(world, it, how, inlines, keeps, emits ? new Patterns(link) : null), forgives);
      const first = by(settings, !settings.checks && world.stands[g] < Stands.IsStencil);
      if (first.refusal !== OWN_FAULT) return first;
      const { summary, code, refusal } = by(quick, false);
      return new Outcome(summary, code, `warning: ${latin1(linkName(link, g))}: ${OWN_FAULT}`, refusal);
    };
    let [sum, largest] = [0, 0];
    for (const it of all) {
      const size = it.source === null ? it.whole : Math.trunc(it.whole / NODES_FOR_ONE);
      sum += size;
      largest = Math.max(largest, size);
    }
    const outcomes = sum - largest < Math.max(WORTH_SHARING, settings.little) ? all.map(task) : parallel(all, task);
    outcomes.forEach((it, k) => {
      const [g, summary, code] = [all[k].code.symbol, it.summary, it.code];
      if (it.shown !== "") console.error(it.shown);
      if (it.refusal !== "") this.tell(link, g, it.refusal);
      if (it.refusal !== "" && this.isStencil(g))
        return void this.codes.set(g, new Emitted(new Uint8Array(0), 0, 0, 16, [], 0, new Uint8Array(0)));
      if (it.refusal !== "") {
        this.latest.delete(g);
        this.refused.push(g);
      }
      if (summary !== null) {
        this.latest.set(g, summary);
        world.finished[g] = summary;
        if (!summary.returns) world.effects[g] |= Fl.NoReturn | Fl.Stays | Fl.Cold;
      }
      if (it.refusal === "" && inlines) this.forgetParts(all[k], summary, code);
      if (code === null) return;
      this.codes.set(g, code);
      this.latest.set(g, null);
      world.clobbers[g] = code.changes;
    });
  }

  /** What has been refused may call them as well. */
  private readonly forgotten = new Set<u32>();

  /** What has been put in place of its only call. */
  private forgetParts(before: Summary, after: Summary | null, code: Emitted | null): void {
    const world = this.world!;
    if (!before.calls.some(g => world.isCalledOnce[g])) return;
    const left = new Set<u32>(after === null ? [] : [...after.calls, ...after.names]);
    for (let n = 0; code !== null && n < code.fixes.length; n += 4) left.add(code.fixes[n + 2]);
    for (const g of before.calls) {
      if (!world.isCalledOnce[g] || left.has(g)) continue;
      world.finished[g] = null;
      this.latest.delete(g);
      this.forgotten.add(g);
    }
  }

  private optimize(all: Summary[], goesOn: boolean): void {
    const world = this.world!;
    const link = world.link;
    const [indexOf, callers] = [new Int32Array(link.syms.length), new Int32Array(link.syms.length)];
    all.forEach((it, k) => {
      indexOf[it.code.symbol] = k + 1;
      this.latest.set(it.code.symbol, it);
      this.entered.set(it.code.symbol, it.code.entered);
      for (const g of it.calls) callers[g]++;
      for (const g of it.names) callers[g] += 2;
    });
    for (const it of goesOn ? [] : all)
      world.isCalledOnce[it.code.symbol] = callers[it.code.symbol] === 1 && (link.syms[it.code.symbol].fl & G_NAMED) === 0;
    for (const it of all) world.isCalledWidely[it.code.symbol] = callers[it.code.symbol] >= WIDELY;
    const group = findGroups(all, indexOf);
    const calledFirst = all.map((_, k): i32 => k).sort((x, y) => group[x] - group[y] || x - y);
    const level = new Int32Array(all.length);
    const [levels, large]: [Summary[][], Summary[]] = [[], []];
    for (let from = 0, until = 0; from < all.length; from = until) {
      let effects = 0;
      for (; until < all.length && group[calledFirst[until]] === group[calledFirst[from]]; until++) {
        const it = all[calledFirst[until]];
        effects |= it.effects;
        for (const g of it.calls)
          effects |=
            indexOf[g] > 0 && group[indexOf[g] - 1] === group[calledFirst[from]]
              ? Fl.Stays
              : world.effects[g] & (Fl.Reads | Fl.Writes | Fl.Stays);
      }
      for (let n = from; n < until; n++) {
        const [k, it] = [calledFirst[n], all[calledFirst[n]]];
        const known = world.effects[it.code.symbol];
        world.effects[it.code.symbol] = (known & Fl.Cold) | ((known & Fl.Writes) === 0 ? known & (effects | Fl.Stays) : effects);
        if (
          it.source !== null ||
          it.whole > (world.isCalledOnce[it.code.symbol] && it.canBeCopied ? ONLY : it.code.entered >= world.hot ? 3 * SMALL : SMALL)
        ) {
          large.push(it);
          continue;
        }
        for (const g of it.calls)
          if (indexOf[g] > 0 && group[indexOf[g] - 1] !== group[k]) level[k] = Math.max(level[k], level[indexOf[g] - 1]);
        if (level[k] === levels.length) levels.push([]);
        levels[level[k]++].push(it);
      }
    }
    const isMuch = all.length > 4 * AT_ONCE;
    all.length = 0;
    if (isMuch) collectGarbage(true);
    while (levels.length > 0) this.work(levels.shift()!, true, true);
    large.sort((x, y) => y.whole - x.whole || x.code.symbol - y.code.symbol);
    if (isMuch) collectGarbage(true);
    while (large.length > 0) this.work(large.splice(0, AT_ONCE), true, false);
  }

  /** What something leads to, and has not been placed. */
  private findNeeded(link: Link): u32[] {
    const isSeen = new Uint8Array(link.syms.length);
    const needed: u32[] = [];
    let next: u32[] = [...this.latest.keys(), ...this.forgotten].filter(g => (link.syms[g].fl & G_NAMED) !== 0);
    while (next.length > 0) {
      for (const g of next) if (this.forgotten.delete(g)) this.refused.push(g);
      const now = next.filter(g => isSeen[g] === 0 && (isSeen[g] = 1) === 1 && this.latest.has(g) && !this.placed.has(g));
      this.work(
        now.filter(g => !this.codes.has(g)).map(g => this.latest.get(g)!),
        false,
        false,
      );
      next = [];
      for (const g of now) {
        const fixes = this.codes.get(g)?.fixes;
        if (fixes === undefined) continue;
        needed.push(g);
        for (let n = 0; n < fixes.length; n += 4) if (fixes[n + 1] < Base.Hole && isSeen[fixes[n + 2]] === 0) next.push(fixes[n + 2]);
      }
    }
    this.putInOrder(link, needed);
    return needed;
  }

  /** Below -99 if it is listed */
  private ranks = new Map<string, int>();

  private putInOrder(link: Link, symbols: u32[]): void {
    const order = this.settings.order;
    if (this.ranks.size === 0) order.forEach((name, i) => void this.ranks.set(name, i - order.length - 99));
    const rank = (g: u32): int =>
      this.ranks.get(order.length === 0 ? "" : latin1(linkName(link, g))) ??
      (!this.entered.has(g)
        ? 100
        : ((link.syms[g].fl & G_COLD) !== 0 ? 99 : 0) - (Math.ceil(Math.log2(Math.abs(this.entered.get(g)!) + 1) / 2) | 0));
    const ranks = new Map<u32, int>(symbols.map((g): [u32, int] => [g, rank(g) + (this.isAtTheEnd(link, g) ? order.length + 200 : 0)]));
    symbols.sort((x, y) => ranks.get(x)! - ranks.get(y)! || x - y);
  }

  private isAtTheEnd(link: Link, g: u32): boolean {
    return this.settings.atTheEnd.size > 0 && this.settings.atTheEnd.has(latin1(linkName(link, g)));
  }

  private addPieces(link: Link, symbols: u32[]): void {
    const isArm64 = this.world!.isArm64;
    for (const g of symbols.slice()) {
      const { fixes, pieces } = this.codes.get(g)!;
      for (let n = 0; n < fixes.length; n += 4) {
        if (fixes[n + 1] !== Base.Aside) continue;
        const it = this.pieces.find(fixes[n + 2], pieces, fixes[n + 3], isArm64, (code, hash) => {
          const name = Buf.of(linkName(link, fixes[n + 2]));
          name.add(bytesOf("." + hash.toString(36)));
          name.add(ASIDE);
          const piece = local(link, name.bytes(), true);
          link.syms[piece].fl |= G_DEFINED | G_COLD;
          // Ahead of those that hardly ever run.
          if ((this.world!.effects[fixes[n + 2]] & Fl.NoReturn) === 0) this.entered.set(piece, 0);
          this.codes.set(piece, code);
          symbols.push(piece);
          return piece;
        });
        [fixes[n + 1], fixes[n + 2], fixes[n + 3]] = [Base.Symbol, it, isArm64 ? 0 : -4];
      }
    }
    this.world!.catchUp();
  }

  /** Each keeps an address of its own, and jumps from there, unless that may be often. */
  private dropTwins(link: Link, symbols: u32[]): u32[] {
    const [plain, isArm64] = [symbols.filter(g => !this.isStencil(g)), this.world!.isArm64];
    const first = findTwins(
      link.syms.length,
      plain,
      plain.map(g => this.codes.get(g)!),
      isArm64,
    );
    const named = new Set<u32>(symbols.filter(g => (link.syms[g].fl & G_NAMED) !== 0));
    for (const g of symbols) {
      const it = this.codes.get(g)!;
      for (let n = 0; n < it.fixes.length; n += 4) {
        if (goesThere(it, n, isArm64)) it.fixes[n + 2] = first[it.fixes[n + 2]];
        else if (it.fixes[n + 1] === Base.Symbol) named.add(it.fixes[n + 2]);
      }
    }
    for (const g of named) if ((this.entered.get(g) ?? 0) !== 0 && (link.syms[g].fl & G_COLD) === 0) first[g] = g;
    const twins = symbols.filter(g => first[g] !== g);
    for (const g of twins) if (this.codes.get(g)!.bytes.length > 16) this.codes.set(g, isArm64 ? jumpOnArm64(first[g]) : jumpTo(first[g]));
    return [...symbols.filter(g => first[g] === g), ...twins];
  }

  finish(link: Link, goesOn: boolean): Gc<u32[]> {
    this.world!.catchUp();
    this.sortOut(goesOn);
    this.refuseStrict(link);
    this.optimize(this.waiting.splice(0), goesOn);
    const needed = this.findNeeded(link);
    if (!goesOn && this.refused.length === 0) {
      this.world!.finished.fill(null);
      this.latest.clear();
      if (needed.length > 4 * AT_ONCE) collectGarbage(true);
    }
    this.addPieces(link, needed);
    if (this.ranks.size + this.settings.atTheEnd.size > 0) this.putInOrder(link, needed);
    const symbols = this.dropTwins(link, needed);
    const [codes, numbers] = [symbols.map(g => this.codes.get(g)!), new Numbers()];
    if (codes.some(it => it.marks.length > 0)) {
      const common = local(link, bytesOf("__in_common"), true);
      link.syms[common].fl |= G_DEFINED;
      codes.push(outline(codes, common));
      symbols.push(common);
      this.world!.catchUp();
    }
    const [isLast, isArm64] = [symbols.map(g => this.isAtTheEnd(link, g)), this.world!.isArm64];
    if (isArm64) {
      addWays(link, symbols, codes, isLast);
      this.world!.catchUp();
    }
    codes.forEach((it, k) => void (codes[k] = this.isStencil(symbols[k]) ? it : numbers.takeFrom(it)));
    const shared = bump(link, CODE, u64(numbers.bytes.length + 64), 64n);
    linkWrite(link, shared, new Uint8Array(numbers.bytes));
    const ahead = codes.map((it, k): i32 => (this.isStencil(symbols[k]) ? sizeOfPattern(it) : 0));
    const rankOf = (k: int, part: string): int =>
      this.ranks.size === 0 ? 0 : (this.ranks.get(latin1(linkName(link, symbols[k])) + part) ?? 0);
    const hot = codes.map((): i32 => -1),
      near = hot.slice(),
      cold = hot.slice(),
      pool = hot.slice();
    const placeNear = (k: int): void => void (near[k] = bump(link, CODE, u64(codes[k].near), 1n));
    const placeCold = (k: int): void =>
      void (cold[k] = bump(link, CODE, u64(codes[k].pool - codes[k].cold - codes[k].near), isArm64 ? 4n : 1n));
    const inCold = (k: int, at: int): int => (at < codes[k].near ? near[k] + at : cold[k] + at - codes[k].near);
    const placePool = (k: int): void =>
      void (pool[k] = bump(link, CODE, u64(codes[k].bytes.length - codes[k].pool), codes[k].bytes.length === codes[k].pool ? 1n : 16n));
    const place = (those: int[]): void => {
      const listed = those
        .flatMap((k): [int, int][] => [
          [rankOf(k, ".cold"), k],
          [rankOf(k, ".near.cold"), ~k],
        ])
        .filter(it => it[0] < 0)
        .sort((a, b) => b[0] - a[0]);
      let [waits, apart] = [0, 0];
      those.forEach((k, i) => {
        const most = ahead[k] + codes[k].bytes.length + link.syms[symbols[k]].align + LINE;
        if (isArm64 && (apart += most) > NEARBY) for (apart = most; waits < i; waits++) if (cold[those[waits]] < 0) placeCold(those[waits]);
        if (i > 0 && rankOf(those[i - 1], "") < 0) placePool(those[i - 1]);
        if (isArm64 && i > 0 && rankOf(those[i - 1], ".cold") < 0 && cold[those[i - 1]] < 0) placeCold(those[i - 1]);
        while (!isArm64 && listed.length > 0 && listed[listed.length - 1][0] < rankOf(k, "")) {
          const which = listed.pop()![1];
          if (which < 0) placeNear(~which);
          else placeCold(which);
        }
        const it = codes[k],
          alignment = Math.max(it.alignment, link.syms[symbols[k]].align);
        // What lies ahead of it in the line would be fetched for nothing.
        const fits =
          alignment === 1 || ahead[k] > 0 || ((bump(link, CODE, 0n, 1n) + alignment - 1) & -alignment & (LINE - 1)) + it.cold <= LINE;
        hot[k] = bump(link, CODE, u64(it.cold + ahead[k]), u64(fits ? alignment : Math.max(alignment, LINE))) + ahead[k];
      });
      for (const k of those) if (near[k] < 0) placeNear(k);
      for (const k of those) if (cold[k] < 0) placeCold(k);
      for (const k of those) if (pool[k] < 0) placePool(k);
    };
    const mark = (name: Bytes, at: i32): void => {
      const it = local(link, name, true);
      link.syms[it].addr = link.base + u64(at);
      link.syms[it].fl |= G_DEFINED;
    };
    const all = symbols.map((_, k): int => k);
    place(all.filter(k => !isLast[k]));
    if (isLast.includes(true)) {
      for (let g = 0; g < link.syms.length; g++) if (link.syms[g].fix !== 0 && !defines(link, g)) fillInWhatWaitsFor(link, g);
      mark(bytesOf("__end_begins"), bump(link, CODE, 0n, this.world!.isArm64 ? 65536n : 4096n));
      place(all.filter(k => isLast[k]));
      mark(bytesOf("__end_ends"), bump(link, CODE, 0n, 1n));
    }
    const question = this.settings.doubles ? linkGlobal(link, bytesOf(NAME_OF_QUESTION), true) : 0;
    const placed = new Int32Array(link.syms.length);
    symbols.forEach((g, k) => void this.placed.set(g, hot[k] - ahead[k]));
    for (const [g, at] of this.placed) placed[g] = at;
    codes.forEach((it, k) => {
      const bytes = it.bytes;
      const fixes = it.fixes;
      const goals = it.goals.length === 0 ? 0 : bump(link, FIXED, u64(it.goals.length * 8), 8n);
      it.goals.forEach((to, n) => {
        linkWrite(link, goals + n * 8, bytesOf64(link.base + u64(to < 0 ? inCold(k, ~to) : hot[k] + to)));
        link.absolute.push(goals + n * 8);
      });
      for (let n = 0; n < fixes.length; n += 4) {
        const [at, base, symbol, addend] = [fixes[n], fixes[n + 1], fixes[n + 2], fixes[n + 3]];
        const here = at < it.cold ? hot[k] + at : at < it.pool ? inCold(k, at - it.cold) : pool[k] + at - it.pool;
        if (base === Base.Hole) continue;
        this.settings.isAsked ||= question !== 0 && base === Base.Symbol && symbol === this.world!.answer && symbols[k] !== question;
        let target = base === Base.Symbol ? placed[symbol] : 0;
        if (link.indirect && base === Base.Symbol) target = goesThere(it, n, isArm64) ? target || optimizedAt(link, symbol) : 0;
        if (base >= IN_PART)
          target =
            base === IN_PART + Part.Cold
              ? inCold(k, symbol)
              : symbol + (base === IN_PART + Part.Hot ? hot[k] : base === IN_PART + Part.Pool ? pool[k] : shared);
        const isWord = isArm64 && at < it.pool;
        const kind = isWord ? kindAt(bytes, at) : RelocationKind.Near32;
        if (base === IN_PART + Part.Goals) relocateLater(link, here, kind, 0, i64(goals + symbol + addend));
        else if (base === Base.Word) relocateLater(link, here, kind, 0, i64(linkSlot(link, symbol) + addend));
        else if (target === 0) relocateLater(link, here, kind, symbol, i64(addend));
        else if (isWord) aim(bytes, at, here, target + addend);
        else for (let b = 0; b < 4; b++) bytes[at + b] = ((target + addend - here) >> (b * 8)) & 255;
      }
      linkWrite(link, hot[k], bytes.subarray(0, it.cold));
      linkWrite(link, near[k], bytes.subarray(it.cold, it.cold + it.near));
      linkWrite(link, cold[k], bytes.subarray(it.cold + it.near, it.pool));
      linkWrite(link, pool[k], bytes.subarray(it.pool));
      const g = symbols[k];
      if (ahead[k] > 0) linkWrite(link, hot[k] - ahead[k], patternOf(it, cold[k] - hot[k] + ahead[k], this.world!.stands[g], isArm64));
      link.syms[g].addr = link.base + u64(hot[k] - ahead[k]);
      link.syms[g].size = it.cold;
      noteCodeOf(link, g);
      this.codes.delete(g);
      const markPart = (part: Bytes, at: i32): void => {
        const name = Buf.of(linkName(link, g));
        name.add(part);
        mark(name.bytes(), at);
      };
      if (it.near > 0) markPart(NEAR, near[k]);
      if (it.pool > it.cold + it.near) markPart(COLD, cold[k]);
    });
    if (goesOn) for (let g = 0; g < this.world!.library.length; g++) if (link.syms[g].body === 0) this.world!.open.push(g);
    if (link.indirect) for (const g of this.entered.keys()) this.world!.forget(g);
    const refused = this.refused;
    this.refused = [];
    return refused;
  }
}

/** While the program runs, the address of a function is not that of its code. */
const optimizedAt = (link: Link, g: u32): i32 => ((link.syms[g].fl & G_OPTIMIZED) === 0 ? 0 : int(link.syms[g].addr - link.base));

const WIDELY = 2;
/** What is done with can be let go. */
const AT_ONCE = 2048;
const MOST_NARROW = 31;
const sizeOfPattern = (it: Emitted): int => 28 + (it.fixes.length + it.jumps.length) * 2;

/**
 * What lies ahead of a stencil: the sizes of the parts, where the second is, how much is to be mended, how far it is to the next
 * instruction, the unit with the target, what it takes, what `Trait` says, and which numbers may be narrow. Then of each place: where,
 * how, and a number. With a place in the first part that says, times 65536, how many places are mended ahead of it.
 * Of a braid, a bit for each unit that names a register: above the target if that is changed, for what it takes if it is for vectors,
 * and above the traits. At the end `Emitted.room` and, from the last to the first, where a jump ends, its size, how many places are
 * mended ahead of its two ends. Then how many jumps these are.
 */
function patternOf(it: Emitted, coldAt: int, standing: int, isArm64: boolean): Bytes {
  const [mends, all] = [new Buf(it.fixes.length * 2), new Buf(sizeOfPattern(it))];
  let [count, step, target, traits, narrow, takes] = [0, 0, 0, 0, 0, isStrand(standing) ? 0 : standing & 7];
  const fixes = it.fixes;
  const kept: i32[] = [];
  const is = (n: int, mend: Mend): boolean => fixes[n + 1] === Base.Hole && fixes[n + 2] >> SHIFT_OF_MEND === mend;
  const narrows = (n: int): boolean =>
    is(n, Mend.Number) &&
    (isArm64 ? canBeLeftOut(fixes[n + 2]) : fixes[n + 2] >= NARROWS) &&
    !(isStrand(standing) && (fixes[n + 2] & Hole.Which) >> 3 === 1);
  const moves = (n: int): boolean => {
    for (let k = 0; k < fixes.length; k += 4) if (narrows(k) && fixes[k] < fixes[n] !== fixes[k] < fixes[n + 3]) return true;
    return false;
  };
  const stays = (n: int): boolean => isArm64 && fixes[n + 1] !== Base.Hole && kindAt(it.bytes, fixes[n]) === RelocationKind.OffsetInPage;
  for (let n = 0; n < fixes.length; n += 4) if (fixes[n] < it.pool && !stays(n) && (!is(n, Mend.Near) || moves(n))) kept.push(n);
  kept.sort((x, y) => fixes[x] - fixes[y]);
  const aheadOf = (to: int): int => Math.min(kept.filter(n => fixes[n] < to).length, MOST_NARROW);
  const placeAt = (to: int): int => to + (aheadOf(to) << 16);
  for (const n of kept) {
    const [at, base, symbol] = [fixes[n], fixes[n + 1], fixes[n + 2]];
    const isWithin = base === IN_PART + Part.Hot || base === IN_PART + Part.Cold;
    const how = base === Base.Hole ? symbol : (isWithin ? Mend.Part : Mend.Fixed) << SHIFT_OF_MEND;
    if (narrows(n) && at < it.cold && count < MOST_NARROW) narrow |= 1 << count;
    mends.add32((at | (how << 16)) >>> 0);
    if (base === IN_PART + Part.Cold) mends.add32((symbol + it.cold) >>> 0);
    else mends.add32((isWithin ? placeAt(symbol) : is(n, Mend.Near) ? placeAt(fixes[n + 3]) : fixes[n + 3]) >>> 0);
    count++;
    if (how >> SHIFT_OF_MEND === Mend.Spool) {
      const unit = 1 << ((how & 7) - 1);
      traits |= unit << 4;
      if ((how & Spool.IsVector) !== 0) takes |= unit;
      if ((it.fixes[n + 3] & Spool.Changes) !== 0) target |= unit << 4;
    }
    if (how >> SHIFT_OF_MEND === Mend.Target) target |= how & 7;
    if (how >> SHIFT_OF_MEND === Mend.Again) traits |= Trait.GivesUp;
    if (how >> SHIFT_OF_MEND !== Mend.Next) continue;
    step = how & 255;
    if ((how & GIVES) !== 0) traits |= Trait.Gives;
    if (at === it.cold - 4 && (isArm64 ? isJumpAt(it.bytes, at) : it.bytes[at - 1] === 0xe9)) traits |= Trait.Falls;
  }
  if (it.pool > 0xffff || sizeOfPattern(it) > 0xffff) throw new Error("a large stencil");
  for (const word of [
    it.cold | ((it.pool - it.cold) << 16),
    coldAt,
    count | (sizeOfPattern(it) << 16),
    step | (target << 8) | (takes << 16) | (traits << 24),
    narrow,
  ])
    all.add32(word >>> 0);
  const jumps = it.jumps;
  while (all.length + mends.length < sizeOfPattern(it) - 8 - jumps.length * 2) mends.add32(0);
  mends.add32(it.room >>> 0);
  for (let k = jumps.length - 2; k >= 0; k -= 2)
    mends.add32(
      ((jumps[k + 1] & 0xffff) | ((jumps[k + 1] - jumps[k]) << 16) | (aheadOf(jumps[k]) << 22) | (aheadOf(jumps[k + 1]) << 27)) >>> 0,
    );
  mends.add32((jumps.length >> 1) >>> 0);
  all.add(mends.bytes());
  return all.bytes();
}

function attempt(link: Link, g: u32, action: () => Outcome, forgives: boolean = false): Outcome {
  try {
    return action();
  } catch (e) {
    if (e instanceof Refused) return new Outcome(null, null, "", e.message);
    if (e instanceof ThrownString) return new Outcome(null, null, "", e.error);
    if (forgives) return new Outcome(null, null, "", OWN_FAULT);
    throw new Error(`${latin1(linkName(link, g))}: ${e instanceof Error ? e.message : ""}`);
  }
}
