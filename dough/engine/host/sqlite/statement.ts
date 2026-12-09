"use dough";
import { bitsOf, EMPTY, makeRoom, store64 } from "dough";
import { typeOfObject } from "../../../bun/rust/kinds.ts";
import { Rc, Type } from "../../../bun/sqlite/codes.ts";
import { Cursor } from "../../../bun/sqlite/connection.ts";
import type { Pointer, Self } from "../../../bun/sqlite/library.ts";
import { ProxyObject } from "../../builtins/proxy.ts";
import * as E from "../../index.ts";
import { JSArray, JSObject, Loose, P, PlainObject, realm } from "../../index.ts";
import type { JS, Key } from "../../index.ts";
import { trap, Trap } from "../../wasm/trap.ts";
import { newUint8Array } from "../net/shared.ts";
import { newError } from "../system.ts";
import { contentOf, Database, fromJS, integerToJS, toJS, UNSUPPORTED, using } from "./database.ts";

export const enum Status {
  Reprepare = 5,
  Run = 6,
}

export function counted(n: i32): Int<0, 250000> {
  if (n < 0 || n > 250000) trap("Too many columns or parameters");
  return n;
}

class Parameter {
  /** Like `$a` or `?2`. Empty for `?`. */
  readonly prefixed: string;
  readonly bare: Key;
  readonly isNumbered: boolean;

  constructor(name: string, position: int) {
    this.prefixed = name;
    this.bare = name === "" || name.startsWith("?") ? E.keyOfInt(position) : E.keyOfString(name.slice(1));
    this.isNumbered = name !== "" && typeof this.bare === "number";
  }
}

function holdsNamedParameters(v: JS): v is JSObject {
  return v instanceof JSObject && [34, 35, 47, 76].includes(typeOfObject(v));
}

/** A statement, whether the script knows it or not. */
export class Prepared {
  readonly lib: Self;
  private parameters: Parameter[] | null = null;

  constructor(
    readonly database: Database,
    readonly cursor: Cursor,
    private readonly isStrict: boolean,
    public hasSafeIntegers: boolean,
  ) {
    this.lib = database.connection.lib;
  }

  expectAlive(): Pointer {
    const stmt = this.cursor.stmt;
    if (stmt === 0) throw newError(this.cursor.wasFinalizedByClose ? "Database has closed" : "Statement has finalized");
    return stmt;
  }

  /** Undefined if there is none, or `EMPTY` if that has to be told apart. */
  private own(o: JSObject, key: Key): JS | Empty {
    const p = o.getOwn(key);
    if (p.value === EMPTY || ((p.flags & P.Accessor) === 0 && !(o instanceof ProxyObject))) return p.value;
    const v = o.getProp(key);
    this.expectAlive();
    return v;
  }

  private element(values: JSArray, i: int): JS {
    return E.orUndefined(i < values.elems.length ? values.elems[i] : this.own(values, E.keyOfInt(i)));
  }

  private bindOne(i: int, v: JS): void {
    const stmt = this.expectAlive();
    let rc: i32 = 0;
    try {
      rc = fromJS(this.lib, stmt, i | 0, v, this.hasSafeIntegers);
    } catch (e) {
      if (!(e instanceof Trap)) this.lib.sqlite3_clear_bindings(stmt);
      throw e;
    }
    if (rc === UNSUPPORTED) E.throwType("Binding expected string, TypedArray, boolean, number, bigint or null");
    if (rc !== Rc.Ok) this.database.fail();
  }

  private names(stmt: Pointer): Parameter[] {
    const all: Parameter[] = [];
    const count = counted(this.lib.sqlite3_bind_parameter_count(stmt));
    for (let i = 0; i < count; i++) all.push(new Parameter(this.lib.text(this.lib.sqlite3_bind_parameter_name(stmt, i + 1)), i));
    return all;
  }

  private bindNamed(from: JSObject): void {
    const count = (this.parameters ??= this.names(this.expectAlive())).length;
    for (let i = 0; i < count; i++) {
      const p = this.parameters![i];
      const isPlain = p.prefixed === "";
      let v = this.own(from, isPlain || this.isStrict ? p.bare : E.keyOfString(p.prefixed));
      if (v === EMPTY && !isPlain) v = this.own(from, this.isStrict ? E.keyOfString(p.prefixed) : p.bare);
      if (v !== EMPTY) this.bindOne(i + 1, v);
      else if (this.isStrict) throw newError(`Missing parameter "${this.missing(p, i)}"`);
    }
  }

  private missing(p: Parameter, i: int): string {
    return p.prefixed === "" ? "?" + (i + 1) : this.parameters!.some(other => other.isNumbered) ? p.prefixed : p.prefixed.slice(1);
  }

  bind(given: JS, isAtPrepare: boolean): void {
    if (given instanceof JSArray && given.length === 0) return;
    const first = given instanceof JSArray ? this.element(given, 0) : given;
    const isNamed = holdsNamedParameters(first);
    if (!isNamed && !(given instanceof JSArray)) E.throwType("Expected object or array");
    this.lib.sqlite3_clear_bindings(this.expectAlive());
    if (holdsNamedParameters(first)) return this.bindNamed(first);
    const values = first instanceof JSArray ? first : (given as JSArray);
    const count = values.length;
    if (count === 0) return;
    const required = this.lib.sqlite3_bind_parameter_count(this.cursor.stmt);
    if (count !== required && isAtPrepare && values === given) return;
    if (count !== required) throw newError(`SQLite query expected ${required} values, received ${count}`);
    for (let i = 0; i < count; i++) this.bindOne(i + 1, this.element(values, i));
  }
}

export function changesSince(lib: Self, db: Pointer, totalBefore: u64): number {
  return lib.sqlite3_total_changes64(db) === totalBefore ? 0 : Number(lib.sqlite3_changes64(db));
}

export class Changes extends Loose {
  count: JS = undefined;
  lastRow: JS = undefined;
}

export function noteChanges(into: JS, d: Database, count: number, isSafe: boolean): void {
  if (!(into instanceof Changes)) return;
  into.count = count;
  into.lastRow = integerToJS(d.connection.lib.sqlite3_last_insert_rowid(d.connection.db), isSafe);
}

function asBytes(lib: Self, value: Pointer): JS {
  const type = lib.sqlite3_value_type(value);
  if (type === Type.Text || type === Type.Blob) return newUint8Array(contentOf(lib, value, type).slice());
  if (type !== Type.Integer && type !== Type.Float) return null;
  const bytes = new Uint8Array(8);
  store64(bytes, 0, type === Type.Integer ? lib.sqlite3_value_int64(value) : bitsOf(lib.sqlite3_value_double(value)));
  return newUint8Array(bytes);
}

/** How rows become objects. */
export class Form {
  private constructor(
    readonly names: string,
    readonly keys: Key[],
    readonly proto: JSObject | null,
    /** Null if there are too many columns. */
    readonly shape: E.Shape | null,
    readonly slots: u32[],
  ) {}

  static of(names: string, keys: Own<Key[]>, proto: JSObject | null): Form {
    const sample = new PlainObject(E.rootShape(proto), keys.length);
    for (const key of keys) if (sample.shape.find(key) < 0) sample.append(key, undefined, P.All);
    const slots = keys.map<u32>(key => sample.shape.find(key) >>> 0);
    return new Form(names, keys, proto, sample.shape.isDict ? null : sample.shape, slots);
  }

  row(lib: Self, stmt: Pointer, isSafe: boolean, convert: (lib: Self, value: Pointer, isSafe: boolean) => JS): JSObject {
    const o = new PlainObject(this.shape ?? E.rootShape(this.proto), this.slots.length);
    for (let i = 0; i < this.slots.length; i++) {
      const v = convert(lib, lib.sqlite3_column_value(stmt, i | 0), isSafe);
      if (this.shape === null && this.slots[i] === o.shape.count) o.append(this.keys[i], v, P.All);
      else o.inline[this.slots[i]] = v;
    }
    return o;
  }
}

export class Statement extends Loose {
  private form: Form | null = null;
  private rowProto: JSObject | null = null;
  private transform: JS = undefined;
  /** Of its text, in bytes */
  length: int = 0;

  constructor(
    shape: E.Shape,
    readonly prepared: Prepared,
  ) {
    super(shape);
  }

  className(): string {
    return "SQLStatement";
  }

  /** It is there, and nothing else is going on. */
  ready(): Pointer {
    const stmt = this.prepared.expectAlive();
    this.prepared.database.expectIdle();
    return stmt;
  }

  setPrototype(proto: JSObject | null): void {
    this.rowProto = proto;
    this.form = null;
  }

  setTransform(f: JS): void {
    this.transform = f;
    this.form = null;
  }

  columnNames(stmt: Pointer): string[] {
    const lib = this.prepared.lib;
    const names: string[] = [];
    const count = counted(lib.sqlite3_column_count(stmt));
    for (let i = 0; i < count; i++) names.push(lib.text(lib.sqlite3_column_name(stmt, i)));
    return names;
  }

  private formFor(stmt: Pointer): Form {
    const known = this.form;
    if (this.prepared.lib.sqlite3_stmt_status(stmt, Status.Reprepare, 1) === 0 && known !== null) return known;
    const names = this.columnNames(stmt);
    const all = names.join("\0");
    if (known?.names === all) return known;
    this.form = null;
    const rename = (name: string): string => this.prepared.database.busyWith(() => E.toStr(E.call1(this.transform, undefined, name)));
    const keys = names.map<Key>(name => E.keyOfString(this.transform == null ? name : rename(name)));
    return (this.form = Form.of(all, keys, this.rowProto ?? realm.objectProto));
  }

  private row(stmt: Pointer, form: Form): JSObject {
    return form.row(this.prepared.lib, stmt, this.prepared.hasSafeIntegers, toJS);
  }

  private hasRow(stmt: Pointer): boolean {
    const rc = this.prepared.lib.sqlite3_step(stmt);
    if (rc !== Rc.Row && rc !== Rc.Done) this.prepared.database.fail();
    this.prepared.database.rethrow();
    return rc === Rc.Row;
  }

  reset(stmt: Pointer): void {
    if (this.prepared.lib.sqlite3_reset(stmt) !== Rc.Ok) this.prepared.database.fail();
    this.prepared.database.rethrow();
  }

  /** It is reset if `body` throws. */
  private running<T>(stmt: Pointer, body: () => T): T {
    try {
      return body();
    } catch (e) {
      if (this.prepared.cursor.stmt === stmt && !(e instanceof Trap)) this.prepared.lib.sqlite3_reset(stmt);
      throw e;
    }
  }

  private fromStart<T>(given: JS, body: (stmt: Pointer) => T): T {
    const stmt = this.ready();
    return using(this.prepared.database, () => {
      this.reset(stmt);
      if (given !== undefined) this.prepared.bind(given, false);
      return this.running(stmt, () => body(stmt));
    });
  }

  first(given: JS): JS {
    return this.fromStart<JS>(given, stmt => {
      if (!this.hasRow(stmt)) return null;
      const row = this.row(stmt, this.formFor(stmt));
      this.reset(stmt);
      return row;
    });
  }

  all(given: JS): JS {
    return this.fromStart(given, stmt => {
      const rows = E.newArray([]);
      if (!this.hasRow(stmt)) return rows;
      const form = this.formFor(stmt);
      do {
        E.checkRoom(rows.elems.length);
        rows.elems.push(this.row(stmt, form));
      } while (this.hasRow(stmt));
      return rows;
    });
  }

  arrays(given: JS, isRaw: boolean): JS {
    const { lib, hasSafeIntegers } = this.prepared;
    return this.fromStart(given, stmt => {
      const rows = E.newArray([]);
      let more = this.hasRow(stmt);
      const count = counted(lib.sqlite3_column_count(stmt));
      for (; more; more = this.hasRow(stmt)) {
        const row: (JS | Empty)[] = [];
        makeRoom(row, count);
        for (let i = 0; i < count; i++) {
          const value = lib.sqlite3_column_value(stmt, i);
          row.push(isRaw ? asBytes(lib, value) : toJS(lib, value, hasSafeIntegers));
        }
        E.checkRoom(rows.elems.length);
        rows.elems.push(E.newArray(row));
      }
      return rows;
    });
  }

  run(changes: JS, given: JS): void {
    const { lib, database } = this.prepared;
    this.fromStart(given, stmt => {
      const db = database.connection.db;
      const writes = lib.sqlite3_stmt_readonly(stmt) === 0;
      const before = writes ? lib.sqlite3_total_changes64(db) : 0n;
      while (this.hasRow(stmt));
      noteChanges(changes, database, writes ? changesSince(lib, db, before) : 0, this.prepared.hasSafeIntegers);
    });
  }

  /** A script that is cut short does not come to the end of its iterator. */
  private hasRowToHandOut(stmt: Pointer): boolean {
    const has = this.hasRow(stmt);
    if (E.ending.watch !== null) E.lookAtWatches();
    return has;
  }

  iterate(given: JS): JS {
    return this.fromStart<JS>(given, stmt => (this.hasRowToHandOut(stmt) ? this.row(stmt, this.formFor(stmt)) : null));
  }

  runCount(stmt: Pointer): i32 {
    return this.prepared.lib.sqlite3_stmt_status(stmt, Status.Run, 0);
  }

  iterateNext(run: JS): JS {
    const stmt = this.ready();
    return using(this.prepared.database, () => {
      if (run !== this.runCount(stmt) || this.prepared.lib.sqlite3_stmt_busy(stmt) === 0) {
        throw newError(
          "This iterator was invalidated: its statement was run again. Use db.prepare() to get a statement with a cursor of its own.",
        );
      }
      return this.running<JS>(stmt, () => (this.hasRowToHandOut(stmt) ? this.row(stmt, this.form ?? this.formFor(stmt)) : null));
    });
  }

  columnTypes(): JS {
    const lib = this.prepared.lib;
    if (lib.sqlite3_stmt_readonly(this.prepared.cursor.stmt) === 0) {
      throw newError("columnTypes is not available for non-read-only statements (INSERT, UPDATE, DELETE, etc.)");
    }
    return this.fromStart(undefined, stmt => {
      const hasRow = this.hasRow(stmt);
      const names: JS[] = [null, "INTEGER", "FLOAT", "TEXT", "BLOB", "NULL"];
      const types = this.columnNames(stmt).map((name, i) =>
        names.at(hasRow ? lib.sqlite3_value_type(lib.sqlite3_column_value(stmt, i | 0)) & 7 : Type.Null),
      );
      lib.sqlite3_reset(stmt);
      return E.arrayOf(types);
    });
  }
}
