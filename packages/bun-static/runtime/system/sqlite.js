// What src/js/bun/sqlite.ts gets from JSSQLStatement.cpp, over StaticDatabases.cpp. The checks come in the same order.
// A connection cannot move to the engine, so nothing is left to that.
// Bun.SQL uses the engine's classes. So does a program that has it and may change their methods.
// Spelled: ^(?=[^]*?bun:sqlite)(?!(?=[^]*?\b(Database|Statement)\d*\.prototype\b)[^]*?(\bBun\.(SQL|sql)\b|\b(SQL|sql)\b.{0,200}\} = (globalThis\.)?Bun\b))

const { releaseWith } = require("./finalizers");

const [SAFE_INTEGERS, STRICT, OWNED] = [2, 4, 8];
const [PERSISTENT, MAX_PREPARE_FLAGS] = [1, 7];
/** As in rows.h. */
const [WITH_BIGINTS, AS_BYTES, WITHOUT_HUGE, AS_LIST, ONE_ROW] = [1, 2, 4, 8, 16];
/** As in Databases.h. */
const CURRENT_CALL = -1;
/** Why StaticDatabases.cpp calls back. */
const [BIND, CHANGE, FUNCTION, START, STEP, INVERSE, RESULT, END] = [0, 1, 2, 3, 4, 5, 6, 7];
/** In place of a number of changes. */
const [NO_STATEMENT, HAS_PARAMETERS] = [-2, -3];
/** About what SQLite has allocated after a first query. */
const CONNECTION_SIZE = 128 << 10;
const PIECE = 1 << 20;

const { create, defineProperty, getPrototypeOf, hasOwn } = Object;
const define = (o, key, value) =>
  defineProperty(o, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });

function sqliteError({ 0: message, 1: code, 2: errno, 3: byteOffset } = $sys.sqliteFailure()) {
  const error = new Error(message);
  const fix = (key, value) => defineProperty(error, key, { __proto__: null, value, enumerable: true });
  defineProperty(error, "name", { __proto__: null, value: "SQLiteError", writable: true, configurable: true });
  if (code) fix("code", code);
  return (fix("errno", errno), fix("byteOffset", byteOffset));
}
function checked(result) {
  if (result < 0) throw sqliteError();
  return result;
}
function withoutNul(name, value) {
  const text = `${value}`;
  if (text.includes("\0")) throw $ERR_INVALID_ARG_VALUE(name, value, "must be a string without null bytes");
  return text;
}

// Values

/** Copies a view or a buffer, which may be the engine's, to the memory of SQLite. */
function stage(x) {
  const bytes =
    $hugeBytes(x) ?? (ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x));
  const { length } = bytes;
  if (length >= 2 ** 31) throw sqliteError(["string or blob too big", "SQLITE_TOOBIG", 18, -1]);
  if (!$sys.sqliteStage(length)) throw new Error("Failed to allocate memory");
  for (let at = 0; at < length; at += PIECE) $sys.sqliteCopy($readableBytes(bytes.subarray(at, at + PIECE)), at, true);
}
/** The other way. */
function unstage(bytes) {
  if (!$prelude.isHost(bytes)) $sys.sqliteCopy(bytes, 0, false);
  else
    for (let at = 0, room = new Uint8Array(PIECE); at < bytes.length; at += PIECE) {
      const piece = room.subarray(0, bytes.length - at);
      ($sys.sqliteCopy(piece, at, false), bytes.set(piece, at));
    }
  return ($sys.sqliteUnstage(), bytes);
}

const valuesOf = (id, how) => $sys.sqliteValues(id, how) ?? hugeValuesOf(id, how);
function hugeValuesOf(id, how) {
  const values = $sys.sqliteValues(id, how | WITHOUT_HUGE);
  for (let n = 0; n < values.length; n++) {
    if (values[n] !== undefined) continue;
    const size = $sys.sqliteStageColumn(id, n, how & AS_BYTES);
    if (size < 0) throw new RangeError("Out of memory");
    values[n] = unstage(new Uint8Array(size));
  }
  return values;
}

/** To a parameter, or as the result of a function. Returns false if SQLite has no such type. */
function give(to, index, value, isSafe) {
  const isTaken = $sys.sqliteBind(to.id, index, value) ?? giveUnusual(to, index, value, isSafe);
  if (isTaken === false) throw sqliteError();
  return !!isTaken;
}
function giveUnusual(to, index, value, isSafe) {
  if (typeof value === "string") throw new RangeError("Out of memory");
  if (typeof value === "bigint") {
    if (!isSafe) return $sys.sqliteBind(to.id, index, BigInt.asIntN(64, value));
    if (to !== RESULT_OF_CALL) $sys.sqliteUnbind(to.id);
    throw new RangeError(`BigInt value '${value}' is out of range`);
  }
  let bytes = $prelude.isHost(value) ? undefined : require("./interfaces").bytesIn(value);
  if (!bytes) {
    if (!ArrayBuffer.isView(value) && !$hugeBytes(value) && !require("node:util/types").isAnyArrayBuffer(value)) return;
    if (!(value.buffer ?? value).detached && value.byteLength)
      return (stage(value), $sys.sqliteBindStaged(to.id, index));
    bytes = new Uint8Array();
  }
  return $sys.sqliteBind(to.id, index, bytes);
}
const RESULT_OF_CALL = { id: CURRENT_CALL };

const BUILTIN_TESTS = `isArrayBufferView isAnyArrayBuffer isDate isMap isSet isWeakMap isWeakSet isPromise isRegExp
  isNativeError isStringObject isNumberObject isBooleanObject isGeneratorObject isMapIterator isSetIterator
  isModuleNamespaceObject`.split(/\s+/);
const ITERATORS = ["Array Iterator", "String Iterator", "RegExp String Iterator", "Iterator Helper"];
/** The prototypes of objects that have passed all of those. */
const ordinary = new WeakSet();
let lastOrdinary = Object.prototype;
/** A Date or a Map is a value, though one that cannot be bound. */
function holdsNamedParameters(x) {
  if (!$isObject(x) || ArrayBuffer.isView(x) || $hugeBytes(x)) return false;
  if (isProxy(x)) return true;
  const prototype = getPrototypeOf(x);
  if (prototype === Object.prototype) return true;
  if (ordinary.has(prototype)) return ((lastOrdinary = prototype), true);
  if (!prototype && typeof x === "object" && !$prelude.isNative(x) && !(Symbol.toStringTag in x))
    return $prelude.sizeOfBuffer(x) === undefined;
  const types = require("node:util/types");
  if (typeof x === "function" || BUILTIN_TESTS.some(name => types[name](x))) return false;
  if ($prelude.isNative(x) && prototype && Symbol.toStringTag in prototype) return false;
  if (prototype && ITERATORS.includes(Object.getOwnPropertyDescriptor(prototype, Symbol.toStringTag)?.value))
    return false;
  if (prototype) ordinary.add(prototype);
  return true;
}
const isProxy = o => ($prelude.isHost(o) ? require("node:util/types").isProxy(o) : !!$prelude.partsOfProxy(o));
const isList = x => Array.isArray(x) && !isProxy(x);
const MISSING = Symbol();
const ownValue = (o, key) => ((typeof key === "number" && isProxy(o)) || hasOwn(o, key) ? o[key] : MISSING);
const ownElement = (list, n) => (hasOwn(list, n) ? list[n] : undefined);

/** A statement of SQLite. Since its finalizer has it, it refers to nothing of the program's. */
class Prepared {
  #id;
  /** For each parameter, its name with and without the sign. The latter may be an index. */
  #names;
  /** The same as rows.h takes them. */
  #keys;
  wasClosed = false;
  finalizer;
  constructor(connection, id, flags) {
    this.#id = id;
    this.connection = connection;
    this.isStrict = !!(flags & STRICT);
    this.isOwned = !!(flags & OWNED);
    this.how = flags & SAFE_INTEGERS ? WITH_BIGINTS : 0;
    this.parameterCount = $sys.sqliteParameterCount(id);
  }
  /** Any getter of the program's may have finalized it. */
  get id() {
    if (!this.#id) throw new Error(this.wasClosed ? "Database has closed" : "Statement has finalized");
    return this.#id;
  }
  get isFinalized() {
    return !this.#id;
  }
  get hasLock() {
    return !this.connection.isCalling && $sys.sqliteIsOnRow(this.#id);
  }
  /** Returns the id, for the caller to finalize. */
  take() {
    const id = this.#id;
    this.#id = 0;
    this.finalizer?.cancel();
    this.connection.statements.delete(this);
    return id;
  }
  release() {
    const { connection } = this;
    const id = this.take();
    if (connection.isCalling) return void connection.orphans.add(id);
    // Its commit may change the tables of a full-text index, which the hook is to hear of.
    if (connection.hasHadHook && $sys.sqliteIsOnRow(id) && !$sys.sqliteIsReadOnly(id)) connection.orphans.add(id);
    else $sys.sqliteFinalize(id);
    connection.closeIfDrained();
  }

  /** Takes the arguments of a call, whose first may be a list or an object with all values. */
  bind(given, isLenient) {
    if (!$sys.sqliteBindAll(this.id, given, this.#keys, this.isStrict, lastOrdinary)) this.#bindAny(given, isLenient);
  }
  #bindAny(given, isLenient) {
    let values = isList(given) ? given : undefined;
    // Those of the last call stay.
    if (values?.length === 0) return;
    const first = values ? ownElement(values, 0) : given;
    if (values && isList(first)) values = first;
    else if (holdsNamedParameters(first)) return this.#bindNamed(first);
    else if (!values) throw new TypeError("Expected object or array");

    $sys.sqliteUnbind(this.id);
    const { length } = values;
    if (length && length !== this.parameterCount) {
      if (isLenient && values === given) return;
      throw new Error(`SQLite query expected ${this.parameterCount} values, received ${length}`);
    }
    for (let n = 0; n < length; n++) this.#bindAt(n, ownElement(values, n));
  }
  #bindAt(n, value) {
    if (!give(this, n + 1, value, this.how))
      throw new TypeError("Binding expected string, TypedArray, boolean, number, bigint or null");
  }
  #nameAt(n) {
    const name = $sys.sqliteParameterName(this.id, n + 1);
    if (!name || name[0] === "?") return { name, key: n };
    const key = name.slice(1);
    const index = key >>> 0;
    return { name, key: `${index}` === key && index < 2 ** 32 - 1 ? index : key };
  }
  #bindNamed(o) {
    $sys.sqliteUnbind(this.id);
    const names = (this.#names ??= Array.from({ length: this.parameterCount }, (_, n) => this.#nameAt(n)));
    const { isStrict } = this;
    if (this.finalizer)
      this.#keys ??= names.flatMap(({ name, key }) => (isStrict ? [key, name || key] : [name || key, key]));
    for (let n = 0; n < names.length; n++) {
      const { name, key } = names[n];
      let value = ownValue(o, isStrict || !name ? key : name);
      if (value === MISSING && name && this.id) value = ownValue(o, isStrict ? name : key);
      if (value !== MISSING) this.#bindAt(n, value);
      else if (this.id && isStrict) {
        const hasNumbers = names.some(other => other.name && typeof other.key === "number");
        throw new Error(`Missing parameter "${!name ? `?${n + 1}` : hasNumbers ? name : key}"`);
      }
    }
  }
}
/** That of db.run(), which StaticDatabases.cpp finalizes. */
class Transient extends Prepared {
  get id() {
    return (this.connection.open(), super.id);
  }
}

let connections = 0;
/** As VersionSqlite3. Its finalizer has this too. */
class Connection {
  number = connections++;
  /** The program has closed it. It keeps its id until the last statement of db.prepare() is finalized. */
  isClosed = false;
  statements = new Set();
  /** The ids of statements that nothing has any more. The next call finalizes them. */
  orphans = new Set();
  /** It has had a function or a hook. Without one, it is never calling and has no orphans. */
  canCall = false;
  hasHadHook = false;
  /** Bun.SQL is asking the program for the names of columns, while a statement is on a row. */
  isRenaming = false;
  finalizer;
  constructor(id) {
    this.id = id;
  }
  /** SQLite is calling a function of the program's. */
  get isCalling() {
    return this.canCall && (this.isRenaming || $sys.sqliteIsCalling(this.id));
  }
  get hasLock() {
    return !this.isCalling && $sys.sqliteIsInTransaction(this.id);
  }
  open(complaint = "Database has closed", C = Error) {
    if (this.isClosed) throw new C(complaint);
    return this.id;
  }
  /** Without a way to call back, the program's functions fail. */
  finalizeOrphans(callBack) {
    for (const id of this.orphans) {
      this.orphans.delete(id);
      callBack ? $sys.callingFromSQL(callBack, $sys.sqliteFinalize, id, 0, 0) : $sys.sqliteFinalize(id);
    }
  }
  close(isForced, callBack) {
    for (const prepared of this.statements)
      if (isForced || prepared.isOwned) ((prepared.wasClosed = true), this.orphans.add(prepared.take()));
    try {
      this.finalizeOrphans(callBack);
    } finally {
      this.finalizeOrphans();
      this.isClosed = true;
      this.closeIfDrained();
    }
  }
  closeIfDrained() {
    if (!this.isClosed || !this.id || this.statements.size) return;
    this.finalizeOrphans();
    $sys.sqliteClose(this.id);
    this.id = 0;
    this.finalizer.cancel();
  }
  release() {
    this.close(true);
  }
}

/** What a Database has, and each of its statements: the connection, and what that calls. */
class Handle {
  /** By their numbers, and those by name and number of parameters. */
  #functions;
  #numbers;
  #accumulators;
  /** By the operation. */
  hooks = { __proto__: null };
  database;
  hasExactRowids = false;
  constructor(id, bytes) {
    this.connection = new Connection(id);
    this.connection.finalizer = releaseWith(this, this.connection, CONNECTION_SIZE + bytes);
  }
  /** The connection, for a new call. */
  enter() {
    const { connection } = this;
    if (!connection.canCall) return connection;
    if (connection.isCalling) throw new TypeError("This database connection is busy executing a query");
    while (connection.orphans.size)
      try {
        (connection.finalizeOrphans(this.callBack), connection.closeIfDrained());
      } catch (error) {
        // It has nothing to do with this call.
        $prelude.report(error);
      }
    return connection;
  }
  define(name, count, flags, f) {
    const id = this.connection.open();
    const key = `${count} ${name.toWellFormed().replace(/[A-Z]+/g, letters => letters.toLowerCase())}`;
    const number = (this.#numbers ??= new Map()).get(key) ?? this.#numbers.size;
    checked($sys.sqliteDefine(id, name, count, flags, number, !!f.step, !!f.inverse));
    this.connection.canCall = true;
    this.#numbers.set(key, number);
    (this.#functions ??= [])[number] = f;
    this.#accumulators ??= [undefined];
  }
  dropCallbacks() {
    this.#functions = this.#accumulators = this.database = undefined;
    this.hooks = { __proto__: null };
  }
  callBack = (occasion, subject, at) => {
    if (occasion === CHANGE) return this.#reportChange(this.hooks[subject]);
    const accumulators = this.#accumulators;
    if (occasion === END) return (accumulators[at] = undefined);
    const f = this.#functions[subject];
    const { how, first } = f;
    let value;
    if (occasion === FUNCTION) value = first.apply(undefined, valuesOf(CURRENT_CALL, how));
    else if (occasion === STEP || occasion === INVERSE) {
      const next = occasion === STEP ? f.step : f.inverse;
      const args = valuesOf(CURRENT_CALL, how);
      value = args.length === 1 ? next(accumulators[at], args[0]) : next(accumulators[at], ...args);
      return void (value === undefined || (accumulators[at] = value));
    } else if (occasion === START) return void (accumulators[at] = typeof first === "function" ? first() : first);
    else if (occasion === RESULT) value = f.result ? f.result.call(undefined, accumulators[at]) : accumulators[at];
    if (!$sys.sqliteBind(CURRENT_CALL, 0, value) && !give(RESULT_OF_CALL, 0, value, how))
      throw new TypeError(`User-defined function ${f.name}() returned an invalid value`);
  };
  #reportChange(hook) {
    const { database } = this;
    try {
      hook?.call(database, database, ...valuesOf(CURRENT_CALL, this.hasExactRowids ? WITH_BIGINTS : 0));
    } catch (error) {
      // SQLite goes on with the statement.
      $prelude.report(error);
    }
  }
}

/** Where sqlite.ts finds the outcome of a run. */
const CHANGES = [0, 0];
function noteChanges(count, isSafe) {
  if (count < 0) throw sqliteError();
  CHANGES[0] = count;
  CHANGES[1] = isSafe ? BigInt($sys.sqliteLastRowid(true)) : $sys.sqliteLastRowid(false);
}
/** It does not look at the prototype of new.target. */
class Derived extends Object {
  constructor() {
    return {};
  }
}
function prototypeOfClass(C) {
  if (!$isObject(C)) throw new TypeError("Expected class to be a constructor or undefined");
  try {
    Reflect.construct(Derived, [], C);
  } catch {
    throw new TypeError("Expected a constructor");
  }
  if (!("prototype" in C)) throw new TypeError("Expected constructor to have a prototype");
  const { prototype } = C;
  if (!$isObject(prototype)) throw new TypeError("Expected a constructor prototype to be an object");
  return prototype;
}
const PLAIN = {};
const TYPES = { __proto__: null, bigint: "INTEGER", number: "FLOAT", string: "TEXT", object: "BLOB" };

/** The program sees it as statement.native. */
class SQLStatement {
  #handle;
  #prepared;
  /** It has to be reset before it runs again. */
  #isOnRow = false;
  /** For rows.h. */
  #names = [];
  /** An object with the prototype of the rows. */
  #model = PLAIN;
  #transform;
  constructor(handle, prepared) {
    this.#handle = handle;
    this.#prepared = prepared;
    handle.connection.statements.add(prepared);
    prepared.finalizer = releaseWith(this, prepared, $sys.sqliteStatementSize(prepared.id));
  }
  static #only(o) {
    if (typeof o !== "object" || o === null || !(#handle in o)) throw new Error("Expected SQLStatement");
    return o;
  }
  /** Returns its id, if it can be used now. */
  #enter() {
    const { id } = this.#prepared;
    return (this.#handle.enter(), id);
  }
  #start(values) {
    const id = this.#enter();
    if (this.#isOnRow) this.#reset(id);
    if (values !== undefined) this.#prepared.bind(values, false);
    return id;
  }
  #reset(id) {
    this.#isOnRow = false;
    checked($sys.callingFromSQL(this.#handle.callBack, $sys.sqliteReset, id, 0, 0));
  }
  /** Returns the next row or null, or adds all of them to a list. */
  #read(id, how, rows) {
    how |= this.#prepared.how;
    for (;;) {
      this.#isOnRow = true;
      let row = $sys.sqliteRows(this.#handle.callBack, id, how, this.#names, this.#model, rows);
      if (row === false) throw sqliteError();
      if (row === undefined) row = this.#unusualRow(id, how);
      if (row === null || how >= ONE_ROW) this.#isOnRow = false;
      if (row === null || rows === undefined) return rows ?? row;
      define(rows, rows.length, row);
    }
  }
  #unusualRow(id, how) {
    let values;
    try {
      values = valuesOf(id, how);
    } finally {
      // A write that stayed on its row would be committed by whatever comes next.
      if (!values || how & ONE_ROW) this.#reset(id);
    }
    if (how & AS_LIST) return values;
    const row = create(getPrototypeOf(this.#model));
    const keys = this.#transform ? this.#names : $sys.sqliteColumns(id, false);
    return (keys.forEach((key, n) => define(row, key, values[n])), row);
  }
  #readRenamed(id, transform) {
    const values = this.#read(id, AS_LIST, undefined);
    if (!values) return [];
    const [{ connection }, names] = [this.#handle, $sys.sqliteColumns(id, false)];
    connection.canCall = connection.isRenaming = true;
    try {
      for (let n = 0; n < names.length; n++) names[n] = `${transform(names[n])}`;
    } finally {
      connection.isRenaming = false;
    }
    const first = {};
    (this.#names = names).forEach((key, n) => define(first, key, values[n]));
    return this.#read(id, 0, [first]);
  }

  // These two are for Bun.SQL, which runs a statement only once.
  static setColumnNameTransform(statement, transform) {
    statement.#enter();
    if (transform != null && typeof transform !== "function") throw new TypeError("Expected a function or null");
    statement.#transform = transform;
  }
  /** Runs the rest of the text that it was prepared from. Returns how many rows that has changed, unless there is no rest. */
  static runTail(statement, sql) {
    const id = statement.#enter();
    const { callBack, connection } = statement.#handle;
    const count = $sys.callingFromSQL(callBack, $sys.sqliteRunTail, connection.id, sql, id);
    if (count === HAS_PARAMETERS) throw new Error("Only the first statement of a SQLite query can have parameters");
    return count === NO_STATEMENT ? undefined : checked(count);
  }

  run(_, values = undefined) {
    const id = SQLStatement.#only(this).#start(values);
    const count = $sys.callingFromSQL(this.#handle.callBack, $sys.sqliteRun, id, 0, 0);
    // This also keeps it from being collected until now.
    this.#isOnRow = false;
    noteChanges(count, this.#prepared.how);
  }
  get(values) {
    return SQLStatement.#only(this).#read(this.#start(values), ONE_ROW, undefined);
  }
  all(values) {
    const id = SQLStatement.#only(this).#start(values);
    return this.#transform ? this.#readRenamed(id, this.#transform) : this.#read(id, 0, []);
  }
  iterate(values) {
    return SQLStatement.#only(this).#read(this.#start(values), 0, undefined);
  }
  iterateNext(run) {
    const id = SQLStatement.#only(this).#enter();
    if (run === $sys.sqliteRunCount(id) && $sys.sqliteIsOnRow(id)) return this.#read(id, 0, undefined);
    throw new Error(
      "This iterator was invalidated: its statement was run again. Use db.prepare() to get a statement with a cursor of its own.",
    );
  }
  iterateEnd(run) {
    if (SQLStatement.#only(this).#prepared.isFinalized) return;
    const id = this.#enter();
    if (run === $sys.sqliteRunCount(id)) this.#reset(id);
  }
  get runCount() {
    return $sys.sqliteRunCount(SQLStatement.#only(this).#enter());
  }
  as(C) {
    SQLStatement.#only(this).#handle.enter();
    this.#model = C === undefined || C === Object ? PLAIN : create(prototypeOfClass(C));
  }
  values(values) {
    return SQLStatement.#only(this).#read(this.#start(values), AS_LIST, []);
  }
  raw(values) {
    return SQLStatement.#only(this).#read(this.#start(values), AS_LIST | AS_BYTES, []);
  }
  finalize() {
    if (SQLStatement.#only(this).#prepared.isFinalized) return;
    const connection = this.#handle.enter();
    try {
      $sys.callingFromSQL(this.#handle.callBack, $sys.sqliteFinalize, this.#prepared.take(), 0, 0);
    } finally {
      connection.closeIfDrained();
    }
  }
  toString() {
    const prepared = SQLStatement.#only(this).#prepared;
    return prepared.isFinalized ? "" : $sys.sqliteExpand(prepared.id);
  }
  get columns() {
    return $sys.sqliteColumns(SQLStatement.#only(this).#enter(), false);
  }
  get columnsCount() {
    return $sys.sqliteColumnCount(SQLStatement.#only(this).#enter());
  }
  get paramsCount() {
    return (SQLStatement.#only(this).#enter(), this.#prepared.parameterCount);
  }
  get isFinalized() {
    return SQLStatement.#only(this).#prepared.isFinalized;
  }
  get readonly() {
    return $sys.sqliteIsReadOnly(SQLStatement.#only(this).#enter());
  }
  /** Those of the first row. */
  get columnTypes() {
    const id = SQLStatement.#only(this).#enter();
    if (!$sys.sqliteIsReadOnly(id))
      throw new Error("columnTypes is not available for non-read-only statements (INSERT, UPDATE, DELETE, etc.)");
    const values = this.#read(this.#start(), AS_LIST | WITH_BIGINTS | ONE_ROW, undefined);
    return $sys.sqliteColumns(id, true).map((_, n) => (values?.[n] == null ? "NULL" : TYPES[typeof values[n]]));
  }
  get declaredTypes() {
    return $sys.sqliteColumns(SQLStatement.#only(this).#enter(), true).map(type => type ?? null);
  }
  get safeIntegers() {
    return (SQLStatement.#only(this).#enter(), !!this.#prepared.how);
  }
  set safeIntegers(isSafe) {
    SQLStatement.#only(this).#enter();
    this.#prepared.how = isSafe ? WITH_BIGINTS : 0;
  }
}
delete SQLStatement.prototype.constructor;
for (const key of Object.getOwnPropertyNames(SQLStatement.prototype))
  defineProperty(SQLStatement.prototype, key, { __proto__: null, enumerable: true });

const ON_CLOSED = "Can't do this on a closed database";
const SQL = {
  open(path, flags) {
    return new Handle(checked($sys.sqliteOpen(withoutNul("filename", path), flags | 0)), 0);
  },
  close(handle, isForced) {
    const connection = handle.enter();
    if (!connection.id || (connection.isClosed && !isForced)) return;
    connection.close(isForced, handle.callBack);
    if (!connection.id) handle.dropCallbacks();
  },
  prepare(handle, sql, values, given, flags) {
    const connection = handle.enter();
    if (typeof sql !== "string") throw new Error("Expected SQL string");
    const database = connection.open("Cannot use a closed database", RangeError);
    const prepareFlags = typeof given === "number" ? given >>> 0 : PERSISTENT;
    if (sql && prepareFlags > MAX_PREPARE_FLAGS) throw new RangeError("Invalid prepare flags");
    const id = checked($sys.callingFromSQL(handle.callBack, $sys.sqlitePrepare, database, sql, prepareFlags));
    if (!id) throw new RangeError("Invalid SQL statement");
    const prepared = new Prepared(connection, id, flags);
    const statement = new SQLStatement(handle, prepared);
    try {
      if (values !== undefined) prepared.bind(values, true);
    } catch (error) {
      // It would keep the file open after db.close().
      if (!prepared.isFinalized) prepared.release();
      throw error;
    }
    return statement;
  },
  run(handle, flags, _, sql, values) {
    const connection = handle.enter();
    const database = connection.open();
    if (typeof sql !== "string") throw new Error("Expected SQL string");
    if (!sql) throw new Error("SQL string mustn't be blank");
    const callBack = (occasion, subject, at) =>
      occasion === BIND
        ? new Transient(connection, subject, flags).bind(values, false)
        : handle.callBack(occasion, subject, at);
    const count = $sys.callingFromSQL(callBack, $sys.sqliteRunText, database, sql, values.length);
    if (count < -1) throw new Error("Query contained no valid SQL statement; likely empty query.");
    noteChanges(count, flags & SAFE_INTEGERS);
  },
  isInTransaction: handle => $sys.sqliteIsInTransaction(handle.enter().open()),
  loadExtension(handle, path, entry) {
    const connection = handle.enter();
    if (typeof path !== "string") throw new TypeError("Expected string");
    withoutNul("extension", path);
    entry = typeof entry === "string" ? withoutNul("entryPoint", entry) : "";
    if ($sys.sqliteLoadExtension(connection.open(ON_CLOSED), path, entry) < 0) throw new Error($sys.sqliteFailure()[0]);
  },
  /** Only macOS loads a library. */
  setCustomSQLite(path) {
    if (typeof path !== "string") throw new Error("Expected SQLite path");
    return (withoutNul("path", path), false);
  },
  serialize(handle, given) {
    handle.enter();
    const name = withoutNul("name", given);
    if (!name) throw new Error("Expected attached database name");
    // This also keeps it from being collected while the name is converted.
    const size = $sys.sqliteSerialize(handle.enter().open(ON_CLOSED), name);
    if (size < 0) throw new Error("Out of memory");
    return unstage(Buffer.allocUnsafeSlow(size));
  },
  deserialize(view, flags) {
    if (view.buffer.detached) throw new Error("TypedArray is detached");
    const { byteLength } = view;
    if (!byteLength) throw new Error("ArrayBuffer must not be empty");
    const id = (stage(view), $sys.sqliteOpenImage(flags));
    if (id > 0) return new Handle(id, byteLength);
    const { 0: message, 1: code } = $sys.sqliteFailure();
    throw new Error(code === "SQLITE_ERROR" ? "unable to deserialize database" : message);
  },
  fcntl(handle, name, operation, operand) {
    const connection = handle.enter();
    if (typeof operation !== "number") throw new Error("Expected number");
    if (connection.isClosed) return;
    name = typeof name === "string" ? withoutNul("zDbName", name) : undefined;
    const control = x => checked($sys.sqliteControlFile(connection.open(), name, operation | 0, operand != null, x));
    if (operand == null || typeof operand === "number") return control(operand | 0);
    if (!ArrayBuffer.isView(operand)) throw new Error("Expected result to be a number, null or a TypedArray");
    if (operand.buffer.detached) throw new Error("TypedArray is detached");
    const bytes = $readableBytes(operand);
    if (bytes.length < 8) throw new Error("TypedArray must be at least 8 bytes");
    const status = control(bytes);
    if ($prelude.isHost(operand)) new Uint8Array(operand.buffer, operand.byteOffset).set(bytes);
    return status;
  },
  handleNumber: handle => handle.enter().number,
  /** "first" is a scalar function, or what an aggregate starts with. */
  defineFunction(handle, name, count, flags, isSafe, first, step, inverse, result) {
    handle.enter();
    if (!Object.is(count | 0, count)) throw new TypeError("Expected a name, two integers and a function");
    const how = isSafe ? WITH_BIGINTS : 0;
    handle.define(withoutNul("name", name), count, flags, { name, how, first, step, inverse, result });
  },
  updateHook: (handle, operation) => (handle.enter(), handle.hooks[operation] ?? null),
  setUpdateHook(handle, operation, hook, database, flags) {
    const connection = handle.enter();
    if (hook != null && typeof hook !== "function") throw new TypeError("Expected a function or null");
    const id = connection.open();
    handle.hooks[operation] = hook;
    const hasHook = Object.values(handle.hooks).some(f => f);
    handle.database = hasHook ? database : undefined;
    handle.hasExactRowids = !!(flags & SAFE_INTEGERS);
    if (hasHook) connection.canCall = connection.hasHadHook = true;
    $sys.sqliteReportChanges(id, hasHook);
  },
};

module.exports = { runTail: SQLStatement.runTail, setColumnNameTransform: SQLStatement.setColumnNameTransform };

$provide("JSSQLStatement.cpp:createJSSQLStatementConstructor", [SQL, CHANGES]);
$provide("node_fs_binding.bind.ts:findEmbeddedFile", path => {
  if (!path.startsWith("/$" + "bunfs")) return;
  try {
    return require("internal/fs/binding").readFileSync(path);
  } catch {}
});
// The engine has a module of its own, for Bun.SQL and for the code that it runs.
$provideLazily("bun:sqlite", () => {
  const exported = require("bun:sqlite");
  for (const name of ["Database", "Statement"]) $standsFor(exported[name], `bun:sqlite.${name}`);
  return exported;
});
