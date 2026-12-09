"use dough";
// From JSDatabaseSync in jsc/bindings/sqlite/NodeSqlite.cpp
import { int, wrapI64 } from "dough";
import { Rc, Type } from "../../../bun/sqlite/codes.ts";
import { Connection, Failure } from "../../../bun/sqlite/connection.ts";
import type { Pointer, Self } from "../../../bun/sqlite/library.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { hooks } from "../diagnostics.ts";
import { typeErrorWith } from "../net/shared.ts";
import { errorWithCode, newError } from "../system.ts";
import { ABORT, Database, Defined, fromJS, toJS, UNSUPPORTED, using } from "./database.ts";
import { connect } from "./leftovers.ts";

const enum Open {
  ReadOnly = 1,
  ReadWriteCreate = 6,
  Uri = 0x40,
}
export const enum Setting {
  ForeignKeys = 1002,
  Defensive = 1010,
  QuotedInQueries = 1013,
  QuotedInSchema = 1014,
}
const TOO_LARGE = -2;
export const LIMITS: Atom[] = [
  "length",
  "sqlLength",
  "column",
  "exprDepth",
  "compoundSelect",
  "vdbeOp",
  "functionArg",
  "attach",
  "likePatternLength",
  "variableNumber",
  "triggerDepth",
];

export function wrongState(message: string): never {
  throw errorWithCode(realm.errorProto, "ERR_INVALID_STATE", message);
}

export function wrongType(name: string, type: string): never {
  throw typeErrorWith("ERR_INVALID_ARG_TYPE", 'The "' + name + '" argument must be ' + type + ".");
}

export function outOfRange(message: string): never {
  throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

export function isInt32(v: JS): v is number {
  return typeof v === "number" && (v | 0) === v;
}

export function sqliteError(code: i32, message: string, text: string | null): JSObject {
  const e = errorWithCode(realm.errorProto, "ERR_SQLITE_ERROR", message);
  e.append("errcode", code, P.All);
  if (text !== null) e.append("errstr", text, P.All);
  return e;
}

export function valueOf(lib: Self, value: Pointer, isBig: boolean): JS {
  if (isBig || lib.sqlite3_value_type(value) !== Type.Integer) return toJS(lib, value, isBig);
  const x = wrapI64(lib.sqlite3_value_int64(value));
  if (x >= -2147483648n && x <= 2147483647n) return int(x);
  if (x > 9007199254740991n || x < -9007199254740991n) outOfRange("Value is too large to be represented as a JavaScript number: " + x);
  return Number(x);
}

/** As `fromJS` */
function put(lib: Self, to: Pointer, i: i32, v: JS): i32 {
  if (typeof v === "number") return i > 0 ? lib.sqlite3_bind_double(to, i, v) : (lib.sqlite3_result_double(to, v), 0);
  if (v instanceof E.JSBigInt && E.compareBigs(v, E.bigFromI64(v.low64())) !== 0) return TOO_LARGE;
  return v === undefined || typeof v === "boolean" || v instanceof E.BufferObject ? UNSUPPORTED : fromJS(lib, to, i, v, false);
}

export class Options {
  isReadOnly = false;
  checksForeignKeys = true;
  takesDoubleQuotes = false;
  isDefensive = true;
  allowsExtensions = false;
  timeout: i32 = 0;
  /** -1 leaves it as it is. */
  readonly limits: i32[] = LIMITS.map<i32>(() => -1);
  readsBigInts = false;
  returnsArrays = false;
  allowsBareNames = true;
  allowsUnknownNames = false;
}

class Query {
  constructor(
    readonly sql: string,
    readonly nanoseconds: number,
  ) {}
}

/** What a call is made on */
export abstract class Runner extends Loose {
  busyDepth = 0;
  isStepping = false;
}

/** From `open()` to `close()` */
export class Opened extends Database {
  onConflict: JS = undefined;
  filter: JS = undefined;
  isTraced = false;
  isFinalizing = false;

  constructor(
    connection: Connection,
    private readonly owner: DatabaseSync,
  ) {
    super(connection);
    this.keepsAccumulator = false;
    this.selfOfStart = null;
    connection.closesWhenIdle = true;
  }

  className(): string {
    return "Object";
  }

  argument(value: Pointer, isBig: boolean): JS {
    return valueOf(this.connection.lib, value, isBig);
  }

  give(context: Pointer, f: Defined, v: JS): void {
    const c = this.connection;
    const result = put(c.lib, context, 0, v ?? null);
    if (result !== TOO_LARGE && result !== UNSUPPORTED) return;
    const why =
      result === TOO_LARGE
        ? "BigInt value is too large for SQLite"
        : v instanceof E.JSPromise
          ? "Asynchronous user-defined functions are not supported"
          : "Returned JavaScript value cannot be converted to a SQLite value";
    c.withText(why, p => (c.lib.sqlite3_result_error(context, p, -1), 0));
  }

  authorize(action: i32, names: JS[]): i32 {
    const f = this.owner.authorizer;
    if (f === undefined) return Rc.Ok;
    const code = this.callBack(f, [action, ...names]);
    if (!isInt32(code)) throw newError("Authorizer callback must return an integer authorization code", realm.typeErrorProto);
    if (code < 0 || code > 2) throw newError("Authorizer callback returned a invalid authorization code", realm.rangeErrorProto);
    return code | 0;
  }

  wantsTable(name: string): boolean {
    return this.filter === undefined || E.toBoolean(this.callBack(this.filter, [name], null));
  }

  resolve(conflict: i32): i32 {
    if (this.onConflict === undefined) return ABORT;
    const how = this.callBack(this.onConflict, [conflict], null);
    return isInt32(how) ? how | 0 : -1;
  }

  finished(stmt: Pointer, nanoseconds: number): void {
    if (this.isFinalizing) return;
    const lib = this.connection.lib;
    const expanded = lib.sqlite3_expanded_sql(stmt);
    this.owner.finished.push(new Query(lib.text(expanded || lib.sqlite3_sql(stmt)), nanoseconds));
    lib.free(expanded);
  }

  /** What SQLite says about `db` */
  errorOf(db: Pointer): JSObject {
    const lib = this.connection.lib;
    const code = lib.sqlite3_extended_errcode(db);
    return sqliteError(code, lib.text(lib.sqlite3_errmsg(db)), this.connection.textOf(code));
  }

  errorFor(code: i32): JSObject {
    return sqliteError(code, this.connection.textOf(code), this.connection.textOf(code));
  }

  fail(): never {
    this.rethrow();
    throw this.errorOf(this.connection.db);
  }

  /** For what does not always leave its outcome in the connection */
  expectOk(code: i32): void {
    if (code === Rc.Ok) return;
    if ((this.connection.lib.sqlite3_extended_errcode(this.connection.db) & 255) === (code & 255)) this.fail();
    throw this.errorFor(code);
  }

  bind(stmt: Pointer, i: i32, v: JS): void {
    const result = put(this.connection.lib, stmt, i, v);
    if (result === TOO_LARGE) throw typeErrorWith("ERR_INVALID_ARG_VALUE", "BigInt value is too large to bind.");
    if (result === UNSUPPORTED)
      throw typeErrorWith("ERR_INVALID_ARG_TYPE", "Provided value cannot be bound to SQLite parameter " + i + ".");
    if (result !== Rc.Ok) this.fail();
  }

  finalizing(body: () => void): void {
    const before = this.isFinalizing;
    this.isFinalizing = true;
    try {
      body();
    } finally {
      this.isFinalizing = before;
    }
  }
}

export class DatabaseSync extends Loose {
  /** The last one. It may be closed. */
  private opened: Opened | null = null;
  private busyDepth = 0;
  finished: Query[] = [];
  isPublishing = false;
  loadsExtensions: boolean;
  authorizer: JS = undefined;
  limits: JSObject | null = null;

  constructor(
    shape: E.Shape,
    private readonly location: string,
    readonly options: Options,
  ) {
    super(shape);
    this.loadsExtensions = options.allowsExtensions;
  }

  className(): string {
    return "DatabaseSync";
  }

  get isOpen(): boolean {
    return (this.opened?.connection.handle ?? 0) !== 0;
  }

  get isBusy(): boolean {
    return this.busyDepth > 0;
  }

  expectOpen(): Opened {
    return (this.isOpen ? this.opened : null) ?? wrongState("database is not open");
  }

  open(): void {
    if ((this.opened?.connection.db ?? 0) !== 0) wrongState("database is already open");
    const options = this.options;
    const d = connect(this.location, Open.Uri | (options.isReadOnly ? Open.ReadOnly : Open.ReadWriteCreate), c => new Opened(c, this));
    if (d instanceof Failure) throw sqliteError(d.code, d.message, d.text);
    using(d, () => {
      const { lib, db } = d.connection;
      lib.sqlite3_extended_result_codes(db, 0);
      lib.configure(db, Setting.QuotedInQueries, options.takesDoubleQuotes ? 1 : 0);
      lib.configure(db, Setting.QuotedInSchema, options.takesDoubleQuotes ? 1 : 0);
      lib.configure(db, Setting.ForeignKeys, options.checksForeignKeys ? 1 : 0);
      lib.configure(db, Setting.Defensive, options.isDefensive ? 1 : 0);
      for (const [id, limit] of options.limits.entries()) if (limit >= 0) lib.sqlite3_limit(db, id | 0, limit);
      lib.sqlite3_busy_timeout(db, options.timeout);
    });
    this.opened = d;
  }

  /** Once nothing is under way */
  close(): void {
    const d = this.expectOpen();
    d.connection.isClosed = true;
    if (!this.isBusy) this.finishClosing(d);
    d.rethrow();
  }

  private finishClosing(d: Opened): void {
    this.busyDepth++;
    try {
      using(d, () => d.finalizing(() => void d.connection.close(true, true)));
    } finally {
      this.busyDepth--;
      d.dropCallbacks();
    }
  }

  private enter(d: Opened, isFirst: boolean): void {
    const c = d.connection;
    if (isFirst) c.forgetRecordings();
    c.isInCallback = true;
    if (isFirst && c.hasOrphans) d.finalizing(() => d.finalizeOrphans());
    const isTraced = hooks.has("sqlite.db.query");
    if (isTraced === d.isTraced || c.isClosed) return;
    d.isTraced = isTraced;
    c.lib.watchQueries(c.db, isTraced ? 1 : 0);
  }

  private publish(on: Runner | null): void {
    const [wasPublishing, wasStepping] = [this.isPublishing, on?.isStepping === true];
    this.isPublishing = true;
    if (on !== null) on.isStepping = true;
    for (const query of this.finished.splice(0)) {
      const hook = hooks.get("sqlite.db.query");
      if (hook === undefined) break;
      E.attempt(
        () => void E.call3(hook, undefined, query.sql, this, query.nanoseconds),
        thrown => E.host.report(thrown),
      );
    }
    this.isPublishing = wasPublishing;
    if (on !== null) on.isStepping = wasStepping;
  }

  private leave(d: Opened | null, on: Runner | null, earlier: int): void {
    const isLast = --this.busyDepth === 0;
    try {
      if (!isLast || d === null) return;
      d.connection.isInCallback = false;
      if (d.connection.isClosed && d.connection.db !== 0) this.finishClosing(d);
    } finally {
      if (this.finished.length > (isLast ? 0 : earlier)) this.publish(on);
      if (on !== null) on.busyDepth--;
    }
  }

  /** What `body` calls may close it, but it does not go until `body` is done. It may be closed to begin with. */
  busy<T>(on: Runner | null, body: () => T): T {
    const d = (this.opened?.connection.db ?? 0) === 0 ? null : this.opened;
    const earlier = this.finished.length;
    if (on !== null) on.busyDepth++;
    const isFirst = ++this.busyDepth === 1;
    try {
      return d === null ? body() : using<T>(d, () => (this.enter(d, isFirst), body()));
    } finally {
      this.leave(d, on, earlier);
    }
  }

  /** For what calls no script */
  with<T>(body: (d: Opened, lib: Self, db: Pointer) => T): T {
    const d = this.expectOpen();
    return using<T>(d, () => body(d, d.connection.lib, d.connection.db));
  }
}
