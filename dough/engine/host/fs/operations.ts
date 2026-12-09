"use dough";
// What the functions of node:fs make of their arguments, and of what the system says
import { Filling, hasRoomFor, int, setToSend, staleBytes, sys } from "dough";
import * as calls from "../../../bun/sys/calls.ts";
import { normalize, resolve } from "../../../bun/path/strings.ts";
import * as Disk from "../../../bun/sys/disk.ts";
import { LOST } from "../../../bun/sys/echo.ts";
import { errand, LARGE, MOST_READ, Op, takeBytes } from "../../../bun/sys/errands.ts";
import type { Errand } from "../../../bun/sys/errands.ts";
import { COPIED, LARGEST_ROOM, leave, roomFor } from "../../../bun/sys/rooms.ts";
import { Copying } from "../../../bun/sys/trees.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Held, heldAt, listCarried, toRead } from "../carried.ts";
import { copyInto, hand, isFirstInTurn, isLikelyAlone, isRegular, lend, Manner, mayWait, Survey, transferAtOnce } from "../disk-later.ts";
import { mostAllocated } from "../limits.ts";
import { copyOf, isBinary, newNodeBuffer, option, refuse, withBytes } from "../net/shared.ts";
import { bytesOf, invalidArgument } from "../system.ts";
import { decode, encode, Encoding } from "../text.ts";
import { booleanOption, outOfRange, refuseValue, truthyOption, validateInteger, wrongProperty } from "../validators.ts";
import { AS_BUFFER, encodingAmong, encodingOf, fail, failed, failWith, flagsOf, isText, keptAs, modeOf, named } from "./request.ts";
import { positionIn, Request, shown, threeBits } from "./request.ts";
import { addEntries, addNames, facts, stats, systemStats } from "./stats.ts";

const NO_FOLLOWING = 0x100;
const MOST_PARTS = 1024;

function nothing(e: Own<Errand>): JS {
  return e.result < 0 ? failed(e) : undefined;
}

function count(e: Own<Errand>): JS {
  return e.result < 0 ? failed(e) : e.result;
}

function countOf(e: Own<Errand>): JS {
  return e.result < 0 ? failWith(e.call === "pwritev" ? -1 : e.fd, e.result, e.call) : e.result;
}

function nothingOf(e: Own<Errand>): JS {
  return e.result < 0 ? failWith(e.fd, e.result, e.call) : undefined;
}

function about(fd: i32, op: Op, call: string): Errand {
  const e = errand(op, call, "");
  e.fd = fd;
  return e;
}

function between(r: Request, op: Op, call: string, first: string, second: string): Errand {
  const e = errand(op, call, r.path(0, first));
  e.other = r.path(1, second);
  return e;
}

export function access(r: Request): JS {
  const path = r.path(0), mode = threeBits(r.at(1));
  const kind = heldAt(path), isHeld = kind === Held.File || kind === Held.Directory || (kind !== Held.Nothing && (mode & 2) === 0);
  const isDenied = isHeld && (mode & (kind === Held.File ? 3 : 2)) !== 0;
  return r.run(errand(Op.Access, "access", isHeld ? "/" : path, 0, isHeld ? 0 : mode), Manner.Briefly, e => (isDenied ? fail(-13, "access", path) : e.result < 0 ? failed(e) : null));
}

export function exists(r: Request): JS {
  const path = r.pathIfAny(0) ?? "";
  return r.run(errand(Op.Access, "access", heldAt(path) !== Held.Nothing ? "/" : path), Manner.Briefly, e => e.result >= 0);
}

export function close(r: Request): JS {
  return r.run(about(r.fd(), Op.Close, "close"), Manner.Briefly, nothingOf);
}

export function fsync(r: Request): JS {
  return r.run(about(r.fd(), Op.Flush, "fsync"), Manner.Elsewhere, nothing);
}

export function fdatasync(r: Request): JS {
  return r.run(about(r.fd(), Op.FlushData, "fdatasync"), Manner.Elsewhere, nothingOf);
}

export function open(r: Request): JS {
  const e = errand(Op.Open, "open", r.path(0), flagsOf(r.at(1), 0), modeOf(r.at(2), 0o666));
  if ((e.how & 0o3103) === 0) e.path = toRead(e.path);
  return r.run(e, Manner.AtPath, count);
}

export function unlink(r: Request): JS {
  return r.run(errand(Op.Unlink, "unlink", r.path(0)), Manner.Briefly, nothing);
}

export function rename(r: Request): JS {
  const expected = "of type string or an instance of Buffer or URL";
  const e = errand(Op.Rename, "rename", r.pathIfAny(0) ?? invalidArgument("oldPath", expected, r.at(0)));
  e.other = r.pathIfAny(1) ?? invalidArgument("newPath", expected, r.at(1));
  return r.run(e, Manner.Briefly, nothing);
}

export function link(r: Request): JS {
  return r.run(between(r, Op.Link, "link", "oldPath", "newPath"), Manner.Briefly, nothing);
}

export function symlink(r: Request): JS {
  const e = between(r, Op.Symlink, "symlink", "target", "path");
  const type = r.at(2);
  const name = type == null ? "file" : isText(type) ? E.toStr(type) : null;
  const expected = 'Symlink type must be one of "dir", "file", or "junction".';
  if (name !== "dir" && name !== "file" && name !== "junction") refuseValue(name === null ? expected : expected + ' Received "' + name + '"');
  return r.run(e, Manner.Briefly, nothing);
}

export function copyFile(r: Request): JS {
  const e = between(r, Op.Copy, "copyfile", "src", "dest");
  e.path = toRead(e.path);
  e.how = threeBits(r.at(2));
  return r.run(e, Manner.Elsewhere, nothing);
}

export function cp(r: Request): JS {
  const e = between(r, Op.CopyTree, "copyfile", "src", "dest");
  if (E.toBoolean(r.at(2))) e.how |= Copying.GoesDown;
  if (E.toBoolean(r.at(3))) e.how |= Copying.RefusesWhatExists;
  if (r.args.length < 5 || E.toBoolean(r.at(4))) e.how |= Copying.Replaces;
  if (typeof r.at(5) === "number") E.toInt32(r.at(5));
  e.text = resolve(false, 0, () => "");
  return r.run(e, Manner.Elsewhere, nothing);
}

function changeMode(r: Request, e: Own<Errand>): JS {
  const mode = modeOf(r.at(1), -1);
  e.mode = mode >= 0 ? mode : wrongProperty("mode", "number", r.at(1));
  return r.run(e, Manner.Briefly, nothing);
}

export function chmod(r: Request): JS {
  return changeMode(r, errand(Op.ChangeMode, "chmod", r.path(0)));
}

export function fchmod(r: Request): JS {
  return changeMode(r, about(r.fd(), Op.ChangeMode, "fchmod"));
}

function changeOwner(r: Request, e: Own<Errand>): JS {
  e.at = validateInteger(r.required(1, "uid is required"), "uid", -1, 4294967295);
  e.count = validateInteger(r.required(2, "gid is required"), "gid", -1, 4294967295);
  return r.run(e, Manner.Briefly, nothing);
}

export function chown(r: Request): JS {
  return changeOwner(r, errand(Op.ChangeOwner, "chown", r.path(0)));
}

export function lchown(r: Request): JS {
  return changeOwner(r, errand(Op.ChangeOwner, "lchown", r.path(0), NO_FOLLOWING));
}

export function fchown(r: Request): JS {
  return changeOwner(r, about(r.fd(), Op.ChangeOwner, "fchown"));
}

function changeTimes(r: Request, e: Own<Errand>): JS {
  e.facts = r.times();
  return r.run(e, Manner.Briefly, nothing);
}

export function utimes(r: Request): JS {
  return changeTimes(r, errand(Op.ChangeTimes, "utime", r.path(0)));
}

export function lutimes(r: Request): JS {
  return changeTimes(r, errand(Op.ChangeTimes, "lutime", r.path(0), NO_FOLLOWING));
}

export function futimes(r: Request): JS {
  return changeTimes(r, about(r.fd(), Op.ChangeTimes, "futime"));
}

export function truncate(r: Request): JS {
  const e = errand(Op.Resize, "truncate", "");
  r.pathOrNumber(e, "path must be a string or TypedArray");
  if (e.fd >= 0) e.call = "ftruncate";
  e.count = r.at(1) === undefined ? 0 : Math.max(validateInteger(r.at(1), "len"), 0);
  return r.run(e, Manner.Briefly, nothing);
}

export function ftruncate(r: Request): JS {
  const e = about(r.fd(), Op.Resize, "ftruncate");
  e.count = r.at(1) === undefined ? 0 : Math.max(validateInteger(r.at(1), "len", -(2 ** 51), 2 ** 52 - 1), 0);
  return r.run(e, Manner.Briefly, nothing);
}

function described(e: Own<Errand>, isBig: boolean, insists: boolean): JS {
  if (e.result < 0) return e.result === -2 && !insists ? undefined : failed(e);
  facts.set(e.facts.subarray(0, 32));
  return stats(isBig);
}

function describe(r: Request, call: string, flags: u32): JS {
  const path = r.path(0);
  const e = errand(Op.Describe, call, path, flags);
  const options = r.options(1);
  const insists = options === null || booleanOption(options, "throwIfNoEntry", true);
  const isBig = options !== null && booleanOption(options, "bigint", false);
  return r.run(e, Manner.Describing, e => described(e, isBig, insists));
}

export function stat(r: Request): JS {
  return describe(r, "stat", 0);
}

export function lstat(r: Request): JS {
  return describe(r, "lstat", NO_FOLLOWING);
}

export function fstat(r: Request): JS {
  const e = about(r.fd(), Op.Describe, "fstat");
  const options = r.options(1);
  const isBig = options !== null && booleanOption(options, "bigint", false);
  return r.run(e, Manner.Briefly, e => described(e, isBig, true));
}

export function statfs(r: Request): JS {
  const e = errand(Op.DescribeSystem, "statfs", r.path(0));
  const options = r.options(1);
  const isBig = options !== null && booleanOption(options, "bigint", false);
  return r.run(e, Manner.Briefly, e => (e.result < 0 ? failed(e) : systemStats(e.facts, isBig)));
}

export function mkdir(r: Request): JS {
  const e = errand(Op.Make, "mkdir", r.path(0), 0, 0o777);
  const v = r.at(1);
  if (v instanceof JSObject) {
    if (booleanOption(v, "recursive", false)) e.op = Op.MakeAll;
    e.mode = modeOf(option(v, "mode"), 0o777);
  }
  if (typeof v === "number" || typeof v === "string") e.mode = modeOf(v, 0o777);
  return r.run(e, Manner.Briefly, e => (e.result < 0 ? failed(e) : e.result === 0 ? undefined : shown(e.path.slice(0, e.result), e.isInBytes)));
}

export function mkdtemp(r: Request): JS {
  const e = errand(Op.MakeTemporary, "mkdtemp", r.pathIfAny(0) ?? invalidArgument("prefix", "of type string, Buffer, or URL", r.at(0)));
  const how = r.names(1);
  const waits = r.waits;
  if (e.path === "") {
    if (waits) fail(-22, "mkdtemp", "XXXXX");
    e.result = -22;
    e.text = "XXXXX";
  }
  return r.run(e, e.path === "" ? Manner.Done : Manner.Briefly, e => {
    if (e.result < 0) fail(e.result, "mkdtemp", shown(waits ? e.path + "XXXXXX" : e.text, e.isInBytes));
    return named(e.text, e.isInBytes, how);
  });
}

function textFrom(r: Request, e: Own<Errand>, how: int): JS {
  return r.run(e, Manner.Briefly, e => (e.result < 0 ? failed(e) : named(e.text, e.isInBytes, how)));
}

export function readlink(r: Request): JS {
  return textFrom(r, errand(Op.ReadLink, "readlink", r.path(0)), r.names(1));
}

export function realpathNative(r: Request): JS {
  const e = errand(Op.RealPath, "realpath", r.path(0));
  const { path } = e;
  if (heldAt(path) !== Held.Nothing) return r.run(errand(Op.Access, "realpath", "/"), Manner.Briefly, () => path);
  return textFrom(r, e, r.names(1));
}

export function realpath(r: Request): JS {
  const e = errand(Op.RealPath, "lstat", r.path(0));
  const { path } = e;
  if (heldAt(path) !== Held.Nothing) return r.run(errand(Op.Access, "lstat", "/"), Manner.Briefly, () => path);
  e.how = 1;
  e.text = resolve(false, 0, () => "");
  return textFrom(r, e, r.names(1));
}

function addFound(all: E.JSArray, found: Disk.Listing, e: Errand, how: int, withTypes: boolean): JS {
  const { path, isInBytes } = e;
  if (withTypes) return addEntries(all, found, path, e.how !== 0, name => named(name, isInBytes, how));
  return addNames(all, found, name => named(name, isInBytes, how));
}

export function readdir(r: Request): JS {
  const e = errand(Op.List, "scandir", r.path(0));
  const how = r.names(1);
  const options = isText(r.at(1)) ? null : r.at(1);
  const goesDown = options instanceof JSObject && booleanOption(options, "recursive", false);
  const withTypes = options instanceof JSObject && booleanOption(options, "withFileTypes", false) && how !== AS_BUFFER;
  const all = E.newArray([]);
  e.how = goesDown ? 1 : 0;
  r.wantsBytes &&= r.waits || !goesDown || how === AS_BUFFER;
  r.spell(e);
  if (r.isRefused()) return r.receipt;
  const inside = listCarried(e.path, goesDown);
  if ([Held.File, Held.Source].includes(heldAt(e.path))) return r.run(errand(Op.Access, "scandir", "/"), Manner.Briefly, () => fail(-20, "scandir", e.path));
  if (inside !== null) {
    addFound(all, inside, e, how, withTypes);
    return r.run(errand(Op.Access, "scandir", "/"), Manner.Briefly, () => all);
  }
  if (!r.waits) {
    if (goesDown) r.unpin();
    const below = (done: Errand): never => fail(done.result, done.call, normalize(false, done.path));
    const client = r.awaiting(done => (done.result >= 0 ? all : done.path === e.path || done.isInBytes ? failed(done) : below(done)));
    const shownAs = goesDown && how !== AS_BUFFER ? Encoding.Utf8 : how;
    new Survey(e.path, e.isInBytes, goesDown, found => void addFound(all, found, e, shownAs, withTypes), client).share([""]);
    return r.receipt;
  }
  const found = Disk.toList(e.path, [""]);
  Disk.spelling.isInBytes = e.isInBytes;
  Disk.list(found, goesDown, 2 ** 32);
  Disk.spelling.isInBytes = false;
  e.result = found.error;
  return e.result < 0 ? failed(e) : addFound(all, found, e, how, withTypes);
}

export class Removal implements Value {
  goesDown = false;
  insists = true;
  retries: int = 0;
  delay: int = 100;
}

/** `isStrict`: only what the options have themselves counts, even if it is undefined. */
export function removalOf(v: JS, isStrict: boolean): Removal {
  const how = new Removal();
  if (!(v instanceof JSObject)) return v === undefined ? how : refuse('The "options" argument must be of type object.');
  const has = (name: Atom): boolean => (isStrict ? v.hasOwn(name) : option(v, name) !== undefined);
  const flag = (name: Atom): boolean => {
    const value = has(name) ? v.getProp(name) : false;
    return typeof value === "boolean" ? value : refuse('The "options.' + name + '" property must be of type boolean.');
  };
  how.goesDown = flag("recursive");
  how.insists = !flag("force");
  if (has("retryDelay")) how.delay = validateInteger(v.getProp("retryDelay"), "options.retryDelay", 0, 4294967295);
  if (has("maxRetries")) how.retries = validateInteger(v.getProp("maxRetries"), "options.maxRetries", 0, 4294967295);
  return how;
}

const OF_FILES = [-13, -40, -36, -12, -30, -16];
const OF_TREES = [-13, -1, -39, -27, -40, -36, -12, -30, -5, -16, -20, -22, -2, -21, -23, -24];

function narrowed(error: int, isTree: boolean): int {
  return (isTree ? OF_TREES.includes(error) : OF_FILES.includes(error)) ? error : -14;
}

export function rm(r: Request): JS {
  const path = r.path(0);
  const { goesDown, insists } = removalOf(r.at(1), true);
  return r.run(errand(goesDown ? Op.RemoveAll : Op.Unlink, "rm", path), goesDown ? Manner.Elsewhere : Manner.Briefly, e => {
    if (e.result >= 0 || (e.result === -2 && !insists)) return undefined;
    if (e.result === -2) e.call = "lstat";
    else e.result = narrowed(e.result, goesDown);
    failed(e);
  });
}

export function rmdir(r: Request): JS {
  const path = r.path(0);
  if (!removalOf(r.at(1), false).goesDown) return r.run(errand(Op.RemoveDirectory, "rmdir", path), Manner.Briefly, nothing);
  return r.run(errand(Op.RemoveAll, "rmdir", path), Manner.Elsewhere, e => {
    if (e.result < 0) fail(e.result === -13 ? -1 : e.result === -39 ? -14 : narrowed(e.result, true), "rmdir", "");
    return undefined;
  });
}

function mostToRead(how: int): int {
  const bytesPerUnit = how === Encoding.Hex ? 2 : how === Encoding.Base64 || how === Encoding.Base64Url ? 3 : how <= Encoding.Utf16 ? 4 : 1;
  return Math.min(mostAllocated() * (how === AS_BUFFER ? 1 : bytesPerUnit), MOST_READ);
}

function contents(bytes: Own<Uint8Array>, how: int, path: string): JS {
  if (how === AS_BUFFER) return newNodeBuffer(bytes);
  const text = E.attempt<string | null>(
    () => decode(bytes, how as Encoding),
    () => null,
  );
  return text !== null && text.length <= mostAllocated() ? text : fail(-12, "read", path);
}

function allowed(text: string, path: string): JS {
  return text.length <= mostAllocated() ? text : fail(-12, "read", path);
}

function readNow(e: Errand, how: int): JS {
  const opened = Disk.open(e.path, e.how, 0o666);
  if (typeof opened === "number") fail(opened, "open", e.path);
  using fd = opened;
  const lent = (few: Uint8Array): JS[] => [how === AS_BUFFER ? newNodeBuffer(few.slice()) : decode(few, how as Encoding)];
  const all = Disk.readAll<JS[]>(fd, e.most, lent, many => [contents(many, how, e.path)], first => {
    const text = how === Encoding.Utf8 ? Disk.readText(fd, e.most, first) : null;
    return text === null ? null : [allowed(text, e.path)];
  });
  return typeof all === "number" ? fail(all, "read", all === -12 ? e.path : "") : all[0];
}

export function readFile(r: Request): JS {
  const e = errand(Op.ReadFile, "open", "");
  r.pathOrNumber(e, "path must be a string or a file descriptor");
  const options = r.at(1);
  const how = encodingAmong(options, AS_BUFFER);
  if (options instanceof JSObject && !isText(options)) {
    e.how = flagsOf(truthyOption(options, "flag"), 0);
    r.followSignal(options);
  }
  if (e.fd >= 0) e.call = "read";
  e.path = toRead(e.path);
  e.most = mostToRead(how);
  if (r.waits && e.fd < 0 && typeof r.at(0) === "string" && !r.isRefused()) return readNow(e, how);
  e.count = 2 ** 47;
  const manner = e.fd < 0 ? (e.how === 0 ? Manner.Reading : Manner.Elsewhere) : !r.waits && isRegular(e.fd) ? Manner.Briefly : Manner.Elsewhere;
  const path = shown(e.path, e.isInBytes);
  e.asText = how === Encoding.Utf8 && e.fd < 0;
  return r.run(e, manner, e => {
    if (e.result < 0) return e.result === -12 ? fail(-12, "read", path) : failed(e);
    return e.asText ? allowed(e.text, path) : contents(takeBytes(e), how, path);
  });
}

function encoded(text: string, how: int): Uint8Array {
  E.byteCount(text.length * 3);
  return encode(text, how === AS_BUFFER ? Encoding.Utf8 : (how as Encoding));
}

function writeNow(e: Errand, bytes: Uint8Array): void {
  if (e.fd >= 0) {
    e.result = Disk.writeAllTo(e.fd, bytes);
    if (e.result >= 0 && e.flushes) calls.flushNumber(e.fd);
    return;
  }
  Disk.spelling.isInBytes = e.isInBytes;
  const opened = Disk.openToReplace(e.path, e.how, e.mode);
  Disk.spelling.isInBytes = false;
  if (typeof opened === "number") return void (e.result = opened);
  using fd = opened;
  e.result = Disk.replaceWith(fd, bytes, e.how);
  if (e.result >= 0 && e.flushes) calls.flush(fd);
  e.call = "write";
}

/** A copy for another thread would take as long. */
function isBestWrittenNow(e: Errand, length: int): boolean {
  if (length >= 2 * LARGE || !isFirstInTurn()) return false;
  return e.fd < 0 && !e.flushes && !e.isInBytes && mayWait() && Disk.regularSizeAt(e.path, true) !== Disk.AGAIN;
}

function pack(e: Errand, data: JS): void {
  if (typeof data !== "string") return hand(e, data, 0, bytesOf(data, "data").length);
  e.asText = data.length >= LARGEST_ROOM;
  if (e.asText) e.text = data;
  else withBytes(data, bytes => copyInto(e, bytes));
}

function put(r: Request, usualFlags: u32): JS {
  const e = errand(Op.WriteFile, "open", "", usualFlags, 0o666);
  r.pathOrNumber(e, "path must be a string or a file descriptor");
  const data = r.required(1, "data is required");
  const options = r.at(2);
  r.pin(data);
  const how = encodingAmong(options, isText(data) ? Encoding.Utf8 : AS_BUFFER);
  if (options instanceof JSObject && !isText(options)) {
    e.how = flagsOf(truthyOption(options, "flag"), usualFlags);
    e.mode = modeOf(truthyOption(options, "mode"), 0o666);
    r.followSignal(options);
    const flush = option(options, "flush");
    if (flush != null && typeof flush !== "boolean") invalidArgument("flush", "of type boolean", flush);
    e.flushes = flush === true && usualFlags === 0o1101;
  }
  if (e.fd >= 0) e.call = "write";
  r.spell(e);
  const isPlain = typeof data === "string" && how === Encoding.Utf8;
  const length = isPlain ? E.toStr(data).length : isBinary(data) ? bytesOf(data, "data").length : -1;
  if (length >= 0 && (r.waits || isBestWrittenNow(e, length))) return r.runNow(e, e => withBytes(data, bytes => writeNow(e, bytes)), nothing);
  if (length >= 0) pack(e, data);
  else if (typeof data === "string" || (data instanceof E.StringObject && how !== Encoding.Utf8 && data.value !== "")) e.bytes = encoded(E.toStr(data), how === AS_BUFFER && isText(data) ? Encoding.Latin1 : how);
  else refuse('The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView');
  const manner = e.fd < 0 ? Manner.AtPath : !r.waits && isRegular(e.fd) ? Manner.Briefly : Manner.Elsewhere;
  return length < 0 ? r.run(e, manner, nothing) : r.run(e, manner, e => (leave(takeBytes(e)), nothing(e)));
}

export function writeFile(r: Request): JS {
  return put(r, 0o1101);
}

export function appendFile(r: Request): JS {
  return put(r, 0o2101);
}

function expectWritable(v: JS): void {
  const isImmutable = v instanceof E.BufferView ? v.block.isImmutable : v instanceof E.BufferObject && v.block.isImmutable;
  if (isImmutable) E.throwType("Cannot write to an immutable ArrayBuffer");
}

function transferNow(e: Errand, part: Uint8Array, writes: boolean): int {
  if (writes) return e.at < 0 ? calls.writeNumber(e.fd, part) : calls.writeNumberAt(e.fd, part, e.at);
  return e.at < 0 ? calls.readNow(e.fd, part) : calls.readNumberAt(e.fd, part, e.at);
}

/** Where `v` has had its bytes, which is still there if it is a view of a WebAssembly.Memory that has grown since */
function roomOf(v: JS, offset: int, length: int): View<Uint8Array> {
  if (!(v instanceof E.BufferView || v instanceof E.BufferObject)) return E.NO_BLOCK.contents();
  const start = offset + (v instanceof E.BufferView ? v.offset : 0);
  return v.block.latest().contents().subarray(start, start + length);
}

function prepareToRead(e: Errand): void {
  if (e.shown === null && E.byteCount(e.count) > COPIED) e.bytes = roomFor(e.count);
  e.ticket = Disk.takeTicket();
  if (e.ticket !== 0) e.from = e.to = e.at < 0 ? int(calls.seek(e.fd, 0, 1) & 0xffffffffffffn) : e.at;
}

function transfer(r: Request, e: Own<Errand>, buffer: JS, offset: int, writes: boolean): JS {
  const part = bytesOf(buffer, "buffer").subarray(offset, offset + e.count);
  e.result = r.waits ? transferNow(e, part, writes) : transferAtOnce(e.fd, part, e.at, writes);
  if (e.result === LOST) E.leaveIfIdle(false);
  if (r.waits) return countOf(e);
  r.pin(buffer);
  if (e.result !== Disk.AGAIN) return r.run(e, Manner.Done, countOf);
  if (writes) hand(e, buffer, offset, part.length);
  else lend(e, buffer, offset), prepareToRead(e);
  return r.run(e, writes && !isLikelyAlone() ? Manner.Writing : Manner.Elsewhere, e => {
    const room = roomOf(buffer, offset, Math.max(e.result, 0));
    if (!writes && e.shown === null && e.result > 0) room.set(e.bytes.subarray(0, Math.min(e.result, room.length)));
    leave(takeBytes(e));
    return countOf(e);
  });
}

function positionToRead(v: JS, length: int): int {
  if (v == null) return -1;
  if (typeof v === "number") return validateInteger(v, "position", -1);
  if (!(v instanceof E.JSBigInt)) invalidArgument("position", "of type number or bigint", v);
  const most = E.bigOp(E.Arith.Sub, E.bigFromU64(9223372036854775807n), E.bigFromInt(length));
  if (E.compareBigToNumber(v, -1) < 0 || E.compareBigs(v, most) > 0) outOfRange("position", ">= -1 and <= " + E.toStr(most), E.toStr(v));
  return E.compareBigToNumber(v, Number.MAX_SAFE_INTEGER) > 0 ? Number.MAX_SAFE_INTEGER : ((v.toNumber() + 0) as int);
}

export function read(r: Request): JS {
  const e = about(r.fd(), Op.Read, "read");
  const buffer = r.required(1, "buffer is required");
  if (!isBinary(buffer)) invalidArgument("buffer", "an instance of Buffer, TypedArray, or DataView", buffer);
  const offset = r.at(2) == null ? 0 : validateInteger(r.at(2), "offset", 0);
  const length = r.args.length > 3 ? E.toNumber(r.at(3)) : 0;
  if (length === 0) return r.waits ? 0 : r.run(e, Manner.Done, countOf);
  const size = bytesOf(buffer, "buffer").length;
  if (size === 0) refuseValue("The argument 'buffer' is empty and cannot be written.");
  if (length % 1 !== 0) outOfRange("length", "an integer", E.toStr(length));
  if (length > size) outOfRange("length", "<= " + size, E.toStr(length));
  if (offset + length > size) outOfRange("length", "<= " + Math.max(size - offset, 0), E.toStr(length));
  if (length < 0) outOfRange("length", ">= 0", E.toStr(length));
  e.count = (0 + length) as int;
  e.at = positionToRead(r.at(4), e.count);
  expectWritable(buffer);
  return transfer(r, e, buffer, offset, false);
}

/** What has not been filled has not been shown to anybody. */
let unfilled: Uint8Array = new Uint8Array(0);

function chunkOf(bytes: Uint8Array, count: int): JS {
  return count > 0 ? newNodeBuffer(copyOf(bytes.subarray(0, count))) : null;
}

/** For a stream: a buffer that is as long as what has been read, or null at the end */
export function readChunk(r: Request): JS {
  const e = about(r.fd(), Op.Read, "read");
  e.count = validateInteger(r.at(1), "length", 1);
  e.at = positionToRead(r.at(2), e.count);
  if (unfilled.length !== e.count) unfilled = staleBytes(E.byteCount(e.count));
  e.result = transferAtOnce(e.fd, unfilled, e.at, false);
  if (e.result === LOST) E.leaveIfIdle(false);
  if (e.result === Disk.AGAIN) {
    prepareToRead(e);
    return r.run(e, Manner.Elsewhere, e => {
      if (e.result > COPIED && e.result === e.bytes.length) return newNodeBuffer(takeBytes(e));
      const chunk = chunkOf(e.bytes, e.result);
      leave(takeBytes(e));
      return e.result < 0 ? countOf(e) : chunk;
    });
  }
  const nothing = new Uint8Array(0), filled = unfilled, isFull = e.result === e.count;
  unfilled = nothing;
  let chunk: JS;
  if (isFull) chunk = newNodeBuffer(filled);
  else (chunk = chunkOf(filled, e.result)), (unfilled = filled);
  return r.run(e, Manner.Done, e => (e.result < 0 ? countOf(e) : chunk));
}

function writeText(r: Request, e: Own<Errand>, text: string): JS {
  e.at = positionIn(r.at(2));
  const how = isText(r.at(3)) ? encodingOf(r.at(3), Encoding.Utf8) : Encoding.Utf8;
  const begin = (bytes: Uint8Array): void => {
    e.result = r.waits ? transferNow(e, bytes, true) : transferAtOnce(e.fd, bytes, e.at, true);
    e.count = bytes.length;
    if (e.result === Disk.AGAIN && !r.waits) copyInto(e, bytes);
  };
  if (how === Encoding.Utf8) withBytes(text, begin);
  else begin(encoded(text, how));
  if (e.result === LOST) E.leaveIfIdle(false);
  if (r.waits) return countOf(e);
  const manner = e.result !== Disk.AGAIN ? Manner.Done : isLikelyAlone() ? Manner.Elsewhere : Manner.Writing;
  return r.run(e, manner, e => (leave(takeBytes(e)), countOf(e)));
}

export function write(r: Request): JS {
  const e = about(r.fd(), Op.Write, "write");
  const buffer = r.required(1, "data is required");
  if (typeof buffer === "string") return writeText(r, e, buffer);
  if (!isBinary(buffer)) invalidArgument("buffer", "of type string or TypedArray", buffer);
  const size = bytesOf(buffer, "buffer").length;
  e.count = size;
  if (r.at(2) == null || E.isCallable(r.at(2))) return transfer(r, e, buffer, 0, true);
  const offset = validateInteger(r.at(2), "offset", 0);
  if (offset > size) outOfRange("offset", "<= " + size, String(offset));
  e.count = size - offset;
  const given = r.at(3);
  if (typeof given !== "number" && !(given instanceof E.JSBigInt)) return transfer(r, e, buffer, offset, true);
  const length = Math.trunc(typeof given === "number" ? given : given.toNumber()) || 0;
  const most = Math.min(e.count, 2147483647);
  if (length > most || length < 0) outOfRange("length", ">= 0 and <= " + most, E.toStr(length));
  e.count = (0 + length) as int;
  e.at = positionIn(r.at(4));
  return transfer(r, e, buffer, offset, true);
}

function partsOf(r: Request): JS[] {
  const list = r.required(1, "Expected an ArrayBufferView[]");
  const parts = list instanceof E.JSArray ? E.listFrom(list) : refuse("Expected ArrayBufferView[]");
  return parts.every(part => part instanceof E.BufferView) ? parts : refuse("Expected ArrayBufferView[]");
}

function sizeOf(parts: JS[]): int {
  const size = parts.reduce<int>((sum, part) => sum + bytesOf(part, "buffer").length, 0);
  return hasRoomFor(size) ? size : E.throwRange("Out of memory");
}

function inParts(r: Request, e: Own<Errand>, parts: JS[], finish: Own<(e: Own<Errand>) => JS>): JS {
  if (parts.length === 0) return r.waits ? 0 : r.run(e, Manner.Done, countOf);
  for (const part of parts) r.pin(part);
  return r.run(e, !r.waits && isRegular(e.fd) ? Manner.Briefly : Manner.Elsewhere, finish);
}

export function readv(r: Request): JS {
  const e = about(r.fd(), Op.Read, "readv");
  const parts = partsOf(r).slice(0, MOST_PARTS);
  e.at = positionIn(r.at(2));
  if (e.at >= 0) e.call = "preadv";
  parts.forEach(expectWritable);
  e.count = Math.min(sizeOf(parts), MOST_READ);
  const lengths = parts.map<int>(part => bytesOf(part, "buffer").length);
  return inParts(r, e, parts, e => {
    for (let i = 0, at = 0; i < parts.length && at < e.result; at += lengths[i++]) {
      const room = roomOf(parts[i], 0, lengths[i]);
      room.set(e.bytes.subarray(at, Math.min(at + room.length, e.result)));
    }
    return e.count === 0 && e.result === -21 ? 0 : countOf(e);
  });
}

function inRoom(r: Request, e: Own<Errand>, parts: JS[], size: int): JS {
  e.bytes = roomFor(Math.max(size, COPIED + 1));
  for (const part of parts) {
    const bytes = bytesOf(part, "buffer").subarray(0, size - e.to);
    setToSend(e.bytes.subarray(e.to), bytes);
    e.to += bytes.length;
  }
  e.count = size;
  return r.run(e, isLikelyAlone() ? Manner.Elsewhere : Manner.Writing, e => (leave(takeBytes(e)), countOf(e)));
}

export function writev(r: Request): JS {
  const e = about(r.fd(), Op.Write, "writev");
  const parts = partsOf(r);
  e.at = positionIn(r.at(2));
  if (e.at >= 0) e.call = "pwritev";
  const size = sizeOf(parts);
  if (r.waits && size >= 8192 && parts.length <= 4 && calls.isReal(e.fd)) {
    const part = (i: int): View<Uint8Array> => (i < parts.length ? bytesOf(parts[i], "buffer") : E.NO_BLOCK.contents());
    e.result = e.at < 0 ? sys.writeFour(e.fd, part(0), part(1), part(2), part(3)) : sys.writeFourAt(e.fd, part(0), part(1), part(2), part(3), e.at, 0);
    return countOf(e);
  }
  if (!r.waits && size >= 4096 && !mayWait()) return inRoom(r, e, parts, size);
  const all = new Filling(size);
  for (const part of parts) all.add(bytesOf(part, "buffer").subarray(0, all.room));
  e.bytes = all.take();
  return inParts(r, e, parts, countOf);
}
