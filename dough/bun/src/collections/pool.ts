"use on demand";
import { failureOf } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import {
  Registry__ObjectPoolStorage as Npm__ObjectPoolStorage,
  StringVoidMap,
  VisitedMap,
  Visited__ObjectPoolStorage as PrettyFormat__ObjectPoolStorage,
  __ObjectPoolStorage as Parser__ObjectPoolStorage,
  fileStderr,
  fileWriteFmt,
} from "../ahead.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { type ScopeGuard, guard } from "../model/scopeguard.ts";

function objectPoolTypeReset<T extends ObjectPoolType>(self: T): void {
  "use inline";
  if (self instanceof MutableString) return mutableStringReset(self);
  return self.reset();
}

type ObjectPoolType = MutableString | { reset(): void };

/** A pooled value, with its link in the free list. */
export class Node<T_> implements Value {
  constructor(
    /** `null` outside the free list, whose `Drop` unlinks a node before it drops it. */
    public next: Pinned<Node<T_>> | null,
    readonly data: Inline<T_>,
  ) {}

  static new<T_ extends { moved(): T_ }>(data: T_): Pinned<Node<T_>> {
    return new Node<T_>(null, data.moved());
  }
}

const LOG_ALLOCATIONS: boolean = false;

/** Per-pool mutable state. */
export class DataStruct<T_> implements Value {
  constructor(
    public first: Pinned<Node<T_>> | null,
    public count: usize,
  ) {}

  moved(): DataStruct<T_> {
    return new DataStruct<T_>(this.first, this.count);
  }

  static default<T_>(): DataStruct<T_> {
    return new DataStruct<T_>(null, 0);
  }

  prepend(this: Pinned<DataStruct<T_>>, node: Pinned<Node<T_>>): void {
    "use inline";
    const next = this.first;
    this.first = null as Pinned<Node<T_>> | null;
    this.first = node;
    this.first.next = next;
  }

  popFirst(this: Pinned<DataStruct<T_>>): Pinned<Node<T_>> | null {
    const first = this.first;
    this.first = null as Pinned<Node<T_>> | null;
    if (first === null) return null;
    const old = first.next;
    first.next = null;
    this.first = old;
    return first;
  }
}

/**
 * RAII handle for a pooled `T`. Derefs to the inner value; on `Drop`, the
 * node is returned to its pool.
 */
export class PoolGuard<T_> implements Value {
  constructor(readonly node: Inline<Pinned<ScopeGuard<Pinned<Node<T_>>, (a: Pinned<Node<T_>>) => void>>>) {}
}

function objectPoolData<T_, R, SClass extends { with(f: (a: Pinned<DataStruct<T_>>) => R): R }>(
  f: (a: Pinned<DataStruct<T_>>) => R,
  classOfS: SClass,
): R {
  return classOfS.with(f);
}

function objectPoolGetIfExists<
  T_ extends ObjectPoolType,
  MAX_COUNT_ extends Exact<number>,
  SClass extends { with(f: (a: Pinned<DataStruct<T_>>) => Pinned<Node<T_>> | null): Pinned<Node<T_>> | null },
>(classOfS: SClass, maxCount: MAX_COUNT_): Pinned<Node<T_>> | null {
  return objectPoolData<T_, Pinned<Node<T_>> | null, SClass>(cell => {
    const node = cell.popFirst();
    if (node === null) return null;
    objectPoolTypeReset(node.data);
    if (maxCount > 0) cell.count = Math.max(cell.count - 1, 0);
    return node;
  }, classOfS);
}

/** Pop a node from the free list or allocate a fresh one. */
function objectPoolGetNode(): Pinned<Node<Pinned<MutableString>>> {
  const node = objectPoolGetIfExists<Pinned<MutableString>, 8, typeof Npm__ObjectPoolStorage>(Npm__ObjectPoolStorage, 8);
  if (node !== null) return node;
  if (LOG_ALLOCATIONS) {
    failureOf(() => fileWriteFmt(fileStderr(), `Allocate bun_core::string::mutable_string::MutableString - 24 bytes\n`), ThrownErrorError);
  }
  return Node.new(pinned(mutableStringInit()));
}

/** Pop a node from the free list or allocate a fresh one. */
function objectPoolGetNode_StringVoidMapTrue32__ObjectPoolStorage(): Pinned<Node<Pinned<StringVoidMap>>> {
  const node = objectPoolGetIfExists<Pinned<StringVoidMap>, 32, typeof Parser__ObjectPoolStorage>(Parser__ObjectPoolStorage, 32);
  if (node !== null) return node;
  if (LOG_ALLOCATIONS) {
    failureOf(() => fileWriteFmt(fileStderr(), `Allocate bun_js_parser::parser::StringVoidMap - 32 bytes\n`), ThrownErrorError);
  }
  return Node.new(pinned(StringVoidMap.init()));
}

/** Pop a node from the free list or allocate a fresh one. */
export function objectPoolGetNode_VisitedMapTrue16Visited__ObjectPoolStorage(): Pinned<Node<Pinned<VisitedMap>>> {
  const node = objectPoolGetIfExists<Pinned<VisitedMap>, 16, typeof PrettyFormat__ObjectPoolStorage>(PrettyFormat__ObjectPoolStorage, 16);
  if (node !== null) return node;
  if (LOG_ALLOCATIONS) {
    failureOf(
      () => fileWriteFmt(fileStderr(), `Allocate bun_runtime::test_runner::pretty_format::visited::Map - 56 bytes\n`),
      ThrownErrorError,
    );
  }
  return Node.new(VisitedMap.init());
}

/**
 * RAII front-door: pop or allocate a node and wrap it in a `PoolGuard`
 * that returns it to this pool on `Drop`.
 */
export function objectPoolGet(): PoolGuard<Pinned<MutableString>> {
  "use inline";
  return new PoolGuard<Pinned<MutableString>>(guard<Pinned<Node<Pinned<MutableString>>>>(objectPoolGetNode(), objectPoolRelease));
}

/**
 * RAII front-door: pop or allocate a node and wrap it in a `PoolGuard`
 * that returns it to this pool on `Drop`.
 */
export function objectPoolGet_StringVoidMapTrue32__ObjectPoolStorage(): PoolGuard<Pinned<StringVoidMap>> {
  "use inline";
  return new PoolGuard<Pinned<StringVoidMap>>(
    guard<Pinned<Node<Pinned<StringVoidMap>>>>(
      objectPoolGetNode_StringVoidMapTrue32__ObjectPoolStorage(),
      objectPoolRelease_StringVoidMapTrue32__ObjectPoolStorage,
    ),
  );
}

/** Return a node to the pool's free list (or free it if the pool is full). */
function objectPoolRelease(node: Pinned<Node<Pinned<MutableString>>>): void {
  const overflowed = objectPoolData<Pinned<MutableString>, Pinned<Node<Pinned<MutableString>>> | null, typeof Npm__ObjectPoolStorage>(
    cell => {
      if (8 > 0 && cell.count >= 8) {
        if (LOG_ALLOCATIONS) {
          failureOf(
            () => fileWriteFmt(fileStderr(), `Free bun_core::string::mutable_string::MutableString - 24 bytes\n`),
            ThrownErrorError,
          );
        }
        return node;
      }
      if (8 > 0) cell.count = saturatingAddUsize(cell.count, 1);
      cell.prepend(node);
      return null;
    },
    Npm__ObjectPoolStorage,
  );
}

/** Return a node to the pool's free list (or free it if the pool is full). */
function objectPoolRelease_StringVoidMapTrue32__ObjectPoolStorage(node: Pinned<Node<Pinned<StringVoidMap>>>): void {
  const overflowed = objectPoolData<Pinned<StringVoidMap>, Pinned<Node<Pinned<StringVoidMap>>> | null, typeof Parser__ObjectPoolStorage>(
    cell => {
      if (32 > 0 && cell.count >= 32) {
        if (LOG_ALLOCATIONS) {
          failureOf(() => fileWriteFmt(fileStderr(), `Free bun_js_parser::parser::StringVoidMap - 32 bytes\n`), ThrownErrorError);
        }
        return node;
      }
      if (32 > 0) cell.count = saturatingAddUsize(cell.count, 1);
      cell.prepend(node);
      return null;
    },
    Parser__ObjectPoolStorage,
  );
}

function mutableStringInit(): MutableString {
  return MutableString.init2048().moved();
}

function mutableStringReset(self: Pinned<MutableString>): void {
  self.reset();
}
