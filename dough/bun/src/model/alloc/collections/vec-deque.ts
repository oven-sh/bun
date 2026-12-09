"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { Ref } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { type ListLike, Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { swap } from "dough";
import { JSMySQLQuery } from "../../../ahead.ts";
import type { Piece } from "../../../archive/zip/write.ts";
import {
  dropPipelineEntryRefPtrPostgresSQLQueryPostgresSqlStat25ve98,
  dropScanEntry,
  dropVecDequeRefPtrJSMySQLQuery,
} from "../../../common/members.ts";
import { Drain } from "./vec-deque/drain.ts";
import type { RefPtr } from "../../../ptr/index.ts";
import type { ScanEntry } from "../../../runtime/cli/test/scanner.ts";
import type { RefDataValue } from "../../../runtime/test-runner/bun-test.ts";
import type { ParsedAhead } from "../../../sema/parser/parser/ahead.ts";
import type { UnreadBlock } from "../../../sema/program/retire.ts";
import type { Entry } from "../../../sql/postgres/pipeline.ts";

export class VecDeque<T, U extends ListLike<T> = Vec<T>> implements Value {
  constructor(
    readonly all: Inline<Pinned<U>>,
    public head: usize,
  ) {}

  moved(): VecDeque<T, U> {
    return new VecDeque<T, U>(this.all.moved(), this.head);
  }

  become(this: Pinned<VecDeque<T, U>>, other: VecDeque<T, U>): void {
    this.all.become(other.all);
    this.head = other.head;
  }

  swapWith(this: Pinned<VecDeque<T, U>>, other: Pinned<VecDeque<T, U>>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  intoIter(this: Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>): Lasting<Pinned<RefPtr<JSMySQLQuery>>[]> {
    "use inline";
    try {
      return vecOf(this.all.splitOff(this.head).all()).all();
    } finally {
      dropVecDequeRefPtrJSMySQLQuery(this);
    }
  }

  static default<T>(): VecDeque<T> {
    return new VecDeque<T>(new Vec<T>(), 0);
  }

  static default_2<T extends { moved(): T; become(other: T): void }>(): VecDeque<T, Records<Inline<T>>> {
    "use inline";
    return new VecDeque<T, Records<Inline<T>>>(new Records<Inline<T>>(), 0);
  }

  drain(this: Pinned<VecDeque<T>>, range: [usize, usize]): Drain<T> {
    const old = this.head;
    this.head = 0;
    this.all.cut(0, old);
    return new Drain<T>(vecOf(vecOf(this.all.drain(0, range[1]).all()).all()).all());
  }

  drainUnreadBlock(this: Pinned<VecDeque<UnreadBlock>>, range: [usize, usize]): Drain<UnreadBlock> {
    const old = this.head;
    this.head = 0;
    const all = this.all.drain(0, old).all();
    return new Drain<UnreadBlock>(vecOf(vecOf(this.all.drain(0, range[1]).all()).all()).all());
  }

  retain(this: Pinned<VecDeque<T>>, f: (a: T) => boolean): void {
    "use inline";
    const old = this.head;
    this.head = 0;
    this.all.cut(0, old);
    this.all.retain(f);
  }

  retainUnreadBlock(this: Pinned<VecDeque<UnreadBlock>>, f: (a: UnreadBlock) => boolean): void {
    "use inline";
    const old = this.head;
    this.head = 0;
    const all = this.all.drain(0, old).all();
    this.all.retain(f);
  }

  swap(this: Pinned<VecDeque<T, U>>, i: usize, k: usize): void {
    "use inline";
    swap(this.all.room, this.head + i, this.head + k);
  }

  popFrontIf(this: Pinned<VecDeque<T>>, predicate: (a: Ref<T>) => boolean): T | null {
    const at = this.head;
    if (at >= this.all.length) return null;
    const ref = new Ref<T>(this.all.room[at]);
    const result = predicate(ref);
    this.all.room[at] = ref.value;
    if (result) return this.popFront();
    return null;
  }

  popFrontIfMaybeBuf(
    this: Pinned<VecDeque<Pinned<Buf> | null>>,
    predicate: (a: Ref<Pinned<Buf> | null>) => boolean,
  ): Pinned<Buf> | null | undefined {
    const at = this.head;
    if (at >= this.all.length) return undefined;
    const ref = new Ref<Pinned<Buf> | null>(this.all.room[at]);
    const result = predicate(ref);
    this.all.room[at] = ref.value;
    if (result) return this.popFrontMaybeBuf();
    return undefined;
  }

  popFrontIfParsedAhead(
    this: Pinned<VecDeque<Pinned<ParsedAhead>, Records<ParsedAhead>>>,
    predicate: (a: Pinned<ParsedAhead>) => boolean,
  ): Pinned<ParsedAhead> | null {
    "use inline";
    const at = this.head;
    if (at >= this.all.length) return null;
    if (predicate(this.all.room[at])) return this.popFrontRecords<Pinned<ParsedAhead>>();
    return null;
  }

  popFrontIfPiece(this: Pinned<VecDeque<Pinned<Piece>>>, predicate: (a: Pinned<Piece>) => boolean): Pinned<Piece> | null {
    "use inline";
    const at = this.head;
    if (at >= this.all.length) return null;
    if (predicate(this.all.room[at])) return this.popFrontVec();
    return null;
  }

  popBackIfContainerEnds(this: Pinned<VecDeque<T, U>>, predicate: (a: Ref<T>) => boolean): T | null {
    if (this.all.length !== this.head) {
      const last = this.all.length - 1;
      if (this.all.length === 0) return null;
      const ref = new Ref<T>(this.all.room[last]);
      const result = predicate(ref);
      this.all.room[last] = ref.value;
      if (result) return this.all.length > 0 ? this.all.pop() : null;
    }
    return null;
  }

  popBackIf(this: Pinned<VecDeque<T, U>>, predicate: (a: T) => boolean): T | null {
    if (this.all.length !== this.head) {
      const last = this.all.length - 1;
      if (this.all.length === 0) return null;
      if (predicate(this.all.room[last])) return this.all.length > 0 ? this.all.pop() : null;
    }
    return null;
  }

  pushBack(this: Pinned<VecDeque<T, U>>, value: T): void {
    "use inline";
    this.all.push(value);
  }

  pushBackRefPtr(this: Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>, value: Pinned<RefPtr<JSMySQLQuery>>): void {
    "use inline";
    this.all.push(value);
  }

  pushBackScanEntry(this: Pinned<VecDeque<T, U>>, value: T): void {
    "use inline";
    this.all.push(value);
  }

  popFrontAUnknownVoid(this: Pinned<VecDeque<(a: unknown) => void>>): ((a: unknown) => void) | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head];
    this.head++;
    if (this.head * 2 >= this.all.length) {
      const list = pinned(this.all.drain(0, this.head));
      const all: Lasting<((a: unknown) => void)[]> = list.all();
      this.head = 0;
    }
    return first;
  }

  popFrontVec(this: Pinned<VecDeque<T>>): T | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head];
    this.head++;
    if (this.head * 2 >= this.all.length) {
      const all = this.all.drain(0, this.head).all();
      this.head = 0;
    }
    return first;
  }

  popFront(this: Pinned<VecDeque<T>>): T | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head];
    this.head++;
    if (this.head * 2 >= this.all.length) {
      this.all.cut(0, this.head);
      this.head = 0;
    }
    return first;
  }

  popFrontMaybeBuf(this: Pinned<VecDeque<Pinned<Buf> | null>>): Pinned<Buf> | null | undefined {
    if (this.all.length === this.head) return undefined;
    const first = this.all.room[this.head];
    this.head++;
    if (this.head * 2 >= this.all.length) {
      const all = this.all.drain(0, this.head).all();
      this.head = 0;
    }
    return first;
  }

  popFrontRecords<T extends { moved(): T; become(other: T): void }>(this: Pinned<VecDeque<T, Records<Inline<T>>>>): T | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head].moved();
    this.head++;
    if (this.head * 2 >= this.all.length) {
      const all = this.all.drain(0, this.head).all();
      this.head = 0;
    }
    return first;
  }

  popFrontEntry(this: Pinned<VecDeque<Pinned<Entry>>>): Pinned<Entry> | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head];
    let first2Lives = true;
    try {
      this.head++;
      if (this.head * 2 >= this.all.length) {
        const all = this.all.drain(0, this.head).all();
        this.head = 0;
      }
      first2Lives = false;
      return first;
    } finally {
      if (first2Lives) dropPipelineEntryRefPtrPostgresSQLQueryPostgresSqlStat25ve98(first);
    }
  }

  popFrontRefPtr(this: Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>): Pinned<RefPtr<JSMySQLQuery>> | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head];
    let first2Lives = true;
    try {
      this.head++;
      if (this.head * 2 >= this.all.length) {
        const all = this.all.drain(0, this.head).all();
        this.head = 0;
      }
      first2Lives = false;
      return first;
    } finally {
      if (first2Lives) first.drop(JSMySQLQuery);
    }
  }

  popFrontScanEntry(this: Pinned<VecDeque<ScanEntry>>): ScanEntry | null {
    if (this.all.length === this.head) return null;
    const first = this.all.room[this.head];
    let first2Lives = true;
    try {
      this.head++;
      if (this.head * 2 >= this.all.length) {
        const all = this.all.drain(0, this.head).all();
        this.head = 0;
      }
      first2Lives = false;
      return first;
    } finally {
      if (first2Lives) dropScanEntry(first);
    }
  }
}

export function vecDequePopFront(self: Pinned<VecDeque<RefDataValue>>): RefDataValue | null {
  if (self.all.length === self.head) return null;
  const first = self.all.room[self.head];
  self.head++;
  if (self.head * 2 >= self.all.length) {
    self.all.cut(0, self.head);
    self.head = 0;
  }
  return first;
}

export function vecDequeDefault_RefDataValue(): VecDeque<RefDataValue> {
  return VecDeque.default<RefDataValue>();
}
