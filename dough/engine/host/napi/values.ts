"use dough";
// Primitives, errors, promises and scopes, from napi.cpp and napi_body.rs
import { abandoned, bitsOf, flat, latin1, numberOf, truncated, u64, utf16, utf8Length, wrapI64, wrapU64 } from "dough";
import { callForeignWith, foreignView } from "dough/foreign";
import { currentOwner, Owner, soon, Task } from "../../../bun/net/poller.ts";
import { DateObject } from "../../builtins/date.ts";
import { timeClip } from "../../builtins/date-math.ts";
import { registeredSymbol } from "../../builtins/symbol.ts";
import * as E from "../../index.ts";
import { JSBigInt, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Named } from "../printable.ts";
import { newError } from "../system.ts";
import { encodeInto, Encoding } from "../text.ts";
import { describeError, Outer, Status } from "./shared.ts";
import { AUTO_LENGTH, Bar, define, Env, envAt, Finalizer, give, giveWord, local, objectOf, tell, textOf } from "./env.ts";
import { backTo, begin, FALSE, FRACTION, handleOf, INTEGER, NULL, ofInteger, ofNumber, pushed, putAt, top, TRUE, UNDEFINED, valueAt, valueOf } from "./handles.ts";
import { at, C, Common, libc, low, onStack, peek, peek8, poke, poke32, poke8, size } from "./memory.ts";

export class External extends Named {
  constructor(readonly data: u64) {
    super(realm.objectShape);
  }

  nativeName(): string {
    return "NapiExternal";
  }
}

export const enum Type {
  Undefined,
  Null,
  Boolean,
  Number,
  String,
  Symbol,
  Object,
  Function,
  External,
  BigInt,
}

export function typeOf(v: JS): Type {
  if (v instanceof JSObject) return (v.flags & E.O.Callable) !== 0 ? Type.Function : v instanceof External ? Type.External : Type.Object;
  if (typeof v === "string") return Type.String;
  if (typeof v === "number") return Type.Number;
  if (typeof v === "boolean") return Type.Boolean;
  return v === undefined ? Type.Undefined : v === null ? Type.Null : v instanceof JSBigInt ? Type.BigInt : Type.Symbol;
}

function constant(name: string, handle: u64): void {
  define(name, Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : giveWord(result, handle)));
}

export function test(name: string, gate: u8, holds: Own<(v: JS) => boolean>): void {
  define(name, gate, (env, value, result) => (value === 0n || result === 0n ? Status.InvalidArg : tell(result, holds(valueOf(value)))));
}

const signed = (w: u64): number => (w >> 63n === 0n ? Number(w) : 0 - Number(wrapU64(-w)));

export function toInt64(n: number): u64 {
  if (!Number.isFinite(n)) return 0n;
  return n >= 9223372036854775808 ? 0x7fffffffffffffffn : wrapU64(truncated(n));
}

function getInt32(env: Env, value: u64, result: u64): Status {
  if (value === 0n || result === 0n) return Status.InvalidArg;
  if (value >= INTEGER) return poke32(result, 0, low(value)), Status.Ok;
  const v = valueOf(value);
  return typeof v === "number" ? (poke32(result, 0, v >>> 0), Status.Ok) : Status.NumberExpected;
}

function defineNumbers(): void {
  define("napi_typeof", Bar.Collecting, (env, value, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    poke32(result, 0, value >= FRACTION ? Type.Number : typeOf(valueOf(value)));
    return Status.Ok;
  });
  constant("napi_get_undefined", UNDEFINED);
  constant("napi_get_null", NULL);
  define("napi_get_global", Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : give(result, env.realm.global)));
  const maker = (name: string, make: Own<(w: u64) => u64>): void =>
    define(name, Bar.Collecting, (env, value, result) => (result === 0n ? Status.InvalidArg : giveWord(result, make(value))));
  maker("napi_get_boolean", w => ((w & 255n) !== 0n ? TRUE : FALSE));
  maker("napi_create_int32", w => ofInteger(low(w) | 0));
  maker("napi_create_uint32", w => ofNumber(low(w)));
  maker("napi_create_int64", w => ofNumber(signed(w)));
  define("napi_create_double", Bar.Collecting, (env, result, b, c, d, e, float) =>
    result === 0n ? Status.InvalidArg : giveWord(result, ofNumber(numberOf(float))),
  );
  define("napi_get_value_int32", Bar.Collecting, getInt32);
  define("napi_get_value_uint32", Bar.Collecting, getInt32);
  const reader = (name: string, read: Own<(n: number) => u64>): void =>
    define(name, Bar.Collecting, (env, value, result) => {
      if (value === 0n || result === 0n) return Status.InvalidArg;
      const v = valueOf(value);
      return typeof v === "number" ? giveWord(result, read(v)) : Status.NumberExpected;
    });
  reader("napi_get_value_double", n => bitsOf(n));
  reader("napi_get_value_int64", toInt64);
  define("napi_get_value_bool", Bar.Collecting, (env, value, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    return typeof v === "boolean" ? tell(result, v) : Status.BooleanExpected;
  });
  const coercion = (to: string, failure: Status, convert: Own<(v: JS) => JS>): void =>
    define(
      "napi_coerce_to_" + to,
      Bar.Gate,
      (env, value, result) => (value === 0n || result === 0n ? Status.InvalidArg : give(result, convert(valueOf(value)))),
      failure,
    );
  coercion("bool", Status.PendingException, v => E.toBoolean(v));
  coercion("number", Status.NumberExpected, v => E.toNumber(v));
  coercion("string", Status.StringExpected, v => E.toStr(v));
  coercion("object", Status.ObjectExpected, v => E.toObject(v));
  define("napi_strict_equals", Bar.Gate, (env, a, b, result) =>
    a === 0n || b === 0n || result === 0n ? Status.InvalidArg : tell(result, E.strictEquals(valueOf(a), valueOf(b))),
  );
}

function defineBigInts(): void {
  define("napi_create_bigint_int64", 0, (env, value, result) => (result === 0n ? Status.InvalidArg : give(result, E.bigFromI64(value))));
  define("napi_create_bigint_uint64", 0, (env, value, result) => (result === 0n ? Status.InvalidArg : give(result, E.bigFromU64(value))));
  define("napi_create_bigint_words", Bar.Gate, (env, sign, count, words, result) => {
    if (result === 0n || words === 0n || count > 2147483647n) return Status.InvalidArg;
    if (count > 16384n) E.throwRange("Out of memory");
    const made = new JSBigInt(low(count) & 32767);
    for (let i = 0; i < made.digits.length; i++) made.digits[i] = peek(words, i * 8);
    return give(result, made.settled(low(sign) !== 0));
  });
  const reader = (name: string, fits: Own<(v: JSBigInt) => boolean>): void =>
    define(name, Bar.Collecting, (env, value, result, isLossless) => {
      if (value === 0n || result === 0n || isLossless === 0n) return Status.InvalidArg;
      const v = valueOf(value);
      if (!(v instanceof JSBigInt)) return Status.BigIntExpected;
      poke(result, 0, v.low64());
      return tell(isLossless, v.size <= 1 && fits(v));
    });
  reader("napi_get_value_bigint_int64", v => v.size === 0 || v.digits[0] <= (v.isNegative ? 0x8000000000000000n : 0x7fffffffffffffffn));
  reader("napi_get_value_bigint_uint64", v => !v.isNegative);
  define("napi_get_value_bigint_words", Bar.Collecting, (env, value, sign, count, words) => {
    if (value === 0n || count === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (!(v instanceof JSBigInt)) return Status.BigIntExpected;
    if ((sign === 0n) !== (words === 0n)) return Status.InvalidArg;
    if (sign !== 0n) poke32(sign, 0, v.isNegative ? 1 : 0);
    for (let i = 0; words !== 0n && i < v.size && u64(i) < peek(count); i++) poke(words, i * 8, v.digits[i]);
    return giveWord(count, u64(v.size));
  });
}

// ── strings ──

function lengthAt(text: u64, how: Encoding): u64 {
  if (how !== Encoding.Utf16) return libc(local.common, C.Length, text);
  let end = text;
  while ((peek8(end) | peek8(end, 1)) !== 0) end = at(end, 2);
  return wrapU64(end - text) >> 1n;
}

function stringAt(text: u64, length: u64, how: Encoding): string {
  const units = length === AUTO_LENGTH ? lengthAt(text, how) : length;
  if (units > u64(E.MAX_STRING_LENGTH)) E.throwRange("Out of memory");
  if (how === Encoding.Utf8) return textOf(text, units);
  return how === Encoding.Latin1 ? latin1(foreignView(text, size(units))) : utf16(foreignView(text, size(units) * 2));
}

function isText(text: u64, length: u64): boolean {
  return text === 0n ? length === 0n : length === AUTO_LENGTH || length <= 2147483647n;
}

function copyOut(s: string, how: Encoding, buffer: u64, room: u64, result: u64): Status {
  if (buffer === 0n) return result === 0n ? Status.InvalidArg : giveWord(result, u64(how === Encoding.Utf8 ? utf8Length(flat(s)) : s.length));
  if (room === 0n) return giveWord(result, 0n);
  const most = u64(s.length) * 3n;
  const units = size(room - 1n < most ? room - 1n : most);
  const written = encodeInto(s, how, foreignView(buffer, how === Encoding.Utf16 ? units * 2 : units));
  poke8(wrapU64(buffer + u64(written)), 0, 0);
  if (how === Encoding.Utf16) poke8(wrapU64(buffer + u64(written)), 1, 0);
  return giveWord(result, u64(how === Encoding.Utf16 ? Math.trunc(written / 2) : written));
}

function defineStringsIn(name: string, how: Encoding): void {
  for (const prefix of ["napi_create_string_", "node_api_create_property_key_"]) {
    define(
      prefix + name,
      0,
      (env, text, length, result) => (result === 0n || !isText(text, length) ? Status.InvalidArg : give(result, stringAt(text, length, how))),
      Status.GenericFailure,
    );
  }
  define("napi_get_value_string_" + name, Bar.Collecting, (env, value, buffer, room, result) => {
    if (value === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    return typeof v === "string" ? copyOut(v, how, buffer, room, result) : Status.StringExpected;
  });
  if (how === Encoding.Utf8) return;
  define("node_api_create_external_string_" + name, 0, (env, text, length, finalizer, hint, result, float, rest) => {
    if (result === 0n || !isText(text, length)) return Status.InvalidArg;
    const made = stringAt(text, length, how);
    tell(onStack(rest), false);
    give(result, made);
    if (finalizer !== 0n && made.length > 1) env.whenCollected(made, new Finalizer(env, finalizer, text, hint));
    else if (finalizer !== 0n) callForeignWith(finalizer, env.address, text, hint, 0n);
    return Status.Ok;
  });
}

function defineSymbols(): void {
  define("napi_create_symbol", Bar.Collecting, (env, description, result) => {
    if (result === 0n) return Status.InvalidArg;
    const text = description === 0n ? undefined : valueOf(description);
    if (description !== 0n && typeof text !== "string") return Status.StringExpected;
    return give(result, new E.JSSymbol(typeof text === "string" ? text : undefined));
  });
  define("node_api_symbol_for", Bar.Collecting, (env, text, length, result) =>
    result === 0n || (text === 0n && length !== 0n) ? Status.InvalidArg : give(result, registeredSymbol(textOf(text, length))),
  );
  define("napi_create_date", Bar.Gate, (env, result, b, c, d, e, float) => {
    if (result === 0n) return Status.InvalidArg;
    return give(result, new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), timeClip(numberOf(float))));
  });
  test("napi_is_date", Bar.Collecting, v => v instanceof DateObject);
  define("napi_get_date_value", Bar.Gate, (env, value, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    return v instanceof DateObject ? giveWord(result, bitsOf(v.time)) : Status.DateExpected;
  });
  define("napi_create_external", Bar.Gate, (env, data, finalizer, hint, result) => {
    if (result === 0n) return Status.InvalidArg;
    const made = new External(data);
    if (finalizer !== 0n) env.whenCollected(made, new Finalizer(env, finalizer, data, hint));
    return give(result, made);
  });
  define("napi_get_value_external", Bar.Collecting, (env, value, result) => {
    const v = value === 0n || result === 0n ? undefined : valueOf(value);
    return v instanceof External ? giveWord(result, v.data) : Status.InvalidArg;
  });
}

// ── errors ──

export function errorOf(proto: JSObject, code: string | null, message: string): JSObject {
  const made = newError(message, proto);
  if (code !== null) made.append("code", code, P.All);
  return made;
}

function defineErrorsOf(prefix: string, kind: string, protoIn: Own<(r: E.Realm) => JSObject>): void {
  const errorIn = (env: Env, code: string | null, message: string): JSObject => errorOf(protoIn(env.realm), code, message);
  define(prefix + "create_" + kind, Bar.Collecting, (env, code, message, result) => {
    if (result === 0n || message === 0n) return Status.InvalidArg;
    const [name, text] = [code === 0n ? null : valueOf(code), valueOf(message)];
    if (typeof text !== "string" || (code !== 0n && typeof name !== "string")) return Status.StringExpected;
    return give(result, errorIn(env, typeof name === "string" ? name : null, text));
  });
  define(prefix + "throw_" + kind, Bar.Gate, (env, code, message) => {
    if (message === 0n) return Status.InvalidArg;
    env.schedule(errorIn(env, code === 0n ? null : textOf(code), textOf(message)));
    return Status.Ok;
  });
}

function defineErrors(): void {
  defineErrorsOf("napi_", "error", r => r.errorProto);
  defineErrorsOf("napi_", "type_error", r => r.typeErrorProto);
  defineErrorsOf("napi_", "range_error", r => r.rangeErrorProto);
  defineErrorsOf("node_api_", "syntax_error", r => r.syntaxErrorProto);
  test("napi_is_error", Bar.Collecting, v => v instanceof E.ErrorObject);
  define("napi_throw", Bar.Gate | Bar.Collecting, (env, error) => (error === 0n ? Status.InvalidArg : (env.schedule(valueOf(error)), Status.Ok)));
  define("napi_is_exception_pending", Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : tell(result, env.hasPending)));
  define("napi_get_and_clear_last_exception", Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : give(result, env.takePending())));
  define("napi_fatal_exception", Bar.Gate, (env, error) => (error === 0n ? Status.InvalidArg : (E.host.report(valueOf(error)), Status.Ok)));
}

/** It leaves the status as it is. */
export function getLastError(address: u64, result: u64): Status {
  const env = envAt(address);
  if (env === null) return Status.InvalidArg;
  if (result === 0n) return (env.status = Status.InvalidArg);
  describeError(local.common, address, env.status, result);
  return Status.Ok;
}

// ── promises ──

class Deferred {
  readonly promise: E.JSPromise = E.newPromise();
  readonly owner: Owner | null = currentOwner();
}

const deferred = new Map<u64, Deferred>();
let lastDeferred: u64 = 0n;

function conclusion(name: string, settle: Own<(promise: E.JSPromise, v: JS) => void>): void {
  define(
    name,
    0,
    (env, handle, value) => {
      const it = deferred.get(handle);
      if (it === undefined) return Status.InvalidArg;
      if (it.owner?.isStopped === true) return deferred.delete(handle), Status.Ok;
      let status = Status.Ok;
      env.onBehalf(it.owner, () => {
        status = env.refusal(Bar.Gate);
        if (status !== Status.Ok) return;
        deferred.delete(handle);
        E.attempt(
          () => settle(it.promise, valueOf(value)),
          thrown => ((status = Status.GenericFailure), env.caught(thrown)),
        );
      });
      return status;
    },
    Status.GenericFailure,
  );
}

function definePromises(): void {
  define("napi_create_promise", Bar.Gate, (env, handle, result) => {
    if (handle === 0n || result === 0n) return Status.InvalidArg;
    const made = new Deferred();
    deferred.set((lastDeferred = wrapU64(lastDeferred + 16n)), made);
    poke(handle, 0, lastDeferred);
    return give(result, made.promise);
  });
  conclusion("napi_resolve_deferred", (promise, v) => promise.resolve(v));
  conclusion("napi_reject_deferred", (promise, v) => promise.reject(v));
  test("napi_is_promise", Bar.Collecting, v => v instanceof E.JSPromise);
}

// ── scopes ──

class Unescaped {}
const UNESCAPED = new Unescaped();

function defineScopes(): void {
  define("napi_open_handle_scope", Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : giveWord(result, u64(begin()))));
  define("napi_open_escapable_handle_scope", Bar.Collecting, (env, result) => {
    if (result === 0n) return Status.InvalidArg;
    pushed(UNESCAPED);
    return giveWord(result, u64(begin()));
  });
  for (const name of ["napi_close_handle_scope", "napi_close_escapable_handle_scope"]) {
    define(name, Bar.Collecting, (env, scope) => {
      if (scope !== 0n && low(scope) < top()) backTo(low(scope));
      return Status.Ok;
    });
  }
  define("napi_escape_handle", Bar.Collecting, (env, scope, value, result) => {
    if (result === 0n || scope === 0n) return Status.InvalidArg;
    const place = low(scope - 1n);
    if (valueAt(place) !== UNESCAPED) return Status.EscapeCalledTwice;
    const handle = putAt(place, value === 0n ? undefined : valueOf(value));
    return giveWord(result, value === 0n ? 0n : handle);
  });
}

// ── the environment ──

class Posted extends Task {
  constructor(
    private readonly env: Env,
    private readonly f: u64,
    private readonly data: u64,
    private readonly hint: u64,
  ) {
    super();
  }

  run(): void {
    posted.delete(this);
    if (!local.hasCleanedUp) this.env.finalize(this.f, this.data, this.hint);
  }
}

const posted = new Set<Posted>();

export function runPosted(): void {
  for (const each of posted) each.run();
}

let unreported = 0;

/** The collector is to hurry up. */
export function notePressure(bytes: u64): void {
  unreported += size(bytes);
  if (unreported < 1048576) return;
  abandoned(Math.trunc(unreported / 2));
  unreported = 0;
}

function defineEnvironment(): void {
  define("node_api_post_finalizer", 0, (env, f, data, hint) => {
    const task = new Posted(env, f, data, hint);
    posted.add(task);
    if (!local.isStopped) soon(task, null);
    return Status.Ok;
  });
  define("napi_set_instance_data", 0, (env, data, finalizer, hint) => {
    poke(env.address, Outer.InstanceData, data);
    env.finalizeInstance = finalizer;
    env.instanceHint = hint;
    return Status.Ok;
  });
  define("napi_adjust_external_memory", 0, (env, change, result) => {
    if (result === 0n) return Status.InvalidArg;
    if (wrapI64(change) > 0n) notePressure(change);
    return giveWord(result, (env.externalMemory = wrapU64(env.externalMemory + change)));
  });
  define("napi_get_node_version", 0, (env, result) => (result === 0n ? Status.InvalidArg : giveWord(result, at(local.common, Common.NodeVersion))));
  define("napi_get_uv_event_loop", 0, (env, result) => (result === 0n ? Status.InvalidArg : giveWord(result, local.box)));
  define("node_api_get_module_file_name", 0, (env, result) => (result === 0n ? Status.InvalidArg : giveWord(result, env.fileName)));
  define("napi_async_init", 0, (env, resource, name, result) => (result === 0n ? Status.InvalidArg : giveWord(result, env.address)));
  define("napi_async_destroy", 0, () => Status.Ok);
  define("napi_add_env_cleanup_hook", 0, (env, f, data) => (f !== 0n && env.addHook(f, data, false), Status.Ok));
  define("napi_remove_env_cleanup_hook", 0, (env, f, data) => (env.removeHook(f, data, 0n), Status.Ok));
  define("napi_add_async_cleanup_hook", 0, (env, f, data, result) => (f === 0n ? Status.Ok : giveWord(result, env.addHook(f, data, true))));
  define(
    "napi_run_script",
    Bar.Gate,
    (env, script, result) => {
      if (script === 0n || result === 0n) return Status.InvalidArg;
      const text = valueOf(script);
      if (typeof text !== "string") return Status.StringExpected;
      E.expectLenience();
      return give(result, E.evaluateScript(text, ""));
    },
    Status.GenericFailure,
  );
}

export function removeAsyncHook(handle: u64): Status {
  if (handle === 0n) return Status.InvalidArg;
  const env = envAt(peek(handle));
  env?.removeHook(0n, 0n, handle);
  libc(local.common, C.Free, handle);
  return Status.Ok;
}

export function defineValues(): void {
  defineNumbers();
  defineBigInts();
  defineStringsIn("latin1", Encoding.Latin1);
  defineStringsIn("utf8", Encoding.Utf8);
  defineStringsIn("utf16", Encoding.Utf16);
  defineSymbols();
  defineErrors();
  definePromises();
  defineScopes();
  defineEnvironment();
}
