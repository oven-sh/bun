"use on demand";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { maxU64, minU64, saturatingAddU64, saturatingMulU64, saturatingSubU64 } from "../../../../rust/integers.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, filled, madeTimes, pinned, roomy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { i64, u64, wrapI64, wrapU64 } from "dough";
import { ThrownBoxDynAny } from "../../../common/records.ts";

/** What the test files of all shards reach. */
export class Reach implements Value {
  constructor(
    /** The test files are the first of the files, in the order of their paths. */
    readonly testCount: usize,
    /** Of each file, the files that it imports. */
    readonly imports: Lasting<Pinned<Vec<u32>>[]>,
    /** Of each file, its bytes of source. */
    readonly sizes: Lasting<u64[]>,
    /** What runs in front of every test file. */
    readonly preloads: Lasting<u32[]>,
  ) {}
}

/** What a shard takes, in one unit. */
export class Costs implements Value {
  constructor(
    /** Of each test file, to run it. Not 0. */
    readonly ofRun: Lasting<u64[]>,
    /** To build a thousand bytes of source. 0: nobody knows how it compares with a run, and the shards are made equal by their runs. */
    readonly ofThousandBytes: u64,
    /** How many test files run at once. A shard is not through before its longest file is, whatever runs beside that. 0: nobody knows. */
    readonly atOnce: u64,
    /** Of each test file, the megabytes that it takes where the run holds it back for them, else 0: see `endOfHeavyFiles`. */
    readonly ofHeavy: Lasting<u32[]>,
  ) {}
}

/** The test files of a shard. */
class Run implements Value {
  constructor(
    /** What they cost together. */
    readonly sum: u64,
    /** What the one that costs most costs. */
    readonly longest: u64,
    /** `endOfHeavyFiles`. */
    readonly heavyEnd: u64,
  ) {}

  static default(): Run {
    return new Run(0n, 0n, 0n);
  }
}

/**
 * When the last of the heavy files of a shard ends, if the first begin with the run. A run has room for its heaviest file, and a
 * heavy file waits while it and those that run would take more: `Coordinator.takeNext`. They go slowest first, and one that
 * has room goes ahead of one that waits.
 */
function endOfHeavyFiles(files: Lasting<[u64, u32][]>): u64 {
  let best: u64 | null = null;
  let top: u64 | null = null;
  for (const file of files) {
    const item = u64(file[1]);
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const room = best ?? 0n;
  const waiting = pinned(vecOf(files.slice()));
  sortPart(waiting.room, 0, waiting.length, (x, y) => {
    const x2 = y[0];
    const x3 = x[0];
    const x4 = y[1];
    const x5 = x[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  // When each ends, and its megabytes.
  const running = pinned(new Vec<[u64, u32]>());
  let now: u64 = 0n;
  let taken: u64 = 0n;
  let last: u64 = 0n;
  for (;;) {
    waiting.retain(([cost, megabytes]) => {
      if (taken !== 0n && wrapU64(taken + u64(megabytes)) > room) return true;
      taken = wrapU64(taken + u64(megabytes));
      running.push([wrapU64(now + cost), megabytes]);
      last = maxU64(last, wrapU64(now + cost));
      return false;
    });
    const end = running.length;
    let best: usize | null = null;
    let top: [u64, u32] | null = null;
    for (let item = 0; item < end; item++) {
      const key = running.room[item];
      let holds: boolean;
      if (top === null) {
        holds = true;
      } else {
        const x = key[0];
        const topX = top[0];
        const keyX = key[1];
        const x2 = top[1];
        holds = (orderOf(x, topX) || orderOf(keyX, x2)) < 0;
      }
      if (holds) {
        best = item;
        top = key;
      }
    }
    if (!(best !== null && waiting.length !== 0)) return last;
    const [swapRemoveNumberEnd, megabytes] = running.swapRemoveNumber(best);
    now = swapRemoveNumberEnd;
    taken = wrapU64(taken - u64(megabytes));
  }
}

class Deal implements Value {
  constructor(
    /** Of each test file. */
    readonly shardOf: Inline<Pinned<Vec<u32>>>,
    /** What the shard that takes longest takes. */
    public longest: u64,
    /** Of each shard, the bytes of source that it builds. */
    readonly bytesOf: Inline<Pinned<Vec<u64>>>,
  ) {}

  become(this: Pinned<Deal>, other: Deal): void {
    this.shardOf.become(other.shardOf);
    this.longest = other.longest;
    this.bytesOf.become(other.bytesOf);
  }
}

class Tails implements Value {
  constructor(
    /** What every shard builds: what the preloads reach. */
    readonly coreBytes: u64,
    /** Of each test file, what it reaches beyond that. Other test files are no part of it, what they import is. */
    readonly ofTest: Pinned<Vec<Pinned<Vec<u32>>>>,
    readonly bytesOfTest: Pinned<Vec<u64>>,
    /** Of each file, the test files in whose tail it is. */
    readonly testsOf: Pinned<Vec<Pinned<Vec<u32>>>>,
    /** A test file with fewer bytes in its tail costs nearly the same wherever it goes. */
    readonly lightBelow: u64,
  ) {}

  static find(reach: Reach): Tails {
    const count = reach.imports.length;
    const tests = reach.testCount;
    const isInCore = pinned(vecOf(filled(count, false)));
    const toVisit = pinned(new Vec<u32>());
    for (const preload of reach.preloads) {
      const old = isInCore.room[preload];
      isInCore.room[preload] = true;
      if (!old) toVisit.push(preload);
    }
    while (toVisit.length > 0) {
      const file = toVisit.pop();
      for (const imported of reach.imports[file].all()) {
        if (imported >= tests) {
          const old = isInCore.room[imported];
          isInCore.room[imported] = true;
          if (!old) toVisit.push(imported);
        }
      }
    }
    const bytesWhere = (isCounted: (a: usize) => boolean): u64 => {
      let sum: u64 = 0n;
      for (let item = tests; item < count; item++) {
        if (!isCounted(item)) continue;
        sum += reach.sizes[item];
      }
      return sum;
    };
    const coreBytes = bytesWhere(file => isInCore.room[file]);
    const seenBy = pinned(vecOf<u32>(filled<u32>(count, NOBODY)));
    const ofTest = pinned(roomy<Pinned<Vec<u32>>>(tests));
    const each = pinned(new Vec<u32>());
    const testsOf = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())));
    const end = tests >>> 0;
    for (let test = 0; test < end; test++) {
      const tail = pinned(new Vec<u32>());
      seenBy.room[test] = test;
      toVisit.push(test);
      while (toVisit.length > 0) {
        const file = toVisit.pop();
        for (const imported of reach.imports[file].all()) {
          if (isInCore.room[imported]) continue;
          const old = seenBy.room[imported];
          seenBy.room[imported] = test;
          if (old === test) continue;
          toVisit.push(imported);
          if (imported >= tests) {
            tail.push(imported);
            testsOf.room[imported].push(test);
          }
        }
      }
      ofTest.push(tail);
    }
    const all = ofTest.all();
    const bytesOfTest = pinned(new Vec<u64>());
    bytesOfTest.reserve(all.length);
    for (const item of all) {
      const all2 = item.all();
      let sum: u64 = 0n;
      for (const item of all2) sum += reach.sizes[item];
      bytesOfTest.push(sum);
    }
    const beyondCore = bytesWhere(file => testsOf.room[file].length !== 0);
    return new Tails(coreBytes, ofTest, bytesOfTest, testsOf, /* lightBelow */ wrapU64(coreBytes + beyondCore) / 2000n);
  }
}

const NOBODY: u32 = 0xffffffff;

class Dealer implements Value {
  constructor(
    readonly reach: Reach,
    readonly costs: Costs,
    readonly tails: Tails,
    public shardCount: usize,
  ) {}

  cost(this: Pinned<Dealer>, bytes: u64, run: Run): u64 {
    "use inline";
    // What takes its time whatever runs beside it.
    const alone = maxU64(run.longest, run.heavyEnd);
    return saturatingAddU64(
      saturatingMulU64(bytes / 1000n, this.costs.ofThousandBytes),
      maxU64(run.sum, saturatingMulU64(alone, this.costs.atOnce)),
    );
  }

  /** `run`, whose heavy files are `heavy`, with one test file more. */
  with(this: Pinned<Dealer>, run: Run, heavy: Lasting<[u64, u32][]>, test: usize): Run {
    const cost = this.costs.ofRun[test];
    const megabytes = this.costs.ofHeavy[test];
    const sum = wrapU64(run.sum + cost);
    const longest = maxU64(run.longest, cost);
    let heavyEnd: u64;
    if (megabytes === 0) {
      heavyEnd = run.heavyEnd;
    } else {
      const all = pinned(new Vec<[u64, u32]>());
      all.add(heavy);
      all.add([[cost, megabytes]]);
      heavyEnd = endOfHeavyFiles(all.all());
    }
    return new Run(sum, longest, heavyEnd);
  }

  weigh(this: Pinned<Dealer>, shardOf: Pinned<Vec<u32>>): Pinned<Deal> {
    const bytesOf2 = pinned(vecOf(filled(this.shardCount, this.tails.coreBytes)));
    const runOf = pinned(vecOf(filled(this.shardCount, Run.default())));
    const each = pinned(new Vec<[u64, u32]>());
    const heavyOf = pinned(vecOf(madeTimes(this.shardCount, (): Pinned<Vec<[u64, u32]>> => each.clone())));
    const isEmpty = pinned(vecOf(filled(this.shardCount, true)));
    const has = pinned(vecOf(filled(this.reach.imports.length * this.shardCount, false)));
    const all = shardOf.all();
    for (let test = 0; test < all.length; test++) {
      const shard = all[test];
      isEmpty.room[shard] = false;
      const next = this.with(runOf.room[shard], heavyOf.room[shard].all(), test);
      runOf.room[shard] = next;
      if (this.costs.ofHeavy[test] !== 0) heavyOf.room[shard].push([this.costs.ofRun[test], this.costs.ofHeavy[test]]);
      for (const file of this.tails.ofTest.room[test].all()) {
        const at = shard * this.reach.imports.length + file;
        const old = has.room[at];
        has.room[at] = true;
        if (!old) bytesOf2.room[shard] = wrapU64(bytesOf2.room[shard] + this.reach.sizes[file]);
      }
    }
    // A shard without a test file builds nothing.
    const all2 = bytesOf2.all();
    const isEmptyAll = isEmpty.all();
    const count = Math.min(all2.length, isEmptyAll.length);
    for (let i = 0; i < count; i++) {
      if (!isEmptyAll[i]) continue;
      all2[i] = 0n;
    }
    const all3 = bytesOf2.all();
    const runs = runOf.all();
    const count2 = Math.min(all3.length, runs.length);
    let best: u64 | null = null;
    let top: u64 | null = null;
    for (let i = 0; i < count2; i++) {
      const cost = this.cost(all3[i], runs[i]);
      if (top === null || orderOf(cost, top) >= 0) {
        best = cost;
        top = cost;
      }
    }
    return new Deal(shardOf.moved(), best ?? 0n, bytesOf2.moved());
  }

  /**
   * A deal in which no shard takes more than `limit`, if this way of dealing finds one.
   *
   * A shard at a time: first the test file with the largest tail that is left, then always the one that adds least for what it
   * would cost elsewhere, as long as the shard has room. One that is too long by itself behind what this shard builds, or would
   * wait too long for the heavy files that the shard has, is left for another shard. The light files go in last, each where it
   * adds least.
   */
  dealWithin(this: Pinned<Dealer>, limit: u64): Pinned<Vec<u32>> | null {
    const tails = this.tails;
    const sizes = this.reach.sizes;
    const tests = this.reach.testCount;
    const isHeavy = (test: usize): boolean => tails.bytesOfTest.room[test] >= maxU64(tails.lightBelow, 1n);
    const shardOf = pinned(vecOf(filled<u32>(tests, NO_SHARD)));
    const end = tests >>> 0;
    const heavyLeft = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      if (!isHeavy(item)) continue;
      heavyLeft.push(item);
    }
    const hasOf = pinned(roomy<Pinned<Vec<boolean>>>(this.shardCount));
    const bytesOf2 = pinned(vecOf(filled(this.shardCount, tails.coreBytes)));
    const runOf = pinned(vecOf(filled(this.shardCount, Run.default())));
    const each = pinned(new Vec<[u64, u32]>());
    const heavyOf = pinned(vecOf(madeTimes(this.shardCount, (): Pinned<Vec<[u64, u32]>> => each.clone())));
    const end2 = this.shardCount;
    for (let shard = 0; shard < end2; shard++) {
      const has = pinned(vecOf(filled(sizes.length, false)));
      // Of each test file, the bytes that it would add to this shard.
      const adds = heavyLeft.length === 0 ? pinned(new Vec<u64>()) : pinned(tails.bytesOfTest.clone());
      let isFirst: boolean = true;
      const tooLongHere = pinned(new Vec<u32>());
      for (;;) {
        const key = ([, test]: [usize, u32]): [i64, u32] => {
          const whole = wrapI64(tails.bytesOfTest.room[test]);
          if (isFirst) return [-whole, test];
          return [wrapI64(wrapI64(10n * wrapI64(adds.room[test])) - wrapI64(3n * whole)), test];
        };
        const all = heavyLeft.all();
        let best: [usize, u32] | null = null;
        let top: [i64, u32] | null = null;
        for (let item = 0; item < all.length; item++) {
          const allItem = all[item];
          const key2 = key([item, allItem]);
          let holds: boolean;
          if (top === null) {
            holds = true;
          } else {
            const x = key2[0];
            const topX = top[0];
            const x2 = key2[1];
            const x3 = top[1];
            holds = (orderOf(x, topX) || orderOf(x2, x3)) < 0;
          }
          if (holds) {
            best = [item, allItem];
            top = key2;
          }
        }
        if (best === null) break;
        const [at, foundBest] = best;
        const run = this.with(runOf.room[shard], heavyOf.room[shard].all(), foundBest);
        const bytes = wrapU64(bytesOf2.room[shard] + adds.room[foundBest]);
        if (this.cost(bytes, run) > limit) {
          const byItsSum: Run = new Run(run.sum, runOf.room[shard].longest, runOf.room[shard].heavyEnd);
          if (this.cost(bytes, byItsSum) <= limit) {
            tooLongHere.push(heavyLeft.swapRemoveNumber(at));
            continue;
          }
          if (isFirst) return null;
          break;
        }
        isFirst = false;
        heavyLeft.swapRemoveNumber(at);
        shardOf.room[foundBest] = shard >>> 0;
        runOf.room[shard] = run;
        if (this.costs.ofHeavy[foundBest] !== 0) heavyOf.room[shard].push([this.costs.ofRun[foundBest], this.costs.ofHeavy[foundBest]]);
        for (const file of tails.ofTest.room[foundBest].all()) {
          const old = has.room[file];
          has.room[file] = true;
          if (old) continue;
          bytesOf2.room[shard] = wrapU64(bytesOf2.room[shard] + sizes[file]);
          for (const test of tails.testsOf.room[file].all()) adds.room[test] = wrapU64(adds.room[test] - sizes[file]);
        }
      }
      heavyLeft.add(tooLongHere.all());
      tooLongHere.length = 0;
      hasOf.push(has);
    }
    if (heavyLeft.length !== 0) return null;
    const light = pinned(new Vec<usize>());
    for (let item = 0; item < tests; item++) {
      if (shardOf.room[item] !== NO_SHARD) continue;
      light.push(item);
    }
    sortPart(light.room, 0, light.length, (x, y) => {
      const bytes = tails.bytesOfTest.room[x];
      const run = this.costs.ofRun[x];
      const tailsBytes = tails.bytesOfTest.room[y];
      const run2 = this.costs.ofRun[y];
      const x2 = 0xffffffffffffffffn - bytes;
      const x3 = 0xffffffffffffffffn - tailsBytes;
      const x4 = 0xffffffffffffffffn - run;
      const x5 = 0xffffffffffffffffn - run2;
      return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x, y);
    });
    for (const test of light.all()) {
      const addedTo = (shard: usize): u64 => {
        const all = tails.ofTest.room[test].all();
        let sum: u64 = 0n;
        for (const item of all) {
          if (!!hasOf.room[shard].room[item]) continue;
          sum += sizes[item];
        }
        return sum;
      };
      const end = this.shardCount;
      let best: [u64, u64, usize] | null = null;
      let top: [u64, u64, usize] | null = null;
      for (let i = 0; i < end; i++) {
        const added = addedTo(i);
        const run = this.with(runOf.room[i], heavyOf.room[i].all(), test);
        const item = this.cost(wrapU64(bytesOf2.room[i] + added), run);
        if (!(item <= limit)) continue;
        const key: [u64, u64, usize] = [added, item, i];
        let holds: boolean;
        if (top === null) {
          holds = true;
        } else {
          const x = key[0];
          const topX = top[0];
          const keyX = key[1];
          const x2 = top[1];
          const x3 = key[2];
          const x4 = top[2];
          holds = (orderOf(x, topX) || orderOf(keyX, x2) || orderOf(x3, x4)) < 0;
        }
        if (holds) {
          best = [added, item, i];
          top = key;
        }
      }
      if (best === null) return null;
      const [added, , shard] = best;
      shardOf.room[test] = shard >>> 0;
      bytesOf2.room[shard] = wrapU64(bytesOf2.room[shard] + added);
      const next = this.with(runOf.room[shard], heavyOf.room[shard].all(), test);
      runOf.room[shard] = next;
      if (this.costs.ofHeavy[test] !== 0) heavyOf.room[shard].push([this.costs.ofRun[test], this.costs.ofHeavy[test]]);
      for (const file of tails.ofTest.room[test].all()) hasOf.room[shard].room[file] = true;
    }
    return shardOf;
  }
}

const NO_SHARD: u32 = 0xffffffff;

/** `otherwise`: the shard of each test file as `--shard` deals without `--aot`. The deal is that one unless another is shorter. */
export function shardsByReachDeal(reach: Reach, costs: Costs, shardCount: usize, otherwise: Pinned<Vec<u32>>): Pinned<Deal> {
  const dealer = pinned(new Dealer(reach, costs, Tails.find(reach), shardCount));
  const best = dealer.weigh(otherwise);
  // Shorter, or as long and with less to build in all.
  const keepIfBetter = (best: Pinned<Deal>, found: Pinned<Deal>): void => {
    const key = (deal: Pinned<Deal>): [u64, u64] => {
      const longest = deal.longest;
      const all = deal.bytesOf.all();
      let sum: u64 = 0n;
      for (const item of all) sum += item;
      return [longest, sum];
    };
    const foundKey = key(found);
    const bestKey = key(best);
    const x = foundKey[0];
    const bestKeyX = bestKey[0];
    const foundKeyX = foundKey[1];
    const x2 = bestKey[1];
    if ((orderOf(x, bestKeyX) || orderOf(foundKeyX, x2)) < 0) {
      best.become(found);
      return;
    }
  };
  // No deal is shorter than the core's build with an equal share of the runs, or with the longest file.
  const all = costs.ofRun;
  let sum: u64 = 0n;
  for (const item of all) sum += item;
  const x: u64 = sum / u64(shardCount);
  const ofRun = costs.ofRun;
  let best2: u64 | null = null;
  let top: u64 | null = null;
  for (const item of ofRun) {
    if (top === null || orderOf(item, top) >= 0) {
      best2 = item;
      top = item;
    }
  }
  const least = new Run(x, best2 ?? 0n, 0n);
  const shortest = dealer.cost(dealer.tails.coreBytes, least);
  let tooShort = saturatingSubU64(shortest, 1n);
  let reached = best.longest;
  // So many limits are tried at once, each by itself, and the lowest that has a deal counts: which thread is through first has
  // no say. The first time, the length of the other deal is among them: a deal as long with less to build is the better one.
  let triesWhatIsReached: boolean = true;
  while (triesWhatIsReached || saturatingSubU64(reached, tooShort) > 1n + reached / 0x100n) {
    const step = maxU64(saturatingSubU64(reached, tooShort) / (LIMITS_AT_ONCE + 1n), 1n);
    const end = LIMITS_AT_ONCE + 1n;
    const limits = pinned(new Vec<u64>());
    for (let i: u64 = 1n; i < end; i++) {
      const item = wrapU64(tooShort + wrapU64(i * step));
      if (!(item < reached)) break;
      limits.push(item);
    }
    const old = triesWhatIsReached;
    triesWhatIsReached = false;
    if (old) limits.push(reached);
    const madeTimes2 = pinned(vecOf(madeTimes(limits.length, (): Pinned<Vec<u32>> | null => null)));
    const threads = pinned(roomy<[usize, Pinned<Vec<u32>> | null]>(limits.length));
    const refused = pinned(new Vec<usize>());
    const all = limits.all();
    for (let at = 0; at < all.length; at++) {
      const limit = all[at];
      const started = dealer.dealWithin(limit);
      threads.push([at, started]);
    }
    // The system gives fewer threads, or none, at a limit of them: this thread tries what is left while the others try theirs.
    for (const at of refused.all()) {
      const next = dealer.dealWithin(limits.room[at]);
      madeTimes2.room[at] = next;
    }
    const threadsAll = threads.all();
    for (const [at, started] of threadsAll) {
      let result: Pinned<Vec<u32>> | null;
      try {
        result = started;
      } catch (e) {
        if (!(e instanceof ThrownBoxDynAny)) throw e;
        unreachable();
      }
      madeTimes2.room[at] = result;
    }
    const all2 = madeTimes2.all();
    const at = positionFrom(0, all2.length, i => all2[i] !== null);
    if (at === null) {
      tooShort = limits.length > 0 ? limits.room[limits.length - 1] : reached;
      continue;
    }
    if (at > 0) tooShort = limits.room[at - 1];
    const oldMadeTime = madeTimes2.room[at];
    madeTimes2.room[at] = null;
    const shardOf = oldMadeTime!;
    keepIfBetter(best, dealer.weigh(shardOf));
    reached = minU64(limits.room[at], best.longest);
  }
  return best;
}

const LIMITS_AT_ONCE: u64 = 15n;
