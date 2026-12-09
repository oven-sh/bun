"use dough";
import { heldAsInt32, int, numberOf, utf8Length, wrapI64, wrapU64, i64 } from "dough";
import { nameOfCode, Rc, Type } from "../../../bun/sqlite/codes.ts";
import { Connection, Failure, permissions } from "../../../bun/sqlite/connection.ts";
import { Call, LONGEST, Self, User } from "../../../bun/sqlite/library.ts";
import type { Pointer } from "../../../bun/sqlite/library.ts";
import { offsetAt } from "../../builtins/date-zone.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { trap, Trap } from "../../wasm/trap.ts";
import { report } from "../builtins.ts";
import { newUint8Array } from "../net/shared.ts";
import { bytesOf } from "../system.ts";

export const UNSUPPORTED = -1;
export const ABORT = 2;
const DENY = 1;
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();

export function errorOf(failure: Failure): E.ErrorObject {
  const e = realm.newError(realm.errorProto, failure.message);
  e.trace = E.captureTrace(undefined);
  e.append("name", "SQLiteError", P.Hidden);
  const code = nameOfCode(failure.code);
  if (code !== "") e.append("code", code, P.Enumerable);
  e.append("errno", failure.code, P.Enumerable);
  e.append("byteOffset", failure.offset, P.Enumerable);
  return e;
}

export class Defined {
  constructor(
    readonly name: string,
    readonly hasSafeIntegers: boolean,
    /** The function, or the step of an aggregate. */
    readonly step: JS,
    readonly start: JS,
    readonly inverse: JS,
    readonly result: JS,
  ) {}
}

class Accumulator {
  value: JS = undefined;
  isWindow = false;
}

class Thrown {
  constructor(readonly value: JS) {}
}

export class Database extends Loose {
  readonly defined = new Map<i32, Defined>();
  readonly accumulators = new Map<i32, Accumulator>();
  private lastNumber: i32 = 0;
  /** For insertions, updates and deletions. */
  readonly hooks: JS[] = [null, null, null];
  wrapper: JS = undefined;
  hasSafeIntegers = false;
  /** By what SQLite has called. */
  thrown: Thrown | null = null;
  /** If the step of an aggregate returns undefined */
  keepsAccumulator = true;
  selfOfStart: JS = undefined;

  constructor(readonly connection: Connection) {
    super(E.rootShape(null));
  }

  className(): string {
    return "SQLDatabase";
  }

  nextNumber(): i32 {
    return (this.lastNumber = (this.lastNumber % 0x7fffffff) + 1);
  }

  addFunction(name: string, hasSafeIntegers: boolean, step: JS, start: JS, inverse: JS, result: JS): i32 {
    const number = this.nextNumber();
    this.defined.set(number, new Defined(name, hasSafeIntegers, step, start, inverse, result));
    return number;
  }

  dropCallbacks(): void {
    this.defined.clear();
    this.accumulators.clear();
    this.hooks.fill(null);
    this.wrapper = undefined;
  }

  expectIdle(): void {
    const c = this.connection;
    if (c.isInCallback) E.throwType("This database connection is busy executing a query");
    if (c.hasOrphans) this.finalizeOrphans();
  }

  finalizeOrphans(): void {
    "use cold";
    using(this, () => {
      this.connection.finalizeOrphans(true);
      const thrown = this.thrown;
      this.thrown = null;
      if (thrown !== null) report(thrown.value);
      this.connection.closeIfDrained();
    });
  }

  rethrow(): void {
    const thrown = this.thrown;
    if (thrown === null) return;
    this.thrown = null;
    throw thrown.value;
  }

  fail(offsetBase: int = 0): never {
    "use cold";
    this.rethrow();
    throw errorOf(this.connection.failure(offsetBase));
  }

  /** Nothing may use the connection meanwhile. */
  busyWith<T>(script: () => T): T {
    const before = this.connection.isInCallback;
    this.connection.isInCallback = true;
    try {
      return script();
    } finally {
      this.connection.isInCallback = before;
    }
  }

  callBack(f: JS, values: JS[], self: JS = undefined): JS {
    return this.busyWith(() => E.callWith(f, self, values));
  }

  argument(value: Pointer, isSafe: boolean): JS {
    return toJS(this.connection.lib, value, isSafe);
  }

  give(context: Pointer, f: Defined, v: JS): void {
    if (fromJS(this.connection.lib, context, 0, v, f.hasSafeIntegers) === UNSUPPORTED)
      E.throwType("User-defined function " + f.name + "() returned an invalid value");
  }

  authorize(action: i32, names: JS[]): i32 {
    return Rc.Ok;
  }

  wantsTable(name: string): boolean {
    return true;
  }

  resolve(conflict: i32): i32 {
    return ABORT;
  }

  finished(stmt: Pointer, nanoseconds: number): void {}
}

/** The one that SQLite is working for. */
let running: Database | null = null;

/**
 * `depth` is what the stack pointer of SQLite was. If it is not back there, the exception has gone through its code, which does not expect
 * any.
 */
function outward(d: Database, thrown: unknown, depth: u64): unknown {
  "use cold";
  d.thrown = null;
  if (!(thrown instanceof Trap) && (d.connection.db === 0 || d.connection.lib.first === depth)) return thrown;
  d.connection.crashed();
  d.dropCallbacks();
  return thrown instanceof Trap ? errorOf(new Failure(Rc.Internal, "SQLite has crashed: " + thrown.message, -1)) : thrown;
}

/** All calls of the library for a script go through this. */
export function using<T>(d: Database, body: () => T): T {
  const before = running;
  const depth = d.connection.lib.first;
  running = d;
  try {
    const result = body();
    running = before;
    return result;
  } catch (e) {
    running = before;
    throw outward(d, e, depth);
  }
}

/** No script is to hear of it. */
export function unattended(c: Connection, act: () => void): void {
  const before = running;
  running = null;
  c.quietly(act);
  running = before;
}

export function integerToJS(bits: u64, isSafe: boolean): JS {
  if (isSafe) return E.bigFromI64(bits);
  const x = wrapI64(bits);
  return x >= -2147483648n && x <= 2147483647n ? int(x) : Number(x);
}

export function toJS(lib: Self, value: Pointer, isSafe: boolean): JS {
  const type = lib.sqlite3_value_type(value);
  if (type === Type.Integer) return integerToJS(lib.sqlite3_value_int64(value), isSafe);
  if (type === Type.Float) return numberOf(lib.sqlite3_value_double(value));
  if (type !== Type.Text && type !== Type.Blob) return null;
  const bytes = contentOf(lib, value, type);
  return type === Type.Text ? decoder.decode(bytes) : newUint8Array(bytes.slice());
}

export function contentOf(lib: Self, value: Pointer, type: Type): Lasting<Uint8Array> {
  const length = lib.sqlite3_value_bytes(value);
  if (length > LONGEST) trap("Too long a value");
  const p = length <= 0 ? 0 : type === Type.Text ? lib.sqlite3_value_text(value) : lib.sqlite3_value_blob(value);
  return lib.bytes(p, p === 0 ? 0 : length);
}

/** To a parameter of the statement `to` or, if `i` is 0, as the result of the function that has the context `to`. */
export function fromJS(lib: Self, to: Pointer, i: i32, v: JS, isSafe: boolean): i32 {
  if (heldAsInt32(v)) return putInteger(lib, to, i, wrapU64(i64(v)));
  if (typeof v === "number") {
    if (Number.isSafeInteger(v) && !Object.is(v, -0)) return putInteger(lib, to, i, wrapU64(i64(v)));
    return i > 0 ? lib.sqlite3_bind_double(to, i, v) : (lib.sqlite3_result_double(to, v), 0);
  }
  if (typeof v === "string") {
    const length = utf8Length(v);
    if (length >= 2 ** 31) E.throwRange("Out of memory");
    const p = lib.malloc(length > LONGEST ? 0 : length | 0);
    if (p === 0) E.throwRange("Out of memory");
    if (length <= LONGEST) encoder.encodeInto(v, lib.bytes(p, length | 0));
    return i > 0 ? lib.bindText(to, i, p, length | 0) : (lib.resultText(to, p, length | 0), 0);
  }
  if (v == null) return i > 0 ? lib.sqlite3_bind_null(to, i) : (lib.sqlite3_result_null(to), 0);
  if (typeof v === "boolean") return putInteger(lib, to, i, v ? 1n : 0n);
  if (v instanceof E.JSBigInt) {
    if (isSafe && E.compareBigs(v, E.bigFromI64(v.low64())) !== 0) E.throwRange("BigInt value '" + E.bigToString(v, 10) + "' is out of range");
    return putInteger(lib, to, i, v.low64());
  }
  if (!(v instanceof E.BufferView || v instanceof E.BufferObject)) return UNSUPPORTED;
  const length = Math.min(bytesOf(v, "").length, LONGEST + 1);
  const p = lib.malloc(length > LONGEST ? 0 : length);
  if (p === 0) E.throwRange("Out of memory");
  if (length <= LONGEST) lib.bytes(p, length).set(bytesOf(v, ""));
  return i > 0 ? lib.bindBlob(to, i, p, length) : (lib.resultBlob(to, p, length), 0);
}

function putInteger(lib: Self, to: Pointer, i: i32, bits: u64): i32 {
  return i > 0 ? lib.sqlite3_bind_int64(to, i, bits) : (lib.sqlite3_result_int64(to, bits), 0);
}

export function hookFor(operation: JS): int {
  return operation === 18 ? 0 : operation === 23 ? 1 : operation === 9 ? 2 : -1;
}

function argumentsOf(d: Database, into: JS[], f: Defined, count: i32, values: Pointer): void {
  if (count > 1000) trap("Too many arguments");
  for (let i = 0; i < count; i++) into.push(d.argument(d.connection.lib.get32((values + i * 4) | 0), f.hasSafeIntegers));
}

/** SQLite keeps its number. */
function accumulatorOf(d: Database, context: Pointer, f: Defined): Accumulator | null {
  const lib = d.connection.lib;
  const place = lib.sqlite3_aggregate_context(context, 4);
  if (place === 0) return null;
  const known = d.accumulators.get(lib.get32(place));
  if (known !== undefined) return known;
  const made = new Accumulator();
  const number = d.nextNumber();
  d.accumulators.set(number, made);
  lib.set32(place, number);
  made.value = E.isCallable(f.start) ? d.callBack(f.start, [], d.selfOfStart) : f.start;
  return made;
}

function perform(d: Database, how: Call, context: Pointer, f: Defined, count: i32, values: Pointer): void {
  const given: JS[] = [];
  if (how === Call.Function) {
    argumentsOf(d, given, f, count, values);
    return d.give(context, f, d.callBack(f.step, given));
  }
  const a = accumulatorOf(d, context, f);
  if (a === null || (how === Call.Final && a.isWindow)) return;
  given.push(a.value);
  if (how === Call.Value || how === Call.Final) {
    a.isWindow = how === Call.Value;
    return d.give(context, f, f.result === undefined ? a.value : d.callBack(f.result, given, d.selfOfStart));
  }
  argumentsOf(d, given, f, count, values);
  const next = d.callBack(how === Call.Step ? f.step : f.inverse, given);
  if (next !== undefined || !d.keepsAccumulator) a.value = next;
}

function passOnTrap(d: Database): void {
  const thrown = d.thrown?.value;
  if (thrown instanceof Trap) throw thrown;
  if (d.connection.hasCrashed) trap("Another connection has taken it down");
}

function asking(otherwise: i32, ask: (d: Database) => i32): i32 {
  const d = permissions.forbidsScript ? null : running;
  if (d === null || d.thrown !== null) return otherwise;
  const answer = E.attempt<i32>(
    () => ask(d),
    thrown => ((d.thrown = new Thrown(thrown)), otherwise),
  );
  passOnTrap(d);
  return answer;
}

export class Script extends User {
  called(lib: Self, how: Call, context: Pointer, which: i32, count: i32, values: Pointer): void {
    const d = permissions.forbidsScript ? null : running;
    const f = d?.defined.get(which);
    if (d !== null && f !== undefined && d.thrown === null) {
      E.attempt(
        () => perform(d, how, context, f, count, values),
        thrown => void (d.thrown = new Thrown(thrown)),
      );
      passOnTrap(d);
    }
    if (d === null || f === undefined || d.thrown !== null) lib.sqlite3_result_error(context, lib.sqlite3_errstr(1), 0);
    const place = how === Call.Final ? lib.sqlite3_aggregate_context(context, 0) : 0;
    if (place !== 0) running?.accumulators.delete(lib.get32(place));
  }

  dropped(which: i32): void {
    running?.defined.delete(which);
  }

  updated(operation: i32, schema: string, table: string, row: u64): void {
    const d = permissions.forbidsScript ? null : running;
    if (d === null || d.thrown !== null || hookFor(operation) < 0) return;
    const hook = d.hooks[hookFor(operation)];
    if (hook === null) return;
    d.busyWith(() => E.attempt(() => void E.callWith(hook, d.wrapper, [d.wrapper, table, integerToJS(row, d.hasSafeIntegers), schema]), report));
    passOnTrap(d);
  }

  authorize(action: i32, names: (string | null)[]): i32 {
    return asking(DENY, d => d.authorize(action, names.map<JS>(name => name)));
  }

  finished(stmt: Pointer, nanoseconds: number): void {
    running?.finished(stmt, nanoseconds);
  }

  wantsTable(name: string): boolean {
    return asking(0, d => (d.wantsTable(name) ? 1 : 0)) !== 0;
  }

  resolveConflict(conflict: i32): i32 {
    return asking(ABORT, d => d.resolve(conflict));
  }

  zoneOffset(time: int): i32 {
    return Math.trunc(offsetAt(time * 1000) / 1000) | 0;
  }
}
