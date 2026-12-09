"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { nextPowerOfTwo } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { int, u64 } from "dough";
import { Reference, referenceList } from "../../ahead.ts";
import { sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { type Name, OfNameName } from "../ast/name.ts";
import { type File, groupedExpr } from "../runner.ts";
import { hashbrownTableOrder, tableOfOxcHash } from "../semantic/table-of-oxc.ts";
import { fileNameOf, mentionsBit } from "../source.ts";
import { ARGUMENTS_BIT } from "../tables.ts";
import { FxHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../sema/hir.ts";

/** `FxHasher`'s hash of a string. */
export function hashOfStr(text: Bytes): u64 {
  const hasher = pinned(FxHasher.default());
  hasher.write(text);
  hasher.writeU8(255);
  return hasher.finish();
}

/**
 * True if a table created with `capacity` that holds `len` items has to grow before the next insert. It's full at 3 of
 * 4 buckets, 7 of 8, or 7/8 of a larger table.
 */
export function isFull(len: usize, capacity: usize): boolean {
  const wanted = Math.max(len, capacity);
  switch (wanted) {
    case 0:
    case 1:
    case 2:
    case 3:
      return len === 3;
    case 4:
    case 5:
    case 6:
    case 7:
      return len === 7;
    default:
      return len === Math.trunc(nextPowerOfTwo(Math.trunc((wanted * 8) / 7)) / 8) * 7;
  }
}

/**
 * Models just enough of a `hashbrown` table to know its iteration order. Some oxlint rules report the first match they
 * find in such a table, or print the names in it. The order depends on the hashes and on the insertion order.
 */
export class HashOrder<T> implements Value {
  constructor(
    /** The capacity the table was created with. */
    readonly capacity: usize,
    /** The half of each hash that picks the bucket, and the items, both in insertion order. */
    readonly hashes: Inline<Pinned<Vec<u32>>>,
    readonly items: Inline<Pinned<Vec<T>>>,
    /** True if the last call was `HashOrder.insertAgain`. */
    public wasInsertAgain: boolean,
  ) {}

  static new<T>(): HashOrder<T> {
    return HashOrder.withCapacity(0);
  }

  /** `withCapacity`, which `collect` also uses. */
  static withCapacity<T>(capacity: usize): HashOrder<T> {
    "use inline";
    return new HashOrder<T>(capacity, /* hashes */ new Vec<u32>(), /* items */ new Vec<T>(), /* wasInsertAgain */ false);
  }

  /** `item` must not be in the table yet. */
  insert(this: Pinned<HashOrder<T>>, hash: u64, item: T): void {
    "use inline";
    this.hashes.push(int(hash & 0xffffffffn));
    this.items.push(item);
    this.wasInsertAgain = false;
  }

  /**
   * `insert` of an item that's already in the table. hashbrown reserves room for one more item before it looks the
   * item up, so a full table grows.
   */
  insertAgain(this: Pinned<HashOrder<T>>): void {
    this.wasInsertAgain = true;
  }
}

/**
 * The iteration order of `scoping.root_unresolved_references()`, a hash table of all the names the file refers to but
 * doesn't declare.
 */
export class UnresolvedOrder implements Value {
  constructor(
    /** Each name's position in the iteration order. */
    readonly ranks: Pinned<HashMap<Name, u32, typeof OfNameName>>,
  ) {}

  static new(file: File): UnresolvedOrder {
    // Each name with the offset of its first reference. Names are inserted into the table in that order.
    const seen = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
    const all = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    const names = pinned(new Vec<[u32, Name]>());
    for (const item of all) {
      const it = new Reference(file, list[item]);
      if (!seen.insert(it.getName())) continue;
      names.push([it.span().start, it.getName()]);
    }
    // In oxc nothing declares a function's `arguments`.
    const arguments_ = fileNameOf(file, "arguments");
    if (mentionsBit(file, ARGUMENTS_BIT)) {
      if (!seen.has(arguments_)) {
        const exprsOf = file.exprsOf(ExprTag.Ident);
        let best: u32 | null = null;
        let top: u32 | null = null;
        for (const item of exprsOf) {
          const it = groupedExpr(file, item);
          if (!(it.asIdent()?.eq2(arguments_) === true && it.symbol() === null)) continue;
          const start = it.span().start;
          if (top === null || orderOf(start, top) < 0) {
            best = start;
            top = start;
          }
        }
        if (best !== null) names.push([best, arguments_]);
        sortSliceUnstableByKey<[u32, Name], u32>(names.all(), it => it[0], u32Cmp);
      }
    }
    const names2 = names.all();
    const hashes = pinned(new Vec<u32>());
    hashes.reserve(names2.length);
    for (const item of names2) hashes.push(tableOfOxcHash(item[1].bytes()));
    const order = pinned(hashbrownTableOrder(hashes.all(), 0));
    const orderAll = order.all();
    const map = pinned(HashMap.default2<Name, u32, typeof OfNameName>(OfNameName));
    let count = 0;
    for (const item of orderAll) {
      if (item >= names.length) continue;
      const k = names.room[item][1];
      const i = count++;
      map.insert(k, i);
    }
    return new UnresolvedOrder(map);
  }

  /** `name`'s position in the iteration order. */
  rank(name: Name): u32 {
    return this.ranks.getOr(name, 0xffffffff);
  }
}
