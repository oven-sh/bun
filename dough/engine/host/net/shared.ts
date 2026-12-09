"use dough";
import { getenv, withUtf8 } from "dough";
import { loop, soon, Task } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute, newDOMException } from "../../web/dom-exception.ts";
import { bufferPrototype, builtin } from "../builtins.ts";
import { enterContext } from "../graphs.ts";
import { enter, leave } from "../loop.ts";
import { succeeded } from "../processes.ts";
import { bytesOf, errorWithCode, newError, optionOf, specificType, typeError } from "../system.ts";
import { wrongProperty } from "../validators.ts";
import { parsed } from "./url.ts";
import { toWellFormed } from "../../builtins/string.ts";
import { bufferOf } from "../buffers.ts";
import { eachGlobal, former, withGlobal } from "../renewal.ts";
import type { BlobObject } from "./blob.ts";
import { copyToSend } from "../../../bun/sys/rooms.ts";

export { newError };

/** A class whose instances are native. */
export function refuseThis(name: string, self: JS): never {
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", "Expected this to be instanceof " + name + (self === undefined ? "" : ", but received " + specificType(self)));
}

export class Native<T extends JSObject> {
  readonly proto: JSObject;

  constructor(
    readonly name: Atom,
    private readonly cast: (v: JS) => T | null,
    above: JSObject = realm.objectProto,
  ) {
    this.proto = E.newProto(above);
  }

  method(name: Atom, arity: u8, body: Own<(self: T, args: Args) => JS>, flags: u8 = P.Enumerable | P.Writable): void {
    const f = E.newNative(name, arity, (self, args) => {
      const own = this.cast(self);
      return own !== null ? body(own, args) : refuseThis(this.name, self);
    });
    this.proto.append(name, f, flags);
  }

  disposes(how: Own<(self: JS) => JS>): void {
    this.proto.append(E.symDispose, E.newNative("[Symbol.dispose]", 0, self => how(self)), P.Hidden);
  }

  disposesLike(name: Atom): void {
    const f = this.proto.getProp(name);
    this.disposes(self => E.call0(f, self));
  }

  private checked(self: JS, name: Atom, kind: string): T {
    return this.cast(self) ?? E.throwType("The " + this.name + "." + name + " " + kind + " can only be used on instances of " + this.name);
  }

  getter(name: Atom, get: Own<(self: T) => JS>, flags: u8 = P.Enumerable, peeks: E.Peek = E.Peek.Nothing): void {
    const getter = E.newNative("get " + name, 0, self => get(this.checked(self, name, "getter")));
    getter.peeks = peeks;
    this.proto.append(name, new Attribute(getter, undefined), flags | P.Accessor);
  }

  field(name: Atom, get: Own<(self: T) => JS>, set: Own<(self: T, value: JS) => void>): void {
    const getter = E.newNative("get " + name, 0, self => get(this.checked(self, name, "getter")));
    const setter = E.newNative("set " + name, 1, (self, args) => void set(this.checked(self, name, "setter"), args.at(0)));
    this.proto.append(name, new Attribute(getter, setter), P.Enumerable | P.Accessor);
  }

  /** The constructor */
  finish(arity: u8, make: Own<(args: Args, shape: E.Shape) => JSObject>): JSObject {
    const shape = E.rootShape(this.proto);
    let c: JSObject | null = null;
    c = E.constructor(this.name, arity, this.proto, (self, args, newTarget) => {
      if (newTarget === undefined) throw errorWithCode(realm.typeErrorProto, "ERR_ILLEGAL_CONSTRUCTOR", this.name + " constructor cannot be invoked without 'new'");
      return make(args, newTarget === c ? shape : E.shapeFor(newTarget, () => shape));
    });
    E.tag(this.proto, this.name);
    return c;
  }

  /** For what scripts cannot make. */
  seal(): E.Shape {
    E.tag(this.proto, this.name);
    return E.rootShape(this.proto);
  }
}

/** They cannot be deleted, and `prototype` comes after them. */
export function staticsFirst(c: JSObject): void {
  const proto = c.getProp("prototype");
  c.remove(c.shape.find("prototype"));
  for (const key of c.ownKeys().slice(2)) c.setFlags(c.shape.find(key), P.Enumerable | P.Writable);
  c.append("prototype", proto, 0);
}

/** What can be a body by becoming a blob */
export abstract class BlobMaker extends E.Loose {
  abstract toBlob(): BlobObject;
}

export function refuse(message: string): never {
  throw typeError(message);
}

export function systemError(error: int, call: string, path: string): JSObject {
  const e = E.attempt<JS>(() => succeeded(error, call, path), thrown => thrown);
  return e instanceof JSObject ? e : newError(call);
}

export function todo(message: string): never {
  const e = newError(message);
  e.append("name", "TODOError", P.All);
  throw e;
}

export function abortError(message: string = "The operation was aborted."): JSObject {
  return newDOMException("AbortError", message);
}

export function resolved(value: JS): JSPromise {
  const promise = E.newPromise();
  promise.resolve(value);
  return promise;
}

export function rejected(reason: JS): JSPromise {
  const promise = E.newPromise();
  promise.reject(reason);
  return promise;
}

export function promiseOf(make: () => JS): JSPromise {
  return E.attempt<JSPromise>(
    () => {
      const made = make();
      return made instanceof JSPromise ? made : resolved(made);
    },
    thrown => rejected(thrown),
  );
}

/** A promise for what `next` makes of what `promise` is fulfilled with. */
export function then(promise: JSPromise, next: Own<(value: JS) => JS>): JSPromise {
  const result = E.newPromise();
  promise.whenSettled(
    value =>
      E.attempt(
        () => result.resolve(next(value)),
        thrown => result.reject(thrown),
      ),
    reason => result.reject(reason),
  );
  return result;
}

class Failing extends Task {
  readonly promise: JSPromise = E.newPromise();

  constructor(private readonly make: () => JS) {
    super();
  }

  run(): void {
    this.promise.reject(E.attempt<JS>(this.make, thrown => thrown));
  }
}

/** As what Bun leaves to another thread is */
export function rejectedLater(make: Own<() => JS>): JSPromise {
  const failing = new Failing(make);
  soon(failing);
  return failing.promise;
}

class Succeeding extends Task {
  readonly promise: JSPromise = E.newPromise();

  constructor(private readonly value: JS) {
    super();
  }

  run(): void {
    this.promise.fulfill(this.value);
  }
}

export function fulfilledLater(value: JS): JSPromise {
  const succeeding = new Succeeding(value);
  soon(succeeding);
  return succeeding.promise;
}

/** What has been put on Object.prototype does not count. */
export function option(o: JSObject, key: E.Key): JS {
  "use inline";
  return optionOf(o, key);
}

export function stringish(o: JSObject, key: Atom): string {
  const v = option(o, key);
  if (v instanceof E.JSSymbol) refuse('The "' + key + '" property must be of type string. Received a symbol');
  return v == null || v === false ? "" : E.toStr(v);
}

/** What is neither null, nor undefined, nor the empty string. */
export function given(o: JSObject, key: Atom): JS {
  const v = option(o, key);
  return v === null || v === "" ? undefined : v;
}

export function isBinary(v: JS): boolean {
  return v instanceof E.BufferView || v instanceof E.BufferObject;
}

const encoder = new TextEncoder();

export function utf8(text: string): Uint8Array {
  E.expectRoomForUtf8(text);
  return encoder.encode(text);
}

function withText<T>(text: string, use: (bytes: Uint8Array) => T): T {
  E.expectRoomForUtf8(text);
  return withUtf8(text, use);
}

export function joined(parts: string[], separator: string): string {
  if (parts.reduce<int>((sum, part) => sum + part.length + separator.length, 0) > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  return parts.join(separator);
}

export function copyOf(bytes: Uint8Array): Uint8Array {
  E.byteCount(bytes.length);
  return bytes.slice();
}

export function copyForThread(bytes: Uint8Array): Uint8Array {
  E.byteCount(bytes.length);
  return copyToSend(bytes);
}

/** Nobody else can change it in the meantime. */
export function isOurs(chunk: JS): boolean {
  return chunk instanceof E.BufferView || chunk instanceof E.BufferObject ? chunk.block.isOurs() : true;
}

/** `use` cannot call a script, which could take the bytes away. One can have run before it. */
export function withBytes<T>(chunk: JS, use: (bytes: Uint8Array) => T): T {
  if (typeof chunk === "string") return withText(chunk, use);
  if (chunk instanceof E.StringObject) return withText(E.toStr(chunk), use);
  if (isBinary(chunk)) return use(bytesOf(chunk, "data"));
  throw errorWithCode(realm.typeErrorProto, chunk == null ? "ERR_STREAM_NULL_VALUES" : "ERR_INVALID_ARG_TYPE", "write() expects a string, ArrayBufferView, or ArrayBuffer");
}

export function newUint8Array(bytes: Own<Uint8Array>): JSObject {
  return E.newBytes(E.blockOf(bytes));
}

let hasBuffers = false;

export function newNodeBuffer(bytes: Own<Uint8Array>): JSObject {
  hasBuffers ||= E.attempt(() => bufferPrototype() !== realm.objectProto, () => false);
  return hasBuffers ? bufferOf(bytes) : newUint8Array(bytes);
}

/** As the processor converts it. */
export function toInt64Text(n: number): string {
  return Math.abs(n) < 9223372036854775808 ? E.toStr(Math.trunc(n) + 0) : "-9223372036854775808";
}

export function isInteger(v: JS): v is number {
  return typeof v === "number" && Number.isSafeInteger(v);
}

export function sizeText(size: number): string {
  if (size < 512) return size === 0 ? "0 KB" : size + " bytes";
  const magnitude = Math.floor(Math.floor(Math.log2(size)) / 9) | 0;
  const value = size / 1000 ** magnitude;
  return value.toFixed(value - Math.trunc(value) <= 0.1 ? 1 : 2) + " " + " KMGTPEZY"[magnitude] + "B";
}

/** A module in js/ that helps out. */
class Script {
  private exports: JSObject | null = null;

  constructor(private readonly name: string) {
    eachGlobal<JSObject | null>(it => former(this.exports, (this.exports = it)), () => null);
  }

  call(name: Atom, a: JS = undefined, b: JS = undefined, c: JS = undefined): JS {
    enter();
    try {
      this.exports ??= builtin(this.name) as JSObject;
      return E.call3(this.exports.getProp(name), undefined, a, b, c);
    } finally {
      leave();
    }
  }

  test(name: Atom, a: JS): boolean {
    return this.call(name, a) === true;
  }

  object(name: Atom, a: JS = undefined, b: JS = undefined, c: JS = undefined): JSObject {
    return E.toObject(this.call(name, a, b, c));
  }
}
export const pages = new Script("internal/pages");
export const files = new Script("internal/blob-files");
export const certificates = new Script("internal/certificates");
export const pkcs12 = new Script("internal/pkcs12");
export const cookies = new Script("internal/cookies");
export const crontab = new Script("internal/crontab");

/** Empty if it is no URL. */
export function hrefOf(text: string): string {
  return parsed(toWellFormed(text), null)?.href ?? "";
}

export const shared = { binding: null as JSObject | null };

/** Of the environment, as scripts have left it. Empty if there is none. */
/** `known` has what `read` has found, until it changes. */
export const variables = { known: new Map<string, string>(), read: null as ((name: Atom) => JS) | null };
withGlobal(() => variables.known.clear());

export function variable(name: Atom): string {
  const v = variables.known.get(name) ?? E.attempt<JS>(() => (variables.read === null ? getenv(name) : variables.read(name)), () => undefined);
  return typeof v === "string" ? v : "";
}

export function typeErrorWith(code: string, message: string): JSObject {
  return errorWithCode(realm.typeErrorProto, code, message);
}

export function outOfRange(name: string, must: string, v: JS): never {
  throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", 'The value of "' + name + '" is out of range. It must be ' + must + ". Received " + E.describe(v));
}

export function integerIn(v: JS, name: string, least: int, most: int): int {
  if (typeof v !== "number") refuse('The "' + name + '" property must be of type number. Received ' + E.typeOf(v));
  if (Math.floor(v) !== v) refuse('The "' + name + '" property must be of type integer. Received number');
  return v < least || v > most ? outOfRange(name, ">= " + least + " and <= " + most, v) : ((v + 0) as int);
}

/** What `new String` has made counts as a string. */
export function unwrapped(v: JS): JS {
  return v instanceof E.StringObject ? E.toStr(v) : v;
}

export function strictBoolean(o: JSObject, name: Atom): boolean | undefined {
  const v = option(o, name);
  return v === undefined || typeof v === "boolean" ? v : wrongProperty(name, "boolean", v);
}

/** For where there is nobody to throw to. */
export function quietly(body: () => void): void {
  "use no throw";
  enter();
  E.attempt<void>(body, thrown => E.host.report(thrown));
  leave();
}

/** It says itself where it is from: where it was thrown is forgotten. */
export function reportValue(error: JS): void {
  E.endFlight();
  E.host.report(error);
}

/** It is printed, and the program goes on. */
export function survive(error: JS): undefined {
  E.endFlight();
  quietly(() => E.host.survived(error));
}

/** A function of a script, and the context in which it was handed over. */
export class Handler {
  private readonly context: JS = E.asyncContext.current;

  constructor(readonly f: JS) {}

  static within(context: JS, f: JS): Handler {
    const before = E.asyncContext.current;
    E.asyncContext.current = context;
    const made = new Handler(f);
    E.asyncContext.current = before;
    return made;
  }

  private run(call: () => JS, recover: (thrown: JS) => JS): JS {
    "use inline";
    const before = E.asyncContext.current;
    if (loop.owners === null) E.asyncContext.current = this.context;
    else if (!enterContext(this.context)) return undefined;
    enter();
    const result = E.attempt<JS>(call, recover);
    leave();
    E.asyncContext.current = before;
    return result;
  }

  /** What it throws goes to `recover`. */
  call(self: JS, a: JS, b: JS, c: JS, count: u8, recover: (thrown: JS) => JS): JS {
    return this.run(() => (count === 1 ? E.call1(this.f, self, a) : count === 2 ? E.call2(this.f, self, a, b) : E.call3(this.f, self, a, b, c)), recover);
  }

  /** From inside a call of a script, which gets what it throws */
  callNow(a: JS): void {
    const before = E.asyncContext.current;
    E.asyncContext.current = this.context;
    try {
      E.call1(this.f, undefined, a);
    } finally {
      E.asyncContext.current = before;
    }
  }

  callWith(self: JS, args: JS[], recover: (thrown: JS) => JS): JS {
    return this.run(() => E.callWith(this.f, self, args), recover);
  }
}
