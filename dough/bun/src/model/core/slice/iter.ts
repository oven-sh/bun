"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import type { SliceOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { FileChange } from "../../../runtime/cli/pm-diff-command.ts";

export class RSplitN implements Value {
  constructor(
    public rest: Bytes | null,
    public left: usize,
    public pred: (a: u8) => boolean,
  ) {}

  next(this: Pinned<RSplitN>): Bytes | null {
    if (this.left < 1) return null;
    this.left -= 1;
    const rest = this.rest;
    this.rest = null as Bytes | null;
    if (rest === null) return null;
    const at = lastPositionFrom(0, rest.length, i => this.pred(rest[i]));
    if (!(at !== null && this.left > 0)) return rest;
    this.rest = rest.subarray(0, at);
    return rest.subarray(at + 1);
  }
}

export class ChunkByMut<T> implements Value {
  constructor(
    public rest: Lasting<T[]>,
    public pred: (a: T, b: T) => boolean,
  ) {}

  next(this: Pinned<ChunkByMut<T>>): Lasting<T[]> | null {
    const len = this.rest.length;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, len]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      if (!this.pred(this.rest[item - 1], this.rest[item])) {
        found = item;
        break;
      }
    }
    const end2 = found ?? len;
    const old = this.rest;
    this.rest = [];
    const first = subarray(old, 0, end2);
    const rest = subarray(old, end2);
    this.rest = rest;
    return len > 0 ? first : null;
  }
}

export class SplitInclusiveMut implements Value {
  constructor(
    readonly rest: Lasting<Pinned<FileChange>[]>,
    readonly pred: (a: Pinned<FileChange>) => boolean,
  ) {}

  withRest(value: Lasting<Pinned<FileChange>[]>): SplitInclusiveMut {
    "use inline";
    return new SplitInclusiveMut(value, this.pred);
  }
}

export class RSplit implements Value {
  constructor(readonly value: Inline<Pinned<Split<u8, Bytes>>>) {}
}

export class SplitN implements Value {
  constructor(
    readonly first: Inline<Pinned<Split<u8, Bytes>>>,
    public second: usize,
  ) {}

  next(this: Pinned<SplitN>): Bytes | null {
    if (this.second < 1) return null;
    this.second -= 1;
    if (this.second > 0) return this.first.next_2();
    const old = this.first.isDone;
    this.first.isDone = true;
    return !old ? this.first.rest : null;
  }
}

export class Split<T, U extends SliceOf<T>> implements Value {
  constructor(
    public rest: U,
    public pred: (a: T) => boolean,
    public isDone: boolean,
  ) {}

  clone(this: Pinned<Split<T, U>>): Split<T, U> {
    return new Split<T, U>(this.rest, this.pred, this.isDone);
  }

  next<T>(this: Pinned<Split<T, Lasting<T[]>>>): Lasting<T[]> | null {
    if (this.isDone) return null;
    const all = this.rest;
    const end = all.length;
    for (let i = 0; i < end; i++) {
      if (this.pred(all[i])) {
        this.rest = subarray(all, i + 1);
        return subarray(all, 0, i);
      }
    }
    this.isDone = true;
    return all;
  }

  next_2(this: Pinned<Split<u8, Bytes>>): Bytes | null {
    if (this.isDone) return null;
    const all = this.rest;
    const end = all.length;
    for (let i = 0; i < end; i++) {
      if (this.pred(all[i])) {
        this.rest = all.subarray(i + 1);
        return all.subarray(0, i);
      }
    }
    this.isDone = true;
    return all;
  }

  nextBack(this: Pinned<Split<u8, Bytes>>): Bytes | null {
    if (this.isDone) return null;
    const all = this.rest;
    const end = all.length;
    for (let i = end - 1; i >= 0; i--) {
      if (this.pred(all[i])) {
        this.rest = all.subarray(0, i);
        return all.subarray(i + 1);
      }
    }
    this.isDone = true;
    return all;
  }
}
