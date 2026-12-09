"use on demand";
import { Buf, zeros } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { LinksOfFile } from "../../ahead.ts";
import type { Arg } from "../../ast/g.ts";
import type { ClauseItem } from "../../ast/nodes.ts";
import { u8Default } from "../../common/answers.ts";

export function alloc2<T extends { copy(): T }>(x: T): T {
  return x.copy();
}

export function alloc<T>(x: T): T {
  return x;
}

export function allocSliceCopy<T>(src: Lasting<T[]>): Lasting<T[]> {
  "use inline";
  return vecOf(src.slice()).all();
}

export function allocSliceCopy_Arg(src: Lasting<Pinned<Arg>[]>): Lasting<Pinned<Arg>[]> {
  "use inline";
  return vecOf<Pinned<Arg>>(src.map(x => x.copy())).all();
}

export function allocSliceCopy2(src: Bytes): Bytes {
  "use inline";
  const buffer = pinned(Buf.of(src));
  return buffer.bytes();
}

export function allocSliceFillWith<T>(len: usize, f: (a: usize) => T): Lasting<T[]> {
  "use inline";
  const all = pinned(new Vec<T>());
  all.reserve(len);
  for (let i = 0; i < len; i++) all.push(f(i));
  return all.all();
}

export function allocSliceFillDefault2<T>(len: usize, defaultT_: () => T): Lasting<T[]> {
  const all = pinned(new Vec<T>());
  all.reserve(len);
  for (let i = 0; i < len; i++) all.push(defaultT_());
  return all.all();
}

export function allocSliceFillDefault<TClass extends { default2(): unknown }, U>(len: usize, classOfT: TClass): Lasting<U[]> {
  "use inline";
  const all = pinned(new Vec<U>());
  all.reserve(len);
  for (let i = 0; i < len; i++) all.push(classOfT.default2() as U);
  return all.all();
}

export function allocSliceFillDefault_LinksOfFile(len: usize): Lasting<LinksOfFile[]> {
  const all = pinned(new Records<LinksOfFile>());
  all.reserve(len);
  for (let i = 0; i < len; i++) all.push(LinksOfFile.default());
  return all.all();
}

export function allocSliceFillDefault_U8(len: usize): Bytes {
  "use inline";
  const all = pinned(new Buf());
  all.reserve(len);
  for (let i = 0; i < len; i++) all.push(u8Default());
  return all.bytes();
}

export function allocSliceFillCopy<T>(len: usize, x: T): Lasting<T[]> {
  "use inline";
  return vecOf<T>(filled<T>(len, x)).all();
}

export function allocSliceFillCopy_U8(len: usize, bytes: u8): Bytes {
  "use inline";
  const buffer = pinned(Buf.filled(len, bytes));
  return buffer.bytes();
}

export function allocUninitSlice(len: usize): Bytes {
  return zeros(len);
}

export function allocSliceFillIter2<T extends { copy(): T }>(iter: [T]): Lasting<T[]> {
  const all: Lasting<T[]> = [iter[0].copy()];
  const vec = pinned(new Vec<T>());
  vec.reserve(1);
  for (const item of all) vec.push(item.copy());
  return vec.all();
}

export function allocSliceFillIter_ClauseItemVecClauseItem(iter: Pinned<Vec<Pinned<ClauseItem>>>): Lasting<Pinned<ClauseItem>[]> {
  const all = iter.all();
  const vec = pinned(new Vec<Pinned<ClauseItem>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item.copy());
  return vec.all();
}

export function allocSliceFillIter<U>(iter: Lasting<U[]>): Lasting<U[]> {
  "use inline";
  return vecOf(iter.slice()).all();
}
