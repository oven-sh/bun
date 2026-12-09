"use dough";
// `node:sqlite`, from jsc/bindings/sqlite/NodeSqlite.cpp
import { Rc } from "../../../bun/sqlite/codes.ts";
import { exists } from "../../../bun/sqlite/files.ts";
import type { Pointer } from "../../../bun/sqlite/library.ts";
import { isUtf8 } from "../../../bun/simd/utf8.ts";
import { registeredSymbol } from "../../builtins/symbol.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute } from "../../web/dom-exception.ts";
import { promiseOf, refuseThis, typeErrorWith } from "../net/shared.ts";
import { bytesOf, errorWithCode, expose } from "../system.ts";
import { DatabaseSync, isInt32, LIMITS, Options, outOfRange, Setting, sqliteError, wrongState, wrongType } from "./node-database.ts";
import { backUp, Limits, prepare, Session, TagStore, takeBytes } from "./node-extras.ts";
import { Rows, StatementSync } from "./node-statement.ts";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const UTF8 = 1;
const DETERMINISTIC = 0x800;
const DIRECT_ONLY = 0x80000;
const FREE_ON_CLOSE_RESIZABLE = 3;
const CONSTANTS =
  "CHANGESET_OMIT 0 CHANGESET_REPLACE 1 CHANGESET_ABORT 2 CHANGESET_DATA 1 CHANGESET_NOTFOUND 2 CHANGESET_CONFLICT 3 " +
  "CHANGESET_CONSTRAINT 4 CHANGESET_FOREIGN_KEY 5 OK 0 DENY 1 IGNORE 2 " +
  "CREATE_INDEX 1 CREATE_TABLE 2 CREATE_TEMP_INDEX 3 CREATE_TEMP_TABLE 4 CREATE_TEMP_TRIGGER 5 " +
  "CREATE_TEMP_VIEW 6 CREATE_TRIGGER 7 CREATE_VIEW 8 DELETE 9 DROP_INDEX 10 DROP_TABLE 11 DROP_TEMP_INDEX 12 DROP_TEMP_TABLE 13 " +
  "DROP_TEMP_TRIGGER 14 DROP_TEMP_VIEW 15 DROP_TRIGGER 16 DROP_VIEW 17 INSERT 18 PRAGMA 19 READ 20 SELECT 21 TRANSACTION 22 UPDATE 23 " +
  "ATTACH 24 DETACH 25 ALTER_TABLE 26 REINDEX 27 ANALYZE 28 CREATE_VTABLE 29 DROP_VTABLE 30 FUNCTION 31 SAVEPOINT 32 COPY 0 RECURSIVE 33";

// ── arguments ──

const expectText = (v: JS, name: string): string => (typeof v === "string" ? v : wrongType(name, "a string"));
const expectBoolean = (v: JS, name: string): boolean => (typeof v === "boolean" ? v : wrongType(name, "a boolean"));
const expectObject = (v: JS, name: string): JSObject => (v instanceof JSObject ? v : wrongType(name, "an object"));
const expectFunction = (v: JS, name: string): JSObject => (E.isCallable(v) ? v : wrongType(name, "a function"));
const expectInteger = (v: JS, name: string): i32 => (isInt32(v) ? v | 0 : wrongType(name, "an integer"));
const isUint8Array = (v: JS): v is E.TypedArray => v instanceof E.TypedArray && v.kind === E.Elem.U8;

function optional(v: JS): JSObject | null {
  return v === undefined ? null : expectObject(v, "options");
}

function flag(options: JSObject | null, name: Atom, otherwise: boolean = false): boolean {
  const v = options?.getProp(name);
  return v === undefined ? otherwise : expectBoolean(v, "options." + name);
}

function textIn(options: JSObject | null, name: Atom, otherwise: string): string {
  const v = options?.getProp(name);
  return v === undefined ? otherwise : expectText(v, "options." + name);
}

function functionIn(options: JSObject | null, name: Atom): JSObject | undefined {
  const v = options?.getProp(name);
  return v === undefined ? undefined : expectFunction(v, "options." + name);
}

function hrefOf(url: JSObject): string | null {
  const [href, protocol] = [url.getProp("href"), url.getProp("protocol")];
  if (typeof href !== "string" || typeof protocol !== "string") return null;
  if (protocol === "file:" && href.startsWith("file:")) return href;
  throw typeErrorWith("ERR_INVALID_URL_SCHEME", "The URL must be of scheme file:");
}

function pathFrom(v: JS): string {
  if (isUint8Array(v) && !isUtf8(v.bytes()))
    throw typeErrorWith("ERR_INVALID_ARG_VALUE", 'The "path" argument must be a Uint8Array containing a valid UTF-8 byte sequence.');
  const path = isUint8Array(v) ? decoder.decode(v.bytes()) : v instanceof JSObject ? hrefOf(v) : typeof v === "string" ? v : null;
  return path === null || path.includes("\0") ? wrongType("path", "a string, Uint8Array, or URL without null bytes") : path;
}

function optionsFrom(from: JSObject | null): Options {
  const o = new Options();
  o.isReadOnly = flag(from, "readOnly");
  o.checksForeignKeys = flag(from, "enableForeignKeyConstraints", true);
  o.takesDoubleQuotes = flag(from, "enableDoubleQuotedStringLiterals");
  o.allowsExtensions = flag(from, "allowExtension");
  o.readsBigInts = flag(from, "readBigInts");
  o.returnsArrays = flag(from, "returnArrays");
  o.allowsBareNames = flag(from, "allowBareNamedParameters", true);
  o.allowsUnknownNames = flag(from, "allowUnknownNamedParameters");
  o.isDefensive = flag(from, "defensive", true);
  const given = from?.getProp("limits");
  const limits = given === undefined ? null : expectObject(given, "options.limits");
  for (const [id, name] of LIMITS.entries()) {
    const v = limits?.getProp(name);
    if (v === undefined) continue;
    o.limits[id] = expectInteger(v, "options.limits." + name);
    if (o.limits[id] < 0) outOfRange('The "options.limits.' + name + '" argument must be non-negative.');
  }
  const timeout = from?.getProp("timeout");
  if (timeout !== undefined) o.timeout = expectInteger(timeout, "options.timeout");
  return o;
}

// ── classes ──

class Class<T extends JSObject> {
  readonly proto: JSObject;
  /** The getters are properties of each instance. */
  private readonly getters: Attribute[] = [];
  shape: E.Shape;

  constructor(
    private readonly name: Atom,
    private readonly cast: (v: JS) => T | null,
    above: JSObject = realm.objectProto,
  ) {
    this.proto = E.newProto(above);
    this.shape = E.rootShape(this.proto);
  }

  method(name: E.Key, arity: u8, body: Own<(self: T, args: Args) => JS>, flags: u8 = P.All): void {
    const f = E.newNative(E.functionName(name, ""), arity, (self, args) => body(this.cast(self) ?? refuseThis(this.name, self), args));
    this.proto.append(name, f, flags);
  }

  private readonly names: Atom[] = [];

  getter(name: Atom, get: Own<(self: T) => JS>): void {
    const f = E.newNative("get " + name, 0, self => {
      const own = this.cast(self);
      return own === null ? undefined : get(own);
    });
    this.names.push(name);
    this.getters.push(new Attribute(f, undefined));
  }

  equip(it: JSObject): JSObject {
    for (const [i, name] of this.names.entries()) it.append(name, this.getters[i], P.Enumerable | P.Accessor);
    return it;
  }

  illegalConstructor(): JSObject {
    return E.constructor(this.name, 0, this.proto, () => {
      throw typeErrorWith("ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
    });
  }
}

class Module {
  readonly databases = new Class<DatabaseSync>("DatabaseSync", v => (v instanceof DatabaseSync ? v : null));
  readonly statements = new Class<StatementSync>("StatementSync", v => (v instanceof StatementSync ? v : null));
  readonly rows = new Class<Rows>("StatementSyncIterator", v => (v instanceof Rows ? v : null), realm.iteratorProto);
  readonly sessions = new Class<Session>("Session", v => (v instanceof Session ? v : null));
  readonly stores = new Class<TagStore>("SQLTagStore", v => (v instanceof TagStore ? v : null));
  readonly limitsShape: E.Shape = E.rootShape(E.newProto(realm.objectProto)).special();
}

function prepareStatement(m: Module, self: DatabaseSync, args: Args): JS {
  self.expectOpen();
  const sql = expectText(args.at(0), "sql");
  const options = optional(args.at(1)), usual = self.options;
  const readsBigInts = flag(options, "readBigInts", usual.readsBigInts);
  const returnsArrays = flag(options, "returnArrays", usual.returnsArrays);
  const allowsBareNames = flag(options, "allowBareNamedParameters", usual.allowsBareNames);
  const allowsUnknownNames = flag(options, "allowUnknownNamedParameters", usual.allowsUnknownNames);
  const d = self.expectOpen();
  const s = new StatementSync(m.statements.shape, self, d, prepare(d, sql, 0));
  s.readsBigInts = readsBigInts;
  s.returnsArrays = returnsArrays;
  s.allowsBareNames = allowsBareNames;
  s.allowsUnknownNames = allowsUnknownNames;
  return m.statements.equip(s);
}

function exec(self: DatabaseSync, sql: JS): JS {
  const d = self.expectOpen();
  const { lib, db } = d.connection;
  if (d.connection.withText(expectText(sql, "sql"), p => lib.sqlite3_exec(db, p, 0, 0, 0)) !== Rc.Ok) d.fail();
  return void d.rethrow();
}

function loadExtension(self: DatabaseSync, args: Args): JS {
  self.expectOpen();
  if (!self.loadsExtensions) wrongState("extension loading is not allowed");
  const path = expectText(args.at(0), "path");
  if (args.at(1) !== undefined) expectText(args.at(1), "entryPoint");
  const why =
    exists(path) || exists(path + ".so")
      ? "This build of sqlite3 does not support dynamic extension loading"
      : path + ".so: cannot open shared object file: No such file or directory";
  throw errorWithCode(realm.errorProto, "ERR_LOAD_SQLITE_EXTENSION", why);
}

const lengthOf = (f: JSObject): i32 => E.toInt32(f.getProp("length"));

function defineFunction(self: DatabaseSync, args: Args): JS {
  const name = expectText(args.at(0), "name");
  const options = args.length < 3 ? null : expectObject(args.at(1), "options");
  const isBig = flag(options, "useBigIntArguments"), isVariable = flag(options, "varargs");
  const flags = UTF8 | (flag(options, "deterministic") ? DETERMINISTIC : 0) | (flag(options, "directOnly") ? DIRECT_ONLY : 0);
  const f = expectFunction(args.at(options === null ? 1 : 2), "function");
  const count = isVariable ? -1 : lengthOf(f);
  const d = self.expectOpen();
  const number = d.addFunction(name, isBig, f, undefined, undefined, undefined);
  return void d.expectOk(d.connection.withText(name, p => d.connection.lib.defineFunction(d.connection.db, p, count, flags, number)));
}

function defineAggregate(self: DatabaseSync, args: Args): JS {
  const name = expectText(args.at(0), "name");
  const options = expectObject(args.at(1), "options");
  const start = options.getProp("start");
  if (start === undefined) wrongType("options.start", "a function or a primitive value");
  const step = expectFunction(options.getProp("step"), "options.step");
  const result = functionIn(options, "result");
  const isBig = flag(options, "useBigIntArguments"), isVariable = flag(options, "varargs");
  const flags = UTF8 | (flag(options, "directOnly") ? DIRECT_ONLY : 0);
  const inverse = functionIn(options, "inverse");
  const count = isVariable ? -1 : Math.max(0, lengthOf(step) - 1, inverse === undefined ? 0 : lengthOf(inverse) - 1) | 0;
  const d = self.expectOpen();
  const { lib, db } = d.connection;
  const number = d.addFunction(name, isBig, step, start, inverse, result);
  return void d.expectOk(d.connection.withText(name, p => lib.defineAggregate(db, p, count, flags, number, inverse === undefined ? 0 : 1)));
}

function createSession(m: Module, self: DatabaseSync, args: Args): JS {
  const options = args.length === 0 ? null : expectObject(args.at(0), "options");
  const table = textIn(options, "table", ""), schema = textIn(options, "db", "main");
  const d = self.expectOpen(), c = d.connection;
  d.expectOk(c.withText(schema, p => c.lib.sqlite3session_create(c.db, p, c.scratch)));
  const recording = c.record(c.lib.get32(c.scratch));
  const made = new Session(m.sessions.shape, self, recording);
  d.expectOk(c.withText(table, p => c.lib.sqlite3session_attach(recording.session, table === "" ? 0 : p)));
  return made;
}

function applyChangeset(self: DatabaseSync, args: Args): JS {
  const changes = args.at(0);
  if (!isUint8Array(changes)) wrongType("changeset", "a Uint8Array");
  const options = optional(args.at(1));
  const onConflict = functionIn(options, "onConflict"), filter = functionIn(options, "filter");
  if (changes.block.isDetached) throw typeErrorWith("ERR_INVALID_ARG_VALUE", 'The "changeset" argument must not be detached.');
  const length = changes.bytes().length;
  if (length > 0x7fffffff) outOfRange('The "changeset" argument is too large for SQLite.');
  const d = self.expectOpen(), { lib, db } = d.connection;
  const copy = lib.allocate(length + 1);
  if (copy === 0) throw errorWithCode(realm.errorProto, "ERR_MEMORY_ALLOCATION_FAILED", "Failed to allocate memory for changeset");
  lib.bytes(copy, length | 0).set(changes.bytes());
  const [outerConflict, outerFilter] = [d.onConflict, d.filter];
  d.onConflict = onConflict;
  d.filter = filter;
  const rc = lib.applyChanges(db, length | 0, copy);
  d.onConflict = outerConflict;
  d.filter = outerFilter;
  lib.free(copy);
  d.rethrow();
  if (rc !== Rc.Ok && rc !== Rc.Abort) throw sqliteError(rc, d.connection.textOf(rc), null);
  return rc === Rc.Ok;
}

function setAuthorizer(self: DatabaseSync, f: JS): JS {
  return self.with((d, lib, db) => {
    if (f !== null && !E.isCallable(f)) wrongType("callback", "a function or null");
    self.authorizer = f ?? undefined;
    d.connection.hasUpdateHook = f !== null;
    return void d.expectOk(lib.watchAccess(db, f === null ? 0 : 1));
  });
}

function serialize(self: DatabaseSync, schema: JS): JS {
  const d = self.expectOpen(), { lib, db, scratch } = d.connection;
  const data = d.connection.withText(schema === undefined ? "main" : expectText(schema, "dbName"), p => {
    lib.set64(scratch, 0n);
    return lib.sqlite3_serialize(db, p, scratch, 0);
  });
  const length = lib.get32(scratch);
  const made = takeBytes(d, data, length);
  if (data === 0 && length !== 0) d.fail();
  d.rethrow();
  return made;
}

function deserialize(self: DatabaseSync, args: Args): JS {
  const data = args.at(0);
  if (!isUint8Array(data)) wrongType("buffer", "a Uint8Array");
  const expectSome = (): void => {
    if (data.bytes().length === 0) throw typeErrorWith("ERR_INVALID_ARG_VALUE", 'The "buffer" argument must not be empty.');
  };
  expectSome();
  const schema = textIn(optional(args.at(1)), "dbName", "main");
  const d = self.expectOpen(), c = d.connection;
  expectSome();
  const copy = bytesOf(data, "buffer").slice();
  d.finalizing(() => c.finalizeAll(true, true));
  const rc = c.deserialize(copy, FREE_ON_CLOSE_RESIZABLE, schema);
  d.rethrow();
  d.expectOk(rc);
  return void c.endRecordings();
}

function defineDatabase(m: Module): JSObject {
  const c = m.databases;
  const busy = (name: Atom, arity: u8, isCheckedFirst: boolean, body: Own<(self: DatabaseSync, args: Args) => JS>): void =>
    c.method(name, arity, (self, args) => {
      if (isCheckedFirst) self.expectOpen();
      return self.busy<JS>(null, () => body(self, args));
    });
  c.method("open", 0, self => void self.open());
  c.method("close", 0, self => {
    self.expectOpen();
    if (self.isPublishing) wrongState("database cannot be closed while in a callback");
    return void self.close();
  });
  busy("exec", 1, false, (self, args) => exec(self, args.at(0)));
  busy("prepare", 1, false, (self, args) => prepareStatement(m, self, args));
  c.method("location", 0, (self, args) =>
    self.with<JS>((d, lib, db) => {
      const schema = args.at(0) === undefined ? "main" : expectText(args.at(0), "dbName");
      return lib.text(d.connection.withText(schema, p => lib.sqlite3_db_filename(db, p))) || null;
    }),
  );
  c.method("enableLoadExtension", 1, (self, args) => {
    self.expectOpen();
    const yes = expectBoolean(args.at(0), "allow");
    if (yes && !self.options.allowsExtensions) wrongState("Cannot enable extension loading because it was disabled at database creation.");
    return void (self.loadsExtensions = yes);
  });
  c.method("enableDefensive", 1, (self, args) =>
    self.with((d, lib, db) => void d.expectOk(lib.configure(db, Setting.Defensive, expectBoolean(args.at(0), "active") ? 1 : 0))),
  );
  busy("loadExtension", 1, false, loadExtension);
  busy("function", 2, true, defineFunction);
  busy("aggregate", 2, true, defineAggregate);
  busy("createSession", 0, true, (self, args) => createSession(m, self, args));
  busy("applyChangeset", 1, true, applyChangeset);
  c.method("setAuthorizer", 1, (self, args) => setAuthorizer(self, args.at(0)));
  busy("serialize", 0, false, (self, args) => serialize(self, args.at(0)));
  c.method("deserialize", 1, (self, args) => {
    self.expectOpen();
    if (self.isBusy || self.isPublishing) wrongState("cannot deserialize database while a statement is executing");
    return self.busy<JS>(null, () => deserialize(self, args));
  });
  c.method("createTagStore", 0, (self, args) => {
    self.expectOpen();
    const given = typeof args.at(0) === "number" ? E.toInt32(args.at(0)) : 1000;
    return m.stores.equip(new TagStore(m.stores.shape, self, given < 0 ? 2 ** 64 + given : given, m.statements.shape));
  });
  const dispose = (self: JS): JS => (self instanceof DatabaseSync && self.isOpen && !self.isPublishing ? void self.close() : undefined);
  c.proto.append(E.symDispose, E.newNative("[Symbol.dispose]", 0, self => dispose(self)), P.All);
  c.getter("isOpen", self => self.isOpen);
  c.getter("isTransaction", self => self.with((d, lib, db) => lib.sqlite3_get_autocommit(db) === 0));
  c.getter("limits", self => (self.limits ??= new Limits(m.limitsShape, self)));
  E.tag(c.proto, "DatabaseSync");
  const type = registeredSymbol("sqlite-type");
  return E.constructor("DatabaseSync", 1, c.proto, (self, args, newTarget) => {
    if (newTarget === undefined) throw typeErrorWith("ERR_CONSTRUCT_CALL_REQUIRED", "Cannot call constructor without `new`");
    const path = pathFrom(args.at(0));
    const given = args.length > 1 ? expectObject(args.at(1), "options") : null;
    const opens = flag(given, "open", true);
    const options = optionsFrom(given);
    const made = new DatabaseSync(E.shapeFor(newTarget, () => c.shape), path, options);
    c.equip(made).append(type, "node:sqlite", P.All);
    if (opens) made.open();
    return made;
  });
}

function columnsOf(s: StatementSync): JS {
  const stmt = s.expectAlive();
  return s.database.with((d, lib) => {
    const all: JS[] = [];
    for (let i: i32 = 0, count = Math.min(lib.sqlite3_column_count(stmt), 32767); i < count; i++) {
      const column = new Loose(E.rootShape(null));
      const put = (name: Atom, p: Pointer): void => void column.append(name, p === 0 ? null : lib.text(p), P.All);
      put("column", lib.sqlite3_column_origin_name(stmt, i));
      put("database", lib.sqlite3_column_database_name(stmt, i));
      put("name", lib.sqlite3_column_name(stmt, i));
      put("table", lib.sqlite3_column_table_name(stmt, i));
      put("type", lib.sqlite3_column_decltype(stmt, i));
      all.push(column);
    }
    return E.arrayOf(all);
  });
}

function expandedSql(s: StatementSync): JS {
  const stmt = s.expectAlive();
  return s.database.with((d, lib) => {
    const p = lib.sqlite3_expanded_sql(stmt);
    if (p === 0) throw sqliteError(Rc.NoMemory, "Expanded SQL text would exceed configured limits", d.connection.textOf(Rc.NoMemory));
    const sql = lib.text(p);
    lib.free(p);
    return sql;
  });
}

function defineStatement(m: Module): JSObject {
  const c = m.statements;
  const setter = (name: Atom, argument: string, set: Own<(s: StatementSync, yes: boolean) => void>): void =>
    c.method(name, 1, (s, args) => (s.expectAlive(), void set(s, expectBoolean(args.at(0), argument))));
  c.method("run", 0, (s, args) => s.start(args, () => s.run()));
  c.method("get", 0, (s, args) => s.start(args, () => s.first()));
  c.method("all", 0, (s, args) => s.start(args, () => s.all()));
  c.method("iterate", 0, (s, args) => s.start(args, () => new Rows(m.rows.shape, s)));
  c.method("columns", 0, s => columnsOf(s));
  c.method("close", 0, s => (s.expectAlive(), void s.close()));
  setter("setReadBigInts", "readBigInts", (s, yes) => void (s.readsBigInts = yes));
  setter("setReturnArrays", "returnArrays", (s, yes) => void (s.returnsArrays = yes));
  setter("setAllowBareNamedParameters", "allowBareNamedParameters", (s, yes) => void (s.allowsBareNames = yes));
  setter("setAllowUnknownNamedParameters", "enabled", (s, yes) => void (s.allowsUnknownNames = yes));
  c.method(E.symDispose, 0, s => (s.isFinalized ? undefined : void s.close()));
  c.getter("sourceSQL", s => {
    const stmt = s.expectAlive();
    return s.database.with((d, lib) => lib.text(lib.sqlite3_sql(stmt)));
  });
  c.getter("expandedSQL", s => expandedSql(s));
  E.tag(c.proto, "StatementSync");
  m.rows.method("next", 0, rows => rows.next(), P.Hidden);
  m.rows.method("return", 0, rows => rows.end(), P.Hidden);
  return c.illegalConstructor();
}

function defineSession(m: Module): JSObject {
  const c = m.sessions;
  c.method("changeset", 0, s => s.changes(false));
  c.method("patchset", 0, s => s.changes(true));
  c.method("close", 0, s => void s.close());
  const dispose = (self: JS): JS => (self instanceof Session && !self.isOver ? void self.close() : undefined);
  c.proto.append(E.symDispose, E.newNative("[Symbol.dispose]", 0, self => dispose(self)), P.All);
  return c.illegalConstructor();
}

function defineTagStore(m: Module): void {
  const c = m.stores;
  c.method("run", 0, (store, args) => store.start(args, s => s.run()));
  c.method("get", 0, (store, args) => store.start(args, s => s.first()));
  c.method("all", 0, (store, args) => store.start(args, s => s.all()));
  c.method("iterate", 0, (store, args) => store.start(args, s => new Rows(m.rows.shape, s)));
  c.method("clear", 0, store => void store.statements.clear());
  c.getter("capacity", store => store.capacity);
  c.getter("db", store => store.database);
  c.getter("size", store => store.statements.size);
  E.tag(c.proto, "SQLTagStore");
  c.illegalConstructor();
}

function backup(self: JS, args: Args): JS {
  const from = args.at(0);
  if (!(from instanceof DatabaseSync)) wrongType("sourceDb", "an object");
  from.expectOpen();
  return from.busy<JS>(null, () => {
    const path = pathFrom(args.at(1));
    const options = args.length > 2 ? expectObject(args.at(2), "options") : null;
    const given = options?.getProp("rate");
    const rate = given === undefined ? 100 : expectInteger(given, "options.rate") || 1;
    const source = textIn(options, "source", "main"), target = textIn(options, "target", "main");
    const progress = functionIn(options, "progress");
    const d = from.expectOpen();
    return promiseOf(() => backUp(d, path, source, target, rate, progress));
  });
}

export function nodeSqlite(): JSObject {
  const m = new Module();
  const all = E.newObject();
  const database = defineDatabase(m), statement = defineStatement(m);
  defineTagStore(m);
  all.append("Database", database, P.All);
  all.append("DatabaseSync", database, P.All);
  all.append("Statement", statement, P.All);
  all.append("StatementSync", statement, P.All);
  all.append("Session", defineSession(m), P.All);
  const constants = new Loose(E.rootShape(null));
  const words = CONSTANTS.split(" ");
  for (let i = 0; i + 1 < words.length; i += 2) constants.append(E.keyOfString("SQLITE_" + words[i]), Number(words[i + 1]), P.Enumerable);
  all.append("constants", constants, P.All);
  expose(all, "backup", 2, backup);
  return all;
}
