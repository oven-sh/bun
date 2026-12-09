"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, type One, aimed, oneOf } from "../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../rust/vec.ts";
import { bitOf, u64, wrapU64 } from "dough";
import { resultUnwrapOrOom } from "../bun-core/global.ts";
import { StringHashMap } from "../collections/array-hash-map.ts";
import type { GetOrPutResult } from "../collections/index.ts";
import { vecRefPtrMySQLStatementAndU64Default } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { AliasableBox, OfRefPtrMySQLStatement, RefPtr, refPtrFromAliasableBoxFn_MySQLStatement } from "../ptr/index.ts";
import { MySQLStatement, parameterType } from "./mysql/my-sqlstatement.ts";
import type { MySqlValueValue } from "./mysql/my-sqlvalue.ts";
import type { FieldType } from "../sql/mysql/my-sqltypes.ts";

/** By query text. A text has one statement for each set of parameter types it ran with. */
export class StatementCache<S> implements Value {
  constructor(
    /** Each with the `clock` of its last use. */
    readonly statements: Inline<
      Pinned<StringHashMap<Pinned<Vec<[Pinned<RefPtr<S>>, u64]>>, Vec<Pinned<Vec<[Pinned<RefPtr<S>>, u64]>>>, typeof OfBytes3>>
    >,
    public len: usize,
    public clock: u64,
  ) {}

  moved(): StatementCache<S> {
    return new StatementCache<S>(this.statements.moved(), this.len, this.clock);
  }

  static default(): Pinned<StatementCache<Pinned<MySQLStatement>>> {
    return StatementCache.default2();
  }

  static default2<S>(): Pinned<StatementCache<S>> {
    return new StatementCache<S>(StringHashMap.default2(OfBytes3), 0, 0n);
  }

  find<TClass extends { rcRef(this_: S | null): void }>(
    this: Pinned<StatementCache<S>>,
    query: Bytes,
    accepts: (a: S) => boolean,
    classOfT: TClass,
  ): Pinned<RefPtr<S>> | null {
    const mut = this.statements.inner.getMut(query);
    if (mut === null) return null;
    const all = mut.all();
    let found: One<[Pinned<RefPtr<S>>, u64]> | null = null;
    for (let i = 0; i < all.length; i++) {
      const statement = all[i][0];
      if (accepts(statement.value)) {
        found = oneOf(all, i);
        break;
      }
    }
    if (found === null) return null;
    const statement = found[0][0];
    this.clock = wrapU64(this.clock + 1n);
    found[0] = [found[0][0], this.clock];
    return statement.clone(classOfT);
  }

  add<TClass extends { rcDeref(this_: Pinned<U> | null): void }, U>(
    this: Pinned<StatementCache<Pinned<U>>>,
    query: Bytes,
    statement: Pinned<RefPtr<Pinned<U>>>,
    classOfT: TClass,
    default2: () => Pinned<Vec<[Pinned<RefPtr<Pinned<U>>>, u64]>>,
  ): void {
    let statementLives = true;
    try {
      this.len++;
      this.clock = wrapU64(this.clock + 1n);
      const valuePtr = resultUnwrapOrOom<
        GetOrPutResult<Pinned<Vec<[Pinned<RefPtr<Pinned<U>>>, u64]>>, Pinned<Vec<[Pinned<RefPtr<Pinned<U>>>, u64]>>>
      >(this.statements.getOrPut_3(query, classOfT, default2)).valuePtr;
      statementLives = false;
      valuePtr.push([statement, this.clock]);
      return;
    } finally {
      if (statementLives) statement.drop(classOfT);
    }
  }

  remove<TClass extends { rcDeref(this_: Pinned<U> | null): void }, U>(
    this: Pinned<StatementCache<Pinned<U>>>,
    statement: Pinned<U>,
    classOfT: TClass,
  ): Pinned<RefPtr<Pinned<U>>> | null {
    let removed: Pinned<RefPtr<Pinned<U>>> | null = null as Pinned<RefPtr<Pinned<U>>> | null;
    let removedLives = true;
    try {
      this.statements.inner.retain((given, variants) => {
        const all = variants.all();
        const i = positionFrom(0, all.length, i2 => {
          const variant = all[i2][0];
          return variant.asPtr() === statement;
        });
        if (i !== null) {
          const next = variants.remove(i)[0];
          const old = removed;
          if (removedLives && old !== null) old.drop(classOfT);
          removed = next;
          removedLives = true;
        }
        return variants.length !== 0;
      }, classOfT);
      this.len -= bitOf(removed !== null);
      removedLives = false;
      return removed;
    } finally {
      if (removedLives && removed !== null) removed.drop(classOfT);
    }
  }

  /** With more than `max`: takes out the statement used longest ago that no request holds. */
  evict<
    TClass extends { rcDeref(this_: Pinned<U> | null): void; rcRef(this_: Pinned<U> | null): void },
    U extends { cellRefCountedRefCount(): Aim<u32> },
  >(this: Pinned<StatementCache<Pinned<U>>>, max: usize, classOfT: TClass): Pinned<RefPtr<Pinned<U>>> | null {
    if (this.len <= max) return null;
    const iterator = pinned(this.statements.values());
    let best: [Pinned<RefPtr<Pinned<U>>>, u64] | null = null;
    let top: u64 | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      for (const item of next.all()) {
        const statement = item[0];
        const to = statement.value.cellRefCountedRefCount();
        if (aimed<u32>(to) !== 1) continue;
        const lastUsed = item[1];
        if (top === null || orderOf(lastUsed, top) < 0) {
          best = item;
          top = lastUsed;
        }
      }
    }
    if (best === null) return null;
    const oldest = best[0];
    const oldest2 = oldest.clone(classOfT);
    try {
      return this.remove(oldest2.value, classOfT);
    } finally {
      oldest2.drop(classOfT);
    }
  }

  get(
    this: Pinned<StatementCache<Pinned<MySQLStatement>>>,
    query: Bytes,
    params: Lasting<MySqlValueValue[]>,
  ): Pinned<RefPtr<Pinned<MySQLStatement>>> | null {
    const statement2 = this.find(query, statement => statement.accepts(params), MySQLStatement);
    if (statement2 === null) return null;
    let xLives = true;
    try {
      statement2.value.settle(params);
      xLives = false;
      return statement2;
    } finally {
      if (xLives) statement2.drop(MySQLStatement);
    }
  }

  insert(
    this: Pinned<StatementCache<Pinned<MySQLStatement>>>,
    query: Bytes,
    params: Lasting<MySqlValueValue[]>,
  ): Pinned<RefPtr<Pinned<MySQLStatement>>> {
    const all = mappedList<MySqlValueValue, [FieldType, boolean] | null>(params, item => parameterType(item));
    const statement = RefPtr.new<Pinned<MySQLStatement>, typeof OfRefPtrMySQLStatement, Pinned<AliasableBox<Pinned<MySQLStatement>>>>(
      MySQLStatement.new(all.all()),
      OfRefPtrMySQLStatement,
      AliasableBox.from,
      refPtrFromAliasableBoxFn_MySQLStatement,
    );
    let statementLives = true;
    try {
      this.add(query, statement.clone(MySQLStatement), MySQLStatement, vecRefPtrMySQLStatementAndU64Default);
      statementLives = false;
      return statement;
    } finally {
      if (statementLives) statement.drop(MySQLStatement);
    }
  }
}
