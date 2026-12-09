"use on demand";
import { type Bytes, NOTHING, isSame, isText } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { type Aim, ToRef, aim, aimed } from "../../rust/pointers.ts";
import { Vec, filled, madeTimes, partitionPoint, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { ch, subarray, u64, wrapU64 } from "dough";
import { constBytesEq } from "../bun-core/index.ts";
import type { OsIterator } from "./args.ts";
import { viaArgError } from "./error.ts";
import { Names, type ParamHelp, ParamUsize, type ParseOptions, Values } from "./index.ts";
import { type Arg, StateKind, StreamingClap } from "./streaming.ts";
import { forParams } from "../model/clap/comptime.ts";

function copied128I16(x: Lasting<i16[]>): Lasting<i16[]> {
  "use inline";
  return pinned(new Room128I16(x.slice())).all;
}

function isNamed(p: Pinned<ParamHelp>): boolean {
  "use inline";
  return p.names.long !== null || p.names.short !== null;
}

/** Count flag params (named, `takes_value == None`). */
export function countFlags(params: Lasting<Pinned<ParamHelp>[]>): usize {
  let n: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    if (isNamed(params[i]) && params[i].takesValue === Values.None) n++;
    i++;
  }
  return n;
}

/** Count single-value params (named, `One` / `OneOptional`). */
export function countSingle(params: Lasting<Pinned<ParamHelp>[]>): usize {
  let n: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    if (isNamed(params[i])) {
      const takesValue = params[i].takesValue;
      if (takesValue === Values.One || takesValue === Values.OneOptional) n++;
    }
    i++;
  }
  return n;
}

/** Count multi-value params (named, `Many` / `ManyOptional`). */
export function countMulti(params: Lasting<Pinned<ParamHelp>[]>): usize {
  let n: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    if (isNamed(params[i])) {
      const takesValue = params[i].takesValue;
      if (takesValue === Values.Many || takesValue === Values.ManyOptional) n++;
    }
    i++;
  }
  return n;
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(112, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 112) unreachable();
  return out.slice();
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray_Help121(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(121, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 121) unreachable();
  return out.slice();
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray_Help122(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(122, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 122) unreachable();
  return out.slice();
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray_Help123(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(123, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 123) unreachable();
  return out.slice();
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray_Help124(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(124, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 124) unreachable();
  return out.slice();
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray_Help149(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(149, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 149) unreachable();
  return out.slice();
}

/**
 * Compile-time conversion loop:
 * re-indexes each param's `id` to its slot within its category.
 * `N` must equal `params.len()` (asserted at const-eval).
 */
export function convertParamsArray_Help17(params: Lasting<Pinned<ParamHelp>[]>): Lasting<Pinned<ParamUsize>[]> {
  const out = madeTimes(17, () => DUMMY);
  let flags: usize = 0;
  let single: usize = 0;
  let multi: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const p = params[i];
    let index: usize = 0;
    if (isNamed(p)) {
      switch (p.takesValue) {
        case Values.None:
          index = flags;
          flags++;
          break;
        case Values.One:
        case Values.OneOptional:
          index = single;
          single++;
          break;
        default:
          index = multi;
          multi++;
          break;
      }
    }
    out[i] = new ParamUsize(index, p.names, p.takesValue);
    i++;
  }
  if (i !== 17) unreachable();
  return out.slice();
}

const DUMMY: Pinned<ParamUsize> = new ParamUsize(0, new Names(null, null, []), Values.None);

/**
 * Compile-time name → converted-param index. Intended to be called inside a
 * `const { }` block so the loop folds to a literal:
 *
 * ```ignore
 * const IDX: usize = find_param_index(TABLE.converted, b"--help");
 * ```
 *
 * Panics (at const-eval, i.e. a build error) if `name` is not in `converted`.
 */
function findParamIndex(converted: Lasting<Pinned<ParamUsize>[]>, name: Bytes): usize {
  if (name.length > 2 && name[0] === ch("-") && name[1] === ch("-")) {
    const key = name.subarray(2);
    let i: usize = 0;
    while (i < converted.length) {
      const n = converted[i].names;
      const l = n.long;
      if (l !== null) {
        if (constBytesEq(l, key)) return i;
      }
      let a: usize = 0;
      while (a < n.longAliases.length) {
        if (constBytesEq(n.longAliases[a], key)) return i;
        a++;
      }
      i++;
    }
  } else if (name.length === 2 && name[0] === ch("-")) {
    const s = name[1];
    let i: usize = 0;
    while (i < converted.length) {
      const c = converted[i].names.short;
      if (c !== null) {
        if (c === s) return i;
      }
      i++;
    }
  }
  unreachable();
}

/**
 * Build the sorted-by-hash long-name → param-index lookup at compile time.
 * `M` must equal `count_long_entries``(params)`. Index `i` corresponds 1:1
 * with `convert_params_array(params)[i]` (both preserve input order). Uses
 * insertion sort — `M` is bounded by the number of CLI flags (~120) and this
 * runs at const-eval, never at runtime.
 */
export function buildLongIndex_Help110(params: Lasting<Pinned<ParamHelp>[]>): Lasting<LongEntry[]> {
  const out = filled(110, new LongEntry(0n, 0));
  let w: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const n = params[i].names;
    const l = n.long;
    if (l !== null) {
      out[w] = new LongEntry(fnv1a64(l), i & 0xffff);
      w++;
    }
    let a: usize = 0;
    while (a < n.longAliases.length) {
      out[w] = new LongEntry(fnv1a64(n.longAliases[a]), i & 0xffff);
      w++;
      a++;
    }
    i++;
  }
  if (w !== 110) unreachable();
  // `slice::sort_unstable_by_key` is not `const`; insertion sort is.
  let j: usize = 1;
  while (j < 110) {
    const key = out[j];
    let k: usize = j;
    while (k > 0 && out[k - 1].hash > key.hash) {
      out[k] = out[k - 1];
      k--;
    }
    out[k] = key;
    j++;
  }
  return out.slice();
}

/**
 * Build the sorted-by-hash long-name → param-index lookup at compile time.
 * `M` must equal `count_long_entries``(params)`. Index `i` corresponds 1:1
 * with `convert_params_array(params)[i]` (both preserve input order). Uses
 * insertion sort — `M` is bounded by the number of CLI flags (~120) and this
 * runs at const-eval, never at runtime.
 */
export function buildLongIndex(params: Lasting<Pinned<ParamHelp>[]>): Lasting<LongEntry[]> {
  const out = filled(120, new LongEntry(0n, 0));
  let w: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const n = params[i].names;
    const l = n.long;
    if (l !== null) {
      out[w] = new LongEntry(fnv1a64(l), i & 0xffff);
      w++;
    }
    let a: usize = 0;
    while (a < n.longAliases.length) {
      out[w] = new LongEntry(fnv1a64(n.longAliases[a]), i & 0xffff);
      w++;
      a++;
    }
    i++;
  }
  if (w !== 120) unreachable();
  // `slice::sort_unstable_by_key` is not `const`; insertion sort is.
  let j: usize = 1;
  while (j < 120) {
    const key = out[j];
    let k: usize = j;
    while (k > 0 && out[k - 1].hash > key.hash) {
      out[k] = out[k - 1];
      k--;
    }
    out[k] = key;
    j++;
  }
  return out.slice();
}

/**
 * Build the sorted-by-hash long-name → param-index lookup at compile time.
 * `M` must equal `count_long_entries``(params)`. Index `i` corresponds 1:1
 * with `convert_params_array(params)[i]` (both preserve input order). Uses
 * insertion sort — `M` is bounded by the number of CLI flags (~120) and this
 * runs at const-eval, never at runtime.
 */
export function buildLongIndex_Help122(params: Lasting<Pinned<ParamHelp>[]>): Lasting<LongEntry[]> {
  const out = filled(122, new LongEntry(0n, 0));
  let w: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const n = params[i].names;
    const l = n.long;
    if (l !== null) {
      out[w] = new LongEntry(fnv1a64(l), i & 0xffff);
      w++;
    }
    let a: usize = 0;
    while (a < n.longAliases.length) {
      out[w] = new LongEntry(fnv1a64(n.longAliases[a]), i & 0xffff);
      w++;
      a++;
    }
    i++;
  }
  if (w !== 122) unreachable();
  // `slice::sort_unstable_by_key` is not `const`; insertion sort is.
  let j: usize = 1;
  while (j < 122) {
    const key = out[j];
    let k: usize = j;
    while (k > 0 && out[k - 1].hash > key.hash) {
      out[k] = out[k - 1];
      k--;
    }
    out[k] = key;
    j++;
  }
  return out.slice();
}

/**
 * Build the sorted-by-hash long-name → param-index lookup at compile time.
 * `M` must equal `count_long_entries``(params)`. Index `i` corresponds 1:1
 * with `convert_params_array(params)[i]` (both preserve input order). Uses
 * insertion sort — `M` is bounded by the number of CLI flags (~120) and this
 * runs at const-eval, never at runtime.
 */
export function buildLongIndex_Help148(params: Lasting<Pinned<ParamHelp>[]>): Lasting<LongEntry[]> {
  const out = filled(148, new LongEntry(0n, 0));
  let w: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const n = params[i].names;
    const l = n.long;
    if (l !== null) {
      out[w] = new LongEntry(fnv1a64(l), i & 0xffff);
      w++;
    }
    let a: usize = 0;
    while (a < n.longAliases.length) {
      out[w] = new LongEntry(fnv1a64(n.longAliases[a]), i & 0xffff);
      w++;
      a++;
    }
    i++;
  }
  if (w !== 148) unreachable();
  // `slice::sort_unstable_by_key` is not `const`; insertion sort is.
  let j: usize = 1;
  while (j < 148) {
    const key = out[j];
    let k: usize = j;
    while (k > 0 && out[k - 1].hash > key.hash) {
      out[k] = out[k - 1];
      k--;
    }
    out[k] = key;
    j++;
  }
  return out.slice();
}

/**
 * Build the sorted-by-hash long-name → param-index lookup at compile time.
 * `M` must equal `count_long_entries``(params)`. Index `i` corresponds 1:1
 * with `convert_params_array(params)[i]` (both preserve input order). Uses
 * insertion sort — `M` is bounded by the number of CLI flags (~120) and this
 * runs at const-eval, never at runtime.
 */
export function buildLongIndex_Help17(params: Lasting<Pinned<ParamHelp>[]>): Lasting<LongEntry[]> {
  const out = filled(17, new LongEntry(0n, 0));
  let w: usize = 0;
  let i: usize = 0;
  while (i < params.length) {
    const n = params[i].names;
    const l = n.long;
    if (l !== null) {
      out[w] = new LongEntry(fnv1a64(l), i & 0xffff);
      w++;
    }
    let a: usize = 0;
    while (a < n.longAliases.length) {
      out[w] = new LongEntry(fnv1a64(n.longAliases[a]), i & 0xffff);
      w++;
      a++;
    }
    i++;
  }
  if (w !== 17) unreachable();
  // `slice::sort_unstable_by_key` is not `const`; insertion sort is.
  let j: usize = 1;
  while (j < 17) {
    const key = out[j];
    let k: usize = j;
    while (k > 0 && out[k - 1].hash > key.hash) {
      out[k] = out[k - 1];
      k--;
    }
    out[k] = key;
    j++;
  }
  return out.slice();
}

/** `[i16; 128]` ASCII → index into `converted`. `-1` = no such short. */
function buildShortIndex(converted: Lasting<Pinned<ParamUsize>[]>): Lasting<i16[]> {
  const idx = filled<i16>(128, -1);
  let i: usize = 0;
  while (i < converted.length) {
    const s = converted[i].names.short;
    if (s !== null) idx[s & 127] = (i << 16) >> 16;
    i++;
  }
  return copied128I16(idx);
}

/**
 * FNV-1a 64. `const fn` so `comptime_table!` can pre-hash; also used at
 * runtime for the long-name index.
 */
function fnv1a64(bytes: Bytes): u64 {
  "use inline";
  let h: u64 = 0xcbf29ce484222325n;
  let i: usize = 0;
  while (i < bytes.length) {
    h ^= u64(bytes[i]);
    h = wrapU64(h * 0x100000001b3n);
    i++;
  }
  return h;
}

/** One long-name (or alias) lookup entry: hash → index into `converted`. */
export class LongEntry implements Value {
  constructor(
    readonly hash: u64,
    readonly idx: u16,
  ) {}
}

/**
 * Pre-converted param table. Either fully `const`-built via
 * `comptime_table!` (rodata, zero runtime cost) or
 * lazily built once per unique input slice via `ConvertedTable.forParams`
 * and interned for the process lifetime.
 */
export class ConvertedTable implements Value {
  constructor(
    readonly converted: Lasting<Pinned<ParamUsize>[]>,
    readonly nFlags: usize,
    readonly nSingle: usize,
    readonly nMulti: usize,
    /**
     * Sorted by `hash`; binary-searched in `find`. Populated by both the
     * const-eval path (`buildLongIndex` via `comptime_table!`) and the
     * runtime fallback path (`build`).
     */
    readonly longIndex: Lasting<LongEntry[]>,
    readonly shortIndex: Inline<Lasting<i16[]>, 128>,
  ) {}

  /**
   * Build a table entirely at compile time. All four arguments come from
   * the `const fn`s above via `comptime_table!`,
   * so the converted param array, category counts, sorted long-name hash
   * index, and short-name direct index all land in rodata —
   * zero runtime work.
   */
  static fromConst(
    converted: Lasting<Pinned<ParamUsize>[]>,
    nFlags: usize,
    nSingle: usize,
    nMulti: usize,
    longIndex: Lasting<LongEntry[]>,
  ): Pinned<ConvertedTable> {
    "use inline";
    return new ConvertedTable(converted, nFlags, nSingle, nMulti, longIndex, buildShortIndex(converted).slice());
  }

  static build(params: Lasting<Pinned<ParamHelp>[]>): Pinned<ConvertedTable> {
    "use cold";
    // Conversion loop — identical to `convertParamsArray` but heap-backed
    // because `N` is not a const here.
    const flags: Gc<Ref<usize>> = new Ref<usize>(0);
    const single: Gc<Ref<usize>> = new Ref<usize>(0);
    const multi: Gc<Ref<usize>> = new Ref<usize>(0);
    const converted = pinned(roomy<Pinned<ParamUsize>>(params.length));
    for (const p of params) {
      let index: usize = 0;
      if (p.names.long !== null || p.names.short !== null) {
        const takesValue = p.takesValue;
        let ctr: Aim<usize>;
        switch (takesValue) {
          case Values.None:
            ctr = new ToRef<usize>(flags);
            break;
          case Values.One:
          case Values.OneOptional:
            ctr = new ToRef<usize>(single);
            break;
          default:
            ctr = new ToRef<usize>(multi);
            break;
        }
        index = aimed(ctr);
        aim<usize>(ctr, aimed<usize>(ctr) + 1);
      }
      converted.push(new ParamUsize(index, p.names, p.takesValue));
    }
    const converted2 = converted.all();
    // Long-name index: one entry per long + alias, sorted by hash.
    const long = pinned(roomy<LongEntry>(converted2.length));
    const shortIndex = filled<i16>(128, -1);
    for (let i = 0; i < converted2.length; i++) {
      const p = converted2[i];
      const s = p.names.short;
      if (s !== null) shortIndex[s & 127] = (i << 16) >> 16;
      const l = p.names.long;
      if (l !== null) long.push(new LongEntry(fnv1a64(l), i & 0xffff));
      for (const alias of p.names.longAliases) long.push(new LongEntry(fnv1a64(alias), i & 0xffff));
    }
    // Insertion sort by hash (matches the const-eval `buildLongIndex`
    // path). `long.len()` is bounded by the per-command flag count (~tens),
    // and this is a one-shot cold operation, so an O(n²) insertion sort is
    // free — and it avoids dragging the generic `slice::sortUnstable`
    // (pdqsort) instantiation onto the `bun install` / `bun create` arg
    // path, which is the only place this `#[cold]` builder runs.
    let j: usize = 1;
    while (j < long.length) {
      const key = long.room[j];
      let k: usize = j;
      while (k > 0 && long.room[k - 1].hash > key.hash) {
        long.room[k] = long.room[k - 1];
        k--;
      }
      long.room[k] = key;
      j++;
    }
    const longIndex = long.all();
    return new ConvertedTable(converted2, flags.value, single.value, multi.value, longIndex, shortIndex.slice());
  }

  /**
   * Runtime name resolution. O(1) for shorts, O(log n) for longs (with a
   * final byte-compare to reject hash collisions). Const-built tables now
   * carry a rodata `longIndex` too, so the linear-scan fallback is only
   * reachable from a hand-rolled `from_const(.., &[])`.
   */
  find(this: Pinned<ConvertedTable>, name: Bytes): Pinned<ParamUsize> {
    if (name.length === 2 && name[0] === ch("-")) {
      const i = this.shortIndex[name[1] & 127];
      if (i >= 0) return this.converted[usizeOfInt(i)];
    } else if (name.length > 2 && name[0] === ch("-") && name[1] === ch("-")) {
      const key = name.subarray(2);
      if (this.longIndex.length !== 0) {
        const h = fnv1a64(key);
        const idx = partitionPoint(this.longIndex, 0, this.longIndex.length, e => e.hash < h);
        let j: usize = idx;
        while (j < this.longIndex.length && this.longIndex[j].hash === h) {
          const p = this.converted[this.longIndex[j].idx];
          if ((p.names.long !== null && isSame(p.names.long, key)) || p.names.longAliases.some(other => isSame(other, key))) return p;
          j++;
        }
      } else {
        return this.converted[findParamIndex(this.converted, name)];
      }
    }
    unreachable();
  }
}

/** Deprecated: Use `parseEx` instead */
export class ComptimeClap implements Value {
  constructor(
    public singleOptions: Lasting<(Bytes | null)[]>,
    readonly multiOptions: Lasting<Lasting<Bytes[]>[]>,
    readonly flags: Lasting<boolean[]>,
    readonly pos: Lasting<Bytes[]>,
    readonly passthroughPositionals: Lasting<Bytes[]>,
    readonly table: Pinned<ConvertedTable>,
  ) {}

  /**
   * `iter` must yield `&'static [u8]` (process-lifetime args, e.g. `OsIterator`)
   * because parsed values are stored by reference.
   *
   * `params` must be `'static` (every in-tree table is a `static`/`const`
   * item); the converted form is interned once per unique slice.
   *
   * **Cold path** — the startup hot set goes through
   * `comptime_table!` + `parseWithTable`
   * (`bun --version`, `bun run …`). Only non-startup callers that still hand a
   * raw `&'static [Param<Id>]` (`bun install`, `bun create`) reach this, so
   * it's marked `#[cold]` to keep the runtime-conversion machinery
   * (`forParams` registry, `build`) out of the startup hot cluster.
   */
  static parse(params: Lasting<Pinned<ParamHelp>[]>, iter: Pinned<OsIterator>, opt: Pinned<ParseOptions>): Pinned<ComptimeClap> {
    "use cold";
    return ComptimeClap.parseWithTable(forParams(params), iter, opt);
  }

  /**
   * Parse against a pre-converted table (see `comptime_table!`).
   * This is the zero-conversion-cost entry point — `table` is rodata.
   */
  static parseWithTable(table: Pinned<ConvertedTable>, iter: Pinned<OsIterator>, opt: Pinned<ParseOptions>): Pinned<ComptimeClap> {
    // `opt.allocator` dropped — global mimalloc.
    const end = table.nMulti;
    const multis = pinned(new Vec<Pinned<Vec<Bytes>>>());
    multis.reserve(end);
    for (let i = 0; i < end; i++) multis.push(new Vec<Bytes>());
    const pos = pinned(new Vec<Bytes>());
    const passthroughPositionals = pinned(new Vec<Bytes>());
    const singleOptions = vecOf(filled<Bytes | null>(table.nSingle, null)).all();
    const flags = vecOf(filled(table.nFlags, false)).all();
    const stream = pinned(
      new StreamingClap<Pinned<OsIterator>>(
        /* params */ table.converted,
        iter,
        { kind: StateKind.Normal },
        /* positional */ null,
        opt.diagnostic,
        opt.shortAliases,
        opt.unknownLongFlagsArePositional,
        opt.unknownLongFlagsAreErrors,
        opt.ignoredLongFlags,
        opt.unknownLongFlags,
      ),
    );
    for (;;) {
      const via$clapErrorErrorFrom$ThrownArgError2: Arg | null = viaArgError(() => stream.next());
      if (via$clapErrorErrorFrom$ThrownArgError2 === null) break;
      const arg = via$clapErrorErrorFrom$ThrownArgError2;
      const param = arg.param;
      if (param.names.long === null && param.names.short === null) {
        pos.push(arg.value!);
        if (opt.stopAfterPositionalAt > 0 && pos.length >= opt.stopAfterPositionalAt) {
          let remaining_ = stream.iter.argIterRemain();
          const first = remaining_.length !== 0 ? remaining_[0] : NOTHING;
          if (first.length !== 0 && isText(first, "--")) remaining_ = subarray(remaining_, 1);
          passthroughPositionals.reserve(remaining_.length);
          for (const arg_ of remaining_) passthroughPositionals.push(arg_);
          break;
        }
      } else if (param.takesValue === Values.One || (param.takesValue as Values) === Values.OneOptional) {
        if (singleOptions.length !== 0) singleOptions[param.id] = arg.value ?? NOTHING;
      } else if ((param.takesValue as Values) === Values.Many || (param.takesValue as Values) === Values.ManyOptional) {
        if (multis.length !== 0) multis.room[param.id].push(arg.value ?? NOTHING);
      } else if (flags.length !== 0) {
        flags[param.id] = true;
      }
    }
    const bytess = multis.all();
    const vec = pinned(new Vec<Lasting<Bytes[]>>());
    vec.reserve(bytess.length);
    for (const item of bytess) vec.push(item.all());
    return new ComptimeClap(singleOptions, /* multiOptions */ vec.all(), flags, pos.all(), passthroughPositionals.all(), table);
  }

  flag(this: Pinned<ComptimeClap>, name: Bytes): boolean {
    "use inline";
    const param = this.table.find(name);
    return this.flags[param.id];
  }

  option(this: Pinned<ComptimeClap>, name: Bytes): Bytes | null {
    "use inline";
    const param = this.table.find(name);
    return this.singleOptions[param.id];
  }

  options(this: Pinned<ComptimeClap>, name: Bytes): Lasting<Bytes[]> {
    "use inline";
    const param = this.table.find(name);
    return this.multiOptions[param.id];
  }

  has(this: Pinned<ComptimeClap>, name: Bytes): boolean {
    const param = this.table.find(name);
    switch (param.takesValue) {
      case Values.None:
        return this.flags[param.id];
      case Values.One:
      case Values.OneOptional:
        return this.singleOptions[param.id] !== null;
      default:
        return this.multiOptions[param.id].length !== 0;
    }
  }
}

class Room128I16 implements Value {
  constructor(readonly all: Inline<Lasting<i16[]>, 128>) {}
}
