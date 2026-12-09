"use dough";
// From JSStatementSync and JSStatementSyncIterator in jsc/bindings/sqlite/NodeSqlite.cpp
import { makeRoom } from "dough";
import { Rc } from "../../../bun/sqlite/codes.ts";
import { Cursor } from "../../../bun/sqlite/connection.ts";
import type { Pointer, Self } from "../../../bun/sqlite/library.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, PlainObject } from "../../index.ts";
import type { JS, Key } from "../../index.ts";
import { Trap } from "../../wasm/trap.ts";
import { eachGlobal, former } from "../renewal.ts";
import { integerToJS } from "./database.ts";
import { cleanUpAfter, Leftover } from "./leftovers.ts";
import { DatabaseSync, Opened, Runner, valueOf, wrongState } from "./node-database.ts";
import { counted, Form, Status } from "./statement.ts";

export class StatementSync extends Runner {
  readonly cursor: Cursor;
  readonly lib: Self;
  readsBigInts: boolean;
  returnsArrays: boolean;
  allowsBareNames: boolean;
  allowsUnknownNames: boolean;
  /** How often it has been reset */
  generation = 0;
  private bareNames: Map<string, string> | null = null;
  private form: Form | null = null;

  constructor(
    shape: E.Shape,
    readonly database: DatabaseSync,
    readonly opened: Opened,
    stmt: Pointer,
  ) {
    super(shape);
    this.cursor = new Cursor(stmt);
    this.lib = opened.connection.lib;
    this.readsBigInts = database.options.readsBigInts;
    this.returnsArrays = database.options.returnsArrays;
    this.allowsBareNames = database.options.allowsBareNames;
    this.allowsUnknownNames = database.options.allowsUnknownNames;
    if (stmt === 0) return;
    opened.connection.cursors.add(this.cursor);
    cleanUpAfter(this, new Leftover(opened.connection, this.cursor));
  }

  className(): string {
    return "StatementSync";
  }

  get isFinalized(): boolean {
    return this.cursor.stmt === 0 || !this.database.isOpen;
  }

  expectAlive(): Pointer {
    return this.isFinalized ? wrongState("statement has been finalized") : this.cursor.stmt;
  }

  expectIdle(): void {
    if (this.isStepping) wrongState("statement is currently executing");
  }

  private stepping<T>(body: () => T): T {
    const before = this.isStepping;
    this.isStepping = true;
    try {
      return body();
    } finally {
      this.isStepping = before;
    }
  }

  reset(): void {
    this.generation++;
    this.stepping(() => this.lib.sqlite3_reset(this.cursor.stmt));
    this.opened.rethrow();
  }

  private nameAt(i: i32): string {
    return this.lib.text(this.lib.sqlite3_bind_parameter_name(this.cursor.stmt, i));
  }

  private findBareNames(): Map<string, string> {
    const all = new Map<string, string>();
    for (let i = 1, count = counted(this.lib.sqlite3_bind_parameter_count(this.cursor.stmt)); i <= count; i++) {
      const full = this.nameAt(i), bare = full.slice(1), other = all.get(bare);
      if (full === "") continue;
      if (other !== undefined)
        wrongState("Cannot create bare named parameter '" + bare + "' because of conflicting names '" + other + "' and '" + full + "'.");
      all.set(bare, full);
    }
    return all;
  }

  private indexOf(name: string): i32 {
    return this.opened.connection.withText(name, p => this.lib.sqlite3_bind_parameter_index(this.cursor.stmt, p));
  }

  private bindNamed(named: JSObject): void {
    if (this.allowsBareNames) this.bareNames ??= this.findBareNames();
    for (const key of named.ownKeys()) {
      if (key instanceof E.JSSymbol || (named.getOwn(key).flags & P.Enumerable) === 0) continue;
      const name = E.keyText(key);
      const full = this.allowsBareNames ? this.bareNames?.get(name) : undefined;
      const i = this.indexOf(name) || (full === undefined ? 0 : this.indexOf(full));
      if (i === 0 && this.allowsUnknownNames) continue;
      if (i === 0) wrongState("Unknown named parameter '" + name + "'");
      const v = named.getProp(key);
      if (this.isFinalized) throw this.opened.errorOf(this.opened.connection.handle);
      this.opened.bind(this.cursor.stmt, i, v);
    }
  }

  bind(args: Args): void {
    const first = args.at(0), stmt = this.cursor.stmt;
    const isNamed = first instanceof JSObject && !(first instanceof E.BufferView);
    this.lib.sqlite3_clear_bindings(stmt);
    if (isNamed && first instanceof JSObject) this.bindNamed(first);
    let at: i32 = 1;
    for (let i = isNamed ? 1 : 0; i < args.length; i++) {
      for (let p = 0; (p = this.lib.sqlite3_bind_parameter_name(stmt, at)) !== 0 && this.lib.bytes(p, 1)[0] !== 63; ) at = counted(at) + 1;
      this.opened.bind(stmt, at, args.at(i));
      at = counted(at) + 1;
    }
  }

  private formNow(stmt: Pointer): Form {
    const known = this.form, lib = this.lib;
    if (lib.sqlite3_stmt_status(stmt, Status.Reprepare, 1) === 0 && known !== null) return known;
    const keys: Key[] = [];
    for (let i = 0, count = counted(lib.sqlite3_column_count(stmt)); i < count; i++)
      keys.push(E.keyOfString(lib.text(lib.sqlite3_column_name(stmt, i))));
    return (this.form = Form.of("", keys, null));
  }

  private row(stmt: Pointer, form: Form): JSObject {
    const { lib, readsBigInts } = this;
    if (!this.returnsArrays) return form.row(lib, stmt, readsBigInts, valueOf);
    const row: (JS | Empty)[] = [];
    makeRoom(row, form.slots.length);
    for (let i = 0; i < form.slots.length; i++) row.push(valueOf(lib, lib.sqlite3_column_value(stmt, i | 0), readsBigInts));
    return E.newArray(row);
  }

  /** It is reset afterwards. */
  private running<T>(body: (stmt: Pointer) => T): T {
    const stmt = this.cursor.stmt;
    try {
      const result = this.stepping(() => body(stmt));
      this.lib.sqlite3_reset(stmt);
      this.opened.rethrow();
      return result;
    } catch (e) {
      if (this.cursor.stmt === stmt && !(e instanceof Trap)) this.lib.sqlite3_reset(stmt);
      throw e;
    }
  }

  private expect(rc: i32, usual: Rc, other: Rc): void {
    if (rc !== usual && rc !== other) this.opened.fail();
    this.opened.rethrow();
  }

  run(): JS {
    return this.running(stmt => {
      const rc = this.lib.sqlite3_step(stmt);
      this.expect(rc === Rc.Row ? this.lib.sqlite3_reset(stmt) : rc, Rc.Done, Rc.Ok);
      const db = this.opened.connection.db;
      const result = E.objectWith("changes", integerToJS(this.lib.sqlite3_changes64(db), this.readsBigInts));
      result.append("lastInsertRowid", integerToJS(this.lib.sqlite3_last_insert_rowid(db), this.readsBigInts), P.All);
      return result;
    });
  }

  first(): JS {
    return this.running<JS>(stmt => {
      const rc = this.lib.sqlite3_step(stmt);
      this.expect(rc, Rc.Row, Rc.Done);
      if (rc === Rc.Done || this.lib.sqlite3_column_count(stmt) === 0) return undefined;
      const row = this.row(stmt, this.formNow(stmt));
      this.expect(this.lib.sqlite3_reset(stmt), Rc.Ok, Rc.Ok);
      return row;
    });
  }

  all(): JS {
    return this.running(stmt => {
      const rows = E.newArray([]);
      let rc = this.lib.sqlite3_step(stmt);
      for (const form = rc === Rc.Row ? this.formNow(stmt) : null; form !== null && rc === Rc.Row; rc = this.lib.sqlite3_step(stmt)) {
        E.checkRoom(rows.elems.length);
        rows.elems.push(this.row(stmt, form));
      }
      this.expect(rc, Rc.Done, Rc.Done);
      return rows;
    });
  }

  /** Null at the end. `end` is called if there is no going on. */
  next(end: () => void): JSObject | null {
    return this.stepping<JSObject | null>(() => {
      const stmt = this.cursor.stmt;
      const rc = this.lib.sqlite3_step(stmt);
      if (rc !== Rc.Row) this.lib.sqlite3_reset(stmt);
      if (rc !== Rc.Row) end();
      this.expect(rc, Rc.Row, Rc.Done);
      return rc === Rc.Row ? this.row(stmt, this.formNow(stmt)) : null;
    });
  }

  /** With the arguments as parameters */
  start(args: Args, how: () => JS): JS {
    return this.database.busy<JS>(this, () => {
      this.expectAlive();
      this.expectIdle();
      this.reset();
      this.bind(args);
      return how();
    });
  }

  close(): void {
    if (this.busyDepth > 0) wrongState("statement is currently executing");
    this.expectIdle();
    this.database.busy(null, () => {
      this.opened.finalizing(() => this.opened.connection.finalize(this.cursor, true));
      this.opened.rethrow();
    });
  }
}

let resultShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(resultShape, (resultShape = it)), () => null);

function result(isDone: boolean, value: JS): JSObject {
  const o = new PlainObject((resultShape ??= E.rootShape(null).with("done", P.All).with("value", P.All)), 2);
  o.inline[0] = isDone;
  o.inline[1] = value;
  return o;
}

export class Rows extends Loose {
  private isDone = false;
  private readonly generation: int;

  constructor(
    shape: E.Shape,
    private readonly statement: StatementSync,
  ) {
    super(shape);
    this.generation = statement.generation;
  }

  next(): JS {
    const s = this.statement;
    if (this.isDone) return result(true, null);
    return s.database.busy(s, () => {
      s.expectAlive();
      if (this.generation !== s.generation) wrongState("iterator was invalidated");
      s.expectIdle();
      const row = s.next(() => void (this.isDone = true));
      return result(row === null, row);
    });
  }

  end(): JS {
    const s = this.statement;
    const isItsOwn = !this.isDone && !s.isFinalized && !s.isStepping && this.generation === s.generation;
    this.isDone = true;
    if (isItsOwn) s.database.busy(s, () => s.reset());
    return result(true, null);
  }
}
