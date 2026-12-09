"use on demand";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { u64 } from "dough";
import { equalsValue } from "../../../ahead.ts";
import { dropWaitingForBytes } from "../../../common/members.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../rustc-hash.ts";
import type { WaitingForBytes } from "../../../runtime/api/archive.ts";
import type { BunTest } from "../../../runtime/test-runner/bun-test.ts";
import type { ExecutionObject, ExecutionValue } from "../../../sema/import-sites/alternatives/execution.ts";
import type { Dir } from "../../../sys/dir.ts";

function dropBunTest(bunTest: BunTest): void {
  bunTest.timer.drop();
}

export class SharedAliasingEffect<T, U> implements Value {
  constructor(
    public isCloned: boolean,
    /** It is right if there is something to do at the end. */
    public owners: usize,
    public link: Pinned<Link<T, U>> | null,
    readonly value: U,
  ) {}
}

export class Rc<T, U> implements Value {
  constructor(public it: Pinned<SharedAliasingEffect<T, U>>) {}

  become(this: Pinned<Rc<T, U>>, other: Rc<T, U>): void {
    this.it = other.it;
  }

  eqRcExecutionValue(
    this: Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
    other: Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
  ): boolean {
    "use inline";
    return equalsValue(this.it.value.value, other.it.value.value);
  }

  eqRcExecutionValue_2(this: Pinned<Rc<Bytes, Bytes>>, other: Pinned<Rc<Bytes, Bytes>>): boolean {
    return isSame(this.it.value, other.it.value);
  }

  hash(this: Pinned<Rc<Bytes, Bytes>>, other: Pinned<FxHasher>): void {
    "use inline";
    other.writeUsize(this.it.value.length);
    other.write(this.it.value);
  }

  hashOne(this: Pinned<Rc<Bytes, Bytes>>): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash(state);
    return state.finish();
  }

  static new(value: BunTest): Pinned<Rc<BunTest, BunTest>> {
    return Rc.ofBunTest(value);
  }

  static newMaybeWaitingForBytes(
    value: Pinned<WaitingForBytes> | null,
  ): Pinned<Rc<Pinned<WaitingForBytes> | null, Gc<Ref<Pinned<WaitingForBytes> | null>>>> {
    "use inline";
    return Rc.ofMaybeWaitingForBytes(boxed(value));
  }

  static newDir(value: Pinned<Dir>): Pinned<Rc<Pinned<Dir>, Pinned<Dir>>> {
    return Rc.ofDir(value);
  }

  static of<T, U>(value: U): Pinned<Rc<T, U>> {
    "use inline";
    return new Rc<T, U>(new SharedAliasingEffect<T, U>(/* isCloned */ false, /* owners */ 1, /* link */ null, value));
  }

  static ofBunTest(value: BunTest): Pinned<Rc<BunTest, BunTest>> {
    "use inline";
    return new Rc<BunTest, BunTest>(
      new SharedAliasingEffect<BunTest, BunTest>(/* isCloned */ false, /* owners */ 1, /* link */ null, value),
    );
  }

  static ofMaybeWaitingForBytes(
    value: Gc<Ref<Pinned<WaitingForBytes> | null>>,
  ): Pinned<Rc<Pinned<WaitingForBytes> | null, Gc<Ref<Pinned<WaitingForBytes> | null>>>> {
    return new Rc<Pinned<WaitingForBytes> | null, Gc<Ref<Pinned<WaitingForBytes> | null>>>(
      new SharedAliasingEffect<Pinned<WaitingForBytes> | null, Gc<Ref<Pinned<WaitingForBytes> | null>>>(
        /* isCloned */ false,
        /* owners */ 1,
        /* link */ null,
        value,
      ),
    );
  }

  static ofDir(value: Pinned<Dir>): Pinned<Rc<Pinned<Dir>, Pinned<Dir>>> {
    "use inline";
    return new Rc<Pinned<Dir>, Pinned<Dir>>(
      new SharedAliasingEffect<Pinned<Dir>, Pinned<Dir>>(/* isCloned */ false, /* owners */ 1, /* link */ null, value),
    );
  }

  static another<T, U>(it: Pinned<SharedAliasingEffect<T, U>>): Pinned<Rc<T, U>> {
    "use inline";
    it.isCloned = true;
    it.owners += 1;
    return new Rc<T, U>(it);
  }

  static makeMut_2<T extends { cloneClone(): T }>(this_: Pinned<Rc<T, T>>): T {
    "use inline";
    if (this_.it.isCloned) this_.become(Rc.of<T, T>(this_.it.value.cloneClone()));
    return this_.it.value;
  }

  static makeMut<T>(this_: Pinned<Rc<T, T>>, clone: (self: T) => T): T {
    if (this_.it.isCloned) this_.become(Rc.of<T, T>(clone(this_.it.value)));
    return this_.it.value;
  }

  drop(this: Pinned<Rc<BunTest, BunTest>>): void {
    const it = this.it;
    it.owners--;
    if (it.owners === 0) {
      const link = it.link;
      if (link !== null) link.to = null as Pinned<SharedAliasingEffect<BunTest, BunTest>> | null;
      dropBunTest(it.value);
    }
  }

  [Symbol.dispose](this: Pinned<Rc<BunTest, BunTest>>): void {
    "use inline";
    this.drop();
  }

  drop_2(this: Pinned<Rc<Pinned<WaitingForBytes> | null, Gc<Ref<Pinned<WaitingForBytes> | null>>>>): void {
    const it = this.it;
    it.owners--;
    if (it.owners === 0) {
      const link = it.link;
      if (link !== null)
        link.to = null as Pinned<SharedAliasingEffect<Pinned<WaitingForBytes> | null, Gc<Ref<Pinned<WaitingForBytes> | null>>>> | null;
      const box = it.value;
      const gone = box.value;
      if (gone !== null && gone !== null) dropWaitingForBytes(gone);
    }
  }

  drop_3(this: Pinned<Rc<Pinned<Dir>, Pinned<Dir>>>): void {
    const it = this.it;
    it.owners--;
    if (it.owners === 0) {
      const link = it.link;
      if (link !== null) link.to = null as Pinned<SharedAliasingEffect<Pinned<Dir>, Pinned<Dir>>> | null;
      it.value.drop();
    }
  }

  static default_2<T>(defaultT_: () => T): Pinned<Rc<T, T>> {
    return Rc.of<T, T>(defaultT_());
  }

  static default_3<T>(defaultT_: () => T): Pinned<Rc<T, Gc<Ref<T>>>> {
    "use inline";
    return Rc.of<T, Gc<Ref<T>>>(boxed(defaultT_()));
  }

  static default<T>(defaultT_: () => T): Pinned<Rc<T, T>> {
    return Rc.of<T, T>(defaultT_());
  }

  eqRcExecutionObject(
    this: Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>,
    other: Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>,
  ): boolean {
    return this.it.value.eq(other.it.value);
  }

  hash2(this: Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>, state: Pinned<FxHasher>): void {
    this.it.value.hash(state);
  }

  static default2<T>(): Pinned<Rc<Lasting<T[]>, Lasting<T[]>>> {
    return Rc.of<Lasting<T[]>, Lasting<T[]>>([]);
  }
}

export class Link<T, U> implements Value {
  constructor(public to: Pinned<SharedAliasingEffect<T, U>> | null) {}
}

export class RcWeakBunTest implements Value {
  constructor(readonly link: Pinned<Link<BunTest, BunTest>>) {}
}

export class OfRcU8s {
  static hashOne(self: Pinned<Rc<Bytes, Bytes>>): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Pinned<Rc<Bytes, Bytes>>, other: Pinned<Rc<Bytes, Bytes>>): boolean {
    "use inline";
    return self.eqRcExecutionValue_2(other);
  }
}
