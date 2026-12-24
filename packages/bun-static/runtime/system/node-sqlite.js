// node:sqlite, as NodeSqlite.cpp, over StaticDatabases.cpp. The checks come in the same order.
// A connection cannot move to the engine. A program that may trace its queries, or open it in a Bun.ModuleGraph, gets the engine's module.
// Spelled: ^(?=[^]*?node:sqlite)(?![^]*?(sqlite\.db\.|\bModuleGraph\b))
const { isPromise, isUint8Array } = require("node:util/types");
const { codedError } = require("./errors");
const { releaseWith } = require("./finalizers");

/** As in rows.h. */
const [WITH_BIGINTS, WITHOUT_HUGE, AS_LIST, ONE_ROW, ONLY_EXACT] = [1, 4, 8, 16, 32];
/** As in Databases.h. */
const CURRENT_CALL = -1;
/** Why StaticDatabases.cpp calls back. */
const [FUNCTION, START, STEP, INVERSE, END, AUTHORIZE, FILTER, CONFLICT, PROGRESS] = [2, 3, 4, 5, 7, 8, 9, 10, 11];
const [PERSISTENT, DETERMINISTIC, DIRECT_ONLY, ABORT] = [1, 0x800, 0x80000, 2];
/** About what SQLite has allocated after a first query. */
const [CONNECTION_SIZE, SESSION_SIZE] = [128 << 10, 4 << 10];
const PIECE = 1 << 20;
// prettier-ignore
const LIMITS = ["length", "sqlLength", "column", "exprDepth", "compoundSelect", "vdbeOp", "functionArg", "attach", "likePatternLength", "variableNumber", "triggerDepth"];
const { create, defineProperty, keys } = Object;
const { apply } = Reflect;
const WITHOUT_PROTOTYPE = create(null);

// Errors

const badState = message => codedError(Error, "ERR_INVALID_STATE", message);
const badType = message => codedError(TypeError, "ERR_INVALID_ARG_TYPE", message);
const badValue = message => codedError(TypeError, "ERR_INVALID_ARG_VALUE", message);
const outOfRange = message => codedError(RangeError, "ERR_OUT_OF_RANGE", message);
const define = (o, key, value) =>
  defineProperty(o, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
const errorWithCode = ({ 0: message, 2: code }) =>
  define(codedError(Error, "ERR_SQLITE_ERROR", message), "errcode", code);
const sqliteError = (failure = $sys.sqliteFailure()) => define(errorWithCode(failure), "errstr", failure[4]);
function checked(result) {
  if (result < 0) throw sqliteError();
  return result;
}

const isInt32 = x => typeof x === "number" && (x | 0) === x;
function demand(holds, name, kind) {
  if (!holds) throw badType(`The "${name}" argument must be ${kind}.`);
}
const string = (x, name) => (demand(typeof x === "string", name, "a string"), x);
const boolean = (x, name) => (demand(typeof x === "boolean", name, "a boolean"), x);
const integer = (x, name) => (demand(isInt32(x), name, "an integer"), x);
const callable = (x, name) => (demand(typeof x === "function", name, "a function"), x);
const object = (x, name = "options") => (demand($isObject(x), name, "an object"), x);
function option(options, key, check, otherwise) {
  const x = options?.[key];
  return x === undefined ? otherwise : check(x, "options." + key);
}
const optional = options => (options === undefined ? options : object(options));
const upToNul = text => text.split("\0", 1)[0];

function pathOf(x) {
  if (isUint8Array(x)) {
    const bytes = Buffer.from(x);
    if (!Buffer.from((x = bytes.toString())).equals(bytes))
      throw badValue('The "path" argument must be a Uint8Array containing a valid UTF-8 byte sequence.');
  } else if ($isObject(x)) {
    const { href, protocol } = x;
    if (
      typeof href === "string" &&
      typeof protocol === "string" &&
      (protocol !== "file:" || !(x = href).startsWith("file:"))
    )
      throw codedError(TypeError, "ERR_INVALID_URL_SCHEME", "The URL must be of scheme file:");
  }
  demand(typeof x === "string" && !x.includes("\0"), "path", "a string, Uint8Array, or URL without null bytes");
  return x;
}

// Values

function bytesOf(view) {
  try {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  } catch {
    // It is detached or out of bounds.
    return new Uint8Array();
  }
}
/** Copies a view, which may be the engine's, to the memory of SQLite. */
function stage(view) {
  const bytes = bytesOf(view);
  const { length } = bytes;
  if (length >= 2 ** 31) throw sqliteError(["string or blob too big", , 18, , "string or blob too big"]);
  if (!$sys.sqliteStage(length)) throw codedError(Error, "ERR_MEMORY_ALLOCATION_FAILED", "Failed to allocate memory");
  for (let at = 0; at < length; at += PIECE) $sys.sqliteCopy($readableBytes(bytes.subarray(at, at + PIECE)), at, true);
}
/** The other way. */
function unstage(size) {
  const bytes = new Uint8Array(size);
  if (!$prelude.isHost(bytes)) $sys.sqliteCopy(bytes, 0, false);
  else
    for (let at = 0, room = new Uint8Array(PIECE); at < size; at += PIECE) {
      const piece = room.subarray(0, size - at);
      ($sys.sqliteCopy(piece, at, false), bytes.set(piece, at));
    }
  return ($sys.sqliteUnstage(), bytes);
}

const valuesOf = (id, how) => $sys.sqliteValues(id, how) ?? unusualValuesOf(id, how);
function unusualValuesOf(id, how) {
  const values = $sys.sqliteValues(id, how | WITHOUT_HUGE);
  for (let n = 0; n < values.length; n++) {
    if (values[n] !== undefined) continue;
    const exact = $sys.sqliteValues(id, WITH_BIGINTS | WITHOUT_HUGE)[n];
    if (typeof exact === "bigint")
      throw outOfRange(`Value is too large to be represented as a JavaScript number: ${exact}`);
    const size = $sys.sqliteStageColumn(id, n, false);
    if (size < 0) throw new RangeError("Out of memory");
    values[n] = unstage(size);
  }
  return values;
}

/** To a parameter, or as the result of a function. Returns whether SQLite has taken it, or undefined if it has no such value. */
function give(id, index, x) {
  if (typeof x === "number") return $sys.sqliteBindReal(id, index, x);
  if (x === undefined || typeof x === "boolean") return;
  return $sys.sqliteBind(id, index, x) ?? giveUnusual(id, index, x);
}
function giveUnusual(id, index, x) {
  if (typeof x === "string") throw new RangeError("Out of memory");
  if (ArrayBuffer.isView(x)) return (stage(x), $sys.sqliteBindStaged(id, index));
}
function giveResult(x) {
  if (give(CURRENT_CALL, 0, x ?? null)) return;
  $sys.sqliteRefuseResult(
    typeof x === "bigint"
      ? "BigInt value is too large for SQLite"
      : isPromise(x)
        ? "Asynchronous user-defined functions are not supported"
        : "Returned JavaScript value cannot be converted to a SQLite value",
  );
}

// What SQLite has. Since finalizers have these, they refer to nothing of the program's.

class Connection {
  statements = new Set();
  sessions = new Set();
  /** Statements and sessions that nothing has any more, but that had to wait. */
  orphans = new Set();
  hasAuthorizer = false;
  /** How many calls are under way. */
  depth = 0;
  constructor(owner, id) {
    this.id = id;
    this.finalizer = releaseWith(owner, this, CONNECTION_SIZE);
  }
  get hasLock() {
    return $sys.sqliteIsInTransaction(this.id);
  }
  /** Without a way to call back, the program's functions fail. So they do after one has thrown. */
  finalizeStatements(callBack) {
    try {
      for (const statement of this.statements) statement.end(callBack);
    } finally {
      $evenIfStopped;
      for (const statement of this.statements) statement.end();
    }
  }
  dropSessions() {
    for (const session of this.sessions) ((session.isStale = true), session.forget());
  }
  release(callBack) {
    this.depth++;
    try {
      this.finalizeStatements(callBack);
    } finally {
      $evenIfStopped;
      this.depth--;
      // Some are left if the stack has run out. The next call tries again.
      if (!this.statements.size) {
        (this.dropSessions(), this.finalizer.cancel(), $sys.sqliteClose(this.id));
        this.id = 0;
      }
    }
  }
}

class Prepared {
  constructor(owner, connection, id) {
    this.connection = connection;
    this.id = id;
    this.finalizer = releaseWith(owner, this, $sys.sqliteStatementSize(id));
    connection.statements.add(this);
  }
  get hasLock() {
    return !this.connection.depth && $sys.sqliteIsOnRow(this.id);
  }
  end(callBack) {
    const { id, connection } = this;
    (this.finalizer.cancel(), connection.orphans.delete(this), connection.statements.delete(this));
    this.id = 0;
    $sys.callingFromSQL(callBack, $sys.sqliteFinalize, id, 0, 0);
  }
  release() {
    const { id, connection } = this;
    // Its end is a commit, which may ask the authorizer.
    const mayCall = connection.hasAuthorizer && $sys.sqliteIsOnRow(id) && !$sys.sqliteIsReadOnly(id);
    mayCall ? connection.orphans.add(this) : this.end();
  }
}

class Recorder {
  isStale = false;
  constructor(owner, connection, position) {
    this.connection = connection;
    this.position = position;
    this.finalizer = releaseWith(owner, this, SESSION_SIZE);
    connection.sessions.add(this);
  }
  forget() {
    (this.connection.sessions.delete(this), this.connection.orphans.delete(this), this.finalizer.cancel());
    this.position = undefined;
  }
  end() {
    ($sys.sqliteCloseSession(this.connection.id, this.position), this.forget());
  }
  release() {
    this.connection.depth ? this.connection.orphans.add(this) : this.end();
  }
}

// The states behind the program's objects. Their public members are listed at the end.

/** For a database that has never been open. */
const NO_CONNECTION = { id: 0, depth: 0, orphans: new Set() };
const STATEMENT_OPTIONS = ["readBigInts", "returnArrays", "allowBareNamedParameters", "allowUnknownNamedParameters"];

class Database {
  /** After a call of "close", the connection stays until no other call is under way. */
  isOpen = false;
  connection = NO_CONNECTION;
  #authorizer;
  /** By their numbers, and those by name and number of parameters. */
  #functions = [];
  #numbers = new Map();
  #accumulators = [undefined];
  #limits;
  constructor(path, options) {
    this.path = path;
    this.opensAtOnce = option(options, "open", boolean, true);
    this.isReadOnly = option(options, "readOnly", boolean, false);
    this.hasForeignKeys = option(options, "enableForeignKeyConstraints", boolean, true);
    this.hasQuotedStrings = option(options, "enableDoubleQuotedStringLiterals", boolean, false);
    this.loadsExtensions = this.allowsExtensions = option(options, "allowExtension", boolean, false);
    this.ofStatements = STATEMENT_OPTIONS.map(key => option(options, key, boolean, key === "allowBareNamedParameters"));
    this.isDefensive = option(options, "defensive", boolean, true);
    const limits = option(options, "limits", object);
    this.firstLimits = LIMITS.map(key => {
      const [x, name] = [limits?.[key], "options.limits." + key];
      if (x !== undefined && integer(x, name) < 0) throw outOfRange(`The "${name}" argument must be non-negative.`);
      return x ?? -1;
    });
    this.timeout = option(options, "timeout", integer, 0);
  }

  get id() {
    if (!this.isOpen) throw badState("database is not open");
    return this.connection.id;
  }
  /** Callers count the depth themselves, since the stack may have no room for a call that does. */
  enter() {
    const { connection } = this;
    if (connection.depth === 1 && connection.orphans.size)
      for (const orphan of connection.orphans)
        try {
          orphan.end(this.callBack);
        } catch (error) {
          // It has nothing to do with this call.
          $prelude.report(error);
        }
  }
  leave() {
    const { connection } = this;
    if (connection.depth || this.isOpen || !connection.id) return;
    try {
      connection.release(this.callBack);
    } finally {
      $evenIfStopped;
      if (!connection.id) (this.#numbers.clear(), (this.#functions = []));
    }
  }
  busy(f) {
    const { connection } = this;
    connection.depth++;
    try {
      return (this.enter(), f());
    } finally {
      $evenIfStopped;
      (connection.depth--, this.leave());
    }
  }

  callBack = (occasion, subject, at, b, c, d) => {
    if (occasion === AUTHORIZE) return this.#authorize(subject, at ?? null, b ?? null, c ?? null, d ?? null);
    const accumulators = this.#accumulators;
    if (occasion === END) return (accumulators[at] = undefined);
    const { how, first, step, inverse, result } = this.#functions[subject];
    if (occasion === FUNCTION) giveResult(apply(first, undefined, valuesOf(CURRENT_CALL, how)));
    else if (occasion === START) accumulators[at] = typeof first === "function" ? apply(first, null, []) : first;
    else if (occasion === STEP || occasion === INVERSE)
      accumulators[at] = (occasion === STEP ? step : inverse)(accumulators[at], ...valuesOf(CURRENT_CALL, how));
    else giveResult(result ? apply(result, null, [accumulators[at]]) : accumulators[at]);
  };
  #authorize(...args) {
    const code = this.#authorizer ? apply(this.#authorizer, undefined, args) : 0;
    if (!isInt32(code)) throw new TypeError("Authorizer callback must return an integer authorization code");
    if (code < 0 || code > 2) throw new RangeError("Authorizer callback returned a invalid authorization code");
    return code;
  }

  open() {
    this.leave();
    if (this.connection.id) throw badState("database is already open");
    const { path, isReadOnly, hasQuotedStrings, hasForeignKeys, timeout } = this;
    const id = checked($sys.sqliteOpenForNode(path, isReadOnly, hasQuotedStrings, hasForeignKeys, timeout));
    $sys.sqliteBeDefensive(id, this.isDefensive);
    this.firstLimits.forEach((limit, n) => limit < 0 || $sys.sqliteLimit(id, n, limit));
    if (this.allowsExtensions) $sys.sqliteAllowExtensions(id, true);
    this.connection = new Connection(this, id);
    this.isOpen = true;
  }
  close() {
    this.id;
    this.isOpen = false;
    this.leave();
  }
  dispose() {
    if (this.isOpen) this.close();
  }
  exec(sql) {
    this.busy(() => checked($sys.callingFromSQL(this.callBack, $sys.sqliteExecute, this.id, string(sql, "sql"), 0)));
  }
  prepare(sql, options) {
    return this.busy(() => {
      (this.id, string(sql, "sql"));
      let settings = this.ofStatements;
      if (optional(options)) settings = STATEMENT_OPTIONS.map((key, n) => option(options, key, boolean, settings[n]));
      return STATEMENT.wrap(this.compile(sql, 0, settings));
    });
  }
  compile(sql, flags, settings) {
    // SQLite may compile it although the authorizer has thrown.
    let thrown;
    const callBack = (...args) => {
      let answer = NaN;
      try {
        if (!thrown) answer = apply(this.callBack, undefined, args);
      } catch (error) {
        thrown = { error };
      } finally {
        $evenIfStopped;
        if (answer !== answer) thrown ??= { error: "Script execution was terminated" };
        return answer;
      }
    };
    const id = $sys.callingFromSQL(callBack, $sys.sqlitePrepare, this.id, sql, flags);
    if (!thrown) return new Statement(this, checked(id), settings);
    if (id > 0) $sys.sqliteFinalize(id);
    throw thrown.error;
  }
  location(name = "main") {
    return $sys.sqliteLocation(this.id, string(name, "dbName")) || null;
  }
  enableLoadExtension(allow) {
    const { id } = this;
    if (boolean(allow, "allow") && !this.allowsExtensions)
      throw badState("Cannot enable extension loading because it was disabled at database creation.");
    $sys.sqliteAllowExtensions(id, (this.loadsExtensions = allow));
  }
  enableDefensive(active) {
    $sys.sqliteBeDefensive(this.id, boolean(active, "active"));
  }
  loadExtension(path, entry = "") {
    this.busy(() => {
      const { id } = this;
      if (!this.loadsExtensions) throw badState("extension loading is not allowed");
      (string(path, "path"), string(entry, "entryPoint"));
      if ($sys.callingFromSQL(this.callBack, $sys.sqliteLoadExtension, id, path, entry) < 0)
        throw codedError(Error, "ERR_LOAD_SQLITE_EXTENSION", $sys.sqliteFailure()[0]);
    });
  }

  function(name, ...rest) {
    this.id;
    this.busy(() => {
      string(name, "name");
      const [options, first] = rest.length < 2 ? [undefined, rest[0]] : [object(rest[0]), rest[1]];
      const how = option(options, "useBigIntArguments", boolean) ? WITH_BIGINTS : ONLY_EXACT;
      const isVariadic = option(options, "varargs", boolean);
      const flags =
        (option(options, "deterministic", boolean) ? DETERMINISTIC : 0) |
        (option(options, "directOnly", boolean) ? DIRECT_ONLY : 0);
      callable(first, "function");
      this.#define(name, isVariadic ? -1 : first.length | 0, flags, { how, first });
    });
  }
  aggregate(name, options) {
    this.id;
    this.busy(() => {
      string(name, "name");
      const first = object(options).start;
      demand(first !== undefined, "options.start", "a function or a primitive value");
      const step = callable(options.step, "options.step");
      const result = option(options, "result", callable);
      const how = option(options, "useBigIntArguments", boolean) ? WITH_BIGINTS : ONLY_EXACT;
      const isVariadic = option(options, "varargs", boolean);
      const flags = option(options, "directOnly", boolean) ? DIRECT_ONLY : 0;
      const inverse = option(options, "inverse", callable);
      const count = isVariadic ? -1 : Math.max(step.length | 0, inverse?.length | 0, 1) - 1;
      this.#define(name, count, flags, { how, first, step, inverse, result });
    });
  }
  #define(name, count, flags, f) {
    const key = `${count} ${upToNul(name.toWellFormed()).replace(/[A-Z]+/g, letters => letters.toLowerCase())}`;
    const number = this.#numbers.get(key) ?? this.#numbers.size;
    f = { __proto__: null, ...f };
    checked($sys.sqliteDefine(this.id, name, count, flags, number, !!f.step, !!f.inverse));
    this.#numbers.set(key, number);
    this.#functions[number] = f;
  }
  setAuthorizer(f) {
    const { id } = this;
    demand(f === null || typeof f === "function", "callback", "a function or null");
    this.#authorizer = f;
    $sys.sqliteAuthorize(id, (this.connection.hasAuthorizer = !!f));
  }

  createSession(...args) {
    this.id;
    return this.busy(() => {
      const options = args.length ? object(args[0]) : undefined;
      const [table, name] = [option(options, "table", string, ""), option(options, "db", string, "main")];
      return SESSION.wrap(new Session(this, checked($sys.sqliteOpenSession(this.id, name, table))));
    });
  }
  applyChangeset(bytes, options) {
    this.id;
    return this.busy(() => {
      demand(isUint8Array(bytes), "changeset", "a Uint8Array");
      const [onConflict, filter] = [
        option(optional(options), "onConflict", callable),
        option(options, "filter", callable),
      ];
      if (bytes.buffer.detached) throw badValue('The "changeset" argument must not be detached.');
      if (bytes.byteLength >= 2 ** 31) throw outOfRange('The "changeset" argument is too large for SQLite.');
      const { id } = this;
      const callBack = (occasion, subject, ...rest) => {
        if (occasion === FILTER) return !filter || !!apply(filter, null, [subject]);
        if (occasion !== CONFLICT) return this.callBack(occasion, subject, ...rest);
        const answer = onConflict ? apply(onConflict, null, [subject]) : ABORT;
        return isInt32(answer) ? answer : -1;
      };
      const outcome = (stage(bytes), $sys.callingFromSQL(callBack, $sys.sqliteApplyChanges, id, 0, 0));
      if (outcome < 0) throw errorWithCode($sys.sqliteFailure());
      return !!outcome;
    });
  }

  serialize(name = "main") {
    return this.busy(() =>
      unstage(checked($sys.callingFromSQL(this.callBack, $sys.sqliteSerialize, this.id, string(name, "dbName"), 0))),
    );
  }
  deserialize(bytes, options) {
    const { connection } = (this.id, this);
    if (connection.depth) throw badState("cannot deserialize database while a statement is executing");
    function checkSize() {
      if (!bytes.byteLength) throw badValue('The "buffer" argument must not be empty.');
    }
    this.busy(() => {
      (demand(isUint8Array(bytes), "buffer", "a Uint8Array"), checkSize());
      const name = option(optional(options), "dbName", string, "main");
      const { id } = this;
      checkSize();
      // The end of a statement may call a function of the program's.
      const image =
        connection.statements.size && (this.#numbers.size || this.#authorizer) ? new Uint8Array(bytes) : bytes;
      connection.finalizeStatements(this.callBack);
      (stage(image), $sys.countNative(image.byteLength));
      checked($sys.callingFromSQL(this.callBack, $sys.sqliteDeserialize, id, name, 0));
      connection.dropSessions();
    });
  }
  backup(path, ...rest) {
    this.id;
    return this.busy(() => {
      path = pathOf(path);
      const options = rest.length ? object(rest[0]) : undefined;
      const rate = option(options, "rate", integer, 100) || 1;
      const [source, target] = [option(options, "source", string, "main"), option(options, "target", string, "main")];
      const progress = option(options, "progress", callable);
      const { id } = this;
      const callBack = (occasion, totalPages, remainingPages, ...more) =>
        occasion === PROGRESS
          ? void (progress && apply(progress, null, [{ totalPages, remainingPages }]))
          : this.callBack(occasion, totalPages, remainingPages, ...more);
      const names = `${path}\0${upToNul(source)}\0${upToNul(target)}`;
      return (async () => checked($sys.callingFromSQL(callBack, $sys.sqliteBackUp, id, names, rate)))();
    });
  }

  createTagStore(capacity) {
    return (this.id, TAG_STORE.wrap(new TagStore(this, typeof capacity === "number" ? capacity | 0 : 1000)));
  }
  get isTransaction() {
    return $sys.sqliteIsInTransaction(this.id);
  }
  get limits() {
    return (this.#limits ??= limitsOf(this));
  }
}

function limitsOf(database) {
  const target = {};
  for (const key of LIMITS) defineProperty(target, key, { __proto__: null, writable: true, enumerable: true });
  function refresh(key) {
    const n = LIMITS.indexOf(key);
    if (n >= 0) target[key] = $sys.sqliteLimit(database.id, n, -1);
  }
  // The target is what gets printed.
  if (database.isOpen) LIMITS.forEach(refresh);
  return new Proxy(target, {
    __proto__: null,
    get: (_, key, receiver) => (refresh(key), Reflect.get(target, key, receiver)),
    getOwnPropertyDescriptor(_, key) {
      const found = (refresh(key), Reflect.getOwnPropertyDescriptor(target, key));
      return found && { __proto__: null, ...found };
    },
    set(_, key, x, receiver) {
      const n = LIMITS.indexOf(key);
      if (n < 0) return Reflect.set(target, key, x, receiver);
      const { id } = database;
      if (x === Infinity) x = 2 ** 31 - 1;
      if (!isInt32(x)) throw badType("Limit value must be a non-negative integer or Infinity.");
      if (x < 0) throw outOfRange("Limit value must be non-negative.");
      return ($sys.sqliteLimit(id, n, x), refresh(key), true);
    },
  });
}

const [RUN, GET, ALL, ITERATE] = [0, 1, 2, 3];
/** For a text without any statement. */
const NOTHING_PREPARED = { id: 0 };

class Statement {
  /** How many calls of it are under way, and whether SQLite is running it. */
  depth = 0;
  isRunning = false;
  /** It has to be reset before it runs again. */
  #isOnRow = false;
  resets = 0;
  /** For rows.h. */
  #columns = [];
  /** The names of its parameters, and their positions by those, with and without the first character. */
  #parameters;
  #positions;
  #barePositions;
  constructor(database, id, settings) {
    this.database = database;
    this.prepared = id ? new Prepared(this, database.connection, id) : NOTHING_PREPARED;
    ({ 0: this.hasBigInts, 1: this.hasArrays, 2: this.allowsBare, 3: this.allowsUnknown } = settings);
  }
  get isFinalized() {
    return !this.prepared.id || !this.database.isOpen;
  }
  get id() {
    if (this.isFinalized) throw badState("statement has been finalized");
    return this.prepared.id;
  }
  checkIdle() {
    if (this.isRunning) throw badState("statement is currently executing");
  }
  reset(id) {
    this.resets++;
    if (!this.#isOnRow) return;
    ((this.#isOnRow = false), (this.isRunning = true));
    try {
      $sys.callingFromSQL(this.database.callBack, $sys.sqliteReset, id, 0, 0);
    } finally {
      $evenIfStopped;
      this.isRunning = false;
    }
  }

  parametersOf(id) {
    return (this.#parameters ??= Array.from(
      { length: $sys.sqliteParameterCount(id) },
      (_, n) => $sys.sqliteParameterName(id, n + 1) || "",
    ));
  }
  bind(id, index, x) {
    const isTaken = give(id, index, x);
    if (isTaken) return;
    if (isTaken === false) throw sqliteError();
    if (typeof x === "bigint") throw badValue("BigInt value is too large to bind.");
    throw badType(`Provided value cannot be bound to SQLite parameter ${index}.`);
  }
  #bindAll(id, values) {
    const names = this.parametersOf(id);
    if (names.length) $sys.sqliteUnbind(id);
    let n = 0;
    if (values.length && $isObject(values[0]) && !ArrayBuffer.isView(values[0]))
      this.#bindNamed(id, names, values[n++]);
    for (let at = 0; n < values.length; n++) {
      while (at < names.length && names[at] && names[at][0] !== "?") at++;
      this.bind(id, ++at, values[n]);
    }
  }
  #bindNamed(id, names, values) {
    if (this.allowsBare) this.#barePositions ??= positionsOf(names, 1);
    this.#positions ??= positionsOf(names, 0);
    for (const key of keys(values)) {
      const index =
        this.#positions.get(key) ||
        (this.allowsBare && this.#barePositions?.get(key)) ||
        this.#positions.get(upToNul(key.toWellFormed()));
      if (!index && this.allowsUnknown) continue;
      if (!index) throw badState(`Unknown named parameter '${key}'`);
      const x = values[key];
      // This is what SQLite says of no connection.
      if (this.isFinalized) throw sqliteError(["out of memory", , 7, , "out of memory"]);
      this.bind(id, index, x);
    }
  }

  /** Returns the next row or null, or adds all of them to a list. */
  read(id, how, rows) {
    how |= (this.hasBigInts ? WITH_BIGINTS : ONLY_EXACT) | (this.hasArrays ? AS_LIST : 0);
    this.isRunning = true;
    try {
      for (;;) {
        this.#isOnRow = true;
        let row = $sys.sqliteRows(this.database.callBack, id, how, this.#columns, WITHOUT_PROTOTYPE, rows);
        if (row === undefined) row = this.#unusualRow(id, how);
        if (!row || how & ONE_ROW) this.#isOnRow = false;
        if (row === false) throw sqliteError();
        if (row === null || rows === undefined) return rows ?? row;
        define(rows, rows.length, row);
      }
    } finally {
      $evenIfStopped;
      this.isRunning = false;
      if (this.#isOnRow && (rows || how & ONE_ROW)) this.reset(id);
    }
  }
  #unusualRow(id, how) {
    const [values, row] = [valuesOf(id, how), create(null)];
    $sys.sqliteColumns(id, false).forEach((key, n) => (row[key] = values[n]));
    if (how & ONE_ROW) checked($sys.callingFromSQL(this.database.callBack, $sys.sqliteReset, id, 0, 0));
    return how & AS_LIST ? values : row;
  }
  #change(id) {
    this.isRunning = true;
    try {
      const changes = checked($sys.callingFromSQL(this.database.callBack, $sys.sqliteStepOnce, id, 0, 0));
      return this.hasBigInts
        ? { changes: BigInt(changes), lastInsertRowid: BigInt($sys.sqliteLastRowid(true)) }
        : { changes, lastInsertRowid: $sys.sqliteLastRowid(false) };
    } finally {
      $evenIfStopped;
      this.isRunning = false;
    }
  }
  /** Once it has its parameters. */
  perform(id, what) {
    if (what === GET) {
      const row = this.read(id, ONE_ROW, undefined);
      return row && (Array.isArray(row) ? row : this.#columns).length ? row : undefined;
    }
    if (what === ALL) return this.read(id, 0, []);
    return what === RUN ? this.#change(id) : ROWS.wrap(new Rows(this));
  }
  #call(what, values) {
    const { connection } = this.database;
    (connection.depth++, this.depth++);
    try {
      this.database.enter();
      const { id } = this;
      (this.checkIdle(), this.reset(id), this.#bindAll(id, values));
      return this.perform(id, what);
    } finally {
      $evenIfStopped;
      (this.depth--, connection.depth--, this.database.leave());
    }
  }
  run(...values) {
    return this.#call(RUN, values);
  }
  get(...values) {
    return this.#call(GET, values);
  }
  all(...values) {
    return this.#call(ALL, values);
  }
  iterate(...values) {
    return this.#call(ITERATE, values);
  }

  columns() {
    const facts = $sys.sqliteOrigins(this.id);
    return Array.from({ length: facts.length / 5 }, (_, n) => {
      const [column = null, database = null, name = null, table = null, type = null] = facts.slice(5 * n, 5 * n + 5);
      return { __proto__: null, column, database, name, table, type };
    });
  }
  close() {
    this.id;
    if (this.depth || this.isRunning) throw badState("statement is currently executing");
    this.database.busy(() => this.prepared.id && this.prepared.end(this.database.callBack));
  }
  dispose() {
    if (!this.isFinalized) this.close();
  }
  setReadBigInts(x) {
    this.hasBigInts = (this.id, boolean(x, "readBigInts"));
  }
  setReturnArrays(x) {
    this.hasArrays = (this.id, boolean(x, "returnArrays"));
  }
  setAllowBareNamedParameters(x) {
    this.allowsBare = (this.id, boolean(x, "allowBareNamedParameters"));
  }
  setAllowUnknownNamedParameters(x) {
    this.allowsUnknown = (this.id, boolean(x, "enabled"));
  }
  get sourceSQL() {
    return $sys.sqliteSource(this.id);
  }
  get expandedSQL() {
    const sql = $sys.sqliteExpand(this.id);
    if (!sql) throw sqliteError(["Expanded SQL text would exceed configured limits", , 7, , "out of memory"]);
    return sql;
  }
}

function positionsOf(names, from) {
  const positions = new Map();
  names.forEach((name, n) => {
    if (!name) return;
    const key = name.slice(from);
    if (positions.has(key))
      throw badState(
        `Cannot create bare named parameter '${key}' because of conflicting names '${names[positions.get(key) - 1]}' and '${name}'.`,
      );
    positions.set(key, n + 1);
  });
  return positions;
}

const stepWith = value => ({ __proto__: null, done: value === null, value });

class Rows {
  #isDone = false;
  constructor(statement) {
    this.statement = statement;
    this.resets = statement.resets;
  }
  next() {
    if (this.#isDone) return stepWith(null);
    const { statement } = this;
    const { connection } = statement.database;
    (connection.depth++, statement.depth++);
    try {
      statement.database.enter();
      const { id } = statement;
      if (this.resets !== statement.resets) throw badState("iterator was invalidated");
      statement.checkIdle();
      let row;
      try {
        return stepWith((row = statement.read(id, 0, undefined)));
      } finally {
        $evenIfStopped;
        if (!row && !$sys.sqliteIsOnRow(id)) this.#isDone = true;
      }
    } finally {
      $evenIfStopped;
      (statement.depth--, connection.depth--, statement.database.leave());
    }
  }
  return() {
    const { statement } = this;
    const hasRun = !this.#isDone && !statement.isFinalized && !statement.isRunning && this.resets === statement.resets;
    this.#isDone = true;
    if (hasRun) statement.database.busy(() => statement.prepared.id && statement.reset(statement.prepared.id));
    return stepWith(null);
  }
}

class Session {
  #isInUse = false;
  constructor(database, position) {
    this.database = database;
    this.recorder = new Recorder(this, database.connection, position);
  }
  get #position() {
    const { isStale, position } = this.recorder;
    if (!this.database.isOpen || isStale) throw badState("database is not open");
    if (position === undefined) throw badState("session is not open");
    return position;
  }
  #changes(isPatch) {
    const { database } = this;
    return database.busy(() => {
      const position = this.#position;
      if (this.#isInUse) throw badState("session is already generating a changeset");
      this.#isInUse = true;
      try {
        const { callBack, id } = database;
        return unstage(checked($sys.callingFromSQL(callBack, $sys.sqliteChangesOfSession, id, position, isPatch)));
      } finally {
        $evenIfStopped;
        this.#isInUse = false;
      }
    });
  }
  changeset() {
    return this.#changes(false);
  }
  patchset() {
    return this.#changes(true);
  }
  close() {
    this.#position;
    if (this.#isInUse) throw badState("session is currently in use");
    if (this.database.connection.depth) throw badState("session cannot be closed while in a callback");
    this.recorder.end();
  }
  dispose() {
    if (this.database.isOpen && this.recorder.position !== undefined) this.close();
  }
}

class TagStore {
  /** The one that was used last is at the end. */
  #statements = new Map();
  constructor(database, capacity) {
    this.database = database;
    this.capacity = capacity < 0 ? 2 ** 64 + capacity : capacity;
  }
  get db() {
    return this.database.wrapper;
  }
  get size() {
    return this.#statements.size;
  }
  #statementFor(sql) {
    const [{ database }, statements] = [this, this.#statements];
    let statement = statements.get(sql);
    statements.delete(sql);
    if (!statement || statement.isFinalized) statement = database.compile(sql, PERSISTENT, database.ofStatements);
    if (!statement.prepared.id) throw badState("The supplied SQL string contains no statements");
    if (statements.set(sql, statement).size > this.capacity) statements.delete(statements.keys().next().value);
    return statement;
  }
  #call(what, parts, values) {
    return this.database.busy(() => {
      this.database.id;
      if (!Array.isArray(parts)) throw badType("First argument must be an array of strings (template literal).");
      let sql = "";
      for (let n = 0, { length } = parts; n < length; n++) {
        const part = parts[n];
        if (typeof part !== "string") throw badType("Template literal parts must be strings.");
        sql += n < values.length ? part + "?" : part;
      }
      const statement = this.#statementFor(sql);
      const { id } = statement.prepared;
      (statement.checkIdle(), statement.reset(id), $sys.sqliteUnbind(id));
      const count = Math.min(values.length, statement.parametersOf(id).length);
      for (let n = 0; n < count; n++) statement.bind(id, n + 1, values[n]);
      return statement.perform(id, what);
    });
  }
  run(parts, ...values) {
    return this.#call(RUN, parts, values);
  }
  get(parts, ...values) {
    return this.#call(GET, parts, values);
  }
  all(parts, ...values) {
    return this.#call(ALL, parts, values);
  }
  iterate(parts, ...values) {
    return this.#call(ITERATE, parts, values);
  }
  clear() {
    this.#statements.clear();
  }
}

// What the program sees

class Wrapper extends function (o) {
  return o;
} {
  #state;
  constructor(o, state) {
    super(o).#state = state;
  }
  static stateOf(o, State) {
    if (typeof o === "object" && o !== null && #state in o && o.#state instanceof State) return o.#state;
  }
}
$isOfSQLite = o => !!Wrapper.stateOf(o, Object);

/** The methods come with their lengths. The getters are members of each object. */
function expose(State, name, prototype, methods, getters = []) {
  function only(o) {
    const state = Wrapper.stateOf(o, State);
    // The engine has the words for it.
    return state ?? apply(sampleInEngine(State)[keys(methods)[0]], o, []);
  }
  for (const key of keys(methods)) {
    const f = State.prototype[key];
    const { [key]: value } = {
      [key](...args) {
        return apply(f, only(this), args);
      },
    };
    defineProperty(value, "length", { __proto__: null, value: methods[key] });
    defineProperty(define(prototype, key, value), key, { __proto__: null, enumerable: State !== Rows });
  }
  if (State.prototype.dispose) {
    const { anonymous } = {
      anonymous() {
        (State === Statement ? only(this) : Wrapper.stateOf(this, State))?.dispose();
      },
    };
    define(prototype, Symbol.dispose, anonymous);
  }
  if (name) defineProperty(prototype, Symbol.toStringTag, { __proto__: null, value: name, configurable: true });
  const descriptors = getters.map(key => {
    const holder = {
      get [key]() {
        return Wrapper.stateOf(this, State)?.[key];
      },
    };
    return { __proto__: null, get: Reflect.getOwnPropertyDescriptor(holder, key).get, enumerable: true };
  });
  return {
    wrap(state, own = prototype) {
      const o = new Wrapper(create(own), state);
      // Without a tag, structuredClone would take it for plain data.
      if (!name) $prelude.addHiddenSlot(o);
      for (let n = 0; n < getters.length; n++) defineProperty(o, getters[n], descriptors[n]);
      return o;
    },
  };
}
function sampleInEngine(State) {
  const db = new ($inEngine("node:sqlite.DatabaseSync"))(":memory:");
  if (State === Database) return db;
  if (State === Session || State === TagStore) return State === Session ? db.createSession() : db.createTagStore();
  return State === Rows ? db.prepare("SELECT 1").iterate() : db.prepare("");
}
function exposeClass(State, C, methods, getters) {
  const prototype = {};
  const exposed = expose(State, State !== Session && C.name, prototype, methods, getters);
  defineProperty(C, "prototype", { __proto__: null, value: prototype, writable: false });
  defineProperty(prototype, "constructor", { __proto__: null, value: C, writable: true, configurable: true });
  return exposed;
}
const illegal = name =>
  ({
    [name]: function () {
      throw codedError(TypeError, "ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
    },
  })[name];

function DatabaseSync(path, ...rest) {
  if (!new.target) throw codedError(TypeError, "ERR_CONSTRUCT_CALL_REQUIRED", "Cannot call constructor without `new`");
  const database = new Database(pathOf(path), rest.length ? object(rest[0]) : undefined);
  const { prototype } = new.target;
  database.wrapper = DATABASE.wrap(database, $isObject(prototype) ? prototype : undefined);
  define(database.wrapper, Symbol.for("sqlite-type"), "node:sqlite");
  if (database.opensAtOnce) database.open();
  return database.wrapper;
}
const [StatementSync, SessionClass] = [illegal("StatementSync"), illegal("Session")];

// prettier-ignore
const DATABASE = exposeClass(Database, DatabaseSync, {
  open: 0, close: 0, exec: 1, prepare: 1, location: 0, enableLoadExtension: 1, enableDefensive: 1, loadExtension: 1, function: 2,
  aggregate: 2, createSession: 0, applyChangeset: 1, setAuthorizer: 1, serialize: 0, deserialize: 1, createTagStore: 0,
}, ["isOpen", "isTransaction", "limits"]);
const QUERIES = { run: 0, get: 0, all: 0, iterate: 0 };
// prettier-ignore
const STATEMENT = exposeClass(Statement, StatementSync, {
  ...QUERIES, columns: 0, close: 0, setReadBigInts: 1, setReturnArrays: 1, setAllowBareNamedParameters: 1, setAllowUnknownNamedParameters: 1,
}, ["sourceSQL", "expandedSQL"]);
const ROWS = expose(Rows, undefined, create(Iterator.prototype), { next: 0, return: 0 });
const SESSION = exposeClass(Session, SessionClass, { changeset: 0, patchset: 0, close: 0 });
const TAG_STORE = exposeClass(TagStore, illegal("SQLTagStore"), { ...QUERIES, clear: 0 }, ["capacity", "db", "size"]);

for (const C of [DatabaseSync, StatementSync, SessionClass]) $standsFor(C, `node:sqlite.${C.name}`);

const constants = create(null);
for (const [key, value] of Object.entries($data.sqliteConstants))
  defineProperty(constants, key, { __proto__: null, value, enumerable: true });

$provide("node:sqlite", {
  ...{
    Database: DatabaseSync,
    DatabaseSync,
    Statement: StatementSync,
    StatementSync,
    Session: SessionClass,
    constants,
  },
  backup(source, path, ...rest) {
    const database = Wrapper.stateOf(source, Database);
    if (!database && $prelude.isHost(source)) return $inEngine("node:sqlite.backup")(source, path, ...rest);
    return (demand(database, "sourceDb", "an object"), database.backup(path, ...rest));
  },
});
