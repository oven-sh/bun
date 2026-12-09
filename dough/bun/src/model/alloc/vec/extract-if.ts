"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { Ref } from "../../../../rust/core.ts";
import { type Aim, ToRef } from "../../../../rust/pointers.ts";
import { Pulled, Vec } from "../../../../rust/vec.ts";
import { subarray, u64 } from "dough";
import type { Chosen } from "../../../archive/zip/read.ts";
import type { ModuleCell } from "../../../sema/program/retire.ts";

export class ExtractIf<T, U, V> implements Value {
  constructor(
    public kept: Pinned<Vec<T>>,
    public rest: U,
    public filter: (a: V) => boolean,
  ) {}

  next<T>(this: Pinned<ExtractIf<T, Lasting<T[]>, Aim<T>>>): T | null {
    for (;;) {
      const left = this.rest;
      if (left.length > 0) this.rest = subarray(left, 1);
      if (left.length === 0) return null;
      const it: Gc<Ref<T>> = new Ref<T>(left[0]);
      if (this.filter(new ToRef<T>(it))) return it.value;
      this.kept.push(it.value);
    }
  }

  next_2(this: Pinned<ExtractIf<Pinned<Chosen>, Lasting<Pinned<Chosen>[]>, Pinned<Chosen>>>): Pinned<Chosen> | null {
    for (;;) {
      const left = this.rest;
      if (left.length > 0) this.rest = subarray(left, 1);
      if (left.length === 0) return null;
      const it: Gc<Ref<Pinned<Chosen>>> = new Ref<Pinned<Chosen>>(left[0]);
      if (this.filter(it.value)) return it.value;
      this.kept.push(it.value);
    }
  }

  nextU64AndMaybeModuleCell(
    this: Pinned<
      ExtractIf<[u64, Pinned<ModuleCell> | null], Lasting<[u64, Pinned<ModuleCell> | null][]>, Gc<Ref<[u64, Pinned<ModuleCell> | null]>>>
    >,
  ): [u64, Pinned<ModuleCell> | null] | null {
    for (;;) {
      const left = this.rest;
      if (left.length > 0) this.rest = subarray(left, 1);
      if (left.length === 0) return null;
      const it: Gc<Ref<[u64, Pinned<ModuleCell> | null]>> = new Ref<[u64, Pinned<ModuleCell> | null]>(left[0]);
      if (this.filter(it)) return it.value;
      this.kept.push(it.value);
    }
  }

  nextBuf(this: Pinned<ExtractIf<Pinned<Buf>, Pulled<Pinned<Buf>>, Pinned<Buf>>>): Pinned<Buf> | null {
    for (;;) {
      const buf = this.rest.has() ? this.rest.take() : null;
      if (buf === null) return null;
      const it: Gc<Ref<Pinned<Buf>>> = new Ref<Pinned<Buf>>(buf);
      if (this.filter(it.value)) return it.value;
      this.kept.push(it.value);
    }
  }
}
