"use on demand";
import { unreachable } from "../../../../rust/core.ts";
import { defined } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../../rust/threads.ts";
import { addressOfElement, catchUp } from "dough";

export class LazyLock<T, U, V> implements Value {
  readonly valueAt: Inline<Lasting<U[]>, 1>;

  get value(): U {
    return this.valueAt[0];
  }

  set value(x: U) {
    this.valueAt[0] = x;
  }

  constructor(
    value: U,
    readonly init: () => V,
  ) {
    this.valueAt = [value];
  }

  deref(this: Pinned<LazyLock<V, V | null, V>>): V {
    "use inline";
    if (this.valueAt[0] === null) lazyLockFillHere(this);
    return this.valueAt[0]!;
  }

  deref_3(this: Pinned<LazyLock<V, V | undefined, V>>): V {
    "use inline";
    const isSet = this.valueAt[0] !== undefined;
    catchUp();
    if (!isSet) lazyLockFillHere3(this);
    const isSet2 = this.valueAt[0] !== undefined;
    catchUp();
    if (!isSet2) unreachable();
    return defined(this.valueAt[0]);
  }

  deref_2(this: Pinned<LazyLock<V, V | null, V>>): V {
    "use inline";
    const isSet = this.valueAt[0] !== null;
    catchUp();
    if (!isSet) lazyLockFillHere2(this);
    const isSet2 = this.valueAt[0] !== null;
    catchUp();
    if (!isSet2) unreachable();
    return this.valueAt[0]!;
  }

  derefTrue(this: Pinned<LazyLock<true, true | null, void>>): void {
    "use inline";
    const isSet = this.valueAt[0] !== null;
    catchUp();
    if (!isSet) lazyLockFillHere_ThreadPoolFn(this);
  }
}

function lazyLockFillHere<T>(self: Pinned<LazyLock<T, T | null, T>>): void {
  "use alone";
  "use among threads";
  makeOnce(self.valueAt, 0, () => self.init());
}

function lazyLockFillHere3<T>(self: Pinned<LazyLock<T, T | undefined, T>>): void {
  "use alone";
  "use among threads";
  if (self.valueAt[0] === undefined) {
    const turn = beginOnce(addressOfElement(self.valueAt, 0));
    try {
      if (self.valueAt[0] === undefined) {
        self.valueAt[0] = undefined as T | undefined;
        self.valueAt[0] = self.init();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
}

function lazyLockFillHere2<T>(self: Pinned<LazyLock<T, T | null, T>>): void {
  "use alone";
  "use among threads";
  makeOnce(self.valueAt, 0, () => self.init());
  catchUp();
}

function lazyLockFillHere_ThreadPoolFn(self: Pinned<LazyLock<true, true | null, void>>): void {
  "use alone";
  "use among threads";
  makeOnce(self.valueAt, 0, () => {
    self.init();
    return true;
  });
  catchUp();
}
