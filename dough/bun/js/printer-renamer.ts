"use on demand";
import { ch, int } from "dough";
import { NOTHING, Vec8, bytesOf, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { resize } from "../rust/rows.ts";
import { innerIndex, isSliceRef, keyOfRef, sliceOfRef, sourceIndex } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { NoT, keyword } from "./ast-lexer-tables.ts";
import { SlotNamespace, SymbolKind, SymbolMap, useCountEstimate } from "./ast-symbol.ts";
import type { Use } from "./ast-symbol.ts";
import { Source } from "./ast.ts";
import { NameMinifier } from "./ast-nodes.ts";
import type { SlotCounts } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";

const BYTES_DOLLAR = bytesOf("$");

/** The renameable slot namespaces. Skips `MustNotBeRenamed`. */
const SLOT_NAMESPACES: SlotNamespace[] = [SlotNamespace.Default, SlotNamespace.Label, SlotNamespace.PrivateName, SlotNamespace.MangledProp];

/** The names are assigned before printing starts, so the printer only reads them. */
export class Renamer implements Value {
  constructor(
    readonly symbols: SymbolMap,
    readonly kind: RenamerKind,
  ) {}

  static noOp(symbols: SymbolMap, source: Source): Renamer {
    const kind: RenamerKind = { kind: RenamerKindKind.NoOp, value: source };
    return new Renamer(symbols, kind);
  }

  nameForSymbol(ref: SymbolRef): Bytes {
    const kind = this.kind;
    return kind.kind === RenamerKindKind.Number
      ? kind.a.nameForSymbol(this.symbols, kind.b, ref)
      : kind.kind === RenamerKindKind.NoOp
        ? originalNameForSymbol(this.symbols, kind.value, ref)
        : kind.value.nameForSymbol(this.symbols, ref);
  }
}

const enum RenamerKindKind {
  Number,
  NoOp,
  Minify,
}
type RenamerKind =
  | { readonly kind: RenamerKindKind.Number; readonly a: NumberRenamer; readonly b: IntMap<Bytes> }
  | { readonly kind: RenamerKindKind.NoOp; readonly value: Source }
  | { readonly kind: RenamerKindKind.Minify; readonly value: MinifyRenamer };

function originalNameForSymbol(symbols: SymbolMap, source: Source, ref: SymbolRef): Bytes {
  if (isSliceRef(ref)) return sliceOfRef(source.contents, ref);
  const resolved = symbols.follow(ref);
  const symbol = symbols.getConst(resolved);
  if (symbol !== null) return symbol.originalName;
  unreachable();
}

class SymbolSlot {
  constructor(
    public name: Bytes,
    public count: u32,
    public needsCapitalForJsx: boolean,
    /** Named ahead of `assign_names_by_frequency` (`MinifyRenamer::pin`). */
    public pinned: boolean,
  ) {}

  static initial(): SymbolSlot {
    return new SymbolSlot(NOTHING, 0, false, false);
  }
}

export class MinifyRenamer {
  constructor(
    readonly reservedNames: BytesMap<u32>,
    readonly slots: SymbolSlot[][],
    readonly topLevelSymbolToSlot: IntMap<usize>,
    /**
     * Set once use counts are in; `finish` names the slots with it. Kept
     * here so the bundler can pin cross-chunk names between the two steps.
     */
    public nameMinifier: NameMinifier | null,
  ) {}

  static init(firstTopLevelSlots: SlotCounts, reservedNames: BytesMap<u32>): MinifyRenamer {
    const slots: SymbolSlot[][] = [[], [], [], [], []];
    for (let ns = 0; ns < 5; ns++) resize(slots[ns], firstTopLevelSlots[ns], () => SymbolSlot.initial());
    // #14586: here, not in `compute_initial_reserved_names`, so `NumberRenamer` keeps user `$` verbatim.
    const result = reservedNames.set(BYTES_DOLLAR, 1);
    return new MinifyRenamer(reservedNames, slots, new IntMap<usize>(), null);
  }

  asRenamer(symbols: SymbolMap): Renamer {
    const kind: RenamerKind = { kind: RenamerKindKind.Minify, value: this };
    return new Renamer(symbols, kind);
  }

  nameForSymbol(symbols: SymbolMap, ref: SymbolRef): Bytes {
    const ref2 = symbols.follow(ref);
    const symbol = symbols.getConst(ref2)!;
    const ns: SlotNamespace = symbol.slotNamespace();
    if (ns === SlotNamespace.MustNotBeRenamed) return symbol.originalName;
    let i: usize;
    const it3 = symbol.getNestedScopeSlot();
    const i2 = it3 !== null ? it3 : this.topLevelSymbolToSlot.get(keyOfRef(ref2));
    if (i2 !== null) {
      i = i2;
    } else {
      return symbol.originalName;
    }
    // This has to be a pointer because the string might be stored inline
    return this.slots[ns][i].name;
  }

  accumulateSymbolUseCounts(
    symbols: SymbolMap,
    topLevelSymbols: StableSymbolCount[],
    symbolUses: IntMap<Use>,
    stableSourceIndices: u32[],
  ): void {
    // ArrayHashMap exposes parallel keys()/values() slices, no .iter().
    for (let i = 0; i < Math.min(symbolUses.keys.length, symbolUses.values.length); i++) {
      const key = symbolUses.keys[i];
      const value = symbolUses.values[i];
      this.accumulateSymbolUseCount(symbols, topLevelSymbols, key, useCountEstimate(value), stableSourceIndices);
    }
  }

  accumulateSymbolUseCount(
    symbols: SymbolMap,
    topLevelSymbols: StableSymbolCount[],
    ref: SymbolRef,
    count: u32,
    stableSourceIndices: u32[],
  ): void {
    const ref2 = symbols.followPrinted(ref);
    const symbol = symbols.getConst(ref2)!;
    const ns: SlotNamespace = symbol.slotNamespace();
    if (ns === SlotNamespace.MustNotBeRenamed) return;
    const i = symbol.getNestedScopeSlot();
    if (i !== null) {
      const slot = this.slots[ns][i];
      slot.count += count;
      if (symbol.mustStartWithCapitalLetterForJsx()) slot.needsCapitalForJsx = true;
      return;
    }
    topLevelSymbols.push(new StableSymbolCount(stableSourceIndices[sourceIndex(ref2)], ref2, count));
  }

  allocateTopLevelSymbolSlots(symbols: SymbolMap, topLevelSymbols: StableSymbolCount[]): void {
    // Upper bound (a ref can repeat across files); sizes the map and the
    // default namespace, where nearly all top-level symbols live, once.
    for (const stable of topLevelSymbols) {
      const symbol = symbols.getConst(stable.ref)!;
      const ns: SlotNamespace = symbol.slotNamespace();
      const mustStartWithCapital = symbol.mustStartWithCapitalLetterForJsx();
      const slots = this.slots[ns];
      const entry = this.topLevelSymbolToSlot.entry(keyOfRef(stable.ref), 0);
      if (entry.found) {
        const slot = slots[this.topLevelSymbolToSlot.values[entry.index]];
        slot.count += stable.count;
        if (mustStartWithCapital) slot.needsCapitalForJsx = true;
      } else {
        this.topLevelSymbolToSlot.values[entry.index] = slots.length;
        slots.push(new SymbolSlot(NOTHING, stable.count, mustStartWithCapital, false));
      }
    }
  }

  assignNamesByFrequency(nameMinifier: NameMinifier): void {
    const nameBuf = new Vec8(64);
    const sorted: SlotAndCount[] = [];
    for (const ns of SLOT_NAMESPACES) {
      const slots = this.slots[ns];
      sorted.length = 0;
      for (let at = 0; at < slots.length; at++) {
        const slot = slots[at];
        if (!slot.pinned) {
          const slot2 = slots[at];
          sorted.push(new SlotAndCount(at, slot2.count));
        }
      }
      sorted.sort((a, b) => SlotAndCount.lessThan(a, b));
      let nextName: int = 0;
      for (const data of sorted) {
        nameMinifier.numberToMinifiedName(nameBuf, nextName);
        nextName++;
        // Make sure we never generate a reserved name. We only have to worry
        // about collisions with reserved identifiers for normal symbols, and we
        // only have to worry about collisions with keywords for labels. We do
        // not have to worry about either for private names because they start
        // with a "#" character.
        switch (ns) {
          case SlotNamespace.Default:
            while (this.reservedNames.has(nameBuf.view())) {
              nameMinifier.numberToMinifiedName(nameBuf, nextName);
              nextName++;
            }
            if (slots[data.slot].needsCapitalForJsx) {
              while (nameBuf.view()[0] >= ch("a") && nameBuf.view()[0] <= ch("z")) {
                nameMinifier.numberToMinifiedName(nameBuf, nextName);
                nextName++;
              }
            }
            break;
          case SlotNamespace.Label:
            for (;;) {
              const found = keyword(nameBuf.view());
              if (found === NoT.None) break;
              nameMinifier.numberToMinifiedName(nameBuf, nextName);
              nextName++;
            }
            break;
          case SlotNamespace.PrivateName:
            nameBuf.insert(0, ch("#"));
            break;
        }
        slots[data.slot].name = kept(nameBuf.view());
      }
    }
  }
}

export class StableSymbolCount implements Value {
  constructor(
    readonly stableSourceIndex: u32,
    readonly ref: SymbolRef,
    readonly count: u32,
  ) {}

  static lessThan(i: StableSymbolCount, j: StableSymbolCount): int {
    if (i.count > j.count) return -1;
    if (i.count < j.count) return 1;
    if (i.stableSourceIndex < j.stableSourceIndex) return -1;
    if (i.stableSourceIndex > j.stableSourceIndex) return 1;
    const innerIndex2 = innerIndex(i.ref);
    const innerIndex3 = innerIndex(j.ref);
    return innerIndex2 < innerIndex3 ? -1 : innerIndex2 > innerIndex3 ? 1 : 0;
  }
}

class SlotAndCount implements Value {
  constructor(
    readonly slot: u32,
    readonly count: u32,
  ) {}

  static lessThan(a: SlotAndCount, b: SlotAndCount): int {
    return (b.count < a.count ? -1 : b.count > a.count ? 1 : 0) || (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0);
  }
}

/** Source index -> row of `NumberRenamer::names`. */
const enum RowOfSourceKind {
  /** The linker's table for all chunks, where the files of a chunk have consecutive rows. */
  Shared,
  /** A file is in several chunks (no code splitting): this chunk's files only. */
  Own,
}
type RowOfSource =
  | { readonly kind: RowOfSourceKind.Shared; readonly value: Fixed<u32> }
  | { readonly kind: RowOfSourceKind.Own; readonly value: IntMap<u32> };

/** `'a` is the linker's arena. */
class NumberRenamer {
  constructor(
    readonly rowOfSource: RowOfSource,
    /** The row of the chunk's first file. Row `first_row + i` is `names[i]`. */
    readonly firstRow: u32,
    /** By file of the chunk, then inner index. */
    readonly names: Gc<Bytes[][]>,
    /** Every name seen in the chunk's root scope → index into `slots`. */
    readonly ids: BytesMap<u32>,
    /** By name id: who holds that name in the root scope. */
    readonly slots: NameSlot[],
  ) {}

  /** The row of `names` for a file of the chunk. `None`: the file is in another chunk. */
  row(sourceIndex: u32): usize | null {
    let row: u32;
    const rowOfSource = this.rowOfSource;
    if (rowOfSource.kind === RowOfSourceKind.Shared) {
      const rows = rowOfSource.value;
      if (sourceIndex >= rows.length) return null;
      row = rows[sourceIndex];
    } else {
      const rows2 = rowOfSource.value;
      const found = rows2.get(sourceIndex);
      if (found === null) return null;
      row = found;
    }
    const row2 = (row - this.firstRow) >>> 0;
    return row2 < this.names.length ? row2 : null;
  }

  nameForSymbol(symbols: SymbolMap, crossChunkNames: IntMap<Bytes>, ref: SymbolRef): Bytes {
    if (isSliceRef(ref)) unreachable();
    const resolved = symbols.follow(ref);
    const sourceIndex2 = sourceIndex(resolved);
    const innerIndex2 = innerIndex(resolved);
    const row = this.row(sourceIndex2);
    if (row === null) {
      const symbol = symbols.symbolsForSource[sourceIndex2][innerIndex2];
      if (symbol.slotNamespace() === SlotNamespace.Default) {
        const name = crossChunkNames.get(keyOfRef(resolved));
        if (name !== null) return name;
      }
      return symbol.originalName;
    }
    const renamedList = this.names[row];
    if (renamedList.length > innerIndex2) {
      const renamed = renamedList[innerIndex2];
      if (renamed.length > 0) {
        // `StoreStr::slice` centralises the deref; allocated from
        // `self.arena` (or a bundler worker arena) or borrows an AST-arena `original_name`, both
        // of which outlive `self`.
        return renamed;
      }
    }
    return symbols.symbolsForSource[sourceIndex2][innerIndex2].originalName;
  }
}

class NameSlot implements Value {
  constructor(
    /**
     * The scope holding this name (`ROOT_SCOPE`, or a `NestedRenamer`
     * scope serial), or `NO_SCOPE`.
     */
    public scope: u32,
    /** Next collision counter for the name in that scope. */
    public count: u32,
    /**
     * The symbol holding the name, or `Ref::NONE` for reserved names and
     * counter-only entries, which every inner scope must avoid.
     */
    public owner: SymbolRef,
  ) {}

  become(other: Own<NameSlot>): void {
    this.scope = other.scope;
    this.count = other.count;
    this.owner = other.owner;
  }
}

export function computeReservedNamesForScope(scope: Scope, symbols: SymbolMap, names: BytesMap<u32>): void {
  forEachReservedNameInScope(scope, symbols, (name: Bytes): void => {
    const result = names.set(name, 1);
  });
}

/** Calls `f` with every name that `scope` must keep. */
function forEachReservedNameInScope(scope: Scope, symbols: SymbolMap, f: (a: Bytes) => void): void {
  for (let each = scope.members.first; each !== null; each = each.next) {
    const member = each.member;
    const symbol = symbols.getConst(member.ref)!;
    if (symbol.kind === SymbolKind.Unbound || symbol.mustNotBeRenamed()) f(symbol.originalName);
  }
  for (const ref of scope.generated) {
    const symbol2 = symbols.getConst(ref)!;
    if (symbol2.kind === SymbolKind.Unbound || symbol2.mustNotBeRenamed()) f(symbol2.originalName);
  }
  // Keep traversing down the scope tree toward a direct "eval" or a "with" to get all reserved names
  if (scope.containsDirectEval || scope.containsWith) {
    for (const child of scope.children) if (child.containsDirectEval || child.containsWith) forEachReservedNameInScope(child, symbols, f);
    return;
  }
}
