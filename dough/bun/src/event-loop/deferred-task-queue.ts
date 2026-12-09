"use on demand";
import { Vec } from "../../rust/vec.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { optionNonNullc_voidEq, optionNonNullc_voidHash } from "../common/answers.ts";

export class DeferredTaskQueue implements Value {
  constructor(
    /** No borrow spans a callback, which reaches this queue again. */
    readonly map: Inline<Pinned<ArrayHashMap<unknown | null, (a: unknown) => boolean>>>,
    public postedSinceRun: boolean,
    /** The slot whose callback is running. 0 outside of `run`. */
    public cursor: usize,
    public passes: u32,
  ) {}

  moved(): DeferredTaskQueue {
    return new DeferredTaskQueue(this.map.moved(), this.postedSinceRun, this.cursor, this.passes);
  }

  become(this: Pinned<DeferredTaskQueue>, other: DeferredTaskQueue): void {
    this.map.become(other.map);
    this.postedSinceRun = other.postedSinceRun;
    this.cursor = other.cursor;
    this.passes = other.passes;
  }

  static default(): Pinned<DeferredTaskQueue> {
    "use inline";
    return new DeferredTaskQueue(
      ArrayHashMap.default2<unknown | null, (a: unknown) => boolean, AutoContext, typeof AutoContext>(AutoContext),
      /* postedSinceRun */ false,
      /* cursor */ 0,
      /* passes */ 0,
    );
  }

  unregisterTask(this: Pinned<DeferredTaskQueue>, ctx: unknown | null): boolean {
    // Order is irrelevant for this map's contract (see file doc), so
    // swap-remove is fine and O(1).
    const map = this.map;
    const index = map.getIndex(ctx, optionNonNullc_voidHash, optionNonNullc_voidEq);
    if (index === null) return false;
    // The swap moves the last task to a slot that `run` has passed.
    if (index < this.cursor) this.countAsPosted();
    map.swapRemoveAtAUnknownBoolean(index);
    return true;
  }

  /** For a task that keeps its entry for work that arrived while it ran. */
  countAsPosted(this: Pinned<DeferredTaskQueue>): void {
    this.postedSinceRun = true;
  }
}

export function deferredTaskQueueRun(self: Pinned<DeferredTaskQueue>): void {
  "use alone";
  self.passes = (self.passes + 1) >>> 0;
  self.postedSinceRun = false;
  const outerCursor = self.cursor;
  // Callbacks may re-entrantly mutate `this.map` (see the re-entrancy
  // note in the file doc), so re-read `len()` every iteration and
  // re-check slot `i` after each callback. `remaining` is a livelock bound.
  let i: usize = 0;
  let map: Pinned<ArrayHashMap<unknown | null, (a: unknown) => boolean>> = self.map;
  let remaining: usize = map.len();
  while (remaining > 0 && i < map.len()) {
    remaining--;
    const key = map.getKeys()[i];
    if (key === null) {
      map.swapRemoveAtAUnknownBoolean(i);
      continue;
    }
    const at = i;
    const task = map.getValues<(a: unknown) => boolean, Vec<(a: unknown) => boolean>, (a: unknown) => boolean>()[at];
    self.cursor = i;
    const keep = task(key);
    map = self.map;
    if (!keep) {
      // `key` may already be gone (callback unregistered it) or may
      // have moved; remove by key, not index.
      map.swapRemoveAUnknownBoolean(key);
    } else {
      const keys = map.getKeys();
      let holds: boolean = false;
      if (i < keys.length) {
        const keysKey = keys[i];
        holds = keysKey === null || key === null ? keysKey === null && key === null : keysKey === key;
      }
      if (holds) i++;
    }
  }
  self.cursor = outerCursor;
}
