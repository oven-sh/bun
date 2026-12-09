"use dough";
// What a snapshot shows of the heap. The tables of the host's own code go with that code, and names are not shown by themselves.
import { isAtom } from "dough";
import * as E from "../index.ts";
import { Heap, Sort } from "./survey.ts";

const enum Edge {
  Internal,
  Property,
  Index,
  Variable,
}

type Visit = (to: int, kind: Edge, key: string | int) => void;

function isTable(v: unknown): boolean {
  const isOfSyntax: boolean = v instanceof E.Variable || v instanceof E.StaticScope || v instanceof E.Pending || v instanceof E.Origin || v instanceof E.Contents;
  return isOfSyntax || v instanceof E.Cache || v instanceof E.Tables || v instanceof E.ScopeInfo;
}

export class Shown {
  private readonly order: int[] = [];
  /** One more than the place in `order`, or -1 for what only modules lead to that nobody has asked for */
  private readonly places: Int32Array;
  /** One more than the number of the code that it goes with */
  private readonly owners: Int32Array;
  private readonly metBy: Int32Array;

  constructor(private readonly heap: Heap) {
    this.places = new Int32Array(heap.count);
    this.owners = new Int32Array(heap.count);
    this.metBy = new Int32Array(heap.count);
    for (let i = 0; i < heap.count; i++) if (this.isOfHost(i)) heap.walk(i, to => this.isPart(to) || this.takes(i, to));
  }

  private isOfHost(i: int): boolean {
    const v = this.heap.all.values[i];
    return v instanceof E.Code && v.source.isInternal;
  }

  private isPart(i: int): boolean {
    return this.heap.sorts[i] === Sort.Part && this.heap.all.sizes[i] > 0;
  }

  private takes(code: int, i: int): boolean {
    if (this.heap.sorts[i] !== Sort.Internal || this.owners[i] !== 0 || !isTable(this.heap.all.values[i])) return false;
    this.owners[i] = (code + 1) | 0;
    return true;
  }

  private isName(i: int): boolean {
    const v = this.heap.all.values[i];
    return typeof v === "string" && isAtom(v);
  }

  placeOf(i: int): int {
    if (this.places[i] <= 0) this.places[i] = this.order.push(i) | 0;
    return this.places[i] - 1;
  }

  /** `heap.count` stands for the root. Returns the size of `from`. */
  eachEdge(from: int, visit: Visit): int {
    const { heap, metBy, owners } = this;
    const sort = from < heap.count ? heap.sorts[from] : Sort.Part;
    const meet = (to: int, kind: Edge, key: string | int): void => {
      metBy[to] = (from + 1) | 0;
      if (heap.sorts[to] === Sort.Spare) return;
      this.placeOf(to);
      visit(to, kind, key);
    };
    if (sort === Sort.Object || sort === Sort.Function || sort === Sort.Scope) {
      heap.eachNamed(from, (value, key) => {
        const to = heap.numberOf(value);
        if (to >= 0) meet(to, typeof key === "number" ? Edge.Index : sort === Sort.Scope ? Edge.Variable : Edge.Property, key);
      });
    }
    const hasNames = sort <= Sort.Internal || sort === Sort.Shape || this.isOfHost(from);
    let size = from < heap.count ? heap.all.sizes[from] : 0;
    heap.walk(from, to => {
      const isOwn = this.isPart(to) || owners[to] === from + 1;
      if (isOwn) size += heap.all.sizes[to];
      if (isOwn || heap.sorts[to] === Sort.Part || (sort === Sort.Shape && heap.sorts[to] === sort) || (hasNames && this.isName(to))) return isOwn;
      const shown = owners[to] === 0 ? to : owners[to] - 1;
      if (metBy[shown] !== from + 1) meet(shown, Edge.Internal, 0);
      return false;
    });
    return sort === Sort.Object ? heap.sizeAt(from) : from < heap.count ? size : 0;
  }

  private leaveOutBehind(spare: int): void {
    this.heap.walk(spare, to => this.places[to] === 0 && (this.places[to] = -1) < 0);
  }

  /** It has to ask for the edges. What the root does not lead to comes last. */
  each(visit: (i: int) => void): void {
    const { count, sorts } = this.heap;
    let done = 0;
    const goOn = (): void => {
      while (done < this.order.length) visit(this.order[done++]);
    };
    goOn();
    for (let i = 0; i < count; i++) if (sorts[i] === Sort.Spare) this.leaveOutBehind(i);
    for (let i = 0; i < count; i++) {
      const isValue = (sorts[i] >= Sort.Object && sorts[i] <= Sort.BigInt) || sorts[i] === Sort.Scope;
      if (this.places[i] !== 0 || !isValue || this.isName(i)) continue;
      this.placeOf(i);
      goOn();
    }
  }
}
