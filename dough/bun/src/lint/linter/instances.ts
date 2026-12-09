"use on demand";
"use among threads";
import { log32 } from "../../../rust/integers.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { addressOfElement, catchUp } from "dough";
import type { RuleInstance } from "../runner.ts";
import { type Json, jsonEq } from "../../sema/json.ts";
import { GuardedBy } from "../../threading/guarded.ts";

/** A slot in a linter's table. */
export type InstancesInstance = u32;

/** The number of slots in the first chunk. Each later chunk has twice as many as the one before. */
const FIRST: u32 = 64;

export class Instances implements Value {
  constructor(
    /** Nothing in it ever moves, so it can be read while another thread adds to it. */
    readonly chunks: Inline<Lasting<(Lasting<(RuleInstance | null)[]> | null)[]>, 26>,
    readonly made: Inline<Pinned<GuardedBy<Pinned<InstanceIndex>, InstanceIndex>>>,
  ) {}

  static new(): Instances {
    const all = pinned(new Vec<Lasting<(RuleInstance | null)[]> | null>());
    all.reserve(26);
    for (let i = 0; i < 26; i++) all.push(null);
    return new Instances(all.all().slice(), GuardedBy.new<Pinned<InstanceIndex>, InstanceIndex>(InstanceIndex.default()).moved());
  }

  get(this: Pinned<Instances>, it: InstancesInstance): RuleInstance | null {
    const slot2 = instanceSlot(it);
    const { chunk, at } = slot2;
    if (chunk >= 26) return null;
    const isSet = this.chunks[chunk] !== null;
    catchUp();
    if (!isSet) return null;
    const all = this.chunks[chunk]!;
    if (at >= all.length) return null;
    const allIsSet = all[at] !== null;
    catchUp();
    return allIsSet ? all[at]! : null;
  }

  /**
   * Returns the instance for the rule at `index` in the registry with `options`. `make` builds it if it doesn't
   * exist yet. Returns `null` if `make` does.
   */
  of(this: Pinned<Instances>, index: usize, options: Lasting<Json[]>, make: () => RuleInstance | null): InstancesInstance | null {
    using made = this.made.lock();
    if (made.unsynchronizedValue.byRule.length <= index) {
      const x = index + 1;
      const x2 = (): Pinned<Vec<[Lasting<Json[]>, u32]>> => {
        return new Vec<[Lasting<Json[]>, u32]>();
      };
      made.unsynchronizedValue.byRule.resizeWith(x, x2);
    }
    const found =
      made.unsynchronizedValue.byRule.room[index].all().find(item => isSameList(item[0], options, (x, y) => jsonEq(x, y))) ?? null;
    if (found !== null) return found[1];
    const rule = make();
    if (rule === null) return null;
    const instancesInstance = made.unsynchronizedValue.len;
    const slot2 = instanceSlot(instancesInstance);
    const { chunk, at } = slot2;
    if (this.chunks[chunk] === null) {
      const turn = beginOnce(addressOfElement(this.chunks, chunk));
      try {
        if (this.chunks[chunk] === null) {
          this.chunks[chunk] = null;
          const end = (FIRST << chunk) >>> 0;
          const vec = pinned(new Vec<RuleInstance | null>());
          vec.reserve(end);
          for (let i = 0; i < end; i++) vec.push(null);
          this.chunks[chunk] = vec.all();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const slots = this.chunks[chunk]!;
    // No other thread has this slot.
    let isSet = false;
    const turn = beginOnce(addressOfElement(slots, at));
    try {
      if (slots[at] === null) {
        slots[at] = rule;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    made.unsynchronizedValue.len = (made.unsynchronizedValue.len + 1) >>> 0;
    made.unsynchronizedValue.byRule.room[index].push([options, instancesInstance]);
    return instancesInstance;
  }
}

class InstanceIndex implements Value {
  constructor(
    /** Indexed by a rule's index in the registry: the rule's instances so far, with their options. */
    readonly byRule: Inline<Pinned<Vec<Pinned<Vec<[Lasting<Json[]>, InstancesInstance]>>>>>,
    public len: u32,
  ) {}

  moved(): InstanceIndex {
    return new InstanceIndex(this.byRule.moved(), this.len);
  }

  static default(): InstanceIndex {
    "use inline";
    return new InstanceIndex(new Vec<Pinned<Vec<[Lasting<Json[]>, u32]>>>(), 0);
  }
}

/** An `Instance`'s location. */
class Slot implements Value {
  constructor(
    readonly chunk: usize,
    /** The index within the chunk. */
    readonly at: usize,
  ) {}
}

function instanceSlot(self: InstancesInstance): Slot {
  "use inline";
  const chunk = log32(Math.trunc(self / FIRST) + 1);
  return new Slot(chunk, (self - (Math.imul(FIRST, (((1 << chunk) >>> 0) - 1) >>> 0) >>> 0)) >>> 0);
}
