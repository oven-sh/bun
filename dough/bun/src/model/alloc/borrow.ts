"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../rust/bytes.ts";
import { type ListLike, Vec } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { partsHashOne } from "../../common/answers.ts";
import type { FxHasher } from "../rustc-hash.ts";

function cowStrEqPartialEq(self: Cow<string, string>, other: Cow<string, string>): boolean {
  "use inline";
  return cowDeref2<string>(self) === cowDeref2(other);
}

function cowStrHash(self: Cow<string, string>, other: Pinned<FxHasher>): void {
  "use inline";
  other.write(bytesOf(cowDeref2(self)));
  other.writeU8(255);
}

export function cowU8sEqPartialEq(self: Cow<Bytes, Pinned<Buf>>, other: Cow<Bytes, Pinned<Buf>>): boolean {
  "use inline";
  return isSame(cowDeref_U8s(self), cowDeref_U8s(other));
}

export function cowU8sHash(self: Cow<Bytes, Pinned<Buf>>, other: Pinned<FxHasher>): void {
  "use inline";
  const all = cowDeref_U8s(self);
  other.writeUsize(all.length);
  other.write(all);
}

export const enum CowKind {
  Borrowed,
  Owned,
}
export type Cow<B, U> = { readonly kind: CowKind.Borrowed; readonly value: B } | { readonly kind: CowKind.Owned; readonly value: U };

export function cowDeref2<B>(self: Cow<B, B>): B {
  "use inline";
  if (self.kind === CowKind.Borrowed) return self.value;
  return self.value;
}

export function cowDeref<U, V extends ListLike<U> = Vec<U>>(self: Cow<Lasting<U[]>, Pinned<V>>): Lasting<U[]> {
  "use inline";
  if (self.kind === CowKind.Borrowed) return self.value;
  return self.value.all();
}

export function cowDeref_U8s(self: Cow<Bytes, Pinned<Buf>>): Bytes {
  "use inline";
  if (self.kind === CowKind.Borrowed) return self.value;
  return self.value.bytes();
}

export function cowDefault_739<B, U>(defaultU: () => U): Cow<B, U> {
  return { kind: CowKind.Owned, value: defaultU() };
}

export class OfCowStr {
  static hashOne(self: Cow<string, string>): u64 {
    "use inline";
    return partsHashOne<Cow<string, string>>(self, cowStrHash);
  }

  static eq(self: Cow<string, string>, other: Cow<string, string>): boolean {
    "use inline";
    return cowStrEqPartialEq(self, other);
  }
}

export class OfCowU8s {
  static hashOne(self: Cow<Bytes, Pinned<Buf>>): u64 {
    "use inline";
    return partsHashOne<Cow<Bytes, Pinned<Buf>>>(self, cowU8sHash);
  }

  static eq(self: Cow<Bytes, Pinned<Buf>>, other: Cow<Bytes, Pinned<Buf>>): boolean {
    "use inline";
    return cowU8sEqPartialEq(self, other);
  }
}
