"use on demand";
import { Ptr } from "../../../../rust/pointers.ts";
import type { ItemOf } from "../../../../rust/vec.ts";
import type { GenericPath } from "../../../paths/path.ts";
import type { HeapBackend } from "../../../paths/path-backend.ts";

export class ToValueOfLocalKeyOnceCellOptionGenericPathHeapBackendU8StyleFalse extends Ptr<
  Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined
> {
  constructor(private readonly it: Pinned<LocalKey<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>>) {
    super();
  }

  get(): Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined {
    return this.it.value;
  }

  set(x: Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined): void {
    this.it.value = x;
  }
}

export class LocalKey<T> implements Value {
  constructor(public value: T) {}
}

export class LocalKey3<T, U extends number> implements Value {
  constructor(readonly value: Inline<Lasting<ItemOf<T>[]>, U>) {}
}

export class LocalKey2<T> implements Value {
  constructor(readonly value: Inline<T>) {}
}
