"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { positionFrom } from "../../../rust/lists.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { Vec, isSameList, pinned, roomy } from "../../../rust/vec.ts";
import { letters, u64, wrapU64 } from "dough";
import { CoreString } from "../../bun-core/string/index.ts";
import { vecRefPtrPipelineStatementPostgresSqlStatementErrorJsCellPostgresSqlStatementColumnsAndU64Default } from "../../common/answers.ts";
import { type ExternColumnIdentifier, ExternColumnIdentifierKind } from "../../jsc/jsobject.ts";
import { jsValueJsNumberFromUint64 } from "../../jsc/jsvalue.ts";
import type { Strong } from "../../jsc/strong.ts";
import { BoundedArrayAligned } from "../../model/core/bounded-array.ts";
import { JSVALUE_NULL, JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend } from "../../model/jsc/marked-argument-buffer.ts";
import { describeStatement } from "../../model/sql-jsc/shared/cached-structure.ts";
import { type RefPtr, jsCellDefault } from "../../ptr/index.ts";
import { StatementCache as SqlJscStatementCache } from "../index.ts";
import { toJs } from "./protocol/error-response-jsc.ts";
import { CachedStructure, columnNameToJs } from "../shared/cached-structure.ts";
import { type Flags, dedupeColumns, internalBitFlagsDefault } from "../shared/sqldata-cell.ts";
import { Statement } from "../../sql/postgres/pipeline.ts";
import type { ErrorResponse } from "../../sql/postgres/protocol/error-response.ts";
import { type FieldDescription, ToNameOrIndexOfFieldDescription } from "../../sql/postgres/protocol/field-description.ts";
import { type ColumnIdentifier, ColumnIdentifierKind } from "../../sql/shared/column-identifier.ts";

export const enum ErrorKind {
  Protocol,
  /** What the client's column transform threw at the RowDescription. */
  Thrown,
}
export type PostgresSqlStatementError =
  | { readonly kind: ErrorKind.Protocol; readonly value: ErrorResponse }
  | { readonly kind: ErrorKind.Thrown; readonly value: Pinned<Strong> };

export function errorToJs(self: PostgresSqlStatementError): JSValue {
  "use inline";
  if (self.kind === ErrorKind.Protocol) {
    const err = self.value;
    return toJs(err);
  }
  return self.value.get();
}

/** A RowDescription, and what is made of it when it is first needed. */
export class Columns implements Value {
  constructor(
    readonly fields: Inline<Pinned<Vec<Pinned<FieldDescription>>>>,
    readonly structure: Inline<Pinned<CachedStructure>>,
    public flags: Flags,
  ) {}

  moved(): Columns {
    return new Columns(this.fields.moved(), this.structure.moved(), this.flags);
  }

  swapWith(this: Pinned<Columns>, other: Pinned<Columns>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<Columns>, other: Columns): void {
    this.fields.become(other.fields);
    this.structure.become(other.structure);
    this.flags = other.flags;
  }

  static default(): Pinned<Columns> {
    return Columns.default2();
  }

  static default2(): Pinned<Columns> {
    "use inline";
    return new Columns(new Vec<Pinned<FieldDescription>>(), CachedStructure.default2().moved(), internalBitFlagsDefault());
  }

  buildStructure(this: Pinned<Columns>, owner: JSValue): void {
    if (this.structure.has()) return;
    const all = this.fields.all();
    const vec = pinned(new Vec<Aim<ColumnIdentifier>>());
    vec.reserve(all.length);
    for (let i = all.length - 1; i >= 0; i--) vec.push(new ToNameOrIndexOfFieldDescription(all[i]));
    this.flags = dedupeColumns(vec.all());
    const fieldDescriptions = this.fields.all();
    let count = 0;
    for (const fieldDescription of fieldDescriptions) {
      if (fieldDescription.nameOrIndex.kind === ColumnIdentifierKind.Duplicate) continue;
      count++;
    }
    if (count > 0) {
      const heapIds = pinned(roomy<ExternColumnIdentifier>(count));
      for (const fieldDescription of fieldDescriptions) {
        const column = fieldDescription.nameOrIndex;
        let externColumnIdentifier: ExternColumnIdentifier | null;
        switch (column.kind) {
          case ColumnIdentifierKind.Name: {
            const name = column.value;
            externColumnIdentifier = { kind: ExternColumnIdentifierKind.Name, value: CoreString.createAtomIfPossible(name.bytes()) };
            break;
          }
          case ColumnIdentifierKind.Index:
            externColumnIdentifier = { kind: ExternColumnIdentifierKind.Index };
            break;
          case ColumnIdentifierKind.Duplicate:
            externColumnIdentifier = null;
            break;
        }
        if (externColumnIdentifier === null) continue;
        heapIds.push(externColumnIdentifier);
      }
      this.structure.set(null, heapIds.all());
    } else {
      const stackIds = pinned(BoundedArrayAligned.new<ExternColumnIdentifier, 70>(70));
      for (const fieldDescription of fieldDescriptions) {
        const column = fieldDescription.nameOrIndex;
        let externColumnIdentifier: ExternColumnIdentifier | null;
        switch (column.kind) {
          case ColumnIdentifierKind.Name: {
            const name = column.value;
            externColumnIdentifier = { kind: ExternColumnIdentifierKind.Name, value: CoreString.createAtomIfPossible(name.bytes()) };
            break;
          }
          case ColumnIdentifierKind.Index:
            externColumnIdentifier = { kind: ExternColumnIdentifierKind.Index };
            break;
          case ColumnIdentifierKind.Duplicate:
            externColumnIdentifier = null;
            break;
        }
        if (externColumnIdentifier === null) continue;
        stackIds.appendAssumeCapacity(externColumnIdentifier);
      }
      stackIds.slice();
      const structure = JSVALUE_NULL;
      this.structure.set(structure, null);
    }
  }

  /** `result.statement` of the results of a named statement. */
  description(this: Pinned<Columns>, query: CoreString, parameters: Lasting<u32[]>): JSValue {
    const description = this.structure.getDescription();
    if (description !== null) return description;
    const description2 = describe(query, parameters, this.fields.all());
    this.structure.setDescription(description2);
    return description2;
  }
}

/** `result.statement` in JS. */
export function describe(query: CoreString, parameters: Lasting<u32[]>, fields: Lasting<Pinned<FieldDescription>[]>): JSValue {
  return describeStatement(query, parameters, [letters("name"), letters("type"), letters("table"), letters("number")], values => {
    for (const field of fields) {
      markedArgumentBufferAppend(values, columnNameToJs(field.nameOrIndex));
      markedArgumentBufferAppend(values, jsValueJsNumberFromUint64(u64(field.typeOid)));
      markedArgumentBufferAppend(values, jsValueJsNumberFromUint64(u64(field.tableOid)));
      markedArgumentBufferAppend(values, JSValue.jsNumberFromInt32(field.attributeNumber));
    }
  });
}

export class StatementCache implements Value {
  constructor(
    readonly cache: Inline<Pinned<SqlJscStatementCache<Pinned<Statement>>>>,
    /** Out of `cache` for good, and the server still has them. */
    readonly discarded: Inline<Pinned<Vec<Pinned<RefPtr<Pinned<Statement>>>>>>,
    public nextId: u64,
  ) {}

  moved(): StatementCache {
    return new StatementCache(this.cache.moved(), this.discarded.moved(), this.nextId);
  }

  static default(): Pinned<StatementCache> {
    "use inline";
    return new StatementCache(SqlJscStatementCache.default2<Pinned<Statement>>().moved(), new Vec<Pinned<RefPtr<Pinned<Statement>>>>(), 0n);
  }

  /** `null` in `types` is NULL, which fits every type. */
  getOrAdd(this: Pinned<StatementCache>, query: Bytes, types: Lasting<(u32 | null)[]>): Pinned<RefPtr<Pinned<Statement>>> {
    const accepts = this.cache.find(query, statement => statement.accepts(types), Statement);
    return accepts ?? this.add(query, declared(types));
  }

  add(this: Pinned<StatementCache>, query: Bytes, declared: Lasting<u32[]>): Pinned<RefPtr<Pinned<Statement>>> {
    const statement = Statement.new(this.nextId, declared, jsCellDefault(Columns.default2));
    let statementLives = true;
    try {
      this.nextId = wrapU64(this.nextId + 1n);
      this.cache.add(
        query,
        statement.clone(Statement),
        Statement,
        vecRefPtrPipelineStatementPostgresSqlStatementErrorJsCellPostgresSqlStatementColumnsAndU64Default,
      );
      statementLives = false;
      return statement;
    } finally {
      if (statementLives) statement.drop(Statement);
    }
  }

  remove(this: Pinned<StatementCache>, statement: Pinned<Statement>): void {
    "use inline";
    const gone = this.cache.remove(statement, Statement);
    if (gone !== null) gone.drop(Statement);
  }

  /** `remove` for a statement that the server has: `evict` hands it over to be closed there. */
  discard(this: Pinned<StatementCache>, statement: Pinned<Statement>): void {
    "use inline";
    const remove = this.cache.remove(statement, Statement);
    if (remove !== null) this.discarded.push(remove);
  }

  /** A statement that the request that found `stale` parses itself. */
  replace(this: Pinned<StatementCache>, query: Bytes, stale: Pinned<Statement>): Pinned<RefPtr<Pinned<Statement>>> {
    this.discard(stale);
    // One that only `accepts` can be as stale.
    const variant = this.cache.find(query, variant => isSameList(variant.declared, stale.declared, (x, y) => x === y), Statement);
    if (variant !== null) {
      let variantLives = true;
      try {
        if (variant.value.isUnparsed()) {
          variantLives = false;
          return variant;
        }
        // Prepared for an earlier request that found `stale`, and perhaps lost since.
        this.discard(variant.value);
      } finally {
        if (variantLives) variant.drop(Statement);
      }
    }
    return this.add(query, stale.declared.slice());
  }

  /** Never one that a request holds. */
  evict(this: Pinned<StatementCache>): Pinned<RefPtr<Pinned<Statement>>> | null {
    const all = this.discarded.all();
    const i = positionFrom(0, all.length, i => all[i].value.refCount === 1);
    if (i !== null) return this.discarded.swapRemove(i);
    return this.cache.evict(STATEMENT_CACHE_MAX_STATEMENTS, Statement);
  }
}

/** A statement with a join and ten columns takes about 40 KB of the backend's memory. */
const STATEMENT_CACHE_MAX_STATEMENTS: usize = 0x400;

export function declared(types: Lasting<(u32 | null)[]>): Lasting<u32[]> {
  "use inline";
  const all = pinned(new Vec<u32>());
  all.reserve(types.length);
  for (const type2 of types) all.push(type2 ?? 0);
  return all.all();
}
