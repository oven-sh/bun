"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isAsciiLetter, isSame } from "../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../rust/core.ts";
import { with5 } from "../../rust/lists.ts";
import { aim, aimed } from "../../rust/pointers.ts";
import { Records, roomyRecords } from "../../rust/records.ts";
import { Vec, madeTimes, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { ch, int, letters, subarray, u64, wrapU64 } from "dough";
import type { ScopeUseList } from "../ast/ast-result.ts";
import {
  type AstRef,
  REF_NONE,
  RefTag,
  type Source,
  newRef,
  refEq,
  refInnerIndex,
  refIsEmpty,
  refIsSourceContentsSlice,
  refSourceIndex,
} from "../ast/index.ts";
import { KEY_BLOB_KEYWORDS, KEY_LENS_KEYWORDS, keyword, keywordsLen } from "../ast/lexer-tables.ts";
import { DeclaredSymbol, type DeclaredSymbolList, type NameMinifier, type Part, storeRefAsPtr } from "../ast/nodes.ts";
import { Kind as AstScopeKind, type MembersIter, Scope, membersIter, membersIterNext } from "../ast/scope.ts";
import { type AstSymbolMap, Kind as AstSymbolKind, SlotNamespace, type Use, useCountEstimate, useHasUnscoped } from "../ast/symbol.ts";
import { STRICT_MODE_RESERVED_WORDS, isStrictModeReservedWord } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { type ArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { type AutoBitSet, autoBitSetIsSet } from "../collections/bit-set.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap as ZigHashMapHashMap,
  OfAutoHashContext3,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxHash_AstRef,
} from "../collections/zig-hash-map.ts";
import { OfBytes2, OfBytes3 } from "../common/manuals.ts";
import { ThrownJsPrinterErrorError } from "./error.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { EntryKind, HashMap as MapHashMap } from "../model/hashbrown/map.ts";
import { RawEntryMutKind } from "../model/hashbrown/raw-entry.ts";
import { Format } from "../options-types/bundle-enums.ts";
import { OfU32 } from "../sema/atom.ts";
import { OneShotHasher } from "../wyhash/index.ts";
import { isInTask } from "../../rust/threads.ts";

/** The renameable slot namespaces. Skips `MustNotBeRenamed`. */
const SLOT_NAMESPACES: [SlotNamespace, SlotNamespace, SlotNamespace, SlotNamespace] = [
  SlotNamespace.Default,
  SlotNamespace.Label,
  SlotNamespace.PrivateName,
  SlotNamespace.MangledProp,
];

const ASSIGN_NAMES_BY_FREQUENCY_TABLE: Lasting<SlotNamespace[]> = [
  SLOT_NAMESPACES[0],
  SLOT_NAMESPACES[1],
  SLOT_NAMESPACES[2],
  SLOT_NAMESPACES[3],
];

const SCOPE_SCOPE_EMPTY_KEPT: Pinned<Scope> = Scope.EMPTY();

function nameScopesScope<T extends NameScopes>(self: T): u32 {
  "use inline";
  if (self instanceof NumberRenamer) return self.scope();
  return self.nameScopesScope();
}

type NameScopes = NumberRenamer | NestedRenamer;

function nameStrEmpty(): Bytes {
  return NOTHING;
}

function nameKeyHash(self: Bytes, state: Pinned<OneShotHasher>): void {
  "use inline";
  // Must match `<[u8] as Hash>::hash` so `Borrow<[u8]>` lookups agree.
  state.write(self);
}

export function nameKeyBorrow(self: Bytes): Bytes {
  return self;
}

/** The names are assigned before printing starts, so the printer only reads them. */
export class Renamer implements Value {
  constructor(
    readonly symbols: Pinned<AstSymbolMap>,
    readonly kind: RenamerKind,
  ) {}

  static noOp(symbols: Pinned<AstSymbolMap>, source: Pinned<Source>): Renamer {
    "use inline";
    const kind: RenamerKind = { kind: RenamerKindTag.NoOp, value: source };
    return new Renamer(symbols, kind);
  }

  nameForSymbol(ref_: AstRef): Bytes {
    const kind = this.kind;
    switch (kind.kind) {
      case RenamerKindTag.Number: {
        const { first: r, second: crossChunkNames } = kind;
        return r.nameForSymbol(this.symbols, crossChunkNames, ref_);
      }
      case RenamerKindTag.NoOp: {
        const source = kind.value;
        return originalNameForSymbol(this.symbols, source, ref_);
      }
      case RenamerKindTag.Minify:
        return kind.value.nameForSymbol(this.symbols, ref_);
    }
  }
}

const enum RenamerKindTag {
  Number,
  NoOp,
  Minify,
}
type RenamerKind =
  | {
      readonly kind: RenamerKindTag.Number;
      readonly first: Pinned<NumberRenamer>;
      readonly second: Pinned<ZigHashMapHashMap<AstRef, Bytes, AutoHashContext, typeof OfAutoHashContext3>>;
    }
  | { readonly kind: RenamerKindTag.NoOp; readonly value: Pinned<Source> }
  | { readonly kind: RenamerKindTag.Minify; readonly value: Pinned<MinifyRenamer> };

function originalNameForSymbol(symbols: Pinned<AstSymbolMap>, source: Pinned<Source>, ref_: AstRef): Bytes {
  if (refIsSourceContentsSlice(ref_))
    return cut(cowDeref_U8s(source.contents), refSourceIndex(ref_), (refSourceIndex(ref_) + refInnerIndex(ref_)) >>> 0);
  const resolved = symbols.follow(ref_);
  const symbol = symbols.getConst(resolved);
  if (symbol !== null) return symbol.originalName;
  unreachable();
}

class SymbolSlot implements Value {
  constructor(
    public name: TinyString,
    public count: u32,
    public needsCapitalForJsx: boolean,
    /** Named ahead of `assignNamesByFrequency` (`MinifyRenamer.pin`). */
    public pinned: boolean,
  ) {}

  moved(): SymbolSlot {
    return new SymbolSlot(this.name, this.count, this.needsCapitalForJsx, this.pinned);
  }

  become(this: Pinned<SymbolSlot>, other: SymbolSlot): void {
    this.name = other.name;
    this.count = other.count;
    this.needsCapitalForJsx = other.needsCapitalForJsx;
    this.pinned = other.pinned;
  }

  copy(): SymbolSlot {
    return new SymbolSlot(this.name, this.count, this.needsCapitalForJsx, this.pinned);
  }

  static default(): SymbolSlot {
    "use inline";
    return new SymbolSlot(
      { kind: TinyStringKind.String, value: nameStrEmpty() },
      /* count */ 0,
      /* needsCapitalForJsx */ false,
      /* pinned */ false,
    );
  }
}

class InlineString implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 15>,
    readonly len: u8,
  ) {}

  static init(str_: Bytes): Pinned<InlineString> {
    const len = Math.min(str_.length, 15);
    const this_ = pinned(new InlineString(new Uint8Array(15), len));
    const all = this_.bytes;
    const count = Math.min(this_.len, this_.len);
    for (let i = 0; i < count; i++) {
      const c = str_[i];
      all[i] = c;
    }
    return this_;
  }

  slice(this: Pinned<InlineString>): Bytes {
    return cut(this.bytes, 0, this.len);
  }
}

const enum TinyStringKind {
  InlineString,
  String,
}
type TinyString =
  | { readonly kind: TinyStringKind.InlineString; readonly value: Pinned<InlineString> }
  | { readonly kind: TinyStringKind.String; readonly value: Bytes };

function tinyStringInit(input: Bytes): TinyString {
  "use inline";
  if (input.length <= 15) return { kind: TinyStringKind.InlineString, value: InlineString.init(input) };
  const duped = allocSliceCopy2(input);
  return { kind: TinyStringKind.String, value: duped };
}

function tinyStringSlice(self: TinyString): Bytes {
  "use inline";
  if (self.kind === TinyStringKind.InlineString) return self.value.slice();
  // `StoreStr::slice` centralises the arena-backed deref; the payload
  // outlives `self` (the arena lives on the owning renamer).
  return self.value;
}

export class MinifyRenamer implements Value {
  constructor(
    readonly reservedNames: Inline<Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>>,
    readonly slots: Inline<Lasting<Pinned<Records<SymbolSlot>>[]>, 5>,
    readonly topLevelSymbolToSlot: Inline<Pinned<ZigHashMapHashMap<AstRef, usize, AutoHashContext, typeof OfAutoHashContext3>>>,
    /**
     * Set once use counts are in; `finish` names the slots with it. Kept
     * here so the bundler can pin cross-chunk names between the two steps.
     */
    public nameMinifier: NameMinifier | null,
  ) {}

  static init(firstTopLevelSlots: Lasting<u32[]>, reservedNames: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>): MinifyRenamer {
    let slots: [
      Pinned<Records<SymbolSlot>>,
      Pinned<Records<SymbolSlot>>,
      Pinned<Records<SymbolSlot>>,
      Pinned<Records<SymbolSlot>>,
      Pinned<Records<SymbolSlot>>,
    ] = [
      pinned(new Records<SymbolSlot>()),
      pinned(new Records<SymbolSlot>()),
      pinned(new Records<SymbolSlot>()),
      pinned(new Records<SymbolSlot>()),
      pinned(new Records<SymbolSlot>()),
    ];
    for (let i = 0; i < 5; i++) {
      const ns = i as SlotNamespace;
      const count = firstTopLevelSlots[i];
      const v = pinned(roomyRecords<SymbolSlot>(count));
      const each = pinned(SymbolSlot.default());
      v.resizeWith(count, () => each.copy());
      slots = with5(slots, ns, v);
    }
    // #14586: here, not in `computeInitialReservedNames`, so `NumberRenamer` keeps user `$` verbatim.
    reservedNames.put<typeof OfBytes3>(letters("$"), 1);
    return new MinifyRenamer(
      reservedNames.moved(),
      [slots[0], slots[1], slots[2], slots[3], slots[4]],
      /* topLevelSymbolToSlot */ ZigHashMapHashMap.default2(OfAutoHashContext3),
      /* nameMinifier */ null,
    );
  }

  asRenamer(this: Pinned<MinifyRenamer>, symbols: Pinned<AstSymbolMap>): Renamer {
    "use inline";
    const kind: RenamerKind = { kind: RenamerKindTag.Minify, value: this };
    return new Renamer(symbols, kind);
  }

  nameForSymbol(this: Pinned<MinifyRenamer>, symbols: Pinned<AstSymbolMap>, ref_: AstRef): Bytes {
    const ref2 = symbols.follow(ref_);
    const symbol = symbols.getConst(ref2)!;
    const ns = symbol.slotNamespace();
    if (ns === SlotNamespace.MustNotBeRenamed) return symbol.originalName;
    const symbolI = symbol.getNestedScopeSlot() ?? this.topLevelSymbolToSlot.get_2(ref2) ?? null;
    if (symbolI === null) return symbol.originalName;
    return tinyStringSlice(this.slots[ns].room[symbolI].name);
  }

  accumulateSymbolUseCounts(
    this: Pinned<MinifyRenamer>,
    symbols: Pinned<AstSymbolMap>,
    topLevelSymbols: Pinned<Vec<StableSymbolCount>>,
    symbolUses: Pinned<ArrayHashMap<AstRef, Use>>,
    stableSourceIndices: Lasting<u32[]>,
  ): void {
    // ArrayHashMap exposes parallel keys()/values() slices, no .iter().
    const all = symbolUses.getKeys();
    const values = symbolUses.getValues<u32, Vec<Use>, u32>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      this.accumulateSymbolUseCount(symbols, topLevelSymbols, key, useCountEstimate(values[i]), stableSourceIndices);
    }
  }

  accumulateSymbolUseCount(
    this: Pinned<MinifyRenamer>,
    symbols: Pinned<AstSymbolMap>,
    topLevelSymbols: Pinned<Vec<StableSymbolCount>>,
    ref_: AstRef,
    count: u32,
    stableSourceIndices: Lasting<u32[]>,
  ): void {
    const ref2 = symbols.followPrinted(ref_);
    const symbol = symbols.getConst(ref2)!;
    const ns = symbol.slotNamespace();
    if (ns === SlotNamespace.MustNotBeRenamed) return;
    const i = symbol.getNestedScopeSlot();
    if (i !== null) {
      const slot = this.slots[ns].room[i];
      slot.count = (slot.count + count) >>> 0;
      if (symbol.mustStartWithCapitalLetterForJsx()) slot.needsCapitalForJsx = true;
      return;
    }
    topLevelSymbols.push(new StableSymbolCount(stableSourceIndices[refSourceIndex(ref2)], ref2, count));
  }

  allocateTopLevelSymbolSlots(
    this: Pinned<MinifyRenamer>,
    symbols: Pinned<AstSymbolMap>,
    topLevelSymbols: Lasting<StableSymbolCount[]>,
  ): void {
    // Upper bound (a ref can repeat across files); sizes the map and the
    // default namespace, where nearly all top-level symbols live, once.
    this.topLevelSymbolToSlot.ensureTotalCapacityRef(topLevelSymbols.length);
    this.slots[SlotNamespace.Default].reserve(topLevelSymbols.length);
    for (const stable of topLevelSymbols) {
      const symbol = symbols.getConst(stable.ref_)!;
      const ns = symbol.slotNamespace();
      const mustStartWithCapital = symbol.mustStartWithCapitalLetterForJsx();
      const slots = this.slots[ns];
      const gpe = this.topLevelSymbolToSlot.getOrPutUsize(stable.ref_);
      if (gpe.foundExisting) {
        const at = aimed<usize>(gpe.valuePtr);
        const slot = slots.room[at];
        slot.count = (slot.count + stable.count) >>> 0;
        if (mustStartWithCapital) slot.needsCapitalForJsx = true;
      } else {
        aim<usize>(gpe.valuePtr, slots.length);
        slots.push(
          new SymbolSlot(
            { kind: TinyStringKind.String, value: nameStrEmpty() },
            stable.count,
            /* needsCapitalForJsx */ mustStartWithCapital,
            /* pinned */ false,
          ),
        );
      }
    }
  }

  /** The accumulated use count of a top-level symbol in this chunk, if it has one. */
  topLevelCount(this: Pinned<MinifyRenamer>, symbols: Pinned<AstSymbolMap>, ref_: AstRef): u32 | null {
    const ref2 = symbols.follow(ref_);
    const slot = this.topLevelSymbolToSlot.get_2(ref2);
    if (slot === null) return null;
    const ns = symbols.getConst(ref2)!.slotNamespace();
    return this.slots[ns].room[slot].count;
  }

  /**
   * Gives top-level symbol `ref_` the name `name` ahead of
   * `assignNamesByFrequency`, which then hands `name` to nothing else.
   * Used for bindings that cross chunks, so every chunk calls them the same.
   */
  pin(this: Pinned<MinifyRenamer>, symbols: Pinned<AstSymbolMap>, ref_: AstRef, name: Bytes): void {
    const ref2 = symbols.follow(ref_);
    const slot = this.topLevelSymbolToSlot.get_2(ref2);
    if (slot === null) return;
    const ns = symbols.getConst(ref2)!.slotNamespace();
    const slot2 = this.slots[ns].room[slot];
    slot2.name = tinyStringInit(name);
    slot2.pinned = true;
    this.reservedNames.put<typeof OfBytes3>(name, 1);
  }

  /**
   * Names every slot not already pinned, using the `nameMinifier` stored
   * by the accumulate step.
   */
  finish(this: Pinned<MinifyRenamer>): true | ThrownJsPrinterErrorError {
    const old = this.nameMinifier;
    this.nameMinifier = null as NameMinifier | null;
    const nameMinifier = old!;
    const result = this.assignNamesByFrequency(nameMinifier);
    this.nameMinifier = nameMinifier;
    if (result instanceof ThrownJsPrinterErrorError) return result;
    return true;
  }

  assignNamesByFrequency(this: Pinned<MinifyRenamer>, nameMinifier: NameMinifier): true | ThrownJsPrinterErrorError {
    const nameBuf = pinned(new Buf(64));
    const sorted = pinned(new Vec<SlotAndCount>());
    for (const ns of ASSIGN_NAMES_BY_FREQUENCY_TABLE) {
      const slots = this.slots[ns];
      sorted.length = 0;
      const all = slots.all();
      for (let slot = 0; slot < all.length; slot++) {
        const allSlot = all[slot];
        if (allSlot.pinned) continue;
        sorted.push(new SlotAndCount(slot, allSlot.count));
      }
      sortPart(sorted.room, 0, sorted.length, (x, y) => SlotAndCount.lessThan(x, y));
      let nextName: int = 0;
      for (const data of sorted.all()) {
        nameMinifier.numberToMinifiedName(nameBuf, nextName);
        nextName++;
        // Make sure we never generate a reserved name. We only have to worry
        // about collisions with reserved identifiers for normal symbols, and we
        // only have to worry about collisions with keywords for labels. We do
        // not have to worry about either for private names because they start
        // with a "#" character.
        switch (ns) {
          case SlotNamespace.Default:
            while (this.reservedNames.inner.containsKeyBytes(nameBuf.bytes())) {
              nameMinifier.numberToMinifiedName(nameBuf, nextName);
              nextName++;
            }
            if (slots.room[data.slot].needsCapitalForJsx) {
              while (nameBuf.room[0] >= ch("a") && nameBuf.room[0] <= ch("z")) {
                nameMinifier.numberToMinifiedName(nameBuf, nextName);
                nextName++;
              }
            }
            break;
          case SlotNamespace.Label:
            while (keyword(nameBuf.bytes()) !== null) {
              nameMinifier.numberToMinifiedName(nameBuf, nextName);
              nextName++;
            }
            break;
          case SlotNamespace.PrivateName:
            nameBuf.insert(0, ch("#"));
            break;
        }
        slots.room[data.slot].name = tinyStringInit(nameBuf.bytes());
      }
    }
    return true;
  }
}

export class StableSymbolCount implements Value {
  constructor(
    readonly stableSourceIndex: u32,
    readonly ref_: AstRef,
    readonly count: u32,
  ) {}

  static lessThan(i: StableSymbolCount, j: StableSymbolCount): int {
    if (i.count > j.count) return -1;
    if (i.count < j.count) return 1;
    if (i.stableSourceIndex < j.stableSourceIndex) return -1;
    if (i.stableSourceIndex > j.stableSourceIndex) return 1;
    return orderOf(refInnerIndex(i.ref_), refInnerIndex(j.ref_));
  }
}

class SlotAndCount implements Value {
  constructor(
    readonly slot: u32,
    readonly count: u32,
  ) {}

  static lessThan(a: SlotAndCount, b: SlotAndCount): int {
    "use inline";
    // Sort by descending count, then ascending slot.
    const order = orderOf(b.count, a.count);
    return order !== 0 ? order : orderOf(a.slot, b.slot);
  }
}

/** Source index -> row of `NumberRenamer.names`. */
const enum RowOfSourceKind {
  /** The linker's table for all chunks, where the files of a chunk have consecutive rows. */
  Shared,
  /** A file is in several chunks (no code splitting): this chunk's files only. */
  Own,
}
type RowOfSource =
  | { readonly kind: RowOfSourceKind.Shared; readonly value: Lasting<u32[]> }
  | { readonly kind: RowOfSourceKind.Own; readonly value: Pinned<MapHashMap<u32, u32, typeof OfU32>> };

/** `'a` is the linker's arena. */
export class NumberRenamer implements Value {
  constructor(
    readonly rowOfSource: RowOfSource,
    /** The row of the chunk's first file. Row `first_row + i` is `names[i]`. */
    readonly firstRow: u32,
    /** By file of the chunk, then inner index. */
    readonly names: Lasting<Pinned<Vec<Bytes>>[]>,
    /** Every name seen in the chunk's root scope → index into `slots`. */
    readonly ids: Inline<Pinned<MapHashMap<Bytes, u32, typeof OfBytes2>>>,
    /** By name id: who holds that name in the root scope. */
    readonly slots: Inline<Pinned<Vec<NameSlot>>>,
  ) {}

  moved(): NumberRenamer {
    return new NumberRenamer(this.rowOfSource, this.firstRow, this.names, this.ids.moved(), this.slots.moved());
  }

  keepName(this: Pinned<NumberRenamer>, name: Bytes): Bytes {
    return allocSliceCopy2(name);
  }

  scope(this: Pinned<NumberRenamer>): u32 {
    return ROOT_SCOPE;
  }

  idOf(this: Pinned<NumberRenamer>, name: Bytes): u32 | null {
    return this.ids.get(name);
  }

  intern(this: Pinned<NumberRenamer>, name: Bytes): u32 {
    "use inline";
    const [id, new_]: [u32, boolean] = internInto(this.ids, this.slots.length, name);
    if (new_) this.slots.push(NAME_SLOT_EMPTY);
    return id;
  }

  slot(this: Pinned<NumberRenamer>, id: u32): NameSlot {
    return this.slots.room[id];
  }

  setSlot(this: Pinned<NumberRenamer>, id: u32, slot: NameSlot): void {
    this.slots.room[id] = slot;
  }

  sees(this: Pinned<NumberRenamer>, owner: AstRef): boolean {
    "use inline";
    // Top-level symbols of the whole chunk share one scope.
    return true;
  }

  /**
   * `filesInChunk`: the files whose symbols the chunk declares, to size
   * the name table. `symbols` spans the whole bundle and every chunk's
   * renamer is alive at once, so sizing from it costs a bundle-sized table
   * per chunk.
   */
  static init(
    symbols: Pinned<AstSymbolMap>,
    rootNames: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>,
    filesInChunk: Lasting<u32[]>,
    sharedRows: Lasting<u32[]> | null,
  ): NumberRenamer {
    let rowOfSource: RowOfSource;
    let firstRow: u32;
    if (sharedRows !== null && filesInChunk.length > 0) {
      const first = filesInChunk[0];
      rowOfSource = { kind: RowOfSourceKind.Shared, value: sharedRows };
      firstRow = sharedRows[first];
    } else {
      const count = filesInChunk.length;
      const map = pinned(MapHashMap.default<u32, typeof OfU32>(OfU32));
      for (let i = 0; i < count; i++) {
        const k = filesInChunk[i];
        map.insert_2<u32, typeof OfU32>(k, i);
      }
      rowOfSource = { kind: RowOfSourceKind.Own, value: map };
      firstRow = 0;
    }
    let sum: usize = 0;
    for (const item of filesInChunk) sum += symbols.symbolsForSource.room[item].length;
    const capacity = rootNames.inner.len() + Math.trunc(sum / 4);
    const each = pinned(new Vec<Bytes>());
    const list = pinned(vecOf(madeTimes(filesInChunk.length, (): Pinned<Vec<Bytes>> => each.clone())));
    for (let i = 0; i < filesInChunk.length; i++) list.room[i].reserve(symbols.symbolsForSource.room[filesInChunk[i]].length);
    const r = pinned(
      new NumberRenamer(
        rowOfSource,
        firstRow,
        /* names */ list.all(),
        /* ids */ MapHashMap.withCapacityAndHasher(capacity),
        /* slots */ roomy<NameSlot>(capacity),
      ),
    );
    // `rootNames` owns its keys and is dropped by the caller; copy them.
    const iterator = pinned(rootNames.inner.iter());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [key, count] = next;
      const duped = allocSliceCopy2(key);
      const id = r.intern(duped);
      r.slots.room[id] = new NameSlot(ROOT_SCOPE, count, REF_NONE);
    }
    // Debug-only, presence-checked symbol dump.
    return r.moved();
  }

  /** `crossChunkNames`: this renamer reserves the names of other chunks' symbols and stores no copy. */
  asRenamer(
    this: Pinned<NumberRenamer>,
    symbols: Pinned<AstSymbolMap>,
    crossChunkNames: Pinned<ZigHashMapHashMap<AstRef, Bytes, AutoHashContext, typeof OfAutoHashContext3>>,
  ): Renamer {
    "use inline";
    const kind: RenamerKind = { kind: RenamerKindTag.Number, first: this, second: crossChunkNames };
    return new Renamer(symbols, kind);
  }

  /** The row of `names` for a file of the chunk. `null`: the file is in another chunk. */
  row(this: Pinned<NumberRenamer>, sourceIndex: u32): usize | null {
    const rowOfSource = this.rowOfSource;
    let row: u32;
    if (rowOfSource.kind === RowOfSourceKind.Shared) {
      const rows = rowOfSource.value;
      if (sourceIndex >= rows.length) return null;
      row = rows[sourceIndex];
    } else {
      const rows = rowOfSource.value;
      const x = rows.get_3<u32, typeof OfU32>(sourceIndex);
      if (x === null) return null;
      row = x;
    }
    const row2 = (row - this.firstRow) >>> 0;
    return row2 < this.names.length ? row2 : null;
  }

  addTopLevelSymbol(this: Pinned<NumberRenamer>, symbols: Pinned<AstSymbolMap>, inputRef: AstRef): void {
    const ref_ = symbols.follow(inputRef);
    // A symbol of another chunk's file prints under its `crossChunkNames` entry.
    const row = this.row(refSourceIndex(ref_));
    if (row === null) return;
    // Don't rename the same symbol more than once
    const inner = this.names[row];
    if (inner.length > refInnerIndex(ref_) && inner.room[refInnerIndex(ref_)].length > 0) return;
    // Don't rename unbound symbols, symbols marked as reserved names, labels, or private names
    const symbol = symbols.getConst(ref_)!;
    if (symbol.slotNamespace() !== SlotNamespace.Default) return;
    const originalName = symbol.originalName;
    const name = findUnusedName(this, originalName, ref_) ?? originalName;
    storeName(this.names[row], refInnerIndex(ref_), name);
  }

  /**
   * Gives top-level symbol `ref_` the name `name` (taken to be free in the
   * root scope) so later symbols are numbered around it. Used for bindings
   * that cross chunks, so every chunk calls them the same.
   */
  pinTopLevelSymbol(this: Pinned<NumberRenamer>, symbols: Pinned<AstSymbolMap>, ref_: AstRef, name: Bytes): void {
    const ref2 = symbols.follow(ref_);
    if (symbols.getConst(ref2)!.slotNamespace() !== SlotNamespace.Default) return;
    const id = this.intern(name);
    this.slots.room[id] = new NameSlot(ROOT_SCOPE, 1, ref2);
    const row = this.row(refSourceIndex(ref2));
    if (row !== null) storeName(this.names[row], refInnerIndex(ref2), name);
  }

  addTopLevelDeclaredSymbols(
    this: Pinned<NumberRenamer>,
    symbols: Pinned<AstSymbolMap>,
    declaredSymbols: Pinned<DeclaredSymbolList>,
  ): void {
    "use inline";
    DeclaredSymbol.forEachTopLevelSymbol(declaredSymbols, this, (r, ref_) => {
      r.addTopLevelSymbol(symbols, ref_);
    });
  }

  /** Takes the names a `NestedRenamer` over this renamer assigned. */
  absorb(this: Pinned<NumberRenamer>, nested: NestedNames): void {
    "use inline";
    const row = this.row(nested.sourceIndex);
    if (row !== null) this.names[row].become(nested.names);
  }

  nameForSymbol(
    this: Pinned<NumberRenamer>,
    symbols: Pinned<AstSymbolMap>,
    crossChunkNames: Pinned<ZigHashMapHashMap<AstRef, Bytes, AutoHashContext, typeof OfAutoHashContext3>>,
    ref_: AstRef,
  ): Bytes {
    if (refIsSourceContentsSlice(ref_)) unreachable();
    const resolved = symbols.follow(ref_);
    const sourceIndex = refSourceIndex(resolved);
    const innerIndex = refInnerIndex(resolved);
    const row = this.row(sourceIndex);
    if (row === null) {
      const symbol = symbols.symbolsForSource.room[sourceIndex].room[innerIndex];
      if (symbol.slotNamespace() === SlotNamespace.Default) {
        const name = crossChunkNames.get(resolved, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
        if (name !== null) return name;
      }
      return symbol.originalName;
    }
    const renamedList = this.names[row];
    if (renamedList.length > innerIndex) {
      const renamed = renamedList.room[innerIndex];
      if (renamed.length > 0) return renamed;
    }
    return symbols.symbolsForSource.room[sourceIndex].room[innerIndex].originalName;
  }
}

/**
 * Name ids are dense small integers; multiply-shift spreads them for
 * hashbrown's top-bit tag.
 */
export class IdHasher implements Value {
  constructor(public value: u64) {}

  static default(): IdHasher {
    return new IdHasher(0n);
  }

  writeU32(this: Pinned<IdHasher>, n: u32): void {
    this.value = wrapU64(u64(n) * 0x9e3779b97f4a7c15n);
  }
}

class NameSlot implements Value {
  constructor(
    /**
     * The scope holding this name (`ROOT_SCOPE`, or a `NestedRenamer`
     * scope serial), or `NO_SCOPE`.
     */
    readonly scope: u32,
    /** Next collision counter for the name in that scope. */
    readonly count: u32,
    /**
     * The symbol holding the name, or `Ref.NONE` for reserved names and
     * counter-only entries, which every inner scope must avoid.
     */
    readonly owner: AstRef,
  ) {}
}

const NO_SCOPE: u32 = 0;

const ROOT_SCOPE: u32 = 1;

const NAME_SLOT_EMPTY: NameSlot = new NameSlot(NO_SCOPE, 0, REF_NONE);

const enum NameUseKind {
  Unused,
  SameScope,
  Used,
}
type NameUse =
  | { readonly kind: NameUseKind.Unused }
  | { readonly kind: NameUseKind.SameScope; readonly value: u32 }
  | { readonly kind: NameUseKind.Used };

function find<Self extends { slot(id: u32): NameSlot; sees(owner: AstRef): boolean } & NameScopes>(self: Self, id: u32 | null): NameUse {
  if (id === null) return { kind: NameUseKind.Unused };
  const slot = self.slot(id);
  if (slot.scope === NO_SCOPE) return { kind: NameUseKind.Unused };
  if (slot.scope === nameScopesScope(self)) return { kind: NameUseKind.SameScope, value: slot.count };
  if (refIsEmpty(slot.owner) || self.sees(slot.owner)) return { kind: NameUseKind.Used };
  return { kind: NameUseKind.Unused };
}

/**
 * Takes `name` for `owner` in the current scope if free, else the first
 * free `name2`, `name3`, …. `null`: `name` itself was free.
 */
function findUnusedName<
  Self extends {
    idOf(name: Bytes): u32 | null;
    keepName(name: Bytes): Bytes;
    intern(name: Bytes): u32;
    setSlot(id: u32, slot: NameSlot): void;
    slot(id: u32): NameSlot;
    sees(owner: AstRef): boolean;
  } & NameScopes,
>(self: Self, inputName: Bytes, owner: AstRef): Bytes | null {
  const ownedName = validIdentifierFor(inputName);
  const normalized = ownedName !== null;
  const name = ownedName ?? inputName;
  const id = self.idOf(name);
  const use_ = find(self, id);
  if (use_.kind === NameUseKind.Unused) {
    const unchanged = !normalized || isSame(name, inputName);
    const name2 = unchanged ? inputName : self.keepName(name);
    const id2 = id ?? self.intern(name2);
    const scope = nameScopesScope(self);
    self.setSlot(id2, new NameSlot(scope, 1, owner));
    if (unchanged) return null;
    return name2;
  }
  // To avoid O(n^2) behavior, the number must start off being the number
  // used last time there was a collision with this name in this scope;
  // sibling scopes can reuse the same numbers.
  const prefixId = id!;
  const x: u32 = use_.kind === NameUseKind.SameScope ? use_.value : 1;
  let tries: u32 = x;
  const candidate = pinned(numberedNameBuffer(name));
  for (;;) {
    tries = (tries + 1) >>> 0;
    writeNumberedName(candidate, name.length, tries);
    const candidateId = self.idOf(candidate.slice());
    if (find(self, candidateId).kind === NameUseKind.Unused) {
      const scope = nameScopesScope(self);
      // Where to resume for the next collision in this scope.
      const prefixSlot = self.slot(prefixId);
      self.setSlot(prefixId, new NameSlot(scope, tries, prefixSlot.scope === scope ? prefixSlot.owner : REF_NONE));
      const renamed = self.keepName(candidate.slice());
      const candidateId2 = candidateId ?? self.intern(renamed);
      self.setSlot(candidateId2, new NameSlot(scope, 1, owner));
      return renamed;
    }
  }
}

/**
 * `name` made a valid identifier (`let` → `_let`, non-ASCII escapes), or
 * `null` when it already is one.
 */
function validIdentifierFor(name: Bytes): Bytes | null {
  // `MutableString.ensureValidIdentifier` always heap-allocates, even
  // when the input is already a valid ASCII identifier; the strict-mode
  // reserved-word remap is the only transform that fires for an
  // otherwise-valid ASCII name.
  if (isSimpleAsciiIdentifier(name) && !isStrictModeReservedWord(name)) return null;
  const valid = MutableString.ensureValidIdentifier(name);
  return valid;
}

function numberedNameBuffer(name: Bytes): MutableString {
  "use inline";
  const candidate = MutableString.initEmpty();
  candidate.growIfNeeded(name.length + 4);
  candidate.appendSlice(name);
  return candidate.moved();
}

/** `candidate[..prefix_len]` followed by `n`. */
function writeNumberedName(candidate: Pinned<MutableString>, prefixLen: usize, n: u32): void {
  candidate.list.truncate(prefixLen);
  candidate.appendInt(u64(n));
}

function internInto(ids: Pinned<MapHashMap<Bytes, u32, typeof OfBytes2>>, nextId: u32, name: Bytes): [u32, boolean] {
  const fromKey = ids.rawEntryMut().fromKey(name);
  if (fromKey.kind === RawEntryMutKind.Occupied) return [fromKey.value.get(), false];
  const v = fromKey.value;
  const state = OneShotHasher.default();
  nameKeyHash(name, state);
  const hash = state.hash;
  v.map.add(hash, name, nextId);
  return [nextId, true];
}

function storeName(names: Pinned<Vec<Bytes>>, innerIndex: u32, name: Bytes): void {
  "use inline";
  const newLen = Math.max(names.length, innerIndex + 1);
  if (names.length < newLen) names.resize(newLen, nameStrEmpty());
  names.room[innerIndex] = name;
}

/** What a `NestedRenamer` and the index of its uses leave to the next ones of their thread */
class Rooms {
  readonly overlay: Inline<Pinned<MapHashMap<u32, u32, typeof OfU32>>> = MapHashMap.default(OfU32);
  readonly slots: Inline<Pinned<Vec<NameSlot>>> = new Vec<NameSlot>();
  readonly localIds: Inline<Pinned<MapHashMap<Bytes, u32, typeof OfBytes2>>> = MapHashMap.default(OfBytes2);
  readonly undo: Inline<Pinned<Vec<[u32, u32]>>> = new Vec<[u32, u32]>();
  readonly offsets: Inline<Pinned<Vec<u32>>> = new Vec<u32>();
  readonly scopeIndices: Inline<Pinned<Vec<u32>>> = new Vec<u32>();
  readonly aliases: Inline<Pinned<Vec<[u64, u32]>>> = new Vec<[u64, u32]>();
}

let roomsHere: PerThread<Rooms | null> = null;

/** A thread has one renamer at work. */
let roomsInUse: PerThread<Rooms | null> = null;

/**
 * Names the nested scopes of one file once every top-level symbol of the
 * chunk is named (`NumberRenamer`), which it only reads; files can run in
 * parallel. `intoNames` hands the result back for `NumberRenamer.absorb`.
 */
export class NestedRenamer implements Value {
  constructor(
    readonly root: Pinned<NumberRenamer>,
    readonly symbols: Pinned<AstSymbolMap>,
    readonly uses: Pinned<ScopeUses>,
    readonly sourceIndex: u32,
    /** This file's names; starts as the top-level ones. */
    readonly names: Inline<Pinned<Vec<Bytes>>>,
    /**
     * Name id (the root's ids, then `localIds`) -> index in `slots` of the
     * innermost enclosing scope's slot for that name; ids not present read
     * the root's slot. Slots of scopes already left are dropped, so a present
     * slot is always an enclosing one.
     */
    readonly overlay: Inline<Pinned<MapHashMap<u32, u32, typeof OfU32>>>,
    /** Ids `root.slots.len()..nextLocalId` are this file's `localIds`. */
    public nextLocalId: u32,
    readonly slots: Inline<Pinned<Vec<NameSlot>>>,
    /** Names first seen in this file's nested scopes. */
    readonly localIds: Inline<Pinned<MapHashMap<Bytes, u32, typeof OfBytes2>>>,
    /**
     * `(id, 0)` for an id the scope added to `overlay`, else `(id, 1 + the
     * index it mapped to)`; restored on scope exit.
     */
    readonly undo: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The AST scope being named and its serial number (from `ROOT_SCOPE + 1`). */
    public scope: u32,
    public nextScope: u32,
    public astScope: Pinned<Scope>,
  ) {}

  nameScopesScope(this: Pinned<NestedRenamer>): u32 {
    return this.scope;
  }

  keepName(this: Pinned<NestedRenamer>, name: Bytes): Bytes {
    return allocSliceCopy2(name);
  }

  idOf(this: Pinned<NestedRenamer>, name: Bytes): u32 | null {
    "use inline";
    return this.root.ids.get(name) ?? this.localIds.get(name) ?? null;
  }

  intern(this: Pinned<NestedRenamer>, name: Bytes): u32 {
    "use inline";
    const [id, new_]: [u32, boolean] = internInto(this.localIds, this.nextLocalId, name);
    if (new_) this.nextLocalId = (this.nextLocalId + 1) >>> 0;
    return id;
  }

  slot(this: Pinned<NestedRenamer>, id: u32): NameSlot {
    const local = this.overlay.get_3<u32, typeof OfU32>(id);
    if (local === null) return id < this.root.slots.length ? this.root.slots.room[id] : NAME_SLOT_EMPTY;
    return this.slots.room[local];
  }

  setSlot(this: Pinned<NestedRenamer>, id: u32, slot: NameSlot): void {
    const entry2 = this.overlay.entry_2<u32, typeof OfU32>(id);
    if (entry2.kind === EntryKind.Occupied) {
      const entry = entry2.value;
      const local = entry.get();
      if (this.slots.room[local].scope === this.scope) {
        this.slots.room[local] = slot;
        return;
      }
      this.undo.push([id, (local + 1) >>> 0]);
      const at = entry.at;
      entry.map.values.room[at] = this.slots.length;
      this.slots.push(slot);
      return;
    }
    const entry = entry2.value;
    this.undo.push([id, 0]);
    entry.map.add(entry.hash, entry.key, this.slots.length);
    this.slots.push(slot);
  }

  sees(this: Pinned<NestedRenamer>, owner: AstRef): boolean {
    return this.uses.sees(owner, this.astScope);
  }

  /**
   * `arena`: where made-up names go; must outlive printing (the bundler
   * passes the worker thread's arena).
   */
  static new(
    root: Pinned<NumberRenamer>,
    crossChunkNames: Pinned<ZigHashMapHashMap<AstRef, Bytes, AutoHashContext, typeof OfAutoHashContext3>>,
    uses: Pinned<ScopeUses>,
    sourceIndex: u32,
  ): NestedRenamer {
    const symbolCount = uses.symbols.symbolsForSource.room[sourceIndex].length;
    const row = root.row(sourceIndex);
    // Nobody else looks for the names of the nested symbols of this file, so they can go into the same room.
    const names = row !== null && !isInTask() ? pinned(root.names[row].moved()) : pinned(roomy<Bytes>(symbolCount));
    if (row !== null && names.length === 0) names.add(root.names[row].all());
    names.resize(symbolCount, nameStrEmpty());
    const rooms = (roomsInUse = roomsHere ?? new Rooms());
    roomsHere = null;
    return new NestedRenamer(
      root,
      uses.symbols,
      uses,
      sourceIndex,
      names.moved(),
      rooms.overlay.moved(),
      /* nextLocalId */ root.slots.length,
      rooms.slots.moved(),
      rooms.localIds.moved(),
      rooms.undo.moved(),
      ROOT_SCOPE,
      /* nextScope */ ROOT_SCOPE + 1,
      /* astScope */ SCOPE_SCOPE_EMPTY_KEPT,
    );
  }

  /** Reserves `name` for this file. Call it before `assignNamesRecursive`. */
  reserve(this: Pinned<NestedRenamer>, name: Bytes): void {
    const id = this.idOf(name) ?? this.intern(name);
    if (this.slot(id).scope !== NO_SCOPE) return;
    this.setSlot(id, new NameSlot(ROOT_SCOPE, 1, REF_NONE));
  }

  intoNames(this: Pinned<NestedRenamer>): NestedNames {
    const rooms = (roomsHere = roomsInUse ?? new Rooms());
    roomsInUse = null;
    this.overlay.clear();
    this.localIds.clear();
    rooms.overlay.become(this.overlay);
    rooms.localIds.become(this.localIds);
    rooms.slots.takeRoomOf(this.slots);
    rooms.undo.takeRoomOf(this.undo);
    return new NestedNames(this.sourceIndex, this.names.moved());
  }

  assignName(this: Pinned<NestedRenamer>, inputRef: AstRef): void {
    const symbols = this.symbols;
    const ref_ = symbols.follow(inputRef);
    // A link out of the file leads to a top-level symbol, already named.
    if (refSourceIndex(ref_) !== this.sourceIndex) return;
    // Don't rename the same symbol more than once
    if (this.names.room[refInnerIndex(ref_)].length > 0) return;
    // Don't rename unbound symbols, symbols marked as reserved names, labels, or private names
    const symbol = symbols.getConst(ref_)!;
    if (symbol.slotNamespace() !== SlotNamespace.Default) return;
    const originalName = symbol.originalName;
    const name = findUnusedName(this, originalName, ref_) ?? originalName;
    this.names.room[refInnerIndex(ref_)] = name;
  }

  /** Names `scope` and everything below it. */
  assignNamesRecursive(this: Pinned<NestedRenamer>, scope: Pinned<Scope>, sorted: Pinned<Vec<u32>>): void {
    const { scope: parent, astScope: parent2 } = this;
    const undoMark = this.undo.length;
    const slotsMark = this.slots.length;
    this.scope = this.nextScope;
    this.nextScope = (this.nextScope + 1) >>> 0;
    this.astScope = scope;
    sorted.length = 0;
    let iterator = membersIter(scope.members);
    for (;;) {
      const ref = new Ref<MembersIter>(iterator);
      const result = membersIterNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const valueRef = result[1];
      sorted.push(refInnerIndex(valueRef.ref_));
    }
    sortPart(sorted.room, 0, sorted.length, (x, y) => orderOf(x, y));
    const end = sorted.length;
    for (let i = 0; i < end; i++) this.assignName(newRef(sorted.room[i], this.sourceIndex, RefTag.Symbol));
    for (const ref_ of vecSlice<Vec<AstRef>, u64>(scope.generated)) this.assignName(ref_);
    for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(scope.children)) {
      this.assignNamesRecursive(storeRefAsPtr<Pinned<Scope>>(child)!, sorted);
    }
    for (let i = this.undo.length - 1; i >= undoMark; i--) {
      const [id, prev] = this.undo.room[i];
      if (prev === 0) this.overlay.removeU32(id);
      else this.overlay.insert_2<u32, typeof OfU32>(id, (prev - 1) >>> 0);
    }
    this.undo.truncate(undoMark);
    this.slots.truncate(slotsMark);
    this.scope = parent;
    this.astScope = parent2;
  }
}

export class NestedNames implements Value {
  constructor(
    readonly sourceIndex: u32,
    readonly names: Pinned<Vec<Bytes>>,
  ) {}
}

/**
 * Fast-path for `MutableString.ensureValidIdentifier`: returns `true` iff
 * `s` is a non-empty ASCII identifier (`[A-Za-z_$][A-Za-z0-9_$]*`), for which
 * that function returns the input unchanged (modulo the strict-mode reserved
 * word remap, handled by the caller) but still allocates.
 */
function isSimpleAsciiIdentifier(s: Bytes): boolean {
  "use inline";
  if (s.length === 0) return false;
  const first = s[0];
  const rest = cut(s, 1);
  if (!(isAsciiLetter(first) || first === ch("_") || first === ch("$"))) return false;
  for (const c of rest) if (!(isAsciiAlphanumeric(c) || c === ch("_") || c === ch("$"))) return false;
  return true;
}

/**
 * One file's `Ast.scopeUses`, indexed on first use so the number renamer
 * can ask whether a nested binding would capture a reference to an enclosing
 * binding of the same name.
 */
export class ScopeUses implements Value {
  constructor(
    public sourceIndex: u32,
    readonly list: ScopeUseList,
    readonly parts: Lasting<Pinned<Part>[]>,
    readonly partsLive: AutoBitSet,
    readonly symbols: Pinned<AstSymbolMap>,
    public index: Pinned<ScopeUseIndex> | null,
  ) {}

  static new(
    sourceIndex: u32,
    list: ScopeUseList,
    parts: Lasting<Pinned<Part>[]>,
    partsLive: AutoBitSet,
    symbols: Pinned<AstSymbolMap>,
  ): ScopeUses {
    return new ScopeUses(sourceIndex, list, parts, partsLive, symbols, /* index */ null);
  }

  /**
   * Whether a binding in `scope` would capture a reference to `symbol`,
   * i.e. whether `symbol` is referenced in `scope` or anywhere inside it.
   * A function body or catch block also sees its parameter scope, which it
   * cannot redeclare.
   */
  sees(this: Pinned<ScopeUses>, symbol: AstRef, scope: Pinned<Scope>): boolean {
    const scopeParent = scope.parent;
    const kind = scope.kind;
    const parent = scopeParent !== null ? storeRefAsPtr<Pinned<Scope>>(scopeParent)! : null;
    const scope2 =
      kind === AstScopeKind.FunctionBody && parent !== null
        ? parent
        : kind === AstScopeKind.Block && parent !== null && parent.kind === AstScopeKind.CatchBinding
          ? parent
          : scope;
    const span = scope2.getVisitSpan();
    if (span === null) return true;
    if (!this.list.tracked) return true;
    this.index ??= ScopeUseIndex.build(this);
    const index = this.index;
    if (index.everywhere.containsKey(symbol, autoHashContextCtxHash_AstRef)) return true;
    if (refSourceIndex(symbol) === this.sourceIndex && this.seesOwn(index, refInnerIndex(symbol), span)) return true;
    const i = partitionPoint(index.aliases.room, 0, index.aliases.length, ([printed]) => {
      return printed < symbol;
    });
    let found: boolean = false;
    for (let i2 = i; i2 < index.aliases.length; i2++) {
      const aliase = index.aliases.room[i2];
      if (aliase[0] !== symbol) break;
      if (this.seesOwn(index, aliase[1], span)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** For a symbol of this file, by inner index. */
  seesOwn(this: Pinned<ScopeUses>, index: Pinned<ScopeUseIndex>, symbol: u32, given: [u32, u32]): boolean {
    const [first, last] = given;
    const lo = index.offsets.room[symbol];
    const hi = index.offsets.room[symbol + 1];
    const scopes = subarray(index.scopeIndices.room, lo, hi);
    const i = partitionPoint(scopes, 0, scopes.length, given => given < first);
    if (i < scopes.length && scopes[i] <= last) return true;
    const spans = this.list.spans.all();
    const i2 = partitionPoint(spans, 0, spans.length, s => s.symbol < symbol);
    let found: boolean = false;
    for (let i3 = i2; i3 < spans.length; i3++) {
      const s = spans[i3];
      if (s.symbol !== symbol) break;
      if (s.first <= last && first <= s.last) {
        found = true;
        break;
      }
    }
    return found;
  }
}

/**
 * Scopes are numbered in pre-order (`Scope.visitSpan`), so a scope
 * together with everything inside it is the span `[first, last]`.
 */
class ScopeUseIndex implements Value {
  constructor(
    /**
     * `scope_indices[offsets[i]..offsets[i + 1]]`: the scopes that reference
     * this file's symbol `i`, ascending.
     */
    readonly offsets: Inline<Pinned<Vec<u32>>>,
    readonly scopeIndices: Inline<Pinned<Vec<u32>>>,
    /**
     * Printed symbols the linker added uses of: no scope on record, so they
     * may be printed anywhere in the file.
     */
    readonly everywhere: Inline<Pinned<ZigHashMapHashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>>,
    /**
     * `(printed symbol, this file's symbol that prints as it)` where the two
     * differ (linked import items, hoisted duplicates, namespace members).
     * Sorted.
     */
    readonly aliases: Inline<Pinned<Vec<[u64, u32]>>>,
  ) {}

  moved(): ScopeUseIndex {
    return new ScopeUseIndex(this.offsets.moved(), this.scopeIndices.moved(), this.everywhere.moved(), this.aliases.moved());
  }

  static default(): ScopeUseIndex {
    "use inline";
    return new ScopeUseIndex(
      /* offsets */ new Vec<u32>(),
      /* scopeIndices */ new Vec<u32>(),
      /* everywhere */ ZigHashMapHashMap.default2(OfAutoHashContext3),
      /* aliases */ new Vec<[u64, u32]>(),
    );
  }

  static build(file: Pinned<ScopeUses>): ScopeUseIndex {
    const index = pinned(ScopeUseIndex.default());
    const rooms = roomsInUse ?? new Rooms();
    index.aliases.takeRoomOf(rooms.aliases);
    const all = file.parts;
    for (let partIndex = 0; partIndex < all.length; partIndex++) {
      const part = all[partIndex];
      if (!autoBitSetIsSet(file.partsLive, partIndex)) continue;
      const keys = part.symbolUses.getKeys();
      const values = part.symbolUses.getValues<u32, Vec<Use>, u32>();
      const count = Math.min(keys.length, values.length);
      for (let i = 0; i < count; i++) {
        const ref_ = keys[i];
        const use_ = values[i];
        if (useHasUnscoped(use_)) index.everywhere.insertTrue(file.symbols.followPrinted(ref_), true, autoHashContextCtxEql_AstRef);
      }
    }
    const fileSymbols = file.symbols.symbolsForSource.room[file.sourceIndex];
    const symbols = fileSymbols.all();
    for (let inner = 0; inner < symbols.length; inner++) {
      const symbol = symbols[inner];
      if (!symbol.hasLink() && symbol.namespaceAlias === null) continue;
      const own = newRef(inner >>> 0, file.sourceIndex, RefTag.Symbol);
      const printed = file.symbols.followPrinted(own);
      if (!refEq(printed, own)) index.aliases.push([printed, inner >>> 0]);
    }
    sortPart(index.aliases.room, 0, index.aliases.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    // Bucket the points by symbol (counting sort), then order each
    // symbol's scopes.
    const points = file.list.points.all();
    const { offsets, scopeIndices } = rooms;
    offsets.length = scopeIndices.length = 0;
    offsets.resize(fileSymbols.length + 1, 0);
    // `offsets[i]` = end of bucket `i`; filling each bucket from its end
    // turns it into the start.
    for (const point of points) {
      const at = point.symbol;
      offsets.room[at] = (offsets.room[at] + 1) >>> 0;
    }
    const end = offsets.length;
    for (let i = 1; i < end; i++) offsets.room[i] = (offsets.room[i] + offsets.room[i - 1]) >>> 0;
    scopeIndices.resize(points.length, 0);
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      const at = point.symbol;
      offsets.room[at] = (offsets.room[at] - 1) >>> 0;
      scopeIndices.room[offsets.room[at]] = point.scope;
    }
    const fileSymbolsEnd = fileSymbols.length;
    for (let symbol = 0; symbol < fileSymbolsEnd; symbol++) {
      const from = offsets.room[symbol];
      const to = offsets.room[symbol + 1];
      sortPart(scopeIndices.room, from, to, (x, y) => orderOf(x, y));
    }
    rooms.aliases.takeRoomOf(index.aliases);
    index.offsets.become(offsets);
    index.scopeIndices.become(scopeIndices);
    return index.moved();
  }
}

export function computeInitialReservedNames(outputFormat: Format): StringHashMap<u32, Vec<u32>, typeof OfBytes3> {
  const names = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  const cjsNamesLen = outputFormat === Format.Cjs ? 2 : 0;
  names.ensureTotalCapacity(cjsNamesLen + (keywordsLen(true) + 9 + 1 + 5));
  let off: usize = 0;
  for (const item of KEY_LENS_KEYWORDS) {
    const key = cut(KEY_BLOB_KEYWORDS, off, off + item);
    off += item;
    names.putAssumeCapacity<typeof OfBytes3>(key, 1);
  }
  for (const keyword of STRICT_MODE_RESERVED_WORDS) names.putAssumeCapacity<typeof OfBytes3>(keyword, 1);
  // Node contains code that scans CommonJS modules in an attempt to statically
  // detect the set of export names that a module will use. However, it doesn't
  // do any scope analysis so it can be fooled by local variables with the same
  // name as the CommonJS module-scope variables "exports" and "module". Avoid
  // using these names in this case even if there is not a risk of a name
  // collision because there is still a risk of node incorrectly detecting
  // something in a nested scope as an top-level export.
  if (outputFormat === Format.Cjs) {
    for (const name of [CJS_NAMES[0], CJS_NAMES[1]] as const) names.putAssumeCapacity<typeof OfBytes3>(name, 1);
  }
  for (const extra of [EXTRAS[0], EXTRAS[1], EXTRAS[2], EXTRAS[3], EXTRAS[4]] as const) names.putAssumeCapacity<typeof OfBytes3>(extra, 1);
  return names.moved();
}

/**
 * Globals the linker or printer reference by name in generated code. A
 * user binding with one of these names is renamed so the reference
 * reaches the global: the printer emits `ENumber` NaN/±Infinity and
 * `EUndefined` as the bare identifiers when the renamer has run.
 */
const EXTRAS: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  letters("Promise"),
  letters("Require"),
  letters("NaN"),
  letters("Infinity"),
  letters("undefined"),
];

const CJS_NAMES: [Bytes, Bytes] = [letters("exports"), letters("module")];

export function computeReservedNamesForScope(
  scope: Pinned<Scope>,
  symbols: Pinned<AstSymbolMap>,
  names: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>,
): void {
  "use inline";
  forEachReservedNameInScope(scope, symbols, name => {
    names.put<typeof OfBytes3>(name, 1);
  });
}

/** Calls `f` with every name that `scope` must keep. */
export function forEachReservedNameInScope(scope: Pinned<Scope>, symbols: Pinned<AstSymbolMap>, f: (a: Bytes) => void): void {
  let iterator = membersIter(scope.members);
  for (;;) {
    const ref = new Ref<MembersIter>(iterator);
    const result = membersIterNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const member = result[1];
    const symbol = symbols.getConst(member.ref_)!;
    if (symbol.kind === AstSymbolKind.Unbound || symbol.mustNotBeRenamed()) f(symbol.originalName);
  }
  for (const ref_ of vecSlice<Vec<AstRef>, u64>(scope.generated)) {
    const symbol = symbols.getConst(ref_)!;
    if (symbol.kind === AstSymbolKind.Unbound || symbol.mustNotBeRenamed()) f(symbol.originalName);
  }
  // Keep traversing down the scope tree toward a direct "eval" or a "with" to get all reserved names
  if (scope.containsDirectEval || scope.containsWith) {
    for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(scope.children)) {
      // `StoreRef<Scope>: Deref<Target = Scope>` — safe arena-backed deref.
      if (storeRefAsPtr<Pinned<Scope>>(child)!.containsDirectEval || storeRefAsPtr<Pinned<Scope>>(child)!.containsWith)
        forEachReservedNameInScope(storeRefAsPtr<Pinned<Scope>>(child)!, symbols, f);
    }
  }
}
