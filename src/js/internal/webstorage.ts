// https://github.com/nodejs/node/blob/v26.12.1/src/node_webstorage.cc
const { getOptionValue } = require("internal/options");
declare const QuotaExceededError: new (message: string) => Error;

const kConstructorKey = Symbol("kConstructorKey");
const kSchemaVersion = 1;
const SQLITE_CONSTRAINT = 19;

const kSchema = `
PRAGMA encoding = 'UTF-16le';
PRAGMA busy_timeout = 3000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = memory;
PRAGMA optimize;

CREATE TABLE IF NOT EXISTS nodejs_webstorage(
  key BLOB NOT NULL,
  value BLOB NOT NULL,
  PRIMARY KEY(key)
) STRICT;

CREATE TABLE IF NOT EXISTS nodejs_webstorage_state(
  max_size INTEGER NOT NULL DEFAULT 10485760,
  total_size INTEGER NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 0,
  single_row_ INTEGER NOT NULL DEFAULT 1 CHECK(single_row_ = 1),
  PRIMARY KEY(single_row_)
) STRICT;

CREATE TRIGGER IF NOT EXISTS nodejs_quota_insert AFTER INSERT ON nodejs_webstorage FOR EACH ROW BEGIN
  UPDATE nodejs_webstorage_state SET total_size = total_size + LENGTH(NEW.key) + LENGTH(NEW.value);
  SELECT RAISE(ABORT, 'QuotaExceeded') WHERE EXISTS (SELECT 1 FROM nodejs_webstorage_state WHERE total_size > max_size);
END;

CREATE TRIGGER IF NOT EXISTS nodejs_quota_update AFTER UPDATE ON nodejs_webstorage FOR EACH ROW BEGIN
  UPDATE nodejs_webstorage_state
    SET total_size = total_size + ((LENGTH(NEW.key) + LENGTH(NEW.value)) - (LENGTH(OLD.key) + LENGTH(OLD.value)));
  SELECT RAISE(ABORT, 'QuotaExceeded') WHERE EXISTS (SELECT 1 FROM nodejs_webstorage_state WHERE total_size > max_size);
END;

CREATE TRIGGER IF NOT EXISTS nodejs_quota_delete AFTER DELETE ON nodejs_webstorage FOR EACH ROW BEGIN
  UPDATE nodejs_webstorage_state SET total_size = total_size - (LENGTH(OLD.key) + LENGTH(OLD.value));
END;

INSERT OR IGNORE INTO nodejs_webstorage_state (total_size) VALUES (0);`;

function codedError(Type: ErrorConstructor, code: string, message: string) {
  const error: Error & { code?: string } = new Type(message);
  error.code = code;
  return error;
}

function invalidState(message: string) {
  return codedError(Error, "ERR_INVALID_STATE", message);
}

function rethrow(error: any): never {
  throw error?.code === "ERR_SQLITE_ERROR" ? invalidState(error.errstr) : error;
}

function encode(text: string) {
  return Buffer.from(text, "utf16le");
}

function decode(blob: unknown, column: string) {
  if (!$isTypedArrayView(blob))
    throw invalidState(`localStorage database is malformed: expected ${column} to be a blob`);
  return Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength).toString("utf16le");
}

type Key = string | symbol;

class Items {
  #location: string;
  #database: any;
  #statements = new Map<string, any>();
  #symbols = new Map<symbol, unknown>();

  constructor(location: string) {
    this.#location = location;
  }

  #open() {
    if (this.#location !== ":memory:") {
      const { closeSync, openSync } = require("node:fs");
      try {
        closeSync(openSync(this.#location, "ax", 0o600));
      } catch {}
    }
    const database = new (require("node:sqlite").Database)(this.#location, { returnArrays: true });
    try {
      database.exec(kSchema);
      const [type, version] = database
        .prepare("SELECT typeof(schema_version), CAST(schema_version AS REAL) FROM nodejs_webstorage_state")
        .get();
      if (type !== "integer") {
        throw invalidState("localStorage database is malformed: expected schema_version to be an integer");
      }
      if (version > kSchemaVersion) throw invalidState("localStorage was created with a newer version of Node.js");
      if (version < kSchemaVersion) {
        database.exec(`UPDATE nodejs_webstorage_state SET schema_version = ${kSchemaVersion}`);
      }
    } catch (error) {
      database.close();
      throw error;
    }
    return database;
  }

  #query(method: "all" | "get" | "run", sql: string, ...parameters: unknown[]) {
    try {
      let statement = this.#statements.$get(sql);
      if (statement === undefined) {
        statement = (this.#database ??= this.#open()).prepare(sql);
        this.#statements.$set(sql, statement);
      }
      return statement[method].$apply(statement, parameters);
    } catch (error: any) {
      if (parameters.length === 2 && (error.errcode & 0xff) === SQLITE_CONSTRAINT) {
        throw new QuotaExceededError("Setting the value exceeded the quota");
      }
      rethrow(error);
    }
  }

  clear() {
    this.#query("run", "DELETE FROM nodejs_webstorage");
  }

  keys(): string[] {
    return this.#query("all", "SELECT key FROM nodejs_webstorage").map(row => decode(row[0], "key"));
  }

  /** Undefined if one is malformed. */
  entries(): string[][] | undefined {
    const rows: unknown[][] = this.#query("all", "SELECT key, value FROM nodejs_webstorage");
    if (rows.some(row => !$isTypedArrayView(row[0]) || !$isTypedArrayView(row[1]))) return undefined;
    return rows.map(row => [decode(row[0], "key"), decode(row[1], "value")]);
  }

  length(): number {
    return this.#query("get", "SELECT count(*) FROM nodejs_webstorage")[0];
  }

  load(key: Key) {
    if (typeof key === "symbol") return this.#symbols.$get(key) ?? null;
    const row = this.#query("get", "SELECT value FROM nodejs_webstorage WHERE key = ? LIMIT 1", encode(key));
    return row === undefined ? null : decode(row[0], "value");
  }

  keyAt(index: number) {
    const row = this.#query("get", "SELECT key FROM nodejs_webstorage LIMIT 1 OFFSET ?", index);
    return row === undefined ? null : decode(row[0], "key");
  }

  remove(key: Key) {
    if (typeof key === "symbol") this.#symbols.$delete(key);
    else this.#query("run", "DELETE FROM nodejs_webstorage WHERE key = ?", encode(key));
  }

  store(key: Key, value: unknown) {
    if (typeof key === "symbol") {
      this.#symbols.$set(key, value);
      return;
    }
    this.#query(
      "run",
      "INSERT INTO nodejs_webstorage (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE EXCLUDED.key = key",
      encode(key),
      encode(`${value}`),
    );
  }
}

const itemsByStorage = new WeakMap<object, Items>();

function getItems(storage: unknown) {
  const items = itemsByStorage.get(storage as object);
  if (items === undefined) throw new TypeError("Illegal invocation");
  return items;
}

function requireArguments(method: string, count: number, required: number) {
  if (count >= required) return;
  const message = `Failed to execute '${method}' on 'Storage': ${required} argument${required > 1 ? "s" : ""} required`;
  throw codedError(TypeError, "ERR_MISSING_ARGS", message);
}

/** The target has no properties: what it has is inherited, and hides an item. */
function namedProperties(items: Items): ProxyHandler<object> {
  return {
    __proto__: null,
    get: (target, key, receiver) =>
      key in target ? Reflect.get(target, key, receiver) : (items.load(key) ?? undefined),
    set: (_, key, value) => (items.store(key, value), true),
    has: (target, key) => key in target || items.load(key) !== null,
    deleteProperty: (_, key) => (items.remove(key), true),
    ownKeys: () => items.keys(),
    defineProperty(_, key, descriptor) {
      if ("value" in descriptor) items.store(key, descriptor.value);
      return true;
    },
    getOwnPropertyDescriptor(target, key) {
      const value = key in target ? null : items.load(key);
      if (value !== null) return { __proto__: null, value, writable: true, enumerable: true, configurable: true };
    },
    preventExtensions: () => false,
  } as ProxyHandler<object>;
}

class Storage {
  constructor() {
    if (arguments[0] !== kConstructorKey) throw codedError(Error, "ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
    const items = new Items(arguments[1]);
    const storage = new Proxy(this, namedProperties(items));
    itemsByStorage.set(storage, items);
    itemsByStorage.set(this, items);
    return storage as Storage;
  }

  get length() {
    return getItems(this).length();
  }

  clear() {
    getItems(this).clear();
  }

  getItem(key) {
    const items = getItems(this);
    requireArguments("getItem", arguments.length, 1);
    return items.load(`${key}`);
  }

  key(index) {
    const items = getItems(this);
    requireArguments("key", arguments.length, 1);
    index = +index | 0;
    return index < 0 ? null : items.keyAt(index);
  }

  removeItem(key) {
    const items = getItems(this);
    requireArguments("removeItem", arguments.length, 1);
    items.remove(`${key}`);
  }

  setItem(key, value) {
    const items = getItems(this);
    requireArguments("setItem", arguments.length, 2);
    items.store(`${key}`, value);
  }

  // inspect() looks at the target of a proxy.
  [Symbol.for("nodejs.util.inspect.custom")]() {
    const items = itemsByStorage.get(this);
    if (items === undefined) return this;
    const shown = new ShownStorage();
    for (const key of items.keys()) {
      if (key in Storage.prototype) continue;
      Object.defineProperty(shown, key, { __proto__: null, value: items.load(key), enumerable: true });
    }
    return shown;
  }
}

const ShownStorage = class Storage {};

for (const name of ["length", "clear", "getItem", "key", "removeItem", "setItem"]) {
  Object.defineProperty(Storage.prototype, name, {
    __proto__: null,
    enumerable: true,
    configurable: name !== "length",
  });
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/inspector/webstorage.js
function inspectedStorage(isLocalStorage: boolean) {
  const { DOMStorage } = require("node:inspector");
  const storageId = () => ({
    securityOrigin: "",
    isLocalStorage,
    storageKey: "file://" + require("node:path").resolve(getOptionValue("--localstorage-file")),
  });
  const Inspected = class extends Storage {
    setItem(key, newValue) {
      key = `${key}`;
      newValue = `${newValue}`;
      const oldValue = this.getItem(key);
      super.setItem(key, newValue);
      if (oldValue == null) DOMStorage.domStorageItemAdded({ key, newValue, storageId: storageId() });
      else DOMStorage.domStorageItemUpdated({ key, oldValue, newValue, storageId: storageId() });
    }

    removeItem(key) {
      key = `${key}`;
      super.removeItem(key);
      DOMStorage.domStorageItemRemoved({ key, storageId: storageId() });
    }

    clear() {
      super.clear();
      DOMStorage.domStorageItemsCleared({ storageId: storageId() });
    }
  };
  const name = isLocalStorage ? "InspectorLocalStorage" : "InspectorSessionStorage";
  return Object.defineProperty(Inspected, "name", { __proto__: null, value: name } as PropertyDescriptor);
}

function open(location: string, isLocalStorage: boolean): Storage {
  const Class = getOptionValue("--experimental-storage-inspection") ? inspectedStorage(isLocalStorage) : Storage;
  return Reflect.construct(Class, [kConstructorKey, location]);
}

let localStorage: Storage | undefined;
let sessionStorage: Storage | undefined;
let hasWarned = false;

export default {
  Storage,
  getItems,
  get localStorage() {
    if (localStorage !== undefined) return localStorage;
    const location = getOptionValue("--localstorage-file");
    if (location !== "") return (localStorage = open(location, true));
    if (!hasWarned) {
      hasWarned = true;
      process.emitWarning(
        "localStorage is not available because --localstorage-file was not provided.",
        "ExperimentalWarning",
      );
    }
  },
  get sessionStorage() {
    return (sessionStorage ??= open(":memory:", false));
  },
};
