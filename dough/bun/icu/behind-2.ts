// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { DynResourceSink, DynStringEnumeration, DynTextBuf, DynTextSink } from "./abstract.ts";
import type { Item } from "./records-4.ts";
import { ResourceValue } from "./records-8.ts";
import { UKeywordsContext } from "./records-10.ts";
import { UnitData, WritableAlias } from "./records-11.ts";
import { addAll } from "./icu-common-ustrcase.ts";
import { writableAliasAddAll, writableAliasAsSlice, writableAliasTruncate } from "./icu-common-sink.ts";
import { uKeywordsContextNext } from "./icu-common-uloc-2.ts";
import { unitDataPut } from "./icu-i18n-reldatefmt.ts";

export class UKeywordsContextAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Pinned<UKeywordsContext>) {
    super();
  }

  next(): Item | null {
    return uKeywordsContextNext(this.it);
  }
}

export class UnitDataAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<UnitData>) {
    super();
  }

  put(a: ResourceValue): void {
    unitDataPut(this.it, a);
  }
}

export class VecU16AsTextBuf extends DynTextBuf {
  constructor(readonly it: Pinned<Vec<u16>>) {
    super();
  }

  len(): usize {
    return this.it.length;
  }

  asSlice(): Lasting<u16[]> {
    return this.it.all();
  }

  truncate(a: usize): void {
    this.it.truncate(a);
  }

  add(a: u16): void {
    this.it.push(a);
  }

  addAll(a: Lasting<u16[]>): void {
    this.it.add(a);
  }
}

export class VecU8AsTextSink extends DynTextSink {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }

  add(a: u8): void {
    this.it.push(a);
  }

  addAll(a: Bytes): void {
    this.it.add(a);
  }
}

export class WritableAliasAsTextBuf extends DynTextBuf {
  constructor(readonly it: Pinned<WritableAlias>) {
    super();
  }

  len(): usize {
    return this.it.len;
  }

  asSlice(): Lasting<u16[]> {
    return writableAliasAsSlice(this.it);
  }

  truncate(a: usize): void {
    writableAliasTruncate(this.it, a);
  }

  add(a: u16): void {
    writableAliasAddAll(this.it, [a]);
  }

  addAll(a: Lasting<u16[]>): void {
    writableAliasAddAll(this.it, a);
  }
}
