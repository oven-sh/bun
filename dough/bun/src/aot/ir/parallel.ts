"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { type One, defined, oneOf } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import type { FileUnits } from "../compile/program-reach.ts";
import type { FileId } from "../../sema/program.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";

export function runSerially(count: usize, work: (a: usize) => void): void {
  "use inline";
  for (let index = 0; index < count; index++) work(index);
}

export function forEachMut2<T>(items: Lasting<T[]>, inParallel: (a: usize, b: (a: usize) => void) => void, work: (a: T) => void): void {
  const vec = pinned(new Vec<Pinned<GuardedBy2<T>>>());
  vec.reserve(items.length);
  for (const item of items) vec.push(GuardedBy2.new<T>(item));
  inParallel(vec.length, index => {
    using made = vec.room[index].lock();
    work(made.unsynchronizedValue);
    return;
  });
}

export function forEachMut<T>(items: Lasting<T[]>, inParallel: (a: usize, b: (a: usize) => void) => void, work: (a: Ref<T>) => void): void {
  const vec = pinned(new Vec<Pinned<GuardedBy2<One<T>>>>());
  vec.reserve(items.length);
  for (let i = 0; i < items.length; i++) vec.push(GuardedBy2.new<One<T>>(oneOf<T>(items, i)));
  inParallel(vec.length, index => {
    using made = vec.room[index].lock();
    const to = made.unsynchronizedValue;
    const ref = new Ref<T>(to[0]);
    work(ref);
    to[0] = ref.value;
    return;
  });
}

export function mapEach<T, R>(items: Pinned<Vec<T>>, inParallel: (a: usize, b: (a: usize) => void) => void, work: (a: T) => R): Vec<R> {
  const all = items.all();
  const slots = pinned(new Vec<[T | null, R | null]>());
  slots.reserve(all.length);
  for (const item of all) slots.push([item, null]);
  forEachMut<[T | null, R | null]>(slots.all(), inParallel, (given: Ref<[T | null, R | null]>): void => {
    const old = given.value[0];
    given.value = [null, given.value[1]];
    const next = old !== null ? work(old) : null;
    given.value = [given.value[0], next];
  });
  const take = (given: [T | null, R | null]): R => {
    return given[1]!;
  };
  const slotsAll = slots.all();
  const vec = pinned(new Vec<R>());
  vec.reserve(slotsAll.length);
  for (const item of slotsAll) vec.push(take(item));
  return vec.moved();
}

export function mapEach2<R>(items: Pinned<Vec<u32>>, inParallel: (a: usize, b: (a: usize) => void) => void, work: (a: u32) => R): Vec<R> {
  const all = items.all();
  const slots = mappedList<u32, [u32 | null, R | undefined]>(all, item => [item, undefined]);
  forEachMut<[u32 | null, R | undefined]>(slots.all(), inParallel, given => {
    const old = given.value[0];
    given.value = [null, given.value[1]];
    const next = old !== null ? work(old) : undefined;
    given.value = [given.value[0], next];
  });
  const take = (given: [u32 | null, R | undefined]): R => {
    return defined(given[1]);
  };
  const slotsAll = slots.all();
  const vec = pinned(new Vec<R>());
  vec.reserve(slotsAll.length);
  for (const item of slotsAll) vec.push(take(item));
  return vec.moved();
}

export function filterEach(
  items: Lasting<FileId[]>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
  isWanted: (a: FileId) => boolean,
): Vec<FileId> {
  "use inline";
  return collectFromEach(items, inParallel, (fileIds, wanted) => {
    if (isWanted(fileIds)) {
      wanted.push(fileIds);
      return;
    }
  });
}

export function collectFromEach<R>(
  items: Lasting<FileId[]>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
  collect: (a: FileId, b: Pinned<Vec<R>>) => void,
): Vec<R> {
  const count = Math.trunc((items.length + CHUNK_LEN - 1) / CHUNK_LEN);
  const chunks = pinned(new Vec<Lasting<u32[]>>());
  chunks.reserve(count);
  for (let i = 0; i < count; i++) chunks.push(subarray(items, i * CHUNK_LEN, Math.min(i * CHUNK_LEN + CHUNK_LEN, items.length)));
  const collected = pinned(
    mapEach(chunks, inParallel, chunk => {
      const collected2 = pinned(new Vec<R>());
      for (const item of chunk) collect(item, collected2);
      return collected2;
    }),
  );
  const all = collected.all();
  const vec = pinned(new Vec<R>());
  for (const part of all) {
    for (const item of part.all()) vec.push(item);
  }
  return vec.moved();
}

const CHUNK_LEN: usize = 0x100;

export function dropEach(items: Pinned<Vec<Pinned<FileUnits> | null>>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
  const all = items.all();
  const vec = pinned(new Vec<Pinned<GuardedBy2<Pinned<FileUnits> | null | undefined>>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(GuardedBy2.new<Pinned<FileUnits> | null | undefined>(item));
  inParallel(vec.length, index => {
    using made = vec.room[index].lock();
    made.unsynchronizedValue = undefined;
    return;
  });
}
