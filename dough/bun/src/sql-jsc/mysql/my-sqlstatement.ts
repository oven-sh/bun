"use on demand";
import { allFrom } from "../../../rust/lists.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned, roomy } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { CoreString } from "../../bun-core/string/index.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { type ExternColumnIdentifier, ExternColumnIdentifierKind } from "../../jsc/jsobject.ts";
import { jsValueJsNumberFromUint64 } from "../../jsc/jsvalue.ts";
import { BoundedArrayAligned } from "../../model/core/bounded-array.ts";
import { JSVALUE_NULL, JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend } from "../../model/jsc/marked-argument-buffer.ts";
import { describeStatement_5Fn } from "../../model/sql-jsc/shared/cached-structure.ts";
import { cellRefCountedDestroy_MySQLStatement2, deref, jsCellDefault } from "../../ptr/index.ts";
import { type MySqlValueValue, valueFieldType, valueIsUnsigned } from "./my-sqlvalue.ts";
import { CachedStructure, columnNameToJs } from "../shared/cached-structure.ts";
import { dedupeColumns, internalBitFlagsDefault } from "../shared/sqldata-cell.ts";
import { FieldType } from "../../sql/mysql/my-sqltypes.ts";
import { type ColumnDefinition41, ToNameOrIndexOfColumnDefinition41 } from "../../sql/mysql/protocol/column-definition41.ts";
import { Statement } from "../../sql/mysql/session.ts";
import { type ColumnIdentifier, ColumnIdentifierKind } from "../../sql/shared/column-identifier.ts";

class ToRefCountOfMySQLStatement extends Ptr<u32> {
  constructor(private readonly it: Pinned<MySQLStatement>) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

export class MySQLStatement implements Value {
  constructor(
    public refCount: u32,
    readonly wire: Inline<Pinned<Statement>>,
    /** Made from `wire.columns` at the first row, like `fieldsFlags`. */
    readonly cachedStructure: Inline<Pinned<CachedStructure>>,
    public fieldsFlags: u32,
    /** What its executions declare for each parameter. `null`: only NULL so far. */
    readonly parameterTypes: Lasting<([FieldType, boolean] | null)[]>,
  ) {}

  cellRefCountedRefCount(this: Pinned<MySQLStatement>): Aim<u32> {
    return new ToRefCountOfMySQLStatement(this);
  }

  static refCountRaw(self: Pinned<MySQLStatement> | null): Aim<u32> {
    return new ToRefCountOfMySQLStatement(self!);
  }

  static rcDeref(this_: Pinned<MySQLStatement> | null): void {
    "use inline";
    deref<Pinned<MySQLStatement>, typeof MySQLStatement>(this_, MySQLStatement, cellRefCountedDestroy_MySQLStatement2);
  }

  static rcRef(this_: Pinned<MySQLStatement> | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  /** The statement of a simple query: it only holds the columns of the result. */
  static unprepared(): Pinned<MySQLStatement> {
    return MySQLStatement.new([]);
  }

  static new(parameterTypes: Lasting<([FieldType, boolean] | null)[]>): Pinned<MySQLStatement> {
    return new MySQLStatement(
      /* refCount */ 1,
      /* wire */ jsCellDefault<Pinned<Statement>>(Statement.default2).moved(),
      jsCellDefault(CachedStructure.default2).moved(),
      /* fieldsFlags */ 0,
      parameterTypes,
    );
  }

  /**
   * MySQL 8 settles the type of a parameter at its first non-NULL value and converts every
   * later value to it, so a statement runs with one type for each parameter.
   */
  accepts(this: Pinned<MySQLStatement>, params: Lasting<MySqlValueValue[]>): boolean {
    let holds = params.length === this.parameterTypes.length;
    if (holds) {
      const all = this.parameterTypes;
      const count = Math.min(params.length, all.length);
      holds = allFrom(0, count, i => {
        const param = params[i];
        const fieldType = parameterType(param);
        const item = all[i];
        return !(fieldType !== null && item !== null) || (fieldType[0] === item[0] && fieldType[1] === item[1]);
      });
    }
    return holds;
  }

  settle(this: Pinned<MySQLStatement>, params: Lasting<MySqlValueValue[]>): void {
    const all = this.parameterTypes;
    const count = Math.min(params.length, all.length);
    for (let i = 0; i < count; i++) {
      const param = params[i];
      if (all[i] === null) all[i] = parameterType(param);
    }
  }

  parameterCountMatches(this: Pinned<MySQLStatement>): boolean {
    return this.wire.params.length === this.parameterTypes.length;
  }

  withColumn(this: Pinned<MySQLStatement>, index: usize, change: (a: Pinned<ColumnDefinition41>) => void): void {
    "use inline";
    const wire = this.wire;
    let x: true | null;
    if (index < wire.columns.length) {
      change(wire.columns.room[index]);
      x = true;
    } else {
      x = null;
    }
  }

  clearStructure(this: Pinned<MySQLStatement>): void {
    const value = CachedStructure.default2();
    this.cachedStructure.swapWith(value);
    this.fieldsFlags = internalBitFlagsDefault();
  }

  clearDescription(this: Pinned<MySQLStatement>): void {
    this.cachedStructure.clearDescription();
  }

  structure(this: Pinned<MySQLStatement>, owner: JSValue): Pinned<CachedStructure> {
    if (!this.cachedStructure.has()) {
      const all = this.wire.columns.all();
      const vec = pinned(new Vec<Aim<ColumnIdentifier>>());
      vec.reserve(all.length);
      for (let i = all.length - 1; i >= 0; i--) {
        const c = all[i];
        vec.push(new ToNameOrIndexOfColumnDefinition41(c));
      }
      this.fieldsFlags = dedupeColumns(vec.all());
      const columnDefinition41s = this.wire.columns.all();
      const cached = this.cachedStructure;
      let count = 0;
      for (const columnDefinition41 of columnDefinition41s) {
        if (columnDefinition41.nameOrIndex.kind === ColumnIdentifierKind.Duplicate) continue;
        count++;
      }
      if (count > 0) {
        const heapIds = pinned(roomy<ExternColumnIdentifier>(count));
        for (const columnDefinition41 of columnDefinition41s) {
          const column = columnDefinition41.nameOrIndex;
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
        cached.set(null, heapIds.all());
      } else {
        const stackIds = pinned(BoundedArrayAligned.new<ExternColumnIdentifier, 70>(70));
        for (const columnDefinition41 of columnDefinition41s) {
          const column = columnDefinition41.nameOrIndex;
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
        cached.set(structure, null);
      }
    }
    return this.cachedStructure;
  }

  /** `result.statement`. Without `hasColumns`, the columns are an earlier result set's. */
  description(this: Pinned<MySQLStatement>, query: CoreString, hasColumns: boolean): JSValue {
    const wire = this.wire;
    if (!hasColumns && wire.columns.length !== 0) return describe(query, wire.params.all(), []);
    const description = this.cachedStructure.getDescription();
    if (description !== null) return description;
    const description2 = describe(query, wire.params.all(), wire.columns.all());
    this.cachedStructure.setDescription(description2);
    return description2;
  }

  /** The columns of the result that just ended, for `describe`. */
  takeColumns(this: Pinned<MySQLStatement>, hasColumns: boolean): Vec<Pinned<ColumnDefinition41>> {
    "use inline";
    if (hasColumns) return this.wire.columns.taken().moved();
    return new Vec<Pinned<ColumnDefinition41>>();
  }
}

export function parameterType(param: MySqlValueValue): [FieldType, boolean] | null {
  "use inline";
  const fieldType = valueFieldType(param);
  return fieldType !== FieldType.MYSQL_TYPE_NULL ? [fieldType, valueIsUnsigned(param)] : null;
}

/** `result.statement` in JS. */
export function describe(query: CoreString, params: Lasting<FieldType[]>, columns: Lasting<Pinned<ColumnDefinition41>[]>): JSValue {
  const parameterTypes = mappedList<FieldType, u32>(params, item => item);
  return describeStatement_5Fn(
    query,
    parameterTypes.all(),
    [letters("name"), letters("type"), letters("table"), letters("length"), letters("flags")],
    values => {
      for (const column of columns) {
        markedArgumentBufferAppend(values, columnNameToJs(column.nameOrIndex));
        markedArgumentBufferAppend(values, JSValue.jsNumberFromInt32(column.columnType));
        markedArgumentBufferAppend(values, createUtf8ForJs(column.table.bytes()));
        markedArgumentBufferAppend(values, jsValueJsNumberFromUint64(u64(column.columnLength)));
        markedArgumentBufferAppend(values, JSValue.jsNumberFromInt32(column.flags));
      }
    },
  );
}

/**
 * As the mariadb connector's `prepareCacheLength`. All connections to a server share its
 * `max_prepared_stmt_count`, 16,382 by default.
 */
export const STATEMENT_CACHE_MAX_STATEMENTS: usize = 0x100;
