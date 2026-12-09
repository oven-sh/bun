"use dough";
// `heapStats().mimalloc`: our own heap in the form that Bun has for its allocator. What nobody counts here is left out.
import { countIsolates, heapMade, heapReleased, heapReleases, listCells, listSpans } from "dough";
import * as E from "../index.ts";
import { JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { countSpares, workers } from "./lines.ts";

const HUGE = 524288;
/** The most that has been seen when somebody asked */
const peaks = new Map<string, number>();
/** What the statistics have cost is not in them. */
let overhead: number = 0;

export function freeOfCharge<T>(make: () => T): T {
  const before = heapMade();
  try {
    return make();
  } finally {
    overhead += heapMade() - before;
  }
}

/** Without a total if that is negative */
function counter(name: string, total: number, current: number): JSObject {
  const peak = Math.max(peaks.get(name) ?? 0, current);
  peaks.set(name, peak);
  const o = E.newObject();
  if (total >= 0) o.create("total", total);
  o.create("peak", peak);
  o.create("current", current);
  return o;
}

/** Spans of cells of one size are not all alike, so they are counted in pages as Bun has them. */
class Bin {
  cells: number = 0;
  inUse: number = 0;
  granted: number = 0;
  /** 0: each cell has its own. */
  readonly pageSize: number;

  constructor(private readonly size: int) {
    this.pageSize = size <= 10240 ? 65536 : size <= 81920 ? 524288 : size <= HUGE ? 4194304 : 0;
  }

  pages(bytes: number): number {
    return Math.ceil(bytes / (this.pageSize || this.size));
  }
}

function binsValue(bins: Map<int, Bin>, name: string, total: (bin: Bin) => number, current: (bin: Bin) => number): JS {
  const all: JS[] = [];
  for (const size of [...bins.keys()].sort((a, b) => a - b)) {
    const bin = bins.get(size)!;
    const o = counter(name + size, total(bin), current(bin));
    o.create("block_size", size);
    o.create("page_size", bin.pageSize);
    all.push(o);
  }
  return E.arrayOf(all);
}

/** Right after a collection. `made` is from before it. */
export function allocatorStatistics(made: number): JSObject {
  const spans = listSpans();
  const bins = new Map<int, Bin>();
  let granted: number = 0, committed: number = 0, normal: number = 0, huge: number = 0;
  for (let i = 0; i + 4 < spans.length; i += 5) {
    const size = spans[i + 1];
    const used: number = spans[i + 2], fit: number = spans[i + 3];
    const room = fit * size;
    let bin = bins.get(size);
    if (bin === undefined) bins.set(size, (bin = new Bin(size)));
    bin.granted += room;
    bin.cells += used;
    granted += room;
    if (spans[i + 4] >= 0) committed += room;
    if (used > 0) bin.inUse += room;
    if (size > HUGE) huge += used * size;
    else normal += used * size;
  }
  let pages: number = 0, allPages: number = 0;
  for (const bin of bins.values()) (pages += bin.pages(bin.inUse)), (allPages += bin.pages(bin.granted));
  const total = Math.max(made - overhead, normal + huge);
  const o = E.objectWith("stat_version", 6);
  o.append("mimalloc_version", 30600, P.All);
  o.append("pages", counter("pages", allPages, pages), P.All);
  o.append("reserved", counter("reserved", granted, granted), P.All);
  o.append("committed", counter("committed", granted, committed), P.All);
  o.append("purged", heapReleased(), P.All);
  o.append("allocated", counter("allocated", total, normal + huge), P.All);
  o.append("freed", total - normal - huge, P.All);
  o.append("malloc_requested", total, P.All);
  o.append("purge_calls", heapReleases(), P.All);
  o.append("heaps", counter("heaps", 1 + workers.started, 1 + countIsolates() - countSpares()), P.All);
  o.append("malloc_normal", counter("normal", -1, normal), P.All);
  o.append("malloc_huge", counter("huge", -1, huge), P.All);
  o.append("malloc_bins", binsValue(bins, "cells", () => -1, bin => bin.cells), P.All);
  o.append("page_bins", binsValue(bins, "pages", bin => bin.pages(bin.granted), bin => bin.pages(bin.inUse)), P.All);
  return o;
}

/** The heap of this thread */
export function allocatorDump(thread: number, withCells: boolean): JSObject {
  const spans = listSpans();
  const cells = withCells ? listCells() : null;
  const pages: JS[] = [];
  for (let i = 0; i + 4 < spans.length; i += 5) {
    if (spans[i + 4] !== 1) continue;
    const page = E.objectWith("id", spans[i]);
    page.append("block_size", spans[i + 1], P.All);
    page.append("used", spans[i + 2], P.All);
    page.append("reserved", spans[i + 3], P.All);
    page.append("thread_id", thread, P.All);
    pages.push(page);
  }
  const heap = E.objectWith("seq", 0);
  heap.append("pages", E.arrayOf(pages), P.All);
  const blocks: JS[] = [];
  for (let i = 0; cells !== null && i + 1 < cells.length; i += 2) blocks.push(E.arrayOf([cells[i], cells[i + 1]]));
  if (withCells) heap.append("blocks", E.arrayOf(blocks), P.All);
  return E.objectWith("heaps", E.arrayOf([heap]));
}
