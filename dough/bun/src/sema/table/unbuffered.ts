"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Ordered, catchUp, int, u64, wrapU64 } from "dough";
import { Cells } from "../../model/sema/util/memory.ts";
import type { SemaAtom } from "../atom.ts";
import type { FlowId } from "../bind/index.ts";
import type { Task } from "../check/task.ts";
import type { JsxId } from "../hir.ts";
import { isLocalNumber } from "../local.ts";
import { type FileId, Sym } from "../program.ts";
import { type Bases, NO_NODE } from "../table.ts";
import type { TypeId } from "../types.ts";
import { AppendVec } from "../util/memory.ts";
import { AsBoolean, AsType } from "./packing.ts";

// Not buffered. `insert` writes the shared cell with a compare-and-swap, and the first value wins, so several threads
// can fill one table concurrently. It returns the stored value. `get` uses relaxed loads, so the caller must order
// another thread's write before its read. Used for the loader's and the type store's tables.

/** For a table whose owner defines the bit layout. */
export class WordsBySymbol implements Value {
  private constructor(
    private bases: Bases,
    private readonly cells: Inline<Pinned<Cells<u32>>>,
  ) {}

  static new(symbols: Bases): WordsBySymbol {
    return new WordsBySymbol(symbols, Cells.new<u32>(symbols.total()));
  }

  moved(): WordsBySymbol {
    return new WordsBySymbol(this.bases, this.cells.moved());
  }

  become(this: Pinned<WordsBySymbol>, other: WordsBySymbol): void {
    this.bases = other.bases;
    this.cells.become(other.cells);
  }

  raw(this: Pinned<WordsBySymbol>, key: Sym): u32 {
    const at = this.bases.at(key.file, key.id);
    if (at === null) return 0;
    const run = this.cells.run(at);
    return run !== null ? run.cells[at & 63] : 0;
  }

  insert(this: Pinned<WordsBySymbol>, key: Sym, raw: u32): u32 {
    const at = this.bases.at(key.file, key.id);
    return at !== null ? this.cells.putIfEmpty(at, raw) : raw;
  }
}

function unpackSymbol(raw: u64): Sym | null {
  return raw !== 1n ? new Sym(int(wrapU64(raw - 2n) >> 32n), int(wrapU64(raw - 2n) & 0xffffffffn)) : null;
}

export class SymbolsBySymbol implements Value {
  private constructor(
    private bases: Bases,
    private readonly cells: Inline<Pinned<Cells<u64>>>,
  ) {}

  static new(symbols: Bases): SymbolsBySymbol {
    return new SymbolsBySymbol(symbols, Cells.new<u64>(symbols.total()));
  }

  moved(): SymbolsBySymbol {
    return new SymbolsBySymbol(this.bases, this.cells.moved());
  }

  become(this: Pinned<SymbolsBySymbol>, other: SymbolsBySymbol): void {
    this.bases = other.bases;
    this.cells.become(other.cells);
  }

  lookUp(this: Pinned<SymbolsBySymbol>, key: Sym): Sym | null | undefined {
    const at = this.bases.at(key.file, key.id);
    if (at === null) return undefined;
    const run = this.cells.run(at);
    const raw = run !== null ? run.cells[at & 63] : 0n;
    return raw !== 0n ? unpackSymbol(raw) : undefined;
  }

  insert(this: Pinned<SymbolsBySymbol>, key: Sym, value: Sym | null): Sym | null {
    const at = this.bases.at(key.file, key.id);
    if (at === null) return value;
    const raw = value !== null ? wrapU64((wrapU64(u64(value.file) << 32n) | u64(value.id)) + 2n) : 1n;
    const first = Ordered.compareExchange(this.cells.runOrNew(at, 0n).cells, at & 63, 0n, raw);
    return first === 0n ? value : unpackSymbol(first);
  }
}

/** A value too large for a cell, for some of the symbols. */
export class ValuesBySymbol<T> implements Value {
  private constructor(
    private readonly handles: Inline<Pinned<WordsBySymbol>>,
    private readonly values: Inline<Pinned<AppendVec<T>>>,
  ) {}

  static new<T>(symbols: Bases): ValuesBySymbol<T> {
    return new ValuesBySymbol<T>(WordsBySymbol.new(symbols), AppendVec.new<T, 10>(10));
  }

  moved(): ValuesBySymbol<T> {
    return new ValuesBySymbol<T>(this.handles.moved(), this.values.moved());
  }

  become(this: Pinned<ValuesBySymbol<T>>, other: ValuesBySymbol<T>): void {
    this.handles.become(other.handles);
    this.values.become(other.values);
  }

  get(this: Pinned<ValuesBySymbol<T>>, key: Sym): T | null {
    const raw = this.handles.raw(key);
    return raw !== 0 ? this.values.get((raw - 1) >>> 0) : null;
  }

  /** The value is written before its handle is stored. If the cell already holds another handle, it's unreachable. */
  insert(this: Pinned<ValuesBySymbol<T>>, key: Sym, value: T): T {
    return this.values.get((this.handles.insert(key, (this.values.push(value) + 1) >>> 0) - 1) >>> 0);
  }
}

export class TypesByAtom {
  private readonly cells: Inline<Pinned<Cells<u32>>> = Cells.new<u32>();

  /** Returns `null` for an atom with `LOCAL`, because no entry is ever published for one. */
  get(key: SemaAtom): TypeId | null {
    // Another thread may have just allocated the cells for another id.
    catchUp();
    const run = this.cells.run(key);
    const raw = run !== null ? run.cells[key & 63] : 0;
    return raw !== 0 ? AsType.unpack(raw) : null;
  }

  insert(key: SemaAtom, value: TypeId): TypeId {
    if (isLocalNumber(key)) unreachable();
    return AsType.unpack(this.cells.putIfEmpty(key, AsType.pack(value)));
  }
}

// In the tables below, the entries are task-local and are dropped when the task begins its next file. No other task ever sees one. They're
// stored in 64-bit words.

export class BooleansInFile {
  constructor(private readonly slot: u32) {}

  get(task: Task, key: [FileId, FlowId]): boolean | null {
    const raw = int((task.getFileLocal().cell(this.slot, key[0], key[1] >>> 5) >> u64((key[1] & 31) * 2)) & 3n);
    return raw !== 0 ? AsBoolean.unpack(raw) : null;
  }

  /** Stores `value`, overwriting any existing value. */
  rewrite(task: Task, key: [FileId, FlowId], value: boolean): void {
    const [file, index] = key;
    if (index === NO_NODE) return;
    const shift = u64((index & 31) * 2);
    const others = task.getFileLocal().cell(this.slot, file, index >>> 5) & wrapU64(~wrapU64(3n << shift));
    task.getFileLocal().store(this.slot, file, index >>> 5, others | wrapU64(u64(AsBoolean.pack(value)) << shift));
  }
}

export class TypesInFile {
  constructor(private readonly slot: u32) {}

  get(task: Task, key: [FileId, JsxId]): TypeId | null {
    const raw = task.getFileLocal().cell(this.slot, key[0], key[1]);
    return raw !== 0n ? AsType.unpack(int(raw & 0xffffffffn)) : null;
  }

  /** Doesn't overwrite an existing value. Returns the stored value. */
  insert(task: Task, key: [FileId, JsxId], value: TypeId): TypeId {
    if (key[1] === NO_NODE) return value;
    const current = task.getFileLocal().putIfEmpty(this.slot, key[0], key[1], u64(AsType.pack(value)));
    return AsType.unpack(int(current & 0xffffffffn));
  }
}
