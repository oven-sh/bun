"use on demand";
import { NOTHING } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { swap, u64, wrapU64 } from "dough";
import { type DefaultPrng, defaultPrngInit, defaultPrngNextU64 } from "../../bun-core/util.ts";
import {
  type BunTest,
  type DescribeScope,
  type EntryId,
  Hooks,
  Only,
  type ScopeId,
  type SequenceEntry,
  type SequenceEntryId,
  type TestScheduleEntry,
  TestScheduleEntryKind,
  callingIsVitest,
} from "./bun-test.ts";
import { ConcurrentGroup, ExecutionSequence } from "./execution.ts";
import { hash } from "../../wyhash/index.ts";

export class Order implements Value {
  constructor(
    readonly buntest: BunTest,
    readonly groups: Inline<Pinned<Vec<Pinned<ConcurrentGroup>>>>,
    readonly sequences: Inline<Pinned<Vec<Pinned<ExecutionSequence>>>>,
    public previousGroupWasConcurrent: boolean,
    /** Set by `describe.shuffle` only, not by `--randomize`. */
    public shuffled: boolean,
    readonly cfg: Inline<Pinned<Config>>,
  ) {}

  static init(buntest: BunTest, cfg: Pinned<Config>): Pinned<Order> {
    "use inline";
    return new Order(
      buntest,
      /* groups */ new Vec<Pinned<ConcurrentGroup>>(),
      /* sequences */ new Vec<Pinned<ExecutionSequence>>(),
      /* previousGroupWasConcurrent */ false,
      /* shuffled */ false,
      cfg.moved(),
    );
  }

  /** Vitest doesn't run the hooks of a scope where every test is skipped, so `!runsATest` drops Vitest hooks. */
  generateAllOrder(this: Pinned<Order>, entries: Lasting<EntryId[]>, runsATest: boolean): AllOrderResult {
    const start = this.groups.length;
    for (const entry of entries) {
      if (!runsATest && callingIsVitest(this.buntest.entry(entry).calling)) continue;
      this.appendGroupOf(this.buntest.pushSequenceEntry(entry));
    }
    const end = this.groups.length;
    return new AllOrderResult(start, end);
  }

  appendGroupOf(this: Pinned<Order>, entry: SequenceEntryId): void {
    const sequencesStart = this.sequences.length;
    // add sequence to concurrentgroup
    this.sequences.push(ExecutionSequence.init(entry, null, 0, 0));
    const sequencesEnd = this.sequences.length;
    const failureSkipTo = this.groups.length + 1;
    // add a new concurrentgroup to order
    this.groups.push(ConcurrentGroup.init(sequencesStart, sequencesEnd, failureSkipTo));
    this.previousGroupWasConcurrent = false;
  }

  /** Uses an explicit stack instead of recursion, because `describe()` can nest arbitrarily deep. */
  generateOrderDescribe(this: Pinned<Order>, root: ScopeId, preload: Pinned<Hooks>): void {
    const open = pinned(new Vec<Pinned<OpenDescribe>>());
    const enterDescribe = this.enterDescribe(root);
    if (enterDescribe !== null) open.push(enterDescribe);
    for (;;) {
      const last = open.length - 1;
      if (open.length === 0) break;
      const frame = open.room[last];
      const at = frame.nextChild;
      if (at >= frame.children.length) {
        const openFrame = (open.length > 0 ? open.pop() : null)!;
        this.exitDescribe(openFrame);
        continue;
      }
      const testScheduleEntry = frame.children.room[at];
      frame.nextChild++;
      const base =
        testScheduleEntry.kind === TestScheduleEntryKind.Describe
          ? this.buntest.scope(testScheduleEntry.value).base
          : this.buntest.entry(testScheduleEntry.value).base;
      if (frame.scope.base.only === Only.Contains && base.only === Only.No) continue;
      if (testScheduleEntry.kind === TestScheduleEntryKind.Describe) {
        const describe = testScheduleEntry.value;
        const enterDescribe = this.enterDescribe(describe);
        if (enterDescribe !== null) open.push(enterDescribe);
      } else {
        const testCallback = testScheduleEntry.value;
        this.generateOrderTest(testCallback, open.all(), preload);
      }
    }
  }

  enterDescribe(this: Pinned<Order>, current: ScopeId): Pinned<OpenDescribe> | null {
    const current2 = this.buntest.scope(current);
    // do not schedule any tests in a failed describe scope
    if (current2.failed) return null;
    const hasCallback = current2.base.hasCallback;
    const useHooks = this.cfg.alwaysUseHooks || hasCallback;
    const hooks = pinned(current2.hooks.moved());
    current2.hooks.become(Hooks.default());
    // gather aroundAll
    const aroundallOrder = useHooks ? this.generateAllOrder(hooks.aroundAll.all(), hasCallback) : ALL_ORDER_RESULT_EMPTY;
    // gather beforeAll
    const beforeallOrder = useHooks ? this.generateAllOrder(hooks.beforeAll.all(), hasCallback) : ALL_ORDER_RESULT_EMPTY;
    // shuffle entries if randomize flag is set
    const children = pinned(current2.entries.taken());
    const randomize = this.cfg.randomize;
    const shuffle = current2.inherited.shuffle;
    if (!((shuffle !== null && !shuffle) || (shuffle === null && randomize === null))) {
      if (shuffle === null && randomize !== null) {
        const ref = new Ref<[u64, u64, u64, u64]>(this.cfg.randomize!);
        shuffleWithIndex(ref, children.all());
        this.cfg.randomize = ref.value;
      } else {
        // Uses its own PRNG, so `--seed` reproduces this order even though it also shuffles everything else.
        const name = hash(current2.base.name ?? NOTHING);
        let random = defaultPrngInit(wrapU64(this.cfg.seed + name));
        const ref = new Ref<[u64, u64, u64, u64]>(random);
        shuffleWithIndex(ref, children.all());
        random = ref.value;
        this.shuffled = true;
      }
    }
    return new OpenDescribe(
      /* scope */ current2,
      children.moved(),
      /* nextChild */ 0,
      hooks.moved(),
      useHooks,
      aroundallOrder,
      beforeallOrder,
    );
  }

  exitDescribe(this: Pinned<Order>, frame: Pinned<OpenDescribe>): void {
    const hasCallback = frame.scope.base.hasCallback;
    // update skip_to values for beforeAll to skip to the first afterAll
    frame.beforeallOrder.setFailureSkipTo(this);
    // gather afterAll
    const afterallOrder = frame.useHooks ? this.generateAllOrder(frame.hooks.afterAll.all(), hasCallback) : ALL_ORDER_RESULT_EMPTY;
    // update skip_to values for afterAll to skip the remaining afterAll items
    afterallOrder.setFailureSkipTo(this);
    // An aroundAll that fails before `runSuite()` skips to the teardown of the ones around it. Its own slot has no callback.
    frame.aroundallOrder.setFailureSkipTo(this);
    if (frame.useHooks) this.generateAllOrder(frame.hooks.aroundAllTeardown.all(), hasCallback);
    frame.scope.entries.become(frame.children);
  }

  /** `open` is the scopes around the test, outermost first. */
  generateOrderTest(this: Pinned<Order>, test: EntryId, open: Lasting<Pinned<OpenDescribe>[]>, preload: Pinned<Hooks>): void {
    const buntest = this.buntest;
    const entry = buntest.entry(test);
    const useEachHooks = entry.base.hasCallback;
    const list = pinned(new EntryList(buntest, null, null));
    // gather beforeEach (alternatively, this could be implemented recursively to make it less complicated)
    if (useEachHooks) {
      for (let i = open.length - 1; i >= 0; i--) {
        const p = open[i].hooks;
        // prepend in reverse so they end up in forwards order
        const all = p.beforeEach.all();
        for (let i2 = all.length - 1; i2 >= 0; i2--) {
          const hook = all[i2];
          list.prepend(hook);
        }
      }
      for (const p of [preload] as const) {
        const all = p.beforeEach.all();
        for (let i = all.length - 1; i >= 0; i--) {
          const hook = all[i];
          list.prepend(hook);
        }
      }
    }
    // gather aroundEach, which goes around every beforeEach
    if (useEachHooks) {
      for (let i = open.length - 1; i >= 0; i--) {
        const p = open[i].hooks;
        const all = p.aroundEach.all();
        for (let i2 = all.length - 1; i2 >= 0; i2--) {
          const hook = all[i2];
          list.prepend(hook);
        }
      }
      for (const p of [preload] as const) {
        const all = p.aroundEach.all();
        for (let i = all.length - 1; i >= 0; i--) {
          const hook = all[i];
          list.prepend(hook);
        }
      }
    }
    // append test
    // add entry to sequence
    const current = list.append(test);
    // gather afterEach
    if (useEachHooks) {
      for (let i = open.length - 1; i >= 0; i--) {
        const p = open[i].hooks;
        for (const hook of p.afterEach.all()) list.append(hook);
      }
      for (const p of [preload] as const) {
        for (const hook of p.afterEach.all()) list.append(hook);
      }
    }
    // set skip_to values
    let failureSkipPast: SequenceEntryId | null = current;
    let next: SequenceEntryId | null = list.first;
    const next2 = (): [SequenceEntryId, Pinned<SequenceEntry>] | null => {
      const id = next;
      if (id === null) return null;
      const sequenceEntry = buntest.sequenceEntry(id);
      next = sequenceEntry.next;
      return [id, sequenceEntry];
    };
    for (let i = next2(); i !== null; i = next2()) {
      const [id, sequenceEntry] = i;
      // Nothing inside an aroundEach that fails before `runTest()` runs, afterEach included.
      // we could consider matching skip_to in beforeAll to skip directly to the first afterAll from its own scope rather than skipping to the first afterAll from any scope
      sequenceEntry.failureSkipPast = buntest.entry(sequenceEntry.entry).around !== null ? list.last : failureSkipPast;
      if (failureSkipPast === id) failureSkipPast = null as u32 | null;
    }
    // add these as a single sequence
    const sequencesStart = this.sequences.length;
    // add sequence to concurrentgroup
    this.sequences.push(ExecutionSequence.init(list.first, current, entry.retryCount, entry.repeatCount));
    const sequencesEnd = this.sequences.length;
    // add or extend the concurrent group
    this.appendOrExtendConcurrentGroup(entry.base.concurrent, sequencesStart, sequencesEnd);
  }

  appendOrExtendConcurrentGroup(this: Pinned<Order>, concurrent: boolean, sequencesStart: usize, sequencesEnd: usize): void {
    // We capture the old value first, then assign immediately so it applies on every exit path.
    const prevWasConcurrent = this.previousGroupWasConcurrent;
    this.previousGroupWasConcurrent = concurrent;
    if (concurrent && this.groups.length !== 0) {
      const last = this.groups.length - 1;
      if (this.groups.length === 0) unreachable();
      const previousGroup = this.groups.room[last];
      if (prevWasConcurrent) {
        // extend the previous group to include this sequence
        if (previousGroup.tryExtend(sequencesStart, sequencesEnd)) return;
      }
    }
    const failureSkipTo = this.groups.length + 1;
    // otherwise, add a new concurrentgroup to order
    this.groups.push(ConcurrentGroup.init(sequencesStart, sequencesEnd, failureSkipTo));
  }
}

/** Tracks a describe scope whose children `generateOrderDescribe` is still scheduling. */
class OpenDescribe implements Value {
  constructor(
    readonly scope: Pinned<DescribeScope>,
    /** `scope.entries`, until `exitDescribe` puts them back. */
    readonly children: Inline<Pinned<Vec<TestScheduleEntry>>>,
    public nextChild: usize,
    readonly hooks: Inline<Pinned<Hooks>>,
    readonly useHooks: boolean,
    readonly aroundallOrder: AllOrderResult,
    readonly beforeallOrder: AllOrderResult,
  ) {}
}

class AllOrderResult implements Value {
  constructor(
    readonly start: usize,
    readonly end: usize,
  ) {}

  setFailureSkipTo(this_: Pinned<Order>): void {
    if (this.start === 0 && this.end === 0) return;
    const skipTo = this_.groups.length;
    const from = this.start;
    const to = this.end;
    for (let i = from; i < to; i++) {
      const group = this_.groups.room[i];
      group.failureSkipTo = skipTo;
    }
  }
}

export const ALL_ORDER_RESULT_EMPTY: AllOrderResult = new AllOrderResult(0, 0);

export class Config implements Value {
  constructor(
    public alwaysUseHooks: boolean,
    public randomize: DefaultPrng | null,
    readonly seed: u64,
  ) {}

  moved(): Config {
    return new Config(this.alwaysUseHooks, this.randomize, this.seed);
  }
}

/**
 * Forward Fisher-Yates: `i` from 0 to len-2, `j = intRangeLessThan(usize, i, len)`.
 * Must produce the identical permutation for the same xoshiro256++ state across Bun
 * versions so that `bun test --randomize --seed=N` stays reproducible.
 */
function shuffleWithIndex(r: Ref<DefaultPrng>, buf: Lasting<TestScheduleEntry[]>): void {
  if (buf.length < 2) return;
  const max = buf.length;
  let i: usize = 0;
  while (i < max - 1) {
    // intRangeLessThan(usize, i, max) == i + uintLessThan(usize, max - i)
    const j = i + usizeOf(uintLessThan(r, u64(max - i)));
    swap(buf, i, j);
    i++;
  }
}

/**
 * Exact port of `std.Random.uintLessThan(u64, lessThan)` — Lemire's debiased method
 * ("Lemire's (with an extra tweak from me)", http://www.pcg-random.org/posts/bounded-rands.html).
 * `r.int(u64)` on xoshiro256 is one `next()` call read little-endian, i.e. `next_u64()`.
 */
function uintLessThan(r: Ref<DefaultPrng>, lessThan: u64): u64 {
  let nextU642 = defaultPrngNextU64(r);
  let m: Wide = new Wide(nextU642, 0n).mul(new Wide(lessThan, 0n));
  let l = m.low;
  if (l < lessThan) {
    // -%less_than
    let t = wrapU64(0n - lessThan);
    if (t >= lessThan) {
      t = wrapU64(t - lessThan);
      if (t >= lessThan) t %= lessThan;
    }
    while (l < t) {
      nextU642 = defaultPrngNextU64(r);
      m = new Wide(nextU642, 0n).mul(new Wide(lessThan, 0n));
      l = m.low;
    }
  }
  return m.high;
}

class EntryList implements Value {
  constructor(
    readonly buntest: BunTest,
    public first: SequenceEntryId | null,
    public last: SequenceEntryId | null,
  ) {}

  prepend(this: Pinned<EntryList>, entry: EntryId): void {
    "use inline";
    const current = this.buntest.pushSequenceEntry(entry);
    const sequenceentry = this.buntest.sequenceEntry(current);
    sequenceentry.next = this.first;
    this.first = current;
    if (this.last === null) this.last = current;
  }

  append(this: Pinned<EntryList>, entry: EntryId): SequenceEntryId {
    const current = this.buntest.pushSequenceEntry(entry);
    const last = this.last;
    if (last !== null) {
      const sequenceentry = this.buntest.sequenceEntry(last);
      sequenceentry.next = current;
    } else {
      this.first = current;
    }
    this.last = current;
    return current;
  }
}
