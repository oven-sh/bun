"use dough";
// One call of a function of node:fs: what it has been given, and who waits for the outcome
import { asciiLower, errorOf, heldAsInt32, i64, isArm64, latin1, requires, storeLatin1, utf8Length, validUtf8 } from "dough";
import { Task } from "../../../bun/net/poller.ts";
import { perform } from "../../../bun/sys/errands.ts";
import type { Errand } from "../../../bun/sys/errands.ts";
import { DateObject } from "../../builtins/date.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, P, realm, Uint8Elements } from "../../index.ts";
import type { JS } from "../../index.ts";
import { encodingIn } from "../buffers.ts";
import { carried, fromEntered, isSettled, takeNote } from "../carried.ts";
import { Awaiting, Manner, start } from "../disk-later.ts";
import type { Finish } from "../disk-later.ts";
import { quoted } from "../inspect.ts";
import { onNextTick } from "../loop.ts";
import { newNodeBuffer, option, quietly, refuse, reportValue, typeErrorWith, utf8 } from "../net/shared.ts";
import { pathOfFileUrl, UrlObject } from "../net/url.ts";
import { bytesOf, invalidArgument, newError, systemError } from "../system.ts";
import { decode, Encoding } from "../text.ts";
import { inspectedForMessage, nodeAbortError, outOfRange, refuseRange, refuseValue, truthyOption } from "../validators.ts";
import { validateInt32, validateUint32 } from "../validators.ts";
import { SignalObject } from "../web/signals.ts";

export const AS_BUFFER = 100;
const FIXED = P.Writable | P.Enumerable;

export function fail(error: int, call: string, path: string, dest?: string): never {
  "use cold";
  throw systemError(errorOf(error, call, path, dest));
}

export function failWith(fd: i32, error: int, call: string): never {
  "use cold";
  throw systemError(errorOf(error, call, ""), fd);
}

function bytesIn(spelled: string): Uint8Array {
  const bytes = new Uint8Array(spelled.length);
  storeLatin1(bytes, 0, spelled);
  return bytes;
}

export function keptAs(bytes: Own<Uint8Array>, how: int): JS {
  return how === AS_BUFFER ? newNodeBuffer(bytes) : decode(bytes, how as Encoding);
}

export function named(name: string, isInBytes: boolean, how: int): JS {
  return isInBytes ? keptAs(bytesIn(name), how) : name;
}

export function shown(path: string, isInBytes: boolean): string {
  return isInBytes ? decode(bytesIn(path), Encoding.Utf8) : path;
}

export function failed(e: Errand): never {
  const isAboutFile = e.fd >= 0 || e.call === "read" || e.call === "write";
  fail(e.result, e.call, isAboutFile ? "" : shown(e.path, e.isInBytes), e.other === "" ? undefined : shown(e.other, e.isInBytes));
}

export function isText(v: JS): boolean {
  return typeof v === "string" || v instanceof E.StringObject;
}

export function encodingOf(v: JS, otherwise: int): int {
  if (!E.toBoolean(v)) return otherwise;
  const usual = encodingIn(v);
  if (usual >= 0) return usual;
  const name = (isText(v) ? asciiLower(E.toStr(v)) : null) ?? "?";
  if (name === "" || name === "buffer") return name === "" ? otherwise : AS_BUFFER;
  const how = name === "ucs-2" || name === "utf-16le" || name === "utf16-le" ? Encoding.Utf16 : encodingIn(name);
  return how >= 0 ? how : refuseValue("encoding '" + E.toStr(v) + "' is an invalid encoding");
}

/** A name, or options that have it */
export function encodingAmong(v: JS, otherwise: int): int {
  if (v === undefined) return otherwise;
  return isText(v) ? encodingOf(v, otherwise) : v instanceof JSObject ? encodingOf(option(v, "encoding"), otherwise) : otherwise;
}

export function modeOf(v: JS, otherwise: int): int {
  if (typeof v === "number") return validateUint32(v, "mode");
  if (v == null) return otherwise;
  if (typeof v !== "string") invalidArgument("mode", "of type number", v);
  let mode = 0;
  for (let i = 0; i < v.length && mode >= 0; i++) mode = v[i] >= "0" && v[i] <= "7" ? mode * 8 + (v.charCodeAt(i) - 48) : -1;
  if (v !== "" && mode >= 0) return validateUint32(Math.min(mode, 2 ** 64), "mode");
  refuseValue("The argument 'mode' must be a 32-bit unsigned integer or an octal string. Received " + inspectedForMessage(v));
}

const FLAGS = new Map<string, int>();

function addFlags(letter: string, flags: int, others: string): void {
  for (const plus of ["", "+"]) {
    const all = plus === "" ? flags : (flags & ~3) | 2;
    FLAGS.set(letter + plus, all);
    for (const other of others) {
      FLAGS.set(letter + other + plus, all | (other === "x" ? 0o200 : 0o4010000));
      FLAGS.set(other + letter + plus, all | (other === "x" ? 0o200 : 0o4010000));
    }
  }
}
addFlags("r", 0, "s");
addFlags("w", 0o1101, "x");
addFlags("a", 0o2101, "xs");

/** Scripts see those of the machine, and `sys` takes those of x86-64. */
function translated(flags: i32): i32 {
  return isArm64() ? (flags & ~0o740000) | ((flags & 0o140000) << 2) | ((flags & 0o600000) >> 2) : flags;
}

export function flagsOf(v: JS, otherwise: int): int {
  if (typeof v === "number") return translated(Math.max(validateInt32(v, "flags"), 0));
  if (v == null) return otherwise;
  return (typeof v === "string" ? FLAGS.get(v) : undefined) ?? refuseValue("The argument 'flags' is invalid. Received " + inspectedForMessage(v));
}

export function threeBits(v: JS): u32 {
  if (v == null) return 0;
  if (typeof v !== "number") refuse("mode must be int32 or null/undefined");
  return v >= 0 && v <= 7 ? v & 7 : refuseRange("mode is out of range: >= 0 and <= 7");
}

/** -1 if it is not a number */
export function descriptorIn(v: JS): i32 {
  if (heldAsInt32(v) && v >= 0) return v;
  if (typeof v !== "number") return -1;
  if (v % 1 !== 0) outOfRange("fd", "an integer", E.toStr(v));
  return v >= 0 && v <= 2147483647 ? v | 0 : outOfRange("fd", ">= 0 && <= 2147483647", E.toStr(v));
}

/** -1: where the file is */
export function positionIn(v: JS): int {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? ((v + 0) as int) : -1;
}

function putTime(into: BigInt64Array, at: Int<0, 2>, time: number, perSecond: number): void {
  requires(into.length >= 4);
  let seconds = Math.floor(time / perSecond);
  let rest = (time - seconds * perSecond) * (1e9 / perSecond);
  if (rest >= 1e9) (rest -= 1e9), seconds++;
  into[at] = Math.abs(seconds) < 2 ** 63 ? i64(seconds) : seconds < 0 ? -9223372036854775808n : 9223372036854775807n;
  into[at + 1] = i64(Math.trunc(Math.max(rest, 0)));
}

function tooLong(path: string): JSObject {
  const e = newError(errorOf(-36, "open", path).message);
  e.append("code", "ENAMETOOLONG", FIXED);
  e.append("path", path, FIXED);
  e.append("errno", -36, FIXED);
  return e;
}

export function expectNoZero(path: string): void {
  if (path.includes("\0"))
    refuseValue("The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received " + quoted(path));
}

export function pathOfUrl(url: UrlObject): string {
  const path = pathOfFileUrl(url);
  if (typeof path === "string" && path !== "") return path;
  const what = path === 1 ? "FILE_URL_HOST" : path === 2 ? "FILE_URL_PATH" : path === 3 ? "URL_SCHEME" : "ARG_VALUE";
  throw typeErrorWith("ERR_INVALID_" + what, 'URL must be a non-empty "file:" path');
}

class Refusal extends Task {
  constructor(
    private readonly to: JS,
    private readonly error: JS,
  ) {
    super();
  }

  run(): void {
    quietly(() => E.attempt(() => void E.call1(this.to, undefined, this.error), reportValue));
  }
}

export class Request {
  signal: SignalObject | null = null;
  /** The names that come back are not wanted as UTF-8. */
  wantsBytes = false;
  private refusal: JS = undefined;
  /** A bit for each argument that is a path with a unit for each byte */
  private inBytes: u32 = 0;
  private readonly pinned: E.Block[] = [];

  /** `to` is a promise, a function, which gets `also` after the value, or undefined if the caller waits. */
  constructor(
    readonly args: Args,
    readonly to: JS,
    private readonly also: JS = undefined,
  ) {}

  get waits(): boolean {
    return this.to === undefined;
  }

  at(i: u32): JS {
    return this.args.at(i);
  }

  required(i: u32, message: string): JS {
    return i < this.args.length ? this.args.at(i) : refuse(message);
  }

  /** It stays attached until the request is over. */
  pin(v: JS): void {
    if (!(v instanceof E.BufferView || v instanceof E.BufferObject)) return;
    v.block.pins++;
    this.pinned.push(v.block);
  }

  unpin(): void {
    while (this.pinned.length > 0) this.pinned.pop()!.pins--;
  }

  private pathInBuffer(v: JS, i: u32): string {
    this.pin(v);
    const bytes = bytesOf(v, "path");
    if (bytes.length === 0) refuse("Invalid path buffer: can't be empty");
    const text = validUtf8(bytes);
    if (text !== null) return text;
    expectNoZero(decode(bytes, Encoding.Utf8));
    this.inBytes |= 1 << i;
    return latin1(bytes);
  }

  pathIfAny(i: u32, isAsWritten: boolean = false): string | null {
    const v = this.args.at(i);
    let path: string;
    if (typeof v === "string") path = v;
    else if (v instanceof Uint8Elements || v instanceof E.BufferObject || (v instanceof E.BufferView && !(v instanceof E.TypedArray))) {
      path = this.pathInBuffer(v, i);
    } else if (v instanceof E.StringObject) path = E.toStr(v);
    else if (v instanceof UrlObject) path = pathOfUrl(v);
    else return null;
    expectNoZero(path);
    if (!isAsWritten) path = fromEntered(path);
    const isInBytes = (this.inBytes & (1 << i)) !== 0;
    if (path.length < 1365 || (isInBytes ? path.length : utf8Length(path)) < 4096) return path;
    const error = tooLong(shown(path, isInBytes));
    if (this.waits) throw error;
    this.refusal ??= error;
    return "";
  }

  path(i: u32, name: string = "path"): string {
    return this.pathIfAny(i, name === "target") ?? refuse(name + " must be a string or TypedArray");
  }

  fd(): i32 {
    const fd = descriptorIn(this.args.at(0));
    return fd >= 0 ? fd : invalidArgument("fd", "of type number", this.args.at(0));
  }

  /** The first argument */
  pathOrNumber(e: Errand, message: string): void {
    e.fd = descriptorIn(this.args.at(0));
    if (e.fd < 0) e.path = this.pathIfAny(0) ?? refuse(message);
  }

  /** Not a function */
  options(i: u32): JSObject | null {
    const v = this.args.at(i);
    return v instanceof JSObject && !E.isCallable(v) ? v : null;
  }

  names(i: u32): int {
    const how = encodingAmong(this.args.at(i), Encoding.Utf8);
    this.wantsBytes = how !== Encoding.Utf8;
    return how;
  }

  followSignal(options: JSObject): void {
    const signal = truthyOption(options, "signal");
    if (signal instanceof SignalObject) this.signal = signal;
    else if (signal !== undefined) invalidArgument("signal", "of type AbortSignal", signal);
  }

  private time(into: BigInt64Array, at: Int<0, 2>, i: u32, name: string): void {
    requires(into.length >= 4);
    const v = this.required(i, name + " is required");
    const time = typeof v === "number" ? v : v instanceof DateObject ? v.time : typeof v === "string" ? E.toNumber(v) : NaN;
    if (!Number.isFinite(time)) refuse(name + " must be a number or a Date");
    if (typeof v === "number" && v < 0) into[at + 1] = 0x3fffffffn;
    else putTime(into, at, time, v instanceof DateObject ? 1000 : 1);
  }

  times(): BigInt64Array {
    const both = new BigInt64Array(4);
    this.time(both, 0, 1, "atime");
    this.time(both, 2, 2, "mtime");
    return both;
  }

  /** The paths are the first two arguments. */
  spell(e: Errand): void {
    if (e.isInBytes || (this.inBytes === 0 && !this.wantsBytes)) return;
    e.isInBytes = true;
    if ((this.inBytes & 1) === 0) e.path = latin1(utf8(e.path));
    if ((this.inBytes & 2) === 0) e.other = latin1(utf8(e.other));
    e.text = latin1(utf8(e.text));
  }

  /** Whether it must not begin. Whoever waits has been told. */
  isRefused(): boolean {
    const { signal, to } = this;
    const error = signal !== null && signal.isAborted ? nodeAbortError(signal.reason) : this.refusal;
    if (error === undefined) return false;
    if (to instanceof JSPromise) to.reject(error);
    else if (to !== undefined) onNextTick(new Refusal(to, error));
    else fail(-4, "access", "");
    return true;
  }

  get receipt(): JS {
    return this.to instanceof JSPromise ? this.to : undefined;
  }

  awaiting(finish: Own<Finish>): Awaiting {
    const client = new Awaiting(this.to, finish, this.also, this.signal);
    while (this.pinned.length > 0) client.pinned.push(this.pinned.pop()!);
    return client;
  }

  runNow(e: Own<Errand>, act: (e: Errand) => void, finish: Own<Finish>): JS {
    if (this.isRefused()) return this.receipt;
    if (!isSettled(e)) act(e);
    takeNote(e);
    if (this.waits) return finish(e);
    start(e, Manner.Done, this.awaiting(finish));
    return this.receipt;
  }

  run(e: Own<Errand>, manner: Manner, finish: Own<Finish>): JS {
    this.spell(e);
    if (this.isRefused()) return this.receipt;
    const isDone = isSettled(e);
    if (this.waits && !isDone) perform(e);
    if (this.waits) return takeNote(e), finish(e);
    start(e, isDone ? Manner.Done : manner, this.awaiting(carried.size === 0 ? finish : done => (takeNote(done), finish(done))));
    return this.receipt;
  }
}
