// From Bun's src/js/bun/sqlite by tools/port-node.ts
"use strict";
const { $getInternalField, $isPromise, $natives, $peekPromiseStatus } = require("internal/node-natives");
var kPrepareOwned = Symbol("prepareOwned");
var defineProperties = Object.defineProperties, toStringTag = Symbol.toStringTag, isTypedArray = ArrayBuffer.isView, isInteger = Number.isInteger, { 0: SQL, 1: internalFieldTuple } = $natives.createJSSQLStatementConstructor;
function createChangesObject() {
  return {
    changes: $getInternalField(internalFieldTuple, 0),
    lastInsertRowid: $getInternalField(internalFieldTuple, 1)
  };
}
var constants = {
  SQLITE_OPEN_READONLY: 1,
  SQLITE_OPEN_READWRITE: 2,
  SQLITE_OPEN_CREATE: 4,
  SQLITE_OPEN_DELETEONCLOSE: 8,
  SQLITE_OPEN_EXCLUSIVE: 16,
  SQLITE_OPEN_AUTOPROXY: 32,
  SQLITE_OPEN_URI: 64,
  SQLITE_OPEN_MEMORY: 128,
  SQLITE_OPEN_MAIN_DB: 256,
  SQLITE_OPEN_TEMP_DB: 512,
  SQLITE_OPEN_TRANSIENT_DB: 1024,
  SQLITE_OPEN_MAIN_JOURNAL: 2048,
  SQLITE_OPEN_TEMP_JOURNAL: 4096,
  SQLITE_OPEN_SUBJOURNAL: 8192,
  SQLITE_OPEN_SUPER_JOURNAL: 16384,
  SQLITE_OPEN_NOMUTEX: 32768,
  SQLITE_OPEN_FULLMUTEX: 65536,
  SQLITE_OPEN_SHAREDCACHE: 131072,
  SQLITE_OPEN_PRIVATECACHE: 262144,
  SQLITE_OPEN_WAL: 524288,
  SQLITE_OPEN_NOFOLLOW: 16777216,
  SQLITE_OPEN_EXRESCODE: 33554432,
  SQLITE_PREPARE_PERSISTENT: 1,
  SQLITE_PREPARE_NORMALIZE: 2,
  SQLITE_PREPARE_NO_VTAB: 4,
  SQLITE_DESERIALIZE_READONLY: 4,
  SQLITE_FCNTL_LOCKSTATE: 1,
  SQLITE_FCNTL_GET_LOCKPROXYFILE: 2,
  SQLITE_FCNTL_SET_LOCKPROXYFILE: 3,
  SQLITE_FCNTL_LAST_ERRNO: 4,
  SQLITE_FCNTL_SIZE_HINT: 5,
  SQLITE_FCNTL_CHUNK_SIZE: 6,
  SQLITE_FCNTL_FILE_POINTER: 7,
  SQLITE_FCNTL_SYNC_OMITTED: 8,
  SQLITE_FCNTL_WIN32_AV_RETRY: 9,
  SQLITE_FCNTL_PERSIST_WAL: 10,
  SQLITE_FCNTL_OVERWRITE: 11,
  SQLITE_FCNTL_VFSNAME: 12,
  SQLITE_FCNTL_POWERSAFE_OVERWRITE: 13,
  SQLITE_FCNTL_PRAGMA: 14,
  SQLITE_FCNTL_BUSYHANDLER: 15,
  SQLITE_FCNTL_TEMPFILENAME: 16,
  SQLITE_FCNTL_MMAP_SIZE: 18,
  SQLITE_FCNTL_TRACE: 19,
  SQLITE_FCNTL_HAS_MOVED: 20,
  SQLITE_FCNTL_SYNC: 21,
  SQLITE_FCNTL_COMMIT_PHASETWO: 22,
  SQLITE_FCNTL_WIN32_SET_HANDLE: 23,
  SQLITE_FCNTL_WAL_BLOCK: 24,
  SQLITE_FCNTL_ZIPVFS: 25,
  SQLITE_FCNTL_RBU: 26,
  SQLITE_FCNTL_VFS_POINTER: 27,
  SQLITE_FCNTL_JOURNAL_POINTER: 28,
  SQLITE_FCNTL_WIN32_GET_HANDLE: 29,
  SQLITE_FCNTL_PDB: 30,
  SQLITE_FCNTL_BEGIN_ATOMIC_WRITE: 31,
  SQLITE_FCNTL_COMMIT_ATOMIC_WRITE: 32,
  SQLITE_FCNTL_ROLLBACK_ATOMIC_WRITE: 33,
  SQLITE_FCNTL_LOCK_TIMEOUT: 34,
  SQLITE_FCNTL_DATA_VERSION: 35,
  SQLITE_FCNTL_SIZE_LIMIT: 36,
  SQLITE_FCNTL_CKPT_DONE: 37,
  SQLITE_FCNTL_RESERVE_BYTES: 38,
  SQLITE_FCNTL_CKPT_START: 39,
  SQLITE_FCNTL_EXTERNAL_READER: 40,
  SQLITE_FCNTL_CKSM_FILE: 41,
  SQLITE_FCNTL_RESET_CACHE: 42
};
function booleanOption(options, key, fallback = !1) {
  let value = options[key];
  if (value === void 0)
    return fallback;
  if (typeof value !== "boolean")
    throw TypeError(`Expected the "${key}" option to be a boolean`);
  return value;
}
function functionOption(options, key) {
  let value = options[key];
  if (value == null)
    return;
  if (typeof value !== "function")
    throw TypeError(`Expected the "${key}" option to be a function`);
  return value;
}
function parameterCount(fn) {
  let length = fn.length;
  if (!isInteger(length) || length < 0)
    throw TypeError("Expected function.length to be a non-negative integer");
  return length;
}
function functionFlags(options) {
  return (booleanOption(options, "deterministic") ? 2048 : 0) | (booleanOption(options, "directOnly") ? 524288 : 0);
}
var controllers;

class Statement {
  constructor(raw) {
    switch (this.#raw = raw, raw.paramsCount) {
      case 0: {
        this.get = this.#getNoArgs, this.all = this.#allNoArgs, this.iterate = this.#iterateNoArgs, this.values = this.#valuesNoArgs, this.raw = this.#rawNoArgs, this.run = this.#runNoArgs;
        break;
      }
      default: {
        this.get = this.#get, this.all = this.#all, this.iterate = this.#iterate, this.values = this.#values, this.raw = this.#rawValues, this.run = this.#run;
        break;
      }
    }
  }
  #raw;
  get;
  all;
  iterate;
  values;
  raw;
  run;
  get isFinalized() {
    return this.#raw.isFinalized;
  }
  toJSON() {
    return {
      sql: this.native.toString(),
      isFinalized: this.isFinalized,
      paramsCount: this.paramsCount,
      columnNames: this.columnNames
    };
  }
  get [toStringTag]() {
    return `"${this.native.toString()}"`;
  }
  toString() {
    return this.native.toString();
  }
  get native() {
    return this.#raw;
  }
  #getNoArgs() {
    return this.#raw.get();
  }
  #allNoArgs() {
    return this.#raw.all();
  }
  #iterateNoArgs() {
    return this.#iterate();
  }
  #valuesNoArgs() {
    return this.#raw.values();
  }
  #rawNoArgs() {
    return this.#raw.raw();
  }
  #runNoArgs() {
    return this.#raw.run(internalFieldTuple), createChangesObject();
  }
  safeIntegers(updatedValue) {
    if (updatedValue !== void 0)
      return this.#raw.safeIntegers = !!updatedValue, this;
    return this.#raw.safeIntegers;
  }
  as(ClassType) {
    return this.#raw.as(ClassType), this;
  }
  #get(...args) {
    return this.#raw.get(args);
  }
  #all(...args) {
    return this.#raw.all(args);
  }
  *#iterate(...args) {
    let raw = this.#raw, row = raw.iterate(args), run = raw.runCount;
    try {
      for (;row; row = raw.iterateNext(run))
        yield row;
    } finally {
      raw.iterateEnd(run);
    }
  }
  #values(...args) {
    return this.#raw.values(args);
  }
  #rawValues(...args) {
    return this.#raw.raw(args);
  }
  #run(...args) {
    return this.#raw.run(internalFieldTuple, args), createChangesObject();
  }
  get columnNames() {
    return this.#raw.columns;
  }
  get columnTypes() {
    return this.#raw.columnTypes;
  }
  get declaredTypes() {
    return this.#raw.declaredTypes;
  }
  get paramsCount() {
    return this.#raw.paramsCount;
  }
  get reader() {
    return this.#raw.columnsCount > 0;
  }
  get readonly() {
    return this.#raw.readonly;
  }
  finalize(...args) {
    return this.#raw.finalize(...args);
  }
  [Symbol.iterator]() {
    return this.#iterate();
  }
  [Symbol.dispose]() {
    if (!this.isFinalized)
      this.finalize();
  }
}
var cachedCount = Symbol.for("Bun.Database.cache.count");
function readEmbeddedDatabase(filename) {
  if (!Bun.isStandaloneExecutable)
    return;
  let bytes;
  try {
    bytes = require("fs").readFileSync(filename);
  } catch {
    return;
  }
  if (bytes.length > 19) {
    if (bytes[18] === 2)
      bytes[18] = 1;
    if (bytes[19] === 2)
      bytes[19] = 1;
  }
  return bytes;
}

class Database {
  constructor(filenameGiven, options) {
    if (typeof filenameGiven > "u")
      ;
    else if (typeof filenameGiven !== "string") {
      if (isTypedArray(filenameGiven)) {
        let deserializeFlags = 0;
        if (options && typeof options === "object") {
          if (options.strict)
            this.#internalFlags |= 4;
          if (options.safeIntegers)
            this.#internalFlags |= 2;
          if (options.readonly)
            deserializeFlags |= constants.SQLITE_DESERIALIZE_READONLY;
        }
        this.#handle = SQL.deserialize(filenameGiven, deserializeFlags), this.filename = ":memory:";
        return;
      }
      throw TypeError(`Expected 'filename' to be a string, got '${typeof filenameGiven}'`);
    }
    var filename = typeof filenameGiven === "string" ? filenameGiven.trim() : ":memory:", flags = constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE;
    if (typeof options === "object" && options) {
      if ("readOnly" in options)
        throw TypeError('Misspelled option "readOnly" should be "readonly"');
      let { readonly, create, readwrite } = options;
      if (readonly || readwrite !== void 0 && !readwrite) {
        if (create || readwrite)
          throw TypeError('A read-only database ("readonly: true" or "readwrite: false") cannot have "create: true" or "readwrite: true"');
        flags = constants.SQLITE_OPEN_READONLY;
      } else if (!create && (create !== void 0 || readwrite))
        flags = constants.SQLITE_OPEN_READWRITE;
      if (options.safeIntegers)
        this.#internalFlags |= 2;
      if (options.strict)
        this.#internalFlags |= 4;
    } else if (typeof options === "number")
      flags = options;
    let anonymous = filename === "" || filename === ":memory:";
    if (anonymous && (flags & constants.SQLITE_OPEN_READONLY) !== 0)
      throw Error("Cannot open an anonymous database in read-only mode.");
    try {
      this.#handle = SQL.open(anonymous ? ":memory:" : filename, flags);
    } catch (error) {
      let bytes = (flags & constants.SQLITE_OPEN_READONLY) !== 0 ? readEmbeddedDatabase(filename) : void 0;
      if (bytes === void 0)
        throw error;
      this.#handle = SQL.deserialize(bytes, constants.SQLITE_DESERIALIZE_READONLY);
    }
    this.filename = filename;
  }
  #internalFlags = 0;
  #handle;
  #queryCache = /* @__PURE__ */ new Map;
  filename;
  get handle() {
    return SQL.handleNumber(this.#handle);
  }
  get inTransaction() {
    return SQL.isInTransaction(this.#handle);
  }
  static open(filename, options) {
    return new Database(filename, options);
  }
  loadExtension(name, entryPoint) {
    return SQL.loadExtension(this.#handle, name, entryPoint);
  }
  serialize(optionalName) {
    return SQL.serialize(this.#handle, optionalName || "main");
  }
  static deserialize(serialized, options = !1) {
    let bytes = require("util/types").isAnyArrayBuffer(serialized) ? new Uint8Array(serialized) : serialized;
    if (!isTypedArray(bytes))
      throw TypeError(`Expected 'serialized' to be a TypedArray or ArrayBuffer, got '${typeof serialized}'`);
    if (typeof options === "boolean")
      return new Database(bytes, { readonly: options });
    else if (options && typeof options === "object")
      return new Database(bytes, options);
    else
      return new Database(bytes, 0);
  }
  [Symbol.dispose]() {
    this.close(!0);
  }
  static setCustomSQLite(path) {
    return SQL.setCustomSQLite(path);
  }
  fileControl(zDbName, op, arg) {
    if (typeof zDbName === "string" || arguments.length > 2)
      return SQL.fcntl(this.#handle, zDbName, op, arg);
    return SQL.fcntl(this.#handle, null, zDbName, op);
  }
  close(throwOnError = !1) {
    return this.#queryCache.clear(), controllers?.delete(this), SQL.close(this.#handle, throwOnError);
  }
  clearQueryCache() {
    this.#queryCache.forEach((stmt) => stmt.finalize()), this.#queryCache.clear();
  }
  run(query, ...params) {
    return SQL.run(this.#handle, this.#internalFlags, internalFieldTuple, query, params), createChangesObject();
  }
  function(name, options, fn) {
    if (typeof options === "function")
      fn = options, options = void 0;
    if (options ??= {}, typeof name !== "string")
      throw TypeError("Expected first argument to be a string");
    if (typeof fn !== "function")
      throw TypeError("Expected last argument to be a function");
    if (typeof options !== "object")
      throw TypeError("Expected second argument to be an options object");
    if (!name)
      throw TypeError("User-defined function name cannot be an empty string");
    let safeIntegers = booleanOption(options, "safeIntegers", (this.#internalFlags & 2) !== 0), flags = functionFlags(options), argumentCount = booleanOption(options, "varargs") ? -1 : parameterCount(fn);
    return SQL.defineFunction(this.#handle, name, argumentCount, flags, safeIntegers, fn), this;
  }
  aggregate(name, options) {
    if (typeof name !== "string")
      throw TypeError("Expected first argument to be a string");
    if (typeof options !== "object" || !options)
      throw TypeError("Expected second argument to be an options object");
    if (!name)
      throw TypeError("User-defined function name cannot be an empty string");
    let start = options.start, step = functionOption(options, "step");
    if (!step)
      throw TypeError('Missing required option "step"');
    let inverse = functionOption(options, "inverse"), result = functionOption(options, "result"), safeIntegers = booleanOption(options, "safeIntegers", (this.#internalFlags & 2) !== 0), flags = functionFlags(options), argumentCount = booleanOption(options, "varargs") ? -1 : Math.max(parameterCount(step), inverse ? parameterCount(inverse) : 0, 1) - 1;
    return SQL.defineFunction(this.#handle, name, argumentCount, flags, safeIntegers, start ?? null, step, inverse, result), this;
  }
  get onInsert() {
    return SQL.updateHook(this.#handle, 18 /* SQLITE_INSERT */);
  }
  set onInsert(hook) {
    SQL.setUpdateHook(this.#handle, 18 /* SQLITE_INSERT */, hook, this, this.#internalFlags);
  }
  get onUpdate() {
    return SQL.updateHook(this.#handle, 23 /* SQLITE_UPDATE */);
  }
  set onUpdate(hook) {
    SQL.setUpdateHook(this.#handle, 23 /* SQLITE_UPDATE */, hook, this, this.#internalFlags);
  }
  get onDelete() {
    return SQL.updateHook(this.#handle, 9 /* SQLITE_DELETE */);
  }
  set onDelete(hook) {
    SQL.setUpdateHook(this.#handle, 9 /* SQLITE_DELETE */, hook, this, this.#internalFlags);
  }
  prepare(query, params, flags = 0) {
    return new Statement(SQL.prepare(this.#handle, query, params == null ? void 0 : [params], flags || 0, this.#internalFlags));
  }
  [kPrepareOwned](query, flags) {
    return new Statement(SQL.prepare(this.#handle, query, void 0, flags, this.#internalFlags | 8));
  }
  static MAX_QUERY_CACHE_SIZE = 20;
  get [cachedCount]() {
    return this.#queryCache.size;
  }
  query(query) {
    if (typeof query !== "string")
      throw TypeError(`Expected 'query' to be a string, got '${typeof query}'`);
    if (query.length === 0)
      throw Error("SQL query cannot be empty.");
    let cache = this.#queryCache, stmt = cache.get(query);
    if (stmt !== void 0) {
      if (cache.delete(query), stmt.isFinalized)
        stmt = this[kPrepareOwned](query, constants.SQLITE_PREPARE_PERSISTENT);
      return cache.set(query, stmt), stmt;
    }
    stmt = this[kPrepareOwned](query, constants.SQLITE_PREPARE_PERSISTENT);
    let max = Database.MAX_QUERY_CACHE_SIZE;
    if (max > 0 && query.length <= 65536) {
      if (cache.size >= max)
        cache.delete(cache.keys().next().value);
      cache.set(query, stmt);
    }
    return stmt;
  }
  transaction(fn, self) {
    if (typeof fn !== "function")
      throw TypeError("Expected first argument to be a function");
    let db = this, controller = getController(db, self), properties = {
      default: { value: wrapTransaction(fn, db, controller.default) },
      deferred: { value: wrapTransaction(fn, db, controller.deferred) },
      immediate: {
        value: wrapTransaction(fn, db, controller.immediate)
      },
      exclusive: {
        value: wrapTransaction(fn, db, controller.exclusive)
      },
      database: { value: this, enumerable: !0 }
    };
    return defineProperties(properties.default.value, properties), defineProperties(properties.deferred.value, properties), defineProperties(properties.immediate.value, properties), defineProperties(properties.exclusive.value, properties), properties.default.value;
  }
}
Database.prototype.exec = Database.prototype.run;
Database.prototype[Symbol.for("sqlite-type")] = "bun:sqlite";
var getController = (db, _self) => {
  let controller = (controllers ||= /* @__PURE__ */ new WeakMap).get(db);
  if (!controller) {
    let shared = {
      commit: db[kPrepareOwned]("COMMIT", 0),
      rollback: db[kPrepareOwned]("ROLLBACK", 0),
      savepoint: db[kPrepareOwned]("SAVEPOINT `\t_bs3.\t`", 0),
      release: db[kPrepareOwned]("RELEASE `\t_bs3.\t`", 0),
      rollbackTo: db[kPrepareOwned]("ROLLBACK TO `\t_bs3.\t`", 0)
    };
    controllers.set(db, controller = {
      default: Object.assign({ begin: db[kPrepareOwned]("BEGIN", 0) }, shared),
      deferred: Object.assign({ begin: db[kPrepareOwned]("BEGIN DEFERRED", 0) }, shared),
      immediate: Object.assign({ begin: db[kPrepareOwned]("BEGIN IMMEDIATE", 0) }, shared),
      exclusive: Object.assign({ begin: db[kPrepareOwned]("BEGIN EXCLUSIVE", 0) }, shared)
    });
  }
  return controller;
};
function undoTransaction(db, undo, after, rollback) {
  if (db.inTransaction) {
    if (undo.run(), undo !== rollback)
      after.run();
  }
}
var wrapTransaction = (fn, db, { begin, commit, rollback, savepoint, release, rollbackTo }) => function transaction(...args) {
  let before, after, undo;
  if (db.inTransaction)
    before = savepoint, after = release, undo = rollbackTo;
  else
    before = begin, after = commit, undo = rollback;
  try {
    before.run();
    let result = fn.apply(this, args);
    if ($isPromise(result) && $peekPromiseStatus(result) === 2)
      undoTransaction(db, undo, after, rollback);
    else
      after.run();
    return result;
  } catch (ex) {
    throw undoTransaction(db, undo, after, rollback), ex;
  }
};

class SQLiteError extends Error {
  static [Symbol.hasInstance](instance) {
    return instance?.name === "SQLiteError";
  }
  constructor() {
    super();
    throw Error("SQLiteError can only be constructed by bun:sqlite");
  }
}
var in_default = {
  __esModule: !0,
  Database,
  Statement,
  constants,
  default: Database,
  SQLiteError
};
module.exports = in_default;

// From src/js/bun/sqlite.ts:
// Code for transactions is largely copied from better-sqlite3
// https://github.com/JoshuaWise/better-sqlite3/blob/master/lib/methods/transaction.js
// thank you @JoshuaWise!
