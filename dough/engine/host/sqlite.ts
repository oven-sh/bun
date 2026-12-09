"use dough";
// What `bun:sqlite` is built on.
import { collectGarbage, i64, weak, wrapU64 } from "dough";
import { Rc } from "../../bun/sqlite/codes.ts";
import { Connection, Cursor, Failure, homes, live } from "../../bun/sqlite/connection.ts";
import type { Pointer, Self } from "../../bun/sqlite/library.ts";
import * as E from "../index.ts";
import { JSObject, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { Trap } from "../wasm/trap.ts";
import { builtin } from "./builtins.ts";
import { newNodeBuffer } from "./net/shared.ts";
import { Database, errorOf, hookFor, Script, unattended, using } from "./sqlite/database.ts";
import { cleanUpAfter, connect, countDatabases, Leftover } from "./sqlite/leftovers.ts";
import { nodeSqlite } from "./sqlite/node-module.ts";
import { Changes, changesSince, noteChanges, Prepared, Statement } from "./sqlite/statement.ts";
import { bytesOf, expose, newError, strings, whenCollected } from "./system.ts";

const enum Flag {
  SafeIntegers = 2,
  Strict = 4,
  OwnedByDatabase = 8,
}
const READ_WRITE_CREATE = 6;

export function useSqlite(make: Own<() => Self>): void {
  const script = new Script();
  homes.make = () => {
    const lib = make();
    lib.user = script;
    return lib;
  };
}

// ── databases ──

function withoutZeros(v: JS, name: string): string {
  const text = E.toStr(v);
  if (!text.includes("\0")) return text;
  throw E.call3(E.getV(builtin("internal/errors"), "ERR_INVALID_ARG_VALUE"), undefined, name, v, "must be a string without null bytes");
}

function databaseOf(handle: JS): Database {
  if (!(handle instanceof Database)) throw newError("Invalid database handle");
  handle.expectIdle();
  return handle;
}

function expectOpen(d: Database, message: string): Pointer {
  if (d.connection.handle === 0) throw newError(message);
  return d.connection.db;
}

function open(self: JS, args: E.Args): JS {
  if (typeof args.at(0) !== "string") throw newError("Expected string");
  const name = withoutZeros(args.at(0), "filename");
  if (args.length > 1 && typeof args.at(1) !== "number") throw newError("Expected number");
  const d = connect(name, args.length > 1 ? E.toInt32(args.at(1)) : READ_WRITE_CREATE, c => new Database(c));
  if (d instanceof Failure) throw errorOf(d);
  return d;
}

function deserialize(self: JS, args: E.Args): JS {
  const flags = 3 | E.toInt32(args.at(1));
  const array = args.at(0);
  if (!(array instanceof E.BufferView)) throw newError("Expected Uint8Array or Buffer");
  if (array.block.isDetached) throw newError("TypedArray is detached");
  if (bytesOf(array, "").length === 0) throw newError("ArrayBuffer must not be empty");
  const d = connect(":memory:", READ_WRITE_CREATE, c => new Database(c));
  if (d instanceof Failure) throw newError("Failed to open SQLite");
  return using(d, () => {
    d.connection.lib.sqlite3_extended_result_codes(d.connection.db, 0);
    const rc = d.connection.deserialize(bytesOf(array, ""), flags);
    if (rc === Rc.Ok) return d;
    const message = rc === Rc.Busy ? "SQLITE_BUSY" : rc === Rc.Error ? "unable to deserialize database" : d.connection.textOf(rc);
    d.connection.close(true, false);
    throw newError(message);
  });
}

function serialize(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  const name = withoutZeros(args.at(1), "name");
  if (name === "") throw newError("Expected attached database name");
  const db = expectOpen(d, "Can't do this on a closed database");
  const { lib, scratch } = d.connection;
  return using(d, () => {
    lib.set64(scratch, 0xffffffffffffffffn);
    const data = d.connection.withText(name, p => lib.sqlite3_serialize(db, p, scratch, 0));
    const length = lib.get32(scratch);
    if (data === 0 && length !== 0) throw newError("Out of memory");
    const copy = lib.bytes(data, length).slice();
    lib.free(data);
    return newNodeBuffer(copy);
  });
}

function close(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  const c = d.connection;
  const force = E.toBoolean(args.at(1));
  if (c.db === 0 || (c.isClosed && !force)) return undefined;
  const rc = using(d, () => c.close(force, true));
  if (c.db === 0) d.dropCallbacks();
  d.rethrow();
  if (rc !== Rc.Ok) throw newError("unable to close the database");
  return undefined;
}

function fileControl(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  const [schema, opValue, given] = [args.at(1), args.at(2), args.at(3)];
  if (typeof opValue !== "number") throw newError("Expected number");
  const op = E.toInt32(opValue);
  if (d.connection.handle === 0) return undefined;
  const name = typeof schema === "string" ? withoutZeros(schema, "zDbName") : null;
  if (given instanceof E.BufferView && given.block.isDetached) throw newError("TypedArray is detached");
  if (given instanceof E.BufferView && bytesOf(given, "").length < 8) throw newError("TypedArray must be at least 8 bytes");
  if (!(given instanceof E.BufferView) && typeof given !== "number" && given != null)
    throw newError("Expected result to be a number, null or a TypedArray");
  const { lib, db, scratch } = d.connection;
  return using(d, () => {
    if (given instanceof E.BufferView) lib.bytes(scratch, 64).set(bytesOf(given, "").subarray(0, 64));
    else lib.set64(scratch, wrapU64(i64(given == null ? -1 : E.toInt32(given))));
    const givesText = op === 12 || op === 16;
    if (givesText) lib.set64(scratch, 0n);
    const rc =
      name === null
        ? lib.sqlite3_file_control(db, 0, op, scratch)
        : d.connection.withText(name, p => lib.sqlite3_file_control(db, p, op, scratch));
    if (given instanceof E.BufferView) bytesOf(given, "").set(lib.bytes(scratch, Math.min(bytesOf(given, "").length, 64)));
    if (givesText) lib.free(lib.get32(scratch));
    if (rc === Rc.Error) d.fail();
    return rc;
  });
}

function define(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  const isAggregate = args.length > 6;
  const callback = (i: u32): JS => (E.isCallable(args.at(i)) ? args.at(i) : undefined);
  const [name, count, flags, step] = [args.at(1), args.at(2), args.at(3), callback(isAggregate ? 6 : 5)];
  if (typeof name !== "string" || count !== E.toInt32(count) || flags !== E.toInt32(flags) || step === undefined) {
    E.throwType("Expected a name, two integers and a function");
  }
  withoutZeros(name, "name");
  const db = expectOpen(d, "Database has closed");
  const lib = d.connection.lib;
  const how = 1 | (E.toInt32(flags) & 0x80800);
  const which = d.addFunction(name, args.at(4) === true, step, args.at(5), callback(7), callback(8));
  const isWindow = callback(7) === undefined ? 0 : 1;
  return using(d, () => {
    const n = E.toInt32(count);
    const rc = d.connection.withText(name, p =>
      isAggregate ? lib.defineAggregate(db, p, n, how, which, isWindow) : lib.defineFunction(db, p, n, how, which),
    );
    if (rc !== Rc.Ok && (lib.sqlite3_errcode(db) & 255) === (rc & 255)) d.fail();
    if (rc !== Rc.Ok) throw errorOf(new Failure(rc, d.connection.textOf(rc), -1));
    return undefined;
  });
}

function hookAt(args: E.Args): int {
  const at = hookFor(args.at(1));
  if (at < 0) E.throwType("Expected SQLITE_INSERT, SQLITE_UPDATE or SQLITE_DELETE");
  return at;
}

function setHook(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  const at = hookAt(args);
  if (args.at(2) != null && !E.isCallable(args.at(2))) E.throwType("Expected a function or null");
  const db = expectOpen(d, "Database has closed");
  d.hooks[at] = args.at(2) ?? null;
  const hasAny = d.hooks.some(hook => hook !== null);
  d.wrapper = hasAny ? args.at(3) : undefined;
  d.hasSafeIntegers = (flagsOf(args.at(4)) & Flag.SafeIntegers) !== 0;
  d.connection.hasUpdateHook ||= hasAny;
  return using(d, () => void d.connection.lib.watchUpdates(db, hasAny ? 1 : 0));
}

// ── statements ──

function flagsOf(v: JS): i32 {
  return typeof v === "number" ? E.toInt32(v) : 0;
}

function copyOfSql(d: Database, sql: string): Pointer {
  const p = d.connection.lib.copyOf(sql);
  if (p === 0) E.throwRange("Out of memory");
  return p;
}

function isSkipped(c: u8): boolean {
  return c === 32 || c === 59 || (c >= 9 && c <= 13);
}

/** The number of changes. */
function runOne(d: Database, stmt: Pointer, bindings: JS, flags: i32, offset: int): number {
  const c = d.connection;
  const cursor = new Cursor(stmt);
  c.cursors.add(cursor);
  cursor.isOwnedByDatabase = true;
  try {
    if (bindings != null) new Prepared(d, cursor, (flags & Flag.Strict) !== 0, (flags & Flag.SafeIntegers) !== 0).bind(bindings, false);
    const writes = c.lib.sqlite3_stmt_readonly(stmt) === 0;
    const before = writes ? c.lib.sqlite3_total_changes64(c.db) : 0n;
    let rc = c.lib.sqlite3_step(stmt);
    while (rc === Rc.Row) rc = c.lib.sqlite3_step(stmt);
    if (rc !== Rc.Done) d.fail(offset);
    d.rethrow();
    const changes = writes ? changesSince(c.lib, c.db, before) : 0;
    c.finalize(cursor, false);
    return changes;
  } catch (e) {
    if (!(e instanceof Trap)) c.finalize(cursor, false);
    throw e;
  }
}

/** Undefined if there is no statement. `done` is how many bytes another statement was made of, which has taken all the values. */
function runAll(d: Database, sql: string, bindings: JS, flags: i32, done = 0): number | undefined {
  const c = d.connection;
  const { lib, scratch } = c;
  const start = copyOfSql(d, sql);
  let changes: number | undefined = undefined;
  try {
    let head: Pointer = start;
    while (head - start < done && lib.bytes(head, 1)[0] !== 0) head = (head + 1) | 0;
    for (;;) {
      while (isSkipped(lib.bytes(head, 1)[0])) head = (head + 1) | 0;
      if (lib.bytes(head, 1)[0] === 0) return changes;
      if (lib.sqlite3_prepare_v3(c.db, head, -1, 0, scratch, (scratch + 4) | 0) !== Rc.Ok) d.fail(head - start);
      const [stmt, tail] = [lib.get32(scratch), lib.get32((scratch + 4) | 0)];
      if (stmt !== 0 && done > 0 && lib.sqlite3_bind_parameter_count(stmt) > 0) {
        lib.sqlite3_finalize(stmt);
        throw newError("Only the first statement of a SQLite query can have parameters");
      }
      if (stmt !== 0) changes = (changes ?? 0) + runOne(d, stmt, changes === undefined ? bindings : undefined, flags, head - start);
      if (tail === head) return changes;
      head = tail;
    }
  } finally {
    if (c.db !== 0) lib.free(start);
  }
}

function run(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  expectOpen(d, "Database has closed");
  const sql = args.at(3);
  if (typeof sql !== "string") throw newError("Expected SQL string");
  if (sql === "") throw newError("SQL string mustn't be blank");
  const flags = flagsOf(args.at(1));
  return using(d, () => {
    const changes = runAll(d, sql, args.at(4), flags);
    if (changes === undefined) throw newError("Query contained no valid SQL statement; likely empty query.");
    noteChanges(args.at(2), d, changes, (flags & Flag.SafeIntegers) !== 0);
    return undefined;
  });
}

function prepare(shape: E.Shape, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  const c = d.connection;
  const sql = args.at(1);
  if (typeof sql !== "string") throw newError("Expected SQL string");
  if (c.handle === 0) E.throwRange("Cannot use a closed database");
  if (sql === "") E.throwRange("Invalid SQL statement");
  const how = typeof args.at(3) === "number" ? E.toInt32(args.at(3)) : 1;
  if (how < 0 || how > 7) E.throwRange("Invalid prepare flags");
  const flags = flagsOf(args.at(4));
  return using(d, () => {
    const text = copyOfSql(d, sql);
    const rc = c.lib.sqlite3_prepare_v3(c.db, text, -1, how, c.scratch, (c.scratch + 4) | 0);
    c.lib.free(text);
    if (rc !== Rc.Ok) d.fail();
    const cursor = new Cursor(c.lib.get32(c.scratch));
    if (cursor.stmt === 0) E.throwRange("Invalid SQL statement");
    cursor.isOwnedByDatabase = (flags & Flag.OwnedByDatabase) !== 0;
    c.cursors.add(cursor);
    const s = new Statement(shape, new Prepared(d, cursor, (flags & Flag.Strict) !== 0, (flags & Flag.SafeIntegers) !== 0));
    s.length = c.lib.get32((c.scratch + 4) | 0) - text;
    cleanUpAfter(s, new Leftover(c, cursor));
    try {
      if (args.at(2) !== undefined) s.prepared.bind(args.at(2), true);
    } catch (e) {
      if (!(e instanceof Trap)) c.finalize(cursor, true);
      throw e;
    }
    return s;
  });
}

function statementOf(self: JS): Statement {
  if (!(self instanceof Statement)) throw newError("Expected SQLStatement");
  return self;
}

function reading(self: JS, read: (s: Statement, stmt: Pointer, lib: Self) => JS): JS {
  const s = statementOf(self);
  const stmt = s.ready();
  return using(s.prepared.database, () => read(s, stmt, s.prepared.lib));
}

function setClass(self: JS, args: E.Args): JS {
  const s = statementOf(self);
  s.prepared.database.expectIdle();
  const c = args.at(0);
  if (c === undefined || c === realm.intrinsics.get("Object")) return void s.setPrototype(null);
  if (!(c instanceof JSObject)) E.throwType("Expected class to be a constructor or undefined");
  if (!E.isConstructor(c)) E.throwType("Expected a constructor");
  if (!c.has("prototype")) E.throwType("Expected constructor to have a prototype");
  const proto = c.getProp("prototype");
  if (!(proto instanceof JSObject)) E.throwType("Expected a constructor prototype to be an object");
  return void s.setPrototype(proto);
}

function ifAlive(self: JS, act: (s: Statement, stmt: Pointer) => void): JS {
  const s = statementOf(self);
  return s.prepared.cursor.stmt === 0 ? undefined : reading(self, (again, stmt) => void act(s, stmt));
}

function expanded(self: JS): JS {
  const s = statementOf(self);
  const { lib, cursor } = s.prepared;
  if (cursor.stmt === 0) return "";
  return using(s.prepared.database, () => {
    const p = lib.sqlite3_expanded_sql(cursor.stmt);
    const text = lib.text(p);
    lib.free(p);
    return text;
  });
}

function declaredTypes(s: Statement, stmt: Pointer, lib: Self): JS {
  const types = s.columnNames(stmt).map((name, i) => lib.sqlite3_column_decltype(stmt, i | 0));
  return E.arrayOf(types.map<JS>(p => (p === 0 ? null : lib.text(p))));
}

function statementPrototype(): JSObject {
  const proto = E.newProto(realm.objectProto);
  expose(proto, "run", 1, (self, args) => void statementOf(self).run(args.at(0), args.at(1)));
  expose(proto, "get", 1, (self, args) => statementOf(self).first(args.at(0)));
  expose(proto, "all", 1, (self, args) => statementOf(self).all(args.at(0)));
  expose(proto, "iterate", 1, (self, args) => statementOf(self).iterate(args.at(0)));
  expose(proto, "iterateNext", 1, (self, args) => statementOf(self).iterateNext(args.at(0)));
  expose(proto, "iterateEnd", 1, (self, args) => ifAlive(self, (s, stmt) => void (args.at(0) === s.runCount(stmt) && s.reset(stmt))));
  expose(proto, "as", 1, setClass);
  expose(proto, "values", 1, (self, args) => statementOf(self).arrays(args.at(0), false));
  expose(proto, "raw", 1, (self, args) => statementOf(self).arrays(args.at(0), true));
  expose(proto, "finalize", 0, self =>
    ifAlive(self, s => (s.prepared.database.connection.finalize(s.prepared.cursor, true), s.prepared.database.rethrow())),
  );
  expose(proto, "toString", 0, expanded);
  E.accessor(proto, "runCount", self => reading(self, (s, stmt) => s.runCount(stmt)), null);
  E.accessor(proto, "columns", self => reading(self, (s, stmt) => strings(s.columnNames(stmt))), null);
  E.accessor(proto, "columnsCount", self => reading(self, (s, stmt, lib) => lib.sqlite3_column_count(stmt)), null);
  E.accessor(proto, "paramsCount", self => reading(self, (s, stmt, lib) => lib.sqlite3_bind_parameter_count(stmt)), null);
  E.accessor(proto, "isFinalized", self => statementOf(self).prepared.cursor.stmt === 0, null);
  E.accessor(proto, "readonly", self => reading(self, (s, stmt, lib) => lib.sqlite3_stmt_readonly(stmt) !== 0), null);
  E.accessor(proto, "columnTypes", self => reading(self, s => s.columnTypes()), null);
  E.accessor(proto, "declaredTypes", self => reading(self, declaredTypes), null);
  E.accessor(
    proto,
    "safeIntegers",
    self => reading(self, s => s.prepared.hasSafeIntegers),
    (self, args) => reading(self, s => void (s.prepared.hasSafeIntegers = E.toBoolean(args.at(0)))),
  );
  return proto;
}

function loadExtension(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  if (typeof args.at(1) !== "string") E.throwType("Expected string");
  withoutZeros(args.at(1), "extension");
  if (typeof args.at(2) === "string") withoutZeros(args.at(2), "entryPoint");
  expectOpen(d, "Can't do this on a closed database");
  throw newError("This build of sqlite3 does not support dynamic extension loading");
}

function isInTransaction(self: JS, args: E.Args): JS {
  const d = databaseOf(args.at(0));
  return d.connection.lib.sqlite3_get_autocommit(expectOpen(d, "Database has closed")) === 0;
}

function setCustom(self: JS, args: E.Args): JS {
  if (typeof args.at(0) !== "string") throw newError("Expected SQLite path");
  withoutZeros(args.at(0), "path");
  return false;
}

export function installSqlite(b: JSObject): void {
  expose(b, "sqlite", 0, () => {
    const proto = statementPrototype();
    const shape = E.rootShape(proto);
    const sql = E.newNative("SQLStatement", 0, (self, args) => prepare(shape, args));
    sql.materialize();
    sql.append("prototype", proto, 0);
    expose(sql, "open", 2, open);
    expose(sql, "close", 1, close);
    expose(sql, "prepare", 2, (self, args) => prepare(shape, args));
    expose(sql, "run", 3, run);
    expose(sql, "isInTransaction", 1, isInTransaction);
    expose(sql, "loadExtension", 2, loadExtension);
    expose(sql, "setCustomSQLite", 1, setCustom);
    expose(sql, "serialize", 1, serialize);
    expose(sql, "deserialize", 2, deserialize);
    expose(sql, "fcntl", 2, fileControl);
    expose(sql, "handleNumber", 1, (self, args) => databaseOf(args.at(0)).connection.number);
    expose(sql, "defineFunction", 6, define);
    expose(sql, "updateHook", 2, (self, args) => databaseOf(args.at(0)).hooks[hookAt(args)]);
    expose(sql, "setUpdateHook", 5, setHook);
    E.tag(sql, "SQLStatement");
    const both = E.newObject();
    both.append(0, sql, P.All);
    both.append(1, new Changes(E.rootShape(null)), P.All);
    return both;
  });
  expose(b, "nodeSqlite", 0, nodeSqlite);
  expose(b, "setColumnNameTransform", 1, (self, args) => {
    statementOf(self).ready();
    if (args.at(0) != null && !E.isCallable(args.at(0))) E.throwType("Expected a function or null");
    return void statementOf(self).setTransform(args.at(0));
  });
  expose(b, "runTail", 1, (self, args) => {
    const s = statementOf(self);
    const sql = args.at(0);
    s.ready();
    if (typeof sql !== "string") throw newError("Expected SQL string");
    return using(s.prepared.database, () => runAll(s.prepared.database, sql, undefined, 0, s.length));
  });
  expose(b, "sqliteCounts", 0, () => (countDatabases() > 0 ? E.objectWith("SQLDatabase", countDatabases()) : undefined));
  expose(b, "internalField", 2, (self, args) => {
    const of = args.at(0);
    return of instanceof Changes ? (args.at(1) === 0 ? of.count : of.lastRow) : E.asyncContext.current;
  });
}
