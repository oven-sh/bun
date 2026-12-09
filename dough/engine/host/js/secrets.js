"use strict";
// `Bun.secrets`, from JSSecrets.cpp and SecretsLinux.cpp
const { withCode } = require("internal/errors");
const { member } = require("internal/declared");
const wrongType = message => withCode("ERR_INVALID_ARG_TYPE", message);
const isText = v => typeof v === "string";
const ended = text => Buffer.from(text + "\0");

function valueIn(options) {
  const value = member(options, "value");
  if (value == null) throw wrongType("Expected 'value' to be a string. To delete the secret, call secrets.delete instead.");
  if (!isText(value)) throw wrongType("Expected 'value' to be a string");
  member(options, "allowUnrestrictedAccess");
  const persist = member(options, "persist");
  if (persist !== undefined && persist !== "local" && persist !== "enterprise") {
    throw withCode("ERR_INVALID_ARG_VALUE", "The property 'options.persist' must be one of: `local`, `enterprise`");
  }
  return value;
}

function fromOptions(options, hasValue) {
  if (Object(options) !== options) throw wrongType("Expected options to be an object");
  const both = [member(options, "service"), member(options, "name")];
  if (!both.every(isText)) throw wrongType("Expected service and name to be strings");
  return [...both, hasValue ? valueIn(options) : ""];
}

function parse(args, count, hasValue) {
  const all = args.length >= count && args.slice(0, count).every(isText) ? args.slice(0, count) : fromOptions(args[0], hasValue);
  if (all[0] === "" || all[1] === "") throw wrongType("Expected service and name to not be empty");
  if (all.some(text => text.includes("\0"))) {
    throw withCode("ERR_INVALID_ARG_VALUE", "Expected service, name, and value to be strings without null bytes");
  }
  return all;
}

const pointers = count => Array(count).fill("ptr");
const failure = message => withCode("ERR_SECRETS_PLATFORM_ERROR", message);
let library;

function load() {
  const { dlopen, ptr } = require("bun:ffi");
  const names = ["com.oven-sh.bun.Secret", "service", "account"].map(ended);
  const schema = new BigUint64Array(74);
  [schema[0], schema[2], schema[4]] = names.map(name => BigInt(ptr(name)));
  try {
    const { symbols } = dlopen("libsecret-1.so.0", {
      secret_password_store_sync: { args: pointers(11), returns: "i32" },
      secret_password_lookup_sync: { args: pointers(8), returns: "ptr" },
      secret_password_clear_sync: { args: pointers(8), returns: "i32" },
      secret_password_free: { args: ["ptr"] },
      g_error_free: { args: ["ptr"] },
    });
    return { __proto__: null, ...symbols, names, schema };
  } catch {
    return null;
  }
}

/** `before` are the arguments between the schema and the one that cancels. */
function ask(what, before, service, name) {
  if ((library === undefined ? (library = load()) : library) === null) throw failure("libsecret not available");
  const { CString, read } = require("bun:ffi");
  const error = new BigUint64Array(1);
  const [, first, second] = library.names;
  const result = library[what](library.schema, ...before, null, error, first, ended(service), second, ended(name), null);
  const at = Number(error[0]);
  if (at === 0) return result;
  const code = read.i32(at, 4);
  const message = `${new CString(read.ptr(at, 8))}`;
  library.g_error_free(at);
  throw failure(code === 0 ? message : `${message} (code: ${code})`);
}

function lookUp(service, name) {
  const at = ask("secret_password_lookup_sync", [], service, name);
  if (at === null) return null;
  const value = `${new (require("bun:ffi").CString)(at)}`;
  library.secret_password_free(at);
  return value;
}

const clear = (service, name) => ask("secret_password_clear_sync", [], service, name) !== 0;

function store(service, name, value) {
  if (value === "") return void clear(service, name);
  const bytes = ended(value);
  try {
    if (ask("secret_password_store_sync", [null, ended(`${service}/${name}`), bytes], service, name) === 0) {
      throw failure("Failed to store password");
    }
  } finally {
    bytes.fill(0);
  }
}

const later = async (job, all) => (await new Promise(binding.deliver), job(...all));
const methods = {
  get(...args) {
    if (args.length === 0) throw wrongType("secrets.get requires an options object");
    return later(lookUp, parse(args, 2, false));
  },
  set(...args) {
    return later(store, parse(args, 3, true));
  },
  delete(...args) {
    if (args.length === 0) throw wrongType("secrets.delete requires an options object");
    return later(clear, parse(args, 3, false));
  },
};
module.exports = {};
for (const [name, value] of Object.entries(methods)) {
  Object.defineProperty(value, "length", { __proto__: null, value: name === "set" ? 2 : 1 });
  Object.defineProperty(module.exports, name, { __proto__: null, value, enumerable: true });
}
